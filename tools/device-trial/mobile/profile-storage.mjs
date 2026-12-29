// Android WebView may acknowledge localStorage before the write survives process death.
// Use the same private, versioned store as the offline lessons and album, per child.
// Other room data stays in its existing storage. Web and iOS keep the browser adapter.
export function openAndroidProfile({ storage, storageKey }, vault) {
  const owner = /^local-([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/.exec(storageKey);
  if (!owner || !storage || !vault?.read || !vault?.write) {
    throw Error('无法打开本机小屋档案，请重新进入。');
  }
  const key = storageKey + '-profile-v1';
  const slot = 'profile-' + owner[1];
  const snapshot = vault.read(slot);
  let revision = 0, current;
  if (snapshot === '') {
    // Import the previous WebView profile on its first successful edit.
    current = storage.getItem(key);
  } else {
    const header = typeof snapshot === 'string' && /^([1-9]\d*)\n/.exec(snapshot);
    if (!header || !Number.isSafeInteger(Number(header[1])) || snapshot.length <= header[0].length) {
      throw Error('个人主页暂时无法读取，原档案已保留，请重新进入。');
    }
    revision = Number(header[1]);
    const raw = snapshot.slice(header[0].length);
    current = raw === 'null' ? null : raw;
  }
  function commit(value) {
    const previous=current;
    // Use a tombstone on rollback/removal so old web data can never revive a deleted picture.
    if (!vault.write(slot, revision, value ?? 'null')) {
      throw Error('个人主页没有保存，请检查手机的剩余空间或重新进入。');
    }
    const verified=vault.read(slot);
    if(verified!==(revision+1)+'\n'+(value??'null')) {
      throw Error('个人主页尚未核对成功，原头像已保留，请重新进入。');
    }
    revision++;
    current = value;
    // Avoid keeping an obsolete private image after upgrading from an earlier trial.
    try {
      if (previous != null && storage.getItem(key)===previous) storage.removeItem(key);
    } catch { /* The native copy is authoritative. */ }
  }
  const adapter = {
    getItem(name) { return name === key ? current : storage.getItem(name); },
    setItem(name, value) { return name === key ? commit(String(value)) : storage.setItem(name, value); },
    removeItem(name) { return name === key ? commit(null) : storage.removeItem(name); }
  };
  return { adapter, async flush() {}, dispose() {} };
}
