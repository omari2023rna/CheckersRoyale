-- Checkers Royale 2.00 — Optional Production PostgreSQL Schema
-- Use this when deploying behind PostgreSQL instead of the default embedded SQLite database.

CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  username VARCHAR(20) NOT NULL,
  username_lower VARCHAR(20) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  recovery_hash TEXT,
  is_guest BOOLEAN NOT NULL DEFAULT FALSE,
  elo INTEGER NOT NULL DEFAULT 1200,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  last_seen BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS recovery_pending (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  confirm_token_hash TEXT NOT NULL,
  new_password_hash TEXT NOT NULL,
  new_recovery_hash TEXT NOT NULL,
  expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_label TEXT NOT NULL DEFAULT 'web',
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  revoked BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS friends (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(16) NOT NULL CHECK(status IN ('pending', 'accepted')),
  requester_id BIGINT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY(user_id, friend_id)
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  mode VARCHAR(16) NOT NULL CHECK(mode IN ('casual', 'ranked', 'friend')),
  room_code VARCHAR(16) UNIQUE,
  host_id BIGINT,
  host_color_pref VARCHAR(16) DEFAULT 'random',
  settings_locked BOOLEAN NOT NULL DEFAULT FALSE,
  white_id BIGINT,
  black_id BIGINT,
  white_name TEXT,
  black_name TEXT,
  time_limit_ms BIGINT NOT NULL,
  white_rem_ms BIGINT NOT NULL,
  black_rem_ms BIGINT NOT NULL,
  turn SMALLINT NOT NULL DEFAULT 1,
  board_json JSONB NOT NULL,
  reps_json JSONB NOT NULL,
  no_progress INTEGER NOT NULL DEFAULT 0,
  move_number INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL CHECK(status IN ('waiting', 'active', 'finished', 'cancelled')),
  winner SMALLINT NOT NULL DEFAULT 0,
  end_reason TEXT NOT NULL DEFAULT '',
  white_elo_before INTEGER,
  black_elo_before INTEGER,
  white_elo_delta INTEGER NOT NULL DEFAULT 0,
  black_elo_delta INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  started_at BIGINT,
  finished_at BIGINT,
  last_clock_at BIGINT
);

CREATE TABLE IF NOT EXISTS match_moves (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  move_number INTEGER NOT NULL,
  turn SMALLINT NOT NULL,
  move_json JSONB NOT NULL,
  board_before_json JSONB NOT NULL,
  board_after_json JSONB NOT NULL,
  notation TEXT NOT NULL,
  client_event_id TEXT,
  created_at BIGINT NOT NULL,
  PRIMARY KEY(match_id, move_number)
);
