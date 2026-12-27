-- MaStudio Slim Accountless Room-Code Schema (Cloudflare D1 / SQLite)
-- Zero users, zero passwords, zero sessions, zero personal cloud tables.

CREATE TABLE IF NOT EXISTS collab_rooms (
  id TEXT PRIMARY KEY,
  owner_client_id TEXT DEFAULT NULL,
  owner_nickname TEXT NOT NULL DEFAULT 'guest',
  title TEXT NOT NULL DEFAULT 'MaStudio Session',
  mode TEXT NOT NULL CHECK (mode IN ('calc', 'notebook', 'canvas', 'studio')),
  access_mode TEXT NOT NULL CHECK (access_mode IN ('view', 'edit', 'invite_only')) DEFAULT 'edit',
  payload_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_collab_rooms_owner ON collab_rooms(owner_client_id);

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
  inviter_client_id TEXT NOT NULL,
  inviter_nickname TEXT NOT NULL DEFAULT 'guest',
  invitee_code TEXT NOT NULL COLLATE NOCASE,
  permission TEXT NOT NULL CHECK (permission IN ('view', 'edit')) DEFAULT 'edit',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined')) DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  FOREIGN KEY (room_id) REFERENCES collab_rooms(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_collab_invites_code ON collab_invites(invitee_code, status);
CREATE INDEX IF NOT EXISTS idx_collab_invites_inviter ON collab_invites(inviter_client_id);
CREATE INDEX IF NOT EXISTS idx_collab_invites_room ON collab_invites(room_id);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  blocked_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_start);
