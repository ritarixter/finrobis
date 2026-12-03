-- Up Migration
CREATE SCHEMA auth;

CREATE TABLE auth.credentials (
    user_id uuid NOT NULL REFERENCES client_identity.users (id),
    audience text NOT NULL CHECK (audience IN ('customer', 'staff')),
    version uuid NOT NULL DEFAULT gen_random_uuid(),
    bound_email text NOT NULL,
    password_hash text NOT NULL,
    totp_secret text NOT NULL,
    email_verified_at timestamptz,
    phone_verified_at timestamptz,
    last_totp_step bigint,
    disabled_at timestamptz,
    PRIMARY KEY (user_id, audience),
    CHECK (audience = 'staff' OR (email_verified_at IS NOT NULL AND phone_verified_at IS NOT NULL))
);

CREATE FUNCTION auth.invalidate_on_email_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE auth.credentials SET version = gen_random_uuid(), disabled_at = statement_timestamp()
    WHERE user_id = NEW.id;
    RETURN NEW;
END;
$$;

CREATE TRIGGER users_invalidate_auth_on_email_change
AFTER UPDATE OF email ON client_identity.users
FOR EACH ROW WHEN (OLD.email IS DISTINCT FROM NEW.email)
EXECUTE FUNCTION auth.invalidate_on_email_change();

CREATE TABLE auth.sessions (
    token_hash text PRIMARY KEY,
    user_id uuid NOT NULL,
    audience text NOT NULL,
    credential_version uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    last_seen_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    FOREIGN KEY (user_id, audience) REFERENCES auth.credentials (user_id, audience)
);

CREATE INDEX sessions_expiry ON auth.sessions (expires_at);

CREATE TABLE auth.security_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid REFERENCES client_identity.users (id),
    audience text NOT NULL CHECK (audience IN ('customer', 'staff')),
    event text NOT NULL CHECK (event IN ('credentials_set', 'credentials_disabled', 'login_failed', 'login_succeeded', 'logout')),
    recorded_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE auth.staff_profiles (
    code text PRIMARY KEY,
    role_code text NOT NULL,
    is_standard boolean NOT NULL
);

CREATE UNIQUE INDEX staff_profiles_one_standard
    ON auth.staff_profiles (role_code) WHERE is_standard;

INSERT INTO auth.staff_profiles (code, role_code, is_standard) VALUES
    ('backoffice_admin.standard', 'backoffice_admin', true),
    ('operations.standard', 'operations', true),
    ('customer_support.standard', 'customer_support', true),
    ('compliance.standard', 'compliance', true),
    ('trading_treasury_operations.standard', 'trading_treasury_operations', true),
    ('treasury_control.standard', 'treasury_control', true),
    ('management_oversight.standard', 'management_oversight', true),
    ('finance_reconciliation.standard', 'finance_reconciliation', true),
    ('audit_read_only.standard', 'audit_read_only', true);

CREATE TABLE auth.staff_profile_permissions (
    profile_code text NOT NULL REFERENCES auth.staff_profiles (code),
    permission text NOT NULL,
    PRIMARY KEY (profile_code, permission)
);

INSERT INTO auth.staff_profile_permissions (profile_code, permission) VALUES
    ('backoffice_admin.standard', 'staff_access.manage'),
    ('operations.standard', 'client.read'),
    ('customer_support.standard', 'client.read'),
    ('compliance.standard', 'client.read');

CREATE TABLE auth.staff_profile_grants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES client_identity.users (id),
    profile_code text NOT NULL REFERENCES auth.staff_profiles (code),
    client_id uuid REFERENCES client_identity.clients (id),
    granted_by uuid REFERENCES client_identity.users (id),
    grant_reason text NOT NULL CHECK (btrim(grant_reason) <> ''),
    grant_reference text NOT NULL CHECK (btrim(grant_reference) <> ''),
    granted_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    revoked_at timestamptz,
    revoked_by uuid REFERENCES client_identity.users (id),
    revoke_reason text,
    revoke_reference text,
    CHECK ((profile_code = 'backoffice_admin.standard') = (client_id IS NULL)),
    CHECK ((revoked_at IS NULL AND revoked_by IS NULL AND revoke_reason IS NULL AND revoke_reference IS NULL)
        OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL
            AND revoke_reason IS NOT NULL AND btrim(revoke_reason) <> ''
            AND revoke_reference IS NOT NULL AND btrim(revoke_reference) <> ''))
);

CREATE UNIQUE INDEX staff_profile_grants_one_active
    ON auth.staff_profile_grants (user_id, profile_code, client_id) NULLS NOT DISTINCT
    WHERE revoked_at IS NULL;

-- Down Migration
DROP TABLE auth.staff_profile_grants;
DROP TABLE auth.staff_profile_permissions;
DROP TABLE auth.staff_profiles;
DROP TABLE auth.security_events;
DROP TABLE auth.sessions;
DROP TRIGGER users_invalidate_auth_on_email_change ON client_identity.users;
DROP FUNCTION auth.invalidate_on_email_change();
DROP TABLE auth.credentials;
DROP SCHEMA auth;
