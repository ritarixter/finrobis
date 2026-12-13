-- Up Migration
CREATE TABLE documents.inspections (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    file_id uuid NOT NULL,
    client_id uuid NOT NULL,
    due_at timestamptz NOT NULL,
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    lease_until timestamptz NOT NULL DEFAULT clock_timestamp() + interval '90 seconds',
    finished_at timestamptz,
    result text CHECK (result IN ('clean','blocked','unavailable','expired')),
    FOREIGN KEY (file_id,client_id) REFERENCES documents.files(id,client_id),
    CHECK ((result IS NULL) = (finished_at IS NULL))
);
CREATE UNIQUE INDEX one_open_inspection ON documents.inspections(file_id) WHERE finished_at IS NULL;
CREATE INDEX inspection_history ON documents.inspections(file_id, started_at DESC,id DESC);
CREATE TRIGGER hold BEFORE DELETE ON documents.inspections FOR EACH ROW EXECUTE FUNCTION retention.prevent_disposal();

CREATE TABLE documents.pending (
    file_id uuid PRIMARY KEY,
    client_id uuid NOT NULL,
    due_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (file_id,client_id) REFERENCES documents.files(id,client_id)
);
CREATE INDEX inspections_due ON documents.pending(due_at,file_id);
CREATE FUNCTION documents.inspect_upload() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO documents.pending(file_id,client_id) VALUES (NEW.id,NEW.client_id);
  RETURN NEW;
END;
$$;
CREATE TRIGGER enqueue_upload AFTER INSERT ON documents.files FOR EACH ROW EXECUTE FUNCTION documents.inspect_upload();
INSERT INTO documents.pending(file_id,client_id)
  SELECT f.id,f.client_id FROM documents.files f LEFT JOIN documents.verdicts v ON v.file_id=f.id
  WHERE v.file_id IS NULL;

-- Down Migration
DO $$ BEGIN
  IF EXISTS (SELECT FROM documents.inspections) OR EXISTS (SELECT FROM documents.pending) THEN
    RAISE EXCEPTION 'Retain document inspection history and pending work';
  END IF;
END; $$;
DROP TRIGGER enqueue_upload ON documents.files;
DROP FUNCTION documents.inspect_upload();
DROP TABLE documents.pending;
DROP TABLE documents.inspections;
