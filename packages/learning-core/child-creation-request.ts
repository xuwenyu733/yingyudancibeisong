interface ChildForm {
  nickname: string;
  grade: number;
  textbookId?: string;
  newWordsPerDay?: number;
  paceWithReviews?: boolean;
}

type StoredAttempt = { checksum: string; requestId: string };

export function createChildRequestTracker(storage: {
  read(key: string): string | null;
  write(key: string, value: string): void;
  remove(key: string): void;
}) {
  let memory: { key: string; attempt: StoredAttempt } | undefined;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  function load(key: string): StoredAttempt | undefined {
    if (memory?.key === key) return memory.attempt;
    try {
      const attempt = JSON.parse(storage.read(key) || 'null') as StoredAttempt | null;
      if (attempt && typeof attempt.checksum === 'string' && uuid.test(attempt.requestId)) return attempt;
    } catch { /* No locally stored attempt can be read. */ }
  }

  function checksum(form: ChildForm) {
    const fields: unknown[] = [form.nickname.trim(), form.grade, form.textbookId || '', form.newWordsPerDay ?? 10];
    if (form.paceWithReviews !== undefined) fields.push(form.paceWithReviews);
    const input = JSON.stringify(fields);
    let first = 2166136261;
    let second = 0x9e3779b9;
    for (let index = 0; index < input.length; index++) {
      const unit = input.charCodeAt(index);
      first = Math.imul(first ^ unit, 16777619);
      second = Math.imul(second ^ unit, 0x85ebca6b);
    }
    // This is a local lookup hint. The server validates the complete original form.
    return (first >>> 0).toString(36) + '.' + (second >>> 0).toString(36);
  }

  function createId() {
    const bytes = new Uint8Array(16);
    try {
      globalThis.crypto.getRandomValues(bytes);
    } catch {
      for (let index = 0; index < bytes.length; index++) bytes[index] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const all = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return [all.slice(0,8),all.slice(8,12),all.slice(12,16),all.slice(16,20),all.slice(20)].join('-');
  }

  return {
    start(account: string, form: ChildForm) {
      const key = account ? 'wq-create-child-v1:' + account : '';
      const fingerprint = checksum(form);
      const prior = key && load(key);
      if (prior && prior.checksum === fingerprint) return prior.requestId;
      // An upgrade may follow a lost response from before the pacing control.
      if (prior && form.paceWithReviews !== undefined && prior.checksum === checksum({ ...form, paceWithReviews: undefined })) {
        return prior.requestId;
      }
      const requestId = createId();
      if (key) {
        const attempt = { checksum: fingerprint, requestId };
        memory = { key, attempt };
        try { storage.write(key, JSON.stringify(attempt)); } catch { /* Retain the in-process retry. */ }
      }
      return requestId;
    },
    confirmed(account: string, requestId: string) {
      if (!account) return;
      const key = 'wq-create-child-v1:' + account;
      try {
        const saved = JSON.parse(storage.read(key) || 'null') as StoredAttempt | null;
        if (saved?.requestId === requestId) storage.remove(key);
      } catch { /* The same server receipt can still be replayed. */ }
      if (memory?.key === key && memory.attempt.requestId === requestId) memory = undefined;
    },
  };
}
