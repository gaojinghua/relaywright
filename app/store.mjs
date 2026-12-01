import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
export const stages = {
  feature: ["需求", "方案讨论", "代码实现", "独立验证", "发布", "端侧确认"],
  bug: ["复现", "定位", "修复", "回归", "发布", "端侧确认"],
  refactor: [
    "现状分析",
    "方案讨论",
    "迁移实现",
    "等价验证",
    "发布",
    "端侧确认",
  ],
  review: ["提交差异", "审查", "处理意见", "复核", "结论"],
};
export const models = {
  "fable-high": ["claude-fable-5-2", "high"],
  "fable-xhigh": ["claude-fable-5-2", "xhigh"],
  "opus-high": ["claude-opus-5-5", "high"],
  "opus-xhigh": ["claude-opus-5-5", "xhigh"],
};
export const defaultPolicy = {
  allowed: Object.keys(models),
  artifact: "fable-high",
  code: "opus-high",
  alternate: "opus-xhigh",
  speed: "standard",
  remind: true,
  trace: "expanded",
};
export const now = () => new Date().toISOString();
export const digest = (s) => createHash("sha256").update(s).digest("hex");
export function need(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status });
}
export function str(value, max = 12000) {
  need(
    typeof value === "string" && value.trim().length > 0 && value.length <= max,
    "内容为空或超出长度限制",
  );
  return value.trim();
}
export function safeUrl(value) {
  if (!value) return "";
  let u;
  try {
    u = new URL(value);
  } catch {}
  need(
    u && u.protocol === "https:" && !u.username && !u.password,
    "需要有效的 HTTPS 来源链接",
  );
  return u.href;
}
export function validatePolicy(p) {
  need(
    p &&
      Array.isArray(p.allowed) &&
      p.allowed.length > 0 &&
      p.allowed.every((id) => Object.hasOwn(models, id)),
    "请至少允许一个有效模型组合",
  );
  need(
    p.allowed.includes(p.artifact) &&
      p.allowed.includes(p.code || p.artifact) &&
      p.allowed.includes(p.alternate),
    "默认与备选须在允许范围内",
  );
  need(p.speed === "standard", "目前执行器使用标准速度");
  return {
    allowed: [...new Set(p.allowed)],
    artifact: p.artifact,
    code: p.code || p.artifact,
    alternate: p.alternate,
    speed: "standard",
    remind: p.remind === true,
    trace: p.trace === "compact" ? "compact" : "expanded",
  };
}
export function makeFlow({
  title,
  type = "feature",
  issue = "",
  url = "",
  workspace = "",
  linearState = "",
  id = randomUUID(),
}) {
  need(Object.hasOwn(stages, type), "未知的流程类型");
  return {
    id,
    title: str(title, 180),
    type,
    issue,
    url: safeUrl(url),
    workspace,
    linearState,
    stage: 0,
    rev: 0,
    updated: now(),
    versions: [],
    approved: null,
    comments: [],
    events: [],
    evidence: [],
    releases: [],
    runs: [],
    handoffs: [],
    owner: null,
  };
}
export function event(f, actor, title, detail = "", extra = {}) {
  f.events.push({
    id: randomUUID(),
    time: now(),
    actor,
    title,
    detail,
    ...extra,
  });
}
export function version(
  f,
  { body, title, format = "markdown", source = "", base },
  author = "Local user",
) {
  const prev = f.versions.at(-1);
  if (base !== undefined)
    need(base === (prev?.n || 0), "已有新版本，请重新载入后再编辑", 409);
  need(["markdown", "html", "text"].includes(format), "未知文档格式");
  need(
    typeof body === "string" && body.trim() && body.length <= 350000,
    "正文为空或过长",
  );
  const v = {
    n: (prev?.n || 0) + 1,
    title: str(title || f.title, 180),
    body,
    format,
    source: safeUrl(source),
    author,
    time: now(),
    hash: digest(body),
  };
  f.versions.push(v);
  event(f, author, "保存 Artifact v" + v.n, v.title);
  return v;
}
export function addComment(
  f,
  { n, quote = "", start = null, end = null, text, parent = null },
  author = "Local user",
) {
  const v = f.versions.find((x) => x.n === n);
  need(v, "找不到这个版本");
  let anchor = null;
  if (parent) {
    const c = f.comments.find((x) => x.id === parent);
    need(c && c.n === n, "回复不属于此版本");
    anchor = c.anchor;
  } else if (quote) {
    need(
      Number.isInteger(start) &&
        Number.isInteger(end) &&
        end > start &&
        v.body.slice(start, end) === quote,
      "选区与版本内容不一致，请重新选择",
    );
    anchor = { start, end, quote };
  }
  const c = {
    id: randomUUID(),
    n,
    text: str(text, 18000),
    anchor,
    parent,
    author,
    time: now(),
    resolved: false,
  };
  f.comments.push(c);
  event(f, author, "评论 Artifact v" + n, c.text.slice(0, 100), {
    comment: c.id,
  });
  return c;
}
export function handoff(f, n, target, next, checkpoint = null) {
  need(["A", "B", "C", "Codex"].includes(target), "请选择可用执行者");
  const v = f.versions.find((x) => x.n === n);
  need(v, "选择要交接的不可变版本");
  const notes = f.comments
    .filter(
      (c) =>
        c.n === v.n &&
        !c.resolved &&
        !f.comments.find((p) => p.id === c.parent)?.resolved,
    )
    .map((c) => ({
      id: c.id,
      parent: c.parent || null,
      author: c.author,
      anchor: c.anchor,
      quote: c.anchor?.quote || "",
      text: c.text,
    }));
  const packet = {
    flow: f.id,
    issue: f.issue,
    title: f.title,
    artifact: {
      version: v.n,
      title: v.title,
      format: v.format,
      hash: v.hash,
      body: v.body,
    },
    comments: notes,
    workspace: f.workspace,
    next: str(next, 2200),
    target,
  };
  if (checkpoint) packet.checkpoint = checkpoint;
  const prior = f.runs
    .filter((r) => r.state === "done")
    .slice(-2)
    .map((r) => ({
      run: r.id,
      session: r.session,
      agent: r.agent,
      account: r.account,
      result:
        r.qa?.verdict === "failed"
          ? JSON.stringify({
              summary: r.qa.summary,
              checks: r.qa.checks,
              followUp: r.qa.followUp,
            })
          : (r.output || "").slice(-2400),
    }));
  if (prior.length) packet.previousResults = prior;
  const h = {
    id: randomUUID(),
    time: now(),
    packet,
    hash: digest(JSON.stringify(packet)),
  };
  f.handoffs.push(h);
  event(
    f,
    "Local user",
    "冻结交接包 → " + target,
    "Artifact v" + v.n + " · " + notes.length + " 条讨论",
    { handoff: h.id },
  );
  return h;
}
export function openStore(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "workbench.sqlite");
  const db = new DatabaseSync(path);
  chmodSync(path, 0o600);
  db.exec(
    "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS flows(id TEXT PRIMARY KEY, payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, payload TEXT NOT NULL);",
  );
  const get = (id) => {
    const row = db.prepare("SELECT payload FROM flows WHERE id=?").get(id);
    need(row, "找不到该流程", 404);
    return JSON.parse(row.payload);
  };
  const save = (f) => {
    db.prepare(
      "INSERT INTO flows VALUES(?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
    ).run(f.id, JSON.stringify(f));
    return f;
  };
  const change = (id, fn) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const f = get(id);
      fn(f);
      f.rev++;
      f.updated = now();
      save(f);
      db.exec("COMMIT");
      return f;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  return {
    dir,
    db,
    get,
    save,
    change,
    list: () =>
      db
        .prepare("SELECT payload FROM flows ORDER BY rowid DESC")
        .all()
        .map((r) => JSON.parse(r.payload)),
    setting: (key, def = null) => {
      const r = db.prepare("SELECT payload FROM settings WHERE k=?").get(key);
      return r ? JSON.parse(r.payload) : def;
    },
    set: (k, v) =>
      db
        .prepare(
          "INSERT INTO settings VALUES(?,?) ON CONFLICT(k) DO UPDATE SET payload=excluded.payload",
        )
        .run(k, JSON.stringify(v)),
  };
}
