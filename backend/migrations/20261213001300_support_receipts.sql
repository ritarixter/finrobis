-- Up Migration
-- Keep old references for traceability, but store only the digest for new requests.
ALTER TABLE support.activity ADD COLUMN request_key_hash text;
UPDATE support.activity SET request_key_hash=encode(sha256(convert_to(request_key,'UTF8')),'hex');
ALTER TABLE support.activity ALTER COLUMN request_key_hash SET NOT NULL;
ALTER TABLE support.activity ADD CONSTRAINT support_hash_format CHECK (request_key_hash ~ '^[a-f0-9]{64}$');
ALTER TABLE support.activity ALTER COLUMN request_key DROP NOT NULL;
CREATE UNIQUE INDEX support_key_lookup ON support.activity(client_id,actor_id,audience,request_key_hash);
CREATE INDEX support_request_id_lookup ON support.activity(request_id) WHERE request_id IS NOT NULL;

-- Down Migration
DO $$ BEGIN
  IF EXISTS (SELECT FROM support.activity WHERE request_key IS NULL) THEN
    RAISE EXCEPTION 'Cannot restore original keys from digests';
  END IF;
END; $$;
DROP INDEX support.support_request_id_lookup;
DROP INDEX support.support_key_lookup;
ALTER TABLE support.activity ALTER COLUMN request_key SET NOT NULL;
ALTER TABLE support.activity DROP COLUMN request_key_hash;
