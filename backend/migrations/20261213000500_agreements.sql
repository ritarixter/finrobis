-- Up Migration
CREATE SCHEMA agreements;
CREATE TABLE agreements.documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    membership_id uuid NOT NULL REFERENCES client_identity.memberships(id),
    code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_.-]{0,63}$'),
    category text NOT NULL CHECK (category IN ('terms','disclosure','risk_warning')),
    version text NOT NULL CHECK (length(btrim(version)) BETWEEN 1 AND 64),
    locale text NOT NULL CHECK (length(locale) BETWEEN 2 AND 35),
    title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 240),
    content text NOT NULL CHECK (length(btrim(content)) > 0 AND octet_length(content) <= 262144),
    sha256 text NOT NULL CHECK (sha256 = encode(sha256(convert_to(content, 'UTF8')), 'hex')),
    approval_reference text NOT NULL CHECK (length(btrim(approval_reference)) BETWEEN 1 AND 200),
    issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    replaces uuid,
    UNIQUE (membership_id, code, version),
    UNIQUE (id, membership_id, code),
    UNIQUE NULLS NOT DISTINCT (membership_id, code, replaces),
    FOREIGN KEY (replaces, membership_id, code) REFERENCES agreements.documents (id, membership_id, code),
    CHECK (id IS DISTINCT FROM replaces)
);
CREATE INDEX documents_order ON agreements.documents(membership_id, issued_at DESC, id DESC);

-- No duplicate copies of the accepted text. The referenced version is immutable.
CREATE TABLE agreements.acceptances (
    document_id uuid PRIMARY KEY REFERENCES agreements.documents(id),
    request_id uuid NOT NULL UNIQUE,
    accepted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER document_no_update BEFORE UPDATE ON agreements.documents
FOR EACH STATEMENT EXECUTE FUNCTION api.protect_history();
CREATE TRIGGER acceptance_no_update BEFORE UPDATE ON agreements.acceptances
FOR EACH STATEMENT EXECUTE FUNCTION api.protect_history();

-- Down Migration
DO $$
BEGIN
  IF EXISTS (SELECT FROM agreements.documents) THEN
    RAISE EXCEPTION 'Retain issued agreements and evidence of acceptance';
  END IF;
END;
$$;
DROP TABLE agreements.acceptances;
DROP TABLE agreements.documents;
DROP SCHEMA agreements;
