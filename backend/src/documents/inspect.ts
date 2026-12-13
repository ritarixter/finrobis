import { Pool } from 'pg';
import { loadConfig } from '../config.js';
import { LocalInspector } from './inspector.js';
import { InspectionWorker } from './inspection-worker.js';

async function run() {
  const config = loadConfig(process.env);
  const endpoint = process.env.DOCUMENT_INSPECTOR_SOCKET;
  const raw = process.env.DOCUMENT_INSPECTOR_KEY ?? '';
  const key = Buffer.from(raw,'base64url');
  if (!config.documents || !endpoint || key.toString('base64url') !== raw ||
      config.authTotpKey?.equals(key) || config.previousTotpKeys.some(k => k.equals(key)) ||
      Array.from(config.onboarding?.keys.values() ?? []).some(k => k.equals(key)) || Array.from(config.documents.keys.values()).some(k => k.equals(key))) {
    throw new Error('Missing or invalid scanner settings');
  }
  const inspector = new LocalInspector(endpoint,key);
  const db = new Pool({ connectionString: config.databaseUrl, max: 1, connectionTimeoutMillis: 3000, statement_timeout: 5000 });
  try {
    const worker = new InspectionWorker(db,config.documents,inspector);
    for (let i=0; i<20; i++) {
      const result = await worker.next();
      if (!result) break;
      process.stdout.write(JSON.stringify({ event: 'document_inspection',...result }) + '\n');
      if (result.result === 'unavailable' || result.result === 'expired') {
        process.exitCode = 1;
        break;
      }
    }
  } finally {
    await db.end();
  }
}

run().catch(() => {
  process.stderr.write('Document inspection could not run. Check scanner settings, keys and database.\n');
  process.exitCode = 1;
});
