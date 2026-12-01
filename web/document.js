"use strict";
function sourcePiece(text, start, threads) {
  if (!text) return "";
  const end = start + text.length;
  const active = threads.filter(
    (c) =>
      c.anchor &&
      !c.parent &&
      !c.resolved &&
      c.anchor.start < end &&
      c.anchor.end > start,
  );
  const cuts = [
    ...new Set([
      start,
      end,
      ...active.flatMap((c) => [
        Math.max(start, c.anchor.start),
        Math.min(end, c.anchor.end),
      ]),
    ]),
  ].sort((a, b) => a - b);
  return cuts
    .slice(0, -1)
    .map((a, i) => {
      const b = cuts[i + 1],
        thread = active.find((c) => c.anchor.start <= a && c.anchor.end >= b);
      const span =
        '<span data-offset="' +
        a +
        '">' +
        esc(text.slice(a - start, b - start)) +
        "</span>";
      return thread
        ? '<mark data-thread="' +
            esc(thread.id) +
            '" tabindex="0">' +
            span +
            "</mark>"
        : span;
    })
    .join("");
}
function inlineMarkdown(text, start, threads) {
  const pattern =
    /(\*\*[^*\n]+\*\*|\x60[^\x60\n]+\x60|\[[^\]\n]+\]\(https:\/\/[^\s)]+\))/g;
  let out = "",
    pos = 0;
  for (const m of text.matchAll(pattern)) {
    out += sourcePiece(text.slice(pos, m.index), start + pos, threads);
    const s = m[0],
      from = start + m.index;
    if (s.startsWith("**"))
      out +=
        "<strong>" +
        sourcePiece(s.slice(2, -2), from + 2, threads) +
        "</strong>";
    else if (s[0] === "[") {
      const k = s.indexOf("](");
      out +=
        '<a target="_blank" rel="noreferrer" href="' +
        esc(s.slice(k + 2, -1)) +
        '">' +
        sourcePiece(s.slice(1, k), from + 1, threads) +
        "</a>";
    } else
      out +=
        "<code>" + sourcePiece(s.slice(1, -1), from + 1, threads) + "</code>";
    pos = m.index + s.length;
  }
  return out + sourcePiece(text.slice(pos), start + pos, threads);
}
function renderDocument(v, comments) {
  if (v.format === "text")
    return (
      '<div class="plain-document">' +
      sourcePiece(v.body, 0, comments) +
      "</div>"
    );
  let out = "",
    offset = 0,
    fenced = false,
    codeStart = 0,
    code = "",
    list = "";
  const endList = () => {
    if (list) {
      out += "</" + list + ">";
      list = "";
    }
  };
  for (const line of v.body.match(/[^\n]*\n|[^\n]+$/g) || []) {
    const raw = line.replace(/\r?\n$/, ""),
      at = offset;
    offset += line.length;
    if (/^\s*\x60{3}/.test(raw)) {
      endList();
      if (fenced) {
        out +=
          '<pre class="code">' +
          sourcePiece(code, codeStart, comments) +
          "</pre>";
        code = "";
      } else codeStart = offset;
      fenced = !fenced;
      continue;
    }
    if (fenced) {
      code += line;
      continue;
    }
    const heading = /^(#{1,6})\s+/.exec(raw),
      item = /^(\s*)([-*+]|\d+[.])\s+/.exec(raw),
      quote = /^>\s?/.exec(raw);
    if (item) {
      const type = /\d/.test(item[2]) ? "ol" : "ul";
      if (list !== type) {
        endList();
        list = type;
        out += "<" + type + ">";
      }
      out +=
        "<li>" +
        inlineMarkdown(
          raw.slice(item[0].length),
          at + item[0].length,
          comments,
        ) +
        "</li>";
      continue;
    }
    endList();
    if (!raw.trim()) continue;
    const prefix = heading?.[0] || quote?.[0] || "",
      tag = heading
        ? "h" + Math.min(6, heading[1].length + 1)
        : quote
          ? "blockquote"
          : "p";
    out +=
      "<" +
      tag +
      ">" +
      inlineMarkdown(raw.slice(prefix.length), at + prefix.length, comments) +
      "</" +
      tag +
      ">";
  }
  endList();
  if (fenced)
    out +=
      '<pre class="code">' + sourcePiece(code, codeStart, comments) + "</pre>";
  return out;
}
function selectedOffsets(root, r) {
  function point(node, offset, end) {
    if (node.nodeType === Node.TEXT_NODE) {
      const el = node.parentElement.closest("[data-offset]");
      return el ? Number(el.dataset.offset) + offset : null;
    }
    const children = node.childNodes;
    const child =
      children[
        Math.min(Math.max(0, offset - (end ? 1 : 0)), children.length - 1)
      ];
    const el = child?.nodeType === Node.TEXT_NODE ? child.parentElement : child;
    const spans = el?.matches?.("[data-offset]")
      ? [el]
      : el?.querySelectorAll?.("[data-offset]");
    if (!spans?.length) return null;
    const span = end ? spans[spans.length - 1] : spans[0];
    return Number(span.dataset.offset) + (end ? span.textContent.length : 0);
  }
  if (!root.contains(r.commonAncestorContainer)) return;
  const start = point(r.startContainer, r.startOffset, false),
    end = point(r.endContainer, r.endOffset, true);
  if (start == null || end == null || end <= start) return;
  return { start, end, quote: activeV().body.slice(start, end) };
}
function focusThread(id) {
  const el = document.getElementById("thread-" + id);
  if (el) {
    el.scrollIntoView({
      block: "nearest",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
    el.focus({ preventScroll: true });
  }
}
document.addEventListener("click", (e) => {
  const mark = e.target.closest("mark[data-thread]");
  if (mark) focusThread(mark.dataset.thread);
  const quote = e.target.closest("[data-show-anchor]");
  if (quote) {
    state.mode = "preview";
    render();
    const a = document.querySelector(
      'mark[data-thread="' + CSS.escape(quote.dataset.showAnchor) + '"]',
    );
    if (a) {
      a.scrollIntoView({ block: "center" });
      a.focus();
    }
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches("mark[data-thread]"))
    focusThread(e.target.dataset.thread);
  if (
    (e.metaKey || e.ctrlKey) &&
    e.key === "Enter" &&
    e.target.closest("dialog form")
  )
    e.target.closest("form").requestSubmit();
});
window.addEventListener("message", (e) => {
  const frame = document.querySelector("iframe.doc-preview");
  if (
    !frame ||
    e.source !== frame.contentWindow ||
    e.origin !== "null" ||
    e.data?.type !== "relaywright-selection"
  )
    return;
  const quote = e.data.text;
  if (typeof quote !== "string" || !quote || quote.length > 18000) return;
  const body = activeV().body,
    start = body.indexOf(quote);
  state.anchor =
    start >= 0 && body.indexOf(quote, start + 1) < 0
      ? { start, end: start + quote.length, quote }
      : null;
});
