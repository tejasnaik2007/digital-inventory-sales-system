import { createApp } from './app.js';
import { assertProductionConfig, config } from './config.js';
import { connectDb } from './db.js';
import { ensureReady } from './models.js';

assertProductionConfig();
await connectDb();
await ensureReady();

const app = createApp();
app.listen(config.port, '0.0.0.0', () => {
  console.log(JSON.stringify({ level: 'info', msg: 'aurion_api_listening', port: config.port }));
});
