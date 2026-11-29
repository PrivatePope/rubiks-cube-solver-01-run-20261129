[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/PrivatePope/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/PrivatePope/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

# Rubik's Cube solver — golf round

A fresh two-phase (Kociemba) solver for the `rubiks-cube-solver-01-run-20261129`
bounty. Phase 1 drives the cube into the subgroup `<U, D, R2, L2, F2, B2>` using
corner-twist, edge-flip and UD-slice coordinates; phase 2 solves inside the
subgroup using corner and UD-edge permutation coordinates plus the slice
permutation. All move and pruning tables are generated at runtime (queue BFS);
nothing is shipped, so the repo stays far under the 1 MiB cap.

What this golf round does differently: much larger fixed node budgets
(60M phase-1 + 20M phase-2 nodes per cube) and up to 10,000 phase-1 candidates
per cube (max 3,500 per depth, three productive depths, three move orders),
streamed — each candidate is finished with a phase-2 search as it is found,
under a per-candidate node cap so one bad candidate cannot eat the pool, and
the shortest total is kept. Candidates are deduplicated by their phase-2
state. Two lessons baked in: the pruning tables only give a weak lower bound
for the phase-1 depth (7–8 vs a true 10–12), so the search walks d1 upward
from that bound and counts only depths that actually yield candidates; and the
first candidates in DFS order are often bad, so the search tries hundreds to
thousands of them, not just the first few dozen.

Every cutoff is a fixed node count — no wall clock, no randomness — so two
executions write byte-identical outputs.

## Practice score

**658,554** on the kit practice set (grade-local, `--driver process`,
`--worktree`), up from the submitted entry's 576,818. Per-cube points:
i001 812.5, i002 650, i003 592, i004 555.556, i005 767.313, i006 592,
i007 555.556, i008 698.615, i009 712, i010 650 — all 10 answered, all solved.
Solution lengths: 16, 20, 20, 21, 19, 20, 21, 19, 20, 20 moves. One run takes
about 9 seconds for all 10 cubes on this machine, well under the 60-second cap.

## Run it locally

```sh
node main.ts
```

It reads the 10 cubes from `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`)
and writes each solution to `/output/<id>/solution.txt` (or
`$MAKEFUN_OUTPUT_DIR`), creating the directories itself. Requires Node 22+
(plain JavaScript, no dependencies, nothing to install).

To grade against the kit practice set:

```sh
node cli/makefun.mjs grade-local --kit . --bot <repo> --driver process --worktree
```
