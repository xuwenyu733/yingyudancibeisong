import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { databaseIdentity } from '../pet-house/backend/server/config.mjs';
import { seedCatalog } from '../pet-house/backend/server/projection.mjs';

const require = createRequire(new URL('../pet-house/backend/package.json', import.meta.url));
const mysql = require('mysql2/promise');
const path = process.env.PET_ROOM_QA_CONFIG;
const port = Number(process.env.PET_ROOM_QA_MYSQL_PORT);
const password = process.env.PET_ROOM_QA_MYSQL_PASSWORD;
if (!path || !Number.isInteger(port) || port < 1025 || port === 3306 || !password) throw new Error('Provide a dedicated loopback MySQL test instance and config path.');
const key = process.env.PET_ROOM_MYSQL_PUBLIC_KEY_FILE;
if (process.env.GITHUB_ACTIONS === 'true' && !key) throw new Error('Missing CI MySQL public key');
const identity = await databaseIdentity(key);
const connection = await mysql.createConnection({ ...identity, host:'127.0.0.1', port, user:'root', password, multipleStatements:true });
const sourceRoot = resolve('pet-house/source-connected');
try {
  await connection.query(await readFile('pet-house/backend/schema.sql', 'utf8'));
  await seedCatalog(connection, { sourceRoot });
} finally { await connection.end(); }
await writeFile(path, JSON.stringify({
  serverPublicKeyFile: key && resolve(key), host:'127.0.0.1', port, user:'root', password, database:'pet_room', sourceRoot,
  httpHost:'127.0.0.1', socialEnabled:true, designCodesEnabled:true, roomAccessEnabled:true,
  learningApi:'http://127.0.0.1:3023/api', roomHostOrigins:['http://127.0.0.1:5283','http://127.0.0.1:5284'],
}), { flag:'wx', mode:0o600 });
console.log('Test MySQL schema and room catalog are ready.');
