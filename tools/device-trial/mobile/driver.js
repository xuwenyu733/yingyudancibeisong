// Thin interface between the project's generated Prisma client and the local SQLite runtime.
let db, columns;
// The mobile database is already open on this worker. Prisma raw queries
// serialize parameters through SharedArrayBuffer, unavailable in ordinary
// WebViews. Use the same SQL templates and bind every value separately.
export function ledgerReader(){
 return (parts,...values)=>{
   const statement=db.prepare(parts.join('?'));
   try {
     statement.bind(values);
     const rows=[];
     while(statement.step()) rows.push({id:statement.get()[0]});
     return rows;
   } finally { statement.free(); }
 };
}
export function setDatabase(database) {
 db=database;
 db.run('PRAGMA foreign_keys=ON;');
 const cols = db.exec("SELECT m.name,p.name,p.type FROM sqlite_master m,pragma_table_info(m.name) p WHERE m.type='table' AND p.type<>''")[0].values;
 columns=new Map(cols.map(([t,n,type])=>[n,type]));
}
function asError(e){
 const m=/^(UNIQUE|NOT NULL|FOREIGN KEY|CHECK) constraint failed/.exec(e.message);
 e.code = m?'SQLITE_CONSTRAINT_'+m[1].replace('NOT NULL','NOTNULL').replace('FOREIGN KEY','FOREIGNKEY'):'SQLITE_ERROR'; return e;
}
export default class LocalConnection {
 defaultSafeIntegers(){}
 exec(query){return db.exec(query);}
 close(){}
 prepare(text) {
    let s; try { s=db.prepare(text); } catch(e){throw asError(e)}
    const names=s.getColumnNames();
    return {
     reader:names.length>0,
     bind(args) {try { s.bind(args.map(x=>typeof x==='bigint'?Number(x):x));return this; }catch(e){s.free();throw asError(e)}},
     run() {try {while(s.step()){};return {changes:db.getRowsModified()}} catch(e){throw asError(e)} finally{s.free()}},
     columns(){return names.map(name=>({name,type:name==='assisted'?(/RoomContextEvidence/.test(text)?'INTEGER':'BOOLEAN'):columns.get(name)??null}))},
     raw(){return this;},
     all(){try{const rows=[];while(s.step()) rows.push(s.get());return rows;}catch(e){throw asError(e)} finally{s.free()}}
    };
 }
}
