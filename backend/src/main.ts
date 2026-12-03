import { createApp } from './app.js';
import { APP_CONFIG } from './config.js';
import type { AppConfig } from './config.js';

const app = await createApp();
const { host, port } = app.get<AppConfig>(APP_CONFIG);

app.enableShutdownHooks();
try {
  await app.listen(port, host);
} catch (error) {
  await app.close();
  throw error;
}
