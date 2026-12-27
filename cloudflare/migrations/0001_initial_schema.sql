-- Checkers Royale 2.0 — Cloudflare D1 (SQLite) Permanent Schema Migration
-- Migration: 0001_initial_schema.sql
-- Safe to run repeatedly (CREATE TABLE/INDEX IF NOT EXISTS).
-- All indexes are tuned for Cloudflare D1 Free Tier row-read efficiency (5M reads/day).

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  display_name TEXT,
  username_lower TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  recovery_hash TEXT,
  is_guest INTEGER NOT NULL DEFAULT 0,
  elo INTEGER NOT NULL DEFAULT 1200,
  rating_rd REAL NOT NULL DEFAULT 350.0,
  rating_vol REAL NOT NULL DEFAULT 0.06,
  experience_level TEXT,
  experience_set_at INTEGER,
  needs_placement INTEGER NOT NULL DEFAULT 0,
  show_in_suggestions INTEGER NOT NULL DEFAULT 1,
  show_online_status INTEGER NOT NULL DEFAULT 1,
  allow_friend_requests INTEGER NOT NULL DEFAULT 1,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  country_code TEXT DEFAULT NULL,
  country_changed_at INTEGER DEFAULT NULL,
  preferred_lang TEXT NOT NULL DEFAULT 'en',
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_leaderboard
  ON users(is_guest, needs_placement, elo DESC, wins DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_users_username_lower
  ON users(username_lower);

CREATE TABLE IF NOT EXISTS recovery_pending (
  user_id INTEGER PRIMARY KEY,
  confirm_token_hash TEXT NOT NULL,
  new_password_hash TEXT NOT NULL,
  new_recovery_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  device_label TEXT NOT NULL DEFAULT 'web',
  device_type TEXT NOT NULL DEFAULT 'desktop',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_active
  ON sessions(user_id, revoked, expires_at);

CREATE TABLE IF NOT EXISTS friends (
  user_id INTEGER NOT NULL,
  friend_id INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending', 'accepted')),
  requester_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, friend_id),
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY(friend_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_friends_user_status ON friends(user_id, status);
CREATE INDEX IF NOT EXISTS idx_friends_friend_status ON friends(friend_id, status);

CREATE TABLE IF NOT EXISTS blocks (
  user_id INTEGER NOT NULL,
  blocked_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, blocked_id),
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY(blocked_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON blocks(blocked_id);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL CHECK(mode IN ('casual', 'casual_match', 'ranked', 'friend')),
  room_code TEXT UNIQUE,
  host_id INTEGER,
  host_color_pref TEXT DEFAULT 'random',
  settings_locked INTEGER NOT NULL DEFAULT 0,
  white_id INTEGER,
  black_id INTEGER,
  white_name TEXT,
  black_name TEXT,
  time_limit_ms INTEGER NOT NULL,
  white_rem_ms INTEGER NOT NULL,
  black_rem_ms INTEGER NOT NULL,
  turn INTEGER NOT NULL DEFAULT 1,
  board_json TEXT NOT NULL,
  reps_json TEXT NOT NULL,
  no_progress INTEGER NOT NULL DEFAULT 0,
  move_number INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK(status IN ('waiting', 'active', 'finished', 'cancelled')),
  winner INTEGER NOT NULL DEFAULT 0,
  end_reason TEXT NOT NULL DEFAULT '',
  white_elo_before INTEGER,
  black_elo_before INTEGER,
  white_elo_after INTEGER,
  black_elo_after INTEGER,
  white_elo_delta INTEGER NOT NULL DEFAULT 0,
  black_elo_delta INTEGER NOT NULL DEFAULT 0,
  rating_applied INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER,
  last_clock_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_matches_status_mode ON matches(status, mode, created_at);
CREATE INDEX IF NOT EXISTS idx_matches_white_status ON matches(white_id, status, finished_at DESC);
CREATE INDEX IF NOT EXISTS idx_matches_black_status ON matches(black_id, status, finished_at DESC);
CREATE INDEX IF NOT EXISTS idx_matches_host_status ON matches(host_id, status);

CREATE TABLE IF NOT EXISTS rating_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  elo_before INTEGER NOT NULL,
  elo_after INTEGER NOT NULL,
  elo_delta INTEGER NOT NULL,
  rd_before REAL NOT NULL,
  rd_after REAL NOT NULL,
  vol_before REAL NOT NULL,
  vol_after REAL NOT NULL,
  opponent_id INTEGER,
  opponent_elo_before INTEGER,
  result TEXT NOT NULL CHECK(result IN ('win', 'loss', 'draw')),
  created_at INTEGER NOT NULL,
  UNIQUE(match_id, user_id),
  FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_rating_history_user ON rating_history(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS match_moves (
  match_id TEXT NOT NULL,
  move_number INTEGER NOT NULL,
  turn INTEGER NOT NULL,
  move_json TEXT NOT NULL,
  board_before_json TEXT NOT NULL,
  board_after_json TEXT NOT NULL,
  notation TEXT NOT NULL,
  client_event_id TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(match_id, move_number),
  FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS invites (
  id TEXT PRIMARY KEY,
  from_id INTEGER NOT NULL,
  to_id INTEGER NOT NULL,
  match_id TEXT NOT NULL,
  room_code TEXT NOT NULL,
  time_minutes INTEGER NOT NULL,
  color_pref TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending', 'accepted', 'declined', 'expired')),
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(from_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY(to_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_invites_to_status ON invites(to_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_invites_from_status ON invites(from_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_invites_status_expires ON invites(status, expires_at);

CREATE TABLE IF NOT EXISTS translation_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  lang TEXT NOT NULL,
  target_text TEXT NOT NULL,
  description TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE SET NULL
);
