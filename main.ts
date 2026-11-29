// Two-phase (Kociemba) Rubik's Cube solver — golf round.
//
// Fresh implementation of Herbert Kociemba's two-phase algorithm: phase 1
// drives the cube into the subgroup H = <U, D, R2, L2, F2, B2> (corner twist,
// edge flip and UD-slice coordinates), phase 2 solves inside H (corner and
// UD-edge permutation coordinates plus the slice permutation). All pruning
// tables are generated at runtime with a queue BFS; nothing is shipped.
//
// How this round differs from the live entry: much larger fixed node
// budgets (6M phase-1 + 2.4M phase-2 nodes per cube instead of ~3M + ~0.5M)
// and many more phase-1 candidates (up to 800 per cube, streamed). Candidates
// are finished with a phase-2 search AS THEY ARE FOUND, with a per-candidate
// node cap so one bad candidate cannot eat the pool, and the shortest total
// is kept; candidates are deduplicated by their phase-2 state. Two lessons
// baked in: the pruning tables only give a weak lower bound for the phase-1
// depth (7-8 vs a true 10-12), so the search walks d1 upward from that bound
// and counts only depths that actually yield candidates; and the first
// candidates in DFS order are often bad (their phase-2 finish is too long),
// so the search must try hundreds of them, not just the first few dozen.
//
// Determinism: every cutoff is a fixed node count. No wall clock, no random
// numbers, no environment-dependent input. Two runs write identical bytes.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ cubies
// Facelet order U R F D L B (Kociemba). Corner cubies URF UFL ULB UBR DFR
// DLF DBL DRB (0..7); edge cubies UR UF UL UB DR DF DL DB FR FL BL BR (0..11).

const FACES = 'URFDLB';

// The six clockwise quarter turns as cubie permutations + orientation deltas.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

const faceIdx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [faceIdx('U', 9), faceIdx('R', 1), faceIdx('F', 3)],
  [faceIdx('U', 7), faceIdx('F', 1), faceIdx('L', 3)],
  [faceIdx('U', 1), faceIdx('L', 1), faceIdx('B', 3)],
  [faceIdx('U', 3), faceIdx('B', 1), faceIdx('R', 3)],
  [faceIdx('D', 3), faceIdx('F', 9), faceIdx('R', 7)],
  [faceIdx('D', 1), faceIdx('L', 9), faceIdx('F', 7)],
  [faceIdx('D', 7), faceIdx('B', 9), faceIdx('L', 7)],
  [faceIdx('D', 9), faceIdx('R', 9), faceIdx('B', 7)],
];
const EDGE_FACELET = [
  [faceIdx('U', 6), faceIdx('R', 2)],
  [faceIdx('U', 8), faceIdx('F', 2)],
  [faceIdx('U', 4), faceIdx('L', 2)],
  [faceIdx('U', 2), faceIdx('B', 2)],
  [faceIdx('D', 6), faceIdx('R', 8)],
  [faceIdx('D', 2), faceIdx('F', 8)],
  [faceIdx('D', 4), faceIdx('L', 8)],
  [faceIdx('D', 8), faceIdx('B', 8)],
  [faceIdx('F', 6), faceIdx('R', 4)],
  [faceIdx('F', 4), faceIdx('L', 6)],
  [faceIdx('B', 6), faceIdx('L', 4)],
  [faceIdx('B', 4), faceIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

class Cube {
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() {
    const c = new Cube();
    c.cp = this.cp.slice(); c.co = this.co.slice();
    c.ep = this.ep.slice(); c.eo = this.eo.slice();
    return c;
  }
  mulC(m) {
    const cp = new Array(8), co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp; this.co = co;
  }
  mulE(m) {
    const ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep; this.eo = eo;
  }
  // Move number m = face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
  turn(m) {
    const f = BASIC[(m / 3) | 0];
    for (let k = 0; k <= (m % 3); k++) { this.mulC(f); this.mulE(f); }
    return this;
  }
  apply(moves) {
    for (const m of moves) this.turn(m);
    return this;
  }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  static fromFacelets(s) {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j; c.co[i] = ori;
    }
    const seenE = new Set();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j; c.eo[i] = o;
    }
    return c;
  }
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ------------------------------------------------------------------ combinatorics
const cnk = (n, k) => {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
};
const fact = (n) => {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};
const rotL = (a, l, r) => {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
};
const rotR = (a, l, r) => {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
};

// Ranking of a subset of cubies: index = combination * (n+1)! + permutation
// (Lehmer code). `fromEnd` ranks combinations from the far end of the array,
// which is what makes the FRtoBR coordinate's "home" combination rank 0.
function permCoord(corners, start, end, fromEnd = false) {
  const n = end - start;
  const maxB = fact(n + 1);
  const maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array(n + 1).fill(0);
  return {
    set(cube, index) {
      for (let i = 0; i <= n; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = cube[name];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= n; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) { rotR(our, 0, j); k--; }
      }
      let x = n;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const c = cnk(maxAll - j, x + 1);
          if (a - c >= 0) { perm[j] = our[n - x]; a -= c; x--; }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const c = cnk(j, x + 1);
          if (a - c >= 0) { perm[j] = our[x]; a -= c; x--; }
        }
      }
      return cube;
    },
    get(cube) {
      const perm = cube[name];
      for (let i = 0; i <= n; i++) our[i] = -1;
      let a = 0, b = 0, x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) {
            a += cnk(maxAll - j, x + 1);
            our[n - x] = perm[j];
            x++;
          }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) {
            a += cnk(j, x + 1);
            our[x] = perm[j];
            x++;
          }
        }
      }
      for (let j = n; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) { rotL(our, 0, j); k++; }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

const twistCoord = {
  get(c) {
    let v = 0;
    for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
    return v;
  },
  set(cube, t) {
    let parity = 0;
    for (let i = 6; i >= 0; i--) {
      const o = t % 3;
      t = (t / 3) | 0;
      cube.co[i] = o;
      parity += o;
    }
    cube.co[7] = (3 - (parity % 3)) % 3;
    return cube;
  },
};
const flipCoord = {
  get(c) {
    let v = 0;
    for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
    return v;
  },
  set(cube, f) {
    let parity = 0;
    for (let i = 10; i >= 0; i--) {
      const o = f % 2;
      f = (f / 2) | 0;
      cube.eo[i] = o;
      parity += o;
    }
    cube.eo[11] = (2 - (parity % 2)) % 2;
    return cube;
  },
};

const frtobrCoord = permCoord(false, 8, 11, true); // 11880; slice = /24, slice perm = %24
const urftodlfCoord = permCoord(true, 0, 5);        // 20160
const urtodfCoord = permCoord(false, 0, 5);         // 20160 inside H

const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

// ------------------------------------------------------------------ tables
const N_TWIST = 2187, N_FLIP = 2048, N_FRTOBR = 11880, N_SLICE = 495, N_SLICE2 = 24;
const N_URFTODLF = 20160, N_URTODF = 20160;
const ALL18 = Array.from({ length: 18 }, (_, m) => m);
// Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

let twistTab, flipTab, frtobrTab, urfTab, urtodfTab;
let sliceMove, slicePermMove; // slice (495) and slice-perm (24) transitions
let sliceTwistPr, sliceFlipPr, p2cornPr, p2edgePr;

// Face orders tried by the phase-1 search, one per collection depth.
const ORDERS = [
  [0, 1, 2, 3, 4, 5],
  [0, 3, 1, 4, 2, 5],
  [2, 5, 0, 3, 1, 4],
];
let NEXT1, NEXT2;

function buildMoveTable(coord, size, corners) {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = corners ? 'mulC' : 'mulE';
  for (let i = 0; i < size; i++) {
    coord.set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        cube[apply](BASIC[j]);
        table[i * 18 + j * 3 + k] = coord.get(cube);
      }
      cube[apply](BASIC[j]);
    }
  }
  return table;
}

// Breadth-first pruning table: dist[i] = fewest `moves` to reach 0.
function buildPruning(size, moves, next) {
  const dist = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  dist[0] = 0;
  queue[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const i = queue[head++];
    const d = dist[i] + 1;
    for (let k = 0; k < moves.length; k++) {
      const j = next(i, moves[k]);
      if (dist[j] < 0) { dist[j] = d; queue[tail++] = j; }
    }
  }
  return dist;
}

function buildTables() {
  twistTab = buildMoveTable(twistCoord, N_TWIST, true);
  flipTab = buildMoveTable(flipCoord, N_FLIP, false);
  frtobrTab = buildMoveTable(frtobrCoord, N_FRTOBR, false);
  urfTab = buildMoveTable(urftodlfCoord, N_URFTODLF, true);
  urtodfTab = buildMoveTable(urtodfCoord, N_URTODF, false);

  // Slice transition depends only on the slice, not on the slice permutation:
  // take the representative with permutation 0.
  sliceMove = new Int16Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) {
    for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = (frtobrTab[(s * 24) * 18 + m] / 24) | 0;
  }
  // Slice-permutation transition inside H (slice combination stays "home").
  slicePermMove = new Int16Array(N_SLICE2 * 18);
  for (let p = 0; p < N_SLICE2; p++) {
    for (let m = 0; m < 18; m++) slicePermMove[p * 18 + m] = frtobrTab[p * 18 + m];
  }

  sliceTwistPr = buildPruning(N_SLICE * N_TWIST, ALL18, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return twistTab[twist * 18 + m] * N_SLICE + sliceMove[slice * 18 + m];
  });
  sliceFlipPr = buildPruning(N_SLICE * N_FLIP, ALL18, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return flipTab[flip * 18 + m] * N_SLICE + sliceMove[slice * 18 + m];
  });
  const parityFlip = (p, m) => p ^ ((m % 3 === 1) ? 0 : 1);
  p2cornPr = buildPruning(N_SLICE2 * N_URFTODLF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const sp = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (urfTab[c * 18 + m] * N_SLICE2 + slicePermMove[sp * 18 + m]) * 2 + parityFlip(parity, m);
  });
  p2edgePr = buildPruning(N_SLICE2 * N_URTODF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const sp = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (urtodfTab[c * 18 + m] * N_SLICE2 + slicePermMove[sp * 18 + m]) * 2 + parityFlip(parity, m);
  });

  // Moves allowed after a move of face `last` (6 = start): never the same
  // face twice running, and opposite faces only in the order U D, R L, F B.
  const allowed = (last) => (f) => last === 6 || (f !== last && f !== last - 3);
  NEXT1 = ORDERS.map((order) => Array.from({ length: 7 }, (_, last) => {
    const out = [];
    for (const f of order) {
      if (!allowed(last)(f)) continue;
      for (let p = 0; p < 3; p++) out.push(f * 3 + p);
    }
    return out;
  }));
  NEXT2 = Array.from({ length: 7 }, (_, last) =>
    MOVES2.filter((m) => allowed(last)((m / 3) | 0)));
}

const dist1 = (flip, twist, slice) =>
  Math.max(sliceFlipPr[N_SLICE * flip + slice], sliceTwistPr[N_SLICE * twist + slice]);
// Inside H the full FRtoBR coordinate equals the slice permutation (< 24),
// so `frtobr` here is the slice permutation directly.
const dist2 = (urtodf, urftodlf, frtobr, parity) =>
  Math.max(
    p2edgePr[(N_SLICE2 * urtodf + frtobr) * 2 + parity],
    p2cornPr[(N_SLICE2 * urftodlf + frtobr) * 2 + parity],
  );

// ------------------------------------------------------------------ budgets
// Fixed node budgets per cube (deterministic; never the wall clock).
const P1_PER_CUBE = 60000000;
const P2_PER_CUBE = 20000000;
const P2_PER_CAND = 150000; // phase-2 nodes allowed for one candidate
const MAX_CANDS = 10000; // phase-1 candidates tried per cube, across depths
const MAX_CANDS_PER_DEPTH = 3500; // ...at most this many from one depth
const MAX_LEN = 22;

// Stream phase-1 solutions of exactly `depth` moves into H, calling `onFound`
// (a copy of the path) for each one as it is found. Stops when the budget is
// spent, when onFound returns false, or when `maxCands` have been delivered.
// Returns the number delivered.
function streamP1(cube, depth, variant, budget, maxCands, onFound) {
  const flip0 = flipCoord.get(cube);
  const twist0 = twistCoord.get(cube);
  const slice0 = (frtobrCoord.get(cube) / 24) | 0;
  const path = new Int8Array(32);
  let delivered = 0;
  let stopped = false;
  const nextLists = NEXT1[variant];
  function dfs(d, togo, flip, twist, slice, last) {
    if (stopped) return;
    if (++budget.spent > budget.limit) { stopped = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (d === 0 || !IN_MOVES2[path[d - 1]])) {
        delivered++;
        if (onFound(Array.from(path.subarray(0, d))) === false) stopped = true;
        if (delivered >= maxCands) stopped = true;
      }
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = nextLists[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[d] = m;
      dfs(d + 1, togo - 1,
        flipTab[flip * 18 + m], twistTab[twist * 18 + m], sliceMove[slice * 18 + m],
        (m / 3) | 0);
      if (stopped) return;
    }
  }
  dfs(0, depth, flip0, twist0, slice0, 6);
  return delivered;
}

// Shortest phase-2 finish for a phase-1 state, or null. `state.frtobr` is the
// slice permutation (< 24); `state.last` the last phase-1 face (6 if none).
function solveP2(state, d1, bestLen, budget) {
  const path = new Int8Array(32);
  let stopped = false;
  function dfs(d, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (stopped) return false;
    if (++budget.spent > budget.limit) { stopped = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[d] = m;
      if (dfs(d + 1, togo - 1,
        urtodfTab[urtodf * 18 + m], urfTab[urftodlf * 18 + m], frtobrTab[frtobr * 18 + m],
        parity ^ ((m % 3 === 1) ? 0 : 1), (m / 3) | 0)) return true;
      if (stopped) return false;
    }
    return false;
  }
  const d2min = dist2(state.urtodf, state.urftodlf, state.frtobr, state.parity);
  for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
    if (dfs(d1, d2, state.urtodf, state.urftodlf, state.frtobr, state.parity, state.last)) {
      return Array.from(path.subarray(d1, d1 + d2));
    }
    if (stopped) return null;
  }
  return null;
}

function solveCube(cube) {
  let best = null;
  let bestLen = MAX_LEN + 1;
  const p1 = { limit: P1_PER_CUBE, spent: 0 };
  const p2 = { limit: P2_PER_CUBE, spent: 0 };
  const d1min = dist1(flipCoord.get(cube), twistCoord.get(cube), (frtobrCoord.get(cube) / 24) | 0);
  const seen = new Set();
  let totalCands = 0;
  // Walk d1 upward from the pruning lower bound: depths below the true
  // minimal phase-1 depth hold no H state at all (their pruned subtrees are
  // tiny), so only depths that actually yield candidates count as rounds.
  let d1 = d1min;
  let rounds = 0;
  while (rounds < 3) {
    if (d1 >= bestLen) break;
    if (bestLen <= 14) break; // 14 is the smallest possible par: cannot improve
    if (totalCands >= MAX_CANDS) break;
    if (p1.spent >= p1.limit || p2.spent >= p2.limit) break;
    let foundThisDepth = 0;
    streamP1(cube, d1, rounds % ORDERS.length, p1, Math.min(MAX_CANDS_PER_DEPTH, MAX_CANDS - totalCands), (cand) => {
      foundThisDepth++;
      totalCands++;
      const hc = cube.clone().apply(cand);
      const urtodf = urtodfCoord.get(hc);
      const urftodlf = urftodlfCoord.get(hc);
      const frtobr = frtobrCoord.get(hc);
      const parity = cornerParity(hc);
      const key = urtodf + ',' + urftodlf + ',' + frtobr + ',' + parity;
      if (!seen.has(key)) {
        seen.add(key);
        // Per-candidate phase-2 cap so one bad candidate cannot eat the pool.
        const savedLimit = p2.limit;
        p2.limit = Math.min(savedLimit, p2.spent + P2_PER_CAND);
        const s2 = solveP2(
          { urtodf, urftodlf, frtobr, parity, last: cand.length ? (cand[cand.length - 1] / 3) | 0 : 6 },
          cand.length, bestLen, p2);
        p2.limit = savedLimit;
        if (s2 && cand.length + s2.length < bestLen) {
          best = cand.concat(s2);
          bestLen = best.length;
        }
      }
      if (bestLen <= 14) return false;
      if (totalCands >= MAX_CANDS) return false;
      if (p2.spent >= p2.limit) return false;
      return true;
    });
    if (foundThisDepth > 0) rounds++;
    d1++;
  }
  if (!best) {
    // Safety net: first phase-1 solution found at increasing depth, finished
    // with a first phase-2 solution. Only reached if the budgets above starved.
    const p1b = { limit: 3000000, spent: 0 };
    const p2b = { limit: 1000000, spent: 0 };
    for (let d1b = d1min; d1b <= d1min + 3 && !best; d1b++) {
      streamP1(cube, d1b, 0, p1b, 1, (cand) => {
        const hc = cube.clone().apply(cand);
        const s2 = solveP2(
          { urtodf: urtodfCoord.get(hc), urftodlf: urftodlfCoord.get(hc), frtobr: frtobrCoord.get(hc), parity: cornerParity(hc), last: cand.length ? (cand[cand.length - 1] / 3) | 0 : 6 },
          cand.length, MAX_LEN + 1, p2b);
        if (s2) { best = cand.concat(s2); return false; }
        return true;
      });
    }
  }
  return best;
}

// ------------------------------------------------------------------ driver
const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildTables();
for (const id of readdirSync(IN).sort()) {
  let moves = null;
  try {
    const cube = Cube.fromFacelets(readFileSync(join(IN, id, 'cube.txt'), 'utf8').trim());
    if (cube !== null) moves = solveCube(cube);
  } catch {
    moves = null;
  }
  mkdirSync(join(OUT, id), { recursive: true });
  writeFileSync(join(OUT, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
