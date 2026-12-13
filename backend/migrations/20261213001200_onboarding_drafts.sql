-- Up Migration
CREATE SCHEMA onboarding;

-- Only routing information and revision metadata are visible outside the
-- encrypted payload. Draft answers never set identity or approval flags.
CREATE TABLE onboarding.draft_revisions (
    id uuid PRIMARY KEY,
    client_id uuid NOT NULL,
    membership_id uuid NOT NULL,
    section text NOT NULL CHECK (section IN ('identity','company','tax','activity','ownership')),
    revision integer NOT NULL CHECK (revision > 0),
    saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    saved_by uuid NOT NULL REFERENCES client_identity.users(id),
    key_id text NOT NULL CHECK (length(key_id) BETWEEN 1 AND 48),
    wrapped_key bytea NOT NULL CHECK (octet_length(wrapped_key)=60),
    ciphertext bytea NOT NULL CHECK (octet_length(ciphertext) BETWEEN 30 AND 65564),
    FOREIGN KEY (membership_id,client_id) REFERENCES client_identity.memberships(id,client_id),
    UNIQUE (membership_id,section,revision)
);
CREATE TRIGGER draft_immutable BEFORE UPDATE OF id,client_id,membership_id,section,
    revision,saved_at,saved_by,ciphertext ON onboarding.draft_revisions
FOR EACH STATEMENT EXECUTE FUNCTION api.protect_history();
CREATE TRIGGER hold BEFORE DELETE ON onboarding.draft_revisions
FOR EACH ROW EXECUTE FUNCTION retention.prevent_disposal();
CREATE INDEX draft_key_inventory ON onboarding.draft_revisions(key_id,id);
CREATE INDEX draft_order ON onboarding.draft_revisions(membership_id,section,revision DESC);
ALTER TABLE api.key_changes DROP CONSTRAINT key_changes_purpose_check;
ALTER TABLE api.key_changes ADD CONSTRAINT key_changes_purpose_check
    CHECK (purpose IN ('customer','staff','document','onboarding'));
ALTER TABLE retention.holds DROP CONSTRAINT holds_scope_check;
ALTER TABLE retention.holds ADD CONSTRAINT holds_scope_check
    CHECK (scope IN ('client','support','operations','agreements','ticket','documents','onboarding'));

-- Down Migration
DO $$ BEGIN
  IF EXISTS (SELECT FROM onboarding.draft_revisions)
     OR EXISTS (SELECT FROM retention.holds WHERE scope='onboarding')
     OR EXISTS (SELECT FROM api.key_changes WHERE purpose='onboarding') THEN
    RAISE EXCEPTION 'Retain onboarding history';
  END IF;
END; $$;
ALTER TABLE retention.holds DROP CONSTRAINT holds_scope_check;
ALTER TABLE retention.holds ADD CONSTRAINT holds_scope_check
    CHECK (scope IN ('client','support','operations','agreements','ticket','documents'));
ALTER TABLE api.key_changes DROP CONSTRAINT key_changes_purpose_check;
ALTER TABLE api.key_changes ADD CONSTRAINT key_changes_purpose_check CHECK (purpose IN ('customer','staff','document'));
DROP TABLE onboarding.draft_revisions;
DROP SCHEMA onboarding;
