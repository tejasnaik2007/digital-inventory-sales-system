import fs from 'node:fs';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

export async function setup() {
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '7.0.14' },
  });
  fs.writeFileSync(new URL('./.mongo-uri', import.meta.url), replSet.getUri());
  return async () => {
    await replSet.stop();
  };
}
