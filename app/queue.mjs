import { randomUUID } from "node:crypto";
import { event, now, need, defaultPolicy } from "./store.mjs";
export function enqueue(db, id, input) {
  const f = db.get(id),
    h = f.handoffs.find((x) => x.id === input.handoff),
    p = db.setting("policy", defaultPolicy);
  need(
    h && ["A", "B", "C"].includes(h.packet.target),
    "此队列仅用于 Claude 交接包",
  );
  need(
    ["code", "comment", "revision"].includes(input.kind) &&
      p.allowed.includes(
        input.model || (input.kind === "code" ? p.code : null) || p.artifact,
      ),
    "模型或操作未获允许",
  );
  if (input.kind === "code" && ["feature", "refactor"].includes(f.type))
    need(
      f.approved === h.packet.artifact.version &&
        f.approved === f.versions.at(-1)?.n,
      "请先批准当前方案",
    );
  const job = {
    id: randomUUID(),
    created: now(),
    state: "waiting",
    account: h.packet.target,
    input: {
      handoff: h.id,
      fullContext: input.fullContext === true,
      allowTransfer: input.allowTransfer === true,
      kind: input.kind,
      model:
        input.model || (input.kind === "code" ? p.code : null) || p.artifact,
      language:
        input.language === "en"
          ? "en"
          : input.language === "zh"
            ? "zh"
            : undefined,
    },
    note: "等候官方额度核验",
  };
  return db.change(id, (f) => {
    f.jobs ??= [];
    need(
      !f.jobs.some(
        (j) =>
          ["waiting", "dispatched"].includes(j.state) &&
          j.input.handoff === h.id &&
          j.input.kind === input.kind,
      ),
      "这份交接包已有相同派单",
      409,
    );
    f.jobs.push(job);
    event(f, "工作台", "加入额度队列", "Claude " + job.account, {
      job: job.id,
    });
  });
}
export function blockedUntil(q) {
  if (
    !q ||
    q.error ||
    typeof q.five?.used !== "number" ||
    typeof q.week?.used !== "number"
  )
    return { reason: "官方额度尚待核验" };
  const full = [q.five, q.week].filter((w) => w.used >= 100);
  if (!full.length) return null;
  const resets = full.map((x) => Date.parse(x.reset)).filter(Number.isFinite);
  return {
    reason: "等候额度恢复",
    at: resets.length ? new Date(Math.max(...resets)).toISOString() : null,
  };
}
export async function pump(db, refresh, start) {
  const pending = db
    .list()
    .flatMap((f) =>
      (f.jobs || [])
        .filter((j) => j.state === "waiting")
        .map((j) => ({ flow: f.id, j })),
    )
    .sort((a, b) => a.j.created.localeCompare(b.j.created));
  if (!pending.length) return;
  const observed = db.setting("quotas", []);
  const ready = pending.filter(
    ({ j }) =>
      !j.nextCheck ||
      Date.parse(j.nextCheck) <= Date.now() ||
      (!(j.input.holds?.[j.account] > Date.now()) &&
        observed.some(
          (q) =>
            q.account === j.account &&
            Date.now() - Date.parse(q.at) < 300000 &&
            !blockedUntil(q),
        )),
  );
  if (!ready.length) return;
  const rows = await refresh(),
    used = new Set(
      db
        .list()
        .flatMap((f) =>
          f.runs.filter((r) => r.state === "running").map((r) => r.account),
        ),
    );
  for (const { flow, j } of ready) {
    const existing = db.get(flow).runs.find((r) => r.job === j.id);
    if (existing) {
      db.change(flow, (f) =>
        Object.assign(
          f.jobs.find((x) => x.id === j.id),
          {
            state: "dispatched",
            run: existing.id,
            note: "已派单",
            at: existing.time,
          },
        ),
      );
      continue;
    }
    if (used.has(j.account)) continue;
    const current = db.get(flow);
    if (
      current.runs.some((r) => r.state === "running") ||
      current.jobs.find((x) => x.id === j.id)?.state !== "waiting"
    )
      continue;
    const blocked = blockedUntil(rows.find((q) => q.account === j.account));
    if (blocked) {
      const when = Math.max(Date.now() + 90000, Date.parse(blocked.at) || 0);
      db.change(flow, (f) =>
        Object.assign(
          f.jobs.find((x) => x.id === j.id),
          { note: blocked.reason, nextCheck: new Date(when).toISOString() },
        ),
      );
      continue;
    }
    try {
      const run = start(flow, { ...j.input, job: j.id });
      used.add(j.account);
      db.change(flow, (f) => {
        const job = f.jobs.find((x) => x.id === j.id);
        Object.assign(job, {
          state: "dispatched",
          run,
          note: "已派单",
          at: now(),
        });
      });
    } catch (e) {
      db.change(flow, (f) => {
        const job = f.jobs.find((x) => x.id === j.id);
        Object.assign(job, {
          state: "failed",
          note: String(e.message),
          at: now(),
        });
      });
    }
  }
}
