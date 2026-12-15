import './device-room-profile-cases.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  publicMiniRoomAddress,
  readGuardianPreference,
  readRoomTicket,
  roomApiOrigin,
  roomResponseMessage,
  roomSessionStillSelected,
} from '../../uniapp-English/src/utils/room-entry-contract.ts';

const ticket = 'a'.repeat(64);
const good = { ticket, childId:'child-001' };

test('binds the room ticket to its returned child', () => {
  assert.deepEqual(readRoomTicket(200, good), good);
});
test('accepts the longest child identifier supported by the room service', () => {
  assert.equal(readRoomTicket(200, { ...good, childId:'a'.repeat(160) }).childId.length, 160);
});
for (const [name, status, body] of [
  ['empty gateway body', 502, null],
  ['HTML gateway error', 502, '<html>problem</html>'],
  ['maintenance retry', 503, good],
  ['expired session', 401, good],
  ['unexpected success status', 201, good],
  ['empty response record', 200, {}],
  ['JSON list instead of record', 200, [good]],
  ['uppercase ticket does not match the server protocol', 200, { ...good, ticket:ticket.toUpperCase() }],
  ['short ticket', 200, { ...good, ticket:ticket.slice(1) }],
  ['long ticket', 200, { ...good, ticket:ticket + 'a' }],
  ['numeric ticket', 200, { ...good, ticket:123 }],
  ['child missing from the response', 200, { ticket }],
  ['bad child delimiter', 200, { ...good, childId:'child/a' }],
  ['child identifier exceeds server length', 200, { ...good, childId:'a'.repeat(161) }],
]) test('rejects ' + name, () => assert.equal(readRoomTicket(status, body), undefined));

const active = { token:'device-session', childId:'child-001' };
for (const [name, original, current, returned, expected] of [
  ['current child and device', active, active, active.childId, true],
  ['automatic child selection on first visit', { ...active, childId:'' }, { ...active, childId:'' }, active.childId, true],
  ['changed sibling while the network request was pending', active, { ...active, childId:'child-002' }, active.childId, false],
  ['different child selected server-side', active, active, 'child-002', false],
  ['signed out while the network request was pending', active, { ...active, token:undefined }, active.childId, false],
  ['different account logged in', active, { ...active, token:'other-session' }, active.childId, false],
  ['automatically selected child has since been explicitly selected', { ...active, childId:'' }, active, active.childId, false],
]) test('checks room bind for ' + name, () => assert.equal(roomSessionStillSelected(original, current, returned), expected));

for (const [name, status, body, expected] of [
  ['legacy chat-only preference', 200, { enabled:false }, { enabled:false }],
  ['valid chat and visit permissions', 200, { enabled:true, visitsEnabled:false }, { enabled:true, visitsEnabled:false }],
  ['string visitation flag', 200, { enabled:false, visitsEnabled:'true' }, { enabled:false }],
  ['string chat flag', 200, { enabled:'false', visitsEnabled:true }, undefined],
  ['null response', 502, null, undefined],
  ['permission failure with a valid-looking body', 403, { enabled:true }, undefined],
]) test('parses guardian response with ' + name, () => assert.deepEqual(readGuardianPreference(status, body), expected));

for (const [name, body, expected] of [
  ['null response', null, '稍后再试'],
  ['string response', 'bad gateway', '稍后再试'],
  ['list of errors', { message:['first','second'] }, '稍后再试'],
  ['whitespace only', { message:' \n ' }, '稍后再试'],
  ['valid detail', { message:' 会话已过期 ' }, '会话已过期'],
  ['excessively long error detail', { message:'错'.repeat(400) }, '错'.repeat(240)],
]) test('keeps the mobile error actionable with ' + name, () => assert.equal(roomResponseMessage(body, '稍后再试'), expected));

for (const [name, address, expected] of [
  ['host and path', 'https://learn.school.cn/room/', true],
  ['explicit HTTPS standard port', 'https://learn.school.cn:443/room/', true],
  ['outer whitespace from deployment config', ' https://learn.school.cn/room/ ', true],
  ['case insensitive domain', 'HTTPS://LEARN.SCHOOL.CN/room/', true],
  ['unconfigured domain', '', false],
  ['insecure protocol', 'http://learn.school.cn/', false],
  ['remote username', 'https://account@learn.school.cn/', false],
  ['remote password', 'https://account:password@learn.school.cn/', false],
  ['loopback address', 'https://127.0.0.1/', false],
  ['literal LAN address', 'https://192.168.8.12/', false],
  ['localhost alias', 'https://room.localhost/', false],
  ['LAN-only suffix', 'https://room.internal/', false],
  ['single-label hostname', 'https://room/', false],
  ['default reserved domain', 'https://learning.example/', false],
  ['IPv6 literal', 'https://[::1]/', false],
  ['nonstandard port', 'https://learn.school.cn:8849/', false],
  ['empty hostname segment', 'https://learn..school.cn/', false],
  ['leading dash in DNS label', 'https://-learn.school.cn/', false],
  ['hidden backslash', 'https://school.cn\\other.example/', false],
  ['configuration fragment is reserved for a new ticket', 'https://school.cn/#ticket', false],
]) test('validates WeChat business domain for ' + name, () => assert.equal(Boolean(publicMiniRoomAddress(address)), expected));

for (const [name, address, expected] of [
  ['native development loopback', 'http://127.0.0.1:8899/', 'http://127.0.0.1:8899'],
  ['native development IPv6', 'http://[::1]:8899/', 'http://[::1]:8899'],
  ['native release configured path', 'https://room.school.cn/service/', 'https://room.school.cn'],
  ['configured query remains out of authenticated API calls', 'HTTPS://ROOM.SCHOOL.CN?theme=light', 'https://room.school.cn'],
  ['credentials are not part of an origin', 'https://user:p@room.school.cn/', ''],
  ['unexpected local file API', 'file:///hybrid/html/room/index.html', ''],
  ['non-overlapping upper port limit', 'https://room.school.cn:65536/', ''],
  ['invalid port zero', 'https://room.school.cn:0/', ''],
]) test('selects native API origin without browser URL global for ' + name, () => assert.equal(roomApiOrigin(address), expected));
