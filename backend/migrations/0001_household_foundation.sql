-- HomeFinance household and identity foundation.
-- All IDs are application-generated UUID strings. Never use an ID as proof of access.

CREATE TABLE schema_migrations (
  version VARCHAR(191) NOT NULL,
  applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE app_users (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  email VARCHAR(254) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  email_verified_at DATETIME(3) NULL,
  totp_secret_ciphertext TEXT NULL,
  mfa_enabled_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_app_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE households (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(120) NOT NULL,
  owner_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  reporting_currency CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'USD',
  timezone VARCHAR(64) NOT NULL DEFAULT 'UTC',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_households_owner (owner_user_id),
  CONSTRAINT fk_households_owner FOREIGN KEY (owner_user_id)
    REFERENCES app_users (id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE household_memberships (
  household_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  membership_status ENUM('active', 'removed') NOT NULL DEFAULT 'active',
  joined_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  removed_at DATETIME(3) NULL,
  PRIMARY KEY (household_id, user_id),
  KEY ix_household_memberships_user (user_id, membership_status),
  CONSTRAINT fk_memberships_household FOREIGN KEY (household_id)
    REFERENCES households (id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_memberships_user FOREIGN KEY (user_id)
    REFERENCES app_users (id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE household_invitations (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  household_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  invited_email VARCHAR(254) NOT NULL,
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  invited_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  accepted_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  accepted_at DATETIME(3) NULL,
  revoked_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_household_invitations_token_hash (token_hash),
  KEY ix_household_invitations_household_email (household_id, invited_email),
  KEY ix_household_invitations_expiry (expires_at),
  CONSTRAINT fk_invitations_membership_inviter FOREIGN KEY (household_id, invited_by_user_id)
    REFERENCES household_memberships (household_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_invitations_household FOREIGN KEY (household_id)
    REFERENCES households (id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_invitations_acceptor FOREIGN KEY (accepted_by_user_id)
    REFERENCES app_users (id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE household_accounts (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  household_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  label VARCHAR(100) NOT NULL,
  account_type ENUM('checking', 'credit_card', 'savings', 'mortgage', 'loan', 'other') NOT NULL,
  ownership_type ENUM('household', 'individual') NOT NULL DEFAULT 'household',
  owner_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  archived_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_household_accounts_id_household (id, household_id),
  UNIQUE KEY uq_household_accounts_label (household_id, label),
  KEY ix_household_accounts_household (household_id, archived_at),
  CONSTRAINT fk_accounts_household FOREIGN KEY (household_id)
    REFERENCES households (id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_accounts_creator_membership FOREIGN KEY (household_id, created_by_user_id)
    REFERENCES household_memberships (household_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_accounts_owner_membership FOREIGN KEY (household_id, owner_user_id)
    REFERENCES household_memberships (household_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE app_sessions (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  session_token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  mfa_verified_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  last_seen_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  revoked_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_app_sessions_token_hash (session_token_hash),
  KEY ix_app_sessions_user_expiry (user_id, expires_at, revoked_at),
  CONSTRAINT fk_app_sessions_user FOREIGN KEY (user_id)
    REFERENCES app_users (id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE audit_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  household_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  actor_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(80) NULL,
  entity_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  metadata JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_audit_household_created (household_id, created_at),
  KEY ix_audit_actor_created (actor_user_id, created_at),
  CONSTRAINT fk_audit_household FOREIGN KEY (household_id)
    REFERENCES households (id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT fk_audit_actor FOREIGN KEY (actor_user_id)
    REFERENCES app_users (id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('0001_household_foundation');
