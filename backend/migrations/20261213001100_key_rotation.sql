-- Up Migration
ALTER TABLE auth.credentials ADD COLUMN totp_key_id text
  CHECK (totp_key_id ~ '^[a-f0-9]{32}$');
CREATE INDEX credential_key_inventory ON auth.credentials(totp_key_id,user_id,audience);
CREATE INDEX document_key_inventory ON documents.files(key_id,id);
CREATE TABLE api.key_changes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id uuid NOT NULL,
    target_id uuid NOT NULL,
    purpose text NOT NULL CHECK (purpose IN ('customer','staff','document')),
    previous_key_id text,
    active_key_id text NOT NULL,
    decision_reference text NOT NULL CHECK (length(btrim(decision_reference)) BETWEEN 1 AND 128),
    database_user text NOT NULL DEFAULT session_user,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (batch_id,purpose,target_id)
);
CREATE TRIGGER prevent_key_history_change BEFORE UPDATE OR DELETE OR TRUNCATE ON api.key_changes
FOR EACH STATEMENT EXECUTE FUNCTION api.protect_history();

-- Down Migration
DO $$ BEGIN
  IF EXISTS (SELECT FROM api.key_changes) OR EXISTS (SELECT FROM auth.credentials WHERE totp_key_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Preserve encryption key references';
  END IF;
END; $$;
DROP TABLE api.key_changes;
DROP INDEX documents.document_key_inventory;
DROP INDEX auth.credential_key_inventory;
ALTER TABLE auth.credentials DROP COLUMN totp_key_id;
