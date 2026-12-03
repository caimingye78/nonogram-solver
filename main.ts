// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
// Method: exact line solving (forward/backward DP over block placements),
// propagation to a fixed point, then recursive backtracking with trail undo.
// Branching picks the first unknown cell of the line with the fewest
// unknown cells, trying FILLED first. Deterministic: search is bounded by
// fixed node budgets (never the wall clock), so two runs write the same
// bytes. Node 22, standard library only. One run answers a whole set of
// puzzles: reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

function parsePuzzle(text) {
  const lines = text.split('\n').filter((l) => l.length > 0);
  const parts = lines[0].trim().split(/\s+/).map(Number);
  const width = parts[0];
  const height = parts[1];
  const clue = (s) => {
    const t = s.trim();
    if (t === '0' || t === '') return [];
    return t.split(/\s+/).map(Number);
  };
  const rows = [];
  const cols = [];
  for (let r = 0; r < height; r++) rows.push(clue(lines[1 + r]));
  for (let c = 0; c < width; c++) cols.push(clue(lines[1 + height + c]));
  return { width, height, rows, cols };
}

// Solve one line in place. s is an Int8Array of length n with UNKNOWN/FILLED/EMPTY.
// Scratch buffers (pref/suff/ne/diff) are reused across calls.
// Returns -1 = contradiction, else the number of cells changed; changedIdx
// (a reused Int32Array) holds the changed indices.
function solveLine(n, clues, s, scratch, changedIdx) {
  const k = clues.length;
  const W1 = n + 1;
  const pref = scratch.pref;
  const suff = scratch.suff;
  const ne = scratch.ne;
  const diff = scratch.diff;
  const P = (i, j) => i * W1 + j;
  for (let j = 0; j < n; j++) ne[j + 1] = ne[j] + (s[j] !== EMPTY ? 1 : 0);
  ne[0] = 0;
  pref[P(0, 0)] = 1;
  for (let j = 1; j <= n; j++) pref[P(0, j)] = pref[P(0, j - 1)] && s[j - 1] !== FILLED ? 1 : 0;
  for (let i = 1; i <= k; i++) {
    const len = clues[i - 1];
    pref[P(i, 0)] = 0;
    for (let j = 1; j <= n; j++) {
      let ok = 0;
      if (pref[P(i, j - 1)] && s[j - 1] !== FILLED) ok = 1;
      if (!ok && j >= len) {
        const a = j - len;
        if (ne[j] - ne[a] === len && (a === 0 || s[a - 1] !== FILLED) &&
            pref[P(i - 1, a === 0 ? 0 : a - 1)]) ok = 1;
      }
      pref[P(i, j)] = ok;
    }
  }
  if (!pref[P(k, n)]) return -1;
  for (let j = n; j >= 0; j--) suff[P(k, j)] = j === n ? 1 : (suff[P(k, j + 1)] && s[j] !== FILLED ? 1 : 0);
  for (let i = k - 1; i >= 0; i--) {
    const len = clues[i];
    suff[P(i, n)] = 0;
    for (let j = n - 1; j >= 0; j--) {
      let ok = 0;
      if (suff[P(i, j + 1)] && s[j] !== FILLED) ok = 1;
      if (!ok && j + len <= n) {
        const end = j + len;
        if (ne[end] - ne[j] === len && (end === n || s[end] !== FILLED) &&
            suff[P(i + 1, end === n ? n : end + 1)]) ok = 1;
      }
      suff[P(i, j)] = ok;
    }
  }
  // canFill via difference array over valid block starts.
  for (let j = 0; j <= n; j++) diff[j] = 0;
  for (let i = 0; i < k; i++) {
    const len = clues[i];
    for (let a = 0; a + len <= n; a++) {
      if (ne[a + len] - ne[a] !== len) continue;
      const beforeOk = a === 0 ? pref[P(i, 0)] === 1 : pref[P(i, a - 1)] === 1;
      if (!beforeOk) continue;
      const end = a + len;
      const afterOk = end === n ? suff[P(i + 1, n)] === 1 : suff[P(i + 1, end + 1)] === 1;
      if (!afterOk) continue;
      diff[a]++;
      diff[end]--;
    }
  }
  let cnt = 0;
  let run = 0;
  for (let j = 0; j < n; j++) {
    run += diff[j];
    const canFill = run > 0 && s[j] !== EMPTY;
    let canEmpty = false;
    if (s[j] !== FILLED) {
      for (let i = 0; i <= k; i++) {
        if (pref[P(i, j)] && suff[P(i, j + 1)]) { canEmpty = true; break; }
      }
    }
    if (!canFill && !canEmpty) return -1;
    if (s[j] === UNKNOWN) {
      if (canFill && !canEmpty) { s[j] = FILLED; changedIdx[cnt++] = j; }
      else if (!canFill && canEmpty) { s[j] = EMPTY; changedIdx[cnt++] = j; }
    }
  }
  return cnt;
}

class Solver {
  constructor(puzzle) {
    this.W = puzzle.width;
    this.H = puzzle.height;
    this.rows = puzzle.rows;
    this.cols = puzzle.cols;
    this.grid = new Int8Array(this.W * this.H);
    this.rowUnknown = new Int32Array(this.H).fill(this.W);
    this.colUnknown = new Int32Array(this.W).fill(this.H);
    this.trail = [];
    this.nodes = 0;
    this.aborted = false;
    this.lineBuf = new Int8Array(Math.max(this.W, this.H));
    const maxN = Math.max(this.W, this.H);
    let maxK = 0;
    for (const c of [...this.rows, ...this.cols]) maxK = Math.max(maxK, c.length);
    this.scratch = {
      pref: new Uint8Array((maxK + 1) * (maxN + 1)),
      suff: new Uint8Array((maxK + 1) * (maxN + 1)),
      ne: new Int32Array(maxN + 1),
      diff: new Int32Array(maxN + 1),
    };
    this.changedIdx = new Int32Array(maxN);
  }

  assign(idx, val) {
    const prev = this.grid[idx];
    if (prev === val) return;
    this.grid[idx] = val;
    this.trail.push(idx, prev);
    const r = (idx / this.W) | 0;
    const c = idx % this.W;
    if (prev === UNKNOWN) {
      this.rowUnknown[r]--;
      this.colUnknown[c]--;
    }
  }

  undoTo(mark) {
    while (this.trail.length > mark) {
      const prev = this.trail.pop();
      const idx = this.trail.pop();
      const cur = this.grid[idx];
      this.grid[idx] = prev;
      const r = (idx / this.W) | 0;
      const c = idx % this.W;
      if (prev === UNKNOWN && cur !== UNKNOWN) {
        this.rowUnknown[r]++;
        this.colUnknown[c]++;
      } else if (prev !== UNKNOWN && cur === UNKNOWN) {
        this.rowUnknown[r]--;
        this.colUnknown[c]--;
      }
      this.dirtyRows.add(r);
      this.dirtyCols.add(c);
    }
  }

  // Solve one row/col line; returns -1 contradiction, 0 no change, 1 changed.
  solveRow(r) {
    const W = this.W;
    const s = this.lineBuf;
    for (let c = 0; c < W; c++) s[c] = this.grid[r * W + c];
    const cnt = solveLine(W, this.rows[r], s, this.scratch, this.changedIdx);
    if (cnt === -1) return -1;
    if (cnt > 0) {
      for (let t = 0; t < cnt; t++) {
        const c = this.changedIdx[t];
        this.assign(r * W + c, s[c]);
        this.dirtyCols.add(c);
      }
    }
    return cnt > 0 ? 1 : 0;
  }

  solveCol(c) {
    const W = this.W;
    const H = this.H;
    const s = this.lineBuf;
    for (let r = 0; r < H; r++) s[r] = this.grid[r * W + c];
    const cnt = solveLine(H, this.cols[c], s, this.scratch, this.changedIdx);
    if (cnt === -1) return -1;
    if (cnt > 0) {
      for (let t = 0; t < cnt; t++) {
        const r = this.changedIdx[t];
        this.assign(r * W + c, s[r]);
        this.dirtyRows.add(r);
      }
    }
    return cnt > 0 ? 1 : 0;
  }

  // Propagate queued lines to a fixed point. Returns 'solved' | 'stuck' | 'contradiction'.
  propagate() {
    const queue = [];
    const inQ = new Uint8Array(this.H + this.W);
    const pushRow = (r) => { if (!inQ[r]) { inQ[r] = 1; queue.push(r); } };
    const pushCol = (c) => { if (!inQ[this.H + c]) { inQ[this.H + c] = 1; queue.push(this.H + c); } };
    for (const r of this.dirtyRows) pushRow(r);
    for (const c of this.dirtyCols) pushCol(c);
    this.dirtyRows.clear();
    this.dirtyCols.clear();
    let head = 0;
    while (head < queue.length) {
      const id = queue[head++];
      inQ[id] = 0;
      let res;
      if (id < this.H) {
        res = this.solveRow(id);
        if (res === -1) return 'contradiction';
        if (res === 1) {
          for (const c of this.dirtyCols) pushCol(c);
          this.dirtyCols.clear();
        }
      } else {
        const c = id - this.H;
        res = this.solveCol(c);
        if (res === -1) return 'contradiction';
        if (res === 1) {
          for (const r of this.dirtyRows) pushRow(r);
          this.dirtyRows.clear();
        }
      }
    }
    for (let r = 0; r < this.H; r++) if (this.rowUnknown[r] > 0) return 'stuck';
    return 'solved';
  }

  // First unknown cell of the line (row or column) with fewest unknown cells.
  chooseCell() {
    let bestLine = -1;
    let bestUnknown = Infinity;
    let bestIsRow = true;
    for (let r = 0; r < this.H; r++) {
      const u = this.rowUnknown[r];
      if (u > 0 && u < bestUnknown) { bestUnknown = u; bestLine = r; bestIsRow = true; }
    }
    for (let c = 0; c < this.W; c++) {
      const u = this.colUnknown[c];
      if (u > 0 && u < bestUnknown) { bestUnknown = u; bestLine = c; bestIsRow = false; }
    }
    if (bestIsRow) {
      for (let c = 0; c < this.W; c++) {
        if (this.grid[bestLine * this.W + c] === UNKNOWN) return bestLine * this.W + c;
      }
    } else {
      for (let r = 0; r < this.H; r++) {
        if (this.grid[r * this.W + bestLine] === UNKNOWN) return r * this.W + bestLine;
      }
    }
    return -1;
  }

  search() {
    const cell = this.chooseCell();
    if (cell < 0) return true;
    if (this.nodes >= this.nodeBudget) { this.aborted = true; return false; }
    this.nodes++;
    for (const val of [FILLED, EMPTY]) {
      const mark = this.trail.length;
      this.assign(cell, val);
      this.dirtyRows.add((cell / this.W) | 0);
      this.dirtyCols.add(cell % this.W);
      const st = this.propagate();
      if (st === 'solved') return true;
      if (st === 'stuck' && !this.aborted) {
        if (this.search()) return true;
      }
      if (this.aborted) return false;
      this.undoTo(mark);
    }
    return false;
  }

  solve(nodeBudget) {
    this.nodeBudget = nodeBudget;
    this.dirtyRows = new Set();
    this.dirtyCols = new Set();
    for (let r = 0; r < this.H; r++) this.dirtyRows.add(r);
    for (let c = 0; c < this.W; c++) this.dirtyCols.add(c);
    const st = this.propagate();
    if (st === 'solved') return true;
    if (st === 'contradiction') return false;
    return this.search();
  }

  gridText() {
    const out = [];
    for (let r = 0; r < this.H; r++) {
      let line = '';
      for (let c = 0; c < this.W; c++) {
        line += this.grid[r * this.W + c] === FILLED ? '#' : '.';
      }
      out.push(line);
    }
    return out.join('\n') + '\n';
  }
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(I).sort()) {
  const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const area = puzzle.width * puzzle.height;
  // Node budget scales with area; the whole set must fit 60 s with margin.
  const nodeBudget = process.env.NONO_BUDGET ? parseInt(process.env.NONO_BUDGET, 10) : Math.max(10000, Math.round(area * 2));
  const solver = new Solver(puzzle);
  const t0 = Date.now();
  const ok = solver.solve(nodeBudget);
  if (process.env.NONO_DEBUG) console.error(id, puzzle.width + 'x' + puzzle.height, 'solved=' + ok, 'nodes=' + solver.nodes, 'aborted=' + solver.aborted, 'ms=' + (Date.now() - t0));
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), solver.gridText());
}
