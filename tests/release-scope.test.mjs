import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Modules read the workbench location on import.
const base = process.env.WORKBENCH_TEST_DIR || tmpdir();
mkdirSync(base, { recursive: true });
const scratch = mkdtempSync(join(base, "relaywright-scope-"));
process.env.WORKBENCH_DATA = join(scratch, "data");
process.env.WORKBENCH_PROJECT_ROOT = join(scratch, "project");
const { deliveryStages, releasePR } = await import("../app/delivery.mjs");

const head = "1".repeat(40),
  merge = "2".repeat(40);
const link = (number) => ({
  repository: "demo/example",
  number,
  url: "https://github.com/demo/example/pull/" + number,
});
const pr = (number, extra = {}) => ({
  number,
  url: link(number).url,
  title: "Fixture",
  state: "OPEN",
  draft: false,
  head,
  base: "main",
  merge: null,
  checks: [],
  checkSummary: "passed",
  ...extra,
});
const flow = (receipts, versions = [], approved = null) => ({
  id: "flow",
  type: "bug",
  evidence: [],
  versions,
  approved,
  delivery: { receipts },
});
const step = (list, key) => list.find((s) => s.key === key);

test("a newer commit is never releasable, even with an approved release scope", () => {
  const target = {
    sourceSha: "3".repeat(40),
    digest: "sha256:" + "4".repeat(64),
    configRevision: "5".repeat(40),
    apps: ["service"],
  };
  const scope = { repository: "demo/example", pr: 7, merge, target };
  const version = {
    n: 1,
    format: "markdown",
    body: "```relaywright-release\n" + JSON.stringify(scope) + "\n```",
  };
  const stages = deliveryStages(flow([], [version], 1), {
    link: link(7),
    pr: pr(7, { state: "MERGED", merge }),
    provider: { phase: "ready", summary: "", target, buildURL: "", checks: [] },
    configured: "github.com/demo/example",
  });
  assert.equal(step(stages, "build").code, "other-commit");
  assert.equal(step(stages, "sync").state, "pending");
  assert.equal(step(stages, "sync").target, null);
});

test("review receipts count only for their own repository, PR and head", () => {
  const review = {
    id: "r1",
    action: "review",
    state: "succeeded",
    repository: "demo/example",
    pr: 7,
    head,
  };
  const view = (number, extra) => ({
    link: link(number),
    pr: pr(number, extra),
    configured: null,
  });
  const same = deliveryStages(flow([review]), view(7));
  assert.equal(step(same, "review").code, "reviewed");
  assert.equal(step(same, "merge").state, "ready");

  const other = deliveryStages(flow([review]), view(8));
  assert.equal(step(other, "review").state, "ready");
  assert.equal(step(other, "merge").code, "needs-review");

  const forked = deliveryStages(
    flow([{ ...review, repository: "fork/example" }]),
    view(7),
  );
  assert.equal(step(forked, "merge").code, "needs-review");

  const moved = deliveryStages(
    flow([review]),
    view(7, { head: "9".repeat(40) }),
  );
  assert.equal(step(moved, "merge").code, "needs-review");
});


test("a cumulative release uses a separate approved release PR with its own exact target", () => {
  const origin = link(7), next = link(8);
  const target = {sourceSha:"3".repeat(40), digest:"sha256:"+"4".repeat(64), configRevision:"5".repeat(40), apps:["api"]};
  const scope = { repository: origin.repository, pr: origin.number, merge, target };
  const v = { n: 2, format:"markdown", body:next.url+"\n\n```relaywright-release\n"+JSON.stringify(scope)+"\n```" };
  const f = {...flow([], [v], null), releases:[{kind:"Release candidate PR",source:next.url,revision:target.sourceSha}]};
  assert.equal(releasePR(f, origin), origin);
  assert.equal(releasePR({...f,approved:2,releases:[]},origin), origin);
  const selected = releasePR({...f,approved:2}, origin);
  assert.equal(selected.number, next.number);
  assert.deepEqual(selected.target, target);
  assert.equal(selected.original.number, origin.number);
  assert.equal(releasePR({...f,approved:2,releases:[{...f.releases[0],revision:merge}]}, origin), origin);
});
