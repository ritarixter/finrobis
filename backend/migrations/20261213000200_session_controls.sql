-- Up Migration
ALTER TABLE auth.sessions ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
CREATE INDEX sessions_active_by_owner ON auth.sessions (user_id, audience, created_at DESC, id DESC)
  WHERE revoked_at IS NULL;
ALTER TABLE auth.security_events ADD COLUMN session_id uuid;
CREATE INDEX security_by_owner ON auth.security_events (user_id, audience, recorded_at DESC, id DESC);
ALTER TABLE auth.security_events DROP CONSTRAINT security_events_event_check;
ALTER TABLE auth.security_events ADD CONSTRAINT security_events_event_check CHECK
  (event IN ('credentials_set','credentials_disabled','login_failed','login_succeeded','logout','session_revoked'));

-- Down Migration
DO $$
BEGIN
    IF EXISTS (SELECT FROM auth.security_events WHERE session_id IS NOT NULL OR event='session_revoked') THEN
        RAISE EXCEPTION 'Retain the session audit trail';
    END IF;
END;
$$;
ALTER TABLE auth.security_events DROP CONSTRAINT security_events_event_check;
ALTER TABLE auth.security_events ADD CONSTRAINT security_events_event_check CHECK
  (event IN ('credentials_set','credentials_disabled','login_failed','login_succeeded','logout'));
DROP INDEX auth.security_by_owner;
ALTER TABLE auth.security_events DROP COLUMN session_id;
DROP INDEX auth.sessions_active_by_owner;
ALTER TABLE auth.sessions DROP COLUMN id;
