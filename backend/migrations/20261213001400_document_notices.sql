-- Up Migration
ALTER TABLE notifications.inbox ALTER COLUMN security_event_id DROP NOT NULL;
ALTER TABLE notifications.inbox ADD COLUMN document_request_id uuid UNIQUE REFERENCES documents.requests(id);
ALTER TABLE notifications.inbox DROP CONSTRAINT inbox_template_check;
ALTER TABLE notifications.inbox ADD CONSTRAINT inbox_source_type CHECK (
  (template IN ('credentials_set','credentials_disabled','session_revoked')
     AND security_event_id IS NOT NULL AND document_request_id IS NULL)
  OR (template='document_requested' AND document_request_id IS NOT NULL AND security_event_id IS NULL)
);
CREATE FUNCTION notifications.request_notice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO notifications.inbox(user_id,document_request_id,template)
  SELECT user_id,NEW.id,'document_requested' FROM client_identity.memberships
    WHERE id=NEW.membership_id AND client_id=NEW.client_id AND ended_at IS NULL
  ON CONFLICT (document_request_id) DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE TRIGGER document_notice AFTER INSERT ON documents.requests
  FOR EACH ROW EXECUTE FUNCTION notifications.request_notice();

-- Down Migration
DO $$ BEGIN
  IF EXISTS (SELECT FROM notifications.inbox WHERE document_request_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Preserve document notices';
  END IF;
END; $$;
DROP TRIGGER document_notice ON documents.requests;
DROP FUNCTION notifications.request_notice();
ALTER TABLE notifications.inbox DROP CONSTRAINT inbox_source_type;
ALTER TABLE notifications.inbox DROP COLUMN document_request_id;
ALTER TABLE notifications.inbox ALTER COLUMN security_event_id SET NOT NULL;
ALTER TABLE notifications.inbox ADD CONSTRAINT inbox_template_check
  CHECK (template IN ('credentials_set','credentials_disabled','session_revoked'));
