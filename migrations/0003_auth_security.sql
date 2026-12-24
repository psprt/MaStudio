-- MaStudio Security, Whole-Studio Collaboration, Email Verification, Password Reset & OAuth (D1 / SQLite)
PRAGMA foreign_keys = OFF;

-- 1. Rebuild collab_rooms to allow mode = 'studio' (preserves existing rows)
CREATE TABLE IF NOT EXISTS collab_rooms_new (
  id TEXT PRIMARY KEY,
  owner_id TEXT DEFAULT NULL,
  owner_email TEXT NOT NULL DEFAULT 'guest',
  title TEXT NOT NULL DEFAULT 'MaStudio Session',
  mode TEXT NOT NULL CHECK (mode IN ('calc', 'notebook', 'canvas', 'studio')),
  access_mode TEXT NOT NULL CHECK (access_mode IN ('view', 'edit', 'invite_only')) DEFAULT 'edit',
  payload_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO collab_rooms_new (id, owner_id, owner_email, title, mode, access_mode, payload_json, version, is_active, created_at, updated_at)
  SELECT id, owner_id, owner_email, title, mode, access_mode, payload_json, version, is_active, created_at, updated_at FROM collab_rooms;
DROP TABLE IF EXISTS collab_rooms;
ALTER TABLE collab_rooms_new RENAME TO collab_rooms;
CREATE INDEX IF NOT EXISTS idx_collab_rooms_owner ON collab_rooms(owner_id);

-- 2. Rebuild collab_invites to allow mode = 'studio' (preserves existing rows)
CREATE TABLE IF NOT EXISTS collab_invites_new (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  room_title TEXT NOT NULL DEFAULT 'MaStudio Session',
  mode TEXT NOT NULL CHECK (mode IN ('calc', 'notebook', 'canvas', 'studio')),
  inviter_id TEXT NOT NULL,
  inviter_email TEXT NOT NULL,
  invitee_email TEXT NOT NULL COLLATE NOCASE,
  permission TEXT NOT NULL CHECK (permission IN ('view', 'edit')) DEFAULT 'edit',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined')) DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  FOREIGN KEY (room_id) REFERENCES collab_rooms(id) ON DELETE CASCADE
);
INSERT OR IGNORE INTO collab_invites_new (id, room_id, room_title, mode, inviter_id, inviter_email, invitee_email, permission, note, status, created_at)
  SELECT id, room_id, room_title, mode, inviter_id, inviter_email, invitee_email, permission, note, status, created_at FROM collab_invites;
DROP TABLE IF EXISTS collab_invites;
ALTER TABLE collab_invites_new RENAME TO collab_invites;
CREATE INDEX IF NOT EXISTS idx_collab_invites_invitee ON collab_invites(invitee_email, status);
CREATE INDEX IF NOT EXISTS idx_collab_invites_inviter ON collab_invites(inviter_id);
CREATE INDEX IF NOT EXISTS idx_collab_invites_room ON collab_invites(room_id);

-- 3. Add email_verified column to users
ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;

-- 4. Email verification & password reset tokens (SHA-256 hashed 6-digit codes)
CREATE TABLE IF NOT EXISTS auth_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT DEFAULT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER DEFAULT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_email_purpose ON auth_tokens(email, purpose, expires_at);

-- 5. Third-party OAuth links (Google / GitHub / Apple)
CREATE TABLE IF NOT EXISTS oauth_accounts (
  provider TEXT NOT NULL CHECK (provider IN ('google', 'github', 'apple')),
  provider_user_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_oauth_user ON oauth_accounts(user_id);

-- 6. D1-backed API rate limiting (per IP + action sliding window)
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  blocked_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_start);

PRAGMA foreign_keys = ON;
