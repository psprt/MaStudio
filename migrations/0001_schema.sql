-- MaStudio Clean Username-Only Schema (Cloudflare D1 / SQLite)
-- Zero email, zero auth_tokens, zero third-party OAuth tables.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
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

CREATE TABLE IF NOT EXISTS collab_rooms (
  id TEXT PRIMARY KEY,
  owner_id TEXT DEFAULT NULL,
  owner_username TEXT NOT NULL DEFAULT 'guest',
  title TEXT NOT NULL DEFAULT 'MaStudio Session',
  mode TEXT NOT NULL CHECK (mode IN ('calc', 'notebook', 'canvas', 'studio')),
  access_mode TEXT NOT NULL CHECK (access_mode IN ('view', 'edit', 'invite_only')) DEFAULT 'edit',
  payload_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_collab_rooms_owner ON collab_rooms(owner_id);

CREATE TABLE IF NOT EXISTS collab_participants (
  room_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  user_username TEXT NOT NULL DEFAULT 'guest',
  avatar_json TEXT NOT NULL DEFAULT '{}',
  permission TEXT NOT NULL DEFAULT 'view',
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (room_id, client_id),
  FOREIGN KEY (room_id) REFERENCES collab_rooms(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_collab_part_seen ON collab_participants(room_id, last_seen);

CREATE TABLE IF NOT EXISTS collab_invites (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  room_title TEXT NOT NULL DEFAULT 'MaStudio Session',
  mode TEXT NOT NULL CHECK (mode IN ('calc', 'notebook', 'canvas', 'studio')),
  inviter_id TEXT NOT NULL,
  inviter_username TEXT NOT NULL,
  invitee_username TEXT NOT NULL COLLATE NOCASE,
  permission TEXT NOT NULL CHECK (permission IN ('view', 'edit')) DEFAULT 'edit',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined')) DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  FOREIGN KEY (room_id) REFERENCES collab_rooms(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_collab_invites_invitee ON collab_invites(invitee_username, status);
CREATE INDEX IF NOT EXISTS idx_collab_invites_inviter ON collab_invites(inviter_id);
CREATE INDEX IF NOT EXISTS idx_collab_invites_room ON collab_invites(room_id);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  blocked_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_start);
