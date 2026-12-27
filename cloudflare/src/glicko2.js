/**
 * Checkers Royale 2.0 — Glicko-2 Competitive Rating System (Cloudflare Workers)
 * Re-exports the authoritative implementation from server/glicko2.js (pure JS, zero Node deps).
 */
export {
  SCALE,
  TAU,
  EPSILON,
  DEFAULT_RD,
  MIN_RD,
  MAX_RD,
  DEFAULT_VOLATILITY,
  MIN_RATING,
  MAX_DELTA_PER_MATCH,
  EXPERIENCE_LEVELS,
  isValidExperienceLevel,
  ratingForExperience,
  updateSinglePlayer,
  computeGlicko2Match
} from '../../server/glicko2.js';
