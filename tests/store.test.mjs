import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  makeFlow,
  openStore,
  version,
  addComment,
  handoff,
  validatePolicy,
  defaultPolicy,
} from "../app/store.mjs";
import { enqueue, blockedUntil, pump } from "../app/queue.mjs";
function fixture() {
  const dir = process.env.WORKBENCH_TEST_DIR || tmpdir();
  mkdirSync(dir, { recursive: true });
  const db = openStore(mkdtempSync(join(dir, "relaywright-test-")));
  const f = makeFlow({ title: "Selection anchoring", type: "bug" });
  version(f, { body: "First line\nTarget line\nLast line", base: 0 });
  db.save(f);
  return { db, f };
}
test("versions compare the expected base and preserve old text", () => {
  const { db, f } = fixture();
  db.change(f.id, (x) => version(x, { body: "Second", base: 1 }));
  assert.throws(
    () => db.change(f.id, (x) => version(x, { body: "Stale", base: 1 })),
    (e) => e.status === 409,
  );
  assert.equal(db.get(f.id).versions.length, 2);
  assert.ok(db.get(f.id).versions[0].body.includes("Target"));
});
test("handoffs preserve exact versions and unresolved threaded selections", () => {
  const { f } = fixture();
  const c = addComment(f, {
    n: 1,
    start: 11,
    end: 22,
    quote: "Target line",
    text: "Please clarify",
  });
  addComment(f, { n: 1, parent: c.id, text: "In progress" });
  assert.throws(() =>
    addComment(f, { n: 1, start: 0, end: 4, quote: "fake", text: "note" }),
  );
  const h = handoff(f, 1, "B", "Check the selected text");
  c.resolved = true;
  version(f, { base: 1, body: "Replacement" });
  assert.equal(h.packet.comments.length, 2);
  assert.equal(h.packet.artifact.version, 1);
  assert.equal(handoff(f, 1, "C", "Review again").packet.comments.length, 0);
});
test("model defaults and fallback must be allowed", () => {
  assert.equal(validatePolicy(defaultPolicy).speed, "standard");
  assert.throws(() =>
    validatePolicy({ ...defaultPolicy, allowed: ["opus-high"] }),
  );
  assert.throws(() => validatePolicy({ ...defaultPolicy, speed: "fast" }));
});
test("an exhausted week blocks a fresh five-hour window", () => {
  assert.ok(
    blockedUntil({
      five: { used: 0 },
      week: { used: 100, reset: "2030-01-01T01:00:00Z" },
    }).at,
  );
  assert.ok(
    blockedUntil({ error: "offline", five: { used: 0 }, week: { used: 0 } }),
  );
  assert.equal(blockedUntil({ five: { used: 10 }, week: { used: 20 } }), null);
});
test("recovery dispatches a pinned job once after an official reset", async () => {
  const { db, f } = fixture();
  const h = handoff(f, 1, "B", "Implement");
  db.save(f);
  const input = { kind: "code", handoff: h.id, model: "opus-high" };
  enqueue(db, f.id, input);
  assert.throws(() => enqueue(db, f.id, input));
  const calls = [];
  const send = (id, b) => {
    calls.push(b);
    return "run-a";
  };
  await pump(
    db,
    async () => [
      {
        account: "B",
        five: { used: 100, reset: "2030-01-01T00:00:00Z" },
        week: { used: 22 },
      },
    ],
    send,
  );
  assert.equal(calls.length, 0);
  db.change(f.id, (x) => (x.jobs[0].nextCheck = null));
  const q = async () => [
    { account: "B", five: { used: 0 }, week: { used: 22 } },
  ];
  await pump(db, q, send);
  await pump(db, q, send);
  assert.equal(calls.length, 1);
  assert.equal(db.get(f.id).jobs[0].state, "dispatched");
});
