-- Bind a new invite-based signup to the invitation without putting the raw
-- bearer token in the email-verification callback URL or any database field.
ALTER TABLE household_invitations
  ADD COLUMN reserved_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER invited_by_user_id,
  ADD COLUMN reserved_at DATETIME(3) NULL AFTER reserved_by_user_id,
  ADD KEY ix_household_invitations_reserved_user (reserved_by_user_id, accepted_at),
  ADD CONSTRAINT fk_household_invitations_reserved_user FOREIGN KEY (reserved_by_user_id)
    REFERENCES app_users (id) ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO schema_migrations (version) VALUES ('0004_invitation_reservations');
