-- Up Migration
CREATE SCHEMA support;

INSERT INTO auth.staff_profile_permissions (profile_code, permission) VALUES
    ('customer_support.standard', 'support.queue.support'),
    ('operations.standard', 'support.queue.operations'),
    ('compliance.standard', 'support.queue.compliance'),
    ('finance_reconciliation.standard', 'support.queue.finance');

CREATE TABLE support.tickets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id uuid NOT NULL REFERENCES client_identity.clients (id),
    category text NOT NULL CHECK (category IN ('account', 'payments', 'trading', 'other')),
    subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 160),
    status text NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'awaiting_customer', 'awaiting_staff', 'escalated', 'resolved', 'closed')),
    queue text NOT NULL DEFAULT 'support' CHECK (queue IN ('support', 'operations', 'compliance', 'finance')),
    version integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    customer_updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    UNIQUE (id, client_id)
);

CREATE INDEX support_ticket_client_order ON support.tickets (client_id, created_at, id);

CREATE TABLE support.activity (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id uuid NOT NULL,
    client_id uuid NOT NULL,
    actor_id uuid NOT NULL REFERENCES client_identity.users (id),
    audience text NOT NULL CHECK (audience IN ('customer', 'staff')),
    kind text NOT NULL CHECK (kind IN ('created', 'reply', 'note', 'status', 'escalated')),
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
    note_queue text CHECK (note_queue IN ('support', 'operations', 'compliance', 'finance')),
    detail jsonb,
    request_key text NOT NULL CHECK (char_length(request_key) BETWEEN 16 AND 128),
    fingerprint text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    FOREIGN KEY (ticket_id, client_id) REFERENCES support.tickets (id, client_id),
    CHECK ((kind = 'note') = (note_queue IS NOT NULL)),
    UNIQUE (client_id, actor_id, audience, request_key)
);

CREATE INDEX support_activity_ticket_order ON support.activity (ticket_id, created_at, id);

-- Down Migration
DROP TABLE support.activity;
DROP TABLE support.tickets;
DROP SCHEMA support;
DELETE FROM auth.staff_profile_permissions WHERE (profile_code, permission) IN (
    ('customer_support.standard', 'support.queue.support'),
    ('operations.standard', 'support.queue.operations'),
    ('compliance.standard', 'support.queue.compliance'),
    ('finance_reconciliation.standard', 'support.queue.finance')
);
