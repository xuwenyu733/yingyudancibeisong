// Count Unicode code points consistently in the form, API and exported archive.
// Zero-width joiners in a visible emoji sequence remain valid.
export function nicknameIssue(value: string) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return '请填写孩子昵称';
  if (Array.from(text).length > 12) return '昵称最多 12 个字，请缩短后再试。';
  if (/[<>\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(text))
    return '昵称里有不能显示的符号，请换个名字。';
  if (!/[^\s\p{Cf}\p{M}\u2800\u3164\uffa0]/u.test(text))
    return '昵称里至少要有一个看得见的字或图案。';
  return '';
}

export function nicknameInitial(name?:string){
  return (Array.from(name??'').find(letter=>!/^[\s\p{Cf}\p{M}\p{Cs}\p{Cc}\u2800\u3164\uffa0]$/u.test(letter))??'').toUpperCase();
}

export function formDefaults(read:(key:string)=>unknown,avatars:readonly {id:string}[]){
  const preference=(key:string)=>{try{return read(key)}catch{return undefined}};
  const stage=preference('wq_stage')==='junior'?'junior':'primary';
  const color=preference('wq_avatar_id');
  return {stage,avatarId:avatars.find(item=>item.id===color)?.id??avatars[0]?.id??'mint'} as const;
}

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
  const memory=new Map<string,StoredAttempt>();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  function load(key: string): StoredAttempt | undefined {
    if(memory.has(key))return memory.get(key);
    try {
      const attempt = JSON.parse(storage.read(key) || 'null') as StoredAttempt | null;
      if (attempt && typeof attempt.checksum === 'string' && uuid.test(attempt.requestId)) return attempt;
    } catch { /* No locally stored attempt can be read. */ }
    return undefined;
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
      const fingerprint=checksum(form);
    const base=account?'wq-create-child-v1:'+account:'';
    const key=base?base+':'+fingerprint:'';
    const legacyFingerprint=checksum({...form,paceWithReviews:undefined});
    const prior=key && (load(key)||load(base+':'+legacyFingerprint)||load(base));
      if (prior && prior.checksum === fingerprint) return prior.requestId;
      // An upgrade may follow a lost response from before the pacing control.
      if (prior && form.paceWithReviews !== undefined && prior.checksum === checksum({ ...form, paceWithReviews: undefined })) {
        return prior.requestId;
      }
      const requestId = createId();
      if (key) {
        const attempt = { checksum: fingerprint, requestId };
        memory.set(key,attempt);
      const index=base+':attempts';
      try {
        const old=JSON.parse(storage.read(index)||'[]');
        const ids=Array.isArray(old)?old.filter((s:unknown)=>typeof s==='string'&&/^[a-z0-9]+\.[a-z0-9]+$/.test(s)):[];
        const next=[...new Set([...ids,fingerprint])];
        for(const stale of next.slice(0,-20)){storage.remove(base+':'+stale);memory.delete(base+':'+stale)}
        storage.write(index,JSON.stringify(next.slice(-20)));
      }catch{/* Storage may be unavailable. */}
        try { storage.write(key, JSON.stringify(attempt)); } catch { /* Retain the in-process retry. */ }
      }
      return requestId;
    },
    confirmed(account: string, requestId: string) {
      if (!account) return;
      const key = 'wq-create-child-v1:' + account;
    const indexes=new Set([...memory.keys()].filter(item=>item.startsWith(key+':')));
    indexes.add(key);
    try{
      const all=JSON.parse(storage.read(key+':attempts')||'[]');
      if(Array.isArray(all))for(const s of all)if(typeof s==='string'&&/^[a-z0-9]+\.[a-z0-9]+$/.test(s))indexes.add(key+':'+s);
    }catch{/* No disk index. */}
    for (const source of indexes) {
      try{
        const saved=JSON.parse(storage.read(source)||'null');
        if(saved?.requestId===requestId)storage.remove(source);
      }catch{/* Same receipt can be replayed. */}
      if(memory.get(source)?.requestId===requestId)memory.delete(source);
    }
    },
  };
}
