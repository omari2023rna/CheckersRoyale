/**
 * Checkers Royale 2.00 — Custom Checkers Move Analyzer
 * Pure checkers evaluation (NO Stockfish / NO chess engine).
 *
 * Approved classifications ONLY:
 *   Royal       !!!  purple  (#6d28d9 badge / rgba(196,181,253,0.72) square)
 *   Masterpiece !!   gold    (#b45309 badge / rgba(253,224,71,0.58) square)
 *   Excellent   !    green   (#15803d badge / rgba(134,239,172,0.55) square)
 *   Solid       ✓    blue    (#1d4ed8 badge / rgba(147,197,253,0.52) square)
 *   Mistake     ?    orange  (#c2410c badge / rgba(253,186,116,0.62) square)
 *   Blunder     ??   red     (#b91c1c badge / rgba(252,165,165,0.68) square)
 *   Opening     ◇    gray    (#4b5563 badge / rgba(229,231,235,0.55) square)
 *                    — EXCLUSIVE independent classification (Chess.com "Book" principle).
 *                      NEVER combined with any quality rating.
 *                      Matched strictly against the documented 8x8 checkers opening book below
 *                      (continuous move-sequence prefix from initial board only).
 */
(function (root, factory) {
  const engine = (typeof module === 'object' && module.exports)
    ? require('./engine.js')
    : root.CheckersEngine;
  const api = factory(engine);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CheckersAnalyzer = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Engine) {
  'use strict';

  const RATINGS = {
    Royal: {
      key: 'Royal',
      symbol: '!!!',
      color: 'purple',
      badgeBg: '#6d28d9',
      badgeText: '#ffffff',
      squareBg: 'rgba(196, 181, 253, 0.72)'
    },
    Masterpiece: {
      key: 'Masterpiece',
      symbol: '!!',
      color: 'gold',
      badgeBg: '#b45309',
      badgeText: '#fef9c3',
      squareBg: 'rgba(253, 224, 71, 0.58)'
    },
    Excellent: {
      key: 'Excellent',
      symbol: '!',
      color: 'green',
      badgeBg: '#15803d',
      badgeText: '#ffffff',
      squareBg: 'rgba(134, 239, 172, 0.55)'
    },
    Solid: {
      key: 'Solid',
      symbol: '✓',
      color: 'blue',
      badgeBg: '#1d4ed8',
      badgeText: '#ffffff',
      squareBg: 'rgba(147, 197, 253, 0.52)'
    },
    Mistake: {
      key: 'Mistake',
      symbol: '?',
      color: 'orange',
      badgeBg: '#c2410c',
      badgeText: '#ffffff',
      squareBg: 'rgba(253, 186, 116, 0.62)'
    },
    Blunder: {
      key: 'Blunder',
      symbol: '??',
      color: 'red',
      badgeBg: '#b91c1c',
      badgeText: '#ffffff',
      squareBg: 'rgba(252, 165, 165, 0.68)'
    },
    Opening: {
      key: 'Opening',
      symbol: '◇',
      color: 'gray',
      badgeBg: '#4b5563',
      badgeText: '#ffffff',
      squareBg: 'rgba(229, 231, 235, 0.55)'
    }
  };

  const RATING_ORDER = ['Royal', 'Masterpiece', 'Excellent', 'Solid', 'Mistake', 'Blunder', 'Opening'];

  /**
   * Documented 8x8 Checkers Opening Book (White moves first, a1..h8 dark squares).
   * Adapted from classic Russian Draughts (Shashki) opening theory — every single ply
   * is verified legal under Checkers Royale rules (flying kings, forward-only man captures).
   *
   * Source & Scope Limitation:
   *   Curated core book of 19 classic named lines (4–10 plies deep), NOT an exhaustive
   *   master-game database. Once a game deviates from these sequences, subsequent moves
   *   immediately leave "Opening" and revert to the 6 quality ratings.
   */
  const OPENING_BOOK = [
    { name: { ar: 'افتتاحية المدينة', en: 'City Opening', fr: 'Ouverture de la Ville' }, moves: ['c3-d4', 'd6-c5', 'b2-c3', 'f6-g5', 'g3-f4', 'g7-f6'] },
    { name: { ar: 'افتتاحية المدينة (تفريع b6-a5)', en: 'City Opening (b6-a5 Line)', fr: 'Ouverture de la Ville (b6-a5)' }, moves: ['c3-d4', 'd6-c5', 'b2-c3', 'c7-d6', 'c3-b4', 'b6-a5'] },
    { name: { ar: 'مناورة كوكوييف', en: 'Kukuev Gambit', fr: 'Gambit de Koukouïev' }, moves: ['c3-d4', 'f6-g5', 'd4-c5', 'b6xd4', 'e3xc5', 'd6xb4', 'a3xc5', 'g5-f4', 'g3xe5'] },
    { name: { ar: 'دفاع كييف', en: 'Kiev Defense', fr: 'Défense de Kiev' }, moves: ['c3-d4', 'f6-g5', 'b2-c3', 'g7-f6', 'c3-b4', 'g5-h4', 'd4-c5', 'b6xd4', 'e3xc5', 'c7-b6'] },
    { name: { ar: 'المواجهة الوسطى', en: 'Central Collision', fr: 'Collision Centrale' }, moves: ['c3-d4', 'f6-e5', 'd4xf6', 'g7xe5'] },
    { name: { ar: 'افتتاحية الجناح المتقاطع', en: 'Cross Flank Opening', fr: 'Ouverture de Flanc Croisé' }, moves: ['c3-b4', 'f6-g5', 'g3-f4', 'g5-h4', 'b2-c3', 'g7-f6'] },
    { name: { ar: 'تبادل الجناح المتقاطع', en: 'Cross Flank Exchange', fr: 'Échange du Flanc Croisé' }, moves: ['c3-b4', 'd6-c5', 'b4xd6', 'c7xe5'] },
    { name: { ar: 'تبادل الجناح المتقاطع (e7xc5)', en: 'Cross Flank (e7xc5 Line)', fr: 'Flanc Croisé (e7xc5)' }, moves: ['c3-b4', 'd6-c5', 'b4xd6', 'e7xc5'] },
    { name: { ar: 'الوسط المباشر (e3-d4)', en: 'Direct Center (e3-d4)', fr: 'Centre Direct (e3-d4)' }, moves: ['e3-d4', 'f6-e5', 'd4xf6', 'g7xe5', 'g3-f4', 'e5xg3', 'h2xf4'] },
    { name: { ar: 'الوسط المباشر (تفريع g5)', en: 'Direct Center (g5 Line)', fr: 'Centre Direct (g5)' }, moves: ['e3-d4', 'f6-g5', 'd2-e3', 'g7-f6', 'd4-e5', 'f6xd4', 'c3xe5'] },
    { name: { ar: 'الوسط المباشر (تفريع d6-c5)', en: 'Direct Center (d6-c5 Line)', fr: 'Centre Direct (d6-c5)' }, moves: ['e3-d4', 'd6-c5', 'c3-b4', 'c5xe3', 'd2xf4'] },
    { name: { ar: 'الوسط الأيمن (g3-f4 d6-c5)', en: 'Right Center (g3-f4)', fr: 'Centre Droit (g3-f4)' }, moves: ['g3-f4', 'd6-c5', 'c3-d4', 'c7-d6', 'b2-c3', 'f6-g5'] },
    { name: { ar: 'الوسط الأيمن (g3-f4 f6-g5)', en: 'Right Center Counter', fr: 'Contre Centre Droit' }, moves: ['g3-f4', 'f6-g5', 'f4-e5', 'd6xf4', 'c3-d4'] },
    { name: { ar: 'الوسط الأيمن (e3-f4 f6-g5)', en: 'Right Center (e3-f4)', fr: 'Centre Droit (e3-f4)' }, moves: ['e3-f4', 'f6-g5', 'g3-h4', 'g5xe3', 'd2xf4'] },
    { name: { ar: 'الوسط الأيمن (e3-f4 d6-c5)', en: 'Right Center Exchange', fr: 'Échange Centre Droit' }, moves: ['e3-f4', 'd6-c5', 'f4-e5', 'f6xd4', 'c3xe5'] },
    { name: { ar: 'الجناح الأيسر (b6-a5)', en: 'Left Flank (b6-a5)', fr: 'Flanc Gauche (b6-a5)' }, moves: ['c3-d4', 'b6-a5', 'b2-c3', 'a7-b6', 'd4-c5', 'b6xd4xb2'] },
    { name: { ar: 'الجناح الأيسر (b6-c5)', en: 'Left Flank (b6-c5)', fr: 'Flanc Gauche (b6-c5)' }, moves: ['c3-d4', 'b6-c5', 'd4xb6', 'a7xc5'] },
    { name: { ar: 'الجناح الكلاسيكي (g3-h4)', en: 'Classic Wing (g3-h4)', fr: 'Aile Classique (g3-h4)' }, moves: ['g3-h4', 'd6-c5', 'c3-d4', 'c7-d6', 'b2-c3', 'b6-a5'] },
    { name: { ar: 'مضاد الجناح (a3-b4)', en: 'Wing Counter (a3-b4)', fr: 'Contre d’Aile (a3-b4)' }, moves: ['a3-b4', 'f6-g5', 'b2-a3', 'g7-f6', 'b4-c5', 'd6xb4', 'c3xa5'] }
  ];

  // Build trie from OPENING_BOOK for strict continuous prefix matching
  const BOOK_ROOT = { children: Object.create(null), opening: null };
  for (const line of OPENING_BOOK) {
    let node = BOOK_ROOT;
    for (const mv of line.moves) {
      if (!node.children[mv]) {
        node.children[mv] = { children: Object.create(null), opening: line.name };
      }
      node = node.children[mv];
    }
  }

  /**
   * Check whether move sequence history[0..plyIndex] continuously matches
   * the checkers opening book from move 1.
   * Returns { inBook: boolean, name: {ar,en,fr}|null }
   */
  function lookupOpening(moveNotations, plyIndex) {
    if (!Array.isArray(moveNotations) || plyIndex < 0 || plyIndex >= moveNotations.length) {
      return { inBook: false, name: null };
    }
    let node = BOOK_ROOT;
    for (let i = 0; i <= plyIndex; i++) {
      const mv = moveNotations[i];
      if (!mv || !node.children[mv]) {
        return { inBook: false, name: null };
      }
      node = node.children[mv];
    }
    return { inBook: true, name: node.opening };
  }

  function hasImmediateThreat(board, oppSide) {
    const oppMoves = Engine.generateMoves(board, oppSide);
    return oppMoves.some(m => m.captures && m.captures.length > 0);
  }

  function getOpeningLabel(openingName, lang) {
    if (!openingName) return '';
    if (typeof openingName === 'string') return openingName;
    return openingName[lang] || openingName.en || openingName.ar || '';
  }

  function reasonText(rating, isOpening, ctx, lang) {
    const L = lang || 'ar';
    const opName = getOpeningLabel(ctx && ctx.openingName, L);
    const M = {
      ar: {
        Royal: 'نقلة استثنائية نادرة تصنع فرقاً تكتيكياً حاسماً مقارنةً بجميع البدائل.',
        Masterpiece: 'نقلة دقيقة وقوية جداً تتفوق بوضوح على البدائل القانونية.',
        Excellent: 'نقلة ممتازة وقريبة جداً من أفضل خيار متاح على الرقعة.',
        Solid: 'نقلة سليمة ومتوازنة تحافظ على وضعية جيدة دون أخطاء مؤثرة.',
        Mistake: 'نقلة خاطئة تفقد أفضلية ملحوظة وتمنح الخصم فرصة أفضل.',
        Blunder: 'خطأ فادح يؤدي إلى خسارة مادة أو أفضلية كبيرة دون تعويض.',
        Opening: 'نقلة ضمن تسلسل افتتاحي معروف ومعتمد في لعبة الداما.',
        forced: ' (نقلة إجبارية وحيدة)',
        multiCap: ' مع أسر متعدد حاسم',
        promo: ' مع ترقية إلى ملك طائر'
      },
      en: {
        Royal: 'A rare extraordinary move creating a decisive tactical swing over every alternative.',
        Masterpiece: 'A very strong, precise move clearly outperforming legal alternatives.',
        Excellent: 'An excellent move very close to the best available option.',
        Solid: 'A solid, balanced move keeping a sound position without costly errors.',
        Mistake: 'A mistake that drops noticeable advantage and improves the opponent’s position.',
        Blunder: 'A blunder causing major material or positional loss without compensation.',
        Opening: 'A move matching a recognized, documented checkers opening sequence.',
        forced: ' (only legal move)',
        multiCap: ' with a decisive multi-capture',
        promo: ' with promotion to flying king'
      },
      fr: {
        Royal: 'Un coup exceptionnel et rare créant un avantage tactique décisif.',
        Masterpiece: 'Un coup très fort et précis surpassant nettement les alternatives.',
        Excellent: 'Un excellent coup très proche de la meilleure option légale.',
        Solid: 'Un coup solide maintenant une position saine sans erreur notable.',
        Mistake: 'Une erreur qui cède un avantage sensible à l’adversaire.',
        Blunder: 'Une gaffe entraînant une perte matérielle ou stratégique majeure.',
        Opening: 'Un coup appartenant à une séquence d’ouverture reconnue aux dames.',
        forced: ' (seul coup légal)',
        multiCap: ' avec une rafle décisive',
        promo: ' avec promotion en dame volante'
      }
    };
    const t = M[L] || M.en;
    if (rating === 'Opening' || isOpening) {
      return opName ? `${t.Opening} (${opName})` : t.Opening;
    }
    let txt = t[rating] || t.Solid;
    if (ctx && ctx.forced) txt += t.forced;
    else if (ctx && ctx.captures >= 2) txt += t.multiCap;
    else if (ctx && ctx.promote) txt += t.promo;
    return txt;
  }

  /**
   * Analyze a single completed move record.
   * moveRec: { moveNumber, turn, from, path, captures, promote, boardBefore, boardAfter, notation? }
   * options.prefixNotations: array of notations from move 1 up to plyIndex (required for continuous Opening book lookup).
   */
  function analyzeMove(moveRec, plyIndex, opts) {
    const options = opts || {};
    const bBefore = moveRec.boardBefore;
    const mover = moveRec.turn;
    const dest = moveRec.path[moveRec.path.length - 1];
    const playedNotation = moveRec.notation || Engine.formatMoveNotation(moveRec);

    // 1. Check strict continuous checkers opening book FIRST (EXCLUSIVE rating — Chess.com Book principle!)
    const prefix = Array.isArray(options.prefixNotations)
      ? options.prefixNotations
      : (plyIndex === 0 ? [playedNotation] : null);
    const bookHit = prefix ? lookupOpening(prefix, plyIndex) : { inBook: false, name: null };

    if (bookHit.inBook) {
      const r = RATINGS.Opening;
      const ctx = { forced: false, captures: (moveRec.captures || []).length, promote: !!moveRec.promote, openingName: bookHit.name };
      return {
        moveIndex: plyIndex,
        turn: mover,
        dest: dest.slice(),
        rating: 'Opening',
        symbol: r.symbol,
        color: r.color,
        badgeBg: r.badgeBg,
        badgeText: r.badgeText,
        squareBg: r.squareBg,
        isOpening: true,
        openingName: bookHit.name,
        score: null,
        bestScore: null,
        delta: 0,
        gapToSecond: 0,
        forced: false,
        playedNotation,
        bestNotation: playedNotation,
        reason: reasonText('Opening', true, ctx, options.lang),
        reasonKey: { rating: 'Opening', isOpening: true, forced: false, captures: ctx.captures, promote: ctx.promote, openingName: bookHit.name }
      };
    }

    // 2. Outside the opening book -> standard 6 quality ratings ONLY (never Opening!)
    const depth = options.depth || 3;
    const maxMs = options.maxMs || 260;
    const legal = Engine.generateMoves(bBefore, mover);
    const scored = Engine.scoreAllMoves(bBefore, mover, depth, maxMs);
    if (!scored.length) {
      return null;
    }

    const bestEntry = scored[0];
    const secondEntry = scored.length > 1 ? scored[1] : null;
    let playedEntry = scored.find(s => Engine.movesEqual(s.move, moveRec));
    if (!playedEntry) {
      const val = Engine.evaluate(moveRec.boardAfter, mover);
      playedEntry = { move: moveRec, score: val };
    }

    const bestScore = bestEntry.score;
    const playedScore = playedEntry.score;
    const delta = bestScore - playedScore; // >= 0 loss relative to best move
    const gapToSecond = secondEntry ? (bestScore - secondEntry.score) : 0;
    const forced = legal.length === 1;
    const captures = moveRec.captures ? moveRec.captures.length : 0;
    const oppThreatAfter = hasImmediateThreat(moveRec.boardAfter, -mover);
    const isBest = Engine.movesEqual(bestEntry.move, moveRec);

    let rating = 'Solid';
    if (forced) {
      rating = 'Solid';
    } else if (delta >= 140 || (bestScore > 50000 && playedScore < 50000) || (playedScore < -50000 && bestScore > -50000)) {
      rating = 'Blunder';
    } else if (delta >= 50 || (delta >= 38 && oppThreatAfter)) {
      rating = 'Mistake';
    } else if (
      isBest &&
      legal.length >= 3 &&
      (
        (gapToSecond >= 165 && (captures >= 2 || moveRec.promote || bestScore >= 120)) ||
        (bestScore > 50000 && (!secondEntry || secondEntry.score < 50000))
      )
    ) {
      rating = 'Royal';
    } else if (
      isBest &&
      legal.length >= 2 &&
      (
        gapToSecond >= 75 ||
        (captures >= 2 && gapToSecond >= 40) ||
        (moveRec.promote && gapToSecond >= 50)
      )
    ) {
      rating = 'Masterpiece';
    } else if (delta <= 10 && legal.length >= 2 && (isBest || gapToSecond <= 25)) {
      rating = 'Excellent';
    } else if (delta < 50) {
      rating = 'Solid';
    }

    const r = RATINGS[rating];
    const bestNotation = Engine.formatMoveNotation(bestEntry.move);
    const ctx = { forced, captures, promote: !!moveRec.promote, openingName: null };

    return {
      moveIndex: plyIndex,
      turn: mover,
      dest: dest.slice(),
      rating: r.key,
      symbol: r.symbol,
      color: r.color,
      badgeBg: r.badgeBg,
      badgeText: r.badgeText,
      squareBg: r.squareBg,
      isOpening: false,
      openingName: null,
      score: Math.round(playedScore),
      bestScore: Math.round(bestScore),
      delta: Math.round(delta),
      gapToSecond: Math.round(gapToSecond),
      forced,
      playedNotation,
      bestNotation,
      reason: reasonText(rating, false, ctx, options.lang),
      reasonKey: { rating, isOpening: false, forced, captures, promote: !!moveRec.promote, openingName: null }
    };
  }

  function summarizeAnalyses(list) {
    const counts = {
      Royal: 0,
      Masterpiece: 0,
      Excellent: 0,
      Solid: 0,
      Mistake: 0,
      Blunder: 0,
      Opening: 0
    };
    const bySide = {
      white: { ...counts },
      black: { ...counts }
    };
    for (const a of list) {
      if (!a) continue;
      // Exclusive count: Opening is counted ONLY as Opening, never doubled into a quality rating
      if (counts[a.rating] !== undefined) counts[a.rating]++;
      const s = a.turn === 1 ? bySide.white : bySide.black;
      if (s[a.rating] !== undefined) s[a.rating]++;
    }
    return { total: counts, bySide };
  }

  /**
   * Non-blocking progressive analysis runner (browser & Node friendly).
   */
  function analyzeGameAsync(history, opts, onProgress, onDone) {
    const options = opts || {};
    const token = options.token;
    const isCancelled = options.isCancelled || (() => false);
    const cache = options.cache || new Map();
    const results = new Array(history.length);
    const prefixNotations = history.map(rec => rec.notation || Engine.formatMoveNotation(rec));
    let idx = 0;

    function step() {
      if (isCancelled(token)) return;
      if (idx >= history.length) {
        if (onDone) onDone(results, summarizeAnalyses(results));
        return;
      }
      const rec = history[idx];
      const prefixKey = prefixNotations.slice(0, idx + 1).join(',');
      const cacheKey = 'v2|' + prefixKey + '|' + Engine.posKey(rec.boardBefore, rec.turn);
      let entry = cache.get(cacheKey);
      if (!entry) {
        entry = analyzeMove(rec, idx, {
          depth: options.depth || 3,
          maxMs: options.maxMs || 220,
          lang: options.lang || 'ar',
          prefixNotations
        });
        if (entry) cache.set(cacheKey, entry);
      }
      results[idx] = entry;
      if (onProgress) onProgress(idx, entry, results);
      idx++;
      setTimeout(step, 0);
    }

    setTimeout(step, 0);
  }

  return {
    RATINGS,
    RATING_ORDER,
    OPENING_BOOK,
    lookupOpening,
    reasonText,
    analyzeMove,
    summarizeAnalyses,
    analyzeGameAsync
  };
});
