-- MaStudio Cloud Auth & Workspace Sync (Cloudflare D1 / SQLite)
-- Email is the sole unique account identifier; username column retained only for legacy compatibility.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL DEFAULT 'math',
  bio TEXT NOT NULL DEFAULT '',
  avatar_json TEXT NOT NULL DEFAULT '{"type":"preset","presetId":"sprout","paletteId":"mint","initials":"M"}',
  avatar_r2_key TEXT DEFAULT NULL,
  prefs_json TEXT NOT NULL DEFAULT '{"defaultMode":"last"}',
  pw_salt TEXT NOT NULL,
  pw_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  remember INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS workspaces (
  user_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('calc', 'notebook', 'canvas')),
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, mode),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
