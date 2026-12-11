import mysql from 'mysql2/promise';
import { readFile } from 'node:fs/promises';
import { loadConfig, connectionOptions } from './config.mjs';

let connection;
try {
  const config = await loadConfig({ admin: true });
  connection = await mysql.createConnection({ ...connectionOptions(config), multipleStatements: true });
  const [[selected]] = await connection.query('SELECT DATABASE() AS name');
  if (selected.name !== 'pet_room') throw new Error('只允许升级仓鼠屋 pet_room 数据库');
  await connection.query(await readFile(new URL('../migrations/1.6.4-room-safety.sql', import.meta.url), 'utf8'));
  console.log('仓鼠屋安全数据结构已更新到 1.6.4');
} catch (error) {
  console.error(error.code ? '安全数据升级未完成：' + error.code : error.message);
  process.exitCode = 1;
} finally {
  if (connection) await connection.end();
}
