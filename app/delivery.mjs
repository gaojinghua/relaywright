import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { command } from "./agents.mjs";
import { findCLI, machine } from "./machine.mjs";
import { event, need, now, safeUrl, stages } from "./store.mjs";
import { accepted, acceptanceState } from "./acceptance.mjs";
const fullSha = /^[a-f0-9]{40}$/;
const ociDigest = /^[a-z0-9]+(?:[.+_-][a-z0-9]+)*:[a-f0-9]{32,256}$/;
const phases = ["building", "ready", "syncing", "synced", "verified", "blocked"];
const mergeMethods = ["merge", "squash", "rebase"];
const locksKey = "delivery-locks";
const clean = (e) =>
  String(e?.message || e || "")
    .replace(/(?:sk-|ghp_|gho_|github_pat_|lin_api_)[\w-]+/g, "[已隐藏]")
    .slice(0, 600);
const fail = (message, status, extra = {}) =>
  Object.assign(new Error(message), { status, ...extra });
export function linkedPR(f) {
  const r = f.releases.findLast((x) => x.kind === "GitHub PR");
  const m =
    /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)\/?$/.exec(
      r?.source || "",
    );
  return m
    ? {
        repository: m[1],
        number: Number(m[2]),
        url: "https://github.com/" + m[1] + "/pull/" + m[2],
      }
    : null;
}

// A separately linked, merged release PR can carry an explicitly approved batch.
// Keep the business PR for its review and merge history. Production operations
// always use the actual release PR and require its exact merge SHA.
export function releasePR(f, origin) {
  const v = f.versions?.at(-1);
  const candidate = f.releases?.findLast(r => r.kind === "Release candidate PR");
  if (!origin || !candidate || !v || v.n !== f.approved || v.format !== "markdown") return origin;
  const sections = [...v.body.matchAll(/^`{3}relaywright-release\r?\n([\s\S]*?)\r?\n`{3}[ \t]*$/gm)];
  if (sections.length !== 1) return origin;
  try {
    const scope = JSON.parse(sections[0][1]);
    const ref = linkedPR({ releases: [{ kind: "GitHub PR", source: candidate.source }] });
    const target = readTarget(scope.target);
    if (!ref || ref.repository !== origin.repository || ref.number === origin.number ||
        scope.pr !== origin.number || scope.repository !== origin.repository || !fullSha.test(scope.merge) ||
        target.sourceSha !== candidate.revision || !v.body.includes(ref.url)) return origin;
    return { ...ref, original: origin, merge: scope.merge, target };
  } catch { return origin; }
}
const deliveryReceipts = (f, origin) => (f.delivery?.receipts || []).filter(r =>
  forPR(["sync", "verify"].includes(r.action) ? releasePR(f, origin) : origin)(r));

// Providers come only from an owner-controlled file beside the workbench data.
// Nothing reachable over HTTP writes this file or names an executable.
const within = (root, p) => {
  const rel = relative(root, p);
  return !(rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel));
};
function ownerOnly(path, message) {
  const s = statSync(path);
  need(
    (s.uid === process.getuid() || s.uid === 0) && (s.mode & 0o022) === 0,
    message,
    409,
  );
  return s;
}
export function providerFor(
  repository,
  { dir = machine.data, root = machine.root } = {},
) {
  const file = join(dir, "delivery-providers.json");
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  ownerOnly(file, "发布适配器配置须仅由本机用户可写");
  let config;
  try {
    config = JSON.parse(raw);
  } catch {
    throw fail("发布适配器配置不是有效 JSON", 409);
  }
  need(
    config && typeof config === "object" && !Array.isArray(config),
    "发布适配器配置格式无效",
    409,
  );
  const wanted = ("github.com/" + repository).toLowerCase();
  const key = Object.keys(config).find((k) => k.toLowerCase() === wanted);
  if (!key) return null;
  const exe = config[key]?.executable;
  need(
    typeof exe === "string" && isAbsolute(exe),
    "发布适配器须使用绝对路径",
    409,
  );
  let real;
  try {
    real = realpathSync(exe);
  } catch {
    throw fail("发布适配器不存在", 409);
  }
  const s = ownerOnly(real, "发布适配器须仅由本机用户可写");
  ownerOnly(dirname(real), "发布适配器须仅由本机用户可写");
  need(s.isFile() && s.mode & 0o100, "发布适配器不可执行", 409);
  need(
    !within(realpathSync(root), real),
    "发布适配器不能位于可写项目目录内",
    409,
  );
  return { repository, key, executable: real };
}
export function readTarget(t, status = 400) {
  need(
    t &&
      typeof t === "object" &&
      fullSha.test(t.sourceSha) &&
      typeof t.digest === "string" &&
      ociDigest.test(t.digest) &&
      typeof t.configRevision === "string" &&
      /^[\x21-\x7e]{1,200}$/.test(t.configRevision) &&
      Array.isArray(t.apps) &&
      t.apps.length > 0 &&
      t.apps.length <= 50 &&
      t.apps.every(
        (a) => typeof a === "string" && /^[A-Za-z0-9][\w./-]{0,119}$/.test(a),
      ),
    "发布目标格式无效",
    status,
  );
  return {
    sourceSha: t.sourceSha,
    digest: t.digest,
    configRevision: t.configRevision,
    apps: [...t.apps],
  };
}
export const sameTarget = (a, b) =>
  !!a &&
  !!b &&
  a.sourceSha === b.sourceSha &&
  a.digest === b.digest &&
  a.configRevision === b.configRevision &&
  a.apps.length === b.apps.length &&
  a.apps.every((x, i) => x === b.apps[i]);
export function readReport(j) {
  need(
    j &&
      typeof j === "object" &&
      phases.includes(j.phase) &&
      typeof j.summary === "string",
    "发布适配器返回格式无效",
    502,
  );
  const target = j.target == null ? null : readTarget(j.target, 502);
  need(
    target || ["building", "blocked"].includes(j.phase),
    "发布适配器未返回目标",
    502,
  );
  need(
    j.checks === undefined ||
      (Array.isArray(j.checks) && j.checks.every((c) => typeof c === "string")),
    "发布适配器返回格式无效",
    502,
  );
  let buildURL = "";
  if (j.buildURL)
    try {
      buildURL = safeUrl(j.buildURL);
    } catch {
      throw fail("发布适配器的构建链接无效", 502);
    }
  return {
    phase: j.phase,
    summary: j.summary.slice(0, 1200),
    target,
    buildURL,
    checks: (j.checks || []).slice(0, 60).map((c) => c.slice(0, 400)),
  };
}
// Verification counts only with a stated outcome and named checks; blank or
// placeholder strings are not evidence.
const visible = (s) => String(s || "").replace(/\s+/g, " ").trim();
export const substantive = (r) =>
  !!r &&
  visible(r.summary).length > 0 &&
  Array.isArray(r.checks) &&
  r.checks.some((c) => visible(c).length >= 3);
export async function callProvider(provider, action, input, timeout = 60000) {
  need(["status", "sync", "verify"].includes(action), "未知的发布动作");
  let out;
  try {
    out = await command(provider.executable, [action], {
      input: JSON.stringify(input),
      timeout,
      limit: 1000000,
    });
  } catch (e) {
    let message = e.message;
    try {
      const j = JSON.parse(message);
      if (typeof j?.error === "string") message = j.error;
    } catch {}
    throw fail("发布适配器返回错误：" + clean(message), 502, {
      timedOut: e.message === "运行超时",
    });
  }
  let j;
  try {
    j = JSON.parse(out);
  } catch {
    throw fail("发布适配器没有返回 JSON", 502);
  }
  if (typeof j?.error === "string")
    throw fail("发布适配器返回错误：" + clean(j.error), 502);
  return readReport(j);
}
const providerInput = (f, link, sourceSha, expected = null) => ({
  pr: link.number,
  repository: link.repository,
  sourceSha,
  expected,
  flow: f.id,
});

const gh = (args, timeout = 25000) => command(findCLI("gh"), args, { timeout });
function checkResult(c) {
  if (c.__typename === "StatusContext" || "context" in c) {
    const s = String(c.state || "").toUpperCase();
    return s === "SUCCESS"
      ? "passed"
      : ["PENDING", "EXPECTED", ""].includes(s)
        ? "pending"
        : "failed";
  }
  if (String(c.status || "").toUpperCase() !== "COMPLETED") return "pending";
  return ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(
    String(c.conclusion || "").toUpperCase(),
  )
    ? "passed"
    : "failed";
}
export async function readPR(link) {
  const d = JSON.parse(
    await gh([
      "pr",
      "view",
      String(link.number),
      "--repo",
      link.repository,
      "--json",
      "number,url,title,author,state,isDraft,headRefOid,baseRefName,mergeCommit,mergedAt,statusCheckRollup",
    ]),
  );
  need(d.number === link.number, "GitHub 返回了其他 PR", 502);
  const checks = (d.statusCheckRollup || []).map((c) => ({
    name: String(c.name || c.context || "check").slice(0, 120),
    result: checkResult(c),
  }));
  return {
    number: d.number,
    url: d.url,
    title: d.title,
    state: d.state,
    author: d.author?.login || "",
    draft: d.isDraft === true,
    head: d.headRefOid,
    base: d.baseRefName,
    merge: d.state === "MERGED" ? d.mergeCommit?.oid || null : null,
    mergedAt: d.mergedAt || null,
    checks: checks.slice(0, 80),
    checkSummary: !checks.length
      ? "none"
      : checks.some((c) => c.result === "failed")
        ? "failed"
        : checks.some((c) => c.result === "pending")
          ? "pending"
          : "passed",
  };
}
function openForAction(pr, head) {
  need(pr.state === "OPEN", "PR 当前不是打开状态", 409);
  need(!pr.draft, "草稿 PR 不能审查或合并", 409);
  need(pr.head === head, "PR 头提交已变化，请重新核对", 409);
  need(pr.checkSummary !== "failed", "PR 有未通过的检查", 409);
  need(pr.checkSummary !== "pending", "PR 检查尚未完成", 409);
}
async function approve(link, head) {
  const pr = await readPR(link);
  openForAction(pr, head);
  const login = (await gh(["api", "user", "--jq", ".login"])).trim();
  const path = "repos/" + link.repository + "/pulls/" + link.number + "/reviews";
  const own = Boolean(pr.author) && pr.author.toLowerCase() === login.toLowerCase();
  const disposition = own ? "COMMENTED" : "APPROVED";
  const note = "Reviewed in Relaywright at " + head + ". The PR author confirmed the code review for this revision.";
  const prior = JSON.parse(await gh(["api", path + "?per_page=100"])).find(
    (r) => r.user?.login === login && r.state === disposition && r.commit_id === head && (!own || r.body === note),
  );
  if (prior)
    return {
      head,
      review: prior.id,
      disposition,
      source: prior.html_url || pr.url,
      existing: true,
    };
  const r = JSON.parse(
    await gh([
      "api",
      "--method",
      "POST",
      path,
      "-f",
      "commit_id=" + head,
      "-f",
      own ? "event=COMMENT" : "event=APPROVE",
      ...(own ? ["-f", "body=" + note] : []),
    ]),
  );
  need(
    r.state === disposition && r.commit_id === head,
    "GitHub 未确认这次审查",
    502,
  );
  return { head, review: r.id, disposition, source: r.html_url || pr.url };
}
const commitURL = (link, sha) =>
  "https://github.com/" + link.repository + "/commit/" + sha;
async function merge(link, head, method) {
  const before = await readPR(link);
  if (before.state === "MERGED") {
    need(before.head === head && before.merge, "PR 已以其他提交合并", 409);
    return {
      sha: before.merge,
      head,
      mergedAt: before.mergedAt,
      source: commitURL(link, before.merge),
      existing: true,
    };
  }
  openForAction(before, head);
  // --match-head-commit lets GitHub refuse a moved head; protection rules
  // still apply because no admin override is requested.
  let failure = null;
  await gh(
    [
      "pr",
      "merge",
      String(link.number),
      "--repo",
      link.repository,
      "--" + method,
      "--match-head-commit",
      head,
    ],
    90000,
  ).catch((e) => (failure = e));
  const after = await readPR(link).catch(() => null);
  if (after?.state === "MERGED" && after.head === head && after.merge)
    return {
      sha: after.merge,
      head,
      method,
      mergedAt: after.mergedAt,
      source: commitURL(link, after.merge),
    };
  throw failure || fail("GitHub 尚未确认合并", 502);
}
// Only the PR's own merge commit may be released; a newer commit could carry
// changes nobody reviewed in this flow.
async function mergedSource(link, target) {
  if (link.original) {
    need(sameTarget(link.target, target), "候选与已批准的发布范围不一致", 409);
    const original = await readPR(link.original);
    need(original.merge === link.merge && original.base, "业务 PR 合并提交已变化", 409);
    const comparison = JSON.parse(await gh(["api", "repos/" + link.repository + "/compare/" + original.merge + "..." + target.sourceSha, "--jq", "{status,base:.merge_base_commit.sha}"]));
    need(comparison.status === "ahead" && comparison.base === original.merge, "发布 PR 未包含业务 PR", 409);
  }
  const pr = await readPR(link);
  need(
    pr.state === "MERGED" && fullSha.test(pr.merge || ""),
    "PR 尚未合并",
    409,
  );
  need(target.sourceSha === pr.merge, "发布目标不是此 PR 的合并提交", 409);
  return pr;
}
const report = (r) => ({
  phase: r.phase,
  summary: r.summary,
  target: r.target,
  buildURL: r.buildURL,
  checks: r.checks,
});
async function sync(f, link, provider, expected) {
  const pr = await mergedSource(link, expected);
  const repo = JSON.parse(
    await gh(["repo", "view", link.repository, "--json", "defaultBranchRef"]),
  );
  need(pr.base === repo.defaultBranchRef?.name, "PR 未合并到默认分支", 409);
  // Always re-read before acting, including after an interrupted attempt.
  const status = await callProvider(
    provider,
    "status",
    providerInput(f, link, pr.merge),
  );
  need(sameTarget(status.target, expected), "发布目标已变化，请重新核对", 409);
  if (["synced", "verified"].includes(status.phase))
    return { ...report(status), existing: true };
  need(status.phase === "ready", "当前发布状态不可同步", 409);
  let out;
  try {
    out = await callProvider(
      provider,
      "sync",
      providerInput(f, link, pr.merge, expected),
      30 * 60000,
    );
  } catch (e) {
    if (e.timedOut) e.interrupted = true;
    throw e;
  }
  if (out.phase === "syncing")
    throw fail("发布适配器仍在同步，重试前会重新读取状态", 502, {
      interrupted: true,
      report: report(out),
    });
  if (
    !["synced", "verified"].includes(out.phase) ||
    !sameTarget(out.target, expected)
  )
    throw fail("发布适配器未确认同步此目标：" + out.summary, 502, {
      report: report(out),
    });
  return report(out);
}
async function verify(f, link, provider, expected) {
  const pr = await mergedSource(link, expected);
  const status = await callProvider(
    provider,
    "status",
    providerInput(f, link, pr.merge),
  );
  need(sameTarget(status.target, expected), "发布目标已变化，请重新核对", 409);
  need(
    ["synced", "verified"].includes(status.phase),
    "生产环境尚未同步此目标",
    409,
  );
  const out = await callProvider(
    provider,
    "verify",
    providerInput(f, link, pr.merge, expected),
    10 * 60000,
  );
  // Success needs the provider's own verified phase, the same target and a
  // non-blank summary with named checks.
  if (out.phase !== "verified" || !sameTarget(out.target, expected))
    throw fail("线上验证未通过：" + out.summary, 502, { report: report(out) });
  if (!substantive(out))
    throw fail("发布适配器未提供实质验证证据", 502, { report: report(out) });
  return report(out);
}

const receipts = (f) => (f.delivery ??= { receipts: [] }).receipts;
// Receipts only count for the PR they were issued against; relinking another
// PR, even one at the same head SHA, starts from nothing.
const forPR = (link) => (r) =>
  !!link &&
  String(r.repository || "").toLowerCase() === link.repository.toLowerCase() &&
  r.pr === link.number;
const reviewedAt = (link, head) => (r) =>
  forPR(link)(r) &&
  r.action === "review" &&
  r.state === "succeeded" &&
  r.head === head;
const lockKey = (repository, digest) =>
  repository.toLowerCase() + "@" + digest;
export function startDelivery(db, id, b) {
  need(
    ["review", "merge", "sync", "verify"].includes(b.action),
    "未知的交付操作",
  );
  const flow = db.get(id);
  const original = linkedPR(flow);
  const link = ["sync", "verify"].includes(b.action) ? releasePR(flow, original) : original;
  need(link, "请先关联此流程的 GitHub PR", 409);
  const receipt = {
    id: randomUUID(),
    action: b.action,
    state: "running",
    started: now(),
    repository: link.repository,
    pr: link.number,
  };
  let provider = null;
  if (b.action === "review" || b.action === "merge") {
    need(fullSha.test(b.head || ""), "请先读取 PR 头提交");
    receipt.head = b.head;
  }
  if (b.action === "merge") {
    need(mergeMethods.includes(b.method), "未知的合并方式");
    receipt.method = b.method;
  }
  if (b.action === "sync" || b.action === "verify") {
    receipt.target = readTarget(b.expected);
    provider = providerFor(link.repository);
    need(provider, "此仓库没有配置发布适配器", 409);
  }
  db.change(id, (f) => {
    const list = receipts(f);
    need(
      !list.some((r) => r.state === "running"),
      "已有交付操作正在执行",
      409,
    );
    if (b.action === "review")
      need(
        !list.some(reviewedAt(link, receipt.head)),
        "此提交已在工作台审查",
        409,
      );
    if (b.action === "merge")
      need(
        list.some(reviewedAt(link, receipt.head)),
        "请先在工作台审查当前头提交",
        409,
      );
    if (b.action === "sync") {
      const key = lockKey(link.repository, receipt.target.digest),
        locks = db.setting(locksKey, {}),
        held = locks[key];
      need(held?.state !== "running", "相同镜像正在同步", 409);
      need(held?.state !== "succeeded", "此镜像已同步，不再重复提交", 409);
      receipt.previous = held?.state || null;
      locks[key] = {
        flow: id,
        receipt: receipt.id,
        state: "running",
        at: now(),
      };
      db.set(locksKey, locks);
    }
    list.push(receipt);
    event(
      f,
      "Local user",
      "请求交付操作",
      b.action + " · " + (receipt.head || receipt.target.digest),
    );
  });
  void run(db, id, receipt, link, provider);
  return receipt;
}
async function run(db, id, receipt, link, provider) {
  let state = "succeeded",
    result = null,
    error = null;
  try {
    const f = db.get(id),
      t = receipt.target;
    result =
      receipt.action === "review"
        ? await approve(link, receipt.head)
        : receipt.action === "merge"
          ? await merge(link, receipt.head, receipt.method)
          : receipt.action === "sync"
            ? await sync(f, link, provider, t)
            : await verify(f, link, provider, t);
  } catch (e) {
    state = e.interrupted ? "interrupted" : "failed";
    error = clean(e);
    result = e.report || null;
  }
  // The lock and the receipt settle in one transaction so a relaunch never
  // sees one finished without the other.
  db.change(id, (f) => {
    if (receipt.action === "sync") {
      const key = lockKey(link.repository, receipt.target.digest),
        locks = db.setting(locksKey, {});
      if (locks[key]?.receipt === receipt.id) {
        locks[key].state = state;
        locks[key].at = now();
        db.set(locksKey, locks);
      }
    }
    const r = receipts(f).find((x) => x.id === receipt.id);
    Object.assign(r, { state, ended: now() });
    if (result) r.result = result;
    if (error) r.error = error;
    event(
      f,
      receipt.action === "review" || receipt.action === "merge"
        ? "GitHub"
        : "Delivery provider",
      state === "succeeded" ? "交付操作完成" : "交付操作未完成",
      receipt.action + " · " + (error || result?.sha || result?.phase || ""),
    );
    if (state !== "succeeded" || f.type === "review") return;
    if (receipt.action === "sync") f.stage = Math.max(f.stage, 4);
    if (receipt.action === "verify") {
      if (accepted(f)) f.stage = stages[f.type].length - 1;
      else {
        f.stage = Math.max(f.stage, 4);
        event(
          f,
          "Workbench",
          "移动端显示验收尚未完成",
          acceptanceState(f).code,
        );
      }
    }
  });
}
export function recoverDelivery(db) {
  for (const flow of db.list()) {
    // Only reopen a flow whose last closing action was automated verification.
    // A later manual stage decision is authoritative.
    if (flow.type !== "review" && flow.stage === stages[flow.type].length - 1) {
      const lastClosure = flow.events.findLast(e =>
        (e.actor === "Local user" && e.title.startsWith("进入")) ||
        (e.actor === "Delivery provider" && e.title === "交付操作完成" && e.detail.startsWith("verify · ")));
      const verified = flow.delivery?.receipts?.findLast(r => r.action === "verify" && r.state === "succeeded");
      if (lastClosure?.actor === "Delivery provider" && verified && !substantive(verified.result))
        db.change(flow.id, f => {
          f.stage = stages[f.type].length - 2;
          event(f, "Workbench", "重新打开线上验证", "此前的验证记录缺少具体检查结果");
        });
    }
    if (flow.delivery?.receipts?.some((r) => r.state === "running"))
      db.change(flow.id, (f) => {
        for (const r of f.delivery.receipts)
          if (r.state === "running") {
            r.state = "interrupted";
            r.ended = now();
            r.error = "服务已重新启动，重试前会先读取实际发布状态";
          }
      });
  }
  const locks = db.setting(locksKey, {});
  let changed = false;
  for (const lock of Object.values(locks))
    if (lock.state === "running") {
      lock.state = "interrupted";
      changed = true;
    }
  if (changed) db.set(locksKey, locks);
}

export function deliveryStages(
  f,
  { link, pr, prError, provider: p, providerError, configured, releaseMerge },
) {
  const list = deliveryReceipts(f, link),
    last = (action) => list.findLast((r) => r.action === action);
  const acc = acceptanceState(f),
    a = f.acceptance;
  const out = [];
  const evidenceURL = (id) =>
    (id && f.evidence.find((e) => e.id === id)?.url) || "";
  out.push(
    acc.required
      ? {
          key: "repro",
          state: ["missing-reply", "missing-before"].includes(acc.code)
            ? "blocked"
            : "done",
          code:
            acc.code === "missing-reply"
              ? "reply-missing"
              : acc.code === "missing-before"
                ? "before-missing"
                : "bound",
          source: a.reply?.incident || "",
          evidence: evidenceURL(a.before?.evidence),
        }
      : {
          key: "repro",
          state: f.evidence.length ? "done" : "skipped",
          code: f.evidence.length ? "evidence" : "not-required",
        },
  );
  const review = last("review"),
    merging = last("merge");
  // Same rule as the merge gate in startDelivery.
  const reviewed = !!pr && list.some(reviewedAt(link, pr.head));
  const open = pr?.state === "OPEN";
  const clear =
    open && !pr.draft && ["passed", "none"].includes(pr.checkSummary);
  const r = !link
    ? { state: "pending", code: "no-pr" }
    : !pr
      ? { state: "failed", code: "pr-error", error: prError }
      : pr.state === "MERGED"
        ? { state: "done", code: "merged", sha: pr.head }
        : !open
          ? { state: "blocked", code: "closed" }
          : review?.state === "running"
            ? { state: "active", code: "running" }
            : reviewed
              ? { state: "done", code: "reviewed", sha: pr.head }
              : pr.draft
                ? { state: "blocked", code: "draft" }
                : pr.checkSummary === "failed"
                  ? { state: "blocked", code: "checks-failed" }
                  : pr.checkSummary === "pending"
                    ? { state: "active", code: "checks-pending" }
                    : {
                        state: "ready",
                        code: review?.error ? "retry" : "ready",
                        sha: pr.head,
                        error: review?.error,
                      };
  out.push({ key: "review", source: pr?.url || link?.url || "", ...r });
  const m = !pr
    ? { state: "pending", code: "waiting" }
    : pr.state === "MERGED"
      ? {
          state: "done",
          code: "merged",
          sha: pr.merge,
          source: pr.merge ? commitURL(link, pr.merge) : pr.url,
        }
      : !open
        ? { state: "blocked", code: "closed" }
        : merging?.state === "running"
          ? { state: "active", code: "running" }
          : reviewed && clear
            ? {
                state: "ready",
                code: merging?.error ? "retry" : "ready",
                sha: pr.head,
                error: merging?.error,
              }
            : { state: "pending", code: "needs-review" };
  out.push({ key: "merge", ...m });
  const merged = pr?.state === "MERGED" && !!pr.merge;
  const onCommit = !p?.target || p.target.sourceSha === (releaseMerge || pr?.merge);
  const b = !merged
    ? { state: "pending", code: "waiting-merge" }
    : !configured
      ? {
          state: "blocked",
          code: providerError ? "provider-error" : "no-provider",
          error: providerError,
        }
      : !p
        ? { state: "failed", code: "provider-error", error: providerError }
        : !onCommit
          ? { state: "blocked", code: "other-commit" }
          : p.phase === "building"
            ? { state: "active", code: "building" }
            : p.phase === "blocked" && !p.target
              ? { state: "blocked", code: "blocked" }
              : { state: "done", code: "built", digest: p.target.digest };
  out.push({
    key: "build",
    source: p?.buildURL || "",
    summary: p?.summary || "",
    ...b,
  });
  const target = b.state === "done" ? p.target : null;
  const syncing = last("sync"),
    verifying = last("verify");
  const forTarget = (x) => x && sameTarget(x.target, target);
  const s =
    b.state !== "done"
      ? { state: "pending", code: "waiting" }
      : syncing?.state === "running"
        ? { state: "active", code: "running" }
        : ["synced", "verified"].includes(p.phase)
          ? { state: "done", code: "synced" }
          : p.phase === "syncing"
            ? { state: "active", code: "syncing" }
            : p.phase === "blocked"
              ? { state: "blocked", code: "blocked" }
              : {
                  state: "ready",
                  code:
                    forTarget(syncing) && syncing.state !== "succeeded"
                      ? "retry"
                      : "ready",
                  error: forTarget(syncing) ? syncing.error : undefined,
                };
  out.push({ key: "sync", target, ...s });
  const v =
    s.state !== "done"
      ? { state: "pending", code: "waiting" }
      : verifying?.state === "running"
        ? { state: "active", code: "running" }
        : forTarget(verifying) &&
            verifying.state === "succeeded" &&
            substantive(verifying.result)
          ? {
              state: "done",
              code: "verified",
              checks: verifying.result.checks,
              source: verifying.result.buildURL,
            }
          : p.phase === "verified" && substantive(p)
            ? { state: "done", code: "provider-verified", checks: p.checks }
            : forTarget(verifying) && verifying.state === "failed"
              ? {
                  state: "failed",
                  code: "failed",
                  error: verifying.error,
                  checks: verifying.result?.checks || [],
                }
              : { state: "ready", code: "ready" };
  out.push({ key: "verify", target, ...v });
  if (acc.required)
    out.push({
      key: "acceptance",
      state: acc.satisfied ? "done" : "blocked",
      code: acc.code,
      evidence: evidenceURL(a.after?.evidence),
    });
  return out;
}
// Read-only: GitHub and provider status are read, nothing on the flow changes.
export async function deliveryStatus(f) {
  const link = linkedPR(f);
  const view = {
    link,
    pr: null,
    prError: null,
    provider: null,
    providerError: null,
    configured: null,
  };
  if (link) {
    try {
      view.pr = await readPR(link);
    } catch (e) {
      view.prError = clean(e);
    }
    let provider = null;
    try {
      provider = providerFor(link.repository);
      view.configured = provider?.key || null;
    } catch (e) {
      view.providerError = clean(e);
    }
    if (provider && view.pr?.state === "MERGED" && view.pr.merge)
      try {
        const deployment = releasePR(f, link);
        const selected = deployment.original ? await mergedSource(deployment, deployment.target) : view.pr;
        view.releaseMerge = selected.merge;
        view.releasePR = deployment.original ? deployment.url : null;
        view.provider = await callProvider(provider, "status", providerInput(f, deployment, selected.merge));
        if (deployment.original && !sameTarget(view.provider.target, deployment.target)) {
          view.provider = { ...view.provider, phase: "blocked", target: null, summary: "候选已变化，需重新确认发布范围" };
        }
      } catch (e) {
        view.providerError = clean(e);
      }
  }
  const steps = deliveryStages(f, view);
  const a = f.acceptance;
  return {
    ...view,
    stages: steps,
    target: steps.find((s) => s.key === "sync").target,
    receipts: (f.delivery?.receipts || []).slice(-30),
    acceptance: {
      surface: f.surface || "",
      ...acceptanceState(f),
      reply: a?.reply || null,
      before: a?.before || null,
      after: a?.after || null,
    },
    rev: f.rev,
  };
}
export function deliveryLines(f, en) {
  const list = deliveryReceipts(f, linkedPR(f)),
    lines = [];
  const done = (action) =>
    list.findLast(
      (r) =>
        r.action === action &&
        r.state === "succeeded" &&
        (action !== "verify" || substantive(r.result)),
    );
  const review = done("review"),
    merged = done("merge"),
    synced = done("sync"),
    verified = done("verify");
  if (review)
    lines.push((en ? "GitHub review" : "GitHub 审查") + " · " + review.head);
  if (merged)
    lines.push((en ? "Merge commit" : "合并提交") + " · " + merged.result.sha);
  if (synced)
    lines.push(
      (en ? "Production sync" : "生产同步") +
        " · " +
        synced.target.digest +
        " · " +
        synced.target.apps.join(", "),
    );
  if (verified)
    lines.push(
      (en ? "Online verification" : "线上验证") +
        " · " +
        verified.result.summary,
    );
  const acc = acceptanceState(f);
  if (acc.required)
    lines.push(
      (en ? "Mobile visual acceptance" : "移动端显示验收") +
        " · " +
        (acc.satisfied
          ? en
            ? "accepted"
            : "已通过"
          : en
            ? "pending original reply and iOS Simulator evidence"
            : "待原始回复与 iOS Simulator 证据"),
    );
  return lines;
}
