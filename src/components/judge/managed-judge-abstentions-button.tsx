"use client";

import { ShieldOff, UserRoundCog, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { setManagedJudgeTeamAbstentionAction } from "@/actions/scoring";
import { Badge } from "@/components/shared/badge";
import { Button } from "@/components/shared/button";

type ManagedTeam = {
  id: string;
  teamCode: string;
  teamName: string;
  projectTitle: string;
  competitionId: string;
  competitionName: string;
  categoryName: string;
  status: "DRAFT" | "SUBMITTED" | "EDITED" | "PENDING" | "ABSTAINED";
  score: number;
  isAbstained: boolean;
  hasScore: boolean;
};

type ManagedJudge = {
  id: string;
  name: string;
  role: "CHIEF_JUDGE" | "JUDGE";
  teams: ManagedTeam[];
};

export function ManagedJudgeAbstentionsButton({
  judges,
  initialCompetitionId,
  labels,
}: {
  judges: ManagedJudge[];
  initialCompetitionId: string;
  labels: {
    open: string;
    title: string;
    description: string;
    selectJudge: string;
    selectCompetition: string;
    noJudges: string;
    noTeams: string;
    close: string;
    abstain: string;
    cancelAbstention: string;
    confirmAbstention: string;
    confirmAbstentionWithScore: string;
    updating: string;
    updated: string;
    chiefJudgeRole: string;
    judgeRole: string;
    score: string;
    statuses: {
      draft: string;
      submitted: string;
      edited: string;
      abstained: string;
      pending: string;
    };
  };
}) {
  const firstJudge = judges[0];
  const firstCompetitionId =
    firstJudge?.teams.some((team) => team.competitionId === initialCompetitionId)
      ? initialCompetitionId
      : firstJudge?.teams[0]?.competitionId ?? "";
  const [open, setOpen] = useState(false);
  const [localJudges, setLocalJudges] = useState(judges);
  const [selectedJudgeId, setSelectedJudgeId] = useState(firstJudge?.id ?? "");
  const [selectedCompetitionId, setSelectedCompetitionId] = useState(firstCompetitionId);
  const [pendingTeamId, setPendingTeamId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  const selectedJudge = localJudges.find((judge) => judge.id === selectedJudgeId) ?? localJudges[0];
  const competitions = Array.from(
    new Map(
      (selectedJudge?.teams ?? [])
        .filter((team) => team.competitionId)
        .map((team) => [team.competitionId, { id: team.competitionId, name: team.competitionName }]),
    ).values(),
  );
  const visibleTeams = (selectedJudge?.teams ?? []).filter(
    (team) => !selectedCompetitionId || team.competitionId === selectedCompetitionId,
  );

  function changeJudge(judgeId: string) {
    const judge = localJudges.find((entry) => entry.id === judgeId);
    const nextCompetitionId = judge?.teams.some((team) => team.competitionId === initialCompetitionId)
      ? initialCompetitionId
      : judge?.teams[0]?.competitionId ?? "";

    setSelectedJudgeId(judgeId);
    setSelectedCompetitionId(nextCompetitionId);
    setMessage("");
    setError("");
  }

  function updateAbstention(team: ManagedTeam) {
    if (!selectedJudge) {
      return;
    }

    if (
      !team.isAbstained
      && !window.confirm(
        `${selectedJudge.name} · ${team.teamCode} ${team.teamName}\n\n${
          team.hasScore ? labels.confirmAbstentionWithScore : labels.confirmAbstention
        }`,
      )
    ) {
      return;
    }

    setPendingTeamId(team.id);
    setMessage("");
    setError("");
    startTransition(async () => {
      const result = await setManagedJudgeTeamAbstentionAction({
        judgeId: selectedJudge.id,
        teamId: team.id,
        abstain: !team.isAbstained,
      });

      if (result?.error) {
        setError(result.error);
        setPendingTeamId(null);
        return;
      }

      setLocalJudges((current) =>
        current.map((judge) =>
          judge.id !== selectedJudge.id
            ? judge
            : {
                ...judge,
                teams: judge.teams.map((entry) =>
                  entry.id !== team.id
                    ? entry
                    : {
                        ...entry,
                        isAbstained: !team.isAbstained,
                        hasScore: team.isAbstained ? entry.hasScore : false,
                        score: team.isAbstained ? entry.score : 0,
                        status: team.isAbstained ? "PENDING" : "ABSTAINED",
                      },
                ),
              },
        ),
      );
      setMessage(labels.updated);
      setPendingTeamId(null);
      router.refresh();
    });
  }

  function getStatusLabel(status: ManagedTeam["status"]) {
    return labels.statuses[status.toLowerCase() as keyof typeof labels.statuses];
  }

  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)} className="gap-2">
        <UserRoundCog className="h-4 w-4" />
        {labels.open}
      </Button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="managed-abstentions-title"
            className="flex max-h-[calc(100dvh-2rem)] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
              <div className="space-y-1">
                <h3 id="managed-abstentions-title" className="text-base font-semibold text-slate-950">
                  {labels.title}
                </h3>
                <p className="text-sm text-slate-500">{labels.description}</p>
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)} className="gap-2">
                <X className="h-4 w-4" />
                {labels.close}
              </Button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 [scrollbar-width:thin] sm:px-5">
              {localJudges.length ? (
                <>
                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="space-y-1.5 text-sm font-medium text-slate-700">
                      <span>{labels.selectJudge}</span>
                      <select
                        value={selectedJudge?.id ?? ""}
                        onChange={(event) => changeJudge(event.target.value)}
                        className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
                      >
                        {localJudges.map((judge) => (
                          <option key={judge.id} value={judge.id}>
                            {judge.name} · {judge.role === "CHIEF_JUDGE" ? labels.chiefJudgeRole : labels.judgeRole}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1.5 text-sm font-medium text-slate-700">
                      <span>{labels.selectCompetition}</span>
                      <select
                        value={selectedCompetitionId}
                        onChange={(event) => setSelectedCompetitionId(event.target.value)}
                        className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
                        disabled={!competitions.length}
                      >
                        {competitions.map((competition) => (
                          <option key={competition.id} value={competition.id}>{competition.name}</option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {selectedJudge ? (
                    <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 px-3 py-2">
                      <span className="font-medium text-slate-950">{selectedJudge.name}</span>
                      <Badge tone={selectedJudge.role === "CHIEF_JUDGE" ? "purple" : "green"}>
                        {selectedJudge.role === "CHIEF_JUDGE" ? labels.chiefJudgeRole : labels.judgeRole}
                      </Badge>
                    </div>
                  ) : null}

                  <div className="space-y-2">
                    {visibleTeams.length ? visibleTeams.map((team) => (
                      <div
                        key={team.id}
                        className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-slate-950">{team.teamCode}</span>
                            <span className="font-medium text-slate-900">{team.teamName}</span>
                            <Badge tone={team.isAbstained ? "rose" : team.status === "SUBMITTED" ? "green" : "slate"}>
                              {getStatusLabel(team.status)}
                            </Badge>
                          </div>
                          <p className="text-sm text-slate-600">{team.projectTitle}</p>
                          <p className="text-xs text-slate-500">
                            {team.categoryName}{team.hasScore ? ` · ${labels.score}: ${team.score.toFixed(2)}` : ""}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant={team.isAbstained ? "outline" : "danger"}
                          size="sm"
                          onClick={() => updateAbstention(team)}
                          disabled={pending && pendingTeamId === team.id}
                          className="shrink-0 gap-2"
                        >
                          <ShieldOff className="h-4 w-4" />
                          {pending && pendingTeamId === team.id
                            ? labels.updating
                            : team.isAbstained
                              ? labels.cancelAbstention
                              : labels.abstain}
                        </Button>
                      </div>
                    )) : (
                      <p className="rounded-xl border border-dashed border-slate-300 p-5 text-center text-sm text-slate-500">
                        {labels.noTeams}
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <p className="rounded-xl border border-dashed border-slate-300 p-5 text-center text-sm text-slate-500">
                  {labels.noJudges}
                </p>
              )}

              {message ? <p role="status" className="text-sm text-emerald-700">{message}</p> : null}
              {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
