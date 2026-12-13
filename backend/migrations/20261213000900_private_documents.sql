-- Up Migration
CREATE SCHEMA documents;

-- A request belongs to one specific representative, even after a change
-- of the active membership. The client cannot pick the owner at upload.
ALTER TABLE client_identity.memberships ADD CONSTRAINT membership_client_key UNIQUE (id,client_id);
CREATE TABLE documents.requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id uuid NOT NULL,
    membership_id uuid NOT NULL,
    category text NOT NULL CHECK (category IN ('identity','address','company','authority','tax','other')),
    decision_reference text NOT NULL CHECK (length(btrim(decision_reference)) BETWEEN 1 AND 200),
    requested_by uuid NOT NULL REFERENCES client_identity.users(id),
    requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (membership_id,client_id) REFERENCES client_identity.memberships(id,client_id),
    UNIQUE (membership_id,category,decision_reference),
    UNIQUE (id,client_id)
);
CREATE INDEX document_request_membership ON documents.requests(membership_id,requested_at DESC,id DESC);
CREATE INDEX document_request_client ON documents.requests(client_id,requested_at DESC,id DESC);

CREATE TABLE documents.files (
    id uuid PRIMARY KEY,
    client_id uuid NOT NULL,
    request_id uuid NOT NULL,
    revision integer NOT NULL CHECK (revision > 0),
    uploaded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    uploaded_by uuid NOT NULL REFERENCES client_identity.users(id),
    media_type text NOT NULL CHECK (media_type IN ('image/jpeg','image/png','application/pdf')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
    digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
    ciphertext bytea NOT NULL CHECK (octet_length(ciphertext) = size_bytes + 28),
    key_id text NOT NULL CHECK (length(key_id) BETWEEN 1 AND 48),
    wrapped_key bytea NOT NULL CHECK (octet_length(wrapped_key) = 60),
    FOREIGN KEY (request_id,client_id) REFERENCES documents.requests(id,client_id),
    UNIQUE (request_id,revision),
    UNIQUE (id,client_id)
);

-- Only a trusted scanner may create a verdict. No verdict means quarantine.
CREATE TABLE documents.verdicts (
    file_id uuid PRIMARY KEY,
    client_id uuid NOT NULL,
    outcome text NOT NULL CHECK (outcome IN ('clean','blocked')),
    engine text NOT NULL CHECK (length(btrim(engine)) BETWEEN 1 AND 100),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (file_id,client_id) REFERENCES documents.files(id,client_id)
);
CREATE TRIGGER prevent_verdict_change BEFORE UPDATE ON documents.verdicts
FOR EACH STATEMENT EXECUTE FUNCTION api.protect_history();
CREATE TRIGGER prevent_file_change BEFORE UPDATE OF id,client_id,request_id,revision,uploaded_at,
    uploaded_by,media_type,size_bytes,digest,ciphertext ON documents.files
FOR EACH STATEMENT EXECUTE FUNCTION api.protect_history();
CREATE TRIGGER prevent_request_change BEFORE UPDATE ON documents.requests
FOR EACH STATEMENT EXECUTE FUNCTION api.protect_history();

ALTER TABLE retention.holds DROP CONSTRAINT holds_scope_check;
ALTER TABLE retention.holds ADD CONSTRAINT holds_scope_check
  CHECK (scope IN ('client','support','operations','agreements','ticket','documents'));
CREATE TRIGGER hold BEFORE DELETE ON documents.requests FOR EACH ROW EXECUTE FUNCTION retention.prevent_disposal();
CREATE TRIGGER hold BEFORE DELETE ON documents.files FOR EACH ROW EXECUTE FUNCTION retention.prevent_disposal();
CREATE TRIGGER hold BEFORE DELETE ON documents.verdicts FOR EACH ROW EXECUTE FUNCTION retention.prevent_disposal();

INSERT INTO auth.staff_profile_permissions(profile_code,permission) VALUES
  ('compliance.standard','document.request'),
  ('compliance.standard','document.metadata.read');

-- Down Migration
DO $$ BEGIN
  IF EXISTS (SELECT FROM documents.requests) OR EXISTS (SELECT FROM retention.holds WHERE scope='documents') THEN
    RAISE EXCEPTION 'Preserve document requests and holds';
  END IF;
END; $$;
DELETE FROM auth.staff_profile_permissions WHERE profile_code='compliance.standard'
    AND permission IN ('document.request','document.metadata.read');
ALTER TABLE retention.holds DROP CONSTRAINT holds_scope_check;
ALTER TABLE retention.holds ADD CONSTRAINT holds_scope_check
  CHECK (scope IN ('client','support','operations','agreements','ticket'));
DROP TABLE documents.verdicts;
DROP TABLE documents.files;
DROP TABLE documents.requests;
DROP SCHEMA documents;
ALTER TABLE client_identity.memberships DROP CONSTRAINT membership_client_key;
