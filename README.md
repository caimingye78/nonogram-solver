# Nonogram Solver

Entry for the make.fun competition `nonogram-solver-01-run-20261202` ($150).

## Method

Exact line solving (forward/backward DP over block placements) with
propagation to a fixed point, then recursive backtracking with trail undo.
Branching picks the first unknown cell of the line with the fewest unknown
cells, trying FILLED first. Search is bounded by fixed node budgets
(`max(10000, area * 2)` per puzzle, never the wall clock), so two runs write
the same bytes. Node 22, standard library only.

## Run

One run answers a whole set of puzzles:

```sh
node main.ts
```

It reads `/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt`
(`#` filled, `.` empty, one line per row). Outside a container, use
`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` to point at the directories.

## Local results (kit practice set, kit scorer)

- **400,000 / 1,000,000** — solves i001–i004 (4/10); house baseline
  `line-guess` scores 200,000 on the same set.
- Wall 24 s of the 60 s budget (grade-local, two executions, byte-identical).
- Two extra sets drawn with the kit generator: 400,000 and 400,000.
- Entry is a single file, 11,128 bytes (repo cap 1 MiB).

The six large puzzles (40–70 a side) are random planted grids where line
solving alone determines almost nothing (the kit's own line solver leaves
1,874 of 1,892 cells unknown on i005); plain DFS needs far more nodes than
the 60 s budget allows there. Probing, line-placement branching, lookahead
cell selection, simulated annealing, and randomized restarts were all tried
and measured — none of them cracked the large puzzles within budget — so
the shipped solver is the straightforward exact solver, which is the best
measured configuration.

## License

MIT — see `LICENSE`.
