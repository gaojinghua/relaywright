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
async function loadLinearInbox() {
  const title = bi("My Linear inbox", "我的 Linear 收件箱");
  drawer(
    title,
    '<p id="loading-inbox" role="status">' +
      bi("Loading issues…", "正在读取工单…") +
      "</p>",
  );
  try {
    const rows = await api(
      "linear/inbox",
      undefined,
      false,
      AbortSignal.timeout(35000),
    );
    if (dlg.open && $("#loading-inbox")) openInbox(rows);
  } catch (err) {
    if (dlg.open && $("#loading-inbox"))
      drawer(
        title,
        '<p role="alert">' +
          esc(err.message) +
          "</p>" +
          btn("inbox", bi("Retry", "重试"), "Inbox"),
      );
  }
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
    if (resume === "inbox") await loadLinearInbox();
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
function openInbox(rows) {
  drawer(
    bi("My Linear inbox", "我的 Linear 收件箱"),
    '<div class="stack">' +
      (rows.length
        ? rows
            .map(
              (i, k) =>
                '<button class="inbox-entry" type="button" data-issue="' +
                k +
                '"><b>' +
                esc(i.id) +
                "</b> " +
                esc(i.title) +
                "<br>" +
                small(i.status) +
                "</button>",
            )
            .join("")
        : empty(bi("No assigned open issues.", "没有分配给我的待办工单。"))) +
      "</div>" +
      btn("import-issue", bi("Import issue JSON", "导入工单 JSON"), "Inbox"),
  );
  $("#dc").onclick = (e) => {
    const hit = e.target.closest("[data-issue]");
    if (!hit) return;
    $("#dc").onclick = null;
    const issue = rows[+hit.dataset.issue];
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
  };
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
  if (!hit) return;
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
        if (state.global.linear) await loadLinearInbox();
        else
          drawer(
            bi("My Linear inbox", "我的 Linear 收件箱"),
            '<div class="stack">' +
              linearConnectButton("inbox") +
              btn(
                "import-issue",
                bi("Import issue JSON", "导入工单 JSON"),
                "Inbox",
              ) +
              "</div>",
          );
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
