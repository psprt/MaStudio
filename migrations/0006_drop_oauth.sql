-- Remove unused third-party OAuth accounts table (username-only authentication)
DROP TABLE IF EXISTS oauth_accounts;
