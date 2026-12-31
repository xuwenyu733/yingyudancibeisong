import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { ParentUser } from '../domain/types';
import { shanghaiDate } from '../common/day';
import { currentCatalogId } from '../data/pep-catalog';
import type { StudyCheckpointDto } from './dto/study-checkpoint.dto';
import { readSavedCheckpoint, readStoredResult } from './saved-practice';
import { assertPrefix, changed, checkpointPaper, validateCheckpoint } from './checkpoint-state';

const visible = {sessionId:true,version:true,route:true,editId:true,updatedAt:true,finishedAt:true} as const;
function scope(parent:ParentUser) {
  if (!parent.deviceId || !parent.currentChildId) throw new ForbiddenException('请先登录家庭账号并选好孩子。');
  return {childId:parent.currentChildId, child:{parentId:parent.id}};
}
const missing = () => new NotFoundException('没有找到这个孩子的练习。');

@Injectable()
export class ContinuityService {
  constructor(private db:PrismaService) {}

  async list(parent: ParentUser) {
    const session = scope(parent);
    // A parent may change the syllabus or goal on another device without
    // completing any lesson. Share just the plan fields, not the child profile.
    const [open, recent, plan] = await Promise.all([
      this.db.studyCheckpoint.findMany({
        where:{session,finishedAt:null},select:visible,orderBy:[{updatedAt:'desc'},{sessionId:'asc'}],
      }),
      this.db.studyCheckpoint.findMany({
        where:{session,finishedAt:{not:null}},select:visible,orderBy:[{finishedAt:'desc'},{sessionId:'asc'}],take:8,
      }),
      this.db.child.findFirst({
        where: { id: session.childId, parentId: parent.id },
        select: { textbookId: true, newWordsPerDay: true, paceWithReviews: true, reviewLimitPerDay:true },
      }),
    ]);
    if (!plan) throw missing();
    return { childId:parent.currentChildId, open, openCount:open.length, recent, plan: { ...plan, textbookId: currentCatalogId(plan.textbookId) } };
  }

  async detail(parent:ParentUser, id:string) {
    const row=await this.db.studyCheckpoint.findFirst({
      where:{sessionId:id,session:scope(parent)},
      include:{session:{select:{childId:true, child:{select:{grade:true,reviewLimitPerDay:true}}, mode:true,questions:true,result:true}}},
    });
    if (!row) throw missing();
    const {session} = row;
    const paper=checkpointPaper(session);
    const reviews=paper.words.filter(w=>(w as {queueKind?:string}).queueKind==='review').length;
    const used=reviews && !paper.assessmentDays && !paper.unitTest ? await this.db.studyAttempt.count({where:{
      childId:session.childId,day:shanghaiDate(),review:true,diagnosticOnly:false,
    }}) : 0;
    const creditableReviews=reviews?Math.min(reviews,Math.max(0,(session.child.reviewLimitPerDay??40)-used)):undefined;
    const choicePool = paper.words.every(w=>['tiles','dictation'].includes((w as {exercise?:string}).exercise||''))|| paper.assessmentDays || paper.unitTest || session.result || paper.words.length>=8 ||
      new Set(paper.words.map(w=>w.unitId)).size>6 ? undefined : await this.db.word.findMany({
        where:{unitId:{in:[...new Set(paper.words.map(w=>w.unitId))]},retired:false},
        orderBy:[{sortOrder:'asc'},{id:'asc'}],take:48,select:{unitId:true,spelling:true,meaning:true},
      });
    return {
      childId:session.childId,sessionId:id,version:row.version,route:row.route,editId:row.editId,
      updatedAt:row.updatedAt,finishedAt:row.finishedAt,
      packet:{...paper,grade:session.child.grade,choicePool,creditableReviews},
      state:readSavedCheckpoint(row.state, !!row.finishedAt),
      result:row.finishedAt && session.result ? readStoredResult(session.result) : undefined,
    };
  }

  async save(parent:ParentUser,dto:StudyCheckpointDto) {
    const owner=scope(parent);
    const session=await this.db.practiceSession.findFirst({where:{id:dto.sessionId,...owner},include:{checkpoint:true}});
    if (!session) throw missing();
    const previous=session.checkpoint;
    if (session.result || session.answerHash || previous?.finishedAt) changed();
    const data=validateCheckpoint(dto,session);
    const state=JSON.stringify(data);
    const {route,sessionId,editId,version}=dto;
    if (previous?.editId===editId && previous.state===state && previous.route===route) {
      return {sessionId,version:previous.version,updatedAt:previous.updatedAt};
    }
    if ((previous?.version ?? 0)!==version || previous && previous.route!==route) changed();
    if (previous) assertPrefix(previous,data.answers,data.cursor);
    const updatedAt=new Date();
    if (!previous) {
      // The unique sessionId also arbitrates the first edit racing a final submission.
      try {
        await this.db.studyCheckpoint.create({data:{sessionId,editId,route,version:1,state,updatedAt}});
      } catch (error) {
        if ((error as {code?:string}).code==='P2002') changed();
        throw error;
      }
    } else {
      const update=await this.db.studyCheckpoint.updateMany({
        where:{sessionId,version,finishedAt:null,session:{...owner,result:null,answerHash:null}},
        data:{state,updatedAt,editId,version:{increment:1}},
      });
      if (!update.count) changed();
    }
    return {sessionId,version:version+1,updatedAt};
  }
}
