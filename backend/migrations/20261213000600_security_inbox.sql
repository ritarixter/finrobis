-- Up Migration
CREATE SCHEMA notifications;

-- A security event has one stable in-app notice. The body is rendered by
-- template code/version, never by copying credentials or raw event payloads.
CREATE TABLE notifications.inbox (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES client_identity.users(id),
    security_event_id uuid NOT NULL UNIQUE REFERENCES auth.security_events(id),
    template text NOT NULL CHECK (template IN ('credentials_set','credentials_disabled','session_revoked')),
    template_version integer NOT NULL DEFAULT 1 CHECK (template_version > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    read_at timestamptz,
    read_request_id uuid,
    CHECK ((read_at IS NULL) = (read_request_id IS NULL))
);
CREATE INDEX inbox_by_user ON notifications.inbox(user_id,created_at DESC,id DESC);
CREATE INDEX inbox_unread ON notifications.inbox(user_id,created_at DESC,id DESC) WHERE read_at IS NULL;

CREATE FUNCTION notifications.security_notice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO notifications.inbox(user_id,security_event_id,template)
  VALUES (NEW.user_id, NEW.id, NEW.event) ON CONFLICT (security_event_id) DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE TRIGGER security_inbox AFTER INSERT ON auth.security_events
FOR EACH ROW WHEN (NEW.audience='customer' AND NEW.user_id IS NOT NULL
  AND NEW.event IN ('credentials_set','credentials_disabled','session_revoked'))
EXECUTE FUNCTION notifications.security_notice();

-- Record credential invalidation for a changed email without copying either email.
CREATE OR REPLACE FUNCTION auth.invalidate_on_email_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  WITH disabled AS (
    UPDATE auth.credentials SET version=gen_random_uuid(), disabled_at=statement_timestamp()
    WHERE user_id=NEW.id AND disabled_at IS NULL RETURNING user_id,audience
  )
  INSERT INTO auth.security_events(user_id,audience,event)
  SELECT user_id,audience,'credentials_disabled' FROM disabled;
  RETURN NEW;
END;
$$;

-- Down Migration
DO $$
BEGIN
  IF EXISTS (SELECT FROM notifications.inbox) THEN
    RAISE EXCEPTION 'Retain notification history';
  END IF;
END;
$$;
CREATE OR REPLACE FUNCTION auth.invalidate_on_email_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE auth.credentials SET version = gen_random_uuid(), disabled_at = statement_timestamp()
    WHERE user_id = NEW.id;
    RETURN NEW;
END;
$$;
DROP TRIGGER security_inbox ON auth.security_events;
DROP FUNCTION notifications.security_notice();
DROP TABLE notifications.inbox;
DROP SCHEMA notifications;
