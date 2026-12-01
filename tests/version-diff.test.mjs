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
