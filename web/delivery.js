"use strict";
// Delivery workflow on the Verification & release tab. Opening or refreshing
// this view only reads status; every GitHub or production step is a click.
const stepNames = {
  repro: ["Original repro evidence", "原始复现证据", "Fingerprint"],
  review: ["GitHub review", "GitHub 审查", "GitPullRequest"],
  merge: ["Merge", "合并", "GitMerge"],
  build: ["Build", "构建", "Package"],
  sync: ["Production sync", "生产同步", "Rocket"],
  verify: ["Online verification", "线上验证", "ScanEye"],
  acceptance: ["Mobile visual acceptance", "移动端显示验收", "Smartphone"],
};
const stepCodes = {
  "reply-missing": ["Bind the archived original Agent reply", "请绑定原始 Agent 回复存档"],
  "before-missing": [
    "Bind the iOS Simulator PNG showing the defect",
    "请绑定显示缺陷的 iOS Simulator 截图",
  ],
  bound: ["Original reply and defect screenshot bound", "已绑定原始回复与修复前截图"],
  evidence: ["Screenshots archived", "已归档截图"],
  "not-required": ["Not required for this fix", "此修复不需要"],
  "no-pr": ["Link the GitHub PR for this flow", "请关联此流程的 GitHub PR"],
  "pr-error": ["GitHub could not be read", "无法读取 GitHub"],
  merged: ["Merged", "已合并"],
  closed: ["Closed without merge", "已关闭且未合并"],
  running: ["Running…", "执行中…"],
  reviewed: ["Review recorded for this commit", "已审查当前头提交"],
  draft: ["Draft PR — mark it ready on GitHub first", "草稿 PR，请先在 GitHub 标记为可审查"],
  "checks-failed": ["Checks failed", "检查未通过"],
  "checks-pending": ["Checks running", "检查进行中"],
  ready: ["Ready for your confirmation", "等待你确认"],
  retry: [
    "Last attempt did not finish; a retry reads the actual state first",
    "上次未完成，重试前会先读取实际状态",
  ],
  waiting: ["Waiting for the previous step", "等待上一步"],
  "needs-review": ["Review the current head first", "须先审查当前头提交"],
  "waiting-merge": ["Waiting for merge", "等待合并"],
  "no-provider": [
    "No delivery provider is configured for this repository",
    "此仓库未配置发布适配器",
  ],
  "provider-error": ["Delivery provider error", "发布适配器错误"],
  "other-commit": [
    "The provider reports a commit other than this PR’s merge commit; only the merge commit can be released",
    "发布适配器报告的不是此 PR 的合并提交；只能发布合并提交",
  ],
  building: ["Building", "构建中"],
  blocked: ["Blocked by the provider", "发布适配器阻止"],
  built: ["Built", "已构建"],
  synced: ["Synced", "已同步"],
  syncing: ["Syncing", "同步中"],
  verified: ["Verified online", "线上验证通过"],
  "provider-verified": ["Provider reports verified", "适配器报告已验证"],
  failed: ["Verification failed", "验证未通过"],
  "missing-reply": ["Bind the archived original Agent reply", "请绑定原始 Agent 回复存档"],
  "missing-before": [
    "Bind the iOS Simulator PNG showing the defect",
    "请绑定显示缺陷的 iOS Simulator 截图",
  ],
  "missing-after": [
    "Bind the iOS Simulator PNG after the fix",
    "请绑定修复后的 iOS Simulator 截图",
  ],
  mismatch: [
    "Choose distinct screenshots bound to the same reply",
    "请选择同一原回复的两张不同截图",
  ],
  "after-review": [
    "Review the after screenshot as passed",
    "请将修复后截图核对为通过",
  ],
  satisfied: ["Accepted", "已通过"],
};
const stepFlags = {
  done: "good",
  blocked: "warn",
  failed: "warn",
  active: "",
  ready: "",
  pending: "",
  skipped: "",
};
const stepIcons = {
  done: "CircleCheck",
  blocked: "TriangleAlert",
  failed: "TriangleAlert",
  active: "Clock3",
  ready: "Circle",
  pending: "CircleDashed",
  skipped: "CircleDashed",
};
const surfaceNames = {
  "": ["Not classified", "未设置"],
  backend: ["Backend only", "仅后端"],
  web: ["Web display", "网页显示"],
  "mobile-rendering": ["Mobile Thread/display rendering", "移动端会话/显示渲染"],
};
const two = ([en, zh]) => bi(en, zh);
const short = (sha) => (sha ? String(sha).slice(0, 12) : "");
let deliveryTicket = 0,
  deliveryLoading = false;
function deliveryPanel() {
  const d = state.delivery?.flow === state.f.id ? state.delivery.data : null;
  return (
    '<section class="panel delivery" id="delivery" aria-live="polite">' +
    (d ? deliveryBody(d) : small(bi("Reading delivery status…", "正在读取交付状态…"))) +
    "</section>"
  );
}
async function loadDelivery() {
  if (state.page !== "flow" || state.tab !== "verify" || deliveryLoading) return;
  const id = state.f.id,
    ticket = ++deliveryTicket;
  deliveryLoading = true;
  try {
    const data = await api(endpoint("delivery"));
    if (ticket !== deliveryTicket || state.f?.id !== id) return;
    state.delivery = { flow: id, data, at: Date.now() };
  } catch (e) {
    if (state.f?.id !== id) return;
    state.delivery = {
      flow: id,
      data: { error: e.message, stages: [], receipts: [] },
      at: Date.now(),
    };
  } finally {
    deliveryLoading = false;
  }
  paintDelivery();
}
// Only the panel is replaced, so an open drawer or form is never disturbed.
function paintDelivery() {
  const el = $("#delivery");
  if (!el || state.delivery?.flow !== state.f?.id) return;
  if (getSelection()?.toString() && el.contains(getSelection().anchorNode))
    return;
  el.innerHTML = deliveryBody(state.delivery.data);
}
const stepState = (s) =>
  ({
    done: bi("Done", "完成"),
    blocked: bi("Blocked", "受阻"),
    failed: bi("Failed", "失败"),
    active: bi("In progress", "进行中"),
    ready: bi("Ready", "可执行"),
    pending: bi("Waiting", "等待"),
    skipped: bi("Skipped", "跳过"),
  })[s] || s;
function deliveryBody(d) {
  const f = state.f;
  const rows = d.stages
    .filter((s) => s.key !== "acceptance" || d.acceptance?.required)
    .map((s) => {
      const [en, zh, icon] = stepNames[s.key];
      return (
        '<li class="step ' +
        esc(s.state) +
        '" data-step="' +
        esc(s.key) +
        '"><span class="step-icon">' +
        I(stepIcons[s.state] || "Circle") +
        '</span><div class="step-body"><div class="row between"><b>' +
        esc(bi(en, zh)) +
        "</b>" +
        tag(stepState(s.state), stepFlags[s.state]) +
        "</div><span>" +
        esc(stepCodes[s.code] ? two(stepCodes[s.code]) : s.code) +
        "</span>" +
        stepDetail(s, d) +
        (s.error ? '<div class="error">' + esc(L(s.error)) + "</div>" : "") +
        '<div class="tools">' +
        stepActions(s, d, f) +
        "</div></div></li>"
      );
    })
    .join("");
  return (
    '<div class="panel-heading"><h2>' +
    esc(bi("Delivery workflow", "交付流程")) +
    '</h2><div class="tools">' +
    (state.f.type === "bug"
      ? btn(
          "acceptance-scope",
          bi("Defect scope: ", "缺陷范围：") +
            two(surfaceNames[f.surface || ""] || surfaceNames[""]),
          "Tag",
          "small",
        )
      : "") +
    btn("delivery-refresh", bi("Refresh status", "刷新状态"), "History", "small") +
    "</div></div>" +
    (d.error ? '<div class="error">' + esc(d.error) + "</div>" : "") +
    small(
      bi(
        "Status is read from GitHub and the configured provider. Nothing is merged or synced until you confirm a step.",
        "状态读取自 GitHub 与已配置的发布适配器。确认某一步之前不会合并或同步。",
      ),
    ) +
    '<ol class="steps">' +
    rows +
    "</ol>" +
    receiptList(d.receipts)
  );
}
function code(text) {
  return "<code>" + esc(text) + "</code>";
}
function targetLines(t) {
  return t
    ? '<dl class="target"><dt>' +
        esc(bi("Source commit", "源提交")) +
        "</dt><dd>" +
        code(t.sourceSha) +
        "</dd><dt>" +
        esc(bi("Image digest", "镜像摘要")) +
        "</dt><dd>" +
        code(t.digest) +
        "</dd><dt>" +
        esc(bi("Config revision", "配置版本")) +
        "</dt><dd>" +
        code(t.configRevision) +
        "</dd><dt>" +
        esc(bi("Apps", "应用")) +
        "</dt><dd>" +
        t.apps.map(code).join(" ") +
        "</dd></dl>"
    : "";
}
function stepDetail(s, d) {
  const out = [];
  const a = d.acceptance;
  if (s.key === "repro") {
    if (a?.reply)
      out.push(
        small(
          bi("Original reply ", "原始回复 ") +
            a.reply.id +
            " · sha256 " +
            short(a.reply.sha256) +
            " · " +
            a.reply.bytes +
            " B",
        ),
      );
    if (a?.reply) out.push(btn("view-original-reply", bi("Read original reply", "查看原始回复全文"), "FileText", "small"));
    if (a?.before) out.push(shotLine(a.before, bi("Before", "修复前")));
    if (s.source) out.push(ext(s.source, bi("Original incident", "原始事故")));
    if (s.evidence) out.push(ext(s.evidence, bi("Defect PNG", "缺陷截图")));
  }
  if (s.key === "review" || s.key === "merge") {
    if (d.pr && s.key === "review")
      out.push(
        small(
          "#" +
            d.pr.number +
            " " +
            d.pr.title +
            " · " +
            d.pr.base +
            " · " +
            bi("checks ", "检查 ") +
            d.pr.checkSummary,
        ),
      );
    if (s.sha)
      out.push(
        small(
          (s.key === "merge" && s.code === "merged"
            ? bi("Merge commit ", "合并提交 ")
            : bi("Head ", "头提交 ")) + s.sha,
        ),
      );
    if (s.source) out.push(ext(s.source, bi("GitHub", "GitHub")));
    if (s.key === "review" && d.pr?.checks?.length)
      out.push(
        "<details><summary>" +
          esc(bi("Checks", "检查")) +
          " · " +
          d.pr.checks.length +
          "</summary>" +
          d.pr.checks
            .map((c) => small(c.result + " · " + c.name))
            .join("<br>") +
          "</details>",
      );
  }
  if (s.key === "build") {
    if (d.releasePR) out.push(ext(d.releasePR, bi("Approved release PR", "已批准的发布 PR")));
    if (d.configured) out.push(small(bi("Provider ", "适配器 ") + d.configured));
    if (s.summary) out.push(small(s.summary));
    if (s.source) out.push(ext(s.source, bi("Build", "构建")));
  }
  if (s.key === "sync" && s.target) {
    out.push(
      small(
        s.state === "done"
          ? bi("Running in production:", "生产环境运行：")
          : bi("Pending target (immutable):", "待同步目标（不可变）："),
      ) + targetLines(s.target),
    );
  }
  if (s.key === "verify" && s.checks?.length)
    out.push(
      '<ul class="checks">' +
        s.checks.map((c) => "<li>" + esc(c) + "</li>").join("") +
        "</ul>",
    );
  if (s.key === "verify" && s.source)
    out.push(ext(s.source, bi("Evidence", "证据")));
  if (s.key === "acceptance") {
    if (a?.after) out.push(shotLine(a.after, bi("After", "修复后")));
    if (s.evidence) out.push(ext(s.evidence, bi("After PNG", "修复后截图")));
  }
  return out.length ? '<div class="step-detail">' + out.join("") + "</div>" : "";
}
function shotLine(b, label) {
  return small(
    label +
      " · " +
      [b.model, b.os, b.build, b.width + "×" + b.height, b.provenance]
        .filter(Boolean)
        .join(" · ") +
      " · sha256 " +
      short(b.sha256),
  );
}
function stepActions(s, d, f) {
  const a = d.acceptance,
    head = s.sha ? 'data-head="' + esc(s.sha) + '"' : "";
  if (s.key === "repro" && a?.required)
    return (
      btn(
        "acceptance-reply",
        a.reply ? bi("Replace original reply", "更换原始回复") : bi("Bind original reply", "绑定原始回复"),
        "MessageSquare",
        a.reply ? "small" : "primary",
      ) +
      btn("simulator-capture", bi("Capture iOS Simulator", "截取 iOS Simulator"), "Smartphone", "small") +
      btn("simulator-import", bi("Import simctl PNG", "导入 simctl 截图"), "Image", "small") +
      (a.reply
        ? btn(
            "acceptance-bind",
            a.before ? bi("Change before PNG", "更换修复前截图") : bi("Bind before PNG", "绑定修复前截图"),
            "Link",
            a.before ? "small" : "primary",
            'data-role="before"',
          )
        : "")
    );
  if (s.key === "review" && s.code === "no-pr")
    return btn("pr", L("关联 GitHub PR"), "GitPullRequest", "primary");
  if (s.key === "review" && s.state === "ready")
    return btn("delivery-review", bi("Approve on GitHub", "在 GitHub 审查通过"), "Check", "primary", head);
  if (s.key === "merge" && s.state === "ready")
    return btn("delivery-merge", bi("Merge on GitHub", "在 GitHub 合并"), "GitMerge", "primary", head);
  if (s.key === "sync" && s.state === "ready")
    return btn("delivery-sync", bi("Sync this target", "同步此目标"), "Rocket", "primary");
  if (s.key === "verify" && ["ready", "failed"].includes(s.state))
    return btn("delivery-verify", bi("Run online verification", "执行线上验证"), "ScanEye", "primary");
  if (s.key === "acceptance" && a?.before) {
    const after = a.after && f.evidence.find((e) => e.id === a.after.evidence);
    return (
      btn(
        "acceptance-bind",
        a.after ? bi("Change after PNG", "更换修复后截图") : bi("Bind after PNG", "绑定修复后截图"),
        "Link",
        a.after ? "small" : "primary",
        'data-role="after"',
      ) +
      (after &&
      (after.review?.verdict !== "passed" || !(after.review.at >= a.after.at))
        ? btn("evidence-note", bi("Review after PNG", "核对修复后截图"), "Check", "", 'data-id="' + esc(after.id) + '"')
        : "")
    );
  }
  return "";
}
const actionNames = {
  review: ["GitHub review", "GitHub 审查"],
  merge: ["Merge", "合并"],
  sync: ["Production sync", "生产同步"],
  verify: ["Online verification", "线上验证"],
};
function receiptList(list) {
  if (!list?.length) return "";
  return (
    "<details class=\"receipts\"><summary>" +
    esc(bi("Action receipts", "操作回执")) +
    " · " +
    list.length +
    "</summary><ul>" +
    list
      .slice()
      .reverse()
      .map(
        (r) =>
          "<li>" +
          tag(r.state, r.state === "succeeded" ? "good" : r.state === "running" ? "" : "warn") +
          " <b>" +
          esc(two(actionNames[r.action] || [r.action, r.action])) +
          "</b> " +
          small(
            [
              fmt(r.started),
              r.head && short(r.head),
              r.target && short(r.target.digest.split(":").pop()),
              r.result?.sha && short(r.result.sha),
              r.result?.existing ? bi("already done", "此前已完成") : "",
            ]
              .filter(Boolean)
              .join(" · "),
          ) +
          (r.error ? '<div class="error">' + esc(L(r.error)) + "</div>" : "") +
          (r.result?.source ? ext(r.result.source, bi("Source", "来源")) : "") +
          "</li>",
      )
      .join("") +
    "</ul></details>"
  );
}
async function deliveryAction(action, extra) {
  const receipt = await api(endpoint("delivery"), { action, ...extra });
  toast(bi("Started · receipt ", "已开始 · 回执 ") + receipt.id.slice(0, 8));
}
const simulatorShots = () =>
  Object.fromEntries(
    state.f.evidence
      .filter(
        (e) =>
          e.platform === "iOS" &&
          e.method === "iOS Simulator" &&
          e.url?.endsWith(".png"),
      )
      .map((e) => [
        e.id,
        [e.name, e.simulator?.model, e.simulator?.os, e.build, fmt(e.captured || e.time)]
          .filter(Boolean)
          .join(" · "),
      ]),
  );
document.addEventListener("click", async (ev) => {
  const el = ev.target.closest("[data-act]");
  if (!el || !state.f) return;
  const d = state.delivery?.flow === state.f.id ? state.delivery.data : null,
    pr = d?.pr;
  try {
    switch (el.dataset.act) {
      case "delivery-refresh":
        el.disabled = true;
        await loadDelivery();
        break;
      case "delivery-review":
        form(
          bi("Record PR review on GitHub", "在 GitHub 记录此 PR 的审查"),
          '<div class="stack">' +
            small("#" + pr.number + " " + pr.title) +
            small(bi("Head commit ", "头提交 ") + el.dataset.head) +
            small(bi("Checks: ", "检查：") + pr.checkSummary) +
            small(
              bi(
                "Your review is pinned to this commit. GitHub records a comment when you are the PR author and an approval for another author. Branch protection still applies.",
                "审查绑定此提交。若你是 PR 作者，GitHub 记录为 COMMENTED；审查他人 PR 时记录为 APPROVED。合并遵守仓库的保护规则。",
              ),
            ) +
            "</div>",
          () => deliveryAction("review", { head: el.dataset.head }),
          bi("Approve", "审查通过"),
        );
        break;
      case "delivery-merge":
        form(
          bi("Merge this PR on GitHub", "在 GitHub 合并此 PR"),
          '<div class="stack">' +
            small("#" + pr.number + " " + pr.title + " → " + pr.base) +
            small(bi("Reviewed head ", "已审查头提交 ") + el.dataset.head) +
            "</div>" +
            field(
              bi("Merge method", "合并方式"),
              sel(
                "method",
                {
                  squash: bi("Squash", "压缩合并"),
                  merge: bi("Merge commit", "合并提交"),
                  rebase: bi("Rebase", "变基合并"),
                },
                "squash",
              ),
            ) +
            small(
              bi(
                "GitHub refuses the merge if the head moved. Branch protection is never bypassed.",
                "头提交变化时 GitHub 会拒绝合并；不会绕过分支保护。",
              ),
            ),
          (data) =>
            deliveryAction("merge", {
              head: el.dataset.head,
              method: data.get("method"),
            }),
          bi("Merge", "合并"),
        );
        break;
      case "delivery-sync": {
        // The target is copied now; the server refuses it if anything moved.
        const target = d.stages.find((s) => s.key === "sync").target;
        form(
          bi("Sync this target to production", "将此目标同步到生产环境"),
          targetLines(target) +
            small(
              bi(
                "The provider re-reads status and must report exactly this target before syncing. Syncing can take several minutes; this page shows progress.",
                "同步前适配器会重新读取状态，且必须与此目标完全一致。同步可能需要几分钟，本页会显示进度。",
              ),
            ) +
            cbox(
              "confirm",
              "yes",
              bi(
                "I reviewed this commit, digest and app list",
                "我已核对此提交、镜像摘要与应用列表",
              ),
              false,
            ),
          (data) => {
            if (!data.has("confirm"))
              throw Error(bi("Confirm the target first", "请先确认目标"));
            return deliveryAction("sync", { expected: target });
          },
          bi("Sync", "同步"),
        );
        break;
      }
      case "delivery-verify": {
        const target = d.stages.find((s) => s.key === "verify").target;
        form(
          bi("Run online verification", "执行线上验证"),
          targetLines(target) +
            small(
              bi(
                "Success requires the provider to report verified checks for this exact target.",
                "只有适配器针对此目标返回已验证的检查结果才算通过。",
              ),
            ),
          () => deliveryAction("verify", { expected: target }),
          bi("Verify", "验证"),
        );
        break;
      }
      case "acceptance-scope":
        form(
          bi("Defect scope", "缺陷范围"),
          field(
            bi("Affected surface", "影响范围"),
            sel(
              "surface",
              Object.fromEntries(
                Object.entries(surfaceNames)
                  .filter(([k]) => k)
                  .map(([k, v]) => [k, two(v)]),
              ),
              state.f.surface || "mobile-rendering",
            ),
          ) +
            small(
              bi(
                "Mobile Thread/display defects require the archived original reply and before/after iOS Simulator PNGs before closure. Backend-only fixes do not.",
                "移动端会话/显示缺陷在关闭前需要原始回复存档与修复前后的 iOS Simulator 截图；仅后端修复不需要。",
              ),
            ) +
            cbox(
              "remember",
              "yes",
              bi(
                "Require this for future mobile rendering bugs",
                "今后的移动端渲染缺陷默认要求此验收",
              ),
              true,
            ),
          (data) =>
            api(endpoint("surface"), {
              surface: data.get("surface"),
              remember: data.has("remember"),
            }),
        );
        break;
      case "view-original-reply": {
        const reply = await api(endpoint("original-reply"));
        drawer(bi("Original Agent reply", "原始 Agent 回复"), "<p>" + esc(reply.id) + "</p><pre style='white-space:pre-wrap;overflow-wrap:anywhere'>" + esc(reply.text) + "</pre>");
        break;
      }
      case "acceptance-reply":
        form(
          bi("Bind the original Agent reply", "绑定原始 Agent 回复"),
          field(bi("Reply ID", "回复 ID"), inp("replyId", d?.acceptance?.reply?.id || "")) +
            field(bi("Archived reply text (exact)", "回复存档全文（原样）"), area("text")) +
            field(
              bi("SHA-256 of the archive (optional, checked)", "存档 SHA-256（可选，会校验）"),
              inp("hash", "", false),
            ) +
            field(
              bi("Original incident link", "原始事故链接"),
              inp("incident", d?.acceptance?.reply?.incident || state.f.url || "", !state.f.url),
            ) +
            (d?.acceptance?.before
              ? small(
                  bi(
                    "Changing the reply ID, text or incident unbinds both screenshots and reopens a closed flow.",
                    "更改回复 ID、全文或事故链接会解除前后截图绑定，并重新打开已关闭的流程。",
                  ),
                )
              : ""),
          (data) => api(endpoint("reply"), Object.fromEntries(data)),
          bi("Bind reply", "绑定回复"),
        );
        break;
      case "acceptance-bind": {
        const shots = simulatorShots(),
          role = el.dataset.role;
        if (!Object.keys(shots).length) {
          toast(
            bi(
              "Capture or import an iOS Simulator PNG first",
              "请先截取或导入 iOS Simulator 截图",
            ),
          );
          break;
        }
        form(
          role === "after"
            ? bi("Bind the after-fix screenshot", "绑定修复后截图")
            : bi("Bind the defect screenshot", "绑定修复前截图"),
          field(bi("iOS Simulator PNG", "iOS Simulator 截图"), sel("evidence", shots)) +
            small(
              bi(
                "Select two different screenshots of the original reply. Each screenshot records its device, iOS version and app revision.",
                "请选择同一条原回复的两张不同截图。每张图都保留当时的机型、iOS 版本与 App 版本。",
              ),
            ),
          (data) =>
            api(endpoint("acceptance"), {
              role,
              evidence: data.get("evidence"),
            }),
          bi("Bind", "绑定"),
        );
        break;
      }
      case "simulator-capture": {
        const devices = await api("simulators");
        if (!devices.length) { toast(bi("Start an iOS Simulator first", "请先启动 iOS Simulator")); break; }
        const options = Object.fromEntries(devices.map(d => [d.udid, d.name + " · " + d.runtime.split("SimRuntime.").at(-1).replaceAll("-", ".")]));
        form(bi("Capture iOS Simulator", "截取 iOS Simulator"),
          field(bi("Simulator", "模拟器"), sel("udid", options)) +
          field(bi("Screenshot label", "截图说明"), inp("name")) +
          field(bi("App revision on the simulator", "模拟器上的 App 版本"), inp("build")),
          data => api(endpoint("simulator"), Object.fromEntries(data)), bi("Capture", "截取"));
        break;
      }
      case "simulator-import":
        form(
          bi("Import a simctl PNG", "导入 simctl 截图"),
          field(
            bi("PNG from `xcrun simctl io … screenshot`", "`xcrun simctl io … screenshot` 生成的 PNG"),
            '<input type="file" name="file" accept="image/png" required>',
          ) +
            field(bi("Screenshot label", "截图说明"), inp("name")) +
            field(bi("Simulator model", "模拟器机型"), inp("model", "", true, "iPhone 16 Pro")) +
            field(bi("iOS version", "iOS 版本"), inp("os", "", true, "iOS 18.2")) +
            field(bi("App revision", "App 版本"), inp("build")) +
            field(
              bi("Captured at (ISO time, optional)", "截取时间（ISO，可选）"),
              inp("captured", "", false, "2026-01-31T09:30:00Z"),
            ) +
            field(bi("Simulator UDID (optional)", "模拟器 UDID（可选）"), inp("udid", "", false)) +
            field(bi("Capture command (optional)", "截图命令（可选）"), inp("command", "", false)),
          async (data) => {
            const qp = new URLSearchParams({
              platform: "iOS",
              method: "iOS Simulator",
              environment: "iOS Simulator",
            });
            for (const k of ["name", "model", "os", "build", "captured", "udid", "command"])
              if (data.get(k)) qp.set(k, data.get(k));
            await api(endpoint("evidence") + "?" + qp, data.get("file"), true);
          },
          bi("Import", "导入"),
        );
        break;
    }
  } catch (e) {
    toast(e.message);
  } finally {
    if (el.dataset.act === "delivery-refresh") el.disabled = false;
  }
});
// Polls only while something is moving, and only repaints this panel.
setInterval(() => {
  const d = state.delivery?.data;
  if (
    document.hidden ||
    state.page !== "flow" ||
    state.tab !== "verify" ||
    state.delivery?.flow !== state.f?.id ||
    !(
      d?.stages?.some((s) => s.state === "active") ||
      d?.receipts?.some((r) => r.state === "running")
    )
  )
    return;
  void loadDelivery();
}, 7000);
