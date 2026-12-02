const targets = { A: "Claude A", B: "Claude B", C: "Claude C", Codex: "Codex" };
async function changed(op, b, msg) {
  await api(endpoint(op), b);
  await loadPage();
  if (msg) toast(msg);
}
function versionForm() {
  const f = state.f,
    v = activeV(),
    base = f.versions.at(-1)?.n || 0;
  form(
    L("保存 Artifact 新版本"),
    field(L("版本标题"), inp("title", v?.title || f.title)) +
      field(
        L("格式"),
        sel(
          "format",
          { markdown: "Markdown", html: L("交互 HTML"), text: L("纯文本") },
          v?.format || "markdown",
        ),
      ) +
      field(L("正文"), area("body", v?.body || "")) +
      field(
        L("Claude 原生 Artifact 链接（可选）"),
        inp("source", v?.source || "", false),
      ),
    async (d) => {
      const updated = await api(endpoint("version"), {
        ...Object.fromEntries(d),
        base,
      });
      state.n = updated.versions.at(-1).n;
    },
  );
}
function freezeForm(target, kind, parent) {
  const f = state.f,
    v = activeV();
  if (!v) {
    versionForm();
    toast(L("先保存本次任务的验收标准或方案。"));
    return;
  }
  const selected = target || f.owner || "C";
  form(
    kind === "verify"
      ? L("派给 Codex 独立验证")
      : kind === "comment"
        ? L("提交 Claude 段落讨论")
        : L("冻结 Artifact 交接包"),
    field(
      L("交接版本"),
      sel(
        "n",
        Object.fromEntries(
          f.versions.map((x) => [x.n, "v" + x.n + " · " + x.title]),
        ),
        v.n,
      ),
    ) +
      field(
        L("接收方"),
        sel(
          "target",
          kind === "verify"
            ? { Codex: "Codex" }
            : kind === "comment"
              ? { A: "Claude A", B: "Claude B", C: "Claude C" }
              : targets,
          selected,
        ),
      ) +
      field(
        L("下一步与验收条件"),
        area(
          "next",
          kind === "comment"
            ? parent
              ? L("回复指定讨论 ") + parent + "。"
              : L("回复此版本的未决评论。")
            : kind === "verify"
              ? L("验证本次改动，列出检查结果、环境、截图与未验证项。")
              : "",
        ),
      ) +
      (kind === "comment"
        ? field(
            L("使用模型"),
            sel("model", allowedModels(), state.global.policy.artifact),
          )
        : "") +
      L(
        '<div class="caption">包含所选版本全文、未解决的评论、目标与工作目录。</div>',
      ),
    async (d) => {
      const b = Object.fromEntries(d);
      const updated = await api(endpoint("handoff"), {
        n: +b.n,
        target: b.target,
        next: b.next,
      });
      const id = updated.handoffs.at(-1).id;
      if (kind) {
        await api(endpoint("run"), {
          kind,
          handoff: id,
          model: b.model,
          parent: parent || null,
        });
        location.hash = flowLink(f, "trace");
      } else location.hash = flowLink(f, "handoff");
    },
    kind ? L("冻结并派单") : L("冻结后查看"),
  );
}
const allowedModels = () =>
  Object.fromEntries(
    Object.entries(models).filter(([k]) =>
      state.global.policy.allowed.includes(k),
    ),
  );
function commentForm(parent = null, anch = null) {
  const v = activeV();
  form(
    parent ? L("回复讨论") : L("添加版本评论"),
    (anch
      ? '<blockquote class="quote">' + esc(anch.quote) + "</blockquote>"
      : "") + field(L("评论"), area("text")),
    async (d) => {
      await api(endpoint("comment"), {
        n: v.n,
        text: d.get("text"),
        parent,
        ...anch,
      });
    },
  );
}
function selection() {
  const el = $("#source");
  if (el) {
    if (el.selectionEnd > el.selectionStart)
      return {
        start: el.selectionStart,
        end: el.selectionEnd,
        quote: el.value.slice(el.selectionStart, el.selectionEnd),
      };
    return;
  }
  const range = getSelection();
  if (!range?.rangeCount || range.isCollapsed) return;
  const r = range.getRangeAt(0),
    p = $("#prose");
  if (!p || !p.contains(r.commonAncestorContainer)) return;
  return selectedOffsets(p, r);
}
document.addEventListener("pointerdown", (e) => {
  if (e.target.closest('[data-act="anchor"]')) {
    const anchor = selection();
    if (anchor || !document.querySelector("iframe.doc-preview"))
      state.anchor = anchor;
  }
});
document.addEventListener("click", async (ev) => {
  const el = ev.target.closest("[data-act]");
  if (!el) return;
  const action = el.dataset.act,
    id = el.dataset.id,
    f = state.f,
    v = f ? activeV() : null;
  try {
    switch (action) {
      case "menu":
        document.body.classList.toggle("nav-open");
        break;
      case "close":
        dlg.close();
        break;
      case "quota":
        el.disabled = true;
        el.textContent = L("核验中…");
        try {
          await api("quotas", {});
          await loadPage();
          toast(L("已完成用量查询"));
        } finally {
          el.disabled = false;
        }
        break;
      case "new":
        form(
          L("接入研发任务"),
          field(L("流程类型"), sel("type", types, "feature")) +
            field(
              L("Linear 工单号"),
              inp("linear", "", false, L("例如 ENG-123")),
            ) +
            field(L("本地任务标题（无工单时填写）"), inp("title", "", false)) +
            field(
              bi("Defect scope (bug fixes)", "缺陷范围（Bug 修复）"),
              sel("surface", {
                "": bi("Not classified", "未设置"),
                backend: bi("Backend only", "仅后端"),
                web: bi("Web display", "网页显示"),
                "mobile-rendering": bi(
                  "Mobile Thread/display rendering",
                  "移动端会话/显示渲染",
                ),
              }),
            ) +
            field(L("项目工作目录"), inp("workspace", state.global.project)),
          async (d) => {
            const b = Object.fromEntries(d);
            if (b.type !== "bug") delete b.surface;
            const r = await api("flows", b);
            location.hash = flowLink(r);
          },
          L("创建流程"),
        );
        break;
      case "filter":
        state.filter = el.dataset.key;
        render();
        break;
      case "mode":
        state.mode = el.dataset.key;
        state.anchor = null;
        render();
        break;
      case "edit":
        versionForm();
        break;
      case "approve":
        await changed("approve", { n: v.n }, L("已批准 v") + v.n);
        break;
      case "restore": {
        const res = await api(endpoint("version"), {
          ...v,
          base: f.versions.at(-1).n,
        });
        state.n = res.versions.at(-1).n;
        await loadPage();
        break;
      }
      case "comment":
        commentForm();
        break;
      case "anchor": {
        const a = state.anchor || selection();
        if (!a) {
          toast(L("请先选择正文中的一段文字。"));
          break;
        }
        commentForm(null, a);
        break;
      }
      case "reply":
        commentForm(id);
        break;
      case "resolve":
        await changed("resolve", { id });
        break;
      case "ask":
        freezeForm("C", "comment", id);
        break;
      case "freeze":
        freezeForm();
        break;
      case "qa":
        freezeForm("Codex", "verify");
        break;
      case "dispatch": {
        const h = f.handoffs.find((x) => x.id === id),
          isCodex = h.packet.target === "Codex",
          available = isCodex
            ? { verify: L("独立验证") }
            : {
                comment: L("讨论回复"),
                revision: L("生成新版 Artifact"),
                code: L("编写代码"),
              };
        const current = state.global.policy;
        form(
          L("派给 ") + targets[h.packet.target],
          '<div class="caption">v' +
            h.packet.artifact.version +
            " · " +
            esc(h.hash.slice(0, 16)) +
            "</div>" +
            field(
              L("执行内容"),
              sel("kind", available, isCodex ? "verify" : "comment"),
            ) +
            (isCodex
              ? ""
              : field(
                  L("模型 · 标准速度"),
                  sel("model", allowedModels(), current.artifact),
                )) +
            cbox(
              "fullContext",
              "yes",
              bi(
                "Resend the full version in an existing session",
                "已有会话也重发完整版本",
              ),
              false,
            ) +
            (!isCodex
              ? cbox(
                  "allowTransfer",
                  "yes",
                  bi(
                    "Allow another profile to continue if quota expires",
                    "额度耗尽时允许其他账号接续",
                  ),
                  false,
                )
              : "") +
            (!isCodex && current.remind
              ? L('<p class="caption">复杂重构或上一版需返工时，可选 ') +
                esc(models[current.alternate]) +
                "。</p>"
              : "") +
            (isCodex
              ? ""
              : cbox("queue", "yes", L("额度恢复后自动派单"), false)),
          async (d) => {
            const queued = d.has("queue");
            await api(endpoint(queued ? "queue" : "run"), {
              handoff: id,
              kind: d.get("kind"),
              model: d.get("model"),
              fullContext: d.has("fullContext"),
              allowTransfer: d.has("allowTransfer"),
            });
            location.hash = flowLink(f, queued ? "handoff" : "trace");
            toast(queued ? L("已加入额度队列") : L("已派单"));
          },
          L("确认派单"),
        );
        if (!isCodex)
          $("#dc select[name=kind]").onchange = (e) => {
            $("#dc select[name=model]").value =
              e.target.value === "code"
                ? current.code || current.artifact
                : current.artifact;
          };
        break;
      }
      case "source":
      case "open":
        el.disabled = true;
        try {
          await api(endpoint(action), { run: id });
          toast(L("已请求打开原始会话"));
        } finally {
          el.disabled = false;
        }
        break;
      case "audit":
        form(L("核对原始会话"), field(L("核对结论"), area("note")), async (d) =>
          api(endpoint("audit"), { run: id, note: d.get("note") }),
        );
        break;
      case "stage":
        form(
          L("更新流程阶段"),
          field(
            L("阶段"),
            sel(
              "n",
              Object.fromEntries(
                state.global.stages[f.type].map((x, i) => [i, x]),
              ),
              f.stage,
            ),
          ) + field(L("依据"), inp("note", "", false)),
          async (d) =>
            api(endpoint("stage"), { n: +d.get("n"), note: d.get("note") }),
        );
        break;
      case "authorize": {
        await authorizeLinear(el.dataset.resume);
        break;
      }
      case "upload":
        form(
          L("归档验证截图"),
          field(
            L("客户端"),
            sel(
              "platform",
              { Web: "Web", iOS: "iOS", Android: "Android", Mac: "Mac" },
              "Web",
            ),
          ) +
            field(L("构建或提交"), inp("build")) +
            field(L("环境"), inp("environment", L("本机验证"))) +
            field(L("截图说明"), inp("name")) +
            field(
              L("截图文件"),
              '<input type="file" name="file" accept="image/png,image/jpeg,image/webp" required>',
            ),
          async (d) => {
            const qp = new URLSearchParams();
            for (const k of ["platform", "build", "environment", "name"])
              qp.set(k, d.get(k));
            await api(endpoint("evidence") + "?" + qp, d.get("file"), true);
          },
          L("归档截图"),
        );
        break;
      case "image": {
        const s = f.evidence.find((x) => x.id === id);
        drawer(
          s.name,
          '<div class="stack"><div class="image-scroll"><img class="lightbox" src="' +
            esc(s.url) +
            '" alt="' +
            esc(s.name) +
            '"></div>' +
            small(s.platform + " · " + s.build + " · " + s.environment) +
            (s.review
              ? "<p>" + esc(s.review.verdict + " · " + s.review.note) + "</p>"
              : "") +
            btn(
              "image-zoom",
              bi("Fit / actual size", "适应 / 原始尺寸"),
              "Search",
              "small",
            ) +
            btn(
              "evidence-note",
              bi("Review screenshot", "核对截图"),
              "Check",
              "",
              'data-id="' + s.id + '"',
            ) +
            "</div>",
        );
        dlg.classList.add("image-view");
        break;
      }
      case "image-zoom":
        dlg.classList.toggle("actual-size");
        break;
      case "platform-filter":
        state.platform = el.dataset.platform;
        render();
        break;
      case "evidence-note":
        form(
          bi("Review screenshot", "核对截图"),
          field(
            L("核验状态"),
            sel(
              "verdict",
              {
                passed: bi("Passed", "通过"),
                failed: bi("Failed", "失败"),
                inconclusive: bi("Inconclusive", "待确认"),
              },
              "passed",
            ),
          ) + field(L("核对结论"), area("note")),
          async (d) =>
            api(endpoint("evidence-note"), { id, ...Object.fromEntries(d) }),
        );
        break;
      case "release":
        form(
          L("记录发布证据"),
          field(
            L("环节"),
            sel(
              "kind",
              Object.fromEntries(
                ["构建产物", "线上版本", "Web", "iOS", "Android", "Mac"].map(
                  (x) => [x, x],
                ),
              ),
              "构建产物",
            ),
          ) +
            field(L("标题或渠道"), inp("title")) +
            field(L("核验状态"), inp("status")) +
            field(L("版本或提交"), inp("revision")) +
            field(L("证据链接"), inp("source")) +
            field(L("环境"), inp("environment", L("生产"))),
          async (d) => api(endpoint("release"), Object.fromEntries(d)),
        );
        break;
      case "pr":
      case "argo":
        form(
          action === "pr" ? L("关联 GitHub PR") : L("关联 Argo CD 应用"),
          action === "pr"
            ? field(L("GitHub PR HTTPS 链接"), inp("source"))
            : field(L("Argo CD 应用名"), inp("app")),
          async (d) =>
            api(endpoint("release"), {
              kind: action,
              ...Object.fromEntries(d),
            }),
          L("读取并保存"),
        );
        break;
      case "writeback": {
        await previewLinearWriteback();
        break;
      }
      case "cancel-job":
        await changed("cancel-job", { id }, L("已取消排队"));
        break;
    }
  } catch (e) {
    toast(e.message);
  }
});
function reload() {
  loadPage().catch((e) => {
    view.innerHTML = '<div class="error">' + esc(e.message) + "</div>";
  });
}
import("/version-diff.mjs").then(
  ({ diffLines }) => {
    compareLines = diffLines;
    window.addEventListener("hashchange", reload);
    reload();
  },
  (error) => {
    view.textContent = error.message;
  },
);
setInterval(async () => {
  if (!document.hidden && ["accounts", "overview"].includes(state.page)) updateQuotaClocks();
  if (
    !state.global ||
    document.hidden ||
    dlg.open ||
    document.activeElement?.matches("input,select,textarea") ||
    getSelection()?.toString()
  )
    return;
  try {
    if (state.page === "flow") {
      const fresh = await api(endpoint());
      if (fresh.id === state.f?.id && fresh.rev !== state.f.rev)
        await loadPage();
    } else if (["accounts", "overview"].includes(state.page)) {
      const g = await api("state");
      if (
        JSON.stringify(g.quotas) !== JSON.stringify(state.global.quotas) ||
        JSON.stringify(g.flows) !== JSON.stringify(state.global.flows)
      ) {
        state.global = g;
        render();
      }
    }
  } catch {}
}, 6000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) updateQuotaClocks();
});
