"use server";

import { ApprovalStatus, Prisma, Role, ScoreStatus } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getEffectiveScoreRange, getScoreContribution } from "@/lib/scoring";
import { withSqliteWriteRetry } from "@/lib/sqlite-write-retry";
import { round } from "@/lib/utils";

const scorePayloadSchema = z.object({
  teamId: z.string().min(1),
  comment: z.string().default(""),
  items: z.array(
    z.object({
      criterionId: z.string().min(1),
      numericScore: z.number(),
      comment: z.string().default(""),
      subItems: z
        .array(
          z.object({
            subCriterionId: z.string().min(1),
            numericScore: z.number(),
            comment: z.string().default(""),
          }),
        )
        .optional(),
    }),
  ),
});

const abstentionPayloadSchema = z.object({
  teamId: z.string().min(1),
  abstain: z.boolean(),
});

const managedAbstentionPayloadSchema = abstentionPayloadSchema.extend({
  judgeId: z.string().min(1),
});

function getScaledCriterionScore(
  criterion: { maxScore: number; allowNegativeScore: boolean },
  subCriteria: Array<{ id: string; maxScore: number; weight: number }>,
  subItems: Array<{ subCriterionId: string; numericScore: number; weightedValue: number }>,
) {
  const weightedSubScore = subItems.reduce((sum, subItem) => sum + subItem.weightedValue, 0);
  const weightedSubMax = subCriteria.reduce(
    (sum, subCriterion) => sum + getScoreContribution({ ...subCriterion, allowNegativeScore: criterion.allowNegativeScore }, subCriterion.maxScore),
    0,
  );

  if (weightedSubMax <= 0) {
    return 0;
  }

  return round((weightedSubScore / weightedSubMax) * criterion.maxScore);
}

function getScoringClosedMessage(
  settings: { competitionId: string | null; scoringPaused: boolean; submissionDeadline: Date | null; deadlineOverride: boolean } | null,
  competition?: { id: string; scoringPaused: boolean; deadlineOverride: boolean } | null,
) {
  const scoringPaused = competition?.scoringPaused ?? settings?.scoringPaused ?? false;
  const deadlineOverride = competition?.deadlineOverride ?? settings?.deadlineOverride ?? false;
  const deadlineApplies = !competition?.id || !settings?.competitionId || settings.competitionId === competition.id;
  const submissionDeadline = deadlineApplies ? settings?.submissionDeadline : null;

  if (scoringPaused) {
    return "Competition has ended. Scoring is currently closed.";
  }

  if (submissionDeadline && submissionDeadline.getTime() <= Date.now() && !deadlineOverride) {
    return "The submission deadline has passed. Scoring is currently closed.";
  }

  return null;
}

async function requireScorer() {
  const session = await auth();

  if (!session?.user || (session.user.role !== Role.JUDGE && session.user.role !== Role.ADMIN && session.user.role !== Role.CHIEF_JUDGE)) {
    throw new Error("Unauthorized");
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, role: true, active: true },
  });

  if (!user?.active || (user.role !== Role.JUDGE && user.role !== Role.ADMIN && user.role !== Role.CHIEF_JUDGE)) {
    throw new Error("Unauthorized");
  }

  return user;
}

async function requireAbstentionManager() {
  const session = await auth();

  if (!session?.user || (session.user.role !== Role.ADMIN && session.user.role !== Role.CHIEF_JUDGE)) {
    throw new Error("Unauthorized");
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, role: true, active: true },
  });

  if (!user?.active || (user.role !== Role.ADMIN && user.role !== Role.CHIEF_JUDGE)) {
    throw new Error("Unauthorized");
  }

  return user;
}

function canManageJudgeAbstention(managerRole: Role, judgeRole: Role) {
  return managerRole === Role.ADMIN
    ? judgeRole === Role.CHIEF_JUDGE || judgeRole === Role.JUDGE
    : managerRole === Role.CHIEF_JUDGE && judgeRole === Role.JUDGE;
}

async function saveScore(payload: z.infer<typeof scorePayloadSchema>, status: ScoreStatus) {
  const scorer = await requireScorer();
  const parsed = scorePayloadSchema.safeParse(payload);

  if (!parsed.success) {
    return { error: "Invalid score payload." };
  }

  const [settings, team] = await Promise.all([
    prisma.settings.findUnique({ where: { id: "default" } }),
    prisma.team.findUnique({
      where: { id: parsed.data.teamId },
      include: {
        category: {
          include: {
            competition: true,
            judgeAssignments: {
              where: { judgeId: scorer.id },
            },
          },
        },
        assignments: {
          where: { judgeId: scorer.id },
        },
        judgeAbstentions: {
          where: { judgeId: scorer.id },
        },
      },
    }),
  ]);

  if (!team) {
    return { error: "Team not found." };
  }

  if (team.judgeAbstentions.length) {
    return { error: "You have abstained from scoring this team." };
  }

  const competitionId = team.category?.competitionId;
  if (competitionId) {
    const scorerStatus = await prisma.competitionScorer.findUnique({
      where: {
        competitionId_userId: {
          competitionId,
          userId: scorer.id,
        },
      },
      select: { canScore: true },
    });

    const canScoreCompetition = scorerStatus?.canScore ?? scorer.role !== Role.ADMIN;
    if (!canScoreCompetition) {
      return { error: "You are not allowed to score this competition." };
    }
  }

  if (
    settings?.judgeScope === "ASSIGNED" &&
    team.assignments.length === 0 &&
    (team.category?.judgeAssignments.length ?? 0) === 0
  ) {
    return { error: "You are not assigned to this award category." };
  }

  const scoringClosedMessage = getScoringClosedMessage(settings, team.category?.competition ?? null);
  if (scoringClosedMessage) {
    return { error: scoringClosedMessage };
  }

  if (!team.categoryId) {
    return { error: "Team category is required before scoring." };
  }

  const criteria = await prisma.criterion.findMany({
    where: {
      categoryId: team.categoryId,
      active: true,
    },
    include: {
      subCriteria: {
        where: { active: true },
        orderBy: { displayOrder: "asc" },
      },
    },
    orderBy: { displayOrder: "asc" },
  });

  if (!criteria.length) {
    return { error: "No active criteria found for this category." };
  }

  const totalWeight = criteria.reduce((sum, criterion) => sum + criterion.weight, 0);
  if (Math.abs(totalWeight - 100) > 0.0001) {
    return { error: `Category criteria weights must total exactly 100% before scoring (currently ${totalWeight.toFixed(2)}%).` };
  }

  const criteriaMap = new Map(criteria.map((criterion) => [criterion.id, criterion]));
  const normalizedItems: Array<{
    criterionId: string;
    numericScore: number;
    weightedValue: number;
    comment: string;
    subItems: Array<{ subCriterionId: string; numericScore: number; weightedValue: number; comment: string }>;
  }> = [];

  for (const item of parsed.data.items) {
    const criterion = criteriaMap.get(item.criterionId);

    if (!criterion) {
      return { error: "One or more criteria are invalid." };
    }

    const subCriteria = criterion.subCriteria;
    const subItems = item.subItems ?? [];
    let numericScore = item.numericScore;

    if (subCriteria.length) {
      const subWeight = subCriteria.reduce((sum, subCriterion) => sum + subCriterion.weight, 0);
      if (subWeight > 100.0001) {
        return { error: `${criterion.name} sub-criteria weights cannot exceed 100% before scoring.` };
      }

      const subCriteriaMap = new Map(subCriteria.map((subCriterion) => [subCriterion.id, subCriterion]));
      const normalizedSubItems = [];

      for (const subItem of subItems) {
        const subCriterion = subCriteriaMap.get(subItem.subCriterionId);
        if (!subCriterion) {
          return { error: "One or more sub-criteria are invalid." };
        }

        const subCriterionRange = getEffectiveScoreRange({ ...subCriterion, allowNegativeScore: criterion.allowNegativeScore });
        if (subItem.numericScore < subCriterionRange.minScore || subItem.numericScore > subCriterionRange.maxScore) {
          return {
            error: `${subCriterion.name} must be between ${subCriterionRange.minScore} and ${subCriterionRange.maxScore}.`,
          };
        }

        normalizedSubItems.push({
          subCriterionId: subCriterion.id,
          numericScore: subItem.numericScore,
          weightedValue: getScoreContribution({ ...subCriterion, allowNegativeScore: criterion.allowNegativeScore }, subItem.numericScore),
          comment: subItem.comment.trim(),
        });
      }

      if (normalizedSubItems.length !== subCriteria.length) {
        return { error: `All active sub-criteria for ${criterion.name} must be scored.` };
      }

      numericScore = getScaledCriterionScore(criterion, subCriteria, normalizedSubItems);

      const criterionRange = getEffectiveScoreRange(criterion);
      if (numericScore < criterionRange.minScore || numericScore > criterionRange.maxScore) {
        return { error: `${criterion.name} sub-score total must be between ${criterionRange.minScore} and ${criterionRange.maxScore}.` };
      }

      normalizedItems.push({
        criterionId: criterion.id,
        numericScore,
        weightedValue: getScoreContribution(criterion, numericScore),
        comment: item.comment.trim(),
        subItems: normalizedSubItems,
      });

      continue;
    }

    const criterionRange = getEffectiveScoreRange(criterion);
    if (numericScore < criterionRange.minScore || numericScore > criterionRange.maxScore) {
      return { error: `${criterion.name} must be between ${criterionRange.minScore} and ${criterionRange.maxScore}.` };
    }

    normalizedItems.push({
      criterionId: criterion.id,
      numericScore,
      weightedValue: getScoreContribution(criterion, numericScore),
      comment: item.comment.trim(),
      subItems: [],
    });
  }

  const existing = await prisma.score.findUnique({
    where: {
      teamId_judgeId: {
        teamId: parsed.data.teamId,
        judgeId: scorer.id,
      },
    },
  });

  if ((existing?.status === ScoreStatus.SUBMITTED || existing?.status === ScoreStatus.EDITED) && !settings?.allowEditAfterSubmit) {
    return { error: "Editing after submission is disabled by the admin." };
  }

  // Final score is the percentage-weighted average across all criteria.
  const weightedAverage = round(normalizedItems.reduce((sum, item) => sum + item.weightedValue, 0));
  const totalScore = weightedAverage;
  const weightedScore = weightedAverage;
  const existingIsFinal = existing?.status === ScoreStatus.SUBMITTED || existing?.status === ScoreStatus.EDITED;
  const nextStatus =
    status === ScoreStatus.SUBMITTED && existingIsFinal
      ? ScoreStatus.EDITED
      : status === ScoreStatus.DRAFT && existingIsFinal
        ? existing.status
        : status;

  const saveData: Prisma.ScoreUncheckedCreateInput = {
    teamId: parsed.data.teamId,
    judgeId: scorer.id,
    comment: parsed.data.comment.trim(),
    totalScore,
    weightedScore,
    status: nextStatus,
    submittedAt:
      status === ScoreStatus.SUBMITTED
        ? existing?.submittedAt ?? new Date()
        : existing?.submittedAt ?? null,
  };

  const score = await withSqliteWriteRetry(() =>
    existing
      ? prisma.score.update({
          where: { id: existing.id },
          data: {
            ...saveData,
            items: {
              deleteMany: {},
              create: normalizedItems.map((item) => ({
                criterionId: item.criterionId,
                numericScore: item.numericScore,
                weightedValue: item.weightedValue,
                comment: item.comment,
                subItems: {
                  create: item.subItems,
                },
              })),
            },
            audits: {
              create: {
                actorId: scorer.id,
                action: status === ScoreStatus.SUBMITTED ? "submit" : "save_draft",
                snapshot: JSON.stringify({
                  comment: parsed.data.comment.trim(),
                  items: normalizedItems,
                }),
              },
            },
          },
        })
      : prisma.score.create({
          data: {
            ...saveData,
            items: {
              create: normalizedItems.map((item) => ({
                criterionId: item.criterionId,
                numericScore: item.numericScore,
                weightedValue: item.weightedValue,
                comment: item.comment,
                subItems: {
                  create: item.subItems,
                },
              })),
            },
            audits: {
              create: {
                actorId: scorer.id,
                action: status === ScoreStatus.SUBMITTED ? "submit" : "save_draft",
                snapshot: JSON.stringify({
                  comment: parsed.data.comment.trim(),
                  items: normalizedItems,
                }),
              },
            },
          },
        }),
  );

  revalidatePath("/judge");
  revalidatePath("/judge/teams");
  revalidatePath(`/judge/teams/${parsed.data.teamId}`);
  revalidatePath("/admin");
  revalidatePath("/admin/comments");
  revalidatePath("/admin/leaderboard");

  return {
    success: true,
    score: {
      id: score.id,
      status: score.status,
      totalScore: score.totalScore,
      weightedScore: score.weightedScore,
      updatedAt: score.updatedAt.toISOString(),
    },
  };
}

export async function saveDraftAction(payload: z.infer<typeof scorePayloadSchema>) {
  return saveScore(payload, ScoreStatus.DRAFT);
}

export async function submitScoreAction(payload: z.infer<typeof scorePayloadSchema>) {
  return saveScore(payload, ScoreStatus.SUBMITTED);
}

export async function setJudgeTeamAbstentionAction(payload: z.infer<typeof abstentionPayloadSchema>) {
  const scorer = await requireScorer();
  const parsed = abstentionPayloadSchema.safeParse(payload);

  if (!parsed.success) {
    return { error: "Invalid abstention request." };
  }

  const [settings, team] = await Promise.all([
    prisma.settings.findUnique({ where: { id: "default" } }),
    prisma.team.findUnique({
      where: { id: parsed.data.teamId },
      include: {
        category: {
          include: {
            competition: true,
            judgeAssignments: {
              where: { judgeId: scorer.id },
            },
          },
        },
        assignments: {
          where: { judgeId: scorer.id },
        },
      },
    }),
  ]);

  if (!team || team.status !== "ACTIVE" || team.submissionStatus !== ApprovalStatus.APPROVED) {
    return { error: "Approved team not found." };
  }

  const competitionId = team.category?.competitionId;
  if (competitionId) {
    const scorerStatus = await prisma.competitionScorer.findUnique({
      where: {
        competitionId_userId: {
          competitionId,
          userId: scorer.id,
        },
      },
      select: { canScore: true },
    });

    if (!(scorerStatus?.canScore ?? scorer.role !== Role.ADMIN)) {
      return { error: "You are not allowed to score this competition." };
    }
  }

  if (
    settings?.judgeScope === "ASSIGNED" &&
    team.assignments.length === 0 &&
    (team.category?.judgeAssignments.length ?? 0) === 0
  ) {
    return { error: "You are not assigned to this award category." };
  }

  const result = await withSqliteWriteRetry(() =>
    prisma.$transaction(async (transaction) => {
      if (!parsed.data.abstain) {
        await transaction.judgeTeamAbstention.deleteMany({
          where: { teamId: team.id, judgeId: scorer.id },
        });

        return { deletedScore: false };
      }

      const deletedScore = await transaction.score.deleteMany({
        where: { teamId: team.id, judgeId: scorer.id },
      });

      await transaction.judgeTeamAbstention.upsert({
        where: {
          teamId_judgeId: {
            teamId: team.id,
            judgeId: scorer.id,
          },
        },
        update: {},
        create: {
          teamId: team.id,
          judgeId: scorer.id,
        },
      });

      return { deletedScore: deletedScore.count > 0 };
    }),
  );

  revalidatePath("/judge");
  revalidatePath("/judge/teams");
  revalidatePath(`/judge/teams/${team.id}`);
  revalidatePath("/admin");
  revalidatePath("/admin/comments");
  revalidatePath("/admin/leaderboard");

  return {
    success: true,
    abstained: parsed.data.abstain,
    deletedScore: result.deletedScore,
  };
}

export async function setManagedJudgeTeamAbstentionAction(
  payload: z.infer<typeof managedAbstentionPayloadSchema>,
) {
  const manager = await requireAbstentionManager();
  const parsed = managedAbstentionPayloadSchema.safeParse(payload);

  if (!parsed.success) {
    return { error: "Invalid managed abstention request." };
  }

  const [settings, judge, team] = await Promise.all([
    prisma.settings.findUnique({ where: { id: "default" } }),
    prisma.user.findUnique({
      where: { id: parsed.data.judgeId },
      select: { id: true, role: true, active: true },
    }),
    prisma.team.findUnique({
      where: { id: parsed.data.teamId },
      include: {
        category: {
          include: {
            competition: true,
            judgeAssignments: {
              where: { judgeId: parsed.data.judgeId },
            },
          },
        },
        assignments: {
          where: { judgeId: parsed.data.judgeId },
        },
      },
    }),
  ]);

  if (!judge?.active || !canManageJudgeAbstention(manager.role, judge.role)) {
    return { error: "You are not allowed to manage this judge." };
  }

  if (!team || team.status !== "ACTIVE" || team.submissionStatus !== ApprovalStatus.APPROVED) {
    return { error: "Approved team not found." };
  }

  const competitionId = team.category?.competitionId;
  if (competitionId) {
    const scorerStatus = await prisma.competitionScorer.findUnique({
      where: {
        competitionId_userId: {
          competitionId,
          userId: judge.id,
        },
      },
      select: { canScore: true },
    });

    if (!(scorerStatus?.canScore ?? judge.role !== Role.ADMIN)) {
      return { error: "This judge is not allowed to score this competition." };
    }
  }

  if (
    settings?.judgeScope === "ASSIGNED" &&
    team.assignments.length === 0 &&
    (team.category?.judgeAssignments.length ?? 0) === 0
  ) {
    return { error: "This judge is not assigned to this award category." };
  }

  const result = await withSqliteWriteRetry(() =>
    prisma.$transaction(async (transaction) => {
      if (!parsed.data.abstain) {
        await transaction.judgeTeamAbstention.deleteMany({
          where: { teamId: team.id, judgeId: judge.id },
        });

        return { deletedScore: false };
      }

      const deletedScore = await transaction.score.deleteMany({
        where: { teamId: team.id, judgeId: judge.id },
      });

      await transaction.judgeTeamAbstention.upsert({
        where: {
          teamId_judgeId: {
            teamId: team.id,
            judgeId: judge.id,
          },
        },
        update: {},
        create: {
          teamId: team.id,
          judgeId: judge.id,
        },
      });

      return { deletedScore: deletedScore.count > 0 };
    }),
  );

  revalidatePath("/judge");
  revalidatePath("/judge/teams");
  revalidatePath(`/judge/teams/${team.id}`);
  revalidatePath("/admin");
  revalidatePath("/admin/comments");
  revalidatePath("/admin/leaderboard");

  return {
    success: true,
    abstained: parsed.data.abstain,
    deletedScore: result.deletedScore,
  };
}
