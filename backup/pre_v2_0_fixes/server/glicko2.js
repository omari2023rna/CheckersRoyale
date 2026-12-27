/**
 * Checkers Royale 2.00 — Glicko-2 Competitive Rating System
 *
 * Implements Mark Glickman's official Glicko-2 specification (http://www.glicko.net/glicko/glicko2.pdf)
 * for single-match rating periods, with Checkers Royale constraints:
 *   - Minimum rating floor: 100 (never drops below 100)
 *   - Maximum rating cap: NONE (unlimited upward progression)
 *   - Maximum single-match change: ±19 points (clamped AFTER genuine Glicko-2 calculation)
 *   - Initial placement mapped strictly server-side from 7 experience options (100..500)
 */

export const SCALE = 173.7178;
export const TAU = 0.5;
export const EPSILON = 1e-6;
export const DEFAULT_RD = 350.0;
export const MIN_RD = 30.0;
export const MAX_RD = 350.0;
export const DEFAULT_VOLATILITY = 0.06;
export const MIN_RATING = 100;
export const MAX_DELTA_PER_MATCH = 19;

/**
 * Authoritative internal mapping between onboarding experience selection and initial rating.
 * NEVER send these numeric values inside the placement UI options.
 */
export const EXPERIENCE_LEVELS = Object.freeze({
  complete_beginner: 100,
  very_beginner: 150,
  beginner: 200,
  beginner_intermediate: 250,
  intermediate: 300,
  advanced: 400,
  expert: 500
});

export function isValidExperienceLevel(level) {
  return typeof level === 'string' && Object.prototype.hasOwnProperty.call(EXPERIENCE_LEVELS, level);
}

export function ratingForExperience(level) {
  if (!isValidExperienceLevel(level)) return null;
  return EXPERIENCE_LEVELS[level];
}

function toMu(rating) {
  return (rating - 1500) / SCALE;
}

function toPhi(rd) {
  return rd / SCALE;
}

function fromMu(mu) {
  return mu * SCALE + 1500;
}

function fromPhi(phi) {
  return phi * SCALE;
}

function g(phi) {
  return 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
}

function expectedScore(mu, muOpp, phiOpp) {
  const exponent = -g(phiOpp) * (mu - muOpp);
  return 1 / (1 + Math.exp(Math.max(-60, Math.min(60, exponent))));
}

/**
 * Step 5 of Glicko-2: Solve for new volatility sigma' using the Illinois algorithm.
 */
function updateVolatility(phi, sigma, delta, v) {
  const a = Math.log(sigma * sigma);
  const deltaSq = delta * delta;
  const phiSq = phi * phi;
  const tauSq = TAU * TAU;

  const f = (x) => {
    const ex = Math.exp(x);
    const denom = phiSq + v + ex;
    const term1 = (ex * (deltaSq - phiSq - v - ex)) / (2 * denom * denom);
    const term2 = (x - a) / tauSq;
    return term1 - term2;
  };

  let A = a;
  let B;
  if (deltaSq > phiSq + v) {
    B = Math.log(deltaSq - phiSq - v);
  } else {
    let k = 1;
    while (f(a - k * TAU) < 0 && k < 100) {
      k += 1;
    }
    B = a - k * TAU;
  }

  let fA = f(A);
  let fB = f(B);
  let iter = 0;

  while (Math.abs(B - A) > EPSILON && iter < 100) {
    iter += 1;
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA = fA / 2;
    }
    B = C;
    fB = fC;
  }

  const sigmaPrime = Math.exp(A / 2);
  if (!Number.isFinite(sigmaPrime) || sigmaPrime <= 0) return sigma;
  return Math.max(0.01, Math.min(0.25, sigmaPrime));
}

/**
 * Compute updated Glicko-2 parameters for a single player after one match against an opponent.
 * score: 1 = win, 0.5 = draw, 0 = loss
 */
export function updateSinglePlayer(player, opponent, score) {
  const r = Number.isFinite(player.rating) ? player.rating : 1200;
  const rd = Number.isFinite(player.rd) ? Math.max(MIN_RD, Math.min(MAX_RD, player.rd)) : DEFAULT_RD;
  const vol = Number.isFinite(player.volatility) && player.volatility > 0 ? player.volatility : DEFAULT_VOLATILITY;

  const rOpp = Number.isFinite(opponent.rating) ? opponent.rating : 1200;
  const rdOpp = Number.isFinite(opponent.rd) ? Math.max(MIN_RD, Math.min(MAX_RD, opponent.rd)) : DEFAULT_RD;

  // Step 2: convert to Glicko-2 scale
  const mu = toMu(r);
  const phi = toPhi(rd);
  const muOpp = toMu(rOpp);
  const phiOpp = toPhi(rdOpp);

  // Step 3: estimated variance v
  const gOpp = g(phiOpp);
  const eScore = expectedScore(mu, muOpp, phiOpp);
  const vInv = gOpp * gOpp * eScore * (1 - eScore);
  const v = 1 / Math.max(1e-9, vInv);

  // Step 4: estimated improvement delta
  const delta = v * gOpp * (score - eScore);

  // Step 5: new volatility sigma'
  const sigmaPrime = updateVolatility(phi, vol, delta, v);

  // Step 6: pre-rating period RD
  const phiStar = Math.sqrt(phi * phi + sigmaPrime * sigmaPrime);

  // Step 7: updated phi' and mu'
  const phiPrime = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muPrime = mu + phiPrime * phiPrime * gOpp * (score - eScore);

  // Step 8: convert back to Glicko scale
  const rawNewRating = fromMu(muPrime);
  const newRd = Math.max(MIN_RD, Math.min(MAX_RD, fromPhi(phiPrime)));

  // Clamp single-match change strictly to [-19, +19] after genuine Glicko-2 calculation
  const rawDelta = rawNewRating - r;
  let roundedDelta = Math.round(rawDelta);
  const clampedDelta = Math.max(-MAX_DELTA_PER_MATCH, Math.min(MAX_DELTA_PER_MATCH, roundedDelta));

  // Enforce lower floor of 100, NO upper cap
  const newRating = Math.max(MIN_RATING, Math.round(r) + clampedDelta);
  const appliedDelta = newRating - Math.round(r);

  return {
    ratingBefore: Math.round(r),
    ratingAfter: newRating,
    rawDelta: Number(rawDelta.toFixed(4)),
    delta: appliedDelta,
    rdBefore: Number(rd.toFixed(4)),
    rdAfter: Number(newRd.toFixed(4)),
    volatilityBefore: Number(vol.toFixed(6)),
    volatilityAfter: Number(sigmaPrime.toFixed(6)),
    expectedScore: Number(eScore.toFixed(4))
  };
}

/**
 * Compute authoritative Glicko-2 updates for both players in a completed Ranked Match.
 * winner: 1 = white wins, -1 = black wins, 0 = draw
 */
export function computeGlicko2Match(white, black, winner) {
  const scoreWhite = winner === 1 ? 1 : (winner === -1 ? 0 : 0.5);
  const scoreBlack = 1 - scoreWhite;

  const whiteRes = updateSinglePlayer(white, black, scoreWhite);
  const blackRes = updateSinglePlayer(black, white, scoreBlack);

  return {
    white: whiteRes,
    black: blackRes,
    whiteDelta: whiteRes.delta,
    blackDelta: blackRes.delta,
    whiteNew: whiteRes.ratingAfter,
    blackNew: blackRes.ratingAfter
  };
}
