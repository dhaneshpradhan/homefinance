-- Financial links and signed allocations. A row's source amount is preserved as imported.

-- MySQL requires a unique key for the composite (transaction_id, household_id)
-- references below. The original transaction ID is unique on its own, but that
-- does not satisfy MySQL's composite foreign-key requirement.
SET @add_transaction_household_unique_key = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'household_transactions'
     AND index_name = 'uq_household_transactions_id_household') = 0,
  'ALTER TABLE household_transactions ADD UNIQUE KEY uq_household_transactions_id_household (id, household_id)',
  'SELECT 1'
);
PREPARE add_transaction_household_unique_key_stmt FROM @add_transaction_household_unique_key;
EXECUTE add_transaction_household_unique_key_stmt;
DEALLOCATE PREPARE add_transaction_household_unique_key_stmt;

SET @add_financial_type_column = IF(
  (SELECT COUNT(*) FROM information_schema.columns
   WHERE table_schema = DATABASE() AND table_name = 'household_transactions'
     AND column_name = 'financial_type') = 0,
  "ALTER TABLE household_transactions ADD COLUMN financial_type ENUM('unclassified', 'expense', 'income', 'transfer', 'refund', 'mortgage_payment') NOT NULL DEFAULT 'unclassified' AFTER category_id",
  'SELECT 1'
);
PREPARE add_financial_type_column_stmt FROM @add_financial_type_column;
EXECUTE add_financial_type_column_stmt;
DEALLOCATE PREPARE add_financial_type_column_stmt;

SET @add_financial_type_index = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE() AND table_name = 'household_transactions'
     AND index_name = 'ix_transactions_household_financial_date') = 0,
  'ALTER TABLE household_transactions ADD KEY ix_transactions_household_financial_date (household_id, financial_type, transaction_date)',
  'SELECT 1'
);
PREPARE add_financial_type_index_stmt FROM @add_financial_type_index;
EXECUTE add_financial_type_index_stmt;
DEALLOCATE PREPARE add_financial_type_index_stmt;

UPDATE household_transactions AS t
INNER JOIN household_categories AS c ON c.id = t.category_id AND c.household_id = t.household_id
SET t.financial_type = CASE c.category_type
  WHEN 'expense' THEN 'expense'
  WHEN 'income' THEN 'income'
  ELSE 'unclassified'
END;

CREATE TABLE IF NOT EXISTS household_transaction_allocations (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  household_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  transaction_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  allocation_type ENUM('category', 'principal', 'interest', 'escrow', 'fee', 'unallocated') NOT NULL,
  category_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  signed_amount_minor BIGINT NOT NULL,
  created_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_transaction_allocations_id_transaction (id, transaction_id),
  KEY ix_transaction_allocations_household_transaction (household_id, transaction_id),
  KEY ix_transaction_allocations_category (household_id, category_id),
  CONSTRAINT fk_allocations_transaction FOREIGN KEY (transaction_id, household_id)
    REFERENCES household_transactions (id, household_id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_allocations_category FOREIGN KEY (category_id, household_id)
    REFERENCES household_categories (id, household_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_allocations_creator_membership FOREIGN KEY (household_id, created_by_user_id)
    REFERENCES household_memberships (household_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS household_transaction_transfers (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  household_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  outgoing_transaction_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  incoming_transaction_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  amount_minor BIGINT UNSIGNED NOT NULL,
  linked_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_transaction_transfers_outgoing (outgoing_transaction_id),
  UNIQUE KEY uq_transaction_transfers_incoming (incoming_transaction_id),
  KEY ix_transaction_transfers_household (household_id, created_at),
  CONSTRAINT chk_transaction_transfer_amount CHECK (amount_minor > 0),
  CONSTRAINT fk_transfer_outgoing FOREIGN KEY (outgoing_transaction_id, household_id)
    REFERENCES household_transactions (id, household_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_transfer_incoming FOREIGN KEY (incoming_transaction_id, household_id)
    REFERENCES household_transactions (id, household_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_transfer_linker_membership FOREIGN KEY (household_id, linked_by_user_id)
    REFERENCES household_memberships (household_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS household_transfer_dismissals (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  household_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  transaction_id_low CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  transaction_id_high CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  dismissed_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_transfer_dismissal_pair (household_id, transaction_id_low, transaction_id_high),
  CONSTRAINT fk_transfer_dismissal_low FOREIGN KEY (transaction_id_low, household_id)
    REFERENCES household_transactions (id, household_id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_transfer_dismissal_high FOREIGN KEY (transaction_id_high, household_id)
    REFERENCES household_transactions (id, household_id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_transfer_dismissal_member FOREIGN KEY (household_id, dismissed_by_user_id)
    REFERENCES household_memberships (household_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS household_transaction_refunds (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  household_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  refund_transaction_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  original_transaction_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  category_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  amount_minor BIGINT UNSIGNED NOT NULL,
  linked_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_transaction_refunds_refund (refund_transaction_id),
  KEY ix_transaction_refunds_original (household_id, original_transaction_id, category_id),
  CONSTRAINT chk_transaction_refund_amount CHECK (amount_minor > 0),
  CONSTRAINT fk_refund_transaction FOREIGN KEY (refund_transaction_id, household_id)
    REFERENCES household_transactions (id, household_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_refund_original FOREIGN KEY (original_transaction_id, household_id)
    REFERENCES household_transactions (id, household_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_refund_category FOREIGN KEY (category_id, household_id)
    REFERENCES household_categories (id, household_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_refund_linker_membership FOREIGN KEY (household_id, linked_by_user_id)
    REFERENCES household_memberships (household_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO schema_migrations (version) VALUES ('0007_financial_classifications');
