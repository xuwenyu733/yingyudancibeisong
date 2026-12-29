// Keep released trial snapshots aligned with the additive server migrations.
// A non-additive migration requires an explicit conversion and a new fixture.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
function snapshotPlan(api){
  const root=path.join(api,'prisma/migrations');
  const names=fs.readdirSync(root).filter(name=>/^\d{12}_/.test(name)&&name>='202612150001').sort();
  const migrations=names.map(version=>{
    const sql=fs.readFileSync(path.join(root,version,'migration.sql'),'utf8');
    const statements=sql.replace(/^\s*--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean);
    for(const s of statements){
      if(!/^(?:ALTER TABLE "\w+" ADD COLUMN "|CREATE (?:UNIQUE )?(?:TABLE|INDEX) "|UPDATE "ReviewState" SET ")/.test(s))throw Error('Offline migration must be reviewed: '+version);
    }
    return {version,statements};
  });
  const digest=createHash('sha256').update(JSON.stringify(migrations));
  for(const file of ['data/pep-catalog.js','data/pep-v1.json','data/seed.js'])digest.update(fs.readFileSync(path.join(api,'dist',file)));
  return {migrations,catalog:digest.digest('hex')};
}
module.exports=snapshotPlan;
