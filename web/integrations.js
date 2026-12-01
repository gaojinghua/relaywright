const bi = (en, zh) => (lang === "en" ? en : zh);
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
        if (state.global.linear) openInbox(await api("linear/inbox"));
        else
          drawer(
            bi("My Linear inbox", "我的 Linear 收件箱"),
            '<div class="stack">' +
              btn("authorize", bi("Connect Linear", "连接 Linear"), "Link") +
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
