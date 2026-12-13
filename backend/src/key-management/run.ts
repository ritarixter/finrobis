import { Pool } from 'pg';
import { loadConfig } from '../config.js';
import { rotate } from './rotate.js';

async function run() {
  const [purpose,flag,reference,...extra] = process.argv.slice(2);
  if ((purpose !== 'totp' && purpose !== 'documents' && purpose !== 'onboarding') || extra.length ||
      (flag !== undefined && (flag !== '--apply' || !reference))) {
    throw new Error('Invalid rotation command');
  }
  const config = loadConfig(process.env);
  const address = process.env.MAINTENANCE_DATABASE_URL ??
    (config.environment !== 'production' ? config.databaseUrl : undefined);
  if (!address) throw new Error('Missing maintenance connection');
  const db = new Pool({ connectionString: address,max: 1,connectionTimeoutMillis: 3000,statement_timeout: 5000 });
  try {
    const summary = await rotate(db,config,purpose,reference);
    process.stdout.write(JSON.stringify(summary) + '\n');
  } finally {
    await db.end();
  }
}
run().catch(() => {
  process.stderr.write('Rotation unavailable. Check keys and database. Use keys:rotate -- totp|documents|onboarding [--apply REFERENCE].\n');
  process.exitCode = 1;
});
