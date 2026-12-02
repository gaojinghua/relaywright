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
      ? btn("refresh-inbox", bi("Refresh", "刷新"), "History")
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
  const summary =
    '<div class="inbox-summary"><strong>' +
    esc(bi(rows.length + " open issues", rows.length + " 张待办工单")) +
    '</strong><span role="status">' +
    esc(updated) +
    "</span></div>";
  if (!rows.length)
    return (
      alert +
      summary +
      empty(bi("No assigned open issues.", "没有分配给我的待办工单。"))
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
    '<table class="inbox-table"><thead><tr>' +
    columns.map((v) => '<th scope="col">' + esc(v) + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows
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
          '"><td class="inbox-priority"><span class="priority-chip"><i></i>' +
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
  const focused = el.contains(document.activeElement)
    ? document.activeElement.dataset.id
    : null;
  el.innerHTML = inboxContents();
  if (focused)
    el.querySelector(
      '[data-act="choose-issue"][data-id="' + CSS.escape(focused) + '"]',
    )?.focus({ preventScroll: true });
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
      "linear/inbox",
      undefined,
      false,
      AbortSignal.timeout(45000),
    );
    inboxState.updated = Date.now();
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
  const names = (issue.labels || []).join(" ");
  const suggested = /bug|缺陷|修复/i.test(names)
    ? "bug"
    : /refactor|重构/i.test(names)
      ? "refactor"
      : "feature";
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
