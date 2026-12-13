-- Up Migration
-- A relationship assignment conveys no authorization. Keep an append-only
-- sequence, including explicit removal (a NULL manager).
CREATE TABLE client_identity.manager_decisions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id uuid NOT NULL REFERENCES client_identity.clients(id),
    manager_id uuid REFERENCES client_identity.users(id),
    previous_manager_id uuid REFERENCES client_identity.users(id),
    decided_by uuid NOT NULL REFERENCES client_identity.users(id),
    reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
    reference text NOT NULL CHECK (length(btrim(reference)) BETWEEN 1 AND 200),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    version integer NOT NULL CHECK (version > 0),
    UNIQUE (client_id,version),
    CHECK (manager_id IS DISTINCT FROM previous_manager_id)
);
CREATE TRIGGER manager_decision_no_update BEFORE UPDATE ON client_identity.manager_decisions
FOR EACH STATEMENT EXECUTE FUNCTION api.protect_history();
CREATE TRIGGER hold BEFORE DELETE ON client_identity.manager_decisions
FOR EACH ROW EXECUTE FUNCTION retention.prevent_disposal();
CREATE INDEX memberships_active_client ON client_identity.memberships(client_id, id) WHERE ended_at IS NULL;

INSERT INTO auth.staff_profile_permissions(profile_code,permission) VALUES
    ('operations.standard','client.relationships.read'),
    ('compliance.standard','client.relationships.read'),
    ('operations.standard','client.manager.eligible');

-- Down Migration
DO $$ BEGIN
  IF EXISTS (SELECT FROM client_identity.manager_decisions) THEN
    RAISE EXCEPTION 'Preserve relationship manager history';
  END IF;
END; $$;
DELETE FROM auth.staff_profile_permissions WHERE (profile_code,permission) IN (
    ('operations.standard','client.relationships.read'),
    ('compliance.standard','client.relationships.read'),
    ('operations.standard','client.manager.eligible')
);
DROP INDEX client_identity.memberships_active_client;
DROP TABLE client_identity.manager_decisions;
