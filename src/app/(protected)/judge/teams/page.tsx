import Link from "next/link";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { CompetitionImageCarousel } from "@/components/judge/competition-image-carousel";
import { JudgeTeamAbstentionButton } from "@/components/judge/judge-team-abstention-button";
import { ManagedJudgeAbstentionsButton } from "@/components/judge/managed-judge-abstentions-button";
import { Badge } from "@/components/shared/badge";
import { Card, CardContent } from "@/components/shared/card";
import { PageHeader } from "@/components/shared/page-header";
import { ProgressBar } from "@/components/shared/progress-bar";
import { DataTable, Table, TBody, TD, TH, THead } from "@/components/shared/table";
import { getJudgeTeamsData, getManagedJudgeAbstentionData } from "@/lib/data";
import { getRequestI18n } from "@/lib/i18n-server";
import { formatRelativeTime } from "@/lib/utils";

export default async function JudgeTeamsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }

  const { locale, messages } = await getRequestI18n();
  const params = await searchParams;
  const selectedCompetitionId = typeof params.competitionId === "string" ? params.competitionId : "";
  const selectedCategoryId = typeof params.categoryId === "string" ? params.categoryId : "";
  const [data, managedAbstentions] = await Promise.all([
    getJudgeTeamsData(session.user.id),
    session.user.role === "ADMIN" || session.user.role === "CHIEF_JUDGE"
      ? getManagedJudgeAbstentionData(session.user.role)
      : Promise.resolve(null),
  ]);
  if (!data) {
    redirect("/login");
  }

  const t = messages.judgeTeams;
  const common = messages.common;
  const selectedCompetition = data.competitions.find((competition) => competition.id === selectedCompetitionId);
  const filteredCategories = data.categories.filter(
    (category) => !selectedCompetitionId || category.competitionId === selectedCompetitionId,
  );

  const filteredTeams = data.visibleTeams.filter((team) => {
    const matchCompetition = !selectedCompetitionId || team.competitionId === selectedCompetitionId;
    const matchCategory = !selectedCategoryId || team.categoryId === selectedCategoryId;
    return matchCompetition && matchCategory;
  });
  const countedTeams = filteredTeams.filter((team) => !team.isAbstained);
  const submittedTeamCount = countedTeams.filter(
    (team) => team.status === "SUBMITTED" || team.status === "EDITED",
  ).length;

  return (
    <div className="space-y-6">
      <PageHeader title={t.title} description={t.description} />
      <Card>
        <CardContent className="space-y-3">
          <form className="grid gap-4 md:grid-cols-3">
            <select
              name="competitionId"
              defaultValue={selectedCompetitionId}
              className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
            >
              <option value="">{t.allCompetitions}</option>
              {data.competitions.map((competition) => (
                <option key={competition.id} value={competition.id}>
                  {competition.name}
                </option>
              ))}
            </select>
            <select
              name="categoryId"
              defaultValue={selectedCategoryId}
              className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
            >
              <option value="">{t.allCategories}</option>
              {filteredCategories.map((category) => (
                <option key={category.id} value={category.id}>
                  {selectedCompetitionId ? category.name : `${category.competitionName} / ${category.name}`}
                </option>
              ))}
            </select>
            <button className="h-10 rounded-xl bg-slate-900 px-4 text-sm font-medium text-white md:justify-self-start">{t.applyFilters}</button>
          </form>
        </CardContent>
      </Card>
      {managedAbstentions ? (
        <Card>
          <CardContent className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900">{t.managedAbstentionsAreaTitle}</h2>
              <p className="text-sm text-slate-500">{t.managedAbstentionsAreaDesc}</p>
            </div>
            <ManagedJudgeAbstentionsButton
              judges={managedAbstentions.judges}
              initialCompetitionId={selectedCompetitionId}
              labels={{
                open: t.manageJudgeAbstentions,
                title: t.managedAbstentionsTitle,
                description: t.managedAbstentionsDesc,
                selectJudge: t.selectManagedJudge,
                selectCompetition: t.selectManagedCompetition,
                noJudges: t.noManagedJudges,
                noTeams: t.noManagedTeams,
                close: t.closeManagedAbstentions,
                abstain: t.abstainForJudge,
                cancelAbstention: t.cancelAbstentionForJudge,
                confirmAbstention: t.confirmManagedAbstention,
                confirmAbstentionWithScore: t.confirmManagedAbstentionWithScore,
                updating: t.updatingAbstention,
                updated: t.managedAbstentionUpdated,
                chiefJudgeRole: messages.header.role.CHIEF_JUDGE,
                judgeRole: messages.header.role.JUDGE,
                score: t.scoreColumn,
                statuses: {
                  draft: common.statuses.draft,
                  submitted: common.statuses.submitted,
                  edited: common.statuses.edited,
                  abstained: common.statuses.abstained,
                  pending: common.statuses.pending,
                },
              }}
            />
          </CardContent>
        </Card>
      ) : null}
      {selectedCompetitionId && selectedCompetition?.images.length ? (
        <CompetitionImageCarousel images={selectedCompetition.images} title={selectedCompetition.name} />
      ) : null}
      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-col items-start justify-between gap-1 text-sm text-slate-500 sm:flex-row sm:items-center">
            <span>{t.completionProgress}</span>
            <span>
              {submittedTeamCount}/{countedTeams.length} {t.teamsSubmitted}
            </span>
          </div>
          <ProgressBar
            value={
              countedTeams.length
                ? Math.round((submittedTeamCount / countedTeams.length) * 100)
                : 0
            }
            className="h-3"
          />
        </CardContent>
      </Card>
      <Card>
        <CardContent className="p-0">
          <Table>
            <DataTable>
              <THead>
                <tr>
                  <TH>{t.teamId}</TH>
                  <TH>{t.teamName}</TH>
                  <TH>{t.category}</TH>
                  <TH>{t.projectTitle}</TH>
                  <TH>{t.status}</TH>
                  <TH>{t.scoreColumn}</TH>
                  <TH>{t.updated}</TH>
                  <TH>{t.action}</TH>
                </tr>
              </THead>
              <TBody>
                {filteredTeams.map((team) => (
                  <tr key={team.id}>
                    <TD>{team.teamCode}</TD>
                    <TD className="font-medium text-slate-950">{team.teamName}</TD>
                    <TD>
                      <div className="font-medium text-slate-950">{team.competitionName}</div>
                      <div className="text-xs text-slate-500">{team.categoryName}</div>
                    </TD>
                    <TD>{team.projectTitle}</TD>
                    <TD>
                      <Badge tone={team.status === "SUBMITTED" ? "green" : team.status === "DRAFT" ? "amber" : team.status === "EDITED" ? "blue" : team.status === "ABSTAINED" ? "rose" : "slate"}>
                        {team.status === "PENDING"
                          ? common.statuses.pending
                          : team.status === "ABSTAINED"
                            ? common.statuses.abstained
                            : common.statuses[team.status.toLowerCase() as "draft" | "submitted" | "edited"]}
                      </Badge>
                    </TD>
                    <TD>{team.score.toFixed(2)}</TD>
                    <TD>{formatRelativeTime(team.updatedAt, locale)}</TD>
                    <TD>
                      <div className="flex min-w-36 flex-col items-start gap-2">
                        {!team.isAbstained ? (
                          <Link href={`/judge/teams/${team.id}`} className="text-sm font-medium text-sky-700">
                            {team.status === "PENDING" ? t.score : t.edit}
                          </Link>
                        ) : null}
                        <JudgeTeamAbstentionButton
                          teamId={team.id}
                          isAbstained={team.isAbstained}
                          hasScore={team.hasScore}
                          labels={{
                            abstain: t.abstain,
                            cancelAbstention: t.cancelAbstention,
                            confirmAbstention: t.confirmAbstention,
                            confirmAbstentionWithScore: t.confirmAbstentionWithScore,
                            updating: t.updatingAbstention,
                          }}
                        />
                      </div>
                    </TD>
                  </tr>
                ))}
              </TBody>
            </DataTable>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
