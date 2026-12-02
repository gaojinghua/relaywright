"use strict";
const $ = (s) => document.querySelector(s),
  view = $("#view"),
  dlg = $("#drawer"),
  token = $("meta[name=session]").content;
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const I = (k) => window.workbenchIcons[k] || "",
  types = {
    feature: L("功能开发"),
    bug: L("Bug 修复"),
    refactor: L("大型重构"),
    review: L("代码评审"),
  },
  icons = {
    feature: "Layers",
    bug: "Bug",
    refactor: "GitBranch",
    review: "GitPullRequest",
  };
const models = {
  "fable-high": "Fable 5.2 · HIGH",
  "fable-xhigh": "Fable 5.2 · X-HIGH",
  "opus-high": "Opus 5.5 · HIGH",
  "opus-xhigh": "Opus 5.5 · X-HIGH",
};
const fmt = (iso) =>
  iso
    ? new Date(iso).toLocaleString(lang === "zh" ? "zh-CN" : "en-GB", {
        month: lang === "en" ? "short" : "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : L("未提供");
const btn = (name, text, icon = "", cls = "", data = "") =>
  '<button type="button" class="btn ' +
  cls +
  '" data-act="' +
  name +
  '" ' +
  data +
  ">" +
  I(icon) +
  esc(text) +
  "</button>";
const nav = (url, text, icon, active) =>
  '<a class="nav-item ' +
  (active ? "is-active" : "") +
  '" href="#' +
  esc(url) +
  '">' +
  I(icon) +
  esc(text) +
  "</a>";
const tag = (text, state = "") =>
  '<span class="flag ' + state + '">' + esc(text) + "</span>";
const small = (t) => '<span class="meta">' + esc(t) + "</span>";
const empty = (t) => '<div class="empty">' + esc(t) + "</div>";
const title = (k, t, actions = "", subtitle = "") =>
  '<div class="page-head"><div><p class="eyebrow">' +
  esc(k) +
  "</p><h1>" +
  esc(t) +
  "</h1>" +
  (subtitle ? "<p>" + esc(subtitle) + "</p>" : "") +
  '</div><div class="tools">' +
  actions +
  "</div></div>";
const section = (t, extra = "") =>
  '<div class="panel-heading section"><h2>' +
  esc(t) +
  "</h2>" +
  extra +
  "</div>";
const field = (text, control) => "<label>" + esc(text) + control + "</label>";
const inp = (name, value = "", required = true, placeholder = "") =>
  '<input name="' +
  name +
  '" value="' +
  esc(value) +
  '" placeholder="' +
  esc(placeholder) +
  '" ' +
  (required ? "required" : "") +
  ">";
const area = (name, value = "", required = true) =>
  '<textarea name="' +
  name +
  '" ' +
  (required ? "required" : "") +
  ">" +
  esc(value) +
  "</textarea>";
const opts = (list, pick) =>
  Object.entries(list)
    .map(
      ([key, val]) =>
        '<option value="' +
        esc(key) +
        '" ' +
        (key === String(pick) ? "selected" : "") +
        ">" +
        esc(L(val)) +
        "</option>",
    )
    .join("");
const sel = (name, list, pick) =>
  '<select name="' + name + '">' + opts(list, pick) + "</select>";
const cbox = (name, val, label, checked) =>
  '<label class="check"><input type="checkbox" name="' +
  name +
  '" value="' +
  esc(val) +
  '" ' +
  (checked ? "checked" : "") +
  ">" +
  esc(label) +
  "</label>";
const ext = (url, label) =>
  url
    ? '<a class="link" target="_blank" rel="noreferrer" href="' +
      esc(url) +
      '">' +
      esc(label) +
      " ↗</a>"
    : "";
const chars = (s) => Array.from(s || "").length;
const state = {
  global: null,
  f: null,
  page: "overview",
  tab: "artifact",
  n: 0,
  mode: "preview",
  filter: "all",
  anchor: null,
  busy: false,
};
let epoch = 0,
  toastId;
async function api(path, body, raw = false, signal) {
  const headers = { "X-Workbench-Session": token };
  const init = { headers, signal };
  if (body !== undefined) {
    init.method = "POST";
    if (raw) init.body = body;
    else {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify({ ...body, language: lang });
    }
  }
  const res = await fetch("/api/" + path, init);
  const j = await res.json();
  if (!res.ok) throw Error(L(j.error) || L("操作未完成"));
  return j;
}
const endpoint = (op = "") => "flows/" + state.f.id + (op ? "/" + op : "");
function toast(text) {
  const n = $("#notify");
  n.textContent = text;
  n.className = "toast";
  clearTimeout(toastId);
  toastId = setTimeout(() => {
    n.textContent = "";
    n.className = "";
  }, 4800);
}
function drawer(t, body) {
  dlg.classList.remove("image-view", "actual-size");
  $("#dt").textContent = t;
  $("#dc").innerHTML = body;
  if (!dlg.open) dlg.showModal();
}
function form(t, fields, fn, submit = L("保存")) {
  drawer(
    t,
    "<form>" +
      fields +
      '<div id="form-error" role="alert"></div><div class="tools"><button class="btn primary" type="submit">' +
      esc(submit) +
      "</button>" +
      btn("close", L("取消"), "", "quiet") +
      "</div></form>",
  );
  const el = $("#dc form");
  el.onsubmit = async (e) => {
    e.preventDefault();
    const b = el.querySelector("button[type=submit]");
    b.disabled = true;
    try {
      await fn(new FormData(el));
      dlg.close();
      await loadPage();
    } catch (err) {
      $("#form-error").className = "error";
      $("#form-error").textContent = err.message;
    } finally {
      b.disabled = false;
    }
  };
}
function renderNav() {
  const p = state.page;
  $("#rail").innerHTML =
    '<div class="brand"><span class="mark">' +
    I("Workflow") +
    L(
      '</span>Relaywright</div><button type="button" class="touch-nav" data-act="menu">收起导航</button><div class="nav-label">工作空间</div><nav>',
    ) +
    nav("overview", L("研发总览"), "LayoutDashboard", p === "overview") +
    nav("inbox", bi("Linear inbox", "Linear 收件箱"), "Inbox", p === "inbox") +
    nav("flows", L("任务流程"), "Workflow", p === "flows" || p === "flow") +
    nav("sessions", L("原始会话"), "History", p === "sessions") +
    L('</nav><div class="nav-label">配置</div><nav>') +
    nav("accounts", L("账号额度"), "Timer", p === "accounts") +
    nav("models", L("模型策略"), "SlidersHorizontal", p === "models") +
    nav("connections", L("集成与授权"), "ShieldCheck", p === "connections") +
    L(
      '</nav><div class="rail-foot"><span class="avatar">R</span><span><b>Local</b>本机工作空间</span></div>',
    );
}
function road(f, interactive = false) {
  const dest =
    f.type === "review"
      ? ["artifact", "artifact", "trace", "trace", "events"]
      : ["artifact", "artifact", "trace", "verify", "verify", "verify"];
  const element = interactive ? "a" : "div";
  return (
    L('<div class="road" aria-label="流程阶段">') +
    state.global.stages[f.type]
      .map(
        (s, i) =>
          "<" +
          element +
          (interactive ? ' href="' + flowLink(f, dest[i]) + '"' : "") +
          ' class="stop ' +
          (i < f.stage ? "past" : i === f.stage ? "here" : "") +
          '" ' +
          (i === f.stage ? 'aria-current="step"' : "") +
          "><i></i>" +
          esc(L(s)) +
          "</" +
          element +
          ">",
      )
      .join("") +
    "</div>"
  );
}
function quotaCountdown(reset, now) {
  const minutes = Math.ceil((Date.parse(reset) - now) / 60000);
  if (minutes <= 0) return bi("Time passed · awaiting confirmation", "时间已到，待核验");
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  const parts = [
    days && days + bi("d", "天"),
    hours && hours + bi("h", "小时"),
    rest && rest + bi("m", "分"),
  ].filter(Boolean);
  return bi("In ", "还有 ") + parts.join(" ");
}
function quotaReset(reset, now) {
  if (!Number.isFinite(Date.parse(reset)))
    return '<span class="reset-unknown">' + bi("Time unavailable", "暂未提供时间") + "</span>";
  return '<time datetime="' + esc(reset) + '">' + esc(fmt(reset)) +
    '</time><span class="quota-countdown" data-until="' + esc(reset) + '">' +
    esc(quotaCountdown(reset, now)) + "</span>";
}
function quotaBadge(q, now) {
  if (q.error || [q.five, q.week].some(w => Date.parse(w?.reset) <= now))
    return tag(L("待核验"), "warn");
  if (q.five?.used >= 100) return tag(L("5h 已用尽"), "warn");
  if (q.week?.used >= 100) return tag(L("周额度已用尽"), "warn");
  return tag(typeof q.five?.used === "number" ? L("可用") : L("等待读取"));
}
function updateQuotaClocks() {
  const now = Date.now();
  for (const node of document.querySelectorAll(".quota-countdown")) {
    const text = quotaCountdown(node.dataset.until, now);
    if (node.textContent !== text) node.textContent = text;
  }
  for (const node of document.querySelectorAll("[data-quota-status]")) {
    const q = state.global?.quotas.find(q => q.account === node.dataset.quotaStatus) || {};
    const badge = quotaBadge(q, now);
    if (node.innerHTML !== badge) node.innerHTML = badge;
  }
}
function quotaCards() {
  const now = Date.now();
  return (
    '<div class="grid-three">' +
    ["A", "B", "C"]
      .map((account) => {
        const q = state.global.quotas.find((q) => q.account === account) || {},
          five = q.five?.used,
          w = q.week?.used;
        return (
          '<article class="quota-card"><header class="row between"><b>Claude ' +
          account +
          '</b><span data-quota-status="' + account + '">' + quotaBadge(q, now) +
          '</span></header><div class="quota-main"><div class="qnum">' +
          (typeof five === "number"
            ? esc(Number((100 - five).toFixed(1))) + "%"
            : "—") +
          L('<small>5h 剩余</small></div>') +
          '<div class="quota-five-reset"><span class="reset-label">' +
          bi("5-hour reset", "5 小时额度重置") + "</span>" +
          quotaReset(q.five?.reset, now) + '</div></div><div class="meter ' +
          (five >= 90 ? "warn" : "") +
          '"><i style="width:' +
          Math.max(0, Math.min(100, 100 - (five ?? 100))) +
          '%"></i></div><footer class="dim"><div class="quota-week"><span>' +
          (w >= 100 ? L("周额度已用尽") : L("本周剩余") + " " +
            (typeof w === "number" ? esc(Number((100 - w).toFixed(1))) + "%" : "—")) +
          '</span><span class="week-reset">' + bi("Weekly reset", "周额度重置") + "</span>" +
          quotaReset(q.week?.reset, now) + "</div>" +
          (q.error && q.lastGoodAt ? "<div>" + L("上次成功") + " " + fmt(q.lastGoodAt) + "</div>" : "") +
          "</footer></article>"
        );
      })
      .join("") +
    "</div>"
  );
}
const flowLink = (f, tab = "artifact") =>
  "#flow/" + encodeURIComponent(f.id) + "/" + tab;
function flowRows(fs) {
  return fs.length
    ? '<div class="work-table">' +
        fs
          .map(
            (f) =>
              '<a class="work-row" href="' +
              flowLink(f) +
              '"><div><span class="kicker">' +
              esc(f.issue || types[f.type]) +
              "</span><h3>" +
              esc(f.title) +
              "</h3></div><span>" +
              tag(L(state.global.stages[f.type][f.stage])) +
              '</span><span class="tools">' +
              small("v" + (f.version || 0)) +
              " " +
              I("ChevronRight") +
              "</span></a>",
          )
          .join("") +
        "</div>"
    : empty(L("这一分类还没有流程。"));
}
function dashboard() {
  const fs = state.global.flows,
    f = fs.slice().sort((a, b) => b.updated.localeCompare(a.updated))[0];
  const heads = title(
    "Engineering workspace",
    L("研发总览"),
    btn("new", L("接入任务"), "Plus", "primary"),
  );
  const focus = f
    ? L(
        '<div class="stage-card"><div class="stage-art" aria-hidden="true"></div><div class="panel-heading"><span class="eyebrow">当前研发流程</span><a class="darklink" href="',
      ) +
      flowLink(f) +
      L('">进入流程 ') +
      I("ArrowRight") +
      "</a></div><h2>" +
      esc(f.title) +
      "</h2><small>" +
      esc(types[f.type]) +
      "　/　" +
      esc(L(state.global.stages[f.type][f.stage])) +
      "</small>" +
      road(f) +
      "</div>"
    : '<div class="stage-card"><div class="stage-art" aria-hidden="true"></div><p class="eyebrow">' +
      bi("Workflow intake", "研发流程") +
      "</p><h2>" +
      bi("Start your first workflow", "接入第一项研发任务") +
      "</h2><p>Linear → Artifact → Claude → Codex</p>" +
      btn("new", L("接入任务"), "Plus", "primary") +
      "</div>";
  return (
    heads +
    focus +
    section(L("账号额度"), btn("quota", L("刷新"), "Timer", "quiet small")) +
    quotaCards() +
    section(L("任务流转"), L('<a class="link" href="#flows">全部流程 →</a>')) +
    flowRows(fs.slice(0, 6)) +
    (f
      ? section(L("协作记录")) +
        '<div class="overview-grid"><a class="panel tile" href="' +
        flowLink(f, "trace") +
        '">' +
        I("Fingerprint") +
        L("<b>核对原始会话</b>") +
        small(f.runCount + L(" 次执行 · ") + f.traceDiff + L(" 条上下文差异")) +
        '</a><a class="panel tile" href="' +
        flowLink(f, "handoff") +
        '">' +
        I("GitBranch") +
        L("<b>Artifact 交接</b>") +
        small(L("查看冻结版本、评论与下一位执行者")) +
        "</a></div>"
      : "")
  );
}
function flows() {
  return (
    title(
      "Issue workflows",
      L("任务流程"),
      btn("inbox", bi("Linear inbox", "Linear 收件箱"), "Inbox") +
        btn("new", L("接入任务"), "Plus", "primary"),
    ) +
    '<div class="tools section">' +
    Object.entries({ all: L("全部"), ...types })
      .map(
        ([k, v]) =>
          '<button class="filter ' +
          (state.filter === k ? "sel" : "") +
          '" data-act="filter" data-key="' +
          k +
          '">' +
          esc(v) +
          "</button>",
      )
      .join("") +
    "</div>" +
    flowRows(
      state.global.flows.filter(
        (f) => state.filter === "all" || f.type === state.filter,
      ),
    )
  );
}
function accounts() {
  return (
    title(
      "Usage windows",
      L("账号额度"),
      btn("quota", L("刷新官方用量"), "Timer", "primary"),
      L("每个配置单独读取 Claude 的五小时与七天窗口。") +
        " · " +
        Intl.DateTimeFormat().resolvedOptions().timeZone,
    ) +
    quotaCards() +
    section(L("最近核验")) +
    '<div class="panel">' +
    ["A", "B", "C"]
      .map((a) => {
        const q = state.global.quotas.find((q) => q.account === a);
        return (
          '<div class="row between"><b>Claude ' +
          a +
          "</b>" +
          small(q?.email || L("身份尚未核验")) +
          small(L(q?.error) || L(q?.source) || L("未读取")) +
          small(fmt(q?.at)) +
          "</div>"
        );
      })
      .join("") +
    "</div>"
  );
}
function policies() {
  const p = state.global.policy;
  return (
    title("Agent preferences", L("模型策略")) +
    L(
      '<div class="panel policy"><h2>Claude 模型权限</h2><form id="policy" class="stack">',
    ) +
    Object.entries(models)
      .map(([k, v]) => cbox("allowed", k, v, p.allowed.includes(k)))
      .join("") +
    "<hr>" +
    field(L("Artifact 默认"), sel("artifact", models, p.artifact)) +
    field(
      bi("Default coding model", "默认编码模型"),
      sel("code", models, p.code || p.artifact),
    ) +
    field(L("建议升级时使用"), sel("alternate", models, p.alternate)) +
    field(L("运行速度"), sel("speed", { standard: L("标准") }, "standard")) +
    cbox("remind", "true", L("复杂任务或结果需返工时提示升级"), p.remind) +
    field(
      L("会话留痕的默认视图"),
      sel(
        "trace",
        { expanded: L("展开原文核验"), compact: L("折叠原文，保留入口") },
        p.trace,
      ),
    ) +
    L('<div><button class="btn primary">保存策略</button></div></form></div>')
  );
}
function connections() {
  return (
    title("Connections", L("集成与授权"), connectionButtons()) +
    '<div class="stack"><article class="panel"><div class="panel-heading"><h2>Linear</h2>' +
    tag(
      state.global.linear ? L("已连接") : L("等待授权"),
      state.global.linear ? "good" : "warn",
    ) +
    L(
      "</div><p>授权保存在本机工作台，供三个 Claude 配置的任务统一使用。</p><div>",
    ) +
    btn(
      "authorize",
      state.global.linear ? L("检查连接") : L("在 Chrome 中授权"),
      "Link",
      "primary",
    ) +
    " " +
    btn("new", L("从工单号接单"), "Plus") +
    L(
      '</div></article><article class="panel"><h2>GitHub 与 Argo CD</h2><p>通过本机 gh 和 argocd 登录身份读取指定 PR 与应用的状态。在任务的「验证与发布」页关联来源。</p></article><article class="panel"><h2>Claude 与 Codex</h2><p>Claude 使用 A、B、C 各自的登录配置。Codex 使用本机登录。每次派单关联本机工作目录和原始会话。</p>',
    ) +
    accountButtons() +
    "</article></div>"
  );
}
const allTabs = {
  artifact: [L("Artifact 与讨论"), "FileText"],
  handoff: [L("跨账号交接"), "GitBranch"],
  trace: [L("原始会话"), "Fingerprint"],
  verify: [L("验证与发布"), "Rocket"],
  events: [L("事件时间线"), "History"],
};
function activeV() {
  return (
    state.f.versions.find((v) => v.n === state.n) || state.f.versions.at(-1)
  );
}
function flow() {
  const f = state.f;
  return (
    title(
      (f.issue || "Workspace") + " / " + types[f.type],
      f.title,
      (f.url ? ext(f.url, bi("Open in Linear", "打开 Linear 工单")) : "") +
        (f.type === "bug" && f.versions.length
          ? btn(
              "bug-fix",
              bi("Fix → verify", "修复 → 验证"),
              "Play",
              "",
              f.runs.some((r) => r.state === "running") ||
                f.jobs?.some((j) => j.state === "waiting")
                ? "disabled"
                : "",
            )
          : "") +
        btn("stage", L(state.global.stages[f.type][f.stage]), "Milestone") +
        btn("freeze", L("交接 Artifact"), "Send", "primary"),
    ) +
    '<div class="flow-road">' +
    road(f, true) +
    "</div>" +
    '<div class="tabs">' +
    Object.entries(allTabs)
      .map(
        ([k, [label, ic]]) =>
          '<a class="' +
          (state.tab === k ? "active" : "") +
          '" href="' +
          flowLink(f, k) +
          '">' +
          I(ic) +
          esc(label) +
          "</a>",
      )
      .join("") +
    "</div>" +
    ({ artifact, trace, handoff, verify, events }[state.tab] || artifact)()
  );
}
let compareLines;
function diff(a, b) {
  let start = 0,
    end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - end - 1] === b[b.length - end - 1]
  )
    end++;
  return {
    prefix: a.slice(0, start),
    removed: a.slice(start, a.length - end),
    added: b.slice(start, b.length - end),
    suffix: end ? a.slice(-end) : "",
  };
}
function diffHtml(a, b) {
  if (a === b) return tag(L("内容一致"), "good");
  if (/[\r\n]/.test(a) || /[\r\n]/.test(b)) {
    const rendered = compareLines(a, b)
      .map(({ kind, text }) => {
        const safe = esc(text);
        if (kind === "delete") return "<del>" + safe + "</del>";
        if (kind === "insert") return "<ins>" + safe + "</ins>";
        return safe;
      })
      .join("");
    return '<pre class="delta">' + rendered + "</pre>";
  }
  const d = diff(a, b);
  return (
    '<pre class="delta">' +
    esc(d.prefix.slice(-100)) +
    "<del>" +
    esc(d.removed) +
    "</del><ins>" +
    esc(d.added) +
    "</ins>" +
    esc(d.suffix.slice(0, 100)) +
    "</pre>"
  );
}
function artifact() {
  const f = state.f,
    v = activeV();
  if (!v)
    return (
      empty(L("当前流程还没有 Artifact。")) +
      btn("edit", L("创建首版"), "Plus", "primary")
    );
  const threads = f.comments.filter((c) => c.n === v.n && !c.parent);
  const content =
    state.mode === "source"
      ? L(
          '<textarea class="source-text" readonly id="source" aria-label="可选区的版本原文">',
        ) +
        esc(v.body) +
        "</textarea>" +
        btn("anchor", L("评论选中的原文"), "MessageSquare", "small")
      : state.mode === "diff"
        ? v.n > 1
          ? diffHtml(f.versions[v.n - 2].body, v.body)
          : empty(L("这是第一个版本。"))
        : v.format === "html"
          ? L(
              '<iframe class="doc-preview" sandbox="allow-scripts" referrerpolicy="no-referrer" title="Artifact 交互预览" src="/artifact/',
            ) +
            esc(f.id) +
            "/" +
            v.n +
            '"></iframe>' +
            btn("anchor", L("评论选中的段落"), "MessageSquare", "small")
          : '<div id="prose" class="paper-text">' +
            renderDocument(
              v,
              f.comments.filter((c) => c.n === v.n),
            ) +
            "</div>" +
            btn("anchor", L("评论选中的段落"), "MessageSquare", "small");
  return (
    '<div class="split"><article class="paper"><div class="paper-top row between"><strong>' +
    I("FileText") +
    L(
      ' Artifact</strong><select id="versions" aria-label="Artifact 版本" style="width:auto">',
    ) +
    f.versions
      .slice()
      .reverse()
      .map(
        (x) =>
          '<option value="' +
          x.n +
          '" ' +
          (v.n === x.n ? "selected" : "") +
          ">v" +
          x.n +
          " · " +
          esc(x.author) +
          "</option>",
      )
      .join("") +
    '</select></div><div class="panel-heading"><h2>' +
    esc(v.title) +
    "</h2>" +
    tag(
      f.approved === v.n ? L("已批准") : "v" + v.n,
      f.approved === v.n ? "good" : "",
    ) +
    '</div><div class="panel-heading save-line"><div class="subtabs">' +
    Object.entries({
      preview: L("预览"),
      source: L("原文"),
      diff: L("版本差异"),
    })
      .map(
        ([k, t]) =>
          '<button data-act="mode" data-key="' +
          k +
          '" class="' +
          (state.mode === k ? "sel" : "") +
          '">' +
          t +
          "</button>",
      )
      .join("") +
    "</div>" +
    ext(v.source, L("原生 Artifact")) +
    '</div><div class="save-line">' +
    content +
    '</div><div class="tools save-line">' +
    btn("edit", L("编辑新版本"), "FileText") +
    (v.n === f.versions.at(-1).n
      ? btn(
          "approve",
          L("批准此版"),
          "Check",
          "",
          f.approved === v.n ? "disabled" : "",
        )
      : btn("restore", L("还原为新版本"), "History")) +
    L(
      '</div></article><aside class="panel thread-panel"><div class="panel-heading"><h2>段落讨论</h2>',
    ) +
    tag("v" + v.n + " · " + threads.length + L(" 个讨论")) +
    '</div><div class="thread">' +
    (threads.length
      ? threads.map((c) => comment(c, f.comments)).join("")
      : empty(L("当前版本没有评论。可选中原文，或直接发起讨论。"))) +
    '</div><div class="tools">' +
    btn("comment", L("写评论"), "MessageSquare") +
    btn("ask", L("让 Claude 回复"), "Send", "small") +
    "</div></aside></div>"
  );
}
function comment(c, all) {
  return (
    '<article tabindex="-1" id="thread-' +
    esc(c.id) +
    '" class="comment"><div class="row between"><b>' +
    esc(c.author) +
    "</b>" +
    small(c.resolved ? L("已解决") : fmt(c.time)) +
    "</div>" +
    (c.anchor && !c.parent
      ? '<button type="button" class="quote quote-link" data-show-anchor="' +
        esc(c.id) +
        '">' +
        esc(c.anchor.quote) +
        "</button>"
      : "") +
    '<div class="comment-copy">' +
    renderDocument({ format: "markdown", body: c.text }, []) +
    "</div>" +
    (c.run
      ? '<div class="tools">' +
        btn(
          "open",
          bi("Original session", "原始会话"),
          "ArrowUpRight",
          "small",
          'data-id="' + esc(c.run) + '"',
        ) +
        '<a class="link" href="' +
        flowLink(state.f, "trace") +
        "/" +
        esc(c.run) +
        '">' +
        bi("Inspect transfer", "核对传递") +
        "</a></div>"
      : "") +
    (!c.parent
      ? '<div class="tools">' +
        btn("reply", L("回复"), "", "small", 'data-id="' + c.id + '"') +
        btn("ask", L("请 Claude 回复"), "", "small", 'data-id="' + c.id + '"') +
        btn(
          "resolve",
          c.resolved ? L("重新打开") : L("解决"),
          "",
          "small",
          'data-id="' + c.id + '"',
        ) +
        "</div>"
      : "") +
    all
      .filter((x) => x.parent === c.id)
      .map((r) => comment(r, []))
      .join("") +
    "</article>"
  );
}
function queueHtml(f) {
  return (f.jobs || [])
    .slice()
    .reverse()
    .map(
      (j) =>
        '<div class="queue-entry"><b>Claude ' +
        esc(j.account) +
        " · " +
        esc(L(j.note)) +
        "</b> " +
        small(
          j.nextCheck && j.state === "waiting"
            ? L("下次核验 ") + fmt(j.nextCheck)
            : fmt(j.created),
        ) +
        (j.state === "waiting"
          ? btn(
              "cancel-job",
              L("取消排队"),
              "",
              "small",
              'data-id="' + j.id + '"',
            )
          : "") +
        "</div>",
    )
    .join("");
}
function priorSessionButton(r) {
  return r?.session
    ? btn(
        "open",
        bi("From · ", "上一步 · ") +
          (r.agent === "Claude" ? "Claude " + r.account : "Codex"),
        "ArrowUpRight",
        "small",
        'data-id="' + esc(r.id) + '"',
      )
    : "";
}
function handoff() {
  const f = state.f;
  return (
    queueHtml(f) +
    L(
      '<div class="panel"><div class="panel-heading"><h2>版本如何交到下一个账号</h2>',
    ) +
    btn("freeze", L("冻结交接包"), "Plus") +
    '</div><div class="transfer">' +
    [L("Artifact 版本"), L("未解决的评论"), L("下一步指令"), L("目标原会话")]
      .map(
        (s, i) =>
          "<span>" +
          I(["FileText", "MessageSquare", "ListChecks", "Fingerprint"][i]) +
          s +
          "</span>",
      )
      .join("<b>→</b>") +
    "</div></div>" +
    section(L("交接记录")) +
    '<div class="stack">' +
    (f.handoffs.length
      ? f.handoffs
          .slice()
          .reverse()
          .map(
            (h) =>
              '<article class="panel"><div class="panel-heading"><h2>v' +
              h.packet.artifact.version +
              " → " +
              esc(h.packet.target) +
              "</h2>" +
              small(fmt(h.time)) +
              '</div><p class="pretext">' +
              esc(h.packet.next) +
              "</p>" +
              '<div class="tools">' +
              [
                ...new Set(
                  [
                    h.packet.checkpoint?.session,
                    ...(h.packet.previousResults || []).map((x) => x.session),
                  ].filter(Boolean),
                ),
              ]
                .map((s) =>
                  priorSessionButton(f.runs.findLast((r) => r.session === s)),
                )
                .join("") +
              "</div>" +
              small(
                h.packet.comments.length +
                  L(" 条未决讨论 · SHA-256 ") +
                  h.hash.slice(0, 14),
              ) +
              L(
                '<details><summary>查看冻结的原文与上下文</summary><pre class="code">',
              ) +
              esc(JSON.stringify(h.packet, null, 2)) +
              "</pre></details><div>" +
              btn(
                "dispatch",
                L("派给 ") + h.packet.target,
                "Send",
                "primary",
                'data-id="' + h.id + '"',
              ) +
              "</div></article>",
          )
          .join("")
      : empty(L("选择版本和执行者，冻结后可以先核对内容，再派单。"))) +
    "</div>"
  );
}
function trace() {
  const rs = state.f.runs;
  if (!rs.length)
    return empty(
      L("执行后会在这里留下发送原文、接收回执、执行结果和原始会话入口。"),
    );
  return (
    '<div class="stack">' +
    rs
      .slice()
      .reverse()
      .map((r) => {
        const matched = r.matched === true;
        return (
          '<article id="run-' +
          esc(r.id) +
          '" class="panel"><div class="panel-heading"><h2>' +
          esc(r.title || r.agent) +
          "</h2>" +
          tag(
            {
              done: L("已完成"),
              running: L("执行中"),
              failed: L("失败"),
              interrupted: L("已中断"),
              limited: bi("Quota reached", "额度耗尽"),
            }[r.state] || r.state,
            r.state === "failed" ? "warn" : "",
          ) +
          '</div><div class="row">' +
          tag(r.agent === "Codex" ? "Codex" : "Claude " + r.account) +
          tag(
            r.matched == null
              ? L("待取得回执")
              : matched
                ? bi("Task text matched", "派单原文一致")
                : bi("Task text differs", "派单原文有差异"),
            r.matched == null ? "" : matched ? "good" : "warn",
          ) +
          (r.qa
            ? tag(
                "QA · " + r.qa.verdict,
                r.qa.verdict === "passed" ? "good" : "warn",
              )
            : "") +
          (r.referencedBytes
            ? small(
                bi("Reused version · ", "复用同版正文 · ") +
                  r.referencedBytes +
                  " B",
              )
            : "") +
          small(fmt(r.time)) +
          '</div><div class="tools">' +
          priorSessionButton(state.f.runs.find((x) => x.id === r.parentRun)) +
          (r.senderSession
            ? btn(
                "source",
                L("发送方 Codex 原会话"),
                "ArrowUpRight",
                "",
                'data-id="' + r.id + '"',
              )
            : "") +
          (r.session
            ? btn(
                "open",
                L("打开 ") + r.agent + L(" 原会话"),
                "ArrowUpRight",
                "",
                'data-id="' + r.id + '"',
              )
            : "") +
          (r.agent === "Codex" && ["failed", "interrupted"].includes(r.state)
            ? btn(
                "recover",
                bi("Reconnect receipt", "重新关联回执"),
                "Link",
                "small",
                'data-id="' + r.id + '"',
              )
            : "") +
          btn(
            "audit",
            r.audit ? L("已人工核对") : L("记录人工核对"),
            "Check",
            "quiet small",
            'data-id="' + r.id + '"',
          ) +
          "</div><details " +
          (state.global.policy.trace === "expanded" ? "open" : "") +
          L("><summary>发送与接收原文　") +
          chars(r.sent) +
          " / " +
          (r.received == null ? "—" : chars(r.received)) +
          L(
            ' 字符</summary><div class="audit-grid"><div><b>工作台发送</b><pre class="code">',
          ) +
          esc(r.sent) +
          L('</pre></div><div><b>原会话接收</b><pre class="code">') +
          esc(r.received ?? L("尚未取得接收文本")) +
          "</pre></div></div>" +
          (r.matched === false
            ? L("<h3>差异</h3>") + diffHtml(r.sent, r.received)
            : "") +
          L("</details><details><summary>执行结果与模型</summary><p>") +
          esc(r.actualModel || models[r.model] || r.model) +
          " · " +
          esc(r.speed === "standard" ? L("标准速度请求") : L("历史运行")) +
          '</p><pre class="code">' +
          esc(r.output || r.error || L("等待返回")) +
          "</pre>" +
          (r.operations?.length
            ? '<div class="operation-list">' +
              r.operations
                .map(
                  (o) =>
                    "<div><b>" +
                    esc(o.tool) +
                    "</b> " +
                    esc(o.file) +
                    " " +
                    tag(o.status, o.status === "error" ? "warn" : "") +
                    "</div>",
                )
                .join("") +
              "</div>"
            : "") +
          small(L("会话 ") + (r.session || L("等待回执"))) +
          "</details>" +
          (r.session
            ? '<div class="caption">' +
              esc(
                r.agent === "Claude"
                  ? "Claude Desktop → Code → " + r.title
                  : "Codex → " + r.title,
              ) +
              "</div>"
            : "") +
          (r.audit
            ? small(L("人工核对 · ") + fmt(r.audit.at) + " · " + r.audit.note)
            : "") +
          "</article>"
        );
      })
      .join("") +
    "</div>"
  );
}
function events() {
  return (
    '<div class="panel">' +
    state.f.events
      .slice()
      .reverse()
      .map(
        (e) =>
          '<div class="timeline-item"><div class="panel-heading"><b>' +
          esc(L(e.title)) +
          "</b>" +
          small(fmt(e.time)) +
          "</div>" +
          small(e.actor) +
          '<div class="pretext">' +
          esc(e.detail) +
          "</div></div>",
      )
      .join("") +
    "</div>"
  );
}
function verify() {
  const f = state.f,
    platforms = [...new Set(f.evidence.map((e) => e.platform))],
    platform = platforms.includes(state.platform) ? state.platform : "all";
  const visible =
    platform === "all"
      ? f.evidence
      : f.evidence.filter((e) => e.platform === platform);
  const filter =
    platforms.length > 1
      ? '<div class="tools">' +
        ["all", ...platforms]
          .map(
            (p) =>
              '<button class="filter ' +
              (p === platform ? "sel" : "") +
              '" data-act="platform-filter" data-platform="' +
              esc(p) +
              '">' +
              esc(p === "all" ? L("全部") : p) +
              "</button>",
          )
          .join("") +
        "</div>"
      : "";

  return (
    (typeof deliveryPanel === "function" ? deliveryPanel() : "") +
    L(
      '<div class="panel"><div class="panel-heading"><h2>验证截图</h2><div class="tools">',
    ) +
    btn("qa", L("派给 Codex"), "ScanEye") +
    btn("capture", bi("Capture local page", "截取本地网页"), "Monitor") +
    btn("upload", L("添加截图"), "Image", "primary") +
    "</div></div>" +
    filter +
    (visible.length
      ? '<div class="matrix">' +
        visible
          .map(
            (e) =>
              '<figure><button class="thumb snapshot" data-act="image" data-id="' +
              e.id +
              '"><img src="' +
              esc(e.url) +
              '" alt="' +
              esc(e.name) +
              '"></button><figcaption><b>' +
              esc(e.platform) +
              " · " +
              esc(e.build) +
              "</b><br>" +
              small(
                e.name + " · " + e.environment + " · v" + (e.version || "—"),
              ) +
              (e.review
                ? tag(
                    e.review.verdict,
                    e.review.verdict === "passed" ? "good" : "warn",
                  )
                : "") +
              "</figcaption></figure>",
          )
          .join("") +
        "</div>"
      : empty(L("截图将按客户端、环境、构建和 Artifact 版本归档。"))) +
    "</div>" +
    section(L("发布与端侧状态"), btn("release", L("记录发布证据"), "Plus")) +
    '<div class="ledger">' +
    [
      "GitHub PR",
      "构建产物",
      "Argo CD",
      "线上版本",
      "Web",
      "iOS",
      "Android",
      "Mac",
    ]
      .map((k) => {
        const r = f.releases.findLast((r) => r.kind === k);
        return (
          '<div class="panel"><h3>' +
          esc(L(k)) +
          "</h3>" +
          tag(r?.status || L("待取证"), r ? "good" : "") +
          (r
            ? "<span>" + esc(r.title) + "</span>" + ext(r.source, L("来源"))
            : "") +
          "</div>"
        );
      })
      .join("") +
    "</div>" +
    section(L("发布记录")) +
    '<div class="panel">' +
    (f.releases.length
      ? f.releases
          .slice()
          .reverse()
          .map(
            (r) =>
              "<details><summary>" +
              esc(r.kind + " · " + r.title + " · " + r.status) +
              "</summary>" +
              small(fmt(r.time) + " · " + (r.revision || L("无版本号"))) +
              ext(r.source, L("查看来源")) +
              '<pre class="code">' +
              esc(JSON.stringify(r.details, null, 2)) +
              "</pre></details>",
          )
          .join("")
      : small(L("尚未关联构建、同步或发版凭据。"))) +
    '<div class="tools">' +
    btn("pr", L("读取 GitHub PR"), "GitPullRequest") +
    btn("actions", bi("Read build artifacts", "读取构建产物"), "Package") +
    btn("argo", L("读取 Argo CD"), "GitMerge") +
    btn("apple", bi("Check App Store", "核验 App Store"), "Monitor") +
    btn(
      "writeback",
      L("预览回写 Linear"),
      "Send",
      "",
      f.issue ? "" : "disabled",
    ) +
    "</div></div>"
  );
}
function sessions() {
  const fs = state.global.flows.filter((f) => f.runCount);
  return (
    title("Session ledger", L("原始会话")) +
    '<div class="stack">' +
    (fs.length
      ? fs
          .map(
            (f) =>
              '<a class="panel tile" href="' +
              flowLink(f, "trace") +
              '"><div class="panel-heading"><h2>' +
              esc(f.title) +
              "</h2>" +
              I("ArrowRight") +
              "</div>" +
              small(
                f.runCount +
                  L(" 条原始执行 · ") +
                  f.traceDiff +
                  L(" 条上下文差异"),
              ) +
              "</a>",
          )
          .join("")
      : empty(L("还没有工作台派发的执行。"))) +
    "</div>"
  );
}
function render() {
  if (!state.global) return;
  renderNav();
  const pages = {
    overview: dashboard,
    inbox: inboxPage,
    flows,
    models: policies,
    accounts,
    connections,
    flow,
    sessions,
  };
  const labels = {
    overview: L("研发总览"),
    inbox: bi("Linear inbox", "Linear 收件箱"),
    flows: L("任务流程"),
    models: L("模型策略"),
    accounts: L("账号额度"),
    connections: L("集成与授权"),
    flow: L("任务流程"),
    sessions: L("原始会话"),
  };
  $("#crumb").textContent = labels[state.page] || L("研发总览");
  view.innerHTML =
    '<div class="entrance">' + (pages[state.page] || dashboard)() + "</div>";
  if (state.page === "inbox") enterInbox();
  if (
    state.page === "flow" &&
    state.tab === "verify" &&
    typeof loadDelivery === "function"
  )
    void loadDelivery();
  if ($("#versions"))
    $("#versions").onchange = (e) => {
      state.n = +e.target.value;
      state.anchor = null;
      render();
    };
  if ($("#policy"))
    $("#policy").onsubmit = async (e) => {
      e.preventDefault();
      const d = new FormData(e.target);
      try {
        await api("policy", {
          ...Object.fromEntries(d),
          allowed: d.getAll("allowed"),
          remind: d.has("remind"),
        });
        await loadPage();
        toast(L("已保存模型策略"));
      } catch (err) {
        toast(err.message);
      }
    };
}
async function loadPage() {
  const ticket = ++epoch;
  const saved = JSON.parse(
    sessionStorage.getItem("relaywright.view") || "null",
  );
  const [p = "overview", id, tab, runId] = location.hash.slice(1).split("/");
  const g = await api("state");
  let f = null;
  if (p === "flow" && id) f = await api("flows/" + encodeURIComponent(id));
  if (ticket !== epoch) return;
  if (state.f?.id !== f?.id) {
    state.n = 0;
    state.platform = "all";
    state.mode = "preview";
    state.anchor = null;
  }
  if (saved && saved.hash === location.hash) {
    state.n = saved.version || 0;
    state.mode = saved.mode || "preview";
  }
  const fromInbox = state.page === "inbox" && p === "flow";
  state.global = g;
  state.page = p || "overview";
  state.f = f;
  state.tab = allTabs[tab] ? tab : "artifact";
  if (state.page === "flow" && !f) state.page = "flows";
  document.body.classList.remove("nav-open");
  render();
  if (fromInbox) window.scrollTo(0, 0);
  if (runId && tab === "trace")
    document.getElementById("run-" + runId)?.scrollIntoView({ block: "start" });
  if (saved && saved.hash === location.hash) {
    sessionStorage.removeItem("relaywright.view");
    document.querySelectorAll("main details").forEach((n, i) => {
      if (i < saved.expanded.length) n.open = saved.expanded[i];
    });
    requestAnimationFrame(() => scrollTo(0, saved.scroll || 0));
  }
}
