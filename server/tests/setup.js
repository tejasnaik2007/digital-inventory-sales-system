import fs from 'node:fs';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach } from 'vitest';

const uri = fs.readFileSync(new URL('./.mongo-uri', import.meta.url), 'utf8').trim();
process.env.MONGODB_URI = uri;

beforeAll(async () => {
  const { connectDb } = await import('../src/db.js');
  const { ensureReady } = await import('../src/models.js');
  await connectDb(uri);
  await ensureReady();
});

beforeEach(async () => {
  for (const collection of Object.values(mongoose.connection.collections)) {
    await collection.deleteMany({});
  }
});

afterAll(async () => {
  await mongoose.disconnect();
});
