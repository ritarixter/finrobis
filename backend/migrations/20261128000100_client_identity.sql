-- Up Migration
CREATE SCHEMA client_identity;

CREATE TABLE client_identity.users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name text NOT NULL CHECK (full_name <> '' AND full_name = btrim(full_name)),
    email text NOT NULL UNIQUE CHECK (email <> '' AND email = lower(btrim(email))),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE client_identity.clients (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind text NOT NULL CHECK (kind IN ('individual', 'business')),
    display_name text NOT NULL CHECK (display_name <> '' AND display_name = btrim(display_name)),
    lifecycle_status text NOT NULL DEFAULT 'onboarding' CHECK (lifecycle_status <> ''),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    UNIQUE (id, kind)
);

CREATE TABLE client_identity.memberships (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id uuid NOT NULL,
    client_kind text NOT NULL,
    user_id uuid NOT NULL REFERENCES client_identity.users (id),
    started_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    ended_at timestamptz,
    FOREIGN KEY (client_id, client_kind) REFERENCES client_identity.clients (id, kind),
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE UNIQUE INDEX memberships_one_active_per_pair
    ON client_identity.memberships (client_id, user_id) WHERE ended_at IS NULL;

CREATE UNIQUE INDEX memberships_one_active_per_business
    ON client_identity.memberships (client_id)
    WHERE ended_at IS NULL AND client_kind = 'business';

CREATE INDEX memberships_client_history ON client_identity.memberships (client_id, started_at);
CREATE INDEX memberships_user_history ON client_identity.memberships (user_id, started_at);

-- Down Migration
DROP TABLE client_identity.memberships;
DROP TABLE client_identity.clients;
DROP TABLE client_identity.users;
DROP SCHEMA client_identity;
