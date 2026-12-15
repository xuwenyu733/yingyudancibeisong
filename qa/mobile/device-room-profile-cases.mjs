import test from 'node:test';
import assert from 'node:assert/strict';
import { createProfile } from '../../pet-house/source-connected/profile.mjs';
import { openAndroidProfile } from '../../tools/device-trial/mobile/profile-storage.mjs';

const picture = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const first = 'local-11111111-1111-4111-8111-111111111111';
const second = 'local-22222222-2222-4222-8222-222222222222';
const profileKey = first + '-profile-v1';
function fixture() {
  const web = new Map(), records = new Map();
  const storage = {
    getItem: key => web.get(key) ?? null,
    setItem: (key, value) => { web.set(key, value); },
    removeItem: key => { web.delete(key); }
  };
  const vault = {
    read: key => records.get(key) ?? '',
    write(key, expected, content) {
      if (expected !== Number(this.read(key).split('\n')[0])) return false;
      records.set(key, (expected + 1) + '\n' + content);
      return true;
    }
  };
  function open(storageKey = first) {
    const { adapter } = openAndroidProfile({ storage, storageKey }, vault);
    const profile = createProfile({ storageAdapter:adapter, storageKey:storageKey+'-profile-v1' });
    return { adapter, profile };
  }
  return { storage, web, records, vault, open };
}

test('APK reads the previous profile and restores a saved or cleared picture after immediate app termination', () => {
  const { storage, web, records, open } = fixture();
  const legacy = createProfile({storageAdapter:storage, storageKey:profileKey});
  legacy.setName('小李');
  const before = web.get(profileKey);
  assert.equal(open().profile.getState().name, '小李');
  assert.equal(records.size, 0);
  assert(open().profile.setAvatar(picture).ok);
  web.set(profileKey, before); // process stopped before the WebView committed anything
  const next = open();
  assert.equal(next.profile.getState().avatar, picture);
  assert.equal(next.profile.getState().name, '小李');
  assert(next.profile.setAvatar(null).ok);
  assert.equal(open().profile.getState().avatar, null);
  assert.equal(open().profile.getState().name, '小李');
});

test('APK separates children and keeps a stale editor or failed native write from replacing a picture', () => {
  const { open, vault } = fixture();
  const stale = open();
  assert(open().profile.setAvatar(picture).ok);
  assert.equal(open(second).profile.getState().avatar, null);
  assert(open(second).profile.setName('乙').ok);
  assert.equal(stale.profile.setName('旧名字').ok, false);
  vault.write = () => false;
  assert.equal(open().profile.setAvatar(null).ok, false);
  assert.equal(open().profile.getState().avatar, picture);
  assert.equal(open().profile.getState().name, '');
  assert.equal(open(second).profile.getState().name, '乙');
});

test('APK profile storage refuses corrupted data, handles rollback and leaves room storage untouched', () => {
  const { open, vault, storage } = fixture();
  const { adapter } = open();
  const layout = first + '-estate-v1';
  adapter.setItem(layout, 'room');
  assert.equal(storage.getItem(layout), 'room');
  adapter.removeItem(profileKey);
  storage.setItem(profileKey, 'outdated');
  assert.equal(open().adapter.getItem(profileKey), null);
  assert.equal(open().adapter.getItem(layout), 'room');
  assert.throws(()=>open('local-invalid'), /本机小屋档案/);
  vault.read = () => '!';
  assert.throws(()=>open(), /原档案已保留/);
  assert.equal(storage.getItem(profileKey), 'outdated');
});
