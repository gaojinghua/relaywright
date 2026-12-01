// Line diff for version comparison: linear-space Myers with an edit-distance cap.
const MAX_COST = 4096;

function splitLines(text) {
  return text.match(/[^\n]*\n|[^\n]+/g) ?? [];
}

// Finds a middle snake of a[aLo..aHi) vs b[bLo..bHi) as [x0, y0, x1, y1, exact].
// When the cap is hit, returns the furthest point either search reached instead.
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
        return [x0, y0, x, y, true];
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
        return [n - x, m - y, n - x0, m - y0, true];
    }
  }
  // Prefer the most progress, then the point closest to the n:m diagonal.
  let best = null,
    bestGain = -1,
    bestSkew = Infinity;
  const consider = (x, y, gain) => {
    if (x < 0 || y < 0 || x > n || y > m) return;
    const skew = Math.abs(x * m - y * n);
    if (gain > bestGain || (gain === bestGain && skew < bestSkew))
      (best = [x, y, x, y, false]), (bestGain = gain), (bestSkew = skew);
  };
  for (let k = -limit; k <= limit; k += 2) {
    const x = vf[o + k],
      u = vb[o + k];
    consider(x, x - k, x + x - k);
    consider(n - u, m - (u - k), u + u - k);
  }
  return best;
}

// Anchor lines for a region the search gave up on: lines unique to both sides,
// else lines repeated equally often on both sides, paired in order. Returns
// null when the sides share no line at all.
function anchors(a, aLo, aHi, b, bLo, bHi) {
  const seen = new Map();
  for (let i = aLo; i < aHi; i++) {
    const e = seen.get(a[i]);
    if (e) e[0]++;
    else seen.set(a[i], [1, 0, []]);
  }
  let shared = false;
  for (let j = bLo; j < bHi; j++) {
    const e = seen.get(b[j]);
    if (e) e[1]++, e[2].push(j), (shared = true);
  }
  if (!shared) return null;
  for (const unique of [true, false]) {
    const pairs = [],
      used = new Map();
    for (let i = aLo; i < aHi; i++) {
      const [ca, cb, js] = seen.get(a[i]);
      if (ca !== cb || (unique && ca !== 1)) continue;
      const k = used.get(a[i]) ?? 0;
      used.set(a[i], k + 1);
      pairs.push([i, js[k]]);
    }
    if (pairs.length) return increasing(pairs);
  }
  return [];
}

// Longest chain of pairs increasing on both sides; pairs arrive sorted by i.
function increasing(pairs) {
  const tails = [],
    prev = new Int32Array(pairs.length);
  for (let p = 0; p < pairs.length; p++) {
    let lo = 0,
      hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]][1] < pairs[p][1]) lo = mid + 1;
      else hi = mid;
    }
    prev[p] = lo ? tails[lo - 1] : -1;
    tails[lo] = p;
  }
  const chain = [];
  for (let p = tails.length ? tails[tails.length - 1] : -1; p >= 0; p = prev[p])
    chain.push(pairs[p]);
  return chain.reverse();
}

function walk(a, aLo, aHi, b, bLo, bHi, out) {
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
  const snake =
    aLo < aHi && bLo < bHi ? middleSnake(a, aLo, aHi, b, bLo, bHi) : null;
  const pairs = snake && !snake[4] ? anchors(a, aLo, aHi, b, bLo, bHi) : null;
  if (snake?.[4]) {
    const [x0, y0, x1, y1] = snake;
    walk(a, aLo, aLo + x0, b, bLo, bLo + y0, out);
    if (x1 > x0) out.push(["equal", aLo + x0, aLo + x1]);
    walk(a, aLo + x1, aHi, b, bLo + y1, bHi, out);
  } else if (pairs?.length) {
    // Search hit the cap: split on anchor lines instead.
    let x = aLo,
      y = bLo;
    for (const [i, j] of pairs) {
      walk(a, x, i, b, y, j, out);
      out.push(["equal", i, i + 1]);
      x = i + 1;
      y = j + 1;
    }
    walk(a, x, aHi, b, y, bHi, out);
  } else if (
    pairs &&
    snake[0] + snake[1] > 0 &&
    snake[0] + snake[1] < aHi - aLo + bHi - bLo
  ) {
    // Shared lines but no anchors: split where the capped search got furthest.
    const [x, y] = snake;
    walk(a, aLo, aLo + x, b, bLo, bLo + y, out);
    walk(a, aLo + x, aHi, b, bLo + y, bHi, out);
  } else {
    if (aLo < aHi) out.push(["delete", aLo, aHi]);
    if (bLo < bHi) out.push(["insert", bLo, bHi]);
  }
  if (post) out.push(["equal", aHi, aHi + post]);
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
  walk(a, 0, a.length, b, 0, b.length, ops);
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
