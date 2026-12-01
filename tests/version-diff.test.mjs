import test from "node:test";
import assert from "node:assert/strict";
import { diffLines } from "../web/version-diff.mjs";
function verify(before, after) {
  const runs = diffLines(before, after);
  assert.ok(Array.isArray(runs));
  assert.equal(
    runs
      .filter((x) => x.kind !== "insert")
      .map((x) => x.text)
      .join(""),
    before,
  );
  assert.equal(
    runs
      .filter((x) => x.kind !== "delete")
      .map((x) => x.text)
      .join(""),
    after,
  );
  for (const r of runs)
    assert.ok(["equal", "insert", "delete"].includes(r.kind));
  return runs;
}
test("separate changes keep their common middle paragraphs", () => {
  const a = "one\nshared\nalso shared\nlast\n",
    b = "first\nshared\nalso shared\nend\n";
  const runs = verify(a, b);
  assert.ok(
    runs.some(
      (x) => x.kind === "equal" && x.text.includes("shared\nalso shared\n"),
    ),
  );
});
test("source reconstruction preserves whitespace and Unicode", () => {
  for (const [a, b] of [
    ["", ""],
    ["", "\n"],
    ["\n", ""],
    ["a", "a\n"],
    ["a\r\nb\r\n", "a\nb\n"],
    ["🚀\n甲\n乙", "🚀\n丙\n乙"],
    ["duplicate\na\nduplicate", "duplicate\nb\nduplicate"],
  ])
    verify(a, b);
});
test("large mostly different inputs finish without a quadratic allocation", () => {
  const a = Array.from({ length: 5000 }, (_, i) => "left " + i + "\n").join(""),
    b = Array.from({ length: 5000 }, (_, i) => "right " + i + "\n").join("");
  verify(a, b);
});

test("large independent replacements retain a thousand shared lines", () => {
  const lines = (prefix, count) =>
    Array.from({ length: count }, (_, i) => prefix + i + "\n").join("");
  for (const middle of [
    lines("shared ", 1000),
    "repeated paragraph\n".repeat(1000),
  ]) {
    const before = lines("old start ", 2049) + middle + lines("old end ", 2049);
    const after = lines("new start ", 2049) + middle + lines("new end ", 2049);
    assert.equal(
      verify(before, after)
        .filter((run) => run.kind === "equal")
        .map((run) => run.text)
        .join(""),
      middle,
    );
  }
});

test("repeated shared middle survives when its line counts differ", () => {
  const lines = (prefix, count) =>
    Array.from({ length: count }, (_, i) => prefix + i + "\n").join("");
  const middle = "repeated paragraph\n".repeat(1000);
  const before =
    lines("old start ", 2049) +
    middle +
    lines("old end ", 2049) +
    "repeated paragraph\n";
  const after = lines("new start ", 2049) + middle + lines("new end ", 2049);
  assert.equal(
    verify(before, after)
      .filter((run) => run.kind === "equal")
      .map((run) => run.text)
      .join(""),
    middle,
  );
});

test("a moved unique note cannot hide the longer repeated body it crosses", () => {
  const lines = (prefix, n) =>
    Array.from({ length: n }, (_, i) => prefix + i + "\n").join("");
  const middle = lines("clause ", 500).repeat(2);
  const before =
    lines("old prefix ", 2048) + "note\n" + middle + lines("old end ", 2049);
  const after =
    lines("new prefix ", 2049) + middle + "note\n" + lines("new end ", 2048);
  assert.ok(
    verify(before, after).some(
      (run) => run.kind === "equal" && run.text.includes(middle),
    ),
  );
});
test("a shifted repeated block stays shared despite an extra matching line outside it", () => {
  const lines = (prefix, n) =>
    Array.from({ length: n }, (_, i) => prefix + i + "\n").join("");
  const middle = "same clause\n".repeat(1000);
  const before =
    lines("a ", 5000) + middle + lines("b ", 249) + "same clause\n";
  const after = lines("c ", 250) + middle + lines("d ", 5000);
  assert.ok(
    verify(before, after).some(
      (run) => run.kind === "equal" && run.text.includes(middle),
    ),
  );
});
test("two equal-length repeated clause blocks pair in order", () => {
  const lines = (prefix, n) =>
    Array.from({ length: n }, (_, i) => prefix + i + "\n").join("");
  const clauses = lines("clause ", 500);
  // 6,701 lines per side; centre-nearest copies would cross (a#1 with b#2).
  const before =
    lines("a ", 3000) +
    clauses +
    lines("x ", 100) +
    clauses +
    lines("z ", 2601);
  const after =
    lines("b ", 300) + clauses + lines("y ", 100) + clauses + lines("w ", 5301);
  assert.equal(
    verify(before, after)
      .filter((run) => run.kind === "equal")
      .map((run) => run.text)
      .join(""),
    clauses + clauses,
  );
});

test("a long repeated body and its closing keep all 2,002 lines in order", () => {
  const lines = (prefix, n) =>
    Array.from({ length: n }, (_, i) => prefix + i + "\n").join("");
  const body = (n) => "body paragraph\n".repeat(n),
    closing = "Sincerely,\nThe Team\n";
  // 6,102 lines before; the body is split in two by an insertion after.
  const before = lines("a ", 2300) + body(2000) + closing + lines("z ", 1800);
  const after =
    lines("b ", 50) +
    body(1000) +
    lines("x ", 50) +
    body(1000) +
    lines("y ", 50) +
    closing +
    lines("w ", 3950);
  assert.equal(
    verify(before, after)
      .filter((run) => run.kind === "equal")
      .map((run) => run.text)
      .join(""),
    body(2000) + closing,
  );
});

test("disjoint padding cannot reduce the longest common subsequence of repeated paragraphs", () => {
  const wrap = (key, n) =>
    Array.from({ length: n }, (_, i) => key + i + "\n").join("");
  const expectedLines = (a, b) => {
    let row = new Uint32Array(b.length + 1);
    for (const value of a) {
      let corner = 0;
      for (let j = 1; j <= b.length; j++) {
        const old = row[j];
        row[j] = value === b[j - 1] ? corner + 1 : Math.max(row[j - 1], old);
        corner = old;
      }
    }
    return row[b.length];
  };
  let seed = 17;
  const next = () =>
    ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 16) % 6;
  for (let pass = 0; pass < 4; pass++) {
    const a = Array.from({ length: 50 }, () => String(next()));
    const b = Array.from({ length: 50 }, () => String(next()));
    const original =
      wrap("old before ", 2049) +
      a.join("\n") +
      "\n" +
      wrap("old after ", 2049);
    const updated =
      wrap("new before ", 2049) +
      b.join("\n") +
      "\n" +
      wrap("new after ", 2049);
    const actual = verify(original, updated)
      .filter((x) => x.kind === "equal")
      .reduce((n, x) => n + x.text.split("\n").length - 1, 0);
    assert.equal(
      actual,
      expectedLines(a, b),
      "Lines absent from the opposite document cannot affect the optimum",
    );
  }
});

test("insertion-only and deletion-only edits keep every original line", () => {
  const clause = Array.from(
    { length: 1000 },
    (_, i) => "clause " + i + "\n",
  ).join("");
  const old = clause + "end\nbreak\n" + clause + "note\nend\n";
  const longer =
    "note\n".repeat(4095) +
    clause +
    "extra\nend\nbreak\n" +
    clause +
    "new\nnote\nextra\nend\n" +
    "end\n".repeat(4095);
  assert.ok(!verify(old, longer).some((r) => r.kind === "delete"));
  assert.ok(!verify(longer, old).some((r) => r.kind === "insert"));
});
