const bi = (en, zh) => (lang === "en" ? en : zh);
const linearConnectButton = (resume = "") =>
  '<button type="button" class="btn primary" data-act="authorize" data-resume="' +
  esc(resume) +
  '">' +
  bi("Connect Linear", "连接 Linear") +
  "</button>";
async function previewLinearWriteback() {
  const path = endpoint("writeback"),
    title = L("回写 Linear 工单");
  drawer(
    title,
    '<p role="status">' +
      bi("Preparing preview…", "正在准备回写预览…") +
      "</p>",
  );
  const [preview, connection] = await Promise.all([
    api(path + "?lang=" + lang),
    api("linear/status"),
  ]);
  const text = '<pre class="pretext">' + esc(preview.text) + "</pre>";
  if (connection.status !== "connected") {
    drawer(
      title,
      text +
        "<p>" +
        bi(
          "Connect Linear to send this update.",
          "连接 Linear 后即可发送这条更新。",
        ) +
        "</p>" +
        linearConnectButton("writeback"),
    );
    return;
  }
  form(
    title,
    text,
    async () => {
      await api(path, { rev: preview.rev });
      toast(bi("Update sent to Linear", "已回写 Linear 工单"));
    },
    L("确认发送到 ") + state.f.issue,
  );
}
const inboxState = {
  rows: null,
  busy: false,
  error: "",
  updated: 0,
  focus: "",
  scroll: 0,
  restore: false,
  filter: sessionStorage.getItem("relaywright.inbox.status") || "open",
  selected: new Set(),
};
const priorityLabels = [
  ["No priority", "无优先级"],
  ["Urgent", "紧急"],
  ["High", "高"],
  ["Normal", "普通"],
  ["Low", "低"],
];
function inboxPage() {
  const actions =
    (state.global.linear
      ? btn(
          "new-linear-issue",
          bi("New issue", "新建工单"),
          "Plus",
          "primary",
        ) +
        btn("batch-linear-issues", bi("Create in bulk", "批量新建"), "Layers") +
        btn("refresh-inbox", bi("Refresh", "刷新"), "History")
      : "") +
    btn("import-issue", bi("Import issue JSON", "导入工单 JSON"), "FileText");
  return (
    title("Linear", bi("My inbox", "我的收件箱"), actions) +
    '<section id="inbox-list" class="inbox-list" aria-label="' +
    esc(bi("Assigned open issues", "分配给我的待办工单")) +
    '">' +
    inboxContents() +
    "</section>"
  );
}
function visibleInboxRows() {
  const { rows, filter } = inboxState;
  return (rows || []).filter(
    (row) =>
      filter === "all" ||
      (filter === "open" ? !row.closed : "status:" + row.status === filter),
  );
}
function inboxControls(rows) {
  const counts = new Map();
  for (const row of rows)
    counts.set(row.status, (counts.get(row.status) || 0) + 1);
  const { filter, selected } = inboxState;
  if (filter.startsWith("status:") && !counts.has(filter.slice(7)))
    counts.set(filter.slice(7), 0);
  const option = (value, label, count) =>
    '<option value="' +
    esc(value) +
    '"' +
    (value === filter ? " selected" : "") +
    ">" +
    esc(label) +
    " (" +
    count +
    ")</option>";
  const choices =
    option(
      "open",
      bi("All open", "全部待办"),
      rows.filter((r) => !r.closed).length,
    ) +
    option("all", bi("All statuses", "全部状态"), rows.length) +
    [...counts.keys()]
      .sort((a, b) => a.localeCompare(b))
      .map((s) =>
        option("status:" + s, s || bi("No status", "无状态"), counts.get(s)),
      )
      .join("");
  const tools = selected.size
    ? '<div class="tools"><span>' +
      bi(selected.size + " selected", "已选 " + selected.size + " 张") +
      "</span>" +
      btn(
        "bulk-flows",
        bi("Start workflows", "批量接入流程"),
        "",
        "primary small",
      ) +
      btn("clear-inbox-selection", bi("Clear", "清空选择"), "", "quiet small") +
      "</div>"
    : "";
  const previous = sessionStorage.getItem("relaywright.linear.last-result")
    ? btn(
        "linear-last-result",
        bi("Last creation results", "上次创建结果"),
        "",
        "quiet small",
      )
    : "";
  const selectVisible = visibleInboxRows().length
    ? '<label class="select-visible"><input type="checkbox" data-inbox-all id="inbox-select-mobile">' +
      bi("Select shown", "全选当前列表") +
      "</label>"
    : "";
  return (
    '<div class="inbox-filters"><label>' +
    bi("Status", "状态") +
    ' <select id="inbox-status">' +
    choices +
    "</select></label>" +
    selectVisible +
    tools +
    previous +
    "</div>"
  );
}
function inboxContents() {
  if (!state.global.linear)
    return (
      '<div class="inbox-empty"><p>' +
      esc(
        bi(
          "Connect Linear to see your assigned issues.",
          "连接 Linear 即可查看分配给你的工单。",
        ),
      ) +
      "</p>" +
      linearConnectButton("inbox") +
      "</div>"
    );
  const { rows, busy, error } = inboxState;
  const alert = error
    ? '<p role="alert" class="error">' +
      esc(error) +
      " " +
      btn("refresh-inbox", bi("Retry", "重试"), "History") +
      "</p>"
    : "";
  if (!rows)
    return (
      alert ||
      '<p role="status" class="inbox-empty">' +
        esc(bi("Loading issues…", "正在读取工单…")) +
        "</p>"
    );
  const updated = busy
    ? bi("Refreshing…", "正在刷新…")
    : bi(
        "Priority first · Newest first within each priority",
        "紧急优先 · 同级按创建时间从新到旧",
      );
  const visible = visibleInboxRows();
  const summary =
    '<div class="inbox-summary"><strong>' +
    esc(
      inboxState.filter === "open"
        ? bi(visible.length + " open issues", visible.length + " 张待办工单")
        : bi(visible.length + " issues", visible.length + " 张工单"),
    ) +
    '</strong><span role="status">' +
    esc(updated) +
    "</span></div>" +
    inboxControls(rows);
  if (!visible.length)
    return (
      alert +
      summary +
      empty(bi("No issues match this status.", "当前状态下没有工单。"))
    );
  const fmt = new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en-GB", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const columns = [
    bi("Priority", "优先级"),
    bi("Issue", "工单"),
    bi("Status", "状态"),
    bi("Created", "创建时间"),
  ];
  return (
    alert +
    summary +
    '<table class="inbox-table"><thead><tr><th class="select-issue"><input type="checkbox" data-inbox-all id="inbox-select-all" aria-label="' +
    bi("Select all shown", "选中当前显示的工单") +
    '"' +
    (visible.every((r) => inboxState.selected.has(r.id)) ? " checked" : "") +
    "></th>" +
    columns.map((v) => '<th scope="col">' + esc(v) + "</th>").join("") +
    "</tr></thead><tbody>" +
    visible
      .map((row) => {
        const priority =
          Number.isInteger(row.priority) && priorityLabels[row.priority]
            ? row.priority
            : 0;
        const time = Date.parse(row.createdAt),
          local = Number.isFinite(time)
            ? '<time datetime="' +
              esc(row.createdAt) +
              '" title="' +
              esc(new Date(time).toLocaleString()) +
              '">' +
              esc(fmt.format(time)) +
              "</time>"
            : "—";
        return (
          '<tr data-inbox-id="' +
          esc(row.id) +
          '" class="rank-' +
          priority +
          '"><td class="select-issue"><input type="checkbox" data-select-issue="' +
          esc(row.id) +
          '" aria-label="' +
          esc(bi("Select ", "选择 ") + row.id) +
          '"' +
          (inboxState.selected.has(row.id) ? " checked" : "") +
          '></td><td class="inbox-priority"><span class="priority-chip"><i></i>' +
          esc(bi(...priorityLabels[priority])) +
          '</span></td><th scope="row"><button class="inbox-issue" data-act="choose-issue" data-id="' +
          esc(row.id) +
          '"><span class="issue-code">' +
          esc(row.id) +
          "</span><span>" +
          esc(row.title) +
          '</span></button></th><td class="inbox-status">' +
          esc(row.status || "—") +
          '</td><td class="inbox-created"><span class="compact-label">' +
          esc(columns[3]) +
          " </span>" +
          local +
          "</td></tr>"
        );
      })
      .join("") +
    "</tbody></table>"
  );
}
function paintInbox() {
  const el = document.getElementById("inbox-list");
  if (!el || state.page !== "inbox") return;
  const active = el.contains(document.activeElement)
    ? document.activeElement
    : null;
  el.innerHTML = inboxContents();
  const visible = visibleInboxRows();
  for (const all of el.querySelectorAll("[data-inbox-all]")) {
    all.checked =
      visible.length > 0 && visible.every((r) => inboxState.selected.has(r.id));
    all.indeterminate =
      !all.checked && visible.some((r) => inboxState.selected.has(r.id));
  }
  if (active) {
    const selector = active.id
      ? "#" + CSS.escape(active.id)
      : active.dataset.selectIssue
        ? '[data-select-issue="' + CSS.escape(active.dataset.selectIssue) + '"]'
        : active.dataset.id
          ? '[data-id="' + CSS.escape(active.dataset.id) + '"]'
          : null;
    if (selector) el.querySelector(selector)?.focus({ preventScroll: true });
  }
  if (inboxState.restore && inboxState.rows) {
    inboxState.restore = false;
    requestAnimationFrame(() => {
      if (state.page !== "inbox") return;
      el.querySelector(
        '[data-act="choose-issue"][data-id="' +
          CSS.escape(inboxState.focus) +
          '"]',
      )?.focus({ preventScroll: true });
      window.scrollTo(0, inboxState.scroll);
    });
  }
}
async function loadLinearInbox() {
  if (inboxState.busy || !state.global.linear) return;
  inboxState.busy = true;
  inboxState.error = "";
  paintInbox();
  try {
    inboxState.rows = await api(
      "linear/inbox?scope=all",
      undefined,
      false,
      AbortSignal.timeout(45000),
    );
    inboxState.updated = Date.now();
    const ids = new Set(inboxState.rows.map((r) => r.id));
    for (const id of inboxState.selected)
      if (!ids.has(id)) inboxState.selected.delete(id);
  } catch (error) {
    inboxState.error = error.message;
  } finally {
    inboxState.busy = false;
    paintInbox();
  }
}
function enterInbox() {
  if (!state.global.linear) {
    inboxState.rows = null;
    inboxState.updated = 0;
    return;
  }
  if (!inboxState.rows || Date.now() - inboxState.updated > 60000)
    void loadLinearInbox();
  else paintInbox();
}
async function authorizeLinear(resume = "") {
  const title = L("Linear 授权");
  drawer(
    title,
    '<div id="linear-progress" role="status">' +
      bi("Contacting Linear…", "正在连接 Linear…") +
      "</div>",
  );
  const target = $("#linear-progress");
  const current = () => dlg.open && target.isConnected;
  const done = async () => {
    dlg.close();
    await loadPage();
    toast(L("Linear 已连接"));
    if (resume === "inbox") {
      state.global.linear = true;
      if (state.page === "inbox") await loadLinearInbox(); else location.hash = "#inbox";
    }
    else if (resume === "writeback" && state.f) await previewLinearWriteback();
  };
  const failure = (msg) => {
    if (current())
      drawer(
        title,
        '<p role="alert">' + esc(msg) + "</p>" + linearConnectButton(resume),
      );
  };
  try {
    const x = await api("linear/auth", {}, false, AbortSignal.timeout(35000));
    if (!current()) return;
    if (x.connected) {
      await done();
      return;
    }
    target.innerHTML =
      "<p>" +
      bi(
        "Approve access in Chrome. This window will update automatically.",
        "请在 Chrome 确认授权，此窗口会自动显示结果。",
      ) +
      "</p>" +
      ext(x.url, bi("Open Linear authorization", "打开 Linear 授权页"));
    const native = window.webkit?.messageHandlers?.linearBrowser;
    if (native)
      try {
        await native.postMessage(x.url);
      } catch {
        target.querySelector("p").textContent = bi(
          "Use the link below to open Linear.",
          "请点击下方链接打开 Linear。",
        );
      }
    let timer,
      busy = false;
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener("focus", check);
      dlg.removeEventListener("close", cleanup);
    };
    async function check() {
      if (!current()) {
        cleanup();
        return;
      }
      if (busy) return;
      busy = true;
      clearTimeout(timer);
      try {
        const result = await api(
          "linear/status",
          undefined,
          false,
          AbortSignal.timeout(8000),
        );
        if (!current()) {
          cleanup();
          return;
        }
        if (result.status === "connected") {
          cleanup();
          await done();
          return;
        }
        if (["denied", "expired", "failed", "idle"].includes(result.status)) {
          cleanup();
          failure(
            result.status === "denied"
              ? bi("Authorization was cancelled.", "已取消授权。")
              : bi(
                  "Authorization did not complete. Connect again to retry.",
                  "授权未完成，可以重新连接。",
                ),
          );
          return;
        }
      } catch (err) {
        cleanup();
        failure(err.message);
        return;
      } finally {
        busy = false;
      }
      timer = setTimeout(check, 1500);
    }
    dlg.addEventListener("close", cleanup);
    window.addEventListener("focus", check);
    await check();
  } catch (err) {
    failure(err.message);
  }
}
function connectionButtons() {
  return (
    '<div class="provider-toolbar">' +
    btn("machine", bi("Local configuration", "本机配置"), "SlidersHorizontal") +
    btn("providers", bi("Sign-in status", "登录状态"), "ShieldCheck") +
    btn("github-auth", bi("Connect GitHub", "连接 GitHub"), "Link") +
    btn("argo-auth", bi("Connect Argo CD", "连接 Argo CD"), "Link") +
    "</div>"
  );
}
function importIssueForm() {
  form(
    bi("Import a Linear issue", "导入 Linear 工单"),
    field(
      bi(
        "Issue JSON from your connected Linear client",
        "已授权 Linear 客户端导出的工单 JSON",
      ),
      area("snapshot", ""),
    ) +
      field(L("流程类型"), sel("type", types, "bug")) +
      field(L("项目工作目录"), inp("workspace", state.global.project)),
    async (d) => {
      const snapshot = JSON.parse(d.get("snapshot"));
      const flow = await api("flows", {
        snapshot,
        type: d.get("type"),
        workspace: d.get("workspace"),
      });
      location.hash = flowLink(flow);
    },
    bi("Import issue", "导入工单"),
  );
}
function chooseInboxIssue(id) {
  const issue = inboxState.rows?.find((i) => i.id === id);
  if (!issue) return;
  inboxState.focus = id;
  inboxState.scroll = window.scrollY;
  inboxState.restore = true;
  const existing = state.global.flows.find((f) => f.issue === id);
  if (existing) {
    location.hash = flowLink(existing);
    return;
  }
  const suggested = suggestedFlowType(issue);
  form(
    issue.id + " · " + issue.title,
    field(L("流程类型"), sel("type", types, suggested)) +
      field(L("项目工作目录"), inp("workspace", state.global.project)),
    async (d) => {
      const f = await api("flows", {
        linear: issue.id,
        ...Object.fromEntries(d),
      });
      location.hash = flowLink(f);
    },
    L("创建流程"),
  );
}
async function authDialog(kind, host) {
  let info = await api("connections/login", { kind, host });
  const title =
    kind === "github" ? "GitHub" : kind === "argo" ? "Argo CD" : kind;
  const draw = () =>
    drawer(
      title,
      '<div class="stack">' +
        tag(info.state) +
        (info.code ? '<p class="mono">' + esc(info.code) + "</p>" : "") +
        (info.url
          ? ext(
              info.url,
              bi("Continue authorization in Chrome", "在 Chrome 中继续授权"),
            )
          : "") +
        "</div>",
    );
  draw();
  while (
    dlg.open &&
    $("#dt").textContent === title &&
    info.state === "waiting"
  ) {
    await new Promise((r) => setTimeout(r, 1400));
    if (!dlg.open || $("#dt").textContent !== title) return;
    info = await api("connections/login?kind=" + kind);
    draw();
  }
}
document.addEventListener("click", async (e) => {
  const hit = e.target.closest("[data-act]");
  if (!hit) {
    if (e.target.closest("input,select,label,.select-issue")) return;
    const row = e.target.closest("tr[data-inbox-id]");
    if (row && !window.getSelection()?.toString()) chooseInboxIssue(row.dataset.inboxId);
    return;
  }
  try {
    switch (hit.dataset.act) {
      case "actions":
        form(
          bi("Read build artifacts", "读取构建产物"),
          field("GitHub Actions URL", inp("source")),
          async (d) =>
            api(endpoint("release"), {
              kind: "actions",
              source: d.get("source"),
            }),
          L("读取并保存"),
        );
        break;
      case "apple":
        form(
          bi("Check App Store", "核验 App Store"),
          field("Bundle ID", inp("bundle")) +
            field(bi("Storefront country", "商店地区"), inp("country", "us")) +
            field(
              L("客户端"),
              sel("platform", { iOS: "iOS", Mac: "Mac" }, "iOS"),
            ),
          async (d) =>
            api(endpoint("release"), {
              kind: "apple",
              ...Object.fromEntries(d),
            }),
          L("读取并保存"),
        );
        break;
      case "recover":
        form(
          bi("Reconnect original session", "重新关联原会话"),
          field("Codex session ID", inp("session")),
          async (d) =>
            api(endpoint("recover"), {
              run: hit.dataset.id,
              session: d.get("session"),
            }),
        );
        break;
      case "bug-fix": {
        const ranked = await api(endpoint("routing"));
        form(
          bi("Run bug fix and independent QA", "启动修复与独立验证"),
          "<p>" +
            bi(
              "Claude implements the pinned issue. Codex tests it in a separate session. The dispatcher rechecks both quota windows before sending.",
              "Claude 按冻结工单写代码，Codex 在独立会话中测试。派发前会重新核验五小时和周额度。",
            ) +
            "</p>" +
            (ranked.length
              ? small(
                  bi("Current first choice · ", "当前优先账号 · ") +
                    "Claude " +
                    ranked[0].account,
                )
              : ""),
          async () => {
            await api(endpoint("bug-fix"), { language: lang });
            location.hash = flowLink(state.f, "handoff");
          },
          bi("Start workflow", "启动流程"),
        );
        break;
      }
      case "machine": {
        const cfg = await api("machine");
        const browse = window.webkit?.messageHandlers?.directory
          ? btn(
              "directory",
              bi("Choose folder", "选择目录"),
              "FolderKanban",
              "small",
            )
          : "";
        form(
          bi("Local configuration", "本机配置"),
          field(bi("Workspace root", "工作空间根目录"), inp("root", cfg.root)) +
            browse +
            field(
              bi("Default project", "默认项目"),
              inp("project", cfg.project),
            ) +
            Object.entries(cfg.profiles)
              .map(([a, p]) => field("Claude " + a, inp("profile" + a, p)))
              .join(""),
          async (d) =>
            api("machine", {
              root: d.get("root"),
              project: d.get("project"),
              profiles: Object.fromEntries(
                ["A", "B", "C"].map((a) => [a, d.get("profile" + a)]),
              ),
            }),
        );
        break;
      }
      case "directory": {
        const path =
          await window.webkit.messageHandlers.directory.postMessage("select");
        if (path) {
          $("#dc input[name=root]").value = path;
          $("#dc input[name=project]").value = path;
        }
        break;
      }
      case "account-auth":
        await authDialog(hit.dataset.provider);
        break;
      case "import-issue":
        importIssueForm();
        break;
      case "inbox":
        location.hash="#inbox";
        break;
      case "refresh-inbox":
        await loadLinearInbox();
        break;
      case "new-linear-issue":
      case "batch-linear-issues":
        await openIssueComposer(hit.dataset.act === "batch-linear-issues");
        break;
      case "bulk-flows":
        bulkInboxFlows();
        break;
      case "linear-last-result":
        drawer(bi("Last creation results", "上次创建结果"), linearCreationReport(JSON.parse(sessionStorage.getItem("relaywright.linear.last-result") || "[]")));
        break;
      case "clear-inbox-selection":
        inboxState.selected.clear();
        paintInbox();
        break;
      case "choose-issue":
        chooseInboxIssue(hit.dataset.id);
        break;
      case "providers": {
        const s = await api("connections/status");
        const status = {
          available: bi("Connected", "已连接"),
          needs_login: bi("Needs sign-in or network", "请检查登录或网络"),
          not_installed: bi("CLI not installed", "未安装命令行工具"),
        };
        drawer(
          bi("Sign-in status", "登录状态"),
          '<div class="stack"><b>GitHub</b>' +
            tag(status[s.github]) +
            "<b>Argo CD</b>" +
            tag(status[s.argo]) +
            "</div>",
        );
        break;
      }
      case "github-auth":
        await authDialog("github");
        break;
      case "argo-auth":
        drawer(
          "Argo CD SSO",
          "<form>" +
            field(
              bi("Argo CD hostname", "Argo CD 主机名"),
              inp("host", "", "true", "cd.example.com"),
            ) +
            '<button class="btn primary">SSO →</button></form>',
        );
        $("#dc form").onsubmit = async (ev) => {
          ev.preventDefault();
          try {
            await authDialog("argo", new FormData(ev.target).get("host"));
          } catch (err) {
            toast(err.message);
          }
        };
        break;
      case "capture":
        form(
          bi("Capture local page", "截取本地网页"),
          field("URL", inp("url", state.f.previewURL || "")) +
            field(L("构建或提交"), inp("build")) +
            field(L("截图说明"), inp("name")) +
            field(L("环境"), inp("environment", L("本机验证"))),
          async (d) => api(endpoint("capture"), Object.fromEntries(d)),
          bi("Capture in Chrome", "使用 Chrome 截图"),
        );
        break;
    }
  } catch (err) {
    toast(err.message);
  }
});

function accountButtons() {
  return (
    '<div class="tools">' +
    ["claude-A", "claude-B", "claude-C", "codex"]
      .map((name) =>
        btn(
          "account-auth",
          bi("Sign in · ", "登录 · ") + name,
          "Link",
          "small",
          'data-provider="' + name + '"',
        ),
      )
      .join("") +
    "</div>"
  );
}

document.addEventListener("change", (e) => {
  const control = e.target;
  if (control.id === "inbox-status") {
    inboxState.filter = control.value;
    sessionStorage.setItem("relaywright.inbox.status", control.value);
    inboxState.restore = false;
  } else if (
    control.hasAttribute("data-inbox-all") ||
    control.dataset.selectIssue
  ) {
    const ids = control.hasAttribute("data-inbox-all")
      ? visibleInboxRows().map((r) => r.id)
      : [control.dataset.selectIssue];
    for (const id of ids) {
      if (control.checked) inboxState.selected.add(id);
      else inboxState.selected.delete(id);
    }
  } else return;
  paintInbox();
});

function suggestedFlowType(issue) {
  const names = (issue.labels || []).join(" ");
  if (/bug|缺陷|修复/i.test(names)) return "bug";
  return /refactor|重构/i.test(names) ? "refactor" : "feature";
}

function bulkInboxFlows() {
  const chosen = inboxState.rows.filter((r) => inboxState.selected.has(r.id));
  if (!chosen.length) return;
  const existing = new Set(state.global.flows.map((f) => f.issue));
  const fields = chosen
    .map(
      (r) =>
        '<div class="batch-flow-row"><span><b>' +
        esc(r.id) +
        "</b> " +
        esc(r.title) +
        "</span>" +
        (existing.has(r.id)
          ? small(bi("Already linked", "已有流程"))
          : sel("type-" + r.id, types, suggestedFlowType(r))) +
        "</div>",
    )
    .join("");
  const title = bi("Start workflows", "批量接入流程");
  form(
    title,
    field(L("项目工作目录"), inp("workspace", state.global.project)) + fields,
    async (d) => {
      const failed = [];
      for (const r of chosen) {
        if (!inboxState.selected.has(r.id)) continue;
        try {
          if (!existing.has(r.id))
            await api("flows", {
              linear: r.id,
              type: d.get("type-" + r.id),
              workspace: d.get("workspace"),
            });
          inboxState.selected.delete(r.id);
        } catch (e) {
          failed.push(r.id + " · " + e.message);
        }
      }
      paintInbox();
      if (failed.length) throw Error(failed.join("\n"));
      toast(
        bi(
          "Selected issues are linked to workflows.",
          "已将所选工单接入流程。",
        ),
      );
    },
    title,
  );
}

function linearCreationReport(results) {
  const done = results.filter((r) => r.state === "created").length;
  return (
    '<div class="creation-report"><p role="status">' +
    esc(
      bi(
        done + " of " + results.length + " created in Linear",
        "已在 Linear 创建 " + done + " / " + results.length + " 张",
      ),
    ) +
    "</p><ul>" +
    results
      .map(
        (r) =>
          "<li>" +
          (r.id
            ? ext(r.url, r.id) || esc(r.id)
            : "<strong>" +
              (r.state === "rejected"
                ? bi("Rejected by Linear", "Linear 已拒绝")
                : bi("Unconfirmed", "结果待核对")) +
              "</strong>") +
          " <span>" +
          esc(r.title) +
          "</span></li>",
      )
      .join("") +
    "</ul>" +
    (done < results.length
      ? "<p>" +
        bi(
          "Check Linear before resubmitting unconfirmed items.",
          "请先在 Linear 核对结果待确认的工单，避免重复创建。",
        ) +
        "</p>"
      : "") +
    "</div>"
  );
}

async function openIssueComposer(bulk) {
  const title = bulk
    ? bi("Create issues in bulk", "批量新建工单")
    : bi("New Linear issue", "新建 Linear 工单");
  const savedKey = "relaywright.linear." + (bulk ? "batch" : "single");
  drawer(
    title,
    '<p role="status">' + bi("Loading teams…", "正在读取团队…") + "</p>",
  );
  const loading = $("#dc").firstElementChild;
  let teams;
  try {
    teams = await api("linear/teams");
  } catch (error) {
    if (dlg.open && loading.isConnected)
      drawer(
        title,
        '<p role="alert">' +
          esc(error.message) +
          "</p>" +
          btn(
            bulk ? "batch-linear-issues" : "new-linear-issue",
            bi("Retry", "重试"),
          ),
      );
    return;
  }
  if (!dlg.open || !loading.isConnected) return;
  if (!teams.length) {
    drawer(
      title,
      empty(
        bi(
          "No writable Linear team is available.",
          "当前没有可用的 Linear 团队。",
        ),
      ),
    );
    return;
  }
  const teamList = Object.fromEntries(teams.map((t) => [t.id, t.name]));
  const lastTeam = sessionStorage.getItem("relaywright.linear.team");
  const priorityList = Object.fromEntries(
    priorityLabels.map((pair, i) => [i, bi(...pair)]),
  );
  const draft = JSON.parse(sessionStorage.getItem(savedKey) || "null");
  const contents = [
    field(
      bi("Team", "团队"),
      sel("team", teamList, draft?.team || lastTeam || teams[0].id),
    ),
    field(bi("Status", "状态"), '<select name="state"></select>'),
    field(
      bi("Priority", "优先级"),
      sel("priority", priorityList, draft?.priority ?? 0),
    ),
    field(
      bulk
        ? bi("Titles · one per line", "工单标题（每行一张）")
        : bi("Title", "标题"),
      bulk
        ? area("titles", draft?.text || "")
        : inp("titles", draft?.text || ""),
    ),
    bulk
      ? ""
      : field(
          bi("Description", "描述"),
          area("description", draft?.description || "", false),
        ),
    '<p class="dim">' +
      (bulk ? '<span id="create-count"></span> · ' : "") +
      bi("Assigned to you in Linear.", "创建后在 Linear 中指派给你。") +
      "</p>",
  ].join("");
  drawer(
    title,
    "<form>" +
      contents +
      '<p class="error" role="alert" id="create-error"></p><div class="tools"><button type="submit" class="btn primary">' +
      bi("Create in Linear", "在 Linear 创建") +
      "</button>" +
      btn("close", L("取消"), "", "quiet") +
      "</div></form>",
  );
  const el = $("#dc form"),
    fields = el.elements,
    submit = el.querySelector("[type=submit]"),
    error = el.querySelector("#create-error");
  if (bulk) {
    const count = el.querySelector("#create-count");
    const update = () => {
      const n = fields.titles.value
        .split(/\r?\n/)
        .filter((line) => line.trim()).length;
      count.textContent = bi(
        n + (n === 1 ? " issue" : " issues"),
        n + " 张工单",
      );
    };
    fields.titles.addEventListener("input", update);
    update();
  }
  el.onsubmit = (e) => e.preventDefault();
  const defaultState = () =>
    '<option value="">' + bi("Team default", "团队默认状态") + "</option>";
  let sequence = 0,
    sending = false,
    itemKeys = draft?.itemKeys || {},
    previousScope = draft?.scope || "";
  const persist = () =>
    sessionStorage.setItem(
      savedKey,
      JSON.stringify({
        team: fields.team.value,
        state: fields.state.value,
        priority: fields.priority.value,
        text: fields.titles.value,
        description: fields.description?.value || "",
        itemKeys,
        scope: previousScope,
      }),
    );
  async function loadStates(pick = "") {
    const ticket = ++sequence;
    fields.state.innerHTML = defaultState();
    fields.state.disabled = true;
    submit.disabled = true;
    error.textContent = "";
    try {
      const states = await api(
        "linear/statuses?team=" + encodeURIComponent(fields.team.value),
      );
      if (!el.isConnected || ticket !== sequence) return;
      fields.state.innerHTML =
        defaultState() +
        states
          .map(
            (s) =>
              '<option value="' + esc(s.id) + '">' + esc(s.name) + "</option>",
          )
          .join("");
      if (states.some((s) => s.id === pick)) fields.state.value = pick;
    } catch (e) {
      if (el.isConnected && ticket === sequence) error.textContent = e.message;
    } finally {
      if (el.isConnected && ticket === sequence) {
        fields.state.disabled = false;
        submit.disabled = sending;
      }
    }
  }
  el.addEventListener("input", persist);
  fields.team.onchange = () => {
    sessionStorage.setItem("relaywright.linear.team", fields.team.value);
    void loadStates();
  };
  fields.state.onchange = persist;
  await loadStates(draft?.state);
  if (!el.isConnected) return;
  el.onsubmit = async (e) => {
    e.preventDefault();
    if (sending || fields.state.disabled) return;
    const text = fields.titles.value;
    const titles = (bulk ? text.split(/\r?\n/) : [text])
      .map((t) => t.trim())
      .filter(Boolean);
    if (
      !titles.length ||
      titles.length > 100 ||
      titles.some((t) => t.length > 255)
    ) {
      error.textContent = bi(
        "Enter 1–100 titles, up to 255 characters each.",
        "请填写 1 至 100 个标题，每个标题最多 255 个字符。",
      );
      return;
    }
    const team = fields.team.value,
      state = fields.state.value,
      priority = Number(fields.priority.value);
    const description = fields.description?.value.trim() || "";
    const scope = JSON.stringify([team, state, priority, description]);
    if (scope !== previousScope) itemKeys = {};
    previousScope = scope;
    const seen = new Map();
    const slot = (title) => {
      const index = seen.get(title) || 0;
      seen.set(title, index + 1);
      return JSON.stringify([title, index]);
    };
    const items = titles.map((title) => {
      const prop = slot(title);
      const key = itemKeys[prop] || crypto.randomUUID();
      itemKeys[prop] = key;
      return { key, title, description };
    });
    persist();
    sending = true;
    submit.disabled = true;
    const original = submit.textContent;
    submit.textContent = bi("Creating…", "正在创建…");
    try {
      const { results } = await api("linear/issues", {
        team,
        state,
        priority,
        items,
      });
      const remaining = results.filter((r) => r.state !== "created");
      if (!remaining.length) sessionStorage.removeItem(savedKey);
      else {
        seen.clear();
        itemKeys = Object.fromEntries(
          remaining.map((r) => [slot(r.title), r.key]),
        );
        fields.titles.value = remaining.map((r) => r.title).join("\n");
        persist();
      }
      sessionStorage.setItem(
        "relaywright.linear.last-result",
        JSON.stringify(results),
      );
      if (el.isConnected && dlg.open)
        drawer(
          title,
          linearCreationReport(results) +
            btn("close", bi("Done", "完成"), "", "primary"),
        );
      inboxState.updated = 0;
      await loadLinearInbox();
    } catch (e) {
      if (el.isConnected) error.textContent = e.message;
    } finally {
      sending = false;
      submit.disabled = false;
      submit.textContent = original;
    }
  };
}
