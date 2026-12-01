import { blockedUntil } from "./queue.mjs";
import { defaultPolicy, need, handoff, now, event } from "./store.mjs";
import { randomUUID } from "node:crypto";
export function rankProfiles(flow, flows, quotas) {
  const choices = quotas.map((q) => {
    const block = blockedUntil(q),
      prior = flow.runs.some(
        (r) => r.account === q.account && r.state === "done" && r.session,
      ),
      active = flows.reduce(
        (n, f) =>
          n +
          f.runs.filter((r) => r.account === q.account && r.state === "running")
            .length,
        0,
      );
    return {
      account: q.account,
      prior,
      active,
      available: !block,
      ready: !block
        ? 0
        : block.at
          ? Date.parse(block.at)
          : Number.MAX_SAFE_INTEGER,
      remaining: Math.min(
        100 - (q.five?.used ?? 100),
        100 - (q.week?.used ?? 100),
      ),
    };
  });
  return choices.sort(
    (a, b) =>
      a.ready - b.ready ||
      a.active - b.active ||
      Number(b.prior) - Number(a.prior) ||
      b.remaining - a.remaining ||
      a.account.localeCompare(b.account),
  );
}
export function prepareBug(db, id, quotas, language) {
  const flow = db.get(id);
  need(
    flow.type === "bug" && flow.versions.length,
    "Save the issue description or acceptance criteria first",
  );
  const policy = db.setting("policy", defaultPolicy),
    choice = rankProfiles(flow, db.list(), quotas)[0];
  need(
    choice && choice.ready !== Number.MAX_SAFE_INTEGER,
    "No profile has verified quota or a known reset",
  );
  const model = policy.code || policy.artifact;
  need(policy.allowed.includes(model), "Model policy is invalid");
  return db.change(id, (f) => {
    need(
      !f.runs.some((r) => r.state === "running") &&
        !f.jobs?.some((j) => j.state === "waiting"),
      "A run or dispatch is already pending",
      409,
    );
    const instruction =
      language === "zh"
        ? "依据此工单修复缺陷，并给出可由独立 Codex 执行的回归验收条件。"
        : "Fix this issue and return reproducible acceptance criteria for independent Codex verification.";
    const h = handoff(f, f.versions.at(-1).n, choice.account, instruction);
    const job = {
      id: randomUUID(),
      state: "waiting",
      created: now(),
      account: choice.account,
      input: {
        handoff: h.id,
        kind: "code",
        model,
        language,
        allowTransfer: true,
      },
      note: "等候官方额度核验",
    };
    f.jobs ??= [];
    f.jobs.push(job);
    event(
      f,
      "Workbench",
      "Queued bug fix",
      "Claude " + choice.account + " → Codex",
      { job: job.id },
    );
  });
}
