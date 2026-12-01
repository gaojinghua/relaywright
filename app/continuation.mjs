import { randomUUID } from "node:crypto";
import { event, handoff, now } from "./store.mjs";
import { rankProfiles } from "./routing.mjs";
export function isQuotaFailure(error) {
  const obj = error.provider;
  const marker = obj?.error?.type || obj?.error || obj?.subtype;
  if (
    ["rate_limit_error", "usage_limit_reached", "rate_limit"].includes(marker)
  )
    return true;
  const message = String(obj?.result || error.message || "").trim();
  return /^(?:(?:error|api error):\s*)?(?:you(?:’|')?(?:ve| have) hit your (?:session |weekly |usage )?limit|usage limit reached|(?:weekly |session )?usage limit exceeded)/i.test(
    message,
  );
}
export function queueContinuation(db, id, run, input, trace, rows) {
  const accounts = input.allowTransfer
    ? rows.filter((q) => ["A", "B", "C"].includes(q.account))
    : rows.filter((q) => q.account === run.account);
  const oldHolds = input.holds || {},
    currentWindow = rows.find((q) => q.account === run.account);
  const reset = Math.max(
    ...[currentWindow?.five, currentWindow?.week]
      .filter((w) => w?.used >= 100)
      .map((w) => Date.parse(w.reset))
      .filter(Number.isFinite),
    Date.now() + 300000,
  );
  const holds = { ...oldHolds, [run.account]: reset };
  const ranks = rankProfiles(db.get(id), db.list(), accounts)
    .map((q) => ({
      ...q,
      ready: Math.max(
        q.ready,
        (holds[q.account] || 0) > Date.now() ? holds[q.account] : 0,
      ),
    }))
    .sort((a, b) => a.ready - b.ready);
  const target =
    ranks.find((q) => q.ready < Number.MAX_SAFE_INTEGER)?.account ||
    run.account;
  return db.change(id, (f) => {
    const saved = f.runs.find((r) => r.id === run.id);
    if (!saved || saved.state !== "running") return;
    Object.assign(saved, trace, {
      state: "limited",
      end: now(),
      error: "Claude usage limit reached",
    });
    const original = f.handoffs.find((h) => h.id === run.handoff);
    const checkpoint = {
      session: run.session,
      account: run.account,
      run: run.id,
      files: (trace.operations || [])
        .filter((o) => ["Edit", "Write"].includes(o.tool))
        .slice(-30),
      lastReply: trace.transcriptOutput?.slice(-700) || "",
      instruction:
        "Inspect the recorded edits before continuing. Keep existing work.",
    };
    const h = handoff(
      f,
      original.packet.artifact.version,
      target,
      original.packet.next,
      checkpoint,
    );
    const job = {
      id: randomUUID(),
      created: now(),
      state: "waiting",
      account: target,
      input: {
        handoff: h.id,
        kind: run.kind,
        model: run.model,
        language: input.language,
        parent: input.parent,
        allowTransfer: !!input.allowTransfer,
        holds,
        parentRun: run.id,
        attempt: run.attempt || 0,
      },
      note: "等候额度恢复",
    };
    if ((holds[target] || 0) > Date.now())
      job.nextCheck = new Date(holds[target]).toISOString();
    f.jobs ??= [];
    f.jobs.push(job);
    event(
      f,
      "Workbench",
      "Saved quota checkpoint",
      run.account + " → " + target,
      { job: job.id, run: run.id, handoff: h.id },
    );
  });
}
