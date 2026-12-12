-- Up Migration
CREATE SCHEMA api;

CREATE TABLE api.command_receipts (
    actor_id uuid NOT NULL REFERENCES client_identity.users (id),
    audience text NOT NULL CHECK (audience IN ('staff', 'customer')),
    key_hash text NOT NULL CHECK (length(key_hash) = 64),
    fingerprint text NOT NULL CHECK (length(fingerprint) = 64),
    request_id uuid NOT NULL UNIQUE,
    action text NOT NULL,
    client_id uuid REFERENCES client_identity.clients (id),
    record_id uuid NOT NULL,
    version integer CHECK (version > 0),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (actor_id, audience, key_hash)
);

CREATE INDEX command_by_record ON api.command_receipts (record_id, recorded_at);

ALTER TABLE auth.security_events ADD COLUMN request_id uuid;
ALTER TABLE support.activity ADD COLUMN request_id uuid;

-- Down Migration
DO $$
BEGIN
    IF EXISTS (SELECT FROM api.command_receipts) OR
       EXISTS (SELECT FROM auth.security_events WHERE request_id IS NOT NULL) OR
       EXISTS (SELECT FROM support.activity WHERE request_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Retain command receipts and request references';
    END IF;
END;
$$;
ALTER TABLE support.activity DROP COLUMN request_id;
ALTER TABLE auth.security_events DROP COLUMN request_id;
DROP TABLE api.command_receipts;
DROP SCHEMA api;
