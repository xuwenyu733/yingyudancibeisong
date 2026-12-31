import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import {createHash} from 'crypto';
import {Prisma} from '@prisma/client';
import {Length,IsString} from 'class-validator';
import {AuthService} from '../auth/auth.service';
import {FamilyLoginDto} from '../auth/dto/family-login.dto';
import {currentCatalogId} from '../data/pep-catalog';
import {ParentUser} from '../domain/types';
import {PrismaService} from '../prisma/prisma.service';
import {REVIEW_GAPS} from '../study/srs';
import {pepWords} from '../data/pep-catalog';
import {offlineArchive,offlineRows,keyFor} from './offline-archive';

export class OfflineImportDto extends FamilyLoginDto {
  @IsString()
  @Length(120,98000)
  archive!:string;
}

// Resolve standard curriculum IDs before reading the database. Changed or custom
// words use a paged fallback. Always validate against live non-retired rows.
const catalog=new Map(pepWords.map(w=>[keyFor(w),w.id]));
const archiveId=(hash:string)=>[hash.slice(0,8),hash.slice(8,12),'5'+hash.slice(13,16),'8'+hash.slice(17,20),hash.slice(20,32)].join('-');
@Injectable()
export class OfflineImportService {
  constructor(private readonly db:PrismaService,private readonly auth:AuthService){}

  async import(parent:ParentUser,dto:OfflineImportDto,address:string){
    if(!parent.deviceId)throw new ForbiddenException('请先登录家庭账号。');
    await this.auth.verifyFamilyCredentials(parent,dto,address);
    const f=offlineArchive(dto.archive);
    const hash=createHash('sha256').update(JSON.stringify(['private-offline-child',parent.id,f.source])).digest('hex');
    let id=archiveId(hash);
    // A deleted archive is a separate lifecycle on explicit migration.
    while(await this.db.childRemoval.findFirst({where:{parentId:parent.id,id}})) {
      id=archiveId(createHash('sha256').update('archive-generation:'+id).digest('hex'));
    }
    const result=(replayed:boolean)=>({childId:id,replayed,count:f.count});
    const already=async()=>{
      const current=await this.db.child.findUnique({where:{id},select:{parentId:true,creationRequestFingerprint:true,newWordsPerDay:true,grade:true,reviewLimitPerDay:true,_count:{select:{reviewStates:true}}}});
      if(!current)return false;
      if(current.parentId!==parent.id)throw new ConflictException('档案已变化，请重新核对。');
      if(current.creationRequestFingerprint!==f.checksum)throw new ConflictException(
        '这份离线档案以前已迁入。为保留两边的新记录，没有覆盖当前进度。现档 '+current.grade+' 年级、'+current._count.reviewStates+' 词、每天 '+current.newWordsPerDay+
        ' 个新词、复习上限 '+current.reviewLimitPerDay+' 题。文件 '+f.grade+' 年级、'+f.count+' 词、每天 '+f.newWordsPerDay+
        ' 个新词、复习上限 '+(f.reviewLimitPerDay??40)+' 题。相同数量也可能有不同的复习日期或错词，请先保留文件。');
      return true;
    };
    if(await already())return result(true);
    const textbookId=currentCatalogId(f.textbookId);
    if(!textbookId)throw new BadRequestException('当前词书不可用，请先检查教材版本。');
    const raw=Buffer.from(f.words,'base64');
    const keys=Array.from({length:f.count},(_,i)=>raw.toString('hex',i*14,i*14+8));
    const select={id:true,spelling:true,meaning:true};
    const ids=keys.map(k=>catalog.get(k)).filter((k):k is string=>!!k);
    const library:{id:string;spelling:string;meaning:string}[]=[];
    if(ids.length===keys.length) {
      for(let i=0;i<ids.length;i+=400) library.push(...await this.db.word.findMany({where:{id:{in:ids.slice(i,i+400)},retired:false},select}));
    } else {
      const wanted=new Set(keys);
      for(let skip=0;wanted.size;skip+=400) {
        const page=await this.db.word.findMany({where:{retired:false},orderBy:{id:'asc'},select,skip,take:400});
        for(const word of page)if(wanted.delete(keyFor(word)))library.push(word);
        if(page.length<400)break;
      }
    }
    const rows=offlineRows(f,library);
    // No existing child, selection, award, self-test result or room is edited.
    // The child and all its word rows appear atomically, even after a retry.
    try{
      await this.db.$transaction(async tx=>{
        const device=await tx.familyDevice.findFirst({where:{id:parent.deviceId,revokedAt:null,
          parentId:parent.id,revision:parent.authRevision,expiresAt:{gt:new Date()},parent:{authRevision:parent.authRevision}}});
        if(!device)throw new ForbiddenException('登录已变化，请重新登录。');
        if(await tx.familyCredential.findFirst({where:{parentId:parent.id,erasureScope:'family'}}))
          throw new ConflictException('家庭注销中，暂时不能导入档案。');
        if(await tx.childRemoval.findUnique({where:{id}}))throw new ConflictException('旧档案已删除，请核对后重新选择文件。');
        const book=await tx.textbook.findFirst({where:{id:textbookId,grade:f.grade}});
        if(!book)throw new BadRequestException('教材版本或年级不匹配，未导入。');
        await tx.child.create({data:{id,parentId:parent.id,nickname:f.nickname.trim(),grade:f.grade,textbookId,
          archiveSource:f.source,newWordsPerDay:f.newWordsPerDay,paceWithReviews:f.paceWithReviews,
          reviewLimitPerDay:f.reviewLimitPerDay??40,creationRequestFingerprint:f.checksum}});
        // A new family can start from its old device. A different child
        // selected or created concurrently must keep its selection.
        if(!parent.currentChildId) {
          await tx.parent.updateMany({
            where:{id:parent.id,currentChildId:null,authRevision:parent.authRevision},
            data:{currentChildId:id},
          });
        }
        for(let i=0;i<rows.length;i+=200){
          const block=rows.slice(i,i+200);
          await tx.reviewState.createMany({data:block.map(({wordId,box,createdAt,nextReviewAt,wrongCount})=>({
            childId:id,wordId,box,createdAt,nextReviewAt,
            intervalDays:Math.min(REVIEW_GAPS[box-1],Math.max(1,Math.ceil((+nextReviewAt-+createdAt)/86400000))),
            exposureUnknown:true,fromArchive:true,lapses:Math.min(4,wrongCount),
          }))});
          const errors=block.filter(row=>row.wrongCount).map(({wordId,wrongCount})=>({childId:id,wordId,wrongCount}));
          if(errors.length)await tx.wrongWord.createMany({data:errors});
        }
      },{timeout:15000});
    }catch(error){
      if(error instanceof Prisma.PrismaClientKnownRequestError && error.code==='P2002' && await already())return result(true);
      throw error;
    }
    return result(false);
  }
}
