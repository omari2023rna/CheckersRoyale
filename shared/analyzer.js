/**
 * Checkers Royale 2.0 — Custom Checkers Move Analyzer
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
   * is verified legal under Checkers Royale rules (flying kings, forward-first man captures with 4-direction multi-capture continuation).
   *
   * Source & Scope Limitation:
   *   Curated core book of 19 classic named lines (4–10 plies deep), NOT an exhaustive
   *   master-game database. Once a game deviates from these sequences, subsequent moves
   *   immediately leave "Opening" and revert to the 6 quality ratings.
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
      },
      es: {
        Royal: 'Una jugada extraordinaria y decisiva frente a todas las alternativas.',
        Masterpiece: 'Una jugada muy fuerte y precisa que supera claramente a las demás.',
        Excellent: 'Una jugada excelente, muy cerca de la mejor opción disponible.',
        Solid: 'Una jugada sólida y equilibrada que mantiene una buena posición.',
        Mistake: 'Un error que cede ventaja notable y mejora la posición rival.',
        Blunder: 'Un error grave que pierde material o una gran ventaja.',
        Opening: 'Una jugada de una secuencia de apertura reconocida.',
        forced: ' (única jugada legal)',
        multiCap: ' con una captura múltiple decisiva',
        promo: ' con coronación a dama volante'
      },
      de: {
        Royal: 'Ein außergewöhnlicher Zug mit entscheidendem taktischem Vorteil.',
        Masterpiece: 'Ein sehr starker, präziser Zug deutlich vor allen Alternativen.',
        Excellent: 'Ein ausgezeichneter Zug ganz nah an der besten legalen Option.',
        Solid: 'Ein solider, ausgewogener Zug ohne spürbare Schwächen.',
        Mistake: 'Ein Fehler, der dem Gegner einen deutlichen Vorteil gibt.',
        Blunder: 'Ein grober Fehler mit großem Material- oder Positionsverlust.',
        Opening: 'Ein Zug aus einer bekannten Eröffnungsfolge.',
        forced: ' (einziger legaler Zug)',
        multiCap: ' mit entscheidendem Mehrfachschlag',
        promo: ' mit Umwandlung zur fliegenden Dame'
      },
      pt: {
        Royal: 'Um lance extraordinário e decisivo sobre todas as alternativas.',
        Masterpiece: 'Um lance muito forte e preciso, bem superior às alternativas.',
        Excellent: 'Um lance excelente, muito próximo da melhor opção legal.',
        Solid: 'Um lance sólido e equilibrado que mantém boa posição.',
        Mistake: 'Um erro que cede vantagem clara ao adversário.',
        Blunder: 'Um erro grave com grande perda material ou posicional.',
        Opening: 'Um lance de uma sequência de abertura reconhecida.',
        forced: ' (único lance legal)',
        multiCap: ' com captura múltipla decisiva',
        promo: ' com promoção a dama voadora'
      },
      ru: {
        Royal: 'Исключительный ход, создающий решающее тактическое преимущество.',
        Masterpiece: 'Очень сильный и точный ход, заметно лучше альтернатив.',
        Excellent: 'Отличный ход, максимально близкий к лучшему варианту.',
        Solid: 'Надёжный, сбалансированный ход без существенных ошибок.',
        Mistake: 'Ошибка, дающая сопернику заметное преимущество.',
        Blunder: 'Грубая ошибка с большой потерей материала или позиции.',
        Opening: 'Ход из признанной дебютной последовательности шашек.',
        forced: ' (единственный допустимый ход)',
        multiCap: ' с решающим серийным взятием',
        promo: ' с превращением в дамку'
      },
      zh: {
        Royal: '极为罕见的决定性战术妙着，远超所有其他走法。',
        Masterpiece: '非常强力且精准的一步，明显优于其他合法走法。',
        Excellent: '极佳的一步，非常接近棋盘上的最佳选择。',
        Solid: '稳健平衡的一步，保持良好局面且无明显失误。',
        Mistake: '失误，丢掉明显优势并改善了对手的局面。',
        Blunder: '严重漏着，导致重大子力或局面损失。',
        Opening: '符合公认跳棋开局理论的走法。',
        forced: '（唯一合法走法）',
        multiCap: '，伴随决定性连跳吃子',
        promo: '，并升变为飞王'
      },
      ja: {
        Royal: 'すべての代替手を圧倒する、極めて稀で決定的な一着です。',
        Masterpiece: '他の合法手を明確に上回る、非常に強力で正確な一手です。',
        Excellent: '最善手に非常に近い、優れた一手です。',
        Solid: '大きなミスなく均衡を保つ、堅実な一手です。',
        Mistake: '目立つ優位を手放し、相手に好機を与える悪手です。',
        Blunder: '駒損や大幅な不利につながる重大な失着です。',
        Opening: '知られたチェッカーの定跡手順に一致する一手です。',
        forced: '（唯一の合法手）',
        multiCap: '（決定的な連続取り）',
        promo: '（フライングキングへの昇格）'
      },
      ko: {
        Royal: '모든 대안을 압도하는 극히 드문 결정적 수입니다.',
        Masterpiece: '다른 합법 수들보다 뚜렷하게 앞서는 매우 강력하고 정확한 수입니다.',
        Excellent: '최선의 수에 매우 가까운 훌륭한 수입니다.',
        Solid: '큰 실수 없이 균형을 유지하는 안정적인 수입니다.',
        Mistake: '눈에 띄는 우위를 내주고 상대에게 기회를 주는 실수입니다.',
        Blunder: '큰 기물 손실이나 형세 악화를 부르는 치명적 실책입니다.',
        Opening: '알려진 체커 오프닝 이론과 일치하는 수입니다.',
        forced: ' (유일한 합법 수)',
        multiCap: ' (결정적 연속 잡기)',
        promo: ' (플라잉 킹 승급)'
      }
    };
    const t = M[L] || M.en;
    let txt = t[rating] || t.Solid;
    if (ctx && ctx.forced) txt += t.forced;
    else if (ctx && ctx.captures >= 2) txt += t.multiCap;
    else if (ctx && ctx.promote) txt += t.promo;
    if (isOpening) {
      const opNote = opName ? `${t.Opening} (${opName})` : t.Opening;
      txt = `${txt} — ${opNote}`;
    }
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

    // 1. Check strict continuous checkers opening book as independent stage/context metadata
    //    (NEVER cancels or overrides the real engine quality rating below!)
    const prefix = Array.isArray(options.prefixNotations)
      ? options.prefixNotations
      : (plyIndex === 0 ? [playedNotation] : null);
    const bookHit = prefix ? lookupOpening(prefix, plyIndex) : { inBook: false, name: null };

    // 2. Always compute real Checkers Royale engine quality evaluation (Royal..Blunder)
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
    const evalBefore = Engine.evaluate(bBefore, mover);
    const evalAfter = Engine.evaluate(moveRec.boardAfter, mover);
    const evalGain = evalAfter - evalBefore;
    const delta = bestScore - playedScore; // >= 0 loss relative to best move
    const gapToSecond = secondEntry ? (bestScore - secondEntry.score) : 0;
    const forced = legal.length === 1;
    const captures = moveRec.captures ? moveRec.captures.length : 0;
    const oppThreatAfter = hasImmediateThreat(moveRec.boardAfter, -mover);
    const isBest = Engine.movesEqual(bestEntry.move, moveRec);

    // Calibrated pure-checkers rating scale (man=100, king=205, forced win=±100000)
    let rating = 'Solid';
    if (forced) {
      rating = 'Solid';
    } else if (
      delta >= 150 ||
      (bestScore > 50000 && playedScore < 50000) ||
      (playedScore < -50000 && bestScore > -50000) ||
      (delta >= 115 && oppThreatAfter)
    ) {
      rating = 'Blunder';
    } else if (delta >= 55 || (delta >= 40 && oppThreatAfter)) {
      rating = 'Mistake';
    } else if (
      isBest &&
      legal.length >= 3 &&
      (
        (bestScore > 50000 && (!secondEntry || secondEntry.score < 50000)) ||
        (gapToSecond >= 195 && (captures >= 2 || moveRec.promote || (evalGain >= 90 && !oppThreatAfter)))
      )
    ) {
      rating = 'Royal';
    } else if (
      isBest &&
      legal.length >= 2 &&
      (
        gapToSecond >= 95 ||
        (captures >= 2 && gapToSecond >= 55) ||
        (moveRec.promote && gapToSecond >= 60)
      )
    ) {
      rating = 'Masterpiece';
    } else if (delta <= 8 && legal.length >= 2 && (isBest || gapToSecond <= 20)) {
      rating = 'Excellent';
    } else if (delta < 55) {
      rating = 'Solid';
    }

    const r = RATINGS[rating];
    const opR = RATINGS.Opening;
    const bestNotation = Engine.formatMoveNotation(bestEntry.move);
    const isOpening = !!bookHit.inBook;
    const openingName = isOpening ? bookHit.name : null;
    const ctx = { forced, captures, promote: !!moveRec.promote, openingName };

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
      isOpening,
      openingName,
      openingMeta: isOpening ? {
        key: 'Opening',
        symbol: opR.symbol,
        color: opR.color,
        badgeBg: opR.badgeBg,
        badgeText: opR.badgeText,
        squareBg: opR.squareBg
      } : null,
      score: Math.round(playedScore),
      bestScore: Math.round(bestScore),
      evalBefore: Math.round(evalBefore),
      evalAfter: Math.round(evalAfter),
      evalGain: Math.round(evalGain),
      delta: Math.round(delta),
      gapToSecond: Math.round(gapToSecond),
      forced,
      playedNotation,
      bestNotation,
      reason: reasonText(rating, isOpening, ctx, options.lang),
      reasonKey: { rating, isOpening, forced, captures, promote: !!moveRec.promote, openingName }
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
      // Count quality rating AND independently count Opening stage tag when present
      if (counts[a.rating] !== undefined && a.rating !== 'Opening') counts[a.rating]++;
      const s = a.turn === 1 ? bySide.white : bySide.black;
      if (s[a.rating] !== undefined && a.rating !== 'Opening') s[a.rating]++;
      if (a.isOpening || a.rating === 'Opening') {
        counts.Opening++;
        s.Opening++;
      }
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
      const cacheKey = 'v3|' + prefixKey + '|' + Engine.posKey(rec.boardBefore, rec.turn);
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
      setTimeout(step, 24);
    }

    setTimeout(step, 16);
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
