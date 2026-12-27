/**
 * Checkers Royale 2.00 — Shared Authoritative Engine (8x8 Flying Kings)
 * Works identically in Node.js (authoritative server) and Browser/WebView (offline AI & Local PvP).
 * Piece encoding (NO Piece IDs):
 *   0 = empty, 1 = white man, 2 = white king, -1 = black man, -2 = black king
 * Rules:
 *   - Men move 1 square diagonally forward, capture forward only.
 *   - Flying kings move any empty diagonal distance forward/backward and capture at any distance,
 *     landing on any empty square beyond the captured piece on that diagonal ray.
 *   - Mandatory capture; NO longest-capture priority; player may choose any capturing piece.
 *   - Same piece continues multi-capture chain; captured pieces removed immediately (never twice).
 *   - Promotion on the back row ends the turn immediately (no continuing as king on same move).
 *   - Draw: 3-fold repetition (key includes active turn) or 80 half-moves without capture/man move.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CheckersEngine = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const APP_VERSION = '2.00';
  const BOARD_SIZE = 8;
  const KING_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const FILES = 'abcdefgh';

  // Exact v1.1 AI difficulty levels (DO NOT alter depths or time budgets)
  const AI_LEVELS = {
    easy: { depth: 2, ms: 180 },
    normal: { depth: 3, ms: 320 },
    hard: { depth: 4, ms: 520 },
    veryhard: { depth: 5, ms: 800 },
    extreme: { depth: 6, ms: 1150 },
    legendary: { depth: 7, ms: 1550 }
  };

  function inside(r, c) {
    return r >= 0 && r < 8 && c >= 0 && c < 8;
  }

  function side(p) {
    return Math.sign(p);
  }

  function copyBoard(b) {
    return b.map(row => row.slice());
  }

  function initialBoard() {
    const b = Array.from({ length: 8 }, () => Array(8).fill(0));
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 8; c++) {
        if ((r + c) % 2 === 1) b[r][c] = -1;
      }
    }
    for (let r = 5; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if ((r + c) % 2 === 1) b[r][c] = 1;
      }
    }
    return b;
  }

  function directions(p) {
    return Math.abs(p) === 2 ? KING_DIRS : (p > 0 ? [[-1, -1], [-1, 1]] : [[1, -1], [1, 1]]);
  }

  function squareName(r, c) {
    return FILES[c] + (8 - r);
  }

  function formatMoveNotation(m) {
    if (!m || !m.from || !m.path || !m.path.length) return '';
    const sep = m.captures && m.captures.length ? 'x' : '-';
    const parts = [squareName(m.from[0], m.from[1])];
    for (const [r, c] of m.path) {
      parts.push(squareName(r, c));
    }
    return parts.join(sep) + (m.promote ? '=K' : '');
  }

  /**
   * Generate complete capture routes from (r, c).
   * Men capture forward only and stop immediately on promotion.
   * Flying kings may capture any single enemy on a clear diagonal and land on any empty square behind it.
   */
  function captureDfs(b, r, c, piece, path, caps, out, from) {
    let found = false;
    for (const [dr, dc] of directions(piece)) {
      if (Math.abs(piece) === 1) {
        const mr = r + dr, mc = c + dc;
        const nr = r + 2 * dr, nc = c + 2 * dc;
        if (
          !inside(mr, mc) || !inside(nr, nc) ||
          b[mr][mc] === 0 ||
          side(b[mr][mc]) === side(piece) ||
          b[nr][nc] !== 0
        ) continue;

        found = true;
        const next = copyBoard(b);
        next[r][c] = 0;
        next[mr][mc] = 0;
        const promotes = (piece === 1 && nr === 0) || (piece === -1 && nr === 7);
        const np = promotes ? piece * 2 : piece;
        next[nr][nc] = np;
        const npth = path.concat([[nr, nc]]);
        const ncaps = caps.concat([[mr, mc]]);
        if (promotes) {
          out.push({ from: from.slice(), path: npth, captures: ncaps, promote: true });
        } else {
          captureDfs(next, nr, nc, np, npth, ncaps, out, from);
        }
      } else {
        let vr = r + dr, vc = c + dc;
        while (inside(vr, vc) && b[vr][vc] === 0) {
          vr += dr;
          vc += dc;
        }
        if (!inside(vr, vc) || side(b[vr][vc]) === side(piece)) continue;
        const victim = [vr, vc];
        let lr = vr + dr, lc = vc + dc;
        while (inside(lr, lc) && b[lr][lc] === 0) {
          found = true;
          const next = copyBoard(b);
          next[r][c] = 0;
          next[vr][vc] = 0;
          next[lr][lc] = piece;
          captureDfs(next, lr, lc, piece, path.concat([[lr, lc]]), caps.concat([victim]), out, from);
          lr += dr;
          lc += dc;
        }
      }
    }
    if (!found && path.length) {
      out.push({ from: from.slice(), path: path.slice(), captures: caps.slice(), promote: false });
    }
  }

  function generateMoves(b, player) {
    const takes = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (side(b[r][c]) === player) {
          captureDfs(b, r, c, b[r][c], [], [], takes, [r, c]);
        }
      }
    }
    if (takes.length) return takes;

    const moves = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = b[r][c];
        if (side(p) !== player) continue;
        if (Math.abs(p) === 2) {
          for (const [dr, dc] of KING_DIRS) {
            let nr = r + dr, nc = c + dc;
            while (inside(nr, nc) && b[nr][nc] === 0) {
              moves.push({ from: [r, c], path: [[nr, nc]], captures: [], promote: false });
              nr += dr;
              nc += dc;
            }
          }
        } else {
          for (const [dr, dc] of directions(p)) {
            const nr = r + dr, nc = c + dc;
            if (inside(nr, nc) && b[nr][nc] === 0) {
              moves.push({
                from: [r, c],
                path: [[nr, nc]],
                captures: [],
                promote: (p === 1 && nr === 0) || (p === -1 && nr === 7)
              });
            }
          }
        }
      }
    }
    return moves;
  }

  /**
   * Apply a full move cleanly.
   * Root-cause fix preserved from v1.1: clears `out[r][c] = 0` on EVERY step in multi-capture paths
   * so no phantom piece ever stays on an intermediate landing square.
   */
  function applyMove(b, m) {
    const out = copyBoard(b);
    let r = m.from[0], c = m.from[1];
    let p = out[r][c];
    out[r][c] = 0;
    for (let i = 0; i < m.path.length; i++) {
      out[r][c] = 0;
      const nr = m.path[i][0], nc = m.path[i][1];
      if (m.captures && m.captures[i]) {
        const cr = m.captures[i][0], cc = m.captures[i][1];
        out[cr][cc] = 0;
      }
      if (Math.abs(p) === 1 && ((p === 1 && nr === 0) || (p === -1 && nr === 7))) {
        p *= 2;
      }
      out[nr][nc] = p;
      r = nr;
      c = nc;
    }
    return out;
  }

  function movesEqual(a, b) {
    if (!a || !b) return false;
    if (a.from[0] !== b.from[0] || a.from[1] !== b.from[1]) return false;
    if (!Array.isArray(a.path) || !Array.isArray(b.path) || a.path.length !== b.path.length) return false;
    for (let i = 0; i < a.path.length; i++) {
      if (a.path[i][0] !== b.path[i][0] || a.path[i][1] !== b.path[i][1]) return false;
    }
    return true;
  }

  function findLegalMove(b, player, candidateMove) {
    if (!candidateMove || !Array.isArray(candidateMove.from) || !Array.isArray(candidateMove.path)) {
      return null;
    }
    const legal = generateMoves(b, player);
    for (const m of legal) {
      if (movesEqual(m, candidateMove)) return m;
    }
    return null;
  }

  function posKey(b, player) {
    let s = '';
    for (let r = 0; r < 8; r++) {
      if (r > 0) s += ';';
      s += b[r].join(',');
    }
    return s + '|' + player;
  }

  function counts(b) {
    let white = 0, black = 0, whiteKings = 0, blackKings = 0, bad = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = b[r][c];
        if (!p) continue;
        if ((p !== 1 && p !== -1 && p !== 2 && p !== -2) || (r + c) % 2 === 0) bad++;
        if (p > 0) {
          white++;
          if (p === 2) whiteKings++;
        } else {
          black++;
          if (p === -2) blackKings++;
        }
      }
    }
    return { white, black, whiteKings, blackKings, total: white + black, bad };
  }

  // Conservation Guard (read-only verification of piece conservation, color, type, square)
  function gExpectedStep(b, from, to, victim) {
    const e = copyBoard(b);
    let p = e[from[0]][from[1]];
    e[from[0]][from[1]] = 0;
    if (victim) e[victim[0]][victim[1]] = 0;
    if (Math.abs(p) === 1 && ((p === 1 && to[0] === 0) || (p === -1 && to[0] === 7))) {
      p *= 2;
    }
    e[to[0]][to[1]] = p;
    return e;
  }

  function gCompare(exp, act) {
    const diffs = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (exp[r][c] !== act[r][c]) {
          diffs.push({ r, c, expected: exp[r][c], actual: act[r][c] });
        }
      }
    }
    const se = counts(exp);
    const sa = counts(act);
    const ok = diffs.length === 0 && sa.bad === 0 &&
      se.total === sa.total && se.white === sa.white && se.black === sa.black &&
      se.whiteKings === sa.whiteKings && se.blackKings === sa.blackKings;
    return { ok, diffs, expected: se, actual: sa };
  }

  function guardStep(before, from, to, victim, after) {
    const mover = before[from[0]][from[1]];
    if (!mover) return { ok: false, reason: 'missing_mover' };
    if (victim) {
      const v = before[victim[0]][victim[1]];
      if (!v || side(v) === side(mover)) {
        return { ok: false, reason: 'invalid_victim', victim };
      }
    }
    return gCompare(gExpectedStep(before, from, to, victim), after);
  }

  function guardMove(before, m, applyFn) {
    const fn = applyFn || applyMove;
    let cur = before;
    let f = m.from;
    for (let i = 0; i < m.path.length; i++) {
      const part = {
        from: m.from,
        path: m.path.slice(0, i + 1),
        captures: m.captures.slice(0, i + 1),
        promote: false
      };
      const act = fn(before, part);
      const vic = m.captures[i] || null;
      if (vic) {
        const v = cur[vic[0]][vic[1]];
        if (!v || side(v) === side(cur[f[0]][f[1]])) {
          return { ok: false, reason: 'invalid_victim', step: i, victim: vic };
        }
      }
      const exp = gExpectedStep(cur, f, m.path[i], vic);
      const cmp = gCompare(exp, act);
      if (!cmp.ok) {
        return Object.assign({ step: i }, cmp);
      }
      cur = exp;
      f = m.path[i];
    }
    return { ok: true };
  }

  /**
   * Static evaluation from the perspective of `perspective` (+1 = white, -1 = black).
   * Exact v1.1 weights preserved: man=100 + 3.3*advancement, king=205, center=+5, corner=+2.
   */
  function evaluate(b, perspective) {
    const persp = perspective === 1 ? 1 : -1;
    let score = 0;
    let white = 0, black = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = b[r][c];
        if (!p) continue;
        if (p > 0) white++; else black++;
        const sign = side(p) === persp ? 1 : -1;
        const king = Math.abs(p) === 2;
        let v = king ? 205 : 100;
        if (!king) v += (p < 0 ? r : 7 - r) * 3.3;
        if (r >= 2 && r <= 5 && c >= 2 && c <= 5) v += 5;
        if ((r === 0 || r === 7) && (c === 0 || c === 7)) v += 2;
        score += sign * v;
      }
    }
    if (persp === -1) {
      if (white === 0) return 100000;
      if (black === 0) return -100000;
    } else {
      if (black === 0) return 100000;
      if (white === 0) return -100000;
    }
    return score;
  }

  function orderScore(m) {
    let s = (m.captures ? m.captures.length : 0) * 1000;
    if (m.promote) s += 180;
    const last = m.path[m.path.length - 1];
    if (last[0] >= 2 && last[0] <= 5 && last[1] >= 2 && last[1] <= 5) s += 10;
    return s;
  }

  function ordered(moves) {
    return moves.slice().sort((a, z) => orderScore(z) - orderScore(a));
  }

  function search(b, player, depth, alpha, beta, ply, ctx) {
    ctx.nodes++;
    if ((ctx.nodes & 127) === 0 && Date.now() > ctx.deadline) {
      throw new Error('timeout');
    }
    const key = posKey(b, player) + '#' + depth;
    const cached = ctx.tt.get(key);
    if (cached !== undefined) return cached;

    const moves = generateMoves(b, player);
    if (!moves.length) {
      return player === ctx.aiSide ? -100000 + ply : 100000 - ply;
    }
    if (depth === 0) {
      return evaluate(b, ctx.aiSide);
    }

    const list = ordered(moves);
    const a0 = alpha, b0 = beta;
    const isMax = player === ctx.aiSide;
    let best = isMax ? -Infinity : Infinity;
    for (const m of list) {
      const val = search(applyMove(b, m), -player, depth - 1, alpha, beta, ply + 1, ctx);
      if (isMax) {
        if (val > best) best = val;
        if (best > alpha) alpha = best;
      } else {
        if (val < best) best = val;
        if (best < beta) beta = best;
      }
      if (beta <= alpha) break;
    }
    if (alpha === a0 && beta === b0 && ctx.tt.size < 22000) {
      ctx.tt.set(key, best);
    }
    return best;
  }

  /**
   * Choose best move for `aiSide` (+1 or -1) using exact v1.1 AI level budgets.
   */
  function chooseAI(b, legalMoves, aiSide, difficulty, maxMs) {
    const moves = legalMoves || generateMoves(b, aiSide);
    const list = ordered(moves);
    if (!list.length) return null;
    if (list.length === 1) return list[0];

    const cfg = AI_LEVELS[difficulty] || AI_LEVELS.legendary;
    const budget = Math.max(0, Math.min(cfg.ms, typeof maxMs === 'number' ? maxMs : Infinity));
    let best = list[0];
    const ctx = {
      nodes: 0,
      aiSide: aiSide === 1 ? 1 : -1,
      deadline: Date.now() + budget,
      tt: new Map()
    };

    for (let depth = 1; depth <= cfg.depth; depth++) {
      try {
        let candidate = list[0];
        let top = -Infinity;
        let alpha = -Infinity;
        const beta = Infinity;
        for (const m of list) {
          const val = search(applyMove(b, m), -ctx.aiSide, depth - 1, alpha, beta, 1, ctx);
          if (val > top) {
            top = val;
            candidate = m;
          }
          if (val > alpha) alpha = val;
        }
        best = candidate;
        if (Date.now() > ctx.deadline) break;
      } catch (_e) {
        break;
      }
    }
    return best;
  }

  /**
   * Score all legal moves from `moverSide` perspective (used by the Checkers Move Analyzer).
   */
  function scoreAllMoves(b, moverSide, depth, maxMs) {
    const moves = ordered(generateMoves(b, moverSide));
    if (!moves.length) return [];
    const ctx = {
      nodes: 0,
      aiSide: moverSide === 1 ? 1 : -1,
      deadline: Date.now() + (maxMs || 450),
      tt: new Map()
    };
    const results = [];
    for (const m of moves) {
      let score;
      try {
        const nextB = applyMove(b, m);
        const oppMoves = generateMoves(nextB, -moverSide);
        if (!oppMoves.length) {
          score = 100000;
        } else {
          score = search(nextB, -moverSide, Math.max(0, depth - 1), -Infinity, Infinity, 1, ctx);
        }
      } catch (_e) {
        score = evaluate(applyMove(b, m), ctx.aiSide);
      }
      results.push({ move: m, score });
    }
    results.sort((a, z) => z.score - a.score);
    return results;
  }

  /**
   * Check terminal state after a move has been applied and turn switched to `nextTurn`.
   */
  function checkTerminal(b, nextTurn, repetitions, noProgress) {
    const c = counts(b);
    if (c.white === 0) return { gameOver: true, winner: -1, reason: 'no_pieces' };
    if (c.black === 0) return { gameOver: true, winner: 1, reason: 'no_pieces' };
    const key = posKey(b, nextTurn);
    if (repetitions && (repetitions[key] || 0) >= 3) {
      return { gameOver: true, winner: 0, reason: 'repetition' };
    }
    if (noProgress >= 80) {
      return { gameOver: true, winner: 0, reason: 'no_progress' };
    }
    const nextMoves = generateMoves(b, nextTurn);
    if (!nextMoves.length) {
      return { gameOver: true, winner: -nextTurn, reason: 'no_moves' };
    }
    return { gameOver: false, winner: 0, reason: '', legalMoves: nextMoves };
  }

  return {
    APP_VERSION,
    BOARD_SIZE,
    KING_DIRS,
    AI_LEVELS,
    inside,
    side,
    copyBoard,
    initialBoard,
    directions,
    squareName,
    formatMoveNotation,
    captureDfs,
    generateMoves,
    applyMove,
    movesEqual,
    findLegalMove,
    posKey,
    counts,
    guardStep,
    guardMove,
    evaluate,
    orderScore,
    ordered,
    search,
    chooseAI,
    scoreAllMoves,
    checkTerminal
  };
});
