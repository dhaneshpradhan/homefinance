-- One shared monthly budget per household, with one target per expense category.
CREATE TABLE household_monthly_budgets (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  household_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  budget_month DATE NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  created_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  updated_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_monthly_budgets_household_month (household_id, budget_month),
  UNIQUE KEY uq_monthly_budgets_id_household (id, household_id),
  CONSTRAINT chk_monthly_budget_month_start CHECK (DAYOFMONTH(budget_month) = 1),
  CONSTRAINT fk_monthly_budgets_household FOREIGN KEY (household_id)
    REFERENCES households (id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_monthly_budgets_creator_membership FOREIGN KEY (household_id, created_by_user_id)
    REFERENCES household_memberships (household_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_monthly_budgets_updater_membership FOREIGN KEY (household_id, updated_by_user_id)
    REFERENCES household_memberships (household_id, user_id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE household_budget_allocations (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  household_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  budget_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  category_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  target_amount_minor BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_budget_allocations_budget_category (budget_id, category_id),
  KEY ix_budget_allocations_household_category (household_id, category_id),
  CONSTRAINT fk_budget_allocations_budget FOREIGN KEY (budget_id, household_id)
    REFERENCES household_monthly_budgets (id, household_id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_budget_allocations_category FOREIGN KEY (category_id, household_id)
    REFERENCES household_categories (id, household_id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO schema_migrations (version) VALUES ('0008_monthly_budgets');
