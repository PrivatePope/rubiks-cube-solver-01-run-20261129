[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/PrivatePope/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/PrivatePope/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

# Rubik's Cube Solver

A fast, deterministic two-phase (Kociemba) solver for the
[make.fun rubiks-cube-solver-01-run-20261129 bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129).

`node /bot/main.ts` reads 10 scrambled cubes from `/input/<id>/cube.txt`
(54-letter facelet strings, Kociemba order U/R/F/D/L/B) and writes each
solution to `/output/<id>/solution.txt` — as short as possible in the
half-turn metric, all 10 within 60 seconds, byte-identical every run.

## How it works

Phase 1 drives the cube into the `<U,D,R2,L2,F2,B2>` subgroup, using
corner-twist, edge-flip and UD-slice coordinates with pruning tables
generated at runtime — including a combined twist+flip table (2187 x 2048)
that makes the phase-1 search affordable. Phase 2 solves inside the
subgroup using corner, UD-edge and slice permutation coordinates, with
combined corner+slice and edge+slice pruning tables. Both phases are
iterative-deepening searches with **fixed node budgets** (never the wall
clock), so two runs are byte-identical. Many phase-1 solutions are
collected — at the minimal depth and one and two deeper, under several
move orders — and each is finished with an optimal phase-2 search; the
shortest total wins.

## Run locally

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node 22, no dependencies, no installs. The whole program is one file,
`main.ts` (plain JavaScript in a `.ts` file), plus this README and the MIT
LICENSE — about 23 KB total, far under the 1 MiB cap. All pruning tables
are generated at startup; nothing is read from outside the repository.

## How it scores

Each cube is a 16–18 move scramble; par is the scramble length minus 2.
A solved cube earns `200 + 800 * min(1, par/moves)^2` points (1000 at or
under par). The total is 1000 times the mean over the 10 cubes. On the
kit's practice set this entry scores **576,818**, above the house
two-phase 1.0.0 baseline's 564,967 — with solutions of 16–24 moves
(16 on the easiest cube, 21–24 on the rest). A reward needs a score
strictly above the house baseline with every instance answered.
