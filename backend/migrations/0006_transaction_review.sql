-- Household categories and attributable, versioned transaction review.

CREATE TABLE household_categories (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  household_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(80) NOT NULL,
  category_type ENUM('expense', 'income', 'transfer') NOT NULL,
  created_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  archived_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_household_categories_id_household (id, household_id),
  UNIQUE KEY uq_household_categories_name_type (household_id, name, category_type),
  KEY ix_household_categories_active (household_id, archived_at, name),
  CONSTRAINT fk_categories_household FOREIGN KEY (household_id)
    REFERENCES households (id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_categories_creator_membership FOREIGN KEY (household_id, created_by_user_id)
    REFERENCES household_memberships (household_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE household_transactions
  ADD COLUMN category_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER signed_amount_minor,
  ADD COLUMN review_note VARCHAR(1000) NULL AFTER review_status,
  ADD COLUMN version INT UNSIGNED NOT NULL DEFAULT 1 AFTER review_note,
  ADD COLUMN updated_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER version,
  ADD COLUMN updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ON UPDATE CURRENT_TIMESTAMP(3) AFTER updated_by_user_id,
  ADD KEY ix_transactions_category_date (household_id, category_id, transaction_date),
  ADD CONSTRAINT fk_transactions_category FOREIGN KEY (category_id, household_id)
    REFERENCES household_categories (id, household_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_transactions_editor_membership FOREIGN KEY (household_id, updated_by_user_id)
    REFERENCES household_memberships (household_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO schema_migrations (version) VALUES ('0006_transaction_review');
