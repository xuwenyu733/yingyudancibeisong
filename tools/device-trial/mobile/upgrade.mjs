// All mutations run in a private in-memory copy. Persistence is the caller's
// compare-and-swap operation; the last valid snapshot is kept separately.
function query(db,sql){return db.exec(sql)[0]?.values || []}
function columns(db,name){return query(db,'PRAGMA table_info("'+name+'")').map(row=>row[1])}
function has(db,name){return query(db,"SELECT name FROM sqlite_master WHERE name='"+name+"'").length>0}
function assertSafe(db) {
  if(query(db,'PRAGMA quick_check')[0]?.[0]!=='ok' || query(db,'PRAGMA foreign_key_check').length)throw Error('Storage check failed');
}
export function needsSnapshotUpgrade(db,plan){
  assertSafe(db);
  if(!has(db,'_TrialSnapshot'))return true;
  const [[version,catalog]]=query(db,'SELECT version,catalog FROM _TrialSnapshot');
  if(version>plan.migrations.at(-1).version)throw Error('Newer app required');
  return version!==plan.migrations.at(-1).version||catalog!==plan.catalog;
}
export function upgradeSnapshot(db,seed,plan){
  assertSafe(db);
  db.run('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;');
  try{
    const prior=has(db,'_TrialSnapshot')?query(db,'SELECT version FROM _TrialSnapshot')[0]?.[0]:'';
    if(prior>plan.migrations.at(-1).version)throw Error('Newer app required');
    for(const step of plan.migrations){
      if(step.version<=prior)continue;
      let changed=false;
      for(const sql of step.statements){
        const add=sql.match(/^ALTER TABLE "(\w+)" ADD COLUMN "(\w+)"/);
        const create=sql.match(/^CREATE (?:UNIQUE )?(?:TABLE|INDEX) "(\w+)"/);
        if(add&&columns(db,add[1]).includes(add[2]))continue;
        if(create&&has(db,create[1]))continue;
        if(!add&&!create&&(!changed||!sql.startsWith('UPDATE "ReviewState" SET "')))continue;
        db.run(sql); changed=true;
      }
    }
    for(const [name] of query(seed,"SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\_prisma%'")){
      if(!/^\w+$/.test(name) || name==='_prisma_migrations')continue;
      const loaded=columns(db,name);
      if(columns(seed,name).some(c=>!loaded.includes(c)))throw Error('Incompatible snapshot: '+name);
    }
    // Data in these tables is distributed content. Accounts, receipts, wallets,
    // drafts and user-selected books are never replaced by the blank package.
    const before=query(db,'SELECT id,unitId,spelling,meaning,phonetic,example,retired FROM Word');
    const incoming=query(seed,'SELECT id,unitId,spelling,meaning,phonetic,example,retired FROM Word');
    const byKey=new Map(incoming.map(row=>[row[0],row]));
    for(const [id,unit,spelling,meaning,,,retired]of before){
      if(retired)continue;
      const next=byKey.get(id);
      if(!next){db.run('UPDATE Word SET retired=1 WHERE id=?',[id]);continue}
      if(next[1]!==unit||next[2]!==spelling||next[3]!==meaning){
        // Keep reference histories linked to the old sense, never claim
        // mastery for a different word assigned to the same teaching slot.
        const legacy='prior-'+globalThis.crypto.randomUUID();
        db.run('UPDATE Word SET id=?, retired=1 WHERE id=?',[legacy,id]);
      }
    }
    for(const table of ['Textbook','Unit','Word','ShopItem','DailyTaskDef']){
      const fields=columns(seed,table);
      if(!fields.every(k=>/^\w+$/.test(k)))throw Error('Unsupported catalogue fields');
      const names=fields.map(k=>'"'+k+'"').join(',');
      const updates=fields.filter(k=>k!=='id').map(k=>'"'+k+'"=excluded."'+k+'"').join(',');
      const sql='INSERT INTO "'+table+'" ('+names+') VALUES ('+fields.map(()=>'?').join(',')+') ON CONFLICT(id) DO UPDATE SET '+updates;
      const insert=db.prepare(sql);
      try {for(const row of query(seed,'SELECT '+names+' FROM "'+table+'"'))insert.run(row)}
      finally{insert.free()}
    }
    db.run('CREATE TABLE IF NOT EXISTS _TrialSnapshot(version TEXT NOT NULL, catalog TEXT NOT NULL); DELETE FROM _TrialSnapshot;');
    db.run('INSERT INTO _TrialSnapshot VALUES (?,?)',[plan.migrations.at(-1).version,plan.catalog]);
    assertSafe(db);
    db.run('COMMIT');
  }catch(error){db.run('ROLLBACK');throw error}
}
