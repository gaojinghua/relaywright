import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { makeFlow, openStore, version, handoff } from "../app/store.mjs";
import { rankProfiles, prepareBug } from "../app/routing.mjs";
import { queueContinuation, isQuotaFailure } from "../app/continuation.mjs";
import { codexReceipt, readVerdict } from "../app/codex-receipt.mjs";
const temp = () => {
  const dir = process.env.WORKBENCH_TEST_DIR || tmpdir();
  mkdirSync(dir, { recursive: true });
  return mkdtempSync(join(dir, "relaywright-routing-"));
};
const row = (account, five, week = 30) => ({
  account,
  five: { used: five, reset: "2030-03-02T00:00:00Z" },
  week: { used: week, reset: "2030-03-05T00:00:00Z" },
});
test("routing uses verified capacity and an existing free session", () => {
  const f = makeFlow({ title: "Routing", type: "bug" });
  f.runs.push({ account: "C", state: "done", session: "previous" });
  assert.equal(
    rankProfiles(f, [f], [row("A", 5, 100), row("B", 5), row("C", 50)])[0]
      .account,
    "C",
  );
  assert.equal(
    rankProfiles(f, [f], [row("A", 0, 100), row("B", 100), row("C", 80)])[0]
      .account,
    "C",
  );
});
test("one action pins an issue, applies the coding policy and prevents parallel duplicates", () => {
  const db = openStore(temp()),
    f = makeFlow({ title: "Bug", type: "bug" });
  version(f, { body: "Reproduce and fix the issue" });
  db.save(f);
  const x = prepareBug(db, f.id, [row("A", 30)], "en");
  assert.equal(x.jobs.length, 1);
  assert.equal(x.jobs[0].input.model, "opus-high");
  assert.equal(x.jobs[0].input.allowTransfer, true);
  assert.throws(() => prepareBug(db, f.id, [row("A", 30)], "en"));
});
for (const allowTransfer of [false, true])
  test(
    "rate-limit checkpoint respects cross-account consent " + allowTransfer,
    () => {
      const db = openStore(temp()),
        f = makeFlow({ title: "Interrupted repair", type: "bug" });
      version(f, { body: "Minimal case specification" });
      const h = handoff(f, 1, "B", "Fix the second line");
      const run = {
        id: "r1",
        session: "s1",
        account: "B",
        kind: "code",
        model: "opus-high",
        handoff: h.id,
        state: "running",
      };
      f.runs.push(run);
      db.save(f);
      const result = queueContinuation(
        db,
        f.id,
        run,
        { allowTransfer },
        {
          matched: true,
          operations: [
            { tool: "Edit", file: "example.js", status: "completed" },
            { tool: "Read", file: "readme", status: "completed" },
          ],
        },
        [row("B", 100), row("C", 10)],
      );
      assert.equal(result.jobs[0].account, allowTransfer ? "C" : "B");
      assert.equal(result.runs[0].state, "limited");
      const packet = result.handoffs.at(-1).packet;
      assert.equal(packet.artifact.hash, h.packet.artifact.hash);
      assert.deepEqual(
        packet.checkpoint.files.map((x) => x.file),
        ["example.js"],
      );
      assert.equal(result.handoffs[0].packet.target, "B");
    },
  );
test("quota errors are distinguished from ordinary work failures", () => {
  assert.ok(
    isQuotaFailure({ provider: { is_error: true, error: "rate_limit_error" } }),
  );
  assert.ok(
    isQuotaFailure(new Error("You've hit your session limit · resets later")),
  );
  assert.ok(!isQuotaFailure(new Error("source file not found")));
});
test("Codex receipt compares only dispatched user text, counts images and takes the final answer", () => {
  const root = temp(),
    ts = Date.UTC(2026, 0, 1, 23),
    prefix = ts.toString(16).padStart(12, "0"),
    id = prefix.slice(0, 8) + "-" + prefix.slice(8) + "-7000-a000-000000000001",
    dir = join(root, "2026/01/02");
  mkdirSync(dir, { recursive: true });
  const message = (role, phase, type, text) => ({
    type: "response_item",
    payload: { type: "message", role, phase, content: [{ type, text }] },
  });
  const sent = message("user", null, "input_text", "pinned task");
  sent.payload.content.unshift({ type: "input_image" });
  const answer = JSON.stringify({
    verdict: "passed",
    summary: "ok",
    checks: ["done"],
    followUp: "",
  });
  writeFileSync(
    join(dir, "rollout-" + id + ".jsonl"),
    [
      message("user", null, "input_text", "unrelated"),
      sent,
      message("assistant", "commentary", "output_text", "Checking"),
      message("assistant", "final_answer", "output_text", answer),
    ]
      .map((x) => JSON.stringify(x))
      .join("\n"),
  );
  const receipt = codexReceipt(id, "pinned task", root);
  assert.equal(receipt.matched, true);
  assert.equal(receipt.attachments, 1);
  assert.equal(readVerdict(receipt.transcriptOutput).verdict, "passed");
  assert.equal(codexReceipt(id, "different task", root).received, null);
});
