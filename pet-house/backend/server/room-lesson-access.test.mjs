import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomEntryService, roomLearningKey } from './room-entry-service.mjs';

test('room ticket redemption binds the verified child and refuses a mismatch without consuming the ticket', async () => {
  const namespace = 'test-instance';
  const childId = 'child-a';
  const roomKey = roomLearningKey(namespace, childId);
  let consumed = false;
  let committed = 0, rolledBack = 0;
  const pool = {
    async getConnection() {
      return {
        async beginTransaction() {},
        async commit() { committed++; },
        async rollback() { rolledBack++; },
        release() {},
        async execute(sql) {
          if (sql.startsWith('SELECT account_key FROM room_entry_tickets')) return [consumed ? [] : [{ account_key: roomKey }]];
          if (sql.startsWith('SELECT t.account_key')) return [[{ account_key: roomKey, public_id: 'PET-EXAMPLE', display_name: '孩子 A' }]];
          if (sql.startsWith('DELETE FROM room_entry_tickets')) {
            consumed = true;
            return [];
          }
          if (sql.startsWith('SELECT token_hash FROM social_sessions')) return [[]];
          if (sql.startsWith('SELECT account_key FROM social_accounts') || sql.startsWith('INSERT INTO social_sessions') ||
            sql.startsWith('DELETE FROM social_sessions')) return [];
          throw new Error('Unexpected query: ' + sql);
        },
      };
    },
  };

  const service = createRoomEntryService(pool, { learningIdentityNamespace: namespace });
  const secret = 'a'.repeat(64);
  await assert.rejects(service.redeem(secret, 'child-b'), (error) => error.status === 403);
  assert.equal(consumed, false);
  assert.equal(rolledBack, 1);
  const result = await service.redeem(secret, childId);
  assert.equal(result.childId, childId);
  assert.equal(result.identity.accountKey, roomKey);
  assert.equal(committed, 1);
  await assert.rejects(service.redeem(secret, childId), (error) => error.status === 401);
  await assert.rejects(service.redeem(secret, '../child-a'), (error) => error.status === 400);
});
