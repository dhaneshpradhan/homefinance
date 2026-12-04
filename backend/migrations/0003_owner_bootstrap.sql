-- One-time claim for the initial household owner. The claim is consumed
-- atomically before Better Auth creates the user account.
CREATE TABLE owner_bootstrap_state (
  id TINYINT UNSIGNED NOT NULL,
  owner_email VARCHAR(254) NULL,
  owner_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  claimed_at DATETIME(3) NULL,
  household_created_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  CONSTRAINT chk_owner_bootstrap_singleton CHECK (id = 1),
  CONSTRAINT fk_owner_bootstrap_user FOREIGN KEY (owner_user_id)
    REFERENCES app_users (id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO owner_bootstrap_state (id) VALUES (1);
INSERT INTO schema_migrations (version) VALUES ('0003_owner_bootstrap');
