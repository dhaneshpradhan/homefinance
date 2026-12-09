-- Persist reviewed statement rows without retaining the original PDF.
-- Amounts use signed integer minor units and are never stored as floating point.

CREATE TABLE import_batches (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  household_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  imported_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  idempotency_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source_file_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  statement_end_date DATE NOT NULL,
  currency CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  imported_transaction_count INT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_import_batches_id_household (id, household_id),
  UNIQUE KEY uq_import_batches_household_idempotency (household_id, idempotency_key),
  UNIQUE KEY uq_import_batches_account_source_hash (account_id, source_file_sha256),
  KEY ix_import_batches_household_created (household_id, created_at),
  CONSTRAINT fk_import_batches_account FOREIGN KEY (account_id, household_id)
    REFERENCES household_accounts (id, household_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_import_batches_importer_membership FOREIGN KEY (household_id, imported_by_user_id)
    REFERENCES household_memberships (household_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE household_transactions (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  household_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  import_batch_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source_row_key VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source_page SMALLINT UNSIGNED NOT NULL,
  source_row_number INT UNSIGNED NOT NULL,
  transaction_date DATE NOT NULL,
  description VARCHAR(500) NOT NULL,
  signed_amount_minor BIGINT NOT NULL,
  currency CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  normalized_fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  review_status ENUM('needs_review', 'reviewed') NOT NULL DEFAULT 'needs_review',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_household_transactions_batch_source_row (import_batch_id, source_row_key),
  KEY ix_household_transactions_account_date (household_id, account_id, transaction_date),
  KEY ix_household_transactions_duplicate_fingerprint (household_id, account_id, normalized_fingerprint),
  CONSTRAINT fk_transactions_batch FOREIGN KEY (import_batch_id, household_id)
    REFERENCES import_batches (id, household_id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_transactions_account FOREIGN KEY (account_id, household_id)
    REFERENCES household_accounts (id, household_id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('0005_statement_imports');
