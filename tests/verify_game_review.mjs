import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Engine = require('../shared/engine.js');
const Analyzer = require('../shared/analyzer.js');

function makeBoard(pieces) {
  const b = Array.from({ length: 8 }, () => Array(8).fill(0));
  for (const [[r, c], v] of pieces) b[r][c] = v;
  return b;
}

function recordMove(board, turn, move) {
  return {
    turn,
    ...move,
    notation: Engine.formatMoveNotation(move),
    boardBefore: board,
    boardAfter: Engine.applyMove(board, move)
  };
}

function playSequence(notations, startBoard = null, startTurn = 1) {
  let b = startBoard ? startBoard.map(r => r.slice()) : Engine.initialBoard();
  let turn = startTurn;
  const hist = [];
  for (const nt of notations) {
    const mv = Engine.generateMoves(b, turn).find(m => Engine.formatMoveNotation(m) === nt);
    assert.ok(mv, `Move ${nt} must be legal at ply ${hist.length}`);
    const rec = recordMove(b, turn, mv);
    hist.push(rec);
    b = rec.boardAfter;
    turn = -turn;
  }
  return hist;
}

let passed = 0;
async function check(name, fn) {
  try {
    const detail = await fn();
    passed++;
    console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  } catch (err) {
    console.error(`FAIL  ${name}\n  ${err && err.stack ? err.stack : err}`);
    process.exitCode = 1;
  }
}

await check('GR-01 Approved 7 ratings only, zero chess names, distinct Royal vs Masterpiece', () => {
  const expected = ['Royal', 'Masterpiece', 'Excellent', 'Solid', 'Mistake', 'Blunder', 'Opening'];
  assert.deepEqual(Analyzer.RATING_ORDER, expected);
  const banned = ['Brilliant', 'Great', 'Best', 'Good', 'Inaccuracy'];
  for (const k of banned) assert.equal(Analyzer.RATINGS[k], undefined, `Forbidden rating ${k} present`);
  assert.notEqual(Analyzer.RATINGS.Royal.badgeBg, Analyzer.RATINGS.Masterpiece.badgeBg);
  assert.notEqual(Analyzer.RATINGS.Royal.symbol, Analyzer.RATINGS.Masterpiece.symbol);
  assert.equal(Analyzer.RATINGS.Opening.badgeBg, '#4b5563');
  return '7 exact ratings verified';
});

await check('GR-02 Short match & opening->midgame transition (exclusive Opening)', async () => {
  const seq = ['c3-d4', 'f6-e5', 'd4xf6', 'g7xe5', 'b2-c3', 'e7-f6'];
  const hist = playSequence(seq);
  const res = hist.map((rec, i) => Analyzer.analyzeMove(rec, i, { depth: 2, maxMs: 120, prefixNotations: seq, lang: 'en' }));
  const sum = Analyzer.summarizeAnalyses(res);
  assert.equal(res[0].rating, 'Opening', 'Move 1 in book must be exclusively Opening');
  assert.equal(res[0].isOpening, true);
  assert.ok(['Royal', 'Masterpiece', 'Excellent', 'Solid'].includes(res[0].qualityRating));
  // Ensure sum counts NEVER double-count any move
  const sumTotal = Object.values(sum.total).reduce((a, b) => a + b, 0);
  assert.equal(sumTotal, hist.length, `Sum total (${sumTotal}) must equal move count (${hist.length})`);
  // Check transition out of Opening once leaving book or phase
  const hasNonOpening = res.some(r => r.rating !== 'Opening');
  assert.ok(hasNonOpening, 'Expected at least one non-Opening rating in game');
  return `opening moves=${sum.total.Opening}, total=${sumTotal}, evalCurve=${sum.evalCurve.length}`;
});

await check('GR-03 Long match (20+ plies) with varied moves, eval curve & accuracy stats', () => {
  let b = Engine.initialBoard();
  let turn = 1;
  const hist = [];
  for (let i = 0; i < 20; i++) {
    const legal = Engine.generateMoves(b, turn);
    if (!legal.length) break;
    const scored = Engine.scoreAllMoves(b, turn, 1, 40);
    // Pick mix of best and 2nd best to generate real variance
    const chosen = (i % 5 === 4 && scored.length > 1) ? scored[1].move : scored[0].move;
    const rec = recordMove(b, turn, chosen);
    hist.push(rec);
    b = rec.boardAfter;
    turn = -turn;
  }
  assert.ok(hist.length >= 18, `Expected long match >=18 plies, got ${hist.length}`);
  const prefix = hist.map(r => r.notation);
  const res = hist.map((rec, i) => Analyzer.analyzeMove(rec, i, { depth: 2, maxMs: 90, prefixNotations: prefix, lang: 'ar' }));
  const sum = Analyzer.summarizeAnalyses(res);
  assert.equal(res.length, hist.length);
  assert.equal(Object.values(sum.total).reduce((a, b) => a + b, 0), hist.length);
  assert.ok(sum.accuracy.white === null || (sum.accuracy.white >= 0 && sum.accuracy.white <= 100));
  assert.ok(sum.accuracy.black === null || (sum.accuracy.black >= 0 && sum.accuracy.black <= 100));
  assert.ok(res.every(r => r.bestLine && r.bestLine.length >= 1), 'Every move must include bestLine');
  return `${hist.length} plies, W=${sum.accuracy.white}%, B=${sum.accuracy.black}%`;
});

await check('GR-04 Multi-capture chain (forward-first then backward) & repeated captures', () => {
  // White man on d4 (4,3), Black men on c5 (3,2) & c7 (1,2) — forward jump to b6 then backward/sideways jump if set up
  // Set up clean 2-capture chain: W d4(4,3) -> captures e5(3,4) to f6(2,5) -> captures e7(1,4) to d8(0,3) [Wait: promotes]
  // Better: W c3(5,2) -> captures d4(4,3) to e5(3,4) -> captures f4(4,5) [backward!] to g3(5,6)
  const b = makeBoard([
    [[5, 2], 1],  // c3
    [[4, 3], -1], // d4
    [[4, 5], -1], // f4
    [[0, 7], -1]  // h8
  ]);
  const capMove = Engine.generateMoves(b, 1).find(m => m.captures && m.captures.length === 2);
  assert.ok(capMove, 'Expected 2-capture forward-then-backward chain');
  const rec = recordMove(b, 1, capMove);
  const a = Analyzer.analyzeMove(rec, 6, { depth: 2, maxMs: 120, lang: 'en' });
  assert.equal(a.captures, 2);
  assert.equal(a.rating === 'Opening', false);
  assert.ok(a.reason.includes('2') || a.reason.toLowerCase().includes('capture'), `Expected capture explanation, got: ${a.reason}`);
  return `${rec.notation} rated ${a.rating} (${a.reason.slice(0, 60)}...)`;
});

await check('GR-05 Promotion to flying king detected & explained', () => {
  const b = makeBoard([
    [[1, 2], 1],  // c7 -> d8/b8 promotes
    [[4, 5], -1], // f4
    [[6, 1], 1],  // b2
    [[2, 7], -1]  // h6
  ]);
  const promo = Engine.generateMoves(b, 1).find(m => m.promote);
  assert.ok(promo, 'Expected promotion move');
  const rec = recordMove(b, 1, promo);
  const a = Analyzer.analyzeMove(rec, 14, { depth: 2, maxMs: 120, lang: 'fr' });
  assert.equal(a.promote, true);
  assert.notEqual(a.rating, 'Opening');
  assert.ok(a.bestLine.length >= 1);
  return `${rec.notation} -> ${a.rating} (${a.reason.slice(0, 60)}...)`;
});

await check('GR-06 Mistake / Blunder & Missed Opportunity with best-move arrow data', () => {
  // White has a winning multi-capture or safe move, vs hanging a piece
  const b = makeBoard([
    [[4, 3], 1],  // d4
    [[2, 1], -1], // b6
    [[6, 5], 1],  // f2 safe
    [[0, 7], -1]  // h8
  ]);
  const bad = Engine.generateMoves(b, 1).find(m => m.from[0] === 4 && m.from[1] === 3 && m.path[0][0] === 3 && m.path[0][1] === 2);
  assert.ok(bad, 'Expected suicidal d4-c5');
  const a = Analyzer.analyzeMove(recordMove(b, 1, bad), 8, { depth: 3, maxMs: 180, lang: 'en' });
  assert.ok(['Mistake', 'Blunder'].includes(a.rating), `Expected Mistake/Blunder, got ${a.rating}`);
  assert.ok(a.bestMove && a.bestMove.from && a.bestMove.to, 'Missing bestMove arrow coordinates');
  assert.notEqual(a.bestNotation, a.playedNotation, 'Best move should differ from blunder');
  assert.ok(a.reason.includes(a.bestNotation) || a.reason.includes(a.playedNotation), 'Explanation must reference real square/move');
  return `${a.playedNotation} rated ${a.rating}, best=${a.bestNotation}, delta=${a.delta}`;
});

await check('GR-07 Win ending & Draw ending analyzer summary stability', () => {
  // Win: white captures last black piece
  const bWin = makeBoard([[[3, 2], 1], [[2, 3], -1]]);
  const winMove = Engine.generateMoves(bWin, 1)[0];
  const aWin = Analyzer.analyzeMove(recordMove(bWin, 1, winMove), 24, { depth: 2, maxMs: 120, lang: 'en' });
  assert.ok(aWin && Number.isFinite(aWin.whitePlayedScore));
  const sumWin = Analyzer.summarizeAnalyses([aWin]);
  assert.equal(Object.values(sumWin.total).reduce((a, b) => a + b, 0), 1);
  // Draw-like equal endgame with two flying kings
  const bDraw = makeBoard([[[0, 1], -2], [[7, 6], 2]]);
  const km = Engine.generateMoves(bDraw, 1).find(m => Math.max(Math.abs(m.path[0][0] - m.from[0]), Math.abs(m.path[0][1] - m.from[1])) >= 2);
  assert.ok(km, 'Expected long-range flying king move');
  const aDraw = Analyzer.analyzeMove(recordMove(bDraw, 1, km), 40, { depth: 2, maxMs: 120, lang: 'en' });
  assert.equal(aDraw.flyingKingMove, true);
  assert.notEqual(aDraw.rating, 'Opening');
  return `winScore=${aWin.whitePlayedScore}, drawKing=${aDraw.rating}`;
});

await check('GR-08 How to Play has 12 core topics, interactive capture-chain demo & no Game Review lesson', () => {
  const ui = fs.readFileSync('tools/ui.js', 'utf8');
  const extra = fs.readFileSync('tools/locales_extra.js', 'utf8');
  const howSvg = fs.readFileSync('tools/howto_svg.js', 'utf8');
  const cardsStart = ui.indexOf('const cards = [', ui.indexOf('function renderHowTo'));
  const cardsEnd = ui.indexOf('box.replaceChildren();', cardsStart);
  assert.ok(cardsStart >= 0 && cardsEnd > cardsStart, 'How to Play cards block must exist');
  const cards = ui.slice(cardsStart, cardsEnd);
  assert.equal((cards.match(/^\s+ch: '/gm) || []).length, 12, 'How to Play must contain exactly 12 core topics');
  for (let n = 1; n <= 12; n++) assert.ok(cards.includes(`'${n}. `) || cards.includes(`'${n}.`), `Missing How to Play topic ${n}`);
  assert.ok(!cards.includes('Game Review') && !cards.includes('Approved Game Review Ratings'), 'Game Review must stay out of 2.0 How to Play');
  assert.ok(howSvg.includes('startingBoard:') && howSvg.includes('chainStep:') && howSvg.includes('noRepeatCapture:'));
  assert.ok(ui.includes('htChapters') && ui.includes('interactiveChain: true'));
  // Every lesson, including the interactive capture-chain captions and win/draw bullets,
  // must be translated instead of falling back to English in the seven extra locales.
  for (const lang of ['es', 'de', 'pt', 'ru', 'zh', 'ja', 'ko']) {
    const count = (cards.match(new RegExp('\\\\b' + lang + ': \\\\[', 'g')) || []).length;
    assert.equal(count, 13, `How to Play must provide 12 lesson translations and one win/draw bullet translation for ${lang}`);
  }
  assert.ok(ui.includes('no longest-capture rule') && ui.includes('80 half-moves') && ui.includes('ends immediately'));
  // Player-facing opponent labels must use each language's approved localized wording.
  for (const label of ['ضد الذكاء الاصطناعي', 'vs Bot', 'Contre l’IA']) {
    assert.ok(ui.includes(label), `Missing localized opponent label: ${label}`);
  }
  for (const label of ['Contra la IA', 'Gegen die KI', 'Contra a IA', 'Против бота', '挑战机器人', 'ボットと対戦', '봇 대전']) {
    assert.ok(extra.includes(label), `Missing localized opponent label: ${label}`);
  }
  return '12 core lessons, interactive capture chain, no Game Review lesson, and Bot terminology in all 10 languages verified';
});

await check('GR-09 Free 5-platform build configs ONLY (no DEB/RPM/AAB/PKG)', () => {
  const pkg = JSON.parse(fs.readFileSync('windows/package.json', 'utf8'));
  const wf = fs.readFileSync('.github/workflows/build-apps.yml', 'utf8');
  assert.deepEqual(pkg.build.win.target.map(t => t.target), ['portable']);
  assert.deepEqual(pkg.build.linux.target.map(t => t.target), ['AppImage']);
  assert.deepEqual(pkg.build.mac.target, ['dmg']);
  assert.equal(pkg.build.mac.identity, null);
  assert.equal(pkg.build.dmg.sign, false);
  for (const job of ['build-windows:', 'build-linux:', 'build-android:', 'build-macos:', 'build-ios:']) {
    assert.ok(wf.includes(job), `Missing workflow job ${job}`);
  }
  for (const art of [
    'CheckersRoyale-2.0-Windows-x64-EXE',
    'CheckersRoyale-2.0-Linux-x64-AppImage',
    'CheckersRoyale-2.0-Android-APK',
    'CheckersRoyale-2.0-macOS',
    'CheckersRoyale-2.0-iOS-IPA'
  ]) {
    assert.ok(wf.includes(art), `Missing artifact ${art}`);
  }
  assert.ok(!/bundleRelease|\.aab\b|--linux\s+(deb|rpm)|\bpkg\b/i.test(wf.replace(/NO DEB, NO RPM/gi, '').replace(/NO AAB/gi, '').replace(/NO PKG/gi, '')), 'Unexpected paid/excluded package format in workflow');
  assert.ok(fs.existsSync('ios/CheckersRoyale.xcodeproj/project.pbxproj'));
  assert.ok(fs.existsSync('ios/CheckersRoyale/ViewController.swift'));
  assert.ok(fs.existsSync('ios/CheckersRoyale/Info.plist'));
  return '5 free platform configs verified (EXE, AppImage, APK, ad-hoc signed DMG, unsigned IPA)';
});

await check('GR-10 Analysis sandbox: both players alternating, multi-capture, promo, flying king & immutability', () => {
  // 1. Alternating trial sequence (White alternative -> Black alternative reply)
  const b0 = Engine.initialBoard();
  const snap0 = JSON.stringify(b0);
  const wMoves = Engine.generateMoves(b0, 1);
  const wAlt = wMoves.find(m => Engine.formatMoveNotation(m) === 'c3-d4') || wMoves[0];
  const b1 = Engine.applyMove(b0, wAlt);
  const rec1 = recordMove(b0, 1, wAlt);
  const sb1 = Analyzer.analyzeSandboxMove(b0, 1, rec1, b1, { depth: 2, maxMs: 120, lang: 'en' });
  assert.equal(sb1.mover, 1);
  assert.ok(sb1.move && sb1.move.rating !== 'Opening', 'Sandbox must NOT mask trial moves as Opening');
  assert.ok(Number.isFinite(sb1.whiteEvalAfter) && Number.isFinite(sb1.moverEvalDelta));
  assert.ok(Array.isArray(sb1.bestLine) && sb1.bestLine.length >= 1);

  // Black reply from resulting board
  const bMoves = Engine.generateMoves(b1, -1);
  const bAlt = bMoves[bMoves.length - 1];
  const b2 = Engine.applyMove(b1, bAlt);
  const rec2 = recordMove(b1, -1, bAlt);
  const sb2 = Analyzer.analyzeSandboxMove(b1, -1, rec2, b2, { depth: 2, maxMs: 120, lang: 'en' });
  assert.equal(sb2.mover, -1);
  assert.ok(sb2.move && sb2.move.rating !== 'Opening');
  assert.ok(sb2.bestReply === null || typeof sb2.bestReply.notation === 'string');

  // Strict immutability: original board untouched
  assert.equal(JSON.stringify(b0), snap0, 'Original board must NEVER be mutated by sandbox analysis');

  // 2. Multi-capture chain in sandbox
  const bChain = makeBoard([[[5, 2], 1], [[4, 3], -1], [[4, 5], -1], [[0, 7], -1]]);
  const snapChain = JSON.stringify(bChain);
  const capMv = Engine.generateMoves(bChain, 1).find(m => m.captures && m.captures.length === 2);
  assert.ok(capMv, 'Expected 2-capture chain in sandbox');
  const sbChain = Analyzer.analyzeSandboxMove(bChain, 1, recordMove(bChain, 1, capMv), Engine.applyMove(bChain, capMv), { depth: 2, maxMs: 120, lang: 'en' });
  assert.equal(sbChain.move.captures, 2);
  assert.equal(JSON.stringify(bChain), snapChain);

  // 3. Promotion ends turn immediately in sandbox
  const bPromo = makeBoard([[[1, 2], 1], [[1, 4], -1], [[6, 1], 1], [[0, 7], -1]]);
  const promoMv = Engine.generateMoves(bPromo, 1).find(m => m.promote);
  assert.ok(promoMv, 'Expected promotion move in sandbox');
  const bAfterPromo = Engine.applyMove(bPromo, promoMv);
  const sbPromo = Analyzer.analyzeSandboxMove(bPromo, 1, recordMove(bPromo, 1, promoMv), bAfterPromo, { depth: 2, maxMs: 120, lang: 'en' });
  assert.equal(sbPromo.promotionAchieved, true);
  const pDst = promoMv.path[promoMv.path.length - 1];
  assert.equal(bAfterPromo[pDst[0]][pDst[1]], 2, 'Promoted piece must be a white king (2)');

  // 4. Flying king move in sandbox
  const bKing = makeBoard([[[7, 6], 2], [[0, 1], -2]]);
  const kingMv = Engine.generateMoves(bKing, 1).find(m => Math.max(Math.abs(m.path[0][0] - m.from[0]), Math.abs(m.path[0][1] - m.from[1])) >= 2);
  assert.ok(kingMv, 'Expected flying king glide');
  const sbKing = Analyzer.analyzeSandboxMove(bKing, 1, recordMove(bKing, 1, kingMv), Engine.applyMove(bKing, kingMv), { depth: 2, maxMs: 120, lang: 'en' });
  assert.equal(sbKing.move.flyingKingMove, true);

  // 5. UI sandbox isolation & controls wiring
  const ui = fs.readFileSync('tools/ui.js', 'utf8');
  assert.ok(ui.includes('enterSandboxAt(') && ui.includes('exitSandbox(') && ui.includes('onSandboxCell('));
  assert.ok(ui.includes('rvSbUndo') && ui.includes('rvSbRedo') && ui.includes('rvSbReset') && ui.includes('rvSbBestBtn') && ui.includes('rvSbLineBtn'));
  assert.ok(ui.includes('G.sb.frames.slice(0, G.sb.cursor + 1)'), 'Undo/Redo branch truncation required');
  assert.ok(ui.includes('escapeHtml'), 'escapeHtml helper must be defined');
  return 'alternating turns, multi-cap, promo, flying king & immutability verified';
});

await check('GR-11 Strict Player 1 vs Player 2 separation (forward AND reverse matches)', () => {
  // Forward: White plays best/solid, Black blunders hard
  const bFwd = makeBoard([
    [[5, 2], 1], [[6, 5], 1], // White safe men
    [[3, 4], -1], [[0, 7], -1] // Black man ready to blunder
  ]);
  const wGood = Engine.generateMoves(bFwd, 1).find(m => m.from[0] === 6 && m.from[1] === 5);
  const b1 = Engine.applyMove(bFwd, wGood);
  const bBlunder = Engine.generateMoves(b1, -1).find(m => {
    const dst = m.path[m.path.length - 1];
    return m.from[0] === 3 && m.from[1] === 4 && dst[0] === 4 && dst[1] === 3;
  });
  assert.ok(wGood && bBlunder, 'Expected forward test moves');
  const fwdHist = [recordMove(bFwd, 1, wGood), recordMove(b1, -1, bBlunder)];
  const fwdAna = fwdHist.map((r, i) => Analyzer.analyzeMove(r, 10 + i, { depth: 3, maxMs: 180, lang: 'en' }));
  const fwdSum = Analyzer.summarizeAnalyses(fwdAna);
  assert.ok(fwdSum.perSide && fwdSum.perSide.white && fwdSum.perSide.black);
  assert.equal(fwdSum.perSide.white.moveCount, 1);
  assert.equal(fwdSum.perSide.black.moveCount, 1);
  assert.ok(fwdSum.perSide.white.accuracy >= fwdSum.perSide.black.accuracy, `Expected W (${fwdSum.perSide.white.accuracy}) >= B (${fwdSum.perSide.black.accuracy})`);
  assert.ok(fwdSum.perSide.white.bestMovesList.every(m => m.turn === 1));
  assert.ok(fwdSum.perSide.white.worstMovesList.every(m => m.turn === 1));
  assert.ok(fwdSum.perSide.black.bestMovesList.every(m => m.turn === -1));
  assert.ok(fwdSum.perSide.black.worstMovesList.every(m => m.turn === -1));
  // Ensure Black's blunder NEVER appears in White's counts
  assert.equal((fwdSum.perSide.white.counts.Blunder || 0) + (fwdSum.perSide.white.counts.Mistake || 0), 0, 'White must NOT inherit Black blunder');
  assert.ok((fwdSum.perSide.black.counts.Blunder || 0) + (fwdSum.perSide.black.counts.Mistake || 0) >= 1, 'Black blunder must stay in Black card');

  // Reverse: White blunders hard, Black picks best of 2 legal captures (non-forced!)
  const bRev = makeBoard([
    [[4, 3], 1], [[6, 5], 1],
    [[2, 1], -1], [[2, 3], -1], [[0, 7], -1]
  ]);
  const wBlunder = Engine.generateMoves(bRev, 1).find(m => {
    const dst = m.path[m.path.length - 1];
    return m.from[0] === 4 && m.from[1] === 3 && dst[0] === 3 && dst[1] === 2;
  });
  const rb1 = Engine.applyMove(bRev, wBlunder);
  const bBestChoice = Engine.scoreAllMoves(rb1, -1, 3, 180)[0].move;
  assert.ok(Engine.generateMoves(rb1, -1).length >= 2, 'Black must have >=2 legal captures so move is scored');
  assert.ok(wBlunder && bBestChoice, 'Expected reverse test moves');
  const revHist = [recordMove(bRev, 1, wBlunder), recordMove(rb1, -1, bBestChoice)];
  const revAna = revHist.map((r, i) => Analyzer.analyzeMove(r, 10 + i, { depth: 3, maxMs: 180, lang: 'en' }));
  const revSum = Analyzer.summarizeAnalyses(revAna);
  assert.ok(revSum.perSide.black.accuracy > revSum.perSide.white.accuracy, `Expected B (${revSum.perSide.black.accuracy}) > W (${revSum.perSide.white.accuracy})`);
  assert.ok((revSum.perSide.white.counts.Blunder || 0) + (revSum.perSide.white.counts.Mistake || 0) >= 1, 'White blunder must stay in White card');
  assert.equal((revSum.perSide.black.counts.Blunder || 0) + (revSum.perSide.black.counts.Mistake || 0), 0, 'Black must NOT inherit White blunder');
  assert.ok(revSum.perSide.black.bestMovesList.every(m => m.turn === -1));
  assert.ok(revSum.perSide.white.worstMovesList.every(m => m.turn === 1));

  // Verify 2-column player table & separate cards in UI
  const ui = fs.readFileSync('tools/ui.js', 'utf8');
  assert.ok(ui.includes('rv-moves-head') && ui.includes('rv-mv-pair') && ui.includes('rv-player-card'));
  assert.ok(ui.includes('rvEvalFullMatch') && ui.includes('rvMatchTotals'));
  return `forward W=${fwdSum.perSide.white.accuracy}%/B=${fwdSum.perSide.black.accuracy}%, reverse W=${revSum.perSide.white.accuracy}%/B=${revSum.perSide.black.accuracy}%`;
});

await check('GR-12 Protruding SVG rating badges (zero clipping), 4 arrow colors & sandbox DOM IDs', () => {
  const css = fs.readFileSync('tools/ui.css', 'utf8');
  const html = fs.readFileSync('tools/shell.html', 'utf8');
  const ui = fs.readFileSync('tools/ui.js', 'utf8');

  // Protruding corner badge geometry & zero clipping (desktop 38px / mobile 32px)
  assert.ok(css.includes('.rv-mv-badge{') && css.includes('position:absolute;top:-13px;inset-inline-end:-13px'));
  assert.ok(css.includes('width:38px;height:38px') && css.includes('width:32px;height:32px'));
  assert.ok(css.includes('.rv-mv-badge .rv-glyph-svg,.rv-mv-badge svg{width:24px;height:24px'));
  assert.ok(css.includes('.rv-mv-badge .rv-glyph-svg,.rv-mv-badge svg{width:20px;height:20px'));
  assert.ok(css.includes('.rv-mv-cell{\n  position:relative;overflow:visible;'), 'Move cell must allow badge overflow');
  assert.ok(css.includes('.rv-mv-pair{') && css.includes('overflow:visible;'));
  assert.ok(css.includes('padding:18px 20px 18px 20px;'), 'Desktop scroll padding (20px) must exceed 13px offset + 5px ring (18px)');
  assert.ok(css.includes('padding:16px 18px 16px 18px;'), 'Mobile scroll padding (18px) must exceed 10px offset + 5px ring (15px)');
  assert.ok(css.includes('padding-inline-end:34px;'), 'Move cell must reserve clear space away from protruding badge (RTL & LTR)');
  assert.ok(css.includes('padding-inline-end:28px'), 'Mobile move cell must reserve clear space away from protruding badge');

  // 4 distinct SVG arrow colors in renderReviewArrows
  for (const hex of ['#38bdf8', '#22c55e', '#f97316', '#eab308']) {
    assert.ok(ui.includes(hex), `Missing distinct arrow color ${hex}`);
  }

  // All required sandbox & separated-review DOM IDs present
  for (const id of [
    'rvEvalLabel', 'rvSandboxToggle', 'rvSandboxBar', 'rvSbTurnPill',
    'rvSbPlies', 'rvSbUndo', 'rvSbRedo', 'rvSbBestBtn', 'rvSbLineBtn',
    'rvSbReset', 'rvSbLegend', 'rvSbCompare', 'rvMatchTotalLabel'
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing DOM id="${id}" in shell.html`);
  }
  return '38px/32px protruding SVG badges, zero-clip padding math, 4 arrows & 13 DOM IDs verified';
});

await check('GR-13 Pure inline SVG glyphs for ALL 7 ratings & global layout/overflow/z-index regression guards', () => {
  const css = fs.readFileSync('tools/ui.css', 'utf8');
  const html = fs.readFileSync('tools/shell.html', 'utf8');
  const ui = fs.readFileSync('tools/ui.js', 'utf8');

  // 1. All 7 ratings rendered via ratingGlyphSvg() — NO plain text r.symbol in badges
  assert.ok(ui.includes('function ratingGlyphSvg(ratingKey, size)'));
  for (const k of ['Royal', 'Masterpiece', 'Excellent', 'Solid', 'Mistake', 'Blunder']) {
    assert.ok(ui.includes(`ratingKey === '${k}'`), `Missing explicit SVG glyph branch for ${k}`);
  }
  assert.ok(ui.includes('return openingBookSvg(s);') && ui.includes('rv-book-svg'), 'Opening must render bold Open Book SVG');
  assert.ok(!ui.includes('<polygon points="16,5.2') && !ui.includes('◇'), 'Diamond SVG/symbol must NOT be used for Opening in UI');
  assert.ok(!/\br\.symbol\b|\breviewRating\.symbol\b|\ba\.symbol\b/.test(ui), 'Plain text rating .symbol must NOT be rendered in UI');
  assert.ok(ui.includes("makeBadgeCircle(a.rating, 'rv-modal-badge', 24)"), 'Rating detail modal must use SVG badge');

  // 2. Global layout, overflow, z-index & responsive safety guards
  const rpIdx = css.indexOf('.review-panel{');
  const rpBlock = css.slice(rpIdx, css.indexOf('}', rpIdx) + 1);
  assert.ok(rpBlock.includes('overflow-y:auto'), 'Desktop .review-panel must scroll cleanly instead of clipping content');
  assert.ok(css.includes('width:clamp(410px,34vw,480px)'), 'Wide desktop (>=1200px) review panel must stay spacious');
  assert.ok(css.includes('.rv-sb-controls{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));'), 'Sandbox controls must use non-overflowing grid');
  assert.ok(css.includes('.rv-pc-ratings{grid-template-columns:1fr}'), 'Narrow phone player rating grid must collapse to 1 column');
  assert.ok(css.includes('padding-top:max(62px,calc(env(safe-area-inset-top) + 56px))'), 'Short-viewport main menu must clear top account FAB');
  assert.ok(css.includes('padding-bottom:max(42px,calc(env(safe-area-inset-bottom) + 36px))'), 'Short-viewport main menu must clear bottom version badge');
  assert.ok(css.includes('.dlg{\n  width:100%;max-width:min(420px,100%);max-height:calc(100dvh - 28px);min-height:0;overflow-y:auto;\n  overscroll-behavior:contain;'), 'Modals must contain scroll and never clip');
  assert.ok(css.includes('.rv-moves-head{\n  position:sticky;top:-18px;z-index:8;'), 'Sticky move header z-index (8) must sit above protruding badges (6)');
  assert.ok(css.includes('flex-wrap:wrap') && html.includes('flex:1 1 160px'), 'Card headers must wrap cleanly on narrow screens');

  // 3. Layering invariant: modal (300) > fabs (260) > menu (100), toast (500) on top
  const zOf = (sel) => {
    const i = css.indexOf('\n' + sel);
    assert.ok(i >= 0, `Missing selector ${sel}`);
    const m = css.slice(i, css.indexOf('}', i)).match(/z-index:(\d+)/);
    assert.ok(m, `Missing z-index for ${sel}`);
    return Number(m[1]);
  };
  assert.ok(zOf('.toast{') > zOf('.modal{') && zOf('.modal{') > zOf('.account-fab{') && zOf('.account-fab{') > zOf('#menu{'));
  return '7 inline SVG glyphs, zero raw text symbols, overflow/z-index/RTL/LTR guards verified';
});

console.log(`\nGame Review & 5-Platform Suite: ${passed}/13 passed`);
