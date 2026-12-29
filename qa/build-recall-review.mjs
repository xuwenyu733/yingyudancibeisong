// Build a local, searchable ledger from the same public word projection used by study sessions.
// No student database, answers or device data are read. Run after the learning API build.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { spellingRecall } from '../packages/learning-core/spelling-recall.ts';
import { phraseRecall } from '../packages/learning-core/phrase-recall.ts';

const require=createRequire(import.meta.url);
const {pepBooks,pepUnits,pepWords}=require('../backend-English/dist/data/pep-catalog.js');
const {toPublicWord}=require('../backend-English/dist/common/word.js');
const units=new Map(pepUnits.map(unit=>[unit.id,unit]));
const books=new Map(pepBooks.map(book=>[book.id,book]));
const spellings=new Map(),phrases=new Map(),skips=[];
const spellingLabel=s=>({' ':'空格',"'":'撇号', '-':'连字符'}[s]||s);
const categories=new Map();
function add(group,key,record,source){
  if(!group.has(key)){
    group.set(key,{...record,links:[]});
    categories.set(record.kind,(categories.get(record.kind)||0)+1);
  }
  group.get(key).links.push(source);
}

for(const raw of pepWords){
  const word=toPublicWord(raw),unit=units.get(raw.unitId),book=books.get(unit.textbookId);
  assert.ok(book?.name && word.spelling && word.meaning && word.example,word.id);
  const link={id:word.id,book:book.name,unit:unit.title,word:word.spelling,meaning:word.meaning};
  const letters=spellingRecall(word);
  if(letters){
    const {before,missing,after,tip,kind,options}=letters;
    assert.equal(before+missing+after,word.spelling);
    assert.equal(options.filter(c=>c===missing).length,1);
    add(spellings,word.spelling,{
      family:'补全拼写',kind,task:before+'＿'+after,options:options.map(spellingLabel),
      target:word.spelling,correct:[options.indexOf(missing)],hint:word.meaning,change:tip,
    },link);
  }else skips.push({...link,reason:'保留完整拼写，跳过单字母或特殊格式'});
  const phrase=phraseRecall(word);
  if(phrase){
    const {pieces,sentence,order,hint,kind}=phrase;
    assert.equal(pieces.join(' '),sentence.replace(/[.!?]$/,''));
    assert.notEqual(order.map(i=>pieces[i]).join(' '),pieces.join(' '));
    assert.equal(order.length,pieces.length);
    const options=order.map(i=>pieces[i]);
    const at=options.findIndex((part,i)=>part!==pieces[i]);
    add(phrases,sentence,{
      family:'还原例句',kind,task:options.join('  /  '),options,correct:pieces.map((_,i)=>order.indexOf(i)),
      target:sentence,hint,change:'对照原句，第 '+(at+1)+' 处放「'+pieces[at]+'」。按「'+pieces.join(' / ')+'」还原。'
    },link);
  }else skips.push({...link,reason:'例句不适合切分，保留原句朗读'});
}

const rows=[...spellings.values(),...phrases.values()].map((row,i)=>({id:i+1,...row}));
const coverage=rows.reduce((sum,row)=>sum+row.links.length,0);
assert.equal(coverage+skips.length,pepWords.length*2);
assert.ok(rows.length>=5000);
for(const r of rows){
  assert.equal(new Set(r.correct).size,r.correct.length);
  assert.ok(r.correct.every(i=>i>=0 && i<r.options.length));
  assert.ok(r.hint && r.change && r.target && r.task);
}
const stats={books:books.size,units:units.size,entries:pepWords.length,spellings:spellings.size,phrases:phrases.size,
  unique:rows.length,placements:coverage,skipped:skips.length,byKind:Object.fromEntries(categories)};
console.log(JSON.stringify(stats,null,2));
const output=process.argv[2];
if(output && output!=='--check'){
  const dir=resolve(output);
  mkdirSync(dir,{recursive:true});
  const payload=JSON.stringify({stats,rows,skips}).replaceAll('<','\\u003c');
  const html=readFileSync(new URL('recall-review.html',import.meta.url),'utf8').replace('%%CATALOG%%',()=>payload);
  writeFileSync(join(dir,'逐词优化与试做.html'),html);
  const cell=value=>{
    const s=String(value);
    return '"'+(/^\s*[=+@-]/.test(s)?"'":'')+s.replaceAll('"','""')+'"';
  };
  const csv=(name,data)=>writeFileSync(join(dir,name),'\ufeff'+data.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n');
  csv('逐项清单.csv',[['编号','类型','练习重点','首个出处','单元','词条','词义','改前','新增题面','候选片段','核对原文','反馈与练习目标','全部关联词条'],
    ...rows.map(r=>[r.id,r.family,r.kind,r.links[0].book,r.links[0].unit,r.links[0].word,r.links[0].meaning,
      r.family==='补全拼写'?'无此词的局部拼写选练':'原句可听读，无法重排',r.task,r.options.join(' / '),r.target,r.change,r.links.map(l=>l.id).join(' ')])]);
  csv('不出选练的项目.csv',[['词条编号','教材','单元','单词','词义','原因'],...skips.map(r=>[r.id,r.book,r.unit,r.word,r.meaning,r.reason])]);
}
