// Local operations only. Default is a read-only count. No runtime cleanup on login.
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { realpathSync, lstatSync } from 'node:fs';
export function inspectRetention(path, env, apply = false, now = Date.now()) {
  const file = resolve(path);
  if (!lstatSync(file).isFile() || realpathSync(file) !== file) throw Error('请指定已核对的数据库文件。');
  const cutoff = (value) => {
    if (!value) return null;
    if (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > 36500) throw Error('保留期限应为 1 至 36500 天。');
    return now - Number(value) * 86400000;
  };
  const entries = cutoff(env.ADMIN_AUDIT_RETENTION_DAYS);
  const ips = cutoff(env.ADMIN_IP_RETENTION_DAYS);
  if (!entries && !ips) throw Error('尚未配置任何保留期限。');
  if (apply && env.ADMIN_AUDIT_APPROVED !== 'yes') throw Error('请先复核数量和保留周期。');
  const db = new DatabaseSync(file, { readOnly: !apply, allowExtension: false });
  try {
    db.exec('PRAGMA trusted_schema=OFF; BEGIN ' + (apply ? 'IMMEDIATE' : 'DEFERRED'));
    const stale = "typeof(createdAt) IN ('integer','real') AND createdAt < ?";
    const addresses = "ip <> '' AND " + stale;
    const count = (where, stamp) =>
      stamp ? db.prepare('SELECT count(*) AS n FROM AdminAuditLog WHERE ' + where).get(stamp).n : 0;
    const result = {
      mode: apply ? 'apply' : 'preview',
      records: count(stale, entries),
      addresses: count(addresses, ips),
    };
    if (apply) {
      if (db.prepare('SELECT count(*) AS n FROM AdminAuditQueue').get().n)
        throw Error('请先核对尚在补记的操作。');
      if (ips) db.prepare("UPDATE AdminAuditLog SET ip='' WHERE " + addresses).run(ips);
      if (entries) db.prepare('DELETE FROM AdminAuditLog WHERE ' + stale).run(entries);
    }
    db.exec('COMMIT');
    return result;
  } finally {
    db.close();
  }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [path, action] = process.argv.slice(2);
  if (!path || (action && !['--apply', '--preview'].includes(action)))
    throw Error('用法 node qa/audit-retention.mjs 数据库路径 --preview');
  console.log(inspectRetention(path, process.env, action === '--apply'));
}
