-- Up Migration
CREATE SCHEMA operations;

CREATE TABLE operations.customer_operations (
    id uuid PRIMARY KEY,
    client_id uuid NOT NULL REFERENCES client_identity.clients (id),
    kind text NOT NULL CHECK (kind IN ('fiat_deposit', 'fiat_withdrawal', 'crypto_deposit', 'crypto_withdrawal', 'conversion')),
    recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    UNIQUE (id, client_id)
);

INSERT INTO auth.staff_profile_permissions (profile_code, permission) VALUES
    ('customer_support.standard', 'operation.reference.read'),
    ('operations.standard', 'operation.reference.read');

ALTER TABLE support.tickets
    ADD COLUMN operation_id uuid,
    ADD CONSTRAINT support_ticket_operation_client_fk
        FOREIGN KEY (operation_id, client_id) REFERENCES operations.customer_operations (id, client_id);

CREATE INDEX support_ticket_operation ON support.tickets (operation_id, client_id) WHERE operation_id IS NOT NULL;

ALTER TABLE support.activity DROP CONSTRAINT activity_kind_check;
ALTER TABLE support.activity ADD CONSTRAINT activity_kind_check
    CHECK (kind IN ('created', 'reply', 'note', 'status', 'escalated', 'operation_linked'));

-- Down Migration
LOCK TABLE support.tickets, support.activity, operations.customer_operations IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM operations.customer_operations) THEN
        RAISE EXCEPTION 'Operation references exist; use a forward migration to preserve linked history';
    END IF;
END;
$$;
ALTER TABLE support.activity DROP CONSTRAINT activity_kind_check;
ALTER TABLE support.activity ADD CONSTRAINT activity_kind_check CHECK (kind IN ('created', 'reply', 'note', 'status', 'escalated'));
ALTER TABLE support.tickets DROP COLUMN operation_id;
DELETE FROM auth.staff_profile_permissions WHERE permission = 'operation.reference.read'
    AND profile_code IN ('customer_support.standard', 'operations.standard');
DROP TABLE operations.customer_operations;
DROP SCHEMA operations;
