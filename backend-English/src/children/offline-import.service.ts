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
import {offlineArchive,offlineRows} from './offline-archive';

export class OfflineImportDto extends FamilyLoginDto {
  @IsString()
  @Length(120,98000)
  archive!:string;
}

@Injectable()
export class OfflineImportService {
  constructor(private readonly db:PrismaService,private readonly auth:AuthService){}

  async import(parent:ParentUser,dto:OfflineImportDto,address:string){
    if(!parent.deviceId)throw new ForbiddenException('请先登录家庭账号。');
    await this.auth.verifyFamilyCredentials(parent,dto,address);
    const f=offlineArchive(dto.archive);
    const hash=createHash('sha256').update(JSON.stringify(['private-offline-child',parent.id,f.source])).digest('hex');
    const id=[hash.slice(0,8),hash.slice(8,12),'5'+hash.slice(13,16),'8'+hash.slice(17,20),hash.slice(20,32)].join('-');
    const result=(replayed:boolean)=>({childId:id,replayed,count:f.count});
    const already=async()=>{
      const current=await this.db.child.findUnique({where:{id},select:{parentId:true,creationRequestFingerprint:true}});
      if(!current)return false;
      if(current.parentId!==parent.id||current.creationRequestFingerprint!==f.checksum)
        throw new ConflictException('这份离线档案以前已迁入。为保留两边的新记录，没有覆盖当前进度。');
      return true;
    };
    if(await already())return result(true);
    const textbookId=currentCatalogId(f.textbookId);
    if(!textbookId)throw new BadRequestException('当前词书不可用，请先检查教材版本。');
    const library=f.count?await this.db.word.findMany({where:{retired:false},select:{id:true,spelling:true,meaning:true}}):[];
    const rows=offlineRows(f,library);
    // No existing child, selection, award, self-test result or room is edited.
    // The child and all its word rows appear atomically, even after a retry.
    try{
      await this.db.$transaction(async tx=>{
        const device=await tx.familyDevice.findFirst({where:{id:parent.deviceId,revokedAt:null,
          parentId:parent.id,revision:parent.authRevision,expiresAt:{gt:new Date()},parent:{authRevision:parent.authRevision}}});
        if(!device)throw new ForbiddenException('登录已变化，请重新登录。');
        const book=await tx.textbook.findFirst({where:{id:textbookId,grade:f.grade}});
        if(!book)throw new BadRequestException('教材版本或年级不匹配，未导入。');
        await tx.child.create({data:{id,parentId:parent.id,nickname:f.nickname.trim(),grade:f.grade,textbookId,
          newWordsPerDay:f.newWordsPerDay,paceWithReviews:f.paceWithReviews,creationRequestFingerprint:f.checksum}});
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
          await tx.reviewState.createMany({data:block.map(({wordId,box,createdAt,nextReviewAt})=>({
            childId:id,wordId,box,createdAt,nextReviewAt,intervalDays:REVIEW_GAPS[box-1],exposureUnknown:true,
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
