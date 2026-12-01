import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { harness } from "./harness.mjs";
let s;
before(async () => {
  s = await harness({ fake: true });
});
after(async () => {
  if (s) await s.close();
});
test("state requires the local session, posts verify origin, previews isolate scripts", async () => {
  assert.equal((await fetch(s.origin + "/api/state")).status, 403);
  assert.equal(
    (
      await s.request(
        "flows",
        { title: "Outside", type: "bug" },
        { Origin: "https://invalid.example" },
      )
    ).status,
    403,
  );
  const f = await s.api("flows", {
    title: "Interactive preview",
    type: "feature",
  });
  await s.api("flows/" + f.id + "/version", {
    title: "Fixture",
    body: '<button onclick="this.textContent=1">0</button>',
    format: "html",
    base: 0,
  });
  const r = await fetch(s.origin + "/artifact/" + f.id + "/1");
  assert.equal(r.status, 200);
  assert.match(
    r.headers.get("content-security-policy"),
    /sandbox allow-scripts/,
  );
  assert.doesNotMatch(
    r.headers.get("content-security-policy"),
    /allow-same-origin/,
  );
  assert.equal(
    (await s.request("flows/" + f.id + "/stage", { n: 2 })).status,
    400,
  );
});
async function waitFor(path, predicate) {
  for (let i = 0; i < 120; i++) {
    const f = await s.api(path);
    if (predicate(f)) return f;
    await delay(70);
  }
  throw Error("Runner did not finish");
}
test("bug implementation launches separate Codex verification with the code result", async () => {
  const f = await s.api("flows", { title: "Isolated test bug", type: "bug" });
  const p = "flows/" + f.id;
  await s.api(p + "/version", {
    title: "Bug",
    body: "Check fixture rendering",
    base: 0,
  });
  const h = await s.api(p + "/handoff", {
    n: 1,
    target: "C",
    next: "Fix the fixture",
  });
  await s.api(p + "/run", {
    handoff: h.handoffs.at(-1).id,
    kind: "code",
    language: "en",
  });
  const done = await waitFor(
    p,
    (x) => x.runs.length === 2 && x.runs.every((r) => r.state === "done"),
  );
  assert.equal(done.runs[0].matched, true);
  assert.equal(done.runs[1].qa.verdict, "passed");
  assert.ok(done.runs[1].sent.includes("Fixture response"));
  assert.equal(done.runs[1].parentRun, done.runs[0].id);
});
test("a resumed coding session receives new failed checks from the same QA session", async () => {
  const f = await s.api("flows", {
    title: "Repeated corrections",
    type: "bug",
  });
  const p = "flows/" + f.id;
  await s.api(p + "/version", { body: "Preserve columns", base: 0 });
  const h = await s.api(p + "/handoff", {
    n: 1,
    target: "B",
    next: "Fix the table",
  });
  await s.api(p + "/run", { handoff: h.handoffs[0].id, kind: "code" });
  const done = await waitFor(
    p,
    (x) => x.runs.length === 6 && x.runs.at(-1).state === "done",
  );
  assert.equal(done.runs[1].session, done.runs[3].session);
  assert.ok(done.runs[2].sent.includes("Exact input 0"));
  assert.ok(done.runs[4].sent.includes("Exact input 1"));
  assert.ok(!done.runs[4].sent.includes("Exact input 0"));
  assert.equal(done.runs[5].qa.verdict, "passed");
});
test("discussion and revision reuse a session, preserve anchors and skip identical body", async () => {
  const f = await s.api("flows", {
    title: "Thread persistence",
    type: "feature",
  });
  const p = "flows/" + f.id;
  await s.api(p + "/version", {
    body: "Unique sentence for context transfer",
    base: 0,
  });
  const c = await s.api(p + "/comment", {
    n: 1,
    start: 0,
    end: 6,
    quote: "Unique",
    text: "Reply here",
  });
  const h = await s.api(p + "/handoff", {
    n: 1,
    target: "B",
    next: "Clarify selected phrase",
  });
  const handoff = h.handoffs[0].id;
  await s.api(p + "/run", {
    handoff,
    kind: "comment",
    parent: c.comments[0].id,
  });
  await waitFor(p, (x) => x.runs[0]?.state === "done");
  await s.api(p + "/run", { handoff, kind: "revision" });
  const done = await waitFor(
    p,
    (x) => x.runs.length === 2 && x.runs[1].state === "done",
  );
  assert.equal(done.runs[0].session, done.runs[1].session);
  assert.equal(done.runs[1].matched, true);
  assert.ok(
    !done.runs[1].sent.includes("Unique sentence for context transfer"),
  );
  assert.equal(done.versions.length, 2);
  assert.equal(done.comments[1].parent, done.comments[0].id);
});

test("verifying a draft retains the design stage and does not manufacture approval", async () => {
  const f = await s.api("flows", { title: "Draft checks", type: "feature" });
  const path = "flows/" + f.id;
  await s.api(path + "/version", { body: "Review this proposal", base: 0 });
  const h = await s.api(path + "/handoff", {
    n: 1,
    target: "Codex",
    next: "Check the draft",
  });
  await s.api(path + "/run", { kind: "verify", handoff: h.handoffs[0].id });
  const done = await waitFor(path, (x) => x.runs[0]?.state === "done");
  assert.equal(done.approved, null);
  assert.equal(done.stage, 1);
});

test("Linear exports retain their source and deduplicate by verified issue URL", async () => {
  const snapshot = {
    id: "ENG-17",
    title: "A saved issue",
    status: "Todo",
    description: "Keep the selected value after refresh.",
    url: "https://linear.app/team/issue/ENG-17/selection",
  };
  const f = await s.api("flows", { type: "bug", snapshot });
  assert.equal(f.issue, snapshot.id);
  assert.equal(f.url, snapshot.url);
  assert.equal(f.versions[0].body, snapshot.description);
  assert.equal(f.events[0].actor, "Linear export");
  assert.equal((await s.api("flows", { type: "bug", snapshot })).id, f.id);
  assert.equal(
    (await s.request("flows", { snapshot: { ...snapshot, id: "ENG-18" } }))
      .status,
    400,
  );
});

test("a full screenshot survives a browser exit error while a truncated screenshot is rejected", async () => {
  const f = await s.api("flows", { type: "bug", title: "Chrome capture" });
  const path = "flows/" + f.id + "/capture";
  const params = {
    url: "http://127.0.0.1:12345/preview",
    build: "test",
    name: "Baseline",
  };
  const complete = await s.api(path, params);
  assert.equal(complete.evidence.length, 1);
  assert.equal(complete.previewURL, params.url);
  assert.ok(
    (
      await s.request(path, {
        ...params,
        url: "http://127.0.0.1:12345/partial",
      })
    ).status >= 400,
  );
  assert.equal((await s.api("flows/" + f.id)).evidence.length, 1);
});
