"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { setJudgeTeamAbstentionAction } from "@/actions/scoring";

export function JudgeTeamAbstentionButton({
  teamId,
  isAbstained,
  hasScore,
  labels,
}: {
  teamId: string;
  isAbstained: boolean;
  hasScore: boolean;
  labels: {
    abstain: string;
    cancelAbstention: string;
    confirmAbstention: string;
    confirmAbstentionWithScore: string;
    updating: string;
  };
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");

  function updateAbstention() {
    if (
      !isAbstained &&
      !window.confirm(hasScore ? labels.confirmAbstentionWithScore : labels.confirmAbstention)
    ) {
      return;
    }

    setError("");
    startTransition(async () => {
      const result = await setJudgeTeamAbstentionAction({ teamId, abstain: !isAbstained });

      if (result?.error) {
        setError(result.error);
        return;
      }

      router.refresh();
    });
  }

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={updateAbstention}
        disabled={pending}
        className={`text-left text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60 ${
          isAbstained ? "text-slate-600 hover:text-slate-950" : "text-rose-700 hover:text-rose-900"
        }`}
      >
        {pending ? labels.updating : isAbstained ? labels.cancelAbstention : labels.abstain}
      </button>
      {error ? <p role="alert" className="max-w-48 text-xs text-rose-700">{error}</p> : null}
    </div>
  );
}
