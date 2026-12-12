-- Up Migration
CREATE SCHEMA retention;
INSERT INTO auth.staff_profile_permissions(profile_code,permission)
VALUES ('compliance.standard','retention.manage');

CREATE TABLE retention.holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES client_identity.clients(id),
  scope text NOT NULL CHECK (scope IN ('client','support','operations','agreements','ticket')),
  ticket_id uuid,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  reference text NOT NULL CHECK (length(btrim(reference)) BETWEEN 1 AND 200),
  placed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  placed_by uuid NOT NULL REFERENCES client_identity.users(id),
  released_at timestamptz,
  released_by uuid REFERENCES client_identity.users(id),
  release_reason text,
  release_reference text,
  CHECK ((scope='ticket') = (ticket_id IS NOT NULL)),
  CHECK (num_nonnulls(released_at,released_by,release_reason,release_reference) IN (0,4))
);
CREATE UNIQUE INDEX hold_active_reference ON retention.holds(client_id,scope,ticket_id,reference)
  NULLS NOT DISTINCT WHERE released_at IS NULL;
CREATE INDEX hold_history ON retention.holds(client_id,placed_at DESC,id DESC);

-- A release records a second decision. It must never replace the first.
CREATE FUNCTION retention.protect_decision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.released_at IS NOT NULL OR NEW.released_at IS NULL OR
    (OLD.id,OLD.client_id,OLD.scope,OLD.ticket_id,OLD.reason,OLD.reference,OLD.placed_at,OLD.placed_by)
    IS DISTINCT FROM
    (NEW.id,NEW.client_id,NEW.scope,NEW.ticket_id,NEW.reason,NEW.reference,NEW.placed_at,NEW.placed_by)
  THEN RAISE EXCEPTION 'Invalid retention decision change'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER protect_decision BEFORE UPDATE ON retention.holds
FOR EACH ROW EXECUTE FUNCTION retention.protect_decision();

CREATE FUNCTION retention.prevent_disposal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  owner_id uuid;
  ticket uuid;
BEGIN
  IF TG_TABLE_SCHEMA='agreements' THEN
    IF TG_TABLE_NAME='acceptances' THEN
      SELECT m.client_id INTO owner_id FROM client_identity.memberships m
        JOIN agreements.documents d ON m.id=d.membership_id WHERE d.id=OLD.document_id;
    ELSE
      SELECT client_id INTO owner_id FROM client_identity.memberships WHERE id=OLD.membership_id;
    END IF;
  ELSE
    owner_id := OLD.client_id;
    IF TG_TABLE_NAME='tickets' THEN ticket := OLD.id;
    ELSIF TG_TABLE_NAME='activity' THEN ticket := OLD.ticket_id;
    END IF;
  END IF;
  IF owner_id IS NULL THEN RAISE EXCEPTION 'Unknown retention scope'; END IF;
  PERFORM 1 FROM client_identity.clients WHERE id=owner_id FOR UPDATE;
  IF EXISTS (SELECT FROM retention.holds h WHERE h.client_id=owner_id AND h.released_at IS NULL
    AND (h.scope='client' OR h.scope=TG_TABLE_SCHEMA OR h.ticket_id=ticket))
  THEN RAISE EXCEPTION 'Record under retention hold'; END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER hold BEFORE DELETE ON support.activity FOR EACH ROW EXECUTE FUNCTION retention.prevent_disposal();
CREATE TRIGGER hold BEFORE DELETE ON support.tickets FOR EACH ROW EXECUTE FUNCTION retention.prevent_disposal();
CREATE TRIGGER hold BEFORE DELETE ON operations.customer_operations FOR EACH ROW EXECUTE FUNCTION retention.prevent_disposal();
CREATE TRIGGER hold BEFORE DELETE ON operations.internal_notes FOR EACH ROW EXECUTE FUNCTION retention.prevent_disposal();
CREATE TRIGGER hold BEFORE DELETE ON agreements.documents FOR EACH ROW EXECUTE FUNCTION retention.prevent_disposal();
CREATE TRIGGER hold BEFORE DELETE ON agreements.acceptances FOR EACH ROW EXECUTE FUNCTION retention.prevent_disposal();
CREATE TRIGGER hold BEFORE DELETE ON client_identity.memberships FOR EACH ROW EXECUTE FUNCTION retention.prevent_disposal();

-- Down Migration
DO $$ BEGIN
  IF EXISTS (SELECT FROM retention.holds) THEN RAISE EXCEPTION 'Preserve retention decisions'; END IF;
END; $$;
DROP TRIGGER hold ON client_identity.memberships;
DROP TRIGGER hold ON agreements.acceptances;
DROP TRIGGER hold ON agreements.documents;
DROP TRIGGER hold ON operations.internal_notes;
DROP TRIGGER hold ON operations.customer_operations;
DROP TRIGGER hold ON support.tickets;
DROP TRIGGER hold ON support.activity;
DROP FUNCTION retention.prevent_disposal();
DROP TABLE retention.holds;
DROP FUNCTION retention.protect_decision();
DROP SCHEMA retention;
DELETE FROM auth.staff_profile_permissions WHERE profile_code='compliance.standard' AND permission='retention.manage';
