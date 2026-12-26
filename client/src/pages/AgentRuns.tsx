import { useMemo, useState } from "react";
import { ArrowLeft, Bot, CheckCircle2, Clock3, Loader2, Play, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";

const activeStatuses = new Set(["queued", "planning", "running", "waiting_approval"]);

function formatDate(value: Date | string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function statusTone(status: string) {
  if (status === "completed") return "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";
  if (status === "failed") return "border-red-500/30 bg-red-500/10 text-red-300";
  if (status === "cancelled") return "border-zinc-600 bg-zinc-800 text-zinc-300";
  if (status === "waiting_approval") return "border-amber-500/30 bg-amber-500/10 text-amber-300";
  return "border-cyan-500/30 bg-cyan-500/10 text-cyan-200";
}

export default function AgentRuns() {
  const auth = useAuth();
  const [, setLocation] = useLocation();
  const [goal, setGoal] = useState("");
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const runsQuery = trpc.workflows.agentRuns.list.useQuery(undefined, {
    enabled: Boolean(auth.user),
    refetchInterval: query => (query.state.data ?? []).some(run => activeStatuses.has(run.status)) ? 5000 : false,
  });
  const selectedQuery = trpc.workflows.agentRuns.get.useQuery(
    { id: selectedRunId ?? 1 },
    {
      enabled: Boolean(selectedRunId && auth.user),
      refetchInterval: query => activeStatuses.has(query.state.data?.status ?? "") ? 3000 : false,
    },
  );
  const startRun = trpc.workflows.agentRuns.start.useMutation({
    onSuccess: async run => {
      setSelectedRunId(run.id);
      setGoal("");
      setNotice("Agent run queued. The worker checks on a 15-minute schedule; Gmail sending, GitHub issue creation, browser interactions and internal task creation pause for your approval.");
      await runsQuery.refetch();
    },
    onError: error => setNotice(error.message),
  });
  const cancelRun = trpc.workflows.agentRuns.cancel.useMutation({
    onSuccess: async () => {
      setNotice("Cancellation requested.");
      await Promise.all([runsQuery.refetch(), selectedQuery.refetch()]);
    },
    onError: error => setNotice(error.message),
  });
  const selectedRun = selectedQuery.data;
  const result = useMemo(() => {
    if (!selectedRun?.resultJson) return null;
    try { return JSON.parse(selectedRun.resultJson) as { summary?: string; completedSteps?: number; evidence?: unknown[] }; }
    catch { return null; }
  }, [selectedRun?.resultJson]);

  if (!auth.user) {
    return (
      <main className="min-h-screen bg-[#070b13] text-white flex items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-center">
          <Bot className="mx-auto mb-3 h-8 w-8 text-cyan-300" />
          <h1 className="text-xl font-semibold">Agent Runs</h1>
          <p className="mt-2 text-sm text-zinc-400">Sign in to use your private J.A.R.V.I.S agent workspace.</p>
          <button className="mt-5 rounded-xl bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950" onClick={() => setLocation("/")}>Return to sign in</button>
        </div>
      </main>
    );
  }

  const submit = () => {
    const cleanGoal = goal.trim();
    if (cleanGoal.length < 8) {
      setNotice("Describe the task in at least 8 characters.");
      return;
    }
    startRun.mutate({ goal: cleanGoal, idempotencyKey: crypto.randomUUID() });
  };

  return (
    <main className="min-h-screen bg-[#070b13] text-zinc-100">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
        <header className="mb-7 flex items-center justify-between gap-3">
          <div>
            <button onClick={() => setLocation("/dashboard")} className="mb-3 inline-flex items-center gap-2 text-xs text-zinc-400 hover:text-white">
              <ArrowLeft className="h-3.5 w-3.5" /> Back to J.A.R.V.I.S
            </button>
            <div className="flex items-center gap-3">
              <div className="rounded-xl border border-cyan-400/20 bg-cyan-400/10 p-2.5"><Bot className="h-6 w-6 text-cyan-300" /></div>
              <div>
                <h1 className="text-2xl font-semibold tracking-tight">Agent Runs</h1>
                <p className="mt-1 text-sm text-zinc-400">Plan, execute and inspect tasks in your private workspace.</p>
              </div>
            </div>
          </div>
          <button onClick={() => void runsQuery.refetch()} className="rounded-xl border border-white/10 p-2.5 text-zinc-300 hover:bg-white/5" aria-label="Refresh runs">
            <RefreshCw className={`h-4 w-4 ${runsQuery.isFetching ? "animate-spin" : ""}`} />
          </button>
        </header>

        <section className="mb-6 rounded-2xl border border-white/10 bg-white/[0.035] p-4 sm:p-5">
          <div className="mb-3 flex items-center gap-2">
            <Play className="h-4 w-4 text-cyan-300" />
            <h2 className="font-semibold">Give J.A.R.V.I.S a task</h2>
          </div>
          <textarea
            value={goal}
            onChange={event => setGoal(event.target.value)}
            placeholder="Example: Review my saved project notes and create a prioritized task list for the next development session."
            rows={4}
            maxLength={6000}
            className="w-full resize-y rounded-xl border border-white/10 bg-[#0b1220] p-3 text-sm text-white outline-none placeholder:text-zinc-600 focus:border-cyan-400/50"
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-xl text-xs text-zinc-500">Available tools: private knowledge, workspace tasks, GitHub repository lookup, and Gmail search/read. Sending Gmail and creating tasks require your approval. Browser/computer use is not connected yet. Background execution currently checks every 15 minutes.</p>
            <button onClick={submit} disabled={startRun.isPending || goal.trim().length < 8} className="inline-flex items-center gap-2 rounded-xl bg-cyan-400 px-4 py-2.5 text-sm font-semibold text-slate-950 disabled:cursor-not-allowed disabled:opacity-40">
              {startRun.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              Start agent
            </button>
          </div>
          {notice && <p role="status" className="mt-3 text-xs text-cyan-200">{notice}</p>}
        </section>

        <div className="grid gap-5 lg:grid-cols-[0.9fr_1.1fr]">
          <section className="rounded-2xl border border-white/10 bg-white/[0.025] p-4">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold">Recent runs</h2>
              <span className="text-xs text-zinc-500">{runsQuery.data?.length ?? 0} records</span>
            </div>
            {runsQuery.isLoading ? <p className="text-sm text-zinc-500">Loading agent runs…</p> :
              runsQuery.isError ? <p className="text-sm text-red-300">{runsQuery.error.message}</p> :
              !runsQuery.data?.length ? <div className="rounded-xl border border-dashed border-white/10 p-6 text-center"><Bot className="mx-auto mb-2 h-6 w-6 text-zinc-600" /><p className="text-sm text-zinc-400">No agent runs yet.</p></div> :
              <div className="space-y-2">
                {runsQuery.data.map(run => (
                  <button key={run.id} onClick={() => setSelectedRunId(run.id)} className={`w-full rounded-xl border p-3 text-left transition ${selectedRunId === run.id ? "border-cyan-400/40 bg-cyan-400/[0.07]" : "border-white/10 bg-black/10 hover:bg-white/[0.04]"}`}>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-xs text-zinc-500">RUN #{run.id}</span>
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wide ${statusTone(run.status)}`}>{run.status.replace("_", " ")}</span>
                    </div>
                    <p className="line-clamp-2 text-sm font-medium text-zinc-100">{run.goal}</p>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-500">
                      <span>{formatDate(run.createdAt)}</span><span>{run.progress}%</span>
                    </div>
                    <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-cyan-400" style={{ width: `${run.progress}%` }} /></div>
                  </button>
                ))}
              </div>}
          </section>

          <section className="min-h-[360px] rounded-2xl border border-white/10 bg-white/[0.025] p-4">
            {!selectedRunId ? <div className="flex h-full min-h-[320px] flex-col items-center justify-center text-center"><ShieldCheck className="mb-3 h-8 w-8 text-zinc-600" /><h2 className="font-semibold">Execution details</h2><p className="mt-2 max-w-sm text-sm text-zinc-500">Select a run to inspect its plan, step results and completion evidence.</p></div> :
              selectedQuery.isLoading ? <p className="text-sm text-zinc-500">Loading run details…</p> :
              selectedQuery.isError ? <p className="text-sm text-red-300">{selectedQuery.error.message}</p> :
              selectedRun ? <>
                <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                  <div><p className="text-xs text-zinc-500">RUN #{selectedRun.id}</p><h2 className="mt-1 font-semibold">{selectedRun.goal}</h2><p className="mt-1 text-xs text-zinc-500">Created {formatDate(selectedRun.createdAt)}</p></div>
                  {activeStatuses.has(selectedRun.status) && <button onClick={() => cancelRun.mutate({ id: selectedRun.id })} disabled={cancelRun.isPending} className="rounded-lg border border-red-400/20 px-3 py-1.5 text-xs text-red-300 hover:bg-red-400/10 disabled:opacity-50">Cancel run</button>}
                </div>
                <div className="mb-4 flex items-center gap-2 text-xs text-zinc-400">
                  {selectedRun.status === "completed" ? <CheckCircle2 className="h-4 w-4 text-emerald-300" /> : selectedRun.status === "failed" ? <XCircle className="h-4 w-4 text-red-300" /> : <Clock3 className="h-4 w-4 text-cyan-300" />}
                  <span className="capitalize">{selectedRun.status.replace("_", " ")}</span><span>·</span><span>{selectedRun.progress}% complete</span>
                </div>
                <div className="mb-5 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-cyan-400 transition-all" style={{ width: `${selectedRun.progress}%` }} /></div>
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-zinc-500">Execution steps</h3>
                <div className="space-y-2">
                  {selectedRun.steps.map(step => <div key={step.id} className="rounded-xl border border-white/10 bg-black/10 p-3">
                    <div className="flex items-start justify-between gap-3"><div><p className="text-sm font-medium">{step.stepIndex + 1}. {step.title}</p><p className="mt-1 text-xs text-zinc-500">{step.description}</p><p className="mt-2 text-[10px] text-zinc-600">Tool: {step.toolName}</p></div><span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] ${statusTone(step.status)}`}>{step.status.replace("_", " ")}</span></div>
                    {step.error && <p className="mt-2 text-xs text-red-300">{step.error}</p>}
                  </div>)}
                  {!selectedRun.steps.length && <p className="text-sm text-zinc-500">No tools were needed for this run.</p>}
                </div>
                {result?.summary && <div className="mt-5 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.05] p-3"><p className="mb-2 text-xs font-semibold uppercase tracking-wider text-emerald-300">Completion summary</p><p className="whitespace-pre-wrap text-sm leading-6 text-zinc-200">{result.summary}</p></div>}
                {selectedRun.error && <p className="mt-4 rounded-xl border border-red-400/20 bg-red-400/[0.05] p-3 text-sm text-red-200">{selectedRun.error}</p>}
              </> : null}
          </section>
        </div>
      </div>
    </main>
  );
}
