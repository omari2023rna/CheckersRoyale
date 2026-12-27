import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_DB_PATH = process.env.DB_PATH || path.join(process.cwd(), 'data', 'checkers_royale.sqlite');

export function openDatabase(dbPath = DEFAULT_DB_PATH) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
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
      created_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL
    );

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
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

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

    CREATE TABLE IF NOT EXISTS blocks (
      user_id INTEGER NOT NULL,
      blocked_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(user_id, blocked_id),
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY(blocked_id) REFERENCES users(id) ON DELETE CASCADE
    );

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
    CREATE INDEX IF NOT EXISTS idx_matches_status ON matches(status);
    CREATE INDEX IF NOT EXISTS idx_matches_white ON matches(white_id);
    CREATE INDEX IF NOT EXISTS idx_matches_black ON matches(black_id);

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

    CREATE TABLE IF NOT EXISTS translation_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      lang TEXT NOT NULL,
      target_text TEXT NOT NULL,
      description TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  // Helper to safely add columns to pre-existing SQLite databases without losing any data
  function ensureColumn(table, col, definition) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.some(c => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition};`);
    }
  }

  ensureColumn('users', 'display_name', 'TEXT');
  db.exec("UPDATE users SET display_name = username WHERE display_name IS NULL OR TRIM(display_name) = '';");
  ensureColumn('users', 'rating_rd', 'REAL NOT NULL DEFAULT 350.0');
  ensureColumn('users', 'rating_vol', 'REAL NOT NULL DEFAULT 0.06');
  ensureColumn('users', 'experience_level', 'TEXT');
  ensureColumn('users', 'experience_set_at', 'INTEGER');
  ensureColumn('users', 'needs_placement', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'show_in_suggestions', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('users', 'show_online_status', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('users', 'allow_friend_requests', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('users', 'country_code', 'TEXT DEFAULT NULL');
  ensureColumn('users', 'country_changed_at', 'INTEGER DEFAULT NULL');

  ensureColumn('sessions', 'device_type', "TEXT NOT NULL DEFAULT 'desktop'");

  ensureColumn('matches', 'white_elo_after', 'INTEGER');
  ensureColumn('matches', 'black_elo_after', 'INTEGER');
  ensureColumn('matches', 'rating_applied', 'INTEGER NOT NULL DEFAULT 0');

  ensureColumn('invites', 'expires_at', 'INTEGER');

  // Safe automatic migration for pre-existing SQLite DBs lacking 'casual_match' in matches.mode CHECK
  const tbl = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'matches'").get();
  if (tbl && tbl.sql && !tbl.sql.includes("'casual_match'")) {
    db.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE matches_new (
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
        INSERT INTO matches_new (
          id, mode, room_code, host_id, host_color_pref, settings_locked,
          white_id, black_id, white_name, black_name,
          time_limit_ms, white_rem_ms, black_rem_ms, turn,
          board_json, reps_json, no_progress, move_number,
          status, winner, end_reason,
          white_elo_before, black_elo_before,
          white_elo_delta, black_elo_delta,
          created_at, started_at, finished_at, last_clock_at
        ) SELECT
          id, mode, room_code, host_id, host_color_pref, settings_locked,
          white_id, black_id, white_name, black_name,
          time_limit_ms, white_rem_ms, black_rem_ms, turn,
          board_json, reps_json, no_progress, move_number,
          status, winner, end_reason,
          white_elo_before, black_elo_before,
          white_elo_delta, black_elo_delta,
          created_at, started_at, finished_at, last_clock_at
        FROM matches;
        DROP TABLE matches;
        ALTER TABLE matches_new RENAME TO matches;
        CREATE INDEX IF NOT EXISTS idx_matches_status ON matches(status);
        CREATE INDEX IF NOT EXISTS idx_matches_white ON matches(white_id);
        CREATE INDEX IF NOT EXISTS idx_matches_black ON matches(black_id);
        COMMIT;
      `);
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  return db;
}

/**
 * Create an atomic SQLite backup using VACUUM INTO and rotate old backups (keep latest N).
 * Skips safely for ':memory:' databases.
 */
export function backupDatabase(db, dbPath = DEFAULT_DB_PATH, keep = 7) {
  if (!db || !dbPath || dbPath === ':memory:') return null;
  const resolvedDb = path.resolve(dbPath);
  const backupDir = path.resolve(path.dirname(resolvedDb), 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.resolve(backupDir, `checkers_royale_${stamp}.sqlite`);
  if (!dest.startsWith(backupDir + path.sep)) {
    throw new Error('Invalid backup destination path');
  }
  const escaped = dest.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}';`);
  const entries = fs.readdirSync(backupDir)
    .filter(f => f.startsWith('checkers_royale_') && f.endsWith('.sqlite'))
    .sort()
    .reverse();
  for (const old of entries.slice(Math.max(1, keep))) {
    try {
      const oldPath = path.resolve(backupDir, old);
      if (oldPath.startsWith(backupDir + path.sep)) fs.unlinkSync(oldPath);
    } catch { /* ignore rotation errors */ }
  }
  return dest;
}
