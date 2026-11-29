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

## Run locally

```sh
node main.ts
```
