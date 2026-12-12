import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const backend = resolve(process.env.QA_LEARNING_RUNTIME || 'backend-English');
const oldSchema = await readFile(join(backend, 'prisma/migrations/202612100001_baseline/migration.sql'), 'utf8');
const dir = await mkdtemp(join(tmpdir(), 'wq-migration-'));
const path = join(dir, 'learning.db');
const snapshot = join(dir, 'before.db');
const url = 'file:' + path.replaceAll('\\', '/');
try {
  const old = new DatabaseSync(path);
  try {
    old.exec(oldSchema);
    old.prepare('INSERT INTO Parent(id,openid,nickname) VALUES (?,?,?)').run('family-fixture','family-fixture-id','迁移测试家庭');
    old.prepare('INSERT INTO Child(id,parentId,nickname,grade) VALUES (?,?,?,?)').run('child-fixture','family-fixture','迁移测试档案',2);
    old.prepare('INSERT INTO Wallet(childId,balance,updatedAt) VALUES (?,?,CURRENT_TIMESTAMP)').run('child-fixture',417);
    old.prepare('INSERT INTO "Order"(id,parentId,planId,amount,status) VALUES (?,?,?,?,?)')
      .run('old-payment','family-fixture','month',1900,'paid');
    old.prepare('INSERT INTO Membership(parentId,planId,startAt,endAt) VALUES (?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)')
      .run('family-fixture','month');
    old.prepare('INSERT INTO DailyTaskDef(id,key,title,desc,metric,target,reward,active) VALUES (?,?,?,?,?,?,?,?)')
      .run('task-study-3','study_words_3','课后特别练习','自定义任务','attempts',7,29,0);
    old.prepare('VACUUM INTO ?').run(snapshot);
  } finally { old.close(); }

  const cli = join(backend, 'node_modules/prisma/build/index.js');
  for (const args of [['migrate','resolve','--applied','202612100001_baseline'], ['migrate','deploy'], ['migrate','deploy']]) {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: backend, env: { ...process.env, DATABASE_URL: url }, stdio: 'inherit',
    });
    assert.equal(result.status, 0);
  }
  const before = new DatabaseSync(snapshot, { readOnly: true });
  const after = new DatabaseSync(path, { readOnly: true });
  try {
    for (const query of ['SELECT id,openid,nickname FROM Parent','SELECT id,parentId,nickname,grade FROM Child','SELECT * FROM Wallet',
      'SELECT id,parentId,planId,amount,status FROM "Order"', 'SELECT parentId,planId,startAt,endAt FROM Membership',
      'SELECT * FROM DailyTaskDef']) {
      assert.deepEqual(after.prepare(query).all(), before.prepare(query).all());
    }
    assert.equal(after.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(after.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { before.close(); after.close(); }
  console.log('Legacy migration, repeated deployment and backup comparison passed.');
} finally {
  for (const file of [path, snapshot, path+'-wal',path+'-shm',path+'-journal']) await rm(file, { force: true });
  await rmdir(dir);
}
