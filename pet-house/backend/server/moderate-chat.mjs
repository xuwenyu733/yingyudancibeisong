import mysql from 'mysql2/promise';
import { connectionOptions, loadConfig } from './config.mjs';

async function run([action, id, outcome, ...rest]) {
  const validId = id && /^\d{1,20}$/.test(id) && BigInt(id) <= 18446744073709551615n;
  if (rest.length || !(
    (action === 'pending' && id === undefined) ||
    (action === 'inspect' && validId && outcome === undefined) ||
    (action === 'resolve' && validId && ['reviewed', 'dismissed'].includes(outcome))
  )) throw new Error('用法：pending | inspect <消息编号> | resolve <消息编号> reviewed|dismissed');

  const config = await loadConfig({ admin: true });
  const connection = await mysql.createConnection(connectionOptions(config));
  try {
    if (action === 'pending') {
      const [items] = await connection.execute(
        `SELECT CAST(message_id AS CHAR) id, reason, created_at,
         DATE_ADD(created_at,INTERVAL IF(reason='privacy',4,24) HOUR) AS due_at
         FROM room_chat_reports WHERE state='pending' ORDER BY due_at LIMIT 100`,
      );
      console.log(JSON.stringify(items, null, 2));
    } else if (action === 'inspect') {
      const [items] = await connection.execute(
        `SELECT CAST(r.message_id AS CHAR) id,r.reason,r.state,r.created_at,m.body,a.reviewer,a.reviewed_at
         FROM room_chat_reports r LEFT JOIN social_messages m USING(message_id)
         LEFT JOIN room_chat_review_receipts a USING(message_id) WHERE r.message_id=?`,
        [id],
      );
      if (!items.length) throw new Error('未找到消息举报');
      console.log(JSON.stringify(items, null, 2));
    } else {
      const reviewer = process.env.PET_ROOM_MODERATOR_ID || '';
      if (!/^[a-zA-Z0-9_.-]{1,48}$/.test(reviewer)) throw new Error('请配置完成此次审核的运营人员标识 PET_ROOM_MODERATOR_ID');
      await connection.beginTransaction();
      let updated;
      try {
        const [result] = await connection.execute(
          "UPDATE room_chat_reports SET state=? WHERE message_id=? AND state='pending'",
          [outcome, id],
        );
        updated = result.affectedRows;
        if (updated) await connection.execute(
          'INSERT INTO room_chat_review_receipts(message_id,reviewer,outcome) VALUES(?,?,?)',
          [id, reviewer, outcome],
        );
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      }
      console.log(JSON.stringify({ updated }));
    }
  } finally {
    await connection.end();
  }
}

try { await run(process.argv.slice(2)); }
catch (error) {
  console.error(error.code ? '处理未完成：' + error.code : error.message);
  process.exitCode = 1;
}
