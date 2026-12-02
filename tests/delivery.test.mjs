import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { setTimeout as delay } from "node:timers/promises";
import { harness } from "./harness.mjs";

// Modules read the workbench location on import, so point it at a scratch
// directory before loading them.
const base = process.env.WORKBENCH_TEST_DIR || tmpdir();
mkdirSync(base, { recursive: true });
const scratch = mkdtempSync(join(base, "relaywright-delivery-"));
process.env.WORKBENCH_DATA = join(scratch, "data");
process.env.WORKBENCH_PROJECT_ROOT = join(scratch, "project");
const { providerFor, readReport, recoverDelivery } = await import(
  "../app/delivery.mjs"
);
const { openStore, makeFlow } = await import("../app/store.mjs");

const repo = "example/widgets",
  head = "a".repeat(40),
  movedHead = "e".repeat(40),
  mergeSha = "b".repeat(40);
const target = {
  sourceSha: mergeSha,
  digest: "sha256:" + "c".repeat(64),
  configRevision: "d".repeat(40),
  apps: ["thread-api", "thread-web"],
};
const node = "#!" + process.execPath + "\n";
// Generic stand-ins for the gh CLI and an owner-local delivery provider. Both
// keep their state and a call log beside themselves in the test data folder.
const fakeGh = String.raw`const fs=require("node:fs"),path=require("node:path");
const file=path.join(__dirname,"gh-state.json"),s=JSON.parse(fs.readFileSync(file,"utf8")),a=process.argv.slice(2);
fs.appendFileSync(path.join(__dirname,"gh-log.jsonl"),JSON.stringify(a)+"\n");
const out=(x)=>process.stdout.write(JSON.stringify(x)),save=()=>fs.writeFileSync(file,JSON.stringify(s));
const url="https://github.com/"+s.repo+"/pull/"+s.number;
if(a.includes("--admin")){process.stderr.write("admin override refused");process.exit(1);}
if(a[0]==="pr"&&a[1]==="view")out({number:Number(a[2]),url:"https://github.com/"+s.repo+"/pull/"+a[2],title:"Fixture PR",state:s.state,author:{login:s.author||"another-user"},isDraft:s.draft,headRefOid:s.head,baseRefName:"main",mergeCommit:s.merge?{oid:s.merge}:null,mergedAt:s.merge?"2026-01-01T00:00:00Z":null,statusCheckRollup:s.checks});
else if(a[0]==="api"&&a[1]==="user")process.stdout.write(s.login+"\n");
else if(a[0]==="api"&&a[1]==="--method"){const c=a.find(x=>x.startsWith("commit_id=")).slice(10);const r={id:s.reviews.length+1,user:{login:s.login},state:a.includes("event=COMMENT")?"COMMENTED":"APPROVED",body:(a.find(v=>v.startsWith("body="))||"").slice(5),commit_id:c,html_url:url+"#review"};s.reviews.push(r);save();out(r);}
else if(a[0]==="api")out(s.reviews);
else if(a[0]==="pr"&&a[1]==="merge"){if(a[a.indexOf("--match-head-commit")+1]!==s.head){process.stderr.write("head moved");process.exit(1);}s.state="MERGED";s.merge=s.mergeSha;save();}
else if(a[0]==="repo")out({defaultBranchRef:{name:"main"}});
else{process.stderr.write("unexpected gh call");process.exit(1);}`;
const fakeProvider = String.raw`const fs=require("node:fs"),path=require("node:path");
const file=path.join(__dirname,"provider-state.json"),s=JSON.parse(fs.readFileSync(file,"utf8"));
let input="";process.stdin.setEncoding("utf8");process.stdin.on("data",c=>input+=c);process.stdin.on("end",()=>{
 fs.appendFileSync(path.join(__dirname,"provider-log.jsonl"),JSON.stringify({argv:process.argv.slice(2),input:JSON.parse(input)})+"\n");
 const action=process.argv[2];
 if(action==="sync"){s.phase="synced";fs.writeFileSync(file,JSON.stringify(s));}
 if(action==="verify"){process.stdout.write(JSON.stringify({...s,phase:"verified",summary:"Health checks passed",checks:["GET /health 200 · "+s.target.apps[0]],...s.verifyAs}));return;}
 process.stdout.write(JSON.stringify(s));
});`;

// A grayscale PNG large enough to look like a full simulator screen. Unless
// `solid`, rows carry a gradient so the image is not a synthetic flat fill.
function png(width, height, shade, solid = false) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]),
      len = Buffer.alloc(4),
      crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  const rows = Array.from({ length: height }, (_, y) => {
    const row = Buffer.alloc(width + 1, shade);
    row[0] = 0;
    if (!solid)
      for (let x = 0; x < width; x++) row[x + 1] = (x * 7 + y * 13 + shade) & 255;
    return row;
  });
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("providers load only from an owner-controlled file outside the project", () => {
  const dir = mkdtempSync(join(scratch, "provider-")),
    root = join(dir, "project"),
    bin = join(dir, "bin");
  mkdirSync(root, { mode: 0o700 });
  mkdirSync(bin, { mode: 0o700 });
  const exe = join(bin, "delivery"),
    inside = join(root, "delivery"),
    config = join(dir, "delivery-providers.json");
  for (const p of [exe, inside]) writeFileSync(p, node, { mode: 0o700 });
  const write = (value, mode = 0o600) => {
    writeFileSync(config, JSON.stringify(value));
    chmodSync(config, mode);
  };
  const load = (r = repo) => providerFor(r, { dir, root });
  assert.equal(load(), null);
  write({ ["github.com/" + repo]: { executable: exe } }, 0o664);
  assert.throws(load, (e) => e.status === 409);
  write({ ["GitHub.com/" + repo.toUpperCase()]: { executable: exe } });
  assert.match(load().executable, /bin\/delivery$/);
  assert.equal(load("example/other"), null);
  write({ ["github.com/" + repo]: { executable: "bin/delivery" } });
  assert.throws(load, (e) => e.status === 409);
  write({ ["github.com/" + repo]: { executable: inside } });
  assert.throws(load, /可写项目目录/);
  chmodSync(exe, 0o722);
  write({ ["github.com/" + repo]: { executable: exe } });
  assert.throws(load, (e) => e.status === 409);
});

test("provider reports must carry a well-formed target", () => {
  const ok = readReport({ phase: "ready", summary: "Built", target });
  assert.deepEqual(ok.target, target);
  assert.deepEqual(ok.checks, []);
  for (const bad of [
    { phase: "done", summary: "x", target },
    { phase: "ready", summary: "x" },
    { phase: "ready", summary: "x", target: { ...target, sourceSha: "abc" } },
    { phase: "ready", summary: "x", target: { ...target, apps: [] } },
    { phase: "ready", summary: "x", target: { ...target, digest: "latest" } },
    { phase: "ready", summary: "x", target, buildURL: "http://ci.test/1" },
    { phase: "ready", summary: "x", target, checks: [1] },
  ])
    assert.throws(() => readReport(bad), (e) => e.status === 502);
  assert.equal(
    readReport({ phase: "building", summary: "Queued" }).target,
    null,
  );
});

test("a relaunch settles running receipts and sync locks as interrupted", () => {
  const db = openStore(mkdtempSync(join(scratch, "store-")));
  const f = makeFlow({ title: "Relaunch", type: "bug" });
  f.delivery = {
    receipts: [{ id: "r1", action: "sync", state: "running", target }],
  };
  db.save(f);
  db.set("delivery-locks", {
    [repo + "@" + target.digest]: { receipt: "r1", state: "running" },
  });
  recoverDelivery(db);
  const r = db.get(f.id).delivery.receipts[0];
  assert.equal(r.state, "interrupted");
  assert.ok(r.error);
  assert.equal(
    db.setting("delivery-locks")[repo + "@" + target.digest].state,
    "interrupted",
  );
});

test("relaunch reopens an automatic closure with empty proof and respects manual decisions", () => {
  const db = openStore(mkdtempSync(join(scratch, "store-")));
  for (const [checks, manual, expected] of [[["OK"], false, 4], [["OK", "Health endpoint passed"], false, 5], [[], true, 5]]) {
    const f = makeFlow({ title: "Historical verification", type: "bug" });
    f.stage = 5;
    f.delivery = { receipts: [{ action: "verify", state: "succeeded", result: { summary: "Verified", checks } }] };
    f.events.push({ actor: "Delivery provider", title: "交付操作完成", detail: "verify · verified" });
    if (manual) f.events.push({ actor: "Local user", title: "进入端侧确认" });
    db.save(f);
    recoverDelivery(db);
    const saved = db.get(f.id);
    assert.equal(saved.stage, expected);
    recoverDelivery(db);
    assert.equal(db.get(f.id).rev, saved.rev);
  }
});

let s;
before(async () => {
  s = await harness({
    setup(data) {
      const gh = join(data, "fixture-gh.cjs"),
        provider = join(data, "fixture-provider.cjs");
      writeFileSync(gh, node + fakeGh, { mode: 0o700 });
      writeFileSync(provider, node + fakeProvider, { mode: 0o700 });
      writeFileSync(
        join(data, "delivery-providers.json"),
        JSON.stringify({ ["github.com/" + repo]: { executable: provider } }),
        { mode: 0o600 },
      );
      return { WORKBENCH_GH: gh };
    },
  });
});
after(async () => {
  if (s) await s.close();
});
const readJSON = (name) => JSON.parse(readFileSync(join(s.data, name), "utf8"));
const writeJSON = (name, value) =>
  writeFileSync(join(s.data, name), JSON.stringify(value));
const lines = (name) =>
  existsSync(join(s.data, name))
    ? readFileSync(join(s.data, name), "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l))
    : [];
const gh = (patch) => writeJSON("gh-state.json", { ...readJSON("gh-state.json"), ...patch });
const provider = (value) => writeJSON("provider-state.json", value);
const step = (d, key) => d.stages.find((x) => x.key === key);
async function start(path, body) {
  const r = await s.request(path + "/delivery", body);
  const j = await r.json();
  return { status: r.status, ...j };
}
async function settled(path, id) {
  for (let i = 0; i < 150; i++) {
    const r = (await s.api(path)).delivery?.receipts.find((x) => x.id === id);
    if (r && r.state !== "running") return r;
    await delay(50);
  }
  throw Error("Receipt did not settle");
}
function upload(path, image, params) {
  return fetch(
    s.origin + "/api/" + path + "/evidence?" + new URLSearchParams(params),
    {
      method: "POST",
      headers: {
        Origin: s.origin,
        "X-Workbench-Session": s.token,
        "Content-Type": "image/png",
      },
      body: image,
    },
  );
}

test("review, merge, sync and verify run only on explicit operator actions", async () => {
  writeJSON("gh-state.json", {
    repo,
    number: 7,
    state: "OPEN",
    draft: false,
    head,
    merge: null,
    mergeSha,
    login: "operator",
    reviews: [],
    checks: [{ name: "test", status: "COMPLETED", conclusion: "SUCCESS" }],
  });
  provider({
    phase: "building",
    summary: "Image build running",
    buildURL: "https://ci.example.test/runs/1",
  });
  const f = await s.api("flows", {
    title: "Thread bubble clipped",
    type: "bug",
    surface: "mobile-rendering",
  });
  assert.equal(f.acceptance.required, true);
  const p = "flows/" + f.id;
  await s.api(p + "/release", {
    kind: "pr",
    source: "https://github.com/" + repo + "/pull/7",
  });

  let d = await s.api(p + "/delivery");
  assert.equal(step(d, "review").state, "ready");
  assert.equal(step(d, "review").sha, head);
  assert.equal(step(d, "merge").code, "needs-review");
  assert.equal(step(d, "build").code, "waiting-merge");
  assert.equal(lines("provider-log.jsonl").length, 0);

  // Failed checks keep the review from being submitted.
  gh({ checks: [{ name: "test", status: "COMPLETED", conclusion: "FAILURE" }] });
  assert.equal(step(await s.api(p + "/delivery"), "review").code, "checks-failed");
  let r = await start(p, { action: "review", head });
  assert.equal(r.status, 202);
  assert.equal((await settled(p, r.id)).state, "failed");
  gh({ checks: [{ name: "test", status: "COMPLETED", conclusion: "SUCCESS" }] });
  gh({ draft: true });
  assert.equal(step(await s.api(p + "/delivery"), "review").code, "draft");
  gh({ draft: false });

  assert.equal((await start(p, { action: "merge", head, method: "squash" })).status, 409);
  r = await start(p, { action: "review", head });
  assert.equal(r.status, 202);
  assert.equal(r.state, "running");
  assert.equal((await settled(p, r.id)).state, "succeeded");
  assert.equal((await start(p, { action: "review", head })).status, 409);
  const posts = () => lines("gh-log.jsonl").filter((a) => a.includes("--method"));
  assert.equal(posts().length, 1);
  assert.ok(posts()[0].includes("commit_id=" + head));

  // The review belongs to PR #7; another PR at the same head starts unreviewed.
  const link = (n) =>
    s.api(p + "/release", { kind: "pr", source: "https://github.com/" + repo + "/pull/" + n });
  await link(8);
  d = await s.api(p + "/delivery");
  assert.equal(step(d, "review").state, "ready");
  assert.equal(step(d, "merge").code, "needs-review");
  assert.equal((await start(p, { action: "merge", head, method: "squash" })).status, 409);
  await link(7);
  assert.equal(step(await s.api(p + "/delivery"), "merge").state, "ready");

  // A head that moved after review cannot be merged with the old SHA.
  gh({ head: movedHead });
  r = await start(p, { action: "merge", head, method: "squash" });
  assert.match((await settled(p, r.id)).error, /头提交已变化/);
  assert.ok(!lines("gh-log.jsonl").some((a) => a[1] === "merge"));
  gh({ head });

  r = await start(p, { action: "merge", head, method: "squash" });
  const merged = await settled(p, r.id);
  assert.equal(merged.state, "succeeded");
  assert.equal(merged.result.sha, mergeSha);
  const call = lines("gh-log.jsonl").find((a) => a[1] === "merge");
  assert.deepEqual(call.slice(-3), ["--squash", "--match-head-commit", head]);
  assert.ok(!call.includes("--admin"));

  d = await s.api(p + "/delivery");
  assert.equal(step(d, "merge").sha, mergeSha);
  assert.equal(step(d, "build").state, "active");
  assert.equal(step(d, "build").source, "https://ci.example.test/runs/1");

  provider({ phase: "ready", summary: "Image built", target });
  const rev = (await s.api(p)).rev;
  d = await s.api(p + "/delivery");
  assert.deepEqual(step(d, "sync").target, target);
  assert.equal(step(d, "sync").state, "ready");
  assert.equal((await s.api(p)).rev, rev);
  assert.ok(lines("provider-log.jsonl").every((x) => x.argv[0] === "status"));

  // A target other than the one the provider reports is refused before sync.
  r = await start(p, {
    action: "sync",
    expected: { ...target, digest: "sha256:" + "f".repeat(64) },
  });
  assert.match((await settled(p, r.id)).error, /发布目标已变化/);
  assert.ok(!lines("provider-log.jsonl").some((x) => x.argv[0] === "sync"));

  // A newer commit stays ineligible even when an approved Artifact names it.
  const newer = {
    ...target,
    sourceSha: "9".repeat(40),
    digest: "sha256:" + "8".repeat(64),
  };
  const scope = { repository: repo, pr: 7, merge: mergeSha, target: newer };
  await s.api(p + "/version", {
    body: "```relaywright-release\n" + JSON.stringify(scope) + "\n```",
    base: 0,
  });
  await s.api(p + "/approve", { n: 1 });
  provider({ phase: "ready", summary: "Newer build", target: newer });
  assert.equal(step(await s.api(p + "/delivery"), "build").code, "other-commit");
  r = await start(p, { action: "sync", expected: newer });
  assert.match((await settled(p, r.id)).error, /不是此 PR 的合并提交/);
  assert.ok(!lines("provider-log.jsonl").some((x) => x.argv[0] === "sync"));
  provider({ phase: "ready", summary: "Image built", target });

  assert.equal(
    (await start(p, { action: "sync", expected: target, executable: "/bin/sh" }))
      .status,
    202,
  );
  const sync = (await s.api(p)).delivery.receipts.at(-1);
  assert.equal((await settled(p, sync.id)).state, "succeeded");
  const calls = lines("provider-log.jsonl").filter((x) => x.argv[0] === "sync");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].argv, ["sync"]);
  assert.deepEqual(calls[0].input, {
    pr: 7,
    repository: repo,
    sourceSha: mergeSha,
    expected: target,
    flow: f.id,
  });
  assert.equal((await start(p, { action: "sync", expected: target })).status, 409);

  r = await start(p, { action: "verify", expected: target });
  const verified = await settled(p, r.id);
  assert.equal(verified.state, "succeeded");
  assert.deepEqual(verified.result.checks, ["GET /health 200 · thread-api"]);
  const flow = await s.api(p);
  // Production is verified but the mobile defect is not yet accepted.
  assert.equal(flow.stage, 4);
  assert.ok(flow.events.some((e) => e.title === "移动端显示验收尚未完成"));
  assert.equal((await s.request(p + "/stage", { n: 5 })).status, 409);
  d = await s.api(p + "/delivery");
  assert.equal(step(d, "verify").state, "done");
  assert.equal(step(d, "acceptance").code, "missing-reply");
});

test("online verification needs a stated outcome and named checks", async () => {
  gh({ state: "MERGED", draft: false, head, merge: mergeSha });
  const synced = { phase: "synced", summary: "Running", target };
  provider(synced);
  // Backend-only, so a successful verification would close the flow.
  const f = await s.api("flows", {
    title: "Rate limit header",
    type: "bug",
    surface: "backend",
  });
  const p = "flows/" + f.id;
  await s.api(p + "/release", {
    kind: "pr",
    source: "https://github.com/" + repo + "/pull/7",
  });
  assert.equal(step(await s.api(p + "/delivery"), "verify").state, "ready");
  for (const verifyAs of [
    { summary: "", checks: ["GET /health 200"] },
    { summary: "Passed", checks: ["   "] },
    { summary: "Passed", checks: ["ok"] },
    { summary: "Passed", checks: [] },
  ]) {
    provider({ ...synced, verifyAs });
    const r = await start(p, { action: "verify", expected: target });
    assert.equal((await settled(p, r.id)).state, "failed");
    assert.equal((await s.api(p)).stage, 0);
  }
  // A blank "verified" status from the provider is not shown as done either.
  provider({ ...synced, phase: "verified", summary: " ", checks: [" "] });
  assert.notEqual(step(await s.api(p + "/delivery"), "verify").state, "done");
  provider({ ...synced, verifyAs: { summary: "Passed", checks: ["GET /health 200", "ok"] } });
  const r = await start(p, { action: "verify", expected: target });
  assert.equal((await settled(p, r.id)).state, "succeeded");
  assert.equal((await s.api(p)).stage, 5);
});

test("an author records a comment review at the exact head", async () => {
  gh({ state: "OPEN", draft: false, merge: null, head, author: "operator", reviews: [], checks: [] });
  const f = await s.api("flows", { title: "Author review", type: "bug" });
  const p = "flows/" + f.id;
  await s.api(p + "/release", { kind: "pr", source: "https://github.com/example/widgets/pull/7" });
  const receipt = await start(p, { action: "review", head });
  const finished = await settled(p, receipt.id);
  assert.equal(finished.state, "succeeded");
  assert.equal(finished.result.disposition, "COMMENTED");
  assert.equal(readJSON("gh-state.json").reviews[0].commit_id, head);
});

test("mobile acceptance needs distinct before and after simulator PNGs of the same original reply", async () => {
  const f = await s.api("flows", {
    title: "Markdown table overflows",
    type: "bug",
    surface: "mobile-rendering",
  });
  const p = "flows/" + f.id;
  const text = "| a | b |\n| - | - |\n| wide cell content | value |";
  assert.equal(
    (
      await s.request(p + "/reply", {
        replyId: "reply-0001",
        text,
        hash: "0".repeat(64),
        incident: "https://tracker.example.test/incidents/1",
      })
    ).status,
    400,
  );
  await s.api(p + "/reply", {
    replyId: "reply-0001",
    text,
    incident: "https://tracker.example.test/incidents/1",
  });
  assert.equal((await s.api(p + "/original-reply")).text, text);

  const sim = {
    platform: "iOS",
    method: "iOS Simulator",
    environment: "iOS Simulator",
    model: "iPhone 16 Pro",
    os: "iOS 18.2",
    build: "2.4.0 (310)",
  };
  // Browser captures and tiny images never satisfy simulator acceptance.
  await upload(p, png(1440, 960, 90), {
    platform: "Web",
    name: "Browser",
    build: "local",
    environment: "Chrome",
  });
  assert.equal(
    (await upload(p, png(64, 64, 10), { ...sim, name: "Tiny" })).status,
    400,
  );
  const flat = await upload(p, png(390, 844, 10, true), { ...sim, name: "Flat" });
  assert.equal(flat.status, 400);
  assert.match((await flat.json()).error, /纯色合成图/);
  const shot = async (shade, extra) => {
    const r = await upload(p, png(390, 844, shade), { ...sim, ...extra });
    assert.equal(r.status, 200);
    return (await r.json()).evidence.at(-1);
  };
  const browser = (await s.api(p)).evidence[0];
  const before = await shot(30, {
    name: "Defect",
    captured: "2026-01-01T10:00:00Z",
    udid: "00000000-0000-4000-8000-000000000001",
  });
  assert.equal(before.provenance, "import");
  assert.equal(before.simulator.os, "iOS 18.2");
  assert.equal(before.captured, "2026-01-01T10:00:00.000Z");
  const fixed = await shot(220, {
    name: "Fixed",
    build: "2.4.1 (311)",
    captured: "2026-01-01T09:00:00Z",
  });

  const bind = (role, evidence) =>
    s.request(p + "/acceptance", { role, evidence: evidence.id });
  assert.equal((await bind("before", browser)).status, 400);
  assert.equal((await bind("after", fixed)).status, 409);
  assert.equal((await bind("before", before)).status, 200);
  assert.equal((await bind("after", before)).status, 400);
  assert.equal((await bind("after", fixed)).status, 200);

  let d = await s.api(p + "/delivery");
  assert.equal(d.acceptance.code, "after-review");
  assert.equal(step(d, "repro").code, "bound");
  assert.equal(d.acceptance.before.reply, d.acceptance.reply.sha256);
  assert.equal(d.acceptance.after.reply, d.acceptance.reply.sha256);
  // Each binding keeps the device, runtime and app revision it was taken on.
  assert.deepEqual(
    [d.acceptance.before, d.acceptance.after].map((b) => [b.model, b.os, b.build]),
    [
      ["iPhone 16 Pro", "iOS 18.2", "2.4.0 (310)"],
      ["iPhone 16 Pro", "iOS 18.2", "2.4.1 (311)"],
    ],
  );
  assert.equal((await s.request(p + "/stage", { n: 5 })).status, 409);

  await s.api(p + "/evidence-note", {
    id: fixed.id,
    verdict: "passed",
    note: "Table wraps inside the bubble",
  });
  d = await s.api(p + "/delivery");
  assert.equal(d.acceptance.code, "satisfied");
  assert.equal(step(d, "acceptance").state, "done");
  assert.equal((await s.request(p + "/stage", { n: 5 })).status, 200);

  // Rebinding needs a fresh review; the closed flow goes back to Release.
  await delay(5);
  assert.equal((await bind("after", fixed)).status, 200);
  let flow = await s.api(p);
  assert.equal(flow.stage, 4);
  assert.equal(flow.events.at(-1).title, "移动端显示验收失效");
  assert.equal((await s.api(p + "/delivery")).acceptance.code, "after-review");
  await s.api(p + "/evidence-note", {
    id: fixed.id,
    verdict: "passed",
    note: "Rechecked after rebinding",
  });
  assert.equal((await s.request(p + "/stage", { n: 5 })).status, 200);

  // A failed re-review reopens the flow as well.
  await s.api(p + "/evidence-note", { id: fixed.id, verdict: "failed", note: "Clipped" });
  assert.equal((await s.api(p)).stage, 4);
  await s.api(p + "/evidence-note", { id: fixed.id, verdict: "passed", note: "Wraps" });
  assert.equal((await s.request(p + "/stage", { n: 5 })).status, 200);

  // Any change to the reply's identity (message ID, incident or text) unbinds
  // both screenshots and reopens the flow, even with byte-identical text.
  const first = "https://tracker.example.test/incidents/1",
    second = "https://tracker.example.test/incidents/2";
  const identities = [
    { replyId: "reply-0002", text, incident: first },
    { replyId: "reply-0002", text, incident: second },
    { replyId: "reply-0002", text: text + "\n", incident: second },
  ];
  for (const identity of identities) {
    await s.api(p + "/reply", identity);
    flow = await s.api(p);
    assert.equal(flow.stage, 4);
    assert.equal(flow.acceptance.before, null);
    assert.equal(flow.acceptance.after, null);
    assert.equal((await s.api(p + "/delivery")).acceptance.code, "missing-before");
    assert.equal((await bind("before", before)).status, 200);
    assert.equal((await bind("after", fixed)).status, 200);
    await s.api(p + "/evidence-note", { id: fixed.id, verdict: "passed", note: "Wraps" });
    assert.equal((await s.request(p + "/stage", { n: 5 })).status, 200);
  }
  // Re-submitting the same identity keeps the pair and the closed stage.
  await s.api(p + "/reply", identities.at(-1));
  flow = await s.api(p);
  assert.equal(flow.stage, 5);
  assert.equal(flow.acceptance.after.replyId, "reply-0002");
  assert.equal(flow.acceptance.after.incident, second);
});

test("backend-only fixes close without simulator evidence and scope is remembered", async () => {
  const backend = await s.api("flows", {
    title: "Retry header ignored",
    type: "bug",
    surface: "backend",
  });
  assert.equal(backend.acceptance, undefined);
  assert.equal(
    (await s.request("flows/" + backend.id + "/stage", { n: 5 })).status,
    200,
  );

  const later = await s.api("flows", { title: "Avatar misaligned", type: "bug" });
  assert.equal(later.acceptance, undefined);
  const classified = await s.api("flows/" + later.id + "/surface", {
    surface: "mobile-rendering",
    remember: true,
  });
  assert.equal(classified.acceptance.required, true);
  assert.equal(
    (await s.request("flows/" + later.id + "/stage", { n: 5 })).status,
    409,
  );
  const feature = await s.api("flows", { title: "Settings", type: "feature" });
  assert.equal(
    (
      await s.request("flows/" + feature.id + "/surface", {
        surface: "mobile-rendering",
      })
    ).status,
    400,
  );
});
