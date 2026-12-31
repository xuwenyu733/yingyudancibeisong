import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { toPublicChild, ParentUser } from '../domain/types';
import { currentCatalogId } from '../data/pep-catalog';
import { LIMITS } from '../data/seed';
import { DataStore } from '../store/data.store';
import { CreateChildDto } from './dto/create-child.dto';
import { nicknameIssue } from './nickname';
import type { UpdateDailyGoalDto } from './dto/update-daily-goal.dto';
import type { UpdateChildTextbookDto } from './dto/update-child-textbook.dto';

// The installed trial sends edits directly to this service, without Nest's
// validation pipe. Never write an unreadable plan to an offline archive.
function validNewGoal(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= LIMITS.maxDaily;
}
function checkGoal(newWords: number, pacing?: boolean) {
  if (!validNewGoal(newWords) || (pacing !== undefined && typeof pacing !== 'boolean')) {
    throw new BadRequestException('请重新选择每天 1 至 30 个新词，并核对复习预留设置。');
  }
}

function childIdForRequest(parentId: string, requestId: string) {
  const bytes = createHash('sha256')
    .update(JSON.stringify(['child-creation-v1', parentId, requestId]))
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

@Injectable()
export class ChildrenService {
  constructor(private readonly store: DataStore) {}

  async list(parent: ParentUser) {
    return {
      currentChildId: parent.currentChildId,
      items: (await this.store.listChildren(parent.id)).map(toPublicChild),
    };
  }

  async create(parent: ParentUser, dto: CreateChildDto) {
    const issue=nicknameIssue(dto.nickname);
    if(issue)throw new BadRequestException(issue);
    const nickname = dto.nickname.trim();
    const newWordsPerDay = dto.newWordsPerDay ?? LIMITS.defaultDaily;
    checkGoal(newWordsPerDay, dto.paceWithReviews);
    const requestId = dto.requestId?.toLowerCase();
    const id = requestId ? childIdForRequest(parent.id, requestId) : randomUUID();
    // Match legacy retries byte for byte when no pacing preference was sent.
    const fields: unknown[] = [id, requestId, nickname, dto.grade, dto.textbookId || null, newWordsPerDay];
    const legacy = requestId && dto.paceWithReviews !== undefined
      ? createHash('sha256').update(JSON.stringify(fields)).digest('hex') : undefined;
    if (dto.paceWithReviews !== undefined) fields.push(dto.paceWithReviews);
    const fingerprint = requestId
      ? createHash('sha256').update(JSON.stringify(fields)).digest('hex')
      : undefined;
    if (fingerprint) {
      const replay = await this.replayCreation(parent.id, id, fingerprint, legacy);
      if (replay) return replay;
    }

    const textbookId = await this.resolveTextbookId(dto.grade, dto.textbookId);
    const child = {
      id,
      parentId: parent.id,
      nickname,
      grade: dto.grade,
      textbookId,
      newWordsPerDay,
      paceWithReviews: dto.paceWithReviews ?? false,
      reviewLimitPerDay: 40,
    };
    try {
      await this.store.createChildAndSelect(child, fingerprint);
    } catch (error) {
      if (fingerprint && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const replay = await this.replayCreation(parent.id, id, fingerprint, legacy);
        if (replay) return replay;
      }
      throw error;
    }
    parent.currentChildId = child.id;
    return toPublicChild(child);
  }

  private async replayCreation(parentId: string, childId: string, fingerprint: string, legacy?: string) {
    const record = await this.store.findChildCreation(childId);
    if (!record) return undefined;
    if (record.child.parentId !== parentId || (record.fingerprint !== fingerprint && (!legacy || record.fingerprint !== legacy))) {
      throw new ConflictException('同一次建档请求不能用于不同的档案信息');
    }
    return { ...toPublicChild(record.child), replayed: true, ...(record.fingerprint!==fingerprint?{checkPacing:true}:{}) };
  }

  async select(parent: ParentUser, childId: string) {
    const child = await this.store.findChild(childId);
    if (!child || child.parentId !== parent.id) {
      throw new NotFoundException('找不到这个孩子档案');
    }
    parent.currentChildId = child.id;
    await this.store.saveParent(parent);
    return {
      currentChildId: child.id,
      child: toPublicChild(child),
    };
  }

  async updateTextbook(
    parent: ParentUser,
    childId: string,
    textbookId: string,
    options: Omit<UpdateChildTextbookDto,'textbookId'> = {},
  ) {
    const child = await this.store.findChild(childId);
    if (!child || child.parentId !== parent.id) {
      throw new NotFoundException('找不到这个孩子档案');
    }
    const book = await this.store.findTextbook(currentCatalogId(textbookId) ?? textbookId);
    if (!book) throw new NotFoundException('教材不存在');
    const { promoteFromGrade, expectedTextbookId,fromTextbookId,undoPromotion } = options;
    if(undoPromotion) {
      if (fromTextbookId===undefined || promoteFromGrade!==undefined || expectedTextbookId!==undefined)
        throw new BadRequestException('请重新核对将要恢复的词书。');
      return toPublicChild(await this.store.undoPromotion(parent.id,childId,book.id,fromTextbookId));
    }
    if (promoteFromGrade !== undefined || expectedTextbookId !== undefined) {
      if (!Number.isInteger(promoteFromGrade) || promoteFromGrade === undefined || promoteFromGrade < 1 ||
          promoteFromGrade >= 9 || typeof expectedTextbookId !== 'string' ||
          book.grade !== promoteFromGrade + 1 || /^(demo|original)-/.test(book.id)) {
        throw new BadRequestException('请确认当前年级和下一年级的正式词书。');
      }
      if (child.grade === book.grade && child.textbookId === book.id) return toPublicChild(child);
      if (child.grade !== promoteFromGrade || (child.textbookId ?? '') !== expectedTextbookId) {
        throw new ConflictException('孩子的年级或教材已变化，请刷新后重新确认。');
      }
      return toPublicChild(await this.store.promoteChild(parent.id, childId, promoteFromGrade, expectedTextbookId, book.id));
    }
    if (book.grade !== child.grade) {
      throw new BadRequestException('教材年级与孩子档案不一致');
    }
    const saved = await this.store.updateLearningPlan(parent.id, childId, { textbookId: book.id, fromTextbookId });
    if (!saved) throw new NotFoundException('找不到这个孩子档案');
    return toPublicChild(saved);
  }

  async updateGoal(parent: ParentUser, childId: string, dto: UpdateDailyGoalDto) {
    const { newWordsPerDay, paceWithReviews, reviewLimitPerDay } = dto;
    checkGoal(newWordsPerDay, paceWithReviews);
    const comparePlan = dto.expectedNewWordsPerDay !== undefined || dto.expectedPaceWithReviews !== undefined;
    if (comparePlan && (!validNewGoal(dto.expectedNewWordsPerDay) || typeof dto.expectedPaceWithReviews !== 'boolean')) {
      throw new BadRequestException('请重新读取原计划后再调整。');
    }
    if(reviewLimitPerDay!==undefined || dto.expectedReviewLimitPerDay!==undefined){
      const valid=(n:unknown)=>typeof n==='number' && Number.isInteger(n) && n>=0 && n<=40;
      if(!valid(reviewLimitPerDay) || !valid(dto.expectedReviewLimitPerDay) || !comparePlan){
        throw new BadRequestException('请重新读取计划，选择每天 0 至 40 道复习题。');
      }
    }
    const expected = dto.expectedNewWordsPerDay === undefined ? undefined : {
      newWordsPerDay: dto.expectedNewWordsPerDay, paceWithReviews: dto.expectedPaceWithReviews,
      reviewLimitPerDay:dto.expectedReviewLimitPerDay,
    };
    const saved = await this.store.updateLearningPlan(parent.id, childId, { newWordsPerDay, paceWithReviews, reviewLimitPerDay }, expected);
    if (saved) return toPublicChild(saved);
    const current = await this.store.findChild(childId);
    if (!current || current.parentId !== parent.id) throw new NotFoundException('找不到这个孩子档案');
    // A retry after a lost success reply should not look like a stale edit.
    if (current.newWordsPerDay === newWordsPerDay &&
      (reviewLimitPerDay === undefined || current.reviewLimitPerDay === reviewLimitPerDay) &&
      (paceWithReviews === undefined || current.paceWithReviews === paceWithReviews)) {
      return toPublicChild(current);
    }
    throw new ConflictException('目标已在别处更新，请重新读取后再调整。');
  }

  private async resolveTextbookId(grade: number, textbookId?: string) {
    const textbooks = await this.store.listTextbooks();
    if (textbookId) {
      const requested = currentCatalogId(textbookId);
      const book = textbooks.find((item) => item.id === requested);
      if (!book) throw new NotFoundException('教材不存在');
      if (book.grade !== grade) {
        throw new BadRequestException('教材年级与所选年级不一致');
      }
      return book.id;
    }
    const preferred =
      textbooks.find(
        (item) => item.grade === grade && item.volume === '上册',
      ) ?? textbooks.find((item) => item.grade === grade);
    if (!preferred) {
      throw new BadRequestException('暂无该年级词库');
    }
    return preferred.id;
  }
}
