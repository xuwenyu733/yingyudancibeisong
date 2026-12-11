import assert from 'node:assert/strict';
import test from 'node:test';
import { appReleaseProblems } from '../../uniapp-English/scripts/check-app-release.mjs';

const env = {
  VITE_API_BASE: 'https://learning.qa-wordquest.net/study/api',
  VITE_ROOM_API_BASE: 'https://room.qa-wordquest.net/',
};
const manifest = { appid:'__UNI__A1B2C3D' };

test('release accepts a deliberate learning path and a separate HTTPS room origin', () => {
  assert.deepEqual(appReleaseProblems(env, manifest), []);
});

test('release checks both configured services and the native app ID', () => {
  assert.equal(appReleaseProblems({}, {}).length, 3);
  assert.match(appReleaseProblems(env, { appid:['__UNI__A1B2C3D'] })[0], /DCloud/);
});

for (const [name, address] of [
  ['scheme missing slashes', 'https:learning.qa-wordquest.net/api'],
  ['plain HTTP', 'http://learning.qa-wordquest.net/api'],
  ['empty query string', 'https://learning.qa-wordquest.net/api?'],
  ['empty URL fragment', 'https://learning.qa-wordquest.net/api#'],
  ['Windows backslash', 'https://learning.qa-wordquest.net\\api'],
  ['trailing line break', 'https://learning.qa-wordquest.net/api\n'],
  ['escaped path hierarchy', 'https://learning.qa-wordquest.net/dev/../api'],
  ['host credentials', 'https://name:password@learning.qa-wordquest.net/api'],
  ['short-form loopback address', 'https://127.1/api'],
  ['template hostname', 'https://learning.example.org/api'],
  ['reserved home network domain', 'https://learning.home.arpa/api'],
  ['invalid DNS label', 'https://-learning.qa-wordquest.net/api'],
  ['invalid port', 'https://learning.qa-wordquest.net:0/api'],
]) {
  test('release rejects learning URL with ' + name, () => {
    const errors = appReleaseProblems({ ...env, VITE_API_BASE:address }, manifest);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^VITE_API_BASE/);
  });
}

test('release rejects a room URL that includes a path, including a normalized path', () => {
  for (const value of ['https://room.qa-wordquest.net/shadow/', 'https://room.qa-wordquest.net/shadow/../']) {
    const errors = appReleaseProblems({ ...env, VITE_ROOM_API_BASE:value }, manifest);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^VITE_ROOM_API_BASE/);
  }
});
