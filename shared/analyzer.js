/**
 * Checkers Royale 2.0 — Pure Checkers Move Analyzer & Game Review Engine
 * ZERO chess engine / ZERO Stockfish / ZERO fabricated lines.
 *
 * Approved classifications ONLY (7 exclusive categories):
 *   Royal       !!!  purple  (#6d28d9 badge / rgba(196,181,253,0.72) square)
 *   Masterpiece !!   gold    (#b45309 badge / rgba(253,224,71,0.58) square)
 *   Excellent   !    green   (#15803d badge / rgba(134,239,172,0.55) square)
 *   Solid       ✓    blue    (#1d4ed8 badge / rgba(147,197,253,0.52) square)
 *   Mistake     ?    orange  (#c2410c badge / rgba(253,186,116,0.62) square)
 *   Blunder     ??   red     (#b91c1c badge / rgba(252,165,165,0.68) square)
 *   Opening     ◇    gray    (#4b5563 badge / rgba(229,231,235,0.55) square)
 *                    — INDEPENDENT exclusive classification (rendered with open-book SVG icon).
 *                      NEVER combined with Excellent/Solid for the same move.
 *                      Awarded strictly when the continuous opening-book prefix AND board
 *                      development state qualify AND the move is NOT a Mistake or Blunder.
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
      badgeRing: '#a78bfa',
      badgeTint: 'rgba(109, 40, 217, 0.18)',
      badgeText: '#ffffff',
      squareBg: 'rgba(196, 181, 253, 0.72)'
    },
    Masterpiece: {
      key: 'Masterpiece',
      symbol: '!!',
      color: 'gold',
      badgeBg: '#b45309',
      badgeRing: '#facc15',
      badgeTint: 'rgba(234, 179, 8, 0.18)',
      badgeText: '#fef9c3',
      squareBg: 'rgba(253, 224, 71, 0.58)'
    },
    Excellent: {
      key: 'Excellent',
      symbol: '!',
      color: 'green',
      badgeBg: '#15803d',
      badgeRing: '#4ade80',
      badgeTint: 'rgba(22, 163, 74, 0.16)',
      badgeText: '#ffffff',
      squareBg: 'rgba(134, 239, 172, 0.55)'
    },
    Solid: {
      key: 'Solid',
      symbol: '✓',
      color: 'blue',
      badgeBg: '#1d4ed8',
      badgeRing: '#60a5fa',
      badgeTint: 'rgba(37, 99, 235, 0.16)',
      badgeText: '#ffffff',
      squareBg: 'rgba(147, 197, 253, 0.52)'
    },
    Mistake: {
      key: 'Mistake',
      symbol: '?',
      color: 'orange',
      badgeBg: '#c2410c',
      badgeRing: '#fb923c',
      badgeTint: 'rgba(234, 88, 12, 0.16)',
      badgeText: '#ffffff',
      squareBg: 'rgba(253, 186, 116, 0.62)'
    },
    Blunder: {
      key: 'Blunder',
      symbol: '??',
      color: 'red',
      badgeBg: '#b91c1c',
      badgeRing: '#f87171',
      badgeTint: 'rgba(220, 38, 38, 0.18)',
      badgeText: '#ffffff',
      squareBg: 'rgba(252, 165, 165, 0.68)'
    },
    Opening: {
      key: 'Opening',
      symbol: '◇',
      color: 'gray',
      badgeBg: '#4b5563',
      badgeRing: '#9ca3af',
      badgeTint: 'rgba(107, 114, 128, 0.18)',
      badgeText: '#f3f4f6',
      squareBg: 'rgba(229, 231, 235, 0.55)'
    }
  };

  const RATING_ORDER = ['Royal', 'Masterpiece', 'Excellent', 'Solid', 'Mistake', 'Blunder', 'Opening'];
  const CENTER_SQUARES = new Set(['c3', 'd4', 'e3', 'f4', 'c5', 'd6', 'e5', 'f6']);

  /**
   * Documented 8x8 Checkers Opening Book (White moves first, a1..h8 dark squares).
   * Adapted from classic Russian Draughts opening theory — every single ply is legal
   * under Checkers Royale rules (flying kings, forward-first man captures with 4-dir continuation).
   */
  const OPENING_BOOK = [
    { name: { en: 'City Opening', ar: 'افتتاحية المدينة', es: 'Apertura de la Ciudad', fr: 'Ouverture de la Ville', de: 'Stadteröffnung', pt: 'Abertura da Cidade', ru: 'Городская партия', zh: '城市开局', ja: 'シティ・オープニング', ko: '시티 오프닝' }, moves: ['c3-d4', 'd6-c5', 'b2-c3', 'f6-g5', 'g3-f4', 'g7-f6'] },
    { name: { en: 'City Opening (b6-a5 Line)', ar: 'افتتاحية المدينة (تفريع b6-a5)', es: 'Apertura de la Ciudad (b6-a5)', fr: 'Ouverture de la Ville (b6-a5)', de: 'Stadteröffnung (b6-a5)', pt: 'Abertura da Cidade (b6-a5)', ru: 'Городская партия (b6-a5)', zh: '城市开局 (b6-a5变例)', ja: 'シティ・オープニング (b6-a5)', ko: '시티 오프닝 (b6-a5)' }, moves: ['c3-d4', 'd6-c5', 'b2-c3', 'c7-d6', 'c3-b4', 'b6-a5'] },
    { name: { en: 'Kukuev Gambit', ar: 'مناورة كوكوييف', es: 'Gambito de Kukuyev', fr: 'Gambit de Koukouïev', de: 'Kukujew-Gambit', pt: 'Gambito de Kukuev', ru: 'Гамбит Кукуева', zh: '库库耶夫弃子', ja: 'ククエフ・ギャンビット', ko: '쿠쿠예프 갬빗' }, moves: ['c3-d4', 'f6-g5', 'd4-c5', 'b6xd4', 'e3xc5', 'd6xb4', 'a3xc5', 'g5-f4', 'g3xe5'] },
    { name: { en: 'Kiev Defense', ar: 'دفاع كييف', es: 'Defensa de Kiev', fr: 'Défense de Kiev', de: 'Kiewer Verteidigung', pt: 'Defesa de Kiev', ru: 'Киевская защита', zh: '基辅防御', ja: 'キーウ防御', ko: '키이우 방어' }, moves: ['c3-d4', 'f6-g5', 'b2-c3', 'g7-f6', 'c3-b4', 'g5-h4', 'd4-c5', 'b6xd4', 'e3xc5', 'c7-b6'] },
    { name: { en: 'Central Collision', ar: 'المواجهة الوسطى', es: 'Colisión Central', fr: 'Collision Centrale', de: 'Zentraler Zusammenstoß', pt: 'Colisão Central', ru: 'Центральное столкновение', zh: '中央对撞', ja: 'セントラル・コリジョン', ko: '센트럴 충돌' }, moves: ['c3-d4', 'f6-e5', 'd4xf6', 'g7xe5'] },
    { name: { en: 'Cross Flank Opening', ar: 'افتتاحية الجناح المتقاطع', es: 'Apertura de Flanco Cruzado', fr: 'Ouverture de Flanc Croisé', de: 'Kreuzflügel-Eröffnung', pt: 'Abertura de Flanco Cruzado', ru: 'Перекрёстный фланг', zh: '交叉侧翼开局', ja: 'クロスフランク開局', ko: '크로스 플랭크 오프닝' }, moves: ['c3-b4', 'f6-g5', 'g3-f4', 'g5-h4', 'b2-c3', 'g7-f6'] },
    { name: { en: 'Cross Flank Exchange', ar: 'تبادل الجناح المتقاطع', es: 'Intercambio de Flanco Cruzado', fr: 'Échange du Flanc Croisé', de: 'Kreuzflügel-Abtausch', pt: 'Troca de Flanco Cruzado', ru: 'Размен на перекрёстном фланге', zh: '交叉侧翼交换', ja: 'クロスフランク交換', ko: '크로스 플랭크 교환' }, moves: ['c3-b4', 'd6-c5', 'b4xd6', 'c7xe5'] },
    { name: { en: 'Cross Flank (e7xc5 Line)', ar: 'تبادل الجناح المتقاطع (e7xc5)', es: 'Flanco Cruzado (e7xc5)', fr: 'Flanc Croisé (e7xc5)', de: 'Kreuzflügel (e7xc5)', pt: 'Flanco Cruzado (e7xc5)', ru: 'Перекрёстный фланг (e7xc5)', zh: '交叉侧翼 (e7xc5)', ja: 'クロスフランク (e7xc5)', ko: '크로스 플랭크 (e7xc5)' }, moves: ['c3-b4', 'd6-c5', 'b4xd6', 'e7xc5'] },
    { name: { en: 'Direct Center (e3-d4)', ar: 'الوسط المباشر (e3-d4)', es: 'Centro Directo (e3-d4)', fr: 'Centre Direct (e3-d4)', de: 'Direktes Zentrum (e3-d4)', pt: 'Centro Direto (e3-d4)', ru: 'Прямой центр (e3-d4)', zh: '直中开局 (e3-d4)', ja: 'ダイレクトセンター (e3-d4)', ko: '다이렉트 센터 (e3-d4)' }, moves: ['e3-d4', 'f6-e5', 'd4xf6', 'g7xe5', 'g3-f4', 'e5xg3', 'h2xf4'] },
    { name: { en: 'Direct Center (g5 Line)', ar: 'الوسط المباشر (تفريع g5)', es: 'Centro Directo (g5)', fr: 'Centre Direct (g5)', de: 'Direktes Zentrum (g5)', pt: 'Centro Direto (g5)', ru: 'Прямой центр (g5)', zh: '直中开局 (g5变例)', ja: 'ダイレクトセンター (g5)', ko: '다이렉트 센터 (g5)' }, moves: ['e3-d4', 'f6-g5', 'd2-e3', 'g7-f6', 'd4-e5', 'f6xd4', 'c3xe5'] },
    { name: { en: 'Direct Center (d6-c5 Line)', ar: 'الوسط المباشر (تفريع d6-c5)', es: 'Centro Directo (d6-c5)', fr: 'Centre Direct (d6-c5)', de: 'Direktes Zentrum (d6-c5)', pt: 'Centro Direto (d6-c5)', ru: 'Прямой центр (d6-c5)', zh: '直中开局 (d6-c5变例)', ja: 'ダイレクトセンター (d6-c5)', ko: '다이렉트 센터 (d6-c5)' }, moves: ['e3-d4', 'd6-c5', 'c3-b4', 'c5xe3', 'd2xf4'] },
    { name: { en: 'Right Center (g3-f4)', ar: 'الوسط الأيمن (g3-f4)', es: 'Centro Derecho (g3-f4)', fr: 'Centre Droit (g3-f4)', de: 'Rechtes Zentrum (g3-f4)', pt: 'Centro Direito (g3-f4)', ru: 'Правый центр (g3-f4)', zh: '右中开局 (g3-f4)', ja: 'ライトセンター (g3-f4)', ko: '라이트 센터 (g3-f4)' }, moves: ['g3-f4', 'd6-c5', 'c3-d4', 'c7-d6', 'b2-c3', 'f6-g5'] },
    { name: { en: 'Right Center Counter', ar: 'الوسط الأيمن (مضاد)', es: 'Contra Centro Derecho', fr: 'Contre Centre Droit', de: 'Gegenstoß Rechtes Zentrum', pt: 'Contra Centro Direito', ru: 'Контр-игра в правом центре', zh: '右中反击', ja: 'ライトセンター反撃', ko: '라이트 센터 카운터' }, moves: ['g3-f4', 'f6-g5', 'f4-e5', 'd6xf4', 'c3-d4'] },
    { name: { en: 'Right Center (e3-f4)', ar: 'الوسط الأيمن (e3-f4)', es: 'Centro Derecho (e3-f4)', fr: 'Centre Droit (e3-f4)', de: 'Rechtes Zentrum (e3-f4)', pt: 'Centro Direito (e3-f4)', ru: 'Правый центр (e3-f4)', zh: '右中开局 (e3-f4)', ja: 'ライトセンター (e3-f4)', ko: '라이트 센터 (e3-f4)' }, moves: ['e3-f4', 'f6-g5', 'g3-h4', 'g5xe3', 'd2xf4'] },
    { name: { en: 'Right Center Exchange', ar: 'تبادل الوسط الأيمن', es: 'Intercambio Centro Derecho', fr: 'Échange Centre Droit', de: 'Abtausch Rechtes Zentrum', pt: 'Troca Centro Direito', ru: 'Размен в правом центре', zh: '右中交换', ja: 'ライトセンター交換', ko: '라이트 센터 교환' }, moves: ['e3-f4', 'd6-c5', 'f4-e5', 'f6xd4', 'c3xe5'] },
    { name: { en: 'Left Flank (b6-a5)', ar: 'الجناح الأيسر (b6-a5)', es: 'Flanco Izquierdo (b6-a5)', fr: 'Flanc Gauche (b6-a5)', de: 'Linker Flügel (b6-a5)', pt: 'Flanco Esquerdo (b6-a5)', ru: 'Левый фланг (b6-a5)', zh: '左翼开局 (b6-a5)', ja: 'レフトフランク (b6-a5)', ko: '레프트 플랭크 (b6-a5)' }, moves: ['c3-d4', 'b6-a5', 'b2-c3', 'a7-b6', 'd4-c5', 'b6xd4xb2'] },
    { name: { en: 'Left Flank (b6-c5)', ar: 'الجناح الأيسر (b6-c5)', es: 'Flanco Izquierdo (b6-c5)', fr: 'Flanc Gauche (b6-c5)', de: 'Linker Flügel (b6-c5)', pt: 'Flanco Esquerdo (b6-c5)', ru: 'Левый фланг (b6-c5)', zh: '左翼开局 (b6-c5)', ja: 'レフトフランク (b6-c5)', ko: '레프트 플랭크 (b6-c5)' }, moves: ['c3-d4', 'b6-c5', 'd4xb6', 'a7xc5'] },
    { name: { en: 'Classic Wing (g3-h4)', ar: 'الجناح الكلاسيكي (g3-h4)', es: 'Ala Clásica (g3-h4)', fr: 'Aile Classique (g3-h4)', de: 'Klassischer Flügel (g3-h4)', pt: 'Ala Clássica (g3-h4)', ru: 'Классический фланг (g3-h4)', zh: '经典翼部 (g3-h4)', ja: 'クラシックウィング (g3-h4)', ko: '클래식 윙 (g3-h4)' }, moves: ['g3-h4', 'd6-c5', 'c3-d4', 'c7-d6', 'b2-c3', 'b6-a5'] },
    { name: { en: 'Wing Counter (a3-b4)', ar: 'مضاد الجناح (a3-b4)', es: 'Contra de Ala (a3-b4)', fr: 'Contre d’Aile (a3-b4)', de: 'Flügelkonter (a3-b4)', pt: 'Contra de Ala (a3-b4)', ru: 'Фланговый контрудар (a3-b4)', zh: '翼部反击 (a3-b4)', ja: 'ウィングカウンター (a3-b4)', ko: '윙 카운터 (a3-b4)' }, moves: ['a3-b4', 'f6-g5', 'b2-a3', 'g7-f6', 'b4-c5', 'd6xb4', 'c3xa5'] }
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

  function isOpeningBoardState(board, plyIndex) {
    if (!board || plyIndex > 11) return false;
    const c = Engine.counts(board);
    const totalPieces = c.white + c.black;
    const totalKings = (c.wk || 0) + (c.bk || 0);
    // Still in opening development: no flying kings yet and most pieces remain on the board.
    return totalKings === 0 && totalPieces >= 18;
  }

  function getCapturedSquaresBySide(board, attackingSide) {
    const moves = Engine.generateMoves(board, attackingSide);
    const caps = moves.filter(m => m.captures && m.captures.length > 0);
    const victims = new Set();
    let maxLen = 0;
    for (const m of caps) {
      if (m.captures.length > maxLen) maxLen = m.captures.length;
      for (const sq of m.captures) {
        victims.add(Engine.squareName(sq[0], sq[1]));
      }
    }
    return {
      hasCapture: caps.length > 0,
      maxLen,
      victims: Array.from(victims),
      firstMove: caps.length ? caps[0] : null
    };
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

  /**
   * Compute a real, legal Principal Variation (best continuation line) from `board` for `side`.
   * Strictly generated by Engine.scoreAllMoves + Engine.applyMove (zero invented moves).
   */
  function computeBestLine(board, mover, firstBestMove, maxPlies, depth, perPlyMs) {
    const line = [];
    if (!firstBestMove) return line;
    let curBoard = board;
    let curSide = mover;
    const totalPlies = Math.max(1, Math.min(4, maxPlies || 4));
    for (let i = 0; i < totalPlies; i++) {
      let chosen = null;
      if (i === 0) {
        chosen = firstBestMove;
      } else {
        const legal = Engine.generateMoves(curBoard, curSide);
        if (!legal.length) break;
        if (legal.length === 1) {
          chosen = legal[0];
        } else {
          const scored = Engine.scoreAllMoves(curBoard, curSide, Math.max(1, depth - 1), perPlyMs || 65);
          chosen = scored.length ? scored[0].move : null;
        }
      }
      if (!chosen) break;
      const nextBoard = Engine.applyMove(curBoard, chosen);
      line.push({
        turn: curSide,
        from: chosen.from.slice(),
        to: chosen.path[chosen.path.length - 1].slice(),
        path: chosen.path.map(p => p.slice()),
        captures: chosen.captures ? chosen.captures.map(c => c.slice()) : [],
        promote: !!chosen.promote,
        notation: Engine.formatMoveNotation(chosen),
        boardBefore: curBoard,
        boardAfter: nextBoard
      });
      curBoard = nextBoard;
      curSide = -curSide;
      const c = Engine.counts(curBoard);
      if (c.white === 0 || c.black === 0) break;
    }
    return line;
  }

  function formatEvalScore(whiteScore) {
    if (!Number.isFinite(whiteScore)) return '0.0';
    if (whiteScore >= 50000) return '+WIN';
    if (whiteScore <= -50000) return '-WIN';
    const scaled = whiteScore / 100;
    const rounded = Math.round(scaled * 10) / 10;
    if (Math.abs(rounded) < 0.05) return '0.0';
    return (rounded > 0 ? '+' : '') + rounded.toFixed(1);
  }

  function evalToBarPct(whiteScore) {
    if (whiteScore >= 50000) return 100;
    if (whiteScore <= -50000) return 0;
    return Math.round(50 + 50 * Math.tanh((whiteScore || 0) / 360));
  }

  function buildExplanation(rating, ctx, lang) {
    const L = lang || 'en';
    const opName = getOpeningLabel(ctx && ctx.openingName, L);
    const played = (ctx && ctx.playedNotation) || '';
    const best = (ctx && ctx.bestNotation) || '';
    const destSq = (ctx && ctx.destSq) || '';
    const capN = (ctx && ctx.captures) || 0;
    const bestCapN = (ctx && ctx.bestCaptures) || 0;
    const delta = Math.round((ctx && ctx.delta) || 0);
    const oppVictim = (ctx && ctx.oppThreatVictims && ctx.oppThreatVictims[0]) || '';
    const oppCapNot = (ctx && ctx.oppThreatNotation) || '';
    const savedSq = (ctx && ctx.savedSq) || '';
    const parts = [];

    if (L === 'ar') {
      if (rating === 'Opening') {
        parts.push(opName ? `نقلة افتتاحية معتمدة ضمن «${opName}» وتحافظ على توازن التطور دون أخطاء.` : 'نقلة افتتاحية سليمة تحافظ على بنية القطع وتطورها.');
        if (ctx.centerControl && destSq) parts.push(`التموضع على ${destSq} يدعم السيطرة على وسط الرقعة.`);
        else if (capN >= 1) parts.push(`تبادل محسوب يحافظ على استقرار الافتتاحية.`);
      } else if (rating === 'Royal') {
        if (capN >= 2) parts.push(`نقلة ملكية نادرة (${played}) نفّذت سلسلة أسر من ${capN} قطع وغيرت موازين المباراة لصالحك.`);
        else if (ctx.promote) parts.push(`نقلة ملكية حاسمة (${played}) تُرقّي الجندي إلى ملك طائر وتفتح مسيطرة كاملة على الأقطار.`);
        else if (ctx.bestScore >= 50000) parts.push(`نقلة ملكية فائزة (${played}) تضمن مساراً قسرياً نحو الفوز وتتفوق على جميع البدائل.`);
        else parts.push(`نقلة ملكية استثنائية (${played}) تصنع تفوقاً تكتيكياً ضخماً (+${Math.round(ctx.gapToSecond || 0)} عن ثاني أفضل بديل).`);
      } else if (rating === 'Masterpiece') {
        if (capN >= 2) parts.push(`تحفة تكتيكية (${played}) استغلت سلسلة أسر من ${capN} قطع بتفوق واضح على البدائل.`);
        else if (ctx.promote) parts.push(`تحفة دقيقة (${played}) أنجزت ترقية مبكرة ومؤثرة إلى ملك طائر.`);
        else if (ctx.pieceSaved && savedSq) parts.push(`نقلة تحفة (${played}) أنقذت القطعة المهددة على ${savedSq} وقلبت الوضع.`);
        else parts.push(`نقلة تحفة (${played}) تتفوق بفارق ملموس على جميع النقلات القانونية الأخرى.`);
      } else if (rating === 'Excellent') {
        if (ctx.pieceSaved && savedSq) parts.push(`نقلة ممتازة (${played}) أبعدت القطعة المهددة على ${savedSq} وحافظت على تماسك الرقعة.`);
        else if (ctx.flyingKingMove) parts.push(`مناورة ممتازة بالملك الطائر (${played}) تعزّز الضغط القطري.`);
        else if (ctx.centerControl && destSq) parts.push(`نقلة ممتازة (${played}) تفرض حضوراً قوياً في المربع المحوري ${destSq}.`);
        else if (capN === 1) parts.push(`أسر ممتاز ودقيق (${played}) يحافظ على أفضلية الموقف.`);
        else parts.push(`نقلة ممتازة (${played}) تطابق تقريباً أفضل خيار محسوب في هذا الموقف.`);
      } else if (rating === 'Solid') {
        if (ctx.forced) parts.push(capN >= 2 ? `أسر متعدد إجباري (${played}) لـ ${capN} قطع — النقلة القانونية الوحيدة في هذا الموقف.` : (capN === 1 ? `أسر إجباري (${played}) — النقلة القانونية الوحيدة في هذا الموقف.` : `النقلة الوحيدة القانونية (${played}) في هذا الموقف.`));
        else if (capN === 1) parts.push(`أسر سليم (${played}) يبقي الوضع متوازناً ومستقراً.`);
        else if (ctx.centerControl && destSq) parts.push(`نقلة سليمة (${played}) تدعم الترابط نحو المربع ${destSq}.`);
        else parts.push(`نقلة سليمة ومتوازنة (${played}) دون منح الخصم ضربة تكتيكية مباشرة.`);
      } else if (rating === 'Mistake') {
        if (ctx.missedMultiCapture && best) parts.push(`فوّتت ${played} فرصة أسر متعدد أقوى (${bestCapN} قطع) عبر ${best}.`);
        else if (ctx.threatAllowed && oppCapNot) parts.push(`أتاحت ${played} للخصم فرصة أسر عبر ${oppCapNot}${oppVictim ? ` باستهداف ${oppVictim}` : ''}.`);
        else if (best && best !== played) parts.push(`أفقدت ${played} أفضلية ملموسة (−${(delta / 100).toFixed(1)}). كان الخيار الأفضل هو ${best}.`);
        else parts.push(`نقلة غير دقيقة (${played}) حسّنت موقف الخصم.`);
      } else if (rating === 'Blunder') {
        if (ctx.threatAllowed && oppCapNot) parts.push(`خطأ فادح (${played}): تركت ثغرة تسمح للخصم بتنفيذ ${oppCapNot}${oppVictim ? ` وأخذ القطعة في ${oppVictim}` : ''}.`);
        else if (ctx.bestScore >= 50000 && ctx.playedScore < 50000 && best) parts.push(`خطأ فادح (${played}) أضاع فوزاً قسرياً كان متاحاً عبر ${best}.`);
        else if (best && best !== played) parts.push(`خطأ فادح (${played}) كلّف فارقاً كبيراً (−${(delta / 100).toFixed(1)})؛ البديل الأقوى كان ${best}.`);
        else parts.push(`خطأ فادح (${played}) أدى إلى خسارة مادة أو انهيار في الوضعية.`);
      }

      if (ctx.threatCreated && rating !== 'Blunder' && rating !== 'Mistake') {
        parts.push('كما تخلق تهديداً فورياً يتطلب من الخصم رداً دقيقاً.');
      } else if (ctx.promote && rating !== 'Royal' && rating !== 'Masterpiece') {
        parts.push('وتُوّجت بترقية الجندي إلى ملك طائر.');
      }
      if ((rating === 'Mistake' || rating === 'Blunder') && best && best !== played && !parts.some(p => p.includes(best))) {
        parts.push(`الأفضل كان ${best}.`);
      }
      return parts.join(' ');
    }

    if (L === 'fr') {
      if (rating === 'Opening') {
        parts.push(opName ? `Coup d’ouverture reconnu dans « ${opName} » maintenant un développement sain.` : 'Coup d’ouverture équilibré préparant le développement.');
        if (ctx.centerControl && destSq) parts.push(`Le contrôle de ${destSq} consolide le centre.`);
      } else if (rating === 'Royal') {
        if (capN >= 2) parts.push(`Coup royal rare (${played}) exécutant une rafle de ${capN} pièces qui fait basculer la partie.`);
        else if (ctx.promote) parts.push(`Coup royal décisif (${played}) couronnant une dame volante très forte.`);
        else parts.push(`Coup royal exceptionnel (${played}) dominant nettement toutes les alternatives.`);
      } else if (rating === 'Masterpiece') {
        if (capN >= 2) parts.push(`Chef-d’œuvre tactique (${played}) avec une rafle de ${capN} pièces.`);
        else if (ctx.pieceSaved && savedSq) parts.push(`Chef-d’œuvre (${played}) sauvant la pièce menacée en ${savedSq}.`);
        else parts.push(`Chef-d’œuvre (${played}) nettement supérieur aux autres coups légaux.`);
      } else if (rating === 'Excellent') {
        if (ctx.pieceSaved && savedSq) parts.push(`Excellent coup (${played}) mettant la pièce de ${savedSq} à l’abri.`);
        else if (ctx.flyingKingMove) parts.push(`Excellente manœuvre de dame volante (${played}).`);
        else if (ctx.centerControl && destSq) parts.push(`Excellent contrôle du centre sur ${destSq} (${played}).`);
        else parts.push(`Excellent coup (${played}), tout proche du meilleur choix calculé.`);
      } else if (rating === 'Solid') {
        if (ctx.forced) parts.push(capN >= 2 ? `Rafle forcée (${played}, ${capN} prises) — seul coup légal dans cette position.` : (capN === 1 ? `Prise forcée (${played}) — seul coup légal dans cette position.` : `Seul coup légal (${played}) dans cette position.`));
        else if (capN === 1) parts.push(`Prise solide (${played}) conservant l’équilibre.`);
        else parts.push(`Coup solide (${played}) sans céder de tactique immédiate.`);
      } else if (rating === 'Mistake') {
        if (ctx.threatAllowed && oppCapNot) parts.push(`Erreur (${played}) : autorise la prise adverse ${oppCapNot}${oppVictim ? ` sur ${oppVictim}` : ''}.`);
        else if (best && best !== played) parts.push(`Erreur (${played}) cédant −${(delta / 100).toFixed(1)}. Meilleur coup : ${best}.`);
        else parts.push(`Imprécision (${played}) améliorant la position adverse.`);
      } else if (rating === 'Blunder') {
        if (ctx.threatAllowed && oppCapNot) parts.push(`Gaffe (${played}) : ouvre immédiatement ${oppCapNot}${oppVictim ? ` (capture de ${oppVictim})` : ''}.`);
        else if (best && best !== played) parts.push(`Gaffe (${played}) perdant −${(delta / 100).toFixed(1)} ; le meilleur choix était ${best}.`);
        else parts.push(`Gaffe majeure (${played}) causant une perte matérielle décisive.`);
      }
      if (ctx.threatCreated && rating !== 'Blunder' && rating !== 'Mistake') {
        parts.push('Ce coup crée également une menace directe.');
      }
      if ((rating === 'Mistake' || rating === 'Blunder') && best && best !== played && !parts.some(p => p.includes(best))) {
        parts.push(`Meilleur coup : ${best}.`);
      }
      return parts.join(' ');
    }

    // Default / English (and clean readable prose for any locale without bespoke templates)
    if (rating === 'Opening') {
      parts.push(opName ? `Recognized opening move in the ${opName}, keeping development sound.` : 'Solid opening move that develops pieces smoothly.');
      if (ctx.centerControl && destSq) parts.push(`Stepping onto ${destSq} strengthens central control.`);
      else if (capN >= 1) parts.push(`A theoretical exchange preserving balanced structure.`);
    } else if (rating === 'Royal') {
      if (capN >= 2) parts.push(`A rare Royal strike (${played}): a ${capN}-piece capture chain that swings the match decisively.`);
      else if (ctx.promote) parts.push(`A decisive Royal move (${played}) promoting into a flying king with dominant diagonals.`);
      else if (ctx.bestScore >= 50000) parts.push(`A winning Royal move (${played}) locking in a forced win over every alternative.`);
      else parts.push(`An extraordinary Royal move (${played}) outperforming the runner-up by +${((ctx.gapToSecond || 0) / 100).toFixed(1)}.`);
    } else if (rating === 'Masterpiece') {
      if (capN >= 2) parts.push(`A Masterpiece (${played}) chaining ${capN} captures with a clear edge over alternatives.`);
      else if (ctx.promote) parts.push(`A sharp Masterpiece (${played}) earning a decisive flying king promotion.`);
      else if (ctx.pieceSaved && savedSq) parts.push(`A resourceful Masterpiece (${played}) rescuing the threatened piece on ${savedSq} and taking control.`);
      else parts.push(`A precise Masterpiece (${played}) clearly outscoring every other legal move.`);
    } else if (rating === 'Excellent') {
      if (ctx.pieceSaved && savedSq) parts.push(`Excellent defense (${played}): moved the threatened piece off ${savedSq} to preserve stability.`);
      else if (ctx.flyingKingMove) parts.push(`Excellent flying king maneuver (${played}) expanding diagonal pressure.`);
      else if (ctx.centerControl && destSq) parts.push(`Excellent central move (${played}) claiming strong presence on ${destSq}.`);
      else if (capN === 1) parts.push(`Clean, accurate capture (${played}) maintaining the advantage.`);
      else parts.push(`Excellent move (${played}), matching the top engine evaluation very closely.`);
    } else if (rating === 'Solid') {
      if (ctx.forced) parts.push(capN >= 2 ? `Forced multi-capture (${played}, ${capN} captures) — the only legal move in this position.` : (capN === 1 ? `Forced capture (${played}) — the only legal move in this position.` : `Forced — ${played} was the only legal move in this position.`));
      else if (capN === 1) parts.push(`A solid capture (${played}) keeping material balanced.`);
      else if (ctx.centerControl && destSq) parts.push(`A solid step (${played}) reinforcing the key square ${destSq}.`);
      else parts.push(`A sound, balanced move (${played}) without allowing an immediate tactical shot.`);
    } else if (rating === 'Mistake') {
      if (ctx.missedMultiCapture && best) parts.push(`Mistake (${played}): missed a stronger multi-capture (${bestCapN} pieces) starting with ${best}.`);
      else if (ctx.threatAllowed && oppCapNot) parts.push(`Mistake (${played}): allows the opponent to capture via ${oppCapNot}${oppVictim ? ` targeting ${oppVictim}` : ''}.`);
      else if (best && best !== played) parts.push(`Mistake (${played}): drops about ${(delta / 100).toFixed(1)} points compared to ${best}.`);
      else parts.push(`Inaccurate move (${played}) improving the opponent’s position.`);
    } else if (rating === 'Blunder') {
      if (ctx.threatAllowed && oppCapNot) parts.push(`Blunder (${played}): hangs material — opponent can immediately play ${oppCapNot}${oppVictim ? ` taking ${oppVictim}` : ''}.`);
      else if (ctx.bestScore >= 50000 && ctx.playedScore < 50000 && best) parts.push(`Blunder (${played}): throws away a forced win available via ${best}.`);
      else if (best && best !== played) parts.push(`Blunder (${played}): loses ${(delta / 100).toFixed(1)} points relative to ${best}.`);
      else parts.push(`Serious blunder (${played}) leading to heavy material or positional loss.`);
    }

    if (ctx.threatCreated && rating !== 'Blunder' && rating !== 'Mistake') {
      parts.push('It also creates an immediate tactical threat.');
    } else if (ctx.promote && rating !== 'Royal' && rating !== 'Masterpiece') {
      parts.push('The man promotes immediately to a flying king.');
    }
    if ((rating === 'Mistake' || rating === 'Blunder') && best && best !== played && !parts.some(p => p.includes(best))) {
      parts.push(`Better was ${best}.`);
    }
    return parts.join(' ');
  }

  function reasonText(rating, isOpening, ctx, lang) {
    const merged = Object.assign({}, ctx || {});
    if (rating === 'Opening' || isOpening) {
      return buildExplanation('Opening', merged, lang);
    }
    return buildExplanation(rating || 'Solid', merged, lang);
  }

  /**
   * Analyze a single completed move record under pure Checkers Royale rules.
   */
  function analyzeMove(moveRec, plyIndex, opts) {
    const options = opts || {};
    const bBefore = moveRec.boardBefore;
    const bAfter = moveRec.boardAfter;
    const mover = moveRec.turn;
    const fromSq = moveRec.from.slice();
    const dest = moveRec.path[moveRec.path.length - 1].slice();
    const fromName = Engine.squareName(fromSq[0], fromSq[1]);
    const destSq = Engine.squareName(dest[0], dest[1]);
    const playedNotation = moveRec.notation || Engine.formatMoveNotation(moveRec);
    const movedPieceBefore = bBefore[fromSq[0]] ? bBefore[fromSq[0]][fromSq[1]] : mover;
    const isKingMove = Math.abs(movedPieceBefore) === 2;

    // 1. Check strict continuous opening book + board development state
    const prefix = Array.isArray(options.prefixNotations)
      ? options.prefixNotations
      : (plyIndex === 0 ? [playedNotation] : null);
    const bookHit = prefix ? lookupOpening(prefix, plyIndex) : { inBook: false, name: null };
    const inOpeningPhase = isOpeningBoardState(bBefore, plyIndex);

    // 2. Real Checkers Royale engine scoring across all legal moves
    const depth = options.depth || 3;
    const maxMs = options.maxMs || 260;
    const legal = Engine.generateMoves(bBefore, mover);
    const scored = Engine.scoreAllMoves(bBefore, mover, depth, maxMs);
    if (!scored.length) return null;

    const bestEntry = scored[0];
    const secondEntry = scored.length > 1 ? scored[1] : null;
    let playedEntry = scored.find(s => Engine.movesEqual(s.move, moveRec));
    if (!playedEntry) {
      playedEntry = { move: moveRec, score: Engine.evaluate(bAfter, mover) };
    }

    const bestScore = bestEntry.score;
    const playedScore = playedEntry.score;
    const evalBefore = Engine.evaluate(bBefore, mover);
    const evalAfter = Engine.evaluate(bAfter, mover);
    const evalGain = evalAfter - evalBefore;
    const delta = bestScore - playedScore;
    const gapToSecond = secondEntry ? (bestScore - secondEntry.score) : 0;
    const forced = legal.length === 1;
    const captures = moveRec.captures ? moveRec.captures.length : 0;
    const bestCaptures = bestEntry.move.captures ? bestEntry.move.captures.length : 0;
    const isBest = Engine.movesEqual(bestEntry.move, moveRec);

    // 3. Extract concrete board facts (zero guesswork)
    const oppThreatBefore = getCapturedSquaresBySide(bBefore, -mover);
    const oppThreatAfter = getCapturedSquaresBySide(bAfter, -mover);
    const oppThreatAfterFlag = oppThreatAfter.hasCapture;
    const ownThreatAfter = getCapturedSquaresBySide(bAfter, mover);
    const savedSq = oppThreatBefore.victims.includes(fromName) && !oppThreatAfter.victims.includes(destSq)
      ? fromName
      : (oppThreatBefore.hasCapture && !oppThreatAfterFlag ? oppThreatBefore.victims[0] : '');
    const pieceSaved = !!savedSq;
    const threatAllowed = oppThreatAfterFlag && (!oppThreatBefore.hasCapture || oppThreatAfter.maxLen > oppThreatBefore.maxLen || delta >= 35);
    const oppThreatNotation = oppThreatAfter.firstMove ? Engine.formatMoveNotation(oppThreatAfter.firstMove) : '';
    const missedMultiCapture = bestCaptures >= 2 && captures < bestCaptures;
    const dist = Math.max(Math.abs(dest[0] - fromSq[0]), Math.abs(dest[1] - fromSq[1]));
    const flyingKingMove = isKingMove && dist >= 2;
    const centerControl = CENTER_SQUARES.has(destSq);
    const threatCreated = ownThreatAfter.hasCapture && !moveRec.promote;

    // 4. Compute pure engine quality rating (Royal..Blunder)
    let qualityRating = 'Solid';
    if (forced) {
      qualityRating = 'Solid';
    } else if (
      delta >= 150 ||
      (bestScore > 50000 && playedScore < 50000) ||
      (playedScore < -50000 && bestScore > -50000) ||
      (delta >= 115 && oppThreatAfterFlag)
    ) {
      qualityRating = 'Blunder';
    } else if (delta >= 55 || (delta >= 40 && oppThreatAfterFlag)) {
      qualityRating = 'Mistake';
    } else if (
      isBest &&
      legal.length >= 3 &&
      (
        (bestScore > 50000 && (!secondEntry || secondEntry.score < 50000)) ||
        (gapToSecond >= 195 && (captures >= 2 || moveRec.promote || (evalGain >= 90 && !oppThreatAfterFlag)))
      )
    ) {
      qualityRating = 'Royal';
    } else if (
      isBest &&
      legal.length >= 2 &&
      (
        gapToSecond >= 95 ||
        (captures >= 2 && gapToSecond >= 55) ||
        (moveRec.promote && gapToSecond >= 60)
      )
    ) {
      qualityRating = 'Masterpiece';
    } else if (delta <= 8 && legal.length >= 2 && (isBest || gapToSecond <= 20)) {
      qualityRating = 'Excellent';
    } else {
      qualityRating = 'Solid';
    }

    // 5. Exclusive Opening classification:
    //    When move is in the opening book AND board is in opening phase AND move is NOT a Mistake/Blunder,
    //    it is rated SOLELY "Opening" (never combined with Excellent or Solid!).
    const qualifiesOpening = !!bookHit.inBook && inOpeningPhase && qualityRating !== 'Mistake' && qualityRating !== 'Blunder';
    const finalRating = qualifiesOpening ? 'Opening' : qualityRating;
    const r = RATINGS[finalRating];
    const bestNotation = Engine.formatMoveNotation(bestEntry.move);
    const openingName = bookHit.inBook ? bookHit.name : null;

    // 6. Compute real legal PV bestLine for step-through (up to 4 plies)
    const shouldComputeLine = options.withBestLine !== false;
    const bestLine = shouldComputeLine
      ? computeBestLine(bBefore, mover, bestEntry.move, 4, depth, 50)
      : [];

    const whiteEvalBefore = mover === 1 ? Math.round(evalBefore) : Math.round(-evalBefore);
    const whiteEvalAfter = mover === 1 ? Math.round(evalAfter) : Math.round(-evalAfter);
    const whitePlayedScore = mover === 1 ? Math.round(playedScore) : Math.round(-playedScore);
    const whiteBestScore = mover === 1 ? Math.round(bestScore) : Math.round(-bestScore);

    const ctx = {
      forced,
      captures,
      bestCaptures,
      promote: !!moveRec.promote,
      openingName,
      playedNotation,
      bestNotation,
      fromSq: fromName,
      destSq,
      delta: Math.round(delta),
      gapToSecond: Math.round(gapToSecond),
      bestScore: Math.round(bestScore),
      playedScore: Math.round(playedScore),
      pieceSaved,
      savedSq,
      threatAllowed,
      threatCreated,
      oppThreatNotation,
      oppThreatVictims: oppThreatAfter.victims,
      missedMultiCapture,
      flyingKingMove,
      centerControl
    };

    return {
      moveIndex: plyIndex,
      turn: mover,
      from: fromSq,
      dest,
      rating: r.key,
      qualityRating,
      symbol: r.symbol,
      color: r.color,
      badgeBg: r.badgeBg,
      badgeRing: r.badgeRing,
      badgeTint: r.badgeTint,
      badgeText: r.badgeText,
      squareBg: r.squareBg,
      isOpening: qualifiesOpening,
      inBook: !!bookHit.inBook,
      openingName,
      openingMeta: qualifiesOpening ? {
        key: 'Opening',
        symbol: RATINGS.Opening.symbol,
        color: RATINGS.Opening.color,
        badgeBg: RATINGS.Opening.badgeBg,
        badgeRing: RATINGS.Opening.badgeRing,
        badgeTint: RATINGS.Opening.badgeTint,
        badgeText: RATINGS.Opening.badgeText,
        squareBg: RATINGS.Opening.squareBg
      } : null,
      score: Math.round(playedScore),
      bestScore: Math.round(bestScore),
      whiteEvalBefore,
      whiteEvalAfter,
      whitePlayedScore,
      whiteBestScore,
      evalBefore: Math.round(evalBefore),
      evalAfter: Math.round(evalAfter),
      evalGain: Math.round(evalGain),
      delta: Math.round(delta),
      gapToSecond: Math.round(gapToSecond),
      forced,
      isBest,
      captures,
      bestCaptures,
      promote: !!moveRec.promote,
      pieceSaved,
      threatAllowed,
      threatCreated,
      oppThreatNotation,
      oppThreatVictims: oppThreatAfter.victims,
      missedMultiCapture,
      flyingKingMove,
      centerControl,
      playedNotation,
      bestNotation,
      bestMove: {
        from: bestEntry.move.from.slice(),
        to: bestEntry.move.path[bestEntry.move.path.length - 1].slice(),
        path: bestEntry.move.path.map(p => p.slice()),
        captures: bestEntry.move.captures ? bestEntry.move.captures.map(c => c.slice()) : [],
        promote: !!bestEntry.move.promote,
        notation: bestNotation
      },
      bestLine,
      reason: buildExplanation(finalRating, ctx, options.lang),
      reasonKey: ctx
    };
  }

  function summarizeAnalyses(list) {
    const emptyCounts = () => ({
      Royal: 0,
      Masterpiece: 0,
      Excellent: 0,
      Solid: 0,
      Mistake: 0,
      Blunder: 0,
      Opening: 0
    });
    const counts = emptyCounts();
    const bySide = {
      white: emptyCounts(),
      black: emptyCounts()
    };
    const sideLoss = { white: 0, black: 0 };
    const sideCount = { white: 0, black: 0 };
    const sideBest = { white: 0, black: 0 };
    const keyMoments = [];
    const evalCurve = [];
    const sideMoves = { white: [], black: [] };

    for (const a of list) {
      if (!a) continue;
      // Count each move EXACTLY ONCE under its exclusive final rating
      if (counts[a.rating] !== undefined) counts[a.rating]++;
      const sideKey = a.turn === 1 ? 'white' : 'black';
      if (bySide[sideKey][a.rating] !== undefined) bySide[sideKey][a.rating]++;
      sideMoves[sideKey].push(a);

      if (!a.forced && a.rating !== 'Opening') {
        sideLoss[sideKey] += Math.min(300, Math.max(0, a.delta || 0));
        sideCount[sideKey]++;
      }
      if (a.isBest) sideBest[sideKey]++;

      const clampedEval = Number.isFinite(a.whitePlayedScore) ? a.whitePlayedScore : (a.whiteEvalAfter || 0);
      evalCurve.push({
        moveIndex: a.moveIndex,
        turn: a.turn,
        whiteScore: clampedEval,
        barPct: evalToBarPct(clampedEval),
        rating: a.rating
      });

      const swing = Math.abs(a.evalGain || 0) + Math.max(0, a.delta || 0);
      if (
        a.rating === 'Royal' ||
        a.rating === 'Masterpiece' ||
        a.rating === 'Blunder' ||
        a.rating === 'Mistake' ||
        a.captures >= 2 ||
        a.promote
      ) {
        keyMoments.push({
          moveIndex: a.moveIndex,
          turn: a.turn,
          notation: a.playedNotation,
          bestNotation: a.bestNotation,
          rating: a.rating,
          symbol: a.symbol,
          badgeBg: a.badgeBg,
          delta: a.delta,
          swing
        });
      }
    }

    keyMoments.sort((x, y) => {
      const rank = { Blunder: 5, Royal: 5, Masterpiece: 4, Mistake: 3, Excellent: 2, Solid: 1, Opening: 0 };
      const diff = (rank[y.rating] || 0) - (rank[x.rating] || 0);
      return diff !== 0 ? diff : (y.swing - x.swing);
    });

    const calcAccuracy = (key) => {
      if (!sideCount[key]) return null;
      const avg = sideLoss[key] / sideCount[key];
      return Math.max(0, Math.min(100, Math.round(100 * Math.exp(-avg / 105))));
    };

    const buildSideDetails = (key) => {
      const arr = sideMoves[key];
      const bestRank = { Royal: 5, Masterpiece: 4, Excellent: 3, Solid: 1, Opening: 0, Mistake: -1, Blunder: -2 };
      const bestMovesList = arr
        .filter(a => a.rating === 'Royal' || a.rating === 'Masterpiece' || a.rating === 'Excellent' || (a.isBest && a.rating !== 'Opening'))
        .slice()
        .sort((x, y) => {
          const rDiff = (bestRank[y.rating] || 0) - (bestRank[x.rating] || 0);
          if (rDiff !== 0) return rDiff;
          return (y.evalGain || 0) - (x.evalGain || 0);
        })
        .slice(0, 3)
        .map(a => ({
          moveIndex: a.moveIndex,
          turn: a.turn,
          notation: a.playedNotation,
          rating: a.rating,
          symbol: a.symbol,
          badgeBg: a.badgeBg,
          delta: a.delta,
          evalGain: a.evalGain
        }));

      const worstMovesList = arr
        .filter(a => a.rating === 'Blunder' || a.rating === 'Mistake')
        .slice()
        .sort((x, y) => {
          const rDiff = (y.rating === 'Blunder' ? 2 : 1) - (x.rating === 'Blunder' ? 2 : 1);
          if (rDiff !== 0) return rDiff;
          return (y.delta || 0) - (x.delta || 0);
        })
        .slice(0, 3)
        .map(a => ({
          moveIndex: a.moveIndex,
          turn: a.turn,
          notation: a.playedNotation,
          bestNotation: a.bestNotation,
          rating: a.rating,
          symbol: a.symbol,
          badgeBg: a.badgeBg,
          delta: a.delta
        }));

      return {
        moveCount: arr.length,
        scoredCount: sideCount[key],
        bestMovesCount: sideBest[key],
        counts: bySide[key],
        avgLoss: sideCount[key] ? Math.round(sideLoss[key] / sideCount[key]) : 0,
        accuracy: calcAccuracy(key),
        bestMovesList,
        worstMovesList
      };
    };

    return {
      total: counts,
      bySide,
      perSide: {
        white: buildSideDetails('white'),
        black: buildSideDetails('black')
      },
      avgLoss: {
        white: sideCount.white ? Math.round(sideLoss.white / sideCount.white) : 0,
        black: sideCount.black ? Math.round(sideLoss.black / sideCount.black) : 0
      },
      accuracy: {
        white: calcAccuracy('white'),
        black: calcAccuracy('black')
      },
      bestMoves: sideBest,
      evalCurve,
      keyMoments: keyMoments.slice(0, 6)
    };
  }

  /**
   * Evaluate any arbitrary sandbox board position for the current side to move.
   */
  function evaluatePosition(board, turn, opts) {
    const options = opts || {};
    const depth = options.depth || 2;
    const maxMs = options.maxMs || 140;
    const legal = Engine.generateMoves(board, turn);
    const whiteEval = Math.round(Engine.evaluate(board, 1));
    if (!legal.length) {
      return {
        turn,
        legalCount: 0,
        whiteEval: turn === 1 ? -100000 : 100000,
        bestMove: null,
        bestNotation: null,
        bestLine: [],
        threats: getCapturedSquaresBySide(board, turn),
        oppThreats: getCapturedSquaresBySide(board, -turn),
        hasPromotionMove: false,
        gameOver: true
      };
    }
    const scored = Engine.scoreAllMoves(board, turn, depth, maxMs);
    const bestEntry = scored[0] || { move: legal[0], score: Engine.evaluate(Engine.applyMove(board, legal[0]), turn) };
    const whiteBestScore = turn === 1 ? Math.round(bestEntry.score) : Math.round(-bestEntry.score);
    const bestMoveObj = {
      from: bestEntry.move.from.slice(),
      to: bestEntry.move.path[bestEntry.move.path.length - 1].slice(),
      path: bestEntry.move.path.map(p => p.slice()),
      captures: bestEntry.move.captures ? bestEntry.move.captures.map(c => c.slice()) : [],
      promote: !!bestEntry.move.promote,
      notation: Engine.formatMoveNotation(bestEntry.move)
    };
    const bestLine = computeBestLine(board, turn, bestEntry.move, 4, depth, 45);
    const hasPromotionMove = legal.some(m => !!m.promote);
    return {
      turn,
      legalCount: legal.length,
      whiteEval: Number.isFinite(whiteBestScore) ? whiteBestScore : whiteEval,
      bestMove: bestMoveObj,
      bestNotation: bestMoveObj.notation,
      bestLine,
      threats: getCapturedSquaresBySide(board, turn),
      oppThreats: getCapturedSquaresBySide(board, -turn),
      hasPromotionMove,
      gameOver: false
    };
  }

  /**
   * Analyze an experimental sandbox move played from boardBefore -> boardAfter.
   * Uses pure Checkers Royale engine evaluation with zero mutation of match history.
   */
  function analyzeSandboxMove(boardBefore, mover, moveRec, boardAfter, opts) {
    const options = opts || {};
    const depth = options.depth || 2;
    const maxMs = options.maxMs || 150;
    const lang = options.lang || 'en';
    const rec = {
      turn: mover,
      from: moveRec.from.slice(),
      path: moveRec.path.map(p => p.slice()),
      captures: moveRec.captures ? moveRec.captures.map(c => c.slice()) : [],
      promote: !!moveRec.promote,
      notation: moveRec.notation || Engine.formatMoveNotation(moveRec),
      boardBefore,
      boardAfter
    };
    // Analyze the played move itself (no opening-book masking in sandbox so user sees true quality!)
    const moveAna = analyzeMove(rec, 99, {
      depth,
      maxMs,
      lang,
      prefixNotations: null,
      withBestLine: false
    });
    // Analyze resulting position for the NEXT player (best reply, threats, promotions, PV line)
    const nextTurn = -mover;
    const nextPos = evaluatePosition(boardAfter, nextTurn, { depth, maxMs: 120 });
    const ownThreatAfter = getCapturedSquaresBySide(boardAfter, mover);
    const hasPromoOpportunity = nextPos.hasPromotionMove || Engine.generateMoves(boardAfter, mover).some(m => !!m.promote);
    return {
      move: moveAna,
      nextPos,
      mover,
      nextTurn,
      whiteEvalAfter: nextPos.whiteEval,
      whiteEvalBefore: moveAna ? moveAna.whiteEvalBefore : Math.round(Engine.evaluate(boardBefore, 1)),
      moverEvalDelta: moveAna ? Math.round(moveAna.evalGain) : 0,
      deltaFromBest: moveAna ? Math.round(moveAna.delta) : 0,
      bestAlternative: moveAna ? moveAna.bestMove : null,
      bestReply: nextPos.bestMove,
      bestLine: nextPos.bestLine,
      ownCapturesAvailable: ownThreatAfter.hasCapture ? ownThreatAfter.maxLen : 0,
      oppCapturesAvailable: nextPos.threats.hasCapture ? nextPos.threats.maxLen : 0,
      promotionAchieved: !!rec.promote,
      promotionOpportunity: hasPromoOpportunity,
      gameOver: nextPos.gameOver
    };
  }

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
      const cacheKey = 'v4|' + prefixKey + '|' + Engine.posKey(rec.boardBefore, rec.turn);
      let entry = cache.get(cacheKey);
      if (!entry) {
        entry = analyzeMove(rec, idx, {
          depth: options.depth || 3,
          maxMs: options.maxMs || 220,
          lang: options.lang || 'en',
          prefixNotations,
          withBestLine: options.withBestLine !== false
        });
        if (entry) cache.set(cacheKey, entry);
      }
      results[idx] = entry;
      if (onProgress) onProgress(idx, entry, results);
      idx++;
      setTimeout(step, 20);
    }

    setTimeout(step, 12);
  }

  return {
    RATINGS,
    RATING_ORDER,
    OPENING_BOOK,
    lookupOpening,
    isOpeningBoardState,
    formatEvalScore,
    evalToBarPct,
    computeBestLine,
    evaluatePosition,
    analyzeSandboxMove,
    reasonText,
    analyzeMove,
    summarizeAnalyses,
    analyzeGameAsync
  };
});
