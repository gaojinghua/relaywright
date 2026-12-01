// Line diff for version comparison. Always returns a maximum-length common
// subsequence: linear-space Myers while the edit distance is cheap, otherwise
// Hirschberg splits driven by bit-parallel LCS rows.
const MAX_COST = 4096;
const MASK_CACHE = 16;

function splitLines(text) {
  return text.match(/[^\n]*\n|[^\n]+/g) ?? [];
}

// Finds a middle snake of a[aLo..aHi) vs b[bLo..bHi) on a shortest edit path;
// null when it lies beyond cap.
function middleSnake(a, aLo, aHi, b, bLo, bHi, cap) {
  const n = aHi - aLo,
    m = bHi - bLo,
    delta = n - m,
    odd = (delta & 1) !== 0,
    limit = Math.min(Math.ceil((n + m) / 2), cap),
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

// Whether x[xLo..xHi) is a subsequence of y[yLo..yHi).
function isSubsequence(x, xLo, xHi, y, yLo, yHi) {
  for (let i = xLo, j = yLo; i < xHi; i++, j++) {
    while (j < yHi && y[j] !== x[i]) j++;
    if (j === yHi) return false;
  }
  return true;
}

// Appends a matched run [aStart, bStart, length], extending the previous one
// when they touch.
function match(out, i, j, len) {
  const last = out[out.length - 1];
  if (last && last[0] + last[2] === i && last[1] + last[2] === j)
    last[2] += len;
  else out.push([i, j, len]);
}

// Bit-parallel LCS (Allison-Dix / Hyyro) of a[i0..i1) (stepping by di) against
// b[bLo..bHi), forwards or reversed. Zero bits among the lowest r bits of the
// result count LCS with the first r lines of b in that orientation.
function lcsBits(a, i0, i1, di, bLo, bHi, reverse, occ) {
  const m = bHi - bLo,
    words = (m + 31) >>> 5,
    v = new Uint32Array(words).fill(0xffffffff),
    tmp = new Uint32Array(words),
    cache = new Map();
  for (let i = i0; i !== i1; i += di) {
    const c = a[i],
      count = occ.count[c];
    if (!count) continue;
    let mask = cache.get(c);
    const own = !mask;
    if (own) {
      mask = tmp;
      for (let j = occ.head[c]; j >= 0; j = occ.next[j]) {
        const p = reverse ? bHi - 1 - j : j - bLo;
        mask[p >>> 5] |= 1 << (p & 31);
      }
      if (count > words && cache.size < MASK_CACHE) cache.set(c, tmp.slice());
    }
    for (let w = 0, carry = 0; w < words; w++) {
      const x = v[w],
        u = (x & mask[w]) >>> 0,
        sum = x + u + carry;
      carry = sum > 0xffffffff ? 1 : 0;
      v[w] = sum | (x & ~u);
    }
    if (own) {
      if (count > words) tmp.fill(0);
      else
        for (let j = occ.head[c]; j >= 0; j = occ.next[j])
          tmp[(reverse ? bHi - 1 - j : j - bLo) >>> 5] = 0;
    }
  }
  return v;
}

const zero = (v, j) => 1 - ((v[j >>> 5] >>> (j & 31)) & 1);

// Hirschberg: split a at its midpoint and b where the prefix LCS of the left
// half plus the suffix LCS of the right half is largest. occ holds reusable
// per-symbol occurrence lists, filled for this b range only while splitting.
function hirschbergSplit(a, aLo, aHi, b, bLo, bHi, occ) {
  for (let j = bHi - 1; j >= bLo; j--) {
    occ.next[j] = occ.head[b[j]];
    occ.head[b[j]] = j;
    occ.count[b[j]]++;
  }
  const mid = aLo + ((aHi - aLo) >> 1),
    m = bHi - bLo,
    vf = lcsBits(a, aLo, mid, 1, bLo, bHi, false, occ),
    vb = lcsBits(a, aHi - 1, mid - 1, -1, bLo, bHi, true, occ);
  for (let j = bLo; j < bHi; j++) {
    occ.head[b[j]] = -1;
    occ.count[b[j]] = 0;
  }
  let front = 0,
    back = 0;
  for (let j = 0; j < m; j++) back += zero(vb, j);
  let best = back,
    split = 0;
  for (let k = 0; k < m; k++) {
    front += zero(vf, k);
    back -= zero(vb, m - 1 - k);
    if (front + back > best) (best = front + back), (split = k + 1);
  }
  return [mid, bLo + split];
}

// Emits matched runs [aStart, bStart, length] of a maximum common subsequence
// in order. Lines between runs are deleted or inserted. An explicit stack
// keeps deep splits off the call stack.
function walk(a, b, alphabet, out) {
  const stack = [[0, a.length, 0, b.length]];
  let occ = null;
  while (stack.length) {
    const item = stack.pop();
    if (item.length === 3) {
      match(out, item[0], item[1], item[2]);
      continue;
    }
    let [aLo, aHi, bLo, bHi] = item;
    let pre = 0;
    while (aLo + pre < aHi && bLo + pre < bHi && a[aLo + pre] === b[bLo + pre])
      pre++;
    if (pre) match(out, aLo, bLo, pre);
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
    if (post) stack.push([aHi, bHi, post]);
    const n = aHi - aLo,
      m = bHi - bLo;
    if (!n || !m) continue;
    // The shorter side is a subsequence of the longer: match it greedily.
    if (n <= m && isSubsequence(a, aLo, aHi, b, bLo, bHi)) {
      for (let i = aLo, j = bLo; i < aHi; i++, j++) {
        while (b[j] !== a[i]) j++;
        match(out, i, j, 1);
      }
      continue;
    }
    if (m < n && isSubsequence(b, bLo, bHi, a, aLo, aHi)) {
      for (let j = bLo, i = aLo; j < bHi; j++, i++) {
        while (a[i] !== b[j]) i++;
        match(out, i, j, 1);
      }
      continue;
    }
    // A single line that is not on the other side matches nothing.
    if (n === 1 || m === 1) continue;
    // Spend at most about as much on Myers as one bit-parallel split costs.
    const cap = Math.max(
        256,
        Math.min(MAX_COST, Math.floor(Math.sqrt((n * m) / 32))),
      ),
      snake = middleSnake(a, aLo, aHi, b, bLo, bHi, cap);
    if (snake) {
      const [x0, y0, x1, y1] = snake;
      stack.push([aLo + x1, aHi, bLo + y1, bHi]);
      if (x1 > x0) stack.push([aLo + x0, bLo + y0, x1 - x0]);
      stack.push([aLo, aLo + x0, bLo, bLo + y0]);
      continue;
    }
    occ ??= {
      head: new Int32Array(alphabet).fill(-1),
      count: new Int32Array(alphabet),
      next: new Int32Array(b.length),
    };
    const [mid, k] = hirschbergSplit(a, aLo, aHi, b, bLo, bHi, occ);
    stack.push([mid, aHi, k, bHi], [aLo, mid, bLo, k]);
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
    b = Int32Array.from(right, id);
  // Lines absent from the other side can never match, so dropping them keeps
  // every common subsequence intact while shrinking the edit distance.
  const inA = new Uint8Array(ids.size),
    inB = new Uint8Array(ids.size);
  for (const v of a) inA[v] = 1;
  for (const v of b) inB[v] = 1;
  const keep = (seq, other) => {
    const at = [];
    for (let i = 0; i < seq.length; i++) if (other[seq[i]]) at.push(i);
    return Int32Array.from(at);
  };
  const ai = keep(a, inB),
    bi = keep(b, inA),
    matched = [];
  walk(
    Int32Array.from(ai, (i) => a[i]),
    Int32Array.from(bi, (j) => b[j]),
    ids.size,
    matched,
  );
  // Merge into equal runs separated by one delete run then one insert run.
  const runs = [],
    emit = (kind, text) => {
      const last = runs[runs.length - 1];
      if (last?.kind === kind) last.text += text;
      else runs.push({ kind, text });
    };
  let x = 0,
    y = 0;
  const gap = (i, j) => {
    if (i > x) emit("delete", left.slice(x, i).join(""));
    if (j > y) emit("insert", right.slice(y, j).join(""));
  };
  for (const [s, t, len] of matched)
    for (let k = 0; k < len; k++) {
      const i = ai[s + k],
        j = bi[t + k];
      gap(i, j);
      emit("equal", left[i]);
      x = i + 1;
      y = j + 1;
    }
  gap(left.length, right.length);
  return runs;
}
