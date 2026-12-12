-- Up Migration
INSERT INTO auth.staff_profile_permissions (profile_code, permission) VALUES
  ('operations.standard', 'operation.note.read'),
  ('operations.standard', 'operation.note.write');

CREATE TABLE operations.internal_notes (
    operation_id uuid PRIMARY KEY,
    client_id uuid NOT NULL,
    content text NOT NULL CHECK (length(btrim(content)) BETWEEN 1 AND 2000),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_by uuid NOT NULL REFERENCES client_identity.users (id),
    FOREIGN KEY (operation_id, client_id) REFERENCES operations.customer_operations (id, client_id)
);

-- Down Migration
DO $$
BEGIN
    IF EXISTS (SELECT FROM operations.internal_notes) THEN
        RAISE EXCEPTION 'Retain existing operation notes';
    END IF;
END;
$$;
DROP TABLE operations.internal_notes;
DELETE FROM auth.staff_profile_permissions
WHERE profile_code='operations.standard' AND permission IN ('operation.note.read', 'operation.note.write');
