import http from "node:http";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID, randomBytes } from "node:crypto";
import {
  openStore,
  digest,
  makeFlow,
  now,
  event,
  version,
  addComment,
  handoff,
  defaultPolicy,
  validatePolicy,
  need,
  str,
  safeUrl,
  stages,
} from "./app/store.mjs";
import {
  quotas,
  startRun,
  openOriginal,
  workspace,
  command,
} from "./app/agents.mjs";
import { linearConnection, pullRequest, argo } from "./app/integrations.mjs";
import { enqueue, pump } from "./app/queue.mjs";
import { providerStatus, login, authState } from "./app/connections.mjs";
import { prepareBug, rankProfiles } from "./app/routing.mjs";
import { recoverRun } from "./app/codex-receipt.mjs";
import { buildRun, appleRelease } from "./app/release.mjs";
import { capture, captureForQA, captureSimulator, bootedSimulators } from "./app/capture.mjs";
import { machine, updateMachine } from "./app/machine.mjs";
import {
  deliveryStatus,
  startDelivery,
  recoverDelivery,
  deliveryLines,
} from "./app/delivery.mjs";
import {
  surfaces,
  captureMethods,
  requirementFor,
  classify,
  bindReply,
  bindEvidence,
  simulatorImport,
  accepted,
  reopenIfUnaccepted,
} from "./app/acceptance.mjs";
const here = dirname(fileURLToPath(import.meta.url)),
  data = machine.data;
let projectRoot = machine.root;
const port = Number(process.env.PORT || 4399),
  origin = "http://127.0.0.1:" + port;
const db = openStore(data),
  linear = linearConnection(db, origin),
  csrf = randomBytes(24).toString("hex");

for (const flow of db.list())
  if (flow.runs.some((r) => r.state === "running"))
    db.change(flow.id, (f) => {
      for (const r of f.runs)
        if (r.state === "running") {
          r.state = "interrupted";
          r.error = "服务已重新启动，请核对原会话后再继续。";
        }
    });
recoverDelivery(db);
// Records closed before the acceptance rules existed, or whose evidence was
// replaced since, go back to Release instead of staying silently resolved.
for (const flow of db.list())
  if (flow.stage === stages[flow.type].length - 1 && !accepted(flow))
    db.change(flow.id, (f) => reopenIfUnaccepted(f));
let fetching = null;
async function refresh() {
  if (!fetching)
    fetching = quotas()
      .then((rows) => {
        const prev = db.setting("quotas", []);
        db.set(
          "quotas",
          rows.map((r) => {
            if (!r.error) return r;
            const prior = prev.find((q) => q.account === r.account);
            const lastGoodAt =
              prior?.lastGoodAt ||
              (!prior?.error && prior?.five && prior.week ? prior.at : null);
            return { ...prior, ...r, lastGoodAt };
          }),
        );
      })
      .finally(() => (fetching = null));
  await fetching;
  return db.setting("quotas", []);
}
function summary(f) {
  const v = f.versions.at(-1);
  return {
    id: f.id,
    title: f.title,
    type: f.type,
    issue: f.issue,
    linearState: f.linearState,
    stage: f.stage,
    updated: f.updated,
    owner: f.owner,
    approved: f.approved,
    version: v?.n,
    runCount: f.runs.length,
    traceDiff: f.runs.filter((r) => r.matched === false).length,
  };
}
const staticFiles = {
  "/": "web/index.html",
  "/app.js": "web/app.js",
  "/actions.js": "web/actions.js",
  "/design.css": "web/design.css",
  "/work.css": "web/work.css",
  "/icons.js": "web/icons.js",
  "/document.js": "web/document.js",
  "/version-diff.mjs": "web/version-diff.mjs",
  "/integrations.js": "web/integrations.js",
  "/delivery.js": "web/delivery.js",
  "/locale.js": "web/locale.js",
};
const staticContents = new Map(
  Object.entries(staticFiles).map(([route, file]) => [
    route,
    readFileSync(join(here, file)),
  ]),
);
const mimes = {
  ".css": "text/css",
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".html": "text/html",
};
function json(res, body, status = 200) {
  res.writeHead(status, {
    "Content-Type": "application/json;charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}
async function bytes(req, max) {
  const b = [];
  let n = 0;
  for await (const txn of req) {
    n += txn.length;
    need(n <= max, "文件过大", 413);
    b.push(txn);
  }
  return Buffer.concat(b);
}
const inflight = new Set();
async function once(key, fn) {
  need(!inflight.has(key), "相同操作正在处理", 409);
  inflight.add(key);
  try {
    return await fn();
  } finally {
    inflight.delete(key);
  }
}
function importedIssue(snapshot) {
  const id = str(snapshot.identifier || snapshot.id, 80)
    .trim()
    .toUpperCase();
  const url = new URL(str(snapshot.url, 1200));
  const match = /^\/[^/]+\/issue\/([a-z][a-z0-9]*-\d+)(?:\/|$)/i.exec(
    url.pathname,
  );
  need(
    url.protocol === "https:" &&
      url.hostname === "linear.app" &&
      !url.username &&
      !url.password &&
      !url.port &&
      match?.[1].toUpperCase() === id,
    "Issue ID must match its Linear URL",
  );
  const status =
    typeof snapshot.status === "string"
      ? snapshot.status
      : snapshot.state?.name;
  return {
    id,
    url: url.origin + url.pathname,
    title: str(snapshot.title, 180),
    status: String(status || "").slice(0, 100),
    description: String(snapshot.description || "").slice(0, 350000),
  };
}
function writebackText(f, language = "zh") {
  const en = language === "en",
    englishStages = {
      feature: [
        "Intake",
        "Design review",
        "Implementation",
        "Independent QA",
        "Release",
        "Client rollout",
      ],
      bug: [
        "Reproduce",
        "Diagnose",
        "Fix",
        "Regression",
        "Release",
        "Client rollout",
      ],
      refactor: [
        "Baseline",
        "Design review",
        "Migration",
        "Parity checks",
        "Release",
        "Client rollout",
      ],
      review: [
        "Submit changes",
        "Review",
        "Address feedback",
        "Recheck",
        "Decision",
      ],
    };
  const latest = f.versions.at(-1)?.n,
    approved = latest && f.approved === latest;
  const lines = [
    f.title,
    (en ? "Stage" : "阶段") +
      " · " +
      (en ? englishStages : stages)[f.type][f.stage],
    "Artifact · " +
      (latest ? "v" + latest + " · " : "") +
      (approved
        ? en
          ? "approved"
          : "已批准"
        : en
          ? "awaiting approval"
          : "尚未批准"),
  ];
  for (const e of f.evidence)
    lines.push(
      (en ? "Evidence" : "验证证据") +
        " · " +
        [e.platform, e.environment, e.build, e.name, e.review?.verdict]
          .filter(Boolean)
          .join(" / "),
    );
  for (const r of f.releases) {
    const kind = en
      ? { 构建产物: "Build artifact", 线上版本: "Production revision" }[
          r.kind
        ] || r.kind
      : r.kind;
    lines.push(
      [kind, r.title, r.status, r.revision, r.source]
        .filter(Boolean)
        .join(" · "),
    );
  }
  lines.push(...deliveryLines(f, en));
  return lines.join("\n");
}
const server = http.createServer(async (req, res) => {
  try {
    need(req.headers.host === "127.0.0.1:" + port, "无效本机来源", 403);
    const url = new URL(req.url, origin),
      path = url.pathname,
      method = req.method;
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    if (path === "/oauth/linear/callback" && method === "GET") {
      let status,
        http = 200;
      try {
        status = await linear.callback(
          url.searchParams.get("code"),
          url.searchParams.get("state"),
          url.searchParams.get("error"),
        );
      } catch (e) {
        http = e.status || 502;
        status = http === 403 ? "expired" : "failed";
      }
      const messages = {
        connected: ["Linear 已连接", "Linear connected"],
        denied: ["已取消 Linear 授权", "Linear authorization cancelled"],
        expired: [
          "授权链接已过期或无效，请返回工作台重试",
          "This link is invalid or expired. Retry from the workbench.",
        ],
        failed: [
          "Linear 授权未完成，请返回工作台重试",
          "Linear authorization failed. Retry from the workbench.",
        ],
      };
      const [zh, en] = messages[status];
      res.writeHead(http, {
        "Content-Type": "text/html;charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      });
      res.end(
        '<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Relaywright · Linear</title><style>body{font:17px system-ui;max-width:36rem;margin:15vh auto;padding:1.5rem;background:#f7f7fa;color:#202234}a{display:inline-block;margin:1rem 1.4rem 0 0;color:#37359a}</style><main><p>Relaywright / Linear</p><h1>' +
          zh +
          '</h1><p lang="en">' +
          en +
          '</p><a href="relaywright://connections">返回 Mac App · Open Relaywright</a><a href="/#connections">网页版 · Web workbench</a></main></html>',
      );
      return;
    }
    need(
      req.headers["sec-fetch-site"] !== "cross-site" ||
        (method === "GET" && path === "/"),
      "跨来源请求被拒绝",
      403,
    );
    if (method === "GET" && Object.hasOwn(staticFiles, path)) {
      const f = join(here, staticFiles[path]);
      const html = path === "/";
      const body = staticContents.get(path);
      res.writeHead(200, {
        "Content-Type": mimes[extname(f)] + ";charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      });
      res.end(html ? body.toString().replace("WORKBENCH_CSRF", csrf) : body);
      return;
    }
    const artifactPath = /^\/artifact\/([a-zA-Z0-9-]+)\/(\d+)$/.exec(path);
    if (method === "GET" && artifactPath) {
      const v = db
        .get(artifactPath[1])
        .versions.find((v) => v.n === Number(artifactPath[2]));
      need(v && v.format === "html", "预览不存在", 404);
      res.writeHead(200, {
        "Content-Type": "text/html;charset=utf-8",
        "Cache-Control": "no-store",
        "X-Frame-Options": "SAMEORIGIN",
        "Content-Security-Policy":
          "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'",
      });
      res.end(
        v.body +
          '<script>document.addEventListener("selectionchange",()=>parent.postMessage({type:"relaywright-selection",text:String(getSelection()).slice(0,18000)},"*"))</script>',
      );
      return;
    }
    if (method === "GET" && path.startsWith("/evidence/")) {
      const id = path.slice(10);
      need(/^[a-f0-9-]{36}\.(png|jpg|webp)$/.test(id), "无效图片", 404);
      const p = join(data, "evidence", id);
      need(existsSync(p), "图片不存在", 404);
      res.writeHead(200, {
        "Content-Type":
          "image/" + (id.endsWith("jpg") ? "jpeg" : id.split(".").pop()),
        "Cache-Control": "private, max-age=1800",
      });
      res.end(readFileSync(p));
      return;
    }
    if (method === "GET" && path === "/health") {
      json(res, { app: "relaywright", version: 1 });
      return;
    }
    need(
      path.startsWith("/api/") && req.headers["x-workbench-session"] === csrf,
      "请从工作台重新打开",
      403,
    );
    if (method === "POST")
      need(req.headers.origin === origin, "操作来源不匹配", 403);
    if (method === "GET" && path === "/api/state") {
      json(res, {
        flows: db.list().map(summary),
        policy: db.setting("policy", defaultPolicy),
        quotas: db.setting("quotas", []),
        linear: linear.status(),
        root: projectRoot,
        project: machine.project,
        stages,
      });
      return;
    }
    if (method === "GET" && path === "/api/linear/status") {
      json(res, linear.progress());
      return;
    }
    if (method === "GET" && path === "/api/linear/inbox") {
      json(res, await linear.inbox(url.searchParams.get("scope") === "all"));
      return;
    }
    if (method === "GET" && ["/api/linear/teams", "/api/linear/statuses"].includes(path)) {
      need(linear.status(), "请先在授权中心连接 Linear", 409);
      json(res, path.endsWith("/teams") ? await linear.creation.teams() : await linear.creation.statuses(url.searchParams.get("team")));
      return;
    }
    if (method === "GET" && path === "/api/connections/status") {
      json(res, await providerStatus());
      return;
    }
    if (method === "GET" && path === "/api/connections/login") {
      json(res, authState(url.searchParams.get("kind")));
      return;
    }
    if (method === "GET" && path === "/api/simulators") {
      const devices = await bootedSimulators();
      json(res, devices.map(({ udid, name, runtime }) => ({ udid, name, runtime })));
      return;
    }
    if (method === "GET" && path === "/api/machine") {
      json(res, {
        root: machine.root,
        project: machine.project,
        profiles: machine.profiles,
      });
      return;
    }
    const match = /^\/api\/flows\/([a-zA-Z0-9-]+)(?:\/([a-z-]+))?$/.exec(path);
    if (method === "GET" && match) {
      const f = db.get(match[1]);
      if (match[2] === "original-reply") {
        const reply = f.acceptance?.reply;
        need(reply && /^[a-f0-9]{64}$/.test(reply.sha256), "未绑定原始回复", 404);
        const text = readFileSync(join(data, "replies", reply.sha256 + ".txt"), "utf8");
        need(digest(text) === reply.sha256, "原始回复与归档哈希不一致", 409);
        json(res, { id: reply.id, sha256: reply.sha256, text });
        return;
      }
      if (match[2] === "routing") {
        json(res, rankProfiles(f, db.list(), db.setting("quotas", [])));
        return;
      }
      if (match[2] === "delivery") {
        json(res, await deliveryStatus(f));
        return;
      }
      if (match[2] === "writeback") {
        json(res, {
          text: writebackText(f, url.searchParams.get("lang")),
          rev: f.rev,
        });
        return;
      }
      need(!match[2], "未知接口", 404);
      json(res, f);
      return;
    }
    need(method === "POST", "接口不存在", 404);
    if (match?.[2] === "evidence") {
      const f = db.get(match[1]),
        buf = await bytes(req, 12 * 1024 * 1024);
      const ext = buf
        .subarray(0, 8)
        .equals(Buffer.from("89504e470d0a1a0a", "hex"))
        ? "png"
        : buf[0] === 255 && buf[1] === 216 && buf[2] === 255
          ? "jpg"
          : buf.toString("ascii", 0, 4) === "RIFF" &&
              buf.toString("ascii", 8, 12) === "WEBP"
            ? "webp"
            : null;
      need(ext, "仅接受 PNG、JPEG 和 WebP 截图");
      const method = url.searchParams.get("method") || "";
      need(!method || captureMethods.includes(method), "未知的截图方式");
      // An imported simctl PNG keeps its device, runtime and capture time so
      // it can be paired with a capture taken inside the workbench.
      let imported = null;
      if (method === "iOS Simulator") {
        need(ext === "png", "iOS Simulator 截图须为 PNG");
        imported = simulatorImport(url.searchParams, buf);
      }
      const item = {
        id: randomUUID(),
        sha256: digest(buf),
        platform: str(url.searchParams.get("platform"), 30),
        build: str(url.searchParams.get("build"), 100),
        environment: str(url.searchParams.get("environment"), 100),
        name: str(url.searchParams.get("name"), 160),
        method,
        provenance: imported ? "import" : "upload",
        ...imported,
        time: now(),
        version: f.versions.at(-1)?.n || null,
      };
      if (imported) item.captured ||= item.time;
      const filename = item.id + "." + ext;
      mkdirSync(join(data, "evidence"), { recursive: true, mode: 0o700 });
      writeFileSync(join(data, "evidence", filename), buf, { mode: 0o600 });
      item.url = "/evidence/" + filename;
      json(
        res,
        db.change(f.id, (f) => {
          f.evidence.push(item);
          event(
            f,
            "Local user",
            imported ? "导入模拟器截图" : "保存验证截图",
            [
              item.platform,
              item.simulator?.model,
              item.simulator?.os,
              item.build,
            ]
              .filter(Boolean)
              .join(" · "),
          );
        }),
      );
      return;
    }
    need(
      req.headers["content-type"]?.startsWith("application/json"),
      "需要 JSON 数据",
    );
    let b;
    try {
      b = JSON.parse((await bytes(req, 1400000)).toString() || "{}");
    } catch (e) {
      if (e.status) throw e;
      throw new Error("无效 JSON");
    }
    if (path === "/api/machine") {
      updateMachine(b);
      projectRoot = machine.root;
      json(res, { saved: true });
      return;
    }
    if (path === "/api/connections/login") {
      json(res, login(b.kind, b.host));
      return;
    }
    if (path === "/api/policy") {
      const p = validatePolicy(b);
      db.set("policy", p);
      json(res, p);
      return;
    }
    if (path === "/api/quotas") {
      json(res, await refresh());
      return;
    }
    if (path === "/api/linear/auth") {
      json(res, await linear.authorize());
      return;
    }
    if (path === "/api/linear/issues") {
      need(linear.status(), "请先在授权中心连接 Linear", 409);
      json(res, await linear.creation.createBatch(b));
      return;
    }
    if (path === "/api/flows") {
      const w = workspace(b.workspace || machine.project, projectRoot);
      const issue = b.linear
        ? await linear.find(str(b.linear, 80).trim().toUpperCase())
        : b.snapshot
          ? importedIssue(b.snapshot)
          : null;
      if (issue) {
        const existing = db.list().find((f) => f.issue === issue.id);
        if (existing) {
          json(res, existing);
          return;
        }
      }
      const f = makeFlow({
        title: issue?.title || b.title,
        type: b.type,
        workspace: w,
        issue: issue?.id,
        url: issue?.url,
        linearState: issue?.status,
      });
      if (b.surface) {
        need(
          f.type === "bug" && surfaces.includes(b.surface),
          "未知的缺陷范围",
        );
        f.surface = b.surface;
        const requirement = requirementFor(db, f.type, b.surface);
        if (requirement) f.acceptance = requirement;
      }
      const source =
        b.snapshot && !b.linear
          ? "Linear export"
          : issue
            ? "Linear"
            : "Local user";
      event(f, source, "创建流程", f.title);
      if (issue?.description)
        version(
          f,
          { body: issue.description.slice(0, 350000), title: f.title },
          source,
        );
      db.save(f);
      json(res, f, 201);
      return;
    }
    need(match && match[2], "接口不存在", 404);
    const [, id, op] = match;
    const base = db.get(id);
    if (op === "recover") {
      json(res, recoverRun(db, id, b));
      return;
    }
    if (op === "capture") {
      await once(id + ":capture", () => capture(db, id, b));
      json(res, db.get(id));
      return;
    }
    if (op === "simulator") {
      await once(id + ":capture", () => captureSimulator(db, id, b));
      json(res, db.get(id));
      return;
    }
    if (op === "delivery") {
      // Only the action, reviewed head, merge method and the target the
      // operator saw are read; executables come from the local config file.
      json(
        res,
        startDelivery(db, id, {
          action: b.action,
          head: b.head,
          method: b.method,
          expected: b.expected,
        }),
        202,
      );
      return;
    }
    if (op === "bug-fix") {
      const rows = await refresh();
      json(res, prepareBug(db, id, rows, b.language), 202);
      void schedule();
      return;
    }
    if (op === "queue") {
      json(res, enqueue(db, id, b), 202);
      void schedule();
      return;
    }
    if (op === "cancel-job") {
      json(
        res,
        db.change(id, (f) => {
          const j = f.jobs?.find((x) => x.id === b.id);
          need(j?.state === "waiting", "任务已离开队列");
          j.state = "cancelled";
          event(f, "Local user", "取消排队", j.account);
        }),
      );
      return;
    }
    if (op === "run") {
      const options =
        b.kind === "verify" && base.previewURL
          ? await captureForQA(
              db,
              id,
              "verification-" + new Date().toISOString(),
            )
          : {};
      json(
        res,
        { run: startRun(db, id, { ...b, ...options }, projectRoot) },
        202,
      );
      return;
    }
    if (op === "open") {
      const r = base.runs.find((r) => r.id === b.run);
      need(r, "执行记录不存在", 404);
      await openOriginal(r);
      json(res, { opened: true });
      return;
    }
    if (op === "source") {
      const r = base.runs.find((r) => r.id === b.run);
      need(
        r?.senderSession && /^[a-f0-9-]{36}$/.test(r.senderSession),
        "没有原始派单会话",
        404,
      );
      await command("/usr/bin/open", ["codex://threads/" + r.senderSession]);
      json(res, { opened: true });
      return;
    }
    if (op === "release") {
      const entry =
        b.kind === "actions"
          ? await buildRun(b.source)
          : b.kind === "apple"
            ? await appleRelease(b)
            : b.kind === "pr"
              ? await pullRequest(str(b.source, 300))
              : b.kind === "argo"
                ? await argo(str(b.app, 100))
                : {
                    kind: str(b.kind, 40),
                    title: str(b.title, 180),
                    status: str(b.status, 160),
                    revision: str(b.revision, 150),
                    source: safeUrl(b.source),
                    details: {
                      environment: str(b.environment || "生产", 60),
                      method: "人工核验",
                    },
                  };
      json(
        res,
        db.change(id, (f) => {
          f.releases.push({ ...entry, time: now(), id: randomUUID() });
          event(
            f,
            "工作台",
            "记录发布证据",
            entry.title + " · " + entry.status,
          );
        }),
      );
      return;
    }
    if (op === "writeback") {
      need(b.rev === base.rev, "流程已更新，请重新预览", 409);
      await once(id + ":linear", async () => {
        need(
          !base.events.some(
            (e) => e.writebackHash === writebackText(base, b.language),
          ),
          "相同内容已回写",
          409,
        );
        const body = writebackText(base, b.language);
        await linear.write(base.issue, body);
        db.change(id, (f) =>
          event(f, "Linear", "已回写流程进展", base.issue, {
            writebackHash: body,
          }),
        );
      });
      json(res, db.get(id));
      return;
    }
    const changed = db.change(id, (f) => {
      if (op === "evidence-note") {
        const item = f.evidence.find((e) => e.id === b.id);
        need(
          item && ["passed", "failed", "inconclusive"].includes(b.verdict),
          "Invalid evidence review",
        );
        item.review = { verdict: b.verdict, note: str(b.note, 800), at: now() };
        event(
          f,
          "Local user",
          "Reviewed verification screenshot",
          item.review.verdict + " · " + item.review.note,
        );
      } else if (op === "surface") classify(db, f, b);
      else if (op === "reply") bindReply(f, data, b);
      else if (op === "acceptance") bindEvidence(f, data, b);
      else if (op === "version") version(f, b);
      else if (op === "comment") addComment(f, b);
      else if (op === "resolve") {
        const c = f.comments.find((c) => c.id === b.id);
        need(c, "评论不存在");
        c.resolved = !c.resolved;
        event(
          f,
          "Local user",
          c.resolved ? "解决评论" : "重新打开评论",
          c.text.slice(0, 100),
        );
      } else if (op === "approve") {
        need(b.n && b.n === f.versions.at(-1)?.n, "仅可批准最新版本", 409);
        f.approved = b.n;
        event(f, "Local user", "批准 Artifact v" + b.n);
      } else if (op === "handoff") {
        handoff(f, b.n, b.target, b.next);
      } else if (op === "stage") {
        need(
          Number.isInteger(b.n) && b.n >= 0 && b.n < stages[f.type].length,
          "无效阶段",
        );
        if (["feature", "refactor"].includes(f.type) && b.n >= 2)
          need(
            f.approved && f.approved === f.versions.at(-1)?.n,
            "须先批准当前方案版本",
          );
        if (b.n === stages[f.type].length - 1)
          need(accepted(f), "移动端显示验收尚未完成", 409);
        f.stage = b.n;
        event(
          f,
          "Local user",
          "进入" + stages[f.type][b.n],
          str(b.note || "人工确认", 700),
        );
      } else if (op === "audit") {
        const r = f.runs.find((r) => r.id === b.run);
        need(r, "无此执行");
        r.audit = { at: now(), note: str(b.note, 900) };
        event(f, "Local user", "人工核对原会话", r.audit.note, { run: r.id });
      } else if (op === "workspace") {
        f.workspace = workspace(str(b.path, 800), projectRoot);
        event(f, "Local user", "关联执行目录", f.workspace);
      } else throw Object.assign(new Error("未知操作"), { status: 404 });
      // Rebinding, reclassifying or a changed review can invalidate closure.
      reopenIfUnaccepted(f);
    });
    json(res, changed);
  } catch (e) {
    if (!res.headersSent)
      json(
        res,
        {
          error: String(e.message || "请求未完成")
            .replace(/(?:sk-|ghp_|lin_api_)[\w-]+/g, "[已隐藏]")
            .slice(0, 650),
        },
        e.status || 400,
      );
    else res.end();
  }
});
let scheduling = false;
async function schedule() {
  if (scheduling || process.env.WORKBENCH_NO_QUOTAS === "1") return;
  scheduling = true;
  try {
    await pump(db, refresh, (id, b) => startRun(db, id, b, projectRoot));
  } catch (e) {
    console.warn("队列核验失败", e.code || e.name);
  } finally {
    scheduling = false;
  }
}
if (process.env.WORKBENCH_NO_QUOTAS !== "1") {
  setInterval(() => void schedule(), 30000).unref();
  setInterval(() => refresh().catch(() => {}), 300000).unref();
}
let detached = false;
function exitIfIdle() {
  if (
    detached &&
    !db
      .list()
      .some(
        (f) =>
          f.runs.some((r) => r.state === "running") ||
          f.jobs?.some((j) => j.state === "waiting") ||
          f.delivery?.receipts?.some((r) => r.state === "running"),
      )
  )
    server.close(() => process.exit(0));
}
process.on("SIGHUP", () => {
  detached = true;
  exitIfIdle();
});
setInterval(exitIfIdle, 15000).unref();
server.on("error", (e) => {
  console.error("工作台监听失败", e.code);
  process.exit(1);
});
server.listen(port, "127.0.0.1", () => {
  console.log("Relaywright " + origin);
  if (process.env.WORKBENCH_NO_QUOTAS !== "1") refresh().catch(() => {});
});
