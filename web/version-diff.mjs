// Line diff for version comparison: linear-space Myers with an edit-distance cap.
const MAX_COST = 4096;

function splitLines(text) {
  return text.match(/[^\n]*\n|[^\n]+/g) ?? [];
}

// Finds a middle snake of a[aLo..aHi) vs b[bLo..bHi); null when the cap is hit.
function middleSnake(a, aLo, aHi, b, bLo, bHi) {
  const n = aHi - aLo,
    m = bHi - bLo,
    delta = n - m,
    odd = (delta & 1) !== 0,
    limit = Math.min(Math.ceil((n + m) / 2), MAX_COST),
    o = limit + 1,
    vf = new Int32Array(2 * limit + 3),
    vb = new Int32Array(2 * limit + 3);
  for (let d = 0; d <= limit; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && vf[o + k - 1] < vf[o + k + 1])
          ? vf[o + k + 1]
          : vf[o + k - 1] + 1;
      let y = x - k;
      const x0 = x,
        y0 = y;
      while (x < n && y < m && a[aLo + x] === b[bLo + y]) x++, y++;
      vf[o + k] = x;
      const kb = delta - k;
      if (odd && kb >= -(d - 1) && kb <= d - 1 && x + vb[o + kb] >= n)
        return [x0, y0, x, y];
    }
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && vb[o + k - 1] < vb[o + k + 1])
          ? vb[o + k + 1]
          : vb[o + k - 1] + 1;
      let y = x - k;
      const x0 = x,
        y0 = y;
      while (x < n && y < m && a[aHi - 1 - x] === b[bHi - 1 - y]) x++, y++;
      vb[o + k] = x;
      const kf = delta - k;
      if (!odd && kf >= -d && kf <= d && x + vf[o + kf] >= n)
        return [n - x, m - y, n - x0, m - y0];
    }
  }
  return null;
}

// Prefix-doubling suffix array over s, whose values lie in [0, alpha).
function suffixArray(s, alpha) {
  const n = s.length,
    sa = new Int32Array(n),
    cnt = new Int32Array(Math.max(alpha, n) + 1);
  let rank = new Int32Array(n),
    tmp = new Int32Array(n);
  for (let i = 0; i < n; i++) cnt[s[i]]++;
  for (let c = 1; c < alpha; c++) cnt[c] += cnt[c - 1];
  for (let i = n - 1; i >= 0; i--) sa[--cnt[s[i]]] = i;
  let classes = 1;
  for (let r = 1; r < n; r++) {
    if (s[sa[r]] !== s[sa[r - 1]]) classes++;
    rank[sa[r]] = classes - 1;
  }
  for (let k = 1; classes < n; k <<= 1) {
    let p = 0;
    for (let i = Math.max(0, n - k); i < n; i++) tmp[p++] = i;
    for (let r = 0; r < n; r++) if (sa[r] >= k) tmp[p++] = sa[r] - k;
    cnt.fill(0, 0, classes);
    for (let i = 0; i < n; i++) cnt[rank[i]]++;
    for (let c = 1; c < classes; c++) cnt[c] += cnt[c - 1];
    for (let r = n - 1; r >= 0; r--) sa[--cnt[rank[tmp[r]]]] = tmp[r];
    tmp[sa[0]] = 0;
    classes = 1;
    for (let r = 1; r < n; r++) {
      const cur = sa[r],
        prev = sa[r - 1];
      if (
        rank[cur] !== rank[prev] ||
        (cur + k < n ? rank[cur + k] : -1) !==
          (prev + k < n ? rank[prev + k] : -1)
      )
        classes++;
      tmp[cur] = classes - 1;
    }
    [rank, tmp] = [tmp, rank];
  }
  // Kasai: lcp[r] is the common prefix length of suffixes sa[r - 1] and sa[r].
  const lcp = tmp.fill(0);
  for (let i = 0, h = 0; i < n; i++) {
    if (rank[i] === 0) {
      h = 0;
      continue;
    }
    const j = sa[rank[i] - 1];
    while (i + h < n && j + h < n && s[i + h] === s[j + h]) h++;
    lcp[rank[i]] = h;
    if (h) h--;
  }
  return [sa, lcp];
}

// Longest run of lines shared by a[aLo..aHi) and b[bLo..bHi), at any offsets,
// as [i, j, length]; among equal lengths, the one nearest both centres.
// Null when the ranges share no line.
function longestBlock(a, aLo, aHi, b, bLo, bHi) {
  const n = aHi - aLo,
    m = bHi - bLo,
    s = new Int32Array(n + m + 1),
    dense = new Map(),
    code = (v) => {
      let c = dense.get(v);
      if (c === undefined) dense.set(v, (c = dense.size));
      return c;
    };
  for (let i = 0; i < n; i++) s[i] = code(a[aLo + i]);
  const fromA = dense.size;
  let shared = false;
  for (let j = 0; j < m; j++)
    if ((s[n + 1 + j] = code(b[bLo + j])) < fromA) shared = true;
  if (!shared) return null;
  s[n] = dense.size; // unique separator
  const [sa, lcp] = suffixArray(s, dense.size + 1),
    total = s.length;
  let len = 0;
  for (let r = 1; r < total; r++)
    if (lcp[r] > len && sa[r] < n !== sa[r - 1] < n) len = lcp[r];
  let best = null,
    bestScore = Infinity;
  for (let lo = 0, hi; lo < total; lo = hi + 1) {
    for (hi = lo; hi + 1 < total && lcp[hi + 1] >= len; ) hi++;
    let i = -1,
      j = -1;
    for (let r = lo; r <= hi; r++) {
      const p = sa[r];
      if (p < n) {
        if (i < 0 || Math.abs(2 * p + len - n) < Math.abs(2 * i + len - n))
          i = p;
      } else if (p > n) {
        const q = p - n - 1;
        if (j < 0 || Math.abs(2 * q + len - m) < Math.abs(2 * j + len - m))
          j = q;
      }
    }
    if (i < 0 || j < 0) continue;
    const score =
      Math.abs(2 * i + len - n) / n + Math.abs(2 * j + len - m) / m;
    if (score < bestScore) (best = [aLo + i, bLo + j, len]), (bestScore = score);
  }
  return best;
}

// Emits ["equal" | "delete" | "insert", lo, hi] ops in order; an explicit
// stack keeps deep splits off the call stack.
function walk(a, b, out) {
  const stack = [[0, a.length, 0, b.length]];
  while (stack.length) {
    const item = stack.pop();
    if (typeof item[0] === "string") {
      out.push(item);
      continue;
    }
    let [aLo, aHi, bLo, bHi] = item;
    let pre = 0;
    while (aLo + pre < aHi && bLo + pre < bHi && a[aLo + pre] === b[bLo + pre])
      pre++;
    if (pre) out.push(["equal", aLo, aLo + pre]);
    aLo += pre;
    bLo += pre;
    let post = 0;
    while (
      aHi - post > aLo &&
      bHi - post > bLo &&
      a[aHi - 1 - post] === b[bHi - 1 - post]
    )
      post++;
    aHi -= post;
    bHi -= post;
    if (post) stack.push(["equal", aHi, aHi + post]);
    const snake =
      aLo < aHi && bLo < bHi ? middleSnake(a, aLo, aHi, b, bLo, bHi) : null;
    if (snake) {
      const [x0, y0, x1, y1] = snake;
      stack.push([aLo + x1, aHi, bLo + y1, bHi]);
      if (x1 > x0) stack.push(["equal", aLo + x0, aLo + x1]);
      stack.push([aLo, aLo + x0, bLo, bLo + y0]);
      continue;
    }
    // Search hit the cap: split around the longest shared block instead.
    const block =
      aLo < aHi && bLo < bHi ? longestBlock(a, aLo, aHi, b, bLo, bHi) : null;
    if (block) {
      const [i, j, len] = block;
      stack.push(
        [i + len, aHi, j + len, bHi],
        ["equal", i, i + len],
        [aLo, i, bLo, j],
      );
      continue;
    }
    if (aLo < aHi) out.push(["delete", aLo, aHi]);
    if (bLo < bHi) out.push(["insert", bLo, bHi]);
  }
}

export function diffLines(before, after) {
  const left = splitLines(String(before ?? "")),
    right = splitLines(String(after ?? "")),
    ids = new Map(),
    id = (line) => {
      if (!ids.has(line)) ids.set(line, ids.size);
      return ids.get(line);
    },
    a = Int32Array.from(left, id),
    b = Int32Array.from(right, id),
    ops = [];
  walk(a, b, ops);
  // Merge into equal runs separated by one delete run then one insert run.
  const runs = [];
  let del = "",
    ins = "";
  const flush = () => {
    if (del) runs.push({ kind: "delete", text: del });
    if (ins) runs.push({ kind: "insert", text: ins });
    del = ins = "";
  };
  for (const [kind, lo, hi] of ops) {
    if (kind === "delete") del += left.slice(lo, hi).join("");
    else if (kind === "insert") ins += right.slice(lo, hi).join("");
    else {
      flush();
      const text = left.slice(lo, hi).join(""),
        last = runs[runs.length - 1];
      if (last?.kind === "equal") last.text += text;
      else runs.push({ kind: "equal", text });
    }
  }
  flush();
  return runs;
}
