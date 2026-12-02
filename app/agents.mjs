import { isQuotaFailure, queueContinuation } from "./continuation.mjs";
import { codexReceipt, readVerdict } from "./codex-receipt.mjs";
import { accepted } from "./acceptance.mjs";
import { machine, findCLI } from "./machine.mjs";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join, dirname, sep, relative, isAbsolute } from "node:path";
import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { create as claudeAdapter } from "@composio/ao-plugin-agent-claude-code";
import { create as codexAdapter } from "@composio/ao-plugin-agent-codex";
import {
  defaultPolicy,
  digest,
  event,
  models,
  need,
  now,
  addComment,
  version,
  handoff,
} from "./store.mjs";

export const accounts = ["A", "B", "C"];
const home = homedir();
export const profiles = machine.profiles;
const claude = findCLI("claude");
const codex = findCLI("codex");
export function workspace(path, root) {
  const real = realpathSync(path),
    rel = relative(realpathSync(root), real);
  need(
    rel !== ".." &&
      !rel.startsWith(".." + sep) &&
      !isAbsolute(rel) &&
      statSync(real).isDirectory(),
    "请选择工作空间根目录内的项目",
  );
  return real;
}
export function agentEnv(account) {
  const env = {};
  for (const k of [
    "HOME",
    "PATH",
    "USER",
    "LOGNAME",
    "LANG",
    "TMPDIR",
    "TERM",
    "SSL_CERT_FILE",
    "HTTPS_PROXY",
    "HTTP_PROXY",
    "NO_PROXY",
  ])
    if (process.env[k]) env[k] = process.env[k];
  env.PATH = Array.from(
    new Set([
      dirname(process.execPath),
      join(home, ".local/bin"),
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/usr/bin",
      "/bin",
      ...(env.PATH || "").split(":"),
    ]),
  ).join(":");
  if (account) env.CLAUDE_CONFIG_DIR = profiles[account];
  return env;
}
export function command(
  bin,
  args,
  {
    input = "",
    env = agentEnv(),
    cwd = home,
    timeout = 60000,
    limit = 4000000,
    onLine,
  } = {},
) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { env, cwd, stdio: ["pipe", "pipe", "pipe"] });
    let out = "",
      err = "",
      size = 0,
      expired = false,
      partial = "";
    const timer = setTimeout(() => {
      expired = true;
      p.kill("SIGKILL");
    }, timeout);
    for (const [stream, key] of [
      [p.stdout, "out"],
      [p.stderr, "err"],
    ]) {
      stream.setEncoding("utf8");
      stream.on("data", (s) => {
        size += Buffer.byteLength(s);
        if (size > limit) {
          p.kill("SIGKILL");
          return;
        }
        if (key === "out") {
          out += s;
          if (onLine) {
            partial += s;
            const lines = partial.split("\n");
            partial = lines.pop();
            for (const line of lines) {
              try {
                onLine(line);
              } catch {}
            }
          }
        } else err += s;
      });
    }
    p.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.stdin.on("error", () => {});
    p.stdin.end(input);
    p.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 || size > limit || expired) {
        const message = expired
          ? "运行超时"
          : size > limit
            ? "执行输出超出限制"
            : (err || out || "命令未完成").slice(-520);
        const failure = new Error(message);
        if (!expired && size <= limit) {
          try {
            const parsed = JSON.parse(out);
            if (parsed?.is_error) failure.provider = parsed;
          } catch {}
        }
        reject(failure);
      } else resolve(out);
    });
  });
}
export async function quotas() {
  const fixed = [
    "-p",
    "--restricted",
    "--settings",
    '{"disableAllHooks":true}',
    "--strict-mcp-config",
    "--tools",
    "",
    "--no-session-persistence",
    "--verbose",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
  ];
  return Promise.all(
    accounts.map(async (account) => {
      try {
        const env = agentEnv(account);
        let identity;
        try {
          identity = JSON.parse(
            await command(claude, ["auth", "status", "--json"], {
              env,
              timeout: 10000,
            }),
          );
        } catch (error) {
          try {
            identity = JSON.parse(error.message);
          } catch {
            throw error;
          }
        }
        if (identity?.loggedIn === false)
          return { account, at: now(), error: "此配置需要重新登录" };
        const raw = await command(claude, fixed, {
          env,
          input:
            JSON.stringify({
              type: "control_request",
              request_id: "quota",
              request: { subtype: "get_usage", skip_behaviors: true },
            }) + "\n",
          timeout: 24000,
        });
        const r = raw
          .trim()
          .split("\n")
          .map((x) => JSON.parse(x))
          .find(
            (x) =>
              x.type === "control_response" &&
              x.response?.request_id === "quota",
          )?.response?.response;
        need(r?.rate_limits_available, "服务未提供可核验额度");
        const window = (k) => {
          const w = r.rate_limits?.[k];
          return typeof w?.utilization === "number"
            ? { used: w.utilization, reset: w.resets_at || null }
            : null;
        };
        const five = window("five_hour"),
          week = window("seven_day");
        return {
          account,
          email: identity?.email || "",
          ...(five ? { five } : {}),
          ...(week ? { week } : {}),
          ...(!five || !week ? { error: "服务未提供可核验额度" } : {}),
          at: now(),
          source: "Claude 官方 CLI",
        };
      } catch {
        return {
          account,
          at: now(),
          error: "暂未取得官方用量，请检查此配置登录状态",
        };
      }
    }),
  );
}
export function transcript(account, id) {
  if (!accounts.includes(account) || !/^[a-f0-9-]{36}$/i.test(id)) return null;
  const dir = join(profiles[account], "projects");
  if (!existsSync(dir)) return null;
  for (const folder of readdirSync(dir)) {
    const p = join(dir, folder, id + ".jsonl");
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  return null;
}
export function receipts(file) {
  if (!file) return [];
  const rows = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    let j;
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    if (!["user", "assistant"].includes(j.type) || j.isMeta || j.toolUseResult)
      continue;
    const m = j.message || {},
      body =
        typeof m.content === "string"
          ? m.content
          : (m.content || [])
              .filter((b) => b.type === "text")
              .map((b) => b.text)
              .join("\n");
    if (body)
      rows.push({
        role: j.type,
        text: body,
        uuid: j.uuid,
        time: j.timestamp,
        model: m.model,
      });
  }
  return rows;
}
export function inspectClaude(run) {
  const rows = receipts(transcript(run.account, run.session));
  const user = rows.findLast(
    (x) =>
      x.role === "user" && (x.text === run.sent || x.text.startsWith(run.sent)),
  );
  const start = rows.indexOf(user);
  const next = rows.findIndex((x, i) => i > start && x.role === "user");
  const answer =
    start < 0
      ? null
      : rows
          .slice(start + 1, next < 0 ? undefined : next)
          .findLast((x) => x.role === "assistant");
  const operations = [];
  if (user?.uuid) {
    const file = transcript(run.account, run.session);
    let active = false;
    const ids = new Map();
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line) continue;
      let j;
      try {
        j = JSON.parse(line);
      } catch {
        continue;
      }
      if (j.uuid === user.uuid) {
        active = true;
        continue;
      }
      if (!active || !["user", "assistant"].includes(j.type)) continue;
      const parts = Array.isArray(j.message?.content) ? j.message.content : [];
      if (
        j.type === "user" &&
        !j.isMeta &&
        !j.toolUseResult &&
        (typeof j.message?.content === "string" ||
          parts.some((b) => b.type === "text"))
      )
        break;
      for (const b of parts) {
        if (
          b.type === "tool_use" &&
          ["Read", "Edit", "Write", "Glob", "Grep"].includes(b.name)
        ) {
          let file = b.input?.file_path || b.input?.path || "";
          if (file && isAbsolute(file)) file = relative(run.cwd, file);
          const op = {
            tool: b.name,
            file: file && !file.startsWith("..") ? file : "",
            status: "requested",
          };
          ids.set(b.id, op);
          operations.push(op);
        } else if (b.type === "tool_result" && ids.has(b.tool_use_id))
          ids.get(b.tool_use_id).status = b.is_error ? "error" : "completed";
      }
    }
  }
  return {
    operations,
    received: user?.text ?? null,
    inputMessage: user?.uuid,
    outputMessage: answer?.uuid,
    transcriptOutput: answer?.text || null,
    actualModel: answer?.model || null,
    matched: user ? user.text === run.sent : null,
  };
}
export async function openOriginal(run) {
  need(/^[0-9a-f-]{36}$/i.test(run.session), "尚未取得原始会话 ID", 409);
  if (run.agent === "Codex") {
    await command("/usr/bin/open", ["codex://threads/" + run.session]);
    return;
  }
  need(accounts.includes(run.account), "缺少原始账号");
  await command(
    "/usr/bin/expect",
    [
      fileURLToPath(new URL("./open-claude.exp", import.meta.url)),
      claude,
      "--desktop",
      "--resume",
      run.session,
    ],
    { env: agentEnv(run.account), cwd: run.cwd, timeout: 25000 },
  );
}
export function startRun(db, id, input, root) {
  const f = db.get(id),
    policy = db.setting("policy", defaultPolicy);
  const packet = f.handoffs.find((h) => h.id === input.handoff);
  need(packet, "请先冻结要发送的交接包");
  const account = packet.packet.target;
  const isCodex = account === "Codex";
  const kind = input.kind || "comment";
  if (input.parent)
    need(
      f.comments.some(
        (c) => c.id === input.parent && c.n === packet.packet.artifact.version,
      ),
      "回复的讨论不属于交接版本",
    );
  need(
    ["comment", "revision", "code", "verify"].includes(kind) &&
      (kind === "verify") === isCodex,
    "执行器与操作类型不匹配",
  );
  const model =
    input.model || (kind === "code" ? policy.code : null) || policy.artifact;
  need(isCodex || policy.allowed.includes(model), "模型策略未允许此组合");
  const cwd = workspace(f.workspace, root);
  if (kind === "code") {
    need(
      f.type === "bug" ||
        f.type === "review" ||
        (f.approved === packet.packet.artifact.version &&
          f.approved === f.versions.at(-1)?.n),
      "此实现需要已批准的方案版本",
    );
    need(!f.linearState?.match(/^(done|canceled)$/i), "该工单已结束");
  }
  const instruction = {
    comment: "对交接包中未解决的评论给出具体回复。",
    revision:
      "根据正文和段落评论给出可直接保存的新版完整正文。保持原格式。仅输出正文。",
    code: "在指定项目内按交接包实现本次变更；返回改动摘要和需 Codex 验证的行为。",
    verify: f.type === "bug"
      ? "用报障原始输入复现缺陷，在受影响客户端回放并验证修复，报告版本、可复核证据及剩余问题。手机 Agent 回复渲染问题需原回复与 iOS Simulator 前后截图，缺失时保持待验收。"
      : "独立验证交接包的验收条件，报告实际检查、证据和未验证项。",
  }[kind];
  const previous = f.runs.findLast(
    (r) =>
      r.account === account &&
      (r.kind === kind ||
        (["comment", "revision"].includes(kind) &&
          ["comment", "revision"].includes(r.kind))) &&
      (r.state === "done" || (r.state === "limited" && r.matched === true)) &&
      r.session &&
      r.cwd === cwd,
  );
  const priorPacket =
    previous && f.handoffs.find((h) => h.id === previous.handoff);
  const transfer = { ...packet.packet };
  if (
    !input.fullContext &&
    priorPacket?.packet?.artifact?.hash === transfer.artifact.hash
  ) {
    const { body, ...ref } = transfer.artifact;
    transfer.artifact = { ...ref, reference: "本会话上次已收到相同全文" };
  }
  if (previous && transfer.previousResults) {
    const seen = priorPacket?.packet?.previousResults || [];
    transfer.previousResults = transfer.previousResults.filter(
      (r) =>
        r.session !== previous.session &&
        !seen.some((old) =>
          old.run && r.run
            ? old.run === r.run
            : old.session === r.session && old.result === r.result,
        ),
    );
    if (!transfer.previousResults.length) delete transfer.previousResults;
  }
  const attachments =
    isCodex && !input.skipAttachment
      ? f.evidence
          .slice(-1)
          .filter((e) =>
            /^\/evidence\/[a-f0-9-]{36}\.(png|jpg|webp)$/.test(e.url),
          )
      : [];
  if (isCodex) {
    transfer.attachedImages = attachments.map((e) => ({
      id: e.id,
      hash: e.sha256 || null,
      captured: e.time,
      version: e.version,
    }));
    if (input.skipAttachment)
      transfer.captureStatus =
        "Fresh preview failed. Prior evidence is historical.";
    transfer.evidence = f.evidence.slice(-4).map((e) => ({
      name: e.name,
      captured: e.time,
      platform: e.platform,
      environment: e.environment,
      build: e.build,
    }));
    if (f.previewURL) transfer.previewURL = f.previewURL;
  }
  const language =
    input.language === "en"
      ? "Respond in English."
      : input.language === "zh"
        ? "请用中文回复。"
        : "Use the language of the task.";
  const sent =
    instruction + " " + language + "\n\n" + JSON.stringify(transfer, null, 2);
  const run = {
    id: randomUUID(),
    job: input.job || null,
    evidence: attachments.map((e) => e.id),
    parentRun: input.parentRun || null,
    attempt: input.attempt || 0,
    agent: isCodex ? "Codex" : "Claude",
    account,
    kind,
    cwd,
    session: previous?.session || (isCodex ? null : randomUUID()),
    state: "running",
    time: now(),
    model: isCodex ? "Codex 默认" : model,
    speed: "standard",
    handoff: packet.id,
    sent,
    sentHash: digest(sent),
    referencedBytes:
      transfer.artifact.body === undefined
        ? Buffer.byteLength(packet.packet.artifact.body)
        : 0,
    title:
      f.title +
      " · " +
      {
        comment: "段落讨论",
        revision: "Artifact 修订",
        code: "实现",
        verify: "验证",
      }[kind],
  };
  const env = agentEnv(isCodex ? null : account);
  const adapter = isCodex ? codexAdapter() : claudeAdapter();
  const add = adapter.getEnvironment({
    sessionId: run.id,
    project: { id: "relaywright" },
    workspacePath: cwd,
  });
  const path = [
    ...new Set(
      [...(add.PATH || "").split(":"), ...env.PATH.split(":")].filter(Boolean),
    ),
  ].join(":");
  Object.assign(env, add, { PATH: path });
  const [modelId, effort] = models[model] || [];
  const qaArgs = [
    "--json",
    "--output-schema",
    fileURLToPath(new URL("./qa-result.json", import.meta.url)),
    ...attachments.flatMap((e) => ["-i", join(db.dir, e.url.slice(1))]),
    "--skip-git-repo-check",
  ];
  const args = isCodex
    ? previous
      ? [
          "exec",
          "--sandbox",
          "read-only",
          "-C",
          cwd,
          "resume",
          ...qaArgs,
          previous.session,
          "-",
        ]
      : ["exec", "--sandbox", "read-only", "-C", cwd, ...qaArgs, "-"]
    : [
        "-p",
        "--restricted",
        "--strict-mcp-config",
        "--settings",
        '{"fastMode":false,"disableAllHooks":true}',
        "--tools",
        kind === "code" ? "Read,Edit,Write,Grep,Glob" : "",
        ...(kind === "code" ? ["--permission-mode", "acceptEdits"] : []),
        "--model",
        modelId,
        "--effort",
        effort,
        ...(previous
          ? ["--resume", run.session]
          : ["--session-id", run.session, "--name", run.title]),
        "--output-format",
        "json",
      ];
  const onLine = isCodex
    ? (line) => {
        const item = JSON.parse(line);
        if (
          item.type === "thread.started" &&
          /^[a-f0-9-]{36}$/.test(item.thread_id)
        ) {
          run.session = item.thread_id;
          db.change(id, (f) => {
            f.runs.find((r) => r.id === run.id).session = run.session;
          });
        }
      }
    : undefined;
  db.change(id, (f) => {
    need(
      !f.runs.some((r) => r.state === "running"),
      "该流程仍有执行中的操作",
      409,
    );
    f.owner = account;
    if (kind === "code") f.stage = 2;
    else if (kind === "verify") {
      const designRequired = ["feature", "refactor"].includes(f.type);
      const approved =
        f.approved === packet.packet.artifact.version &&
        f.approved === f.versions.at(-1)?.n;
      if (!designRequired || approved) f.stage = 3;
      else if (f.stage === 0) f.stage = 1;
    } else if (f.stage < 2) f.stage = 1;
    f.runs.push(run);
    event(
      f,
      run.agent,
      "开始" + run.title,
      "交接包 " + packet.hash.slice(0, 10),
      { run: run.id },
    );
  });
  command(isCodex ? codex : claude, args, {
    cwd,
    env,
    input: sent,
    timeout: 900000,
    limit: 6000000,
    onLine,
  })
    .then(async (raw) => {
      let output, trace, qa;
      if (isCodex) {
        const events = raw
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l));
        run.session =
          events.find((x) => x.type === "thread.started")?.thread_id ||
          run.session;
        output = events.findLast(
          (x) =>
            x.type === "item.completed" && x.item?.type === "agent_message",
        )?.item.text;
        trace = run.session
          ? codexReceipt(run.session, sent)
          : { matched: null };
        trace.operations = events
          .filter(
            (e) =>
              e.type === "item.completed" &&
              e.item?.type === "command_execution",
          )
          .slice(-80)
          .map(({ item }) => {
            const checked = String(item.command || "").match(
              /\bnode --check ([\w./-]+)/,
            );
            return {
              tool: checked ? "node --check" : "Terminal",
              file: checked?.[1] || "",
              status:
                item.exit_code === 0
                  ? "completed"
                  : item.exit_code == null
                    ? "unknown"
                    : "error",
              exitCode: item.exit_code,
            };
          });
        qa = readVerdict(output);
      } else {
        const r = JSON.parse(raw);
        if (r.is_error)
          throw Object.assign(new Error("Claude 返回了执行错误"), {
            provider: r,
          });
        output = r.result;
        trace = inspectClaude(run);
      }
      need(
        typeof output === "string" && output.trim(),
        "执行器没有返回可用结果",
      );
      db.change(id, (f) => {
        const saved = f.runs.find((r) => r.id === run.id);
        Object.assign(saved, trace, {
          qa,
          session: run.session,
          state: "done",
          output,
          end: now(),
        });
        if (isCodex && qa?.verdict === "passed" && f.type === "bug")
          f.stage = accepted(f) ? 4 : 3;
        if (kind === "revision") {
          const sameBase =
            f.versions.at(-1)?.n === packet.packet.artifact.version;
          if (sameBase)
            version(
              f,
              {
                body: output,
                title: packet.packet.artifact.title,
                format: packet.packet.artifact.format,
              },
              "Claude " + account,
            );
          else
            event(
              f,
              "Claude " + account,
              "修订已返回，需与新版本对照",
              "原版本已更新，草稿保存在本次执行结果中",
              { run: run.id },
            );
        }
        if (kind === "comment") {
          const c = addComment(
            f,
            {
              n: packet.packet.artifact.version,
              text: output.slice(0, 18000),
              parent: input.parent || null,
            },
            "Claude " + account,
          );
          c.run = run.id;
        }
        event(f, run.agent, "收到执行结果", output.slice(0, 160), {
          run: run.id,
        });
      });
      if (f.type === "bug" && kind === "code") {
        const { captureForQA } = await import("./capture.mjs");
        const evidence = await captureForQA(db, id, "implementation-" + run.id);
        const updated = db.change(id, (flow) => {
          flow.stage = 3;
          handoff(
            flow,
            packet.packet.artifact.version,
            "Codex",
            "Independently test the latest implementation against the pinned acceptance criteria. Include actual test results.",
          );
        });
        startRun(
          db,
          id,
          {
            kind: "verify",
            ...evidence,
            handoff: updated.handoffs.at(-1).id,
            parentRun: run.id,
            attempt: run.attempt,
            language: input.language,
          },
          root,
        );
      } else if (
        f.type === "bug" &&
        isCodex &&
        qa.verdict === "failed" &&
        run.parentRun &&
        run.attempt < 2
      ) {
        const parent = db.get(id).runs.find((x) => x.id === run.parentRun);
        if (parent?.agent === "Claude") {
          const updated = db.change(id, (flow) => {
            flow.stage = 2;
            handoff(
              flow,
              packet.packet.artifact.version,
              parent.account,
              ("Fix the verified regression: " + qa.followUp).slice(0, 2100),
            );
          });
          startRun(
            db,
            id,
            {
              kind: "code",
              model: parent.model,
              handoff: updated.handoffs.at(-1).id,
              parentRun: run.id,
              attempt: run.attempt + 1,
              language: input.language,
            },
            root,
          );
        }
      }
    })
    .catch(async (e) => {
      if (!isCodex && isQuotaFailure(e)) {
        const rows = await quotas();
        queueContinuation(db, id, run, input, inspectClaude(run), rows);
        return;
      }
      return db.change(id, (f) => {
        const s = f.runs.find((r) => r.id === run.id);
        if (s.state === "done") {
          event(
            f,
            "Workbench",
            "Follow-up needs attention",
            String(e.message).slice(0, 600),
            { run: s.id },
          );
          return;
        }
        s.state = "failed";
        s.error = String(e.message).slice(0, 600);
        s.end = now();
        event(f, run.agent, "执行未完成", s.error, { run: run.id });
      });
    });
  return run.id;
}
