import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { digest, event, need, now, safeUrl, stages, str } from "./store.mjs";
export const surfaces = ["backend", "web", "mobile-rendering"];
export const captureMethods = [
  "iOS Simulator",
  "Android Emulator",
  "Physical device",
  "Manual",
];
const defaultsKey = "acceptance-defaults";
const remembered = (db) =>
  db.setting(defaultsKey, { "mobile-rendering": true })["mobile-rendering"] !==
  false;
// Visual defects on mobile Thread/display surfaces need the archived original
// Agent reply and iOS Simulator PNGs. Backend-only fixes carry no requirement.
export function requirementFor(db, type, surface) {
  if (type !== "bug" || surface !== "mobile-rendering" || !remembered(db))
    return null;
  return emptyRequirement("default");
}
function emptyRequirement(source) {
  return {
    required: true,
    kind: "mobile-visual",
    source,
    at: now(),
    reply: null,
    before: null,
    after: null,
  };
}
export function classify(db, f, { surface, remember }) {
  need(f.type === "bug", "仅缺陷流程需要设置缺陷范围");
  need(surfaces.includes(surface), "未知的缺陷范围");
  f.surface = surface;
  if (surface === "mobile-rendering") {
    f.acceptance = f.acceptance
      ? { ...f.acceptance, required: true, source: "operator" }
      : emptyRequirement("operator");
  } else if (f.acceptance) f.acceptance.required = false;
  if (typeof remember === "boolean")
    db.set(defaultsKey, { "mobile-rendering": remember });
  event(
    f,
    "Local user",
    "设置缺陷范围",
    surface + (f.acceptance?.required ? " · mobile-visual" : ""),
  );
}
// A reply is identified by its message ID, archive hash and incident together.
const bindingOf = (reply) => ({
  reply: reply.sha256,
  replyId: reply.id,
  incident: reply.incident,
});
const sameReply = (binding, reply) =>
  !!binding &&
  !!reply &&
  binding.reply === reply.sha256 &&
  binding.replyId === reply.id &&
  binding.incident === reply.incident;
export function bindReply(f, dataDir, { replyId, text, hash, incident }) {
  need(f.acceptance?.required, "此流程不需要移动端显示验收", 409);
  const id = str(replyId, 200);
  need(/^[\x21-\x7e]+$/.test(id), "回复 ID 格式无效");
  need(
    typeof text === "string" && text.length > 0 && text.length <= 350000,
    "请粘贴原始回复存档全文",
  );
  const sha256 = digest(text);
  if (hash)
    need(
      String(hash).trim().toLowerCase() === sha256,
      "存档哈希与回复全文不一致",
    );
  const source = safeUrl(incident) || f.url;
  need(source, "请提供原始事故或工单链接");
  mkdirSync(join(dataDir, "replies"), { recursive: true, mode: 0o700 });
  writeFileSync(join(dataDir, "replies", sha256 + ".txt"), text, {
    mode: 0o600,
  });
  const previous = f.acceptance.reply;
  f.acceptance.reply = {
    id,
    sha256,
    bytes: Buffer.byteLength(text),
    excerpt: text.slice(0, 400),
    incident: source,
    at: now(),
  };
  // Screenshots of another message, even one with identical text, no longer
  // prove anything about this one.
  if (previous && !sameReply(bindingOf(previous), f.acceptance.reply)) {
    f.acceptance.before = null;
    f.acceptance.after = null;
  }
  event(f, "Local user", "绑定原始 Agent 回复", id + " · " + sha256.slice(0, 12));
}
const pngMagic = Buffer.from("89504e470d0a1a0a", "hex"),
  pngEnd = Buffer.from("0000000049454e44ae426082", "hex");
function pngSize(buf) {
  if (
    buf.length < 57 ||
    !buf.subarray(0, 8).equals(pngMagic) ||
    buf.toString("ascii", 12, 16) !== "IHDR" ||
    !buf.subarray(-12).equals(pngEnd)
  )
    return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
// Real simulator captures are full device screens; tiny images are synthetic.
const fullScreen = (size) =>
  !!size && Math.min(size.width, size.height) >= 320 && size.height >= 480;
// A solid fill decodes to a handful of byte values; any rendered screen with
// text or controls produces far more.
function uniform(buf) {
  const parts = [];
  for (let i = 8; i + 8 <= buf.length; ) {
    const len = buf.readUInt32BE(i);
    if (buf.toString("ascii", i + 4, i + 8) === "IDAT")
      parts.push(buf.subarray(i + 8, i + 8 + len));
    i += 12 + len;
  }
  let raw;
  try {
    raw = inflateSync(Buffer.concat(parts), { maxOutputLength: 64 * 1024 * 1024 });
  } catch {
    return true;
  }
  const seen = new Set();
  for (let i = 0; i < raw.length && seen.size < 16; i++) seen.add(raw[i]);
  return seen.size < 16;
}
const synthetic = "截图像是纯色合成图，不像模拟器截屏";
// Metadata for a simctl PNG captured outside the workbench and imported.
export function simulatorImport(q, buf) {
  need(q.get("platform") === "iOS", "iOS Simulator 截图须标记为 iOS 客户端");
  need(fullScreen(pngSize(buf)), "需要完整的 iOS Simulator 整屏 PNG");
  need(!uniform(buf), synthetic);
  const model = str(q.get("model"), 80),
    os = str(q.get("os"), 40);
  need(/^iOS \d+(?:\.\d+){0,2}$/.test(os), "系统版本格式应为 iOS 18.2");
  const udid = (q.get("udid") || "").trim().toUpperCase();
  need(!udid || /^[A-F0-9-]{36}$/.test(udid), "模拟器 UDID 格式无效");
  let captured = null;
  if (q.get("captured")) {
    const t = new Date(q.get("captured"));
    need(
      !Number.isNaN(t.getTime()) && t.getTime() <= Date.now() + 60000,
      "截取时间无效",
    );
    captured = t.toISOString();
  }
  return {
    simulator: { model, os, udid: udid || null },
    captured,
    command: q.get("command") ? str(q.get("command"), 200) : "",
  };
}
function simulatorShot(f, dataDir, id) {
  const e = f.evidence.find((x) => x.id === id);
  need(e, "截图不存在", 404);
  need(
    e.platform === "iOS" &&
      e.method === "iOS Simulator" &&
      /^\/evidence\/[a-f0-9-]{36}\.png$/.test(e.url || ""),
    "需要 iOS Simulator 归档的 PNG 截图",
  );
  need(e.simulator?.model && e.simulator?.os, "截图缺少模拟器机型与系统版本");
  need(e.build, "截图缺少 App 版本");
  const buf = readFileSync(join(dataDir, e.url.slice(1)));
  need(digest(buf) === e.sha256, "截图文件与归档哈希不一致", 409);
  const size = pngSize(buf);
  need(fullScreen(size), "截图尺寸不像模拟器整屏截图");
  need(!uniform(buf), synthetic);
  return { e, size };
}
function pairProblem(before, after) {
  if (before.evidence === after.evidence || before.sha256 === after.sha256)
    return "前后截图必须是两张不同的图片";
  if (
    before.reply !== after.reply ||
    before.replyId !== after.replyId ||
    before.incident !== after.incident
  )
    return "前后截图须绑定同一原始回复";
  return null;
}
export function bindEvidence(f, dataDir, { evidence, role }) {
  const a = f.acceptance;
  need(a?.required, "此流程不需要移动端显示验收", 409);
  need(["before", "after"].includes(role), "未知的证据用途");
  need(a.reply, "请先绑定原始 Agent 回复", 409);
  const { e, size } = simulatorShot(f, dataDir, evidence);
  const binding = {
    evidence: e.id,
    sha256: e.sha256,
    width: size.width,
    height: size.height,
    model: e.simulator.model,
    os: e.simulator.os,
    build: e.build,
    captured: e.captured || e.time,
    provenance: e.provenance || "operator",
    ...bindingOf(a.reply),
    at: now(),
  };
  if (role === "after") {
    need(a.before, "请先绑定修复前的复现截图", 409);
    const problem = pairProblem(a.before, binding);
    need(!problem, problem);
  } else if (a.after && pairProblem(binding, a.after)) a.after = null;
  a[role] = binding;
  event(
    f,
    "Local user",
    role === "after" ? "绑定修复后截图" : "绑定修复前截图",
    [e.name, e.simulator.model, e.simulator.os, e.build, e.sha256.slice(0, 12)]
      .filter(Boolean)
      .join(" · "),
  );
}
export function acceptanceState(f) {
  const a = f.acceptance;
  if (!a?.required) return { required: false, code: "not-required" };
  const shot = (b) =>
    b && f.evidence.find((e) => e.id === b.evidence && e.sha256 === b.sha256);
  const reply = a.reply,
    before = shot(a.before),
    after = shot(a.after);
  // Bindings made before message identity was recorded fail sameReply and
  // must be bound again.
  const code = !reply
    ? "missing-reply"
    : !before || !sameReply(a.before, reply)
      ? "missing-before"
      : !after || !sameReply(a.after, reply)
        ? "missing-after"
        : pairProblem(a.before, a.after)
          ? "mismatch"
          : // A review given before this binding judged some other pairing.
            after.review?.verdict !== "passed" ||
              !(after.review.at >= a.after.at)
            ? "after-review"
            : "satisfied";
  return { required: true, code, satisfied: code === "satisfied" };
}
export const accepted = (f) =>
  !f.acceptance?.required || acceptanceState(f).satisfied;
// A closed flow whose acceptance no longer holds goes back to Release.
export function reopenIfUnaccepted(f) {
  const last = stages[f.type].length - 1;
  if (f.stage !== last || accepted(f)) return false;
  f.stage = last - 1;
  event(
    f,
    "Workbench",
    "移动端显示验收失效",
    acceptanceState(f).code + " · " + stages[f.type][last - 1],
  );
  return true;
}
