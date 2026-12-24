-- Allow Microsoft OAuth provider in oauth_accounts CHECK constraint
PRAGMA foreign_keys = OFF;

CREATE TABLE IF NOT EXISTS oauth_accounts_new (
  provider TEXT NOT NULL CHECK (provider IN ('google', 'github', 'apple', 'microsoft')),
  provider_user_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
INSERT OR IGNORE INTO oauth_accounts_new (provider, provider_user_id, user_id, email, created_at)
  SELECT provider, provider_user_id, user_id, email, created_at FROM oauth_accounts;
DROP TABLE IF EXISTS oauth_accounts;
ALTER TABLE oauth_accounts_new RENAME TO oauth_accounts;
CREATE INDEX IF NOT EXISTS idx_oauth_user ON oauth_accounts(user_id);

PRAGMA foreign_keys = ON;
