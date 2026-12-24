-- Switch MaStudio to unique username-only auth & collaboration (remove email, forgot-password, auth_tokens)
PRAGMA foreign_keys = OFF;

-- 1. Rebuild users with UNIQUE COLLATE NOCASE username, no email / email_verified
CREATE TABLE IF NOT EXISTS users_new (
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

INSERT OR IGNORE INTO users_new (id, username, role, bio, avatar_json, avatar_r2_key, prefs_json, pw_salt, pw_hash, created_at, updated_at)
  SELECT
    u.id,
    CASE
      WHEN TRIM(COALESCE(u.username, '')) = '' THEN 'user_' || substr(u.id, 3, 6)
      WHEN (SELECT COUNT(*) FROM users u2 WHERE LOWER(TRIM(u2.username)) = LOWER(TRIM(u.username)) AND u2.id < u.id) > 0
        THEN TRIM(u.username) || '_' || substr(u.id, 3, 4)
      ELSE TRIM(u.username)
    END,
    u.role, u.bio, u.avatar_json, u.avatar_r2_key, u.prefs_json, u.pw_salt, u.pw_hash, u.created_at, u.updated_at
  FROM users u;
DROP TABLE IF EXISTS users;
ALTER TABLE users_new RENAME TO users;

-- 2. Drop email verification & password reset tokens table
DROP TABLE IF EXISTS auth_tokens;

-- 3. Rebuild oauth_accounts without email column
CREATE TABLE IF NOT EXISTS oauth_accounts_new (
  provider TEXT NOT NULL CHECK (provider IN ('google', 'apple', 'microsoft', 'github')),
  provider_user_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
INSERT OR IGNORE INTO oauth_accounts_new (provider, provider_user_id, user_id, created_at)
  SELECT provider, provider_user_id, user_id, created_at FROM oauth_accounts;
DROP TABLE IF EXISTS oauth_accounts;
ALTER TABLE oauth_accounts_new RENAME TO oauth_accounts;
CREATE INDEX IF NOT EXISTS idx_oauth_user ON oauth_accounts(user_id);

-- 4. Rebuild collab_rooms (owner_email -> owner_username)
CREATE TABLE IF NOT EXISTS collab_rooms_new (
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
INSERT OR IGNORE INTO collab_rooms_new (id, owner_id, owner_username, title, mode, access_mode, payload_json, version, is_active, created_at, updated_at)
  SELECT
    id, owner_id,
    CASE WHEN INSTR(owner_email, '@') > 0 THEN substr(owner_email, 1, INSTR(owner_email, '@') - 1) ELSE owner_email END,
    title, mode, access_mode, payload_json, version, is_active, created_at, updated_at
  FROM collab_rooms;
DROP TABLE IF EXISTS collab_rooms;
ALTER TABLE collab_rooms_new RENAME TO collab_rooms;
CREATE INDEX IF NOT EXISTS idx_collab_rooms_owner ON collab_rooms(owner_id);

-- 5. Rebuild collab_participants (user_email -> user_username)
CREATE TABLE IF NOT EXISTS collab_participants_new (
  room_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  user_username TEXT NOT NULL DEFAULT 'guest',
  avatar_json TEXT NOT NULL DEFAULT '{}',
  permission TEXT NOT NULL DEFAULT 'view',
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (room_id, client_id),
  FOREIGN KEY (room_id) REFERENCES collab_rooms(id) ON DELETE CASCADE
);
INSERT OR IGNORE INTO collab_participants_new (room_id, client_id, user_username, avatar_json, permission, last_seen)
  SELECT
    room_id, client_id,
    CASE WHEN INSTR(user_email, '@') > 0 THEN substr(user_email, 1, INSTR(user_email, '@') - 1) ELSE user_email END,
    avatar_json, permission, last_seen
  FROM collab_participants;
DROP TABLE IF EXISTS collab_participants;
ALTER TABLE collab_participants_new RENAME TO collab_participants;
CREATE INDEX IF NOT EXISTS idx_collab_part_seen ON collab_participants(room_id, last_seen);

-- 6. Rebuild collab_invites (inviter_email/invitee_email -> inviter_username/invitee_username)
CREATE TABLE IF NOT EXISTS collab_invites_new (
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
INSERT OR IGNORE INTO collab_invites_new (id, room_id, room_title, mode, inviter_id, inviter_username, invitee_username, permission, note, status, created_at)
  SELECT
    id, room_id, room_title, mode, inviter_id,
    CASE WHEN INSTR(inviter_email, '@') > 0 THEN substr(inviter_email, 1, INSTR(inviter_email, '@') - 1) ELSE inviter_email END,
    CASE WHEN INSTR(invitee_email, '@') > 0 THEN substr(invitee_email, 1, INSTR(invitee_email, '@') - 1) ELSE invitee_email END,
    permission, note, status, created_at
  FROM collab_invites;
DROP TABLE IF EXISTS collab_invites;
ALTER TABLE collab_invites_new RENAME TO collab_invites;
CREATE INDEX IF NOT EXISTS idx_collab_invites_invitee ON collab_invites(invitee_username, status);
CREATE INDEX IF NOT EXISTS idx_collab_invites_inviter ON collab_invites(inviter_id);
CREATE INDEX IF NOT EXISTS idx_collab_invites_room ON collab_invites(room_id);

PRAGMA foreign_keys = ON;
