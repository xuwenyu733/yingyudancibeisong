import {createHash} from 'crypto';
import {BadRequestException} from '@nestjs/common';
import {nicknameIssue} from './nickname';

type WordKey = { id:string; spelling:string; meaning:string };
type Profile = { id:string; nickname:string; grade:number; textbookId:string|null; newWordsPerDay:number; paceWithReviews:boolean; reviewLimitPerDay?:number };
type Progress = { word:WordKey; box:number; createdAt:Date; nextReviewAt:Date };
const width = 14; // 8-byte content key, memory box, pending errors, first day and due day.
const maxWords = 5100; // Fits a whole current library within the existing 100 KiB request limit.
const day = 86400000;
const shanghai = 8*3600000;
const serialDay = (d:Date)=>Math.floor((d.getTime()+shanghai)/day);
const dateOf = (n:number)=>new Date(n*day-shanghai);
const sha = (value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const keyFor=(word:WordKey)=>sha([word.id,word.spelling,word.meaning]).slice(0,16);

export function makeOfflineArchive(child:Profile, progress:Progress[], wrongs:{wordId:string;wrongCount:number}[]) {
  if(!child.textbookId || !/^[\w.-]{1,128}$/.test(child.textbookId))throw new BadRequestException('请先选择可用词书再导出，原设备记录已保留。');
  if(nicknameIssue(child.nickname))throw new BadRequestException('请先改用 1–12 字的普通昵称再导出。');
  if(progress.length>maxWords)throw new BadRequestException('这份档案超过当前迁移容量，原进度已保留。');
  const mistakes = new Map(wrongs.map(w=>[w.wordId,w.wrongCount]));
  const bytes=Buffer.alloc(progress.length*width);
  progress.forEach((row,i)=>{
    const start=i*width;
    bytes.write(keyFor(row.word),start,8,'hex');
    bytes[start+8]=row.box;
    bytes[start+9]=Math.min(255,mistakes.get(row.word.id)||0);
    bytes.writeUInt16BE(serialDay(row.createdAt),start+10);
    bytes.writeUInt16BE(serialDay(row.nextReviewAt),start+12);
  });
  // Unchanged families retain the original wire format and receipt identity.
  const limit=child.reviewLimitPerDay??40;
  if(!Number.isInteger(limit)||limit<0||limit>40)invalid();
  const data={
    format:limit===40?'wordquest.review.v1':'wordquest.review.v2',source:sha(['trial-archive',child.id]),nickname:child.nickname,
    grade:child.grade,textbookId:child.textbookId,newWordsPerDay:child.newWordsPerDay,
    paceWithReviews:child.paceWithReviews,...(limit===40?{}:{reviewLimitPerDay:limit}),count:progress.length,words:bytes.toString('base64'),
  };
  return {...data,checksum:sha(data)};
}

type Archive=ReturnType<typeof makeOfflineArchive>;
function invalid():never {throw new BadRequestException('这份学习文件不完整，请从旧离线版重新导出。');}

// The checksum only detects accidental changes. Neither it nor the device is
// trusted for scores, evidence, grades, purchases, passwords or asset grants.
export function offlineArchive(raw:string):Archive {
  let f:Archive;
  try{ f=JSON.parse(raw) as Archive; }catch{return invalid();}
  const withLimit=f?.format==='wordquest.review.v2';
  if(!f||typeof f!=='object'||Object.keys(f).length!==(withLimit?11:10)||
    (!withLimit && f.format!=='wordquest.review.v1')||
    (withLimit && (typeof f.reviewLimitPerDay!=='number'||!Number.isInteger(f.reviewLimitPerDay)||f.reviewLimitPerDay<0||f.reviewLimitPerDay>40))||
    typeof f.source!=='string'||!/^[0-9a-f]{64}$/.test(f.source)||
    typeof f.nickname!=='string'||!!nicknameIssue(f.nickname)||
    !Number.isInteger(f.grade)||f.grade<1||f.grade>9||
    typeof f.textbookId!=='string'||!/^[\w.-]{1,128}$/.test(f.textbookId)||
    !Number.isInteger(f.newWordsPerDay)||f.newWordsPerDay<1||f.newWordsPerDay>30||
    typeof f.paceWithReviews!=='boolean'||!Number.isInteger(f.count)||f.count<0||f.count>maxWords||
    typeof f.words!=='string'||f.words.length!==4*Math.ceil(f.count*width/3)||
    typeof f.checksum!=='string'||!/^[0-9a-f]{64}$/.test(f.checksum))invalid();
  const {format,source,nickname,grade,textbookId,newWordsPerDay,paceWithReviews,count,words,checksum}=f;
  if(sha({format,source,nickname,grade,textbookId,newWordsPerDay,paceWithReviews,
    ...(withLimit?{reviewLimitPerDay:f.reviewLimitPerDay}:{}),count,words})!==checksum)invalid();
  return f;
}

export function offlineRows(f:Archive,library:WordKey[],now=new Date()){
  const bytes=Buffer.from(f.words,'base64');
  if(bytes.length!==f.count*width||bytes.toString('base64')!==f.words)invalid();
  const index=new Map<string,string>();
  for(const word of library){
    const key=keyFor(word);
    if(index.has(key))invalid();
    index.set(key,word.id);
  }
  const today=serialDay(now);
  return Array.from({length:f.count},(_,i)=>{
    const start=i*width;
    const key=bytes.toString('hex',start,start+8);
    const wordId=index.get(key);
    if(!wordId)throw new BadRequestException('有单词与当前教材不匹配或重复，未导入。请保留旧版档案。');
    index.delete(key);
    const box=bytes[start+8],wrongCount=bytes[start+9];
    const first=bytes.readUInt16BE(start+10),due=bytes.readUInt16BE(start+12);
    if(box<1||box>7||first<18262||first>today||due<first||due>today+60)invalid();
    // Legacy dates have no clock. Never claim a full retention interval early.
    return {wordId,box,wrongCount,createdAt:new Date(Math.min(+now,+dateOf(first+1)-1)),nextReviewAt:dateOf(due)};
  });
}
