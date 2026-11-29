// Two-phase (Kociemba) Rubik's Cube solver, written from scratch in this session.
//
// Reads 10 scrambled cubes from MAKEFUN_INPUT_DIR (default /input), one per
// /input/<id>/cube.txt (54-letter facelet string, Kociemba order U/R/F/D/L/B),
// and writes each solution to MAKEFUN_OUTPUT_DIR/<id>/solution.txt.
//
// Method: phase 1 drives the cube into the <U,D,R2,L2,F2,B2> subgroup using
// twist / flip / UD-slice coordinates with BFS pruning tables generated at
// runtime; phase 2 solves inside the subgroup using corner / UD-edge / slice
// permutation coordinates. Both phases are iterative-deepening searches with
// FIXED node budgets (never the wall clock), so two runs are byte-identical.
// Several phase-1 solutions are tried and the shortest total is kept.
// Whole program is self-contained: no reads outside /bot, /input, /output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const FACES = 'URFDLB';
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of U R F D L B

// ---------- cubie model: the six quarter turns (cubejs convention) ----------
// Each move: cp/co for the 8 corners, ep/eo for the 12 edges.
// Corner order: URF UFL ULB UBR DFR DLF DBL DRB
// Edge order:   UR UF UL UB DR DF DL DB FR FL BL BR
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// Compose two moves: apply a, then b. (C*a)*b: new cp[to] = a.cp[b.cp[to]].
function composeMove(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = a.cp[b.cp[i]]; co[i] = (a.co[b.cp[i]] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = a.ep[b.ep[i]]; eo[i] = (a.eo[b.ep[i]] + b.eo[i]) & 1; }
  return { cp, co, ep, eo };
}

// The 18 moves: face*3 + power, power 0 = quarter, 1 = half, 2 = counter-quarter.
const MOVES = new Array(18);
for (let f = 0; f < 6; f++) {
  let cur = BASIC[f];
  for (let p = 0; p < 3; p++) { MOVES[f * 3 + p] = cur; cur = composeMove(cur, BASIC[f]); }
}

// Phase-2 moves (the subgroup generators): U U2 U' D D2 D' R2 L2 F2 B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2FACE = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];

// ---------- facelet parsing (Kociemba order U/R/F/D/L/B) ----------
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

function applyCubie(cube, moves) {
  let cp = cube.cp.slice(), co = cube.co.slice(), ep = cube.ep.slice(), eo = cube.eo.slice();
  for (const m of moves) {
    const mv = MOVES[m];
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let i = 0; i < 8; i++) { ncp[i] = cp[mv.cp[i]]; nco[i] = (co[mv.cp[i]] + mv.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { nep[i] = ep[mv.ep[i]]; neo[i] = (eo[mv.ep[i]] + mv.eo[i]) & 1; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  return { cp, co, ep, eo };
}

function isSolved(cube) {
  for (let i = 0; i < 8; i++) if (cube.cp[i] !== i || cube.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (cube.ep[i] !== i || cube.eo[i] !== 0) return false;
  return true;
}

// ---------- combinatorics ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK[n] = new Array(13).fill(0);
  for (let k = 0; k <= 12; k++) CNK[n][k] = (k < 0 || k > n) ? 0 : (k === 0 || k === n) ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
}

// Lehmer rank of a permutation of 0..n-1.
function permRank(a) {
  const n = a.length;
  let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++;
    r += c * FACT[n - 1 - i];
  }
  return r;
}

// Inverse of permRank: write the permutation of 0..n-1 with rank r into out.
function permUnrank(r, n, out) {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (r / f) | 0;
    out[i] = avail[idx];
    avail.splice(idx, 1);
    r -= idx * f;
  }
  return out;
}

// ---------- coordinates ----------
function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + eo[i]; return f; }

function decodeTwist(t, co) {
  let x = t, sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = x % 3; sum += co[i]; x = (x / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function encodeTwist(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }

function decodeFlip(f, eo) {
  let x = f, sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = x & 1; sum += eo[i]; x >>= 1; }
  eo[11] = sum & 1;
  return eo;
}
function encodeFlip(eo) { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + eo[i]; return f; }

// UD-slice coordinate: (494 - comb index of the 4 slice-edge positions) x24 +
// their order. The complement makes the solved state (slice edges home) 0.
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  let comb = 0;
  for (let k = 0; k < 4; k++) comb += CNK[pos[k]][k + 1];
  return (494 - comb) * 24 + permRank(pos.map((i) => ep[i] - 8));
}

function decodeSlice(s, ep) {
  const comb = 494 - ((s / 24) | 0);
  let pr = s % 24;
  let rem = comb;
  const pos = new Array(4);
  for (let k = 3; k >= 0; k--) {
    let c = k;
    while (CNK[c + 1][k + 1] <= rem) c++;
    pos[k] = c;
    rem -= CNK[c][k + 1];
  }
  const order = [0, 1, 2, 3];
  const vals = new Array(4);
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const idx = (pr / f) | 0;
    vals[i] = order[idx];
    order.splice(idx, 1);
    pr -= idx * f;
  }
  for (let i = 0; i < 12; i++) ep[i] = -1;
  for (let k = 0; k < 4; k++) ep[pos[k]] = vals[k] + 8;
  let ns = 0;
  for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = ns++;
  return ep;
}

// ---------- move tables (generated once at startup) ----------
const twistMove = new Uint16Array(2187 * 18);
const flipMove = new Uint16Array(2048 * 18);
const sliceMove = new Uint16Array(11880 * 18);
const cornerMove = new Uint16Array(40320 * 10);
const edgeMove = new Uint16Array(40320 * 10);
const slice2Move = new Uint8Array(24 * 10);

{
  const co = new Array(8), nco = new Array(8);
  for (let t = 0; t < 2187; t++) {
    decodeTwist(t, co);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      for (let i = 0; i < 8; i++) nco[i] = (co[mv.cp[i]] + mv.co[i]) % 3;
      twistMove[t * 18 + m] = encodeTwist(nco);
    }
  }
  const eo = new Array(12), neo = new Array(12);
  for (let f = 0; f < 2048; f++) {
    decodeFlip(f, eo);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      for (let i = 0; i < 12; i++) neo[i] = (eo[mv.ep[i]] + mv.eo[i]) & 1;
      flipMove[f * 18 + m] = encodeFlip(neo);
    }
  }
  const ep = new Array(12), nep = new Array(12);
  for (let s = 0; s < 11880; s++) {
    decodeSlice(s, ep);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      for (let i = 0; i < 12; i++) nep[i] = ep[mv.ep[i]];
      sliceMove[s * 18 + m] = sliceOf(nep);
    }
  }
  const cp = new Array(8), ncp = new Array(8);
  for (let c = 0; c < 40320; c++) {
    permUnrank(c, 8, cp);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[P2[k]];
      for (let i = 0; i < 8; i++) ncp[i] = cp[mv.cp[i]];
      cornerMove[c * 10 + k] = permRank(ncp);
    }
  }
  const arr = new Array(8);
  const full = new Array(12), nfull = new Array(12);
  for (let e = 0; e < 40320; e++) {
    permUnrank(e, 8, arr);
    for (let i = 0; i < 8; i++) full[i] = arr[i];
    for (let i = 8; i < 12; i++) full[i] = i;
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[P2[k]];
      for (let i = 0; i < 12; i++) nfull[i] = full[mv.ep[i]];
      edgeMove[e * 10 + k] = permRank(nfull.slice(0, 8));
    }
  }
  const sarr = new Array(4);
  for (let s = 0; s < 24; s++) {
    permUnrank(s, 4, sarr);
    for (let i = 0; i < 8; i++) full[i] = i;
    for (let i = 8; i < 12; i++) full[i] = sarr[i - 8] + 8;
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[P2[k]];
      for (let i = 0; i < 12; i++) nfull[i] = full[mv.ep[i]];
      slice2Move[s * 10 + k] = permRank(nfull.slice(8).map((v) => v - 8));
    }
  }
}

// ---------- pruning tables (BFS distances from solved) ----------
function bfs(move, n, nMoves) {
  const prun = new Int8Array(n).fill(-1);
  prun[0] = 0;
  const q = new Int32Array(n);
  let h = 0, t = 0;
  q[t++] = 0;
  while (h < t) {
    const s = q[h++];
    const d = prun[s] + 1;
    const base = s * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = move[base + m];
      if (prun[ns] < 0) { prun[ns] = d; q[t++] = ns; }
    }
  }
  return prun;
}

const twPrun = bfs(twistMove, 2187, 18);
const flPrun = bfs(flipMove, 2048, 18);
const slPrun = bfs(sliceMove, 11880, 18);
const cPrun = bfs(cornerMove, 40320, 10);
const ePrun = bfs(edgeMove, 40320, 10);
const s2Prun = bfs(slice2Move, 24, 10);

// Combined twist+flip pruning table (2187 x 2048): the exact distance to fix
// corner orientation and edge orientation together. Much tighter than the
// max of the two separate tables, which is what makes phase 1 affordable.
// State index = twist*2048 + flip; moves come from the separate tables.
const twFlPrun = new Int8Array(2187 * 2048).fill(-1);
{
  twFlPrun[0] = 0;
  const q = new Int32Array(2187 * 2048);
  let h = 0, t = 0;
  q[t++] = 0;
  while (h < t) {
    const s = q[h++];
    const tw = (s / 2048) | 0, fl = s % 2048;
    const d = twFlPrun[s] + 1;
    const twBase = tw * 18, flBase = fl * 18;
    for (let m = 0; m < 18; m++) {
      const ns = twistMove[twBase + m] * 2048 + flipMove[flBase + m];
      if (twFlPrun[ns] < 0) { twFlPrun[ns] = d; q[t++] = ns; }
    }
  }
}

// Combined phase-2 tables: corner+slice (40320 x 24) and edge+slice (40320 x 24).
// Exact distances to fix two coordinates together; much tighter than singles.
function bfs2(moveA, moveB, nA, nB, nMoves) {
  const n = nA * nB;
  const prun = new Int8Array(n).fill(-1);
  prun[0] = 0;
  const q = new Int32Array(n);
  let h = 0, t = 0;
  q[t++] = 0;
  while (h < t) {
    const s = q[h++];
    const a = (s / nB) | 0, b = s % nB;
    const d = prun[s] + 1;
    const aBase = a * nMoves, bBase = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[aBase + m] * nB + moveB[bBase + m];
      if (prun[ns] < 0) { prun[ns] = d; q[t++] = ns; }
    }
  }
  return prun;
}
const cSlPrun = bfs2(cornerMove, slice2Move, 40320, 24, 10);
const eSlPrun = bfs2(edgeMove, slice2Move, 40320, 24, 10);

// ---------- search budgets (fixed node counts: deterministic) ----------
// Phase 1: find the minimal depth, then collect MANY candidates there (and
// some at depth+1) — the best total needs a spread of phase-1 states, since
// the optimal phase-2 length varies a lot between them. Phase 2 is cheap
// (combined tables), so most of the budget goes to phase-1 collection.
const P1_DEPTH_BUDGET = 2000000; // nodes per phase-1 depth attempt
const P1_PASS_BUDGET = 5000000; // nodes per phase-1 collect pass (one order)
const P1_TOTAL_BUDGET = 30000000; // phase-1 nodes per cube, all passes together
const P1_CANDS = 30; // phase-1 candidates kept at minimal depth
const P1_CANDS2 = 60; // phase-1 candidates kept at minimal depth + 1
const P1_CANDS3 = 60; // phase-1 candidates kept at minimal depth + 2
const P2_CAND_BUDGET = 1000000; // phase-2 nodes per candidate
const P2_TOTAL_BUDGET = 5000000; // phase-2 nodes per cube

let N1 = 0, N1LIM = 0, N1ABORT = false;
let N2 = 0, N2LIM = 0, N2ABORT = false;
let P2LEN = -1;

// Phase-1 IDA*: collect up to maxSols solutions of length <= maxDepth,
// trying moves in the given order (a permutation of 0..17). Different
// orders reach different regions of the tree, so collecting with several
// orders gives a diverse spread of phase-1 states (whose optimal phase-2
// lengths vary a lot); the first order alone clusters on one prefix.
function p1Collect(tw, fl, sl, maxDepth, maxSols, order) {
  const sols = [];
  const seq = new Array(16);
  N1ABORT = false;
  (function dfs(tw, fl, sl, depth, prevFace) {
    if (N1ABORT) return;
    if (++N1 > N1LIM) { N1ABORT = true; return; }
    let h = twFlPrun[tw * 2048 + fl];
    if (slPrun[sl] > h) h = slPrun[sl];
    if (h === 0) { sols.push(seq.slice(0, depth)); return; }
    if (depth + h > maxDepth) return;
    for (let oi = 0; oi < 18; oi++) {
      const m = order[oi];
      const f = (m / 3) | 0;
      if (f === prevFace) continue;
      if (prevFace >= 0 && f === OPP[prevFace] && prevFace > f) continue;
      seq[depth] = m;
      dfs(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], depth + 1, f);
      if (sols.length >= maxSols || N1ABORT) return;
    }
  })(tw, fl, sl, 0, -1);
  return sols;
}

// Move orders: rotations of the face order U R F D L B. Different orders
// reach different regions of the phase-1 tree, so collecting with several
// orders gives a diverse spread of phase-1 states (whose optimal phase-2
// lengths vary a lot).
const ORDERS = [];
for (let r = 0; r < 6; r++) {
  const ord = [];
  for (let i = 0; i < 6; i++) {
    const f = (r + i) % 6;
    ord.push(f * 3, f * 3 + 1, f * 3 + 2);
  }
  ORDERS.push(ord);
}
const ORDER_DEFAULT = ORDERS[0];

// Phase-2 IDA*: shortest solution (optimal) up to maxDepth, or null.
function p2Dfs(cp, ep, sp, depth, maxDepth, prevFace, seq) {
  if (N2ABORT) return false;
  if (++N2 > N2LIM) { N2ABORT = true; return false; }
  let h = cSlPrun[cp * 24 + sp];
  if (eSlPrun[ep * 24 + sp] > h) h = eSlPrun[ep * 24 + sp];
  if (h === 0) { P2LEN = depth; return true; }
  if (depth + h > maxDepth) return false;
  for (let k = 0; k < 10; k++) {
    const f = P2FACE[k];
    if (f === prevFace) continue;
    if (prevFace >= 0 && f === OPP[prevFace] && prevFace > f) continue;
    seq[depth] = k;
    if (p2Dfs(cornerMove[cp * 10 + k], edgeMove[ep * 10 + k], slice2Move[sp * 10 + k], depth + 1, maxDepth, f, seq)) return true;
    if (N2ABORT) return false;
  }
  return false;
}

function p2Search(cp, ep, sp, maxDepth) {
  let h0 = cSlPrun[cp * 24 + sp];
  if (eSlPrun[ep * 24 + sp] > h0) h0 = eSlPrun[ep * 24 + sp];
  const seq = new Array(20);
  for (let d = h0; d <= maxDepth; d++) {
    P2LEN = -1;
    N2ABORT = false;
    if (p2Dfs(cp, ep, sp, 0, d, -1, seq)) return seq.slice(0, P2LEN);
    if (N2ABORT) return null;
  }
  return null;
}

// ---------- solve one cube: returns an array of 18-move indices ----------
export function solve(facelets) {
  const cube = parseFacelets(facelets);
  if (!cube) return [];
  const tw = twistOf(cube.co), fl = flipOf(cube.eo), sl = sliceOf(cube.ep);
  N1 = 0; N2 = 0;

  // Minimal phase-1 depth (IDA*, fast with the combined twist+flip table).
  let h0 = twFlPrun[tw * 2048 + fl];
  if (slPrun[sl] > h0) h0 = slPrun[sl];
  let d1 = -1;
  for (let d = h0; d <= 12; d++) {
    N1LIM = N1 + P1_DEPTH_BUDGET;
    if (p1Collect(tw, fl, sl, d, 1, ORDER_DEFAULT).length) { d1 = d; break; }
    if (N1ABORT) break;
  }
  if (d1 < 0) {
    // Safety net (never expected): search at depth 12 with a big budget.
    N1LIM = N1 + 20000000;
    if (!p1Collect(tw, fl, sl, 12, 1, ORDER_DEFAULT).length) return [];
    d1 = 12;
  }

  // Collect phase-1 candidates at the minimal depth, then at depth + 1 and
  // + 2 (a longer phase 1 can have a much shorter phase 2, and deeper
  // solutions are far more numerous, so they are cheaper to enumerate),
  // using several move orders so the candidates spread over different states.
  const cands = [];
  const seen = new Set();
  const addCands = (list) => {
    for (const s of list) {
      const key = s.join(',');
      if (!seen.has(key)) { seen.add(key); cands.push(s); }
    }
  };
  const collectAt = (depth, target) => {
    for (let o = 0; o < ORDERS.length && cands.length < target && N1 < P1_TOTAL_BUDGET; o++) {
      N1LIM = Math.min(N1 + P1_PASS_BUDGET, P1_TOTAL_BUDGET);
      addCands(p1Collect(tw, fl, sl, depth, target - cands.length, ORDERS[o]));
    }
  };
  collectAt(d1, P1_CANDS);
  if (d1 + 1 <= 12) collectAt(d1 + 1, P1_CANDS + P1_CANDS2);
  if (d1 + 2 <= 12) collectAt(d1 + 2, P1_CANDS + P1_CANDS2 + P1_CANDS3);

  // Phase-2 start state + lower bound per candidate; best first.
  // Dedupe by the G1 state reached (corner/edge/slice permutation): many
  // move sequences land on the same state, and only distinct states can
  // give different phase-2 lengths. Keep the shortest phase-1 sequence
  // for each state.
  const byState = new Map();
  for (const s1 of cands) {
    const c2 = applyCubie(cube, s1);
    const cp = permRank(c2.cp);
    const ep = permRank(c2.ep.slice(0, 8));
    const sp = permRank(c2.ep.slice(8).map((v) => v - 8));
    const key = cp + ',' + ep + ',' + sp;
    const prev = byState.get(key);
    if (!prev || s1.length < prev.s1.length) byState.set(key, { s1, cp, ep, sp });
  }
  const scored = [];
  for (const { s1, cp, ep, sp } of byState.values()) {
    let h2 = cSlPrun[cp * 24 + sp];
    if (eSlPrun[ep * 24 + sp] > h2) h2 = eSlPrun[ep * 24 + sp];
    scored.push({ s1, cp, ep, sp, h2, lb: s1.length + h2 });
  }
  scored.sort((a, b) => a.lb - b.lb);

  let best = null, bestTotal = 1e9;
  for (const c of scored) {
    if (c.lb >= bestTotal) continue;
    const cap = Math.min(bestTotal - c.s1.length - 1, 18);
    if (cap < c.h2) continue;
    N2LIM = Math.min(N2 + P2_CAND_BUDGET, P2_TOTAL_BUDGET);
    N2ABORT = false;
    const s2 = p2Search(c.cp, c.ep, c.sp, cap);
    if (s2) {
      const tot = c.s1.length + s2.length;
      if (tot < bestTotal) { bestTotal = tot; best = c.s1.concat(s2.map((k) => P2[k])); }
    }
    if (N2 >= P2_TOTAL_BUDGET) break;
  }
  if (!best && scored.length) {
    // Safety net: first candidate, uncapped phase 2.
    const c = scored[0];
    N2LIM = N2 + 20000000;
    const s2 = p2Search(c.cp, c.ep, c.sp, 18);
    if (s2) best = c.s1.concat(s2.map((k) => P2[k]));
    else best = c.s1;
  }
  return best || [];
}

export function moveName(m) {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

export function solveStats() {
  return { nodes1: N1, nodes2: N2 };
}

// ---------- driver ----------
function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    let moves = [];
    try {
      const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
      moves = solve(facelets);
      const st = solveStats();
      console.error(`${id}: ${moves.length} moves [${moves.map(moveName).join(' ')}] nodes1=${st.nodes1} nodes2=${st.nodes2}`);
    } catch (e) {
      console.error(`${id}: error ${e.message}`);
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
