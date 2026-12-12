-- Up Migration
INSERT INTO auth.staff_profile_permissions(profile_code, permission)
VALUES ('audit_read_only.standard', 'audit.client.read');

-- Keep stable references independent of mutable profiles and source data.
-- Only verified successful actions are attributed to a Client.
CREATE TABLE api.audit_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    request_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    audience text NOT NULL CHECK (audience IN ('staff','customer')),
    client_id uuid,
    action text NOT NULL CHECK (length(action) BETWEEN 1 AND 80),
    record_id uuid,
    version integer,
    result text NOT NULL CHECK (result IN ('success','denied','conflict')),
    CHECK (result='success' OR client_id IS NULL)
);
CREATE INDEX audit_client_order ON api.audit_events(client_id, recorded_at DESC, id DESC) WHERE client_id IS NOT NULL;
CREATE INDEX audit_request ON api.audit_events(request_id);

CREATE FUNCTION api.protect_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Audit history is append-only';
END;
$$;
CREATE TRIGGER protect_audit_history BEFORE UPDATE OR DELETE OR TRUNCATE ON api.audit_events
FOR EACH STATEMENT EXECUTE FUNCTION api.protect_history();

CREATE FUNCTION api.record_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_SCHEMA = 'support' THEN
    INSERT INTO api.audit_events(request_id, actor_id, audience, client_id, action, record_id, result)
    VALUES (NEW.request_id, NEW.actor_id, NEW.audience, NEW.client_id, 'support.' || NEW.kind, NEW.ticket_id, 'success');
  ELSE
    INSERT INTO api.audit_events(request_id, actor_id, audience, client_id, action, record_id, version, result)
    VALUES (NEW.request_id, NEW.actor_id, NEW.audience, NEW.client_id, NEW.action, NEW.record_id, NEW.version, 'success');
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER command_audit AFTER INSERT ON api.command_receipts
FOR EACH ROW EXECUTE FUNCTION api.record_mutation();
CREATE TRIGGER support_audit AFTER INSERT ON support.activity
FOR EACH ROW WHEN (NEW.request_id IS NOT NULL) EXECUTE FUNCTION api.record_mutation();

INSERT INTO api.audit_events(recorded_at, request_id, actor_id, audience, client_id, action, record_id, version, result)
SELECT recorded_at, request_id, actor_id, audience, client_id, action, record_id, version, 'success'
FROM api.command_receipts;
INSERT INTO api.audit_events(recorded_at, request_id, actor_id, audience, client_id, action, record_id, result)
SELECT created_at, request_id, actor_id, audience, client_id, 'support.' || kind, ticket_id, 'success'
FROM support.activity WHERE request_id IS NOT NULL;

-- Down Migration
LOCK TABLE api.audit_events IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT FROM api.audit_events) THEN
    RAISE EXCEPTION 'Retain the audit history';
  END IF;
END;
$$;
DROP TRIGGER support_audit ON support.activity;
DROP TRIGGER command_audit ON api.command_receipts;
DROP FUNCTION api.record_mutation();
DROP TABLE api.audit_events;
DROP FUNCTION api.protect_history();
DELETE FROM auth.staff_profile_permissions WHERE profile_code='audit_read_only.standard' AND permission='audit.client.read';
