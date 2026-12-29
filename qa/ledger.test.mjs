import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
test('all failures and duplicate scenarios count regardless of input order, modified evidence cannot pass', (t) => {
  const execute = (...args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
  for (const placement of ['head', 'tail', 'good']) {
    const dir = mkdtempSync(join(tmpdir(), 'wq-ledger-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const batch = (mode) => execute('qa/evidence-batch.mjs', mode, dir, 'synthetic');
    assert.equal(batch('start').status, 0);
    const emit = (f, v) => writeFileSync(join(dir, f + '.json'), JSON.stringify(v));
    const sample = { name: 'fixture', status: 'passed' };
    for (const f of ['mobile-contracts', 'room-backend', 'room-client', 'native-app', 'mini-app'])
      emit(f, { outcomes: [sample] });
    emit('learning', { testResults: [{ assertionResults: [{ title: 'fixture', status: 'passed' }] }] });
    const results = Array(77).fill(sample);
    if (placement !== 'good')
      results[placement === 'head' ? 'unshift' : 'push']({ name: 'broken', status: 'failed' });
    emit('h5-viewport', { results });
    emit('h5-swipe', { results: [{ name: 'drag', status: 'passed' }] });
    assert.equal(batch('seal').status, 0);
    const run = () => execute('qa/mobile/build-round-ledger.mjs', dir);
    const res = run();
    assert.equal(res.status, placement === 'good' ? 0 : 1, res.stderr);
    assert.match(res.stdout, /通过 8 · 失败/);
    assert.match(res.stdout, /fixture \| 通过 \| 77/);
    if (placement !== 'good') assert.match(res.stdout, /broken \| 失败/);
    emit('h5-viewport', { results: [sample] });
    assert.equal(run().status, 1);
  }
});

test('audit retention preview is read-only, address removal and entry retention are distinct', async (t) => {
  const { inspectRetention } = await import('./audit-retention.mjs');
  const { DatabaseSync } = await import('node:sqlite');
  const dir = mkdtempSync(join(tmpdir(), 'wq-audit-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'synthetic.db'),
    db = new DatabaseSync(path),
    day = 86400000;
  db.exec('CREATE TABLE AdminAuditLog(createdAt DATETIME,ip TEXT);CREATE TABLE AdminAuditQueue(id TEXT);');
  for (const d of [0, 30, 91]) db.prepare('INSERT INTO AdminAuditLog VALUES(?,?)').run(day * d, 'fixture');
  db.close();
  const env = { ADMIN_IP_RETENTION_DAYS: '10', ADMIN_AUDIT_RETENTION_DAYS: '90' };
  assert.deepEqual(inspectRetention(path, env, false, 100 * day), {
    addresses: 2,
    records: 1,
    mode: 'preview',
  });
  assert.throws(() => inspectRetention(path, env, true, 100 * day));
  assert.deepEqual(inspectRetention(path, { ...env, ADMIN_AUDIT_APPROVED: 'yes' }, true, 100 * day), {
    addresses: 2,
    records: 1,
    mode: 'apply',
  });
  const check = new DatabaseSync(path, { readOnly: true });
  assert.equal(check.prepare('SELECT count(*) AS n FROM AdminAuditLog').get().n, 2);
  assert.equal(check.prepare("SELECT count(*) AS n FROM AdminAuditLog WHERE ip<>''").get().n, 1);
  check.close();
});
