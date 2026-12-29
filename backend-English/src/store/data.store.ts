import { ConflictException, Injectable, OnModuleInit } from '@nestjs/common';
import { bySyllabus, currentCatalogId, installPepCatalog } from '../data/pep-catalog';
import { randomUUID } from 'crypto';
import { DEV_ADMIN_CREDENTIALS, hashPassword, isPublishedAdminPassword, verifyPassword } from '../admin/password';
import {
  DAILY_TASKS,
  LIMITS,
  PLANS,
  SHOP_CATALOG,
  TEXTBOOKS,
  UNITS,
  WORDS,
} from '../data/seed';
import {
  AttemptRecord,
  ChildProfile,
  MembershipRecord,
  OrderRecord,
  ParentUser,
  ReminderSettingRecord,
  ReviewStateRecord,
  Textbook,
  Unit,
  Word,
  WrongRecord,
} from '../domain/types';
import { addDays, shanghaiDate } from '../common/day';
import { CONSENT_VERSION } from '../common/guardian-consent';
import { capacityForNewWords } from '../study/review-pace';
import type { Prisma, ReviewState } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  applyRating,
  type ReviewProof,
  endOfShanghaiDay,
  Rating,
  ratingToCorrect,
} from '../study/srs';

@Injectable()
export class DataStore implements OnModuleInit {
  readonly plans = PLANS;

  async listPlanOverrides() {
    return this.prisma.planOverride.findMany();
  }
  readonly limits = LIMITS;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.seedCatalog();
  }

  private async seedCatalog() {
    await installPepCatalog(this.prisma);
    const bookIds = new Set((await this.prisma.textbook.findMany({
      where:{id:{in:TEXTBOOKS.map(item=>item.id)}},select:{id:true}
    })).map(row=>row.id));
    for (const book of TEXTBOOKS) {
      if(bookIds.has(book.id)) continue;
      await this.prisma.textbook.upsert({
        where: { id: book.id },
        create: {
          id: book.id,
          name: book.name,
          publisher: book.publisher,
          grade: book.grade,
          volume: book.volume,
        },
        update: {},
      });
    }

    const unitIds = new Set((await this.prisma.unit.findMany({
      where:{id:{in:UNITS.map(item=>item.id)}},select:{id:true}
    })).map(row=>row.id));
    for (const unit of UNITS) {
      if(unitIds.has(unit.id)) continue;
      await this.prisma.unit.upsert({
        where: { id: unit.id },
        create: {
          id: unit.id,
          textbookId: unit.textbookId,
          title: unit.title,
          order: unit.order,
          free: unit.free,
        },
        update: {},
      });
    }

    const wordIds = new Set((await this.prisma.word.findMany({
      where:{id:{in:WORDS.map(item=>item.id)}},select:{id:true}
    })).map(row=>row.id));
    for (const word of WORDS) {
      if(wordIds.has(word.id)) continue;
      await this.prisma.word.upsert({
        where: { id: word.id },
        create: {
          id: word.id,
          unitId: word.unitId,
          spelling: word.spelling,
          phonetic: word.phonetic,
          meaning: word.meaning,
          example: word.example,
        },
        update: {},
      });
    }

    const itemIds = new Set((await this.prisma.shopItem.findMany({
      where:{id:{in:SHOP_CATALOG.map(item=>item.id)}},select:{id:true}
    })).map(row=>row.id));
    for (const item of SHOP_CATALOG) {
      if(itemIds.has(item.id)) continue;
      await this.prisma.shopItem.upsert({
        where: { id: item.id },
        create: {
          id: item.id,
          name: item.name,
          category: item.category,
          price: item.price,
          desc: item.desc,
          roomAction: JSON.stringify(item.roomAction),
          active: true,
        },
        // Defaults are for missing items only; keep edits and deactivations.
        update: {},
      });
    }

    const taskIds = new Set((await this.prisma.dailyTaskDef.findMany({
      where:{id:{in:DAILY_TASKS.map(item=>item.id)}},select:{id:true}
    })).map(row=>row.id));
    for (const task of DAILY_TASKS) {
      if(taskIds.has(task.id)) continue;
      await this.prisma.dailyTaskDef.upsert({
        where: { id: task.id },
        create: {
          id: task.id,
          key: task.key,
          title: task.title,
          desc: task.desc,
          metric: task.metric,
          target: task.target,
          reward: task.reward,
          sort: task.sort,
          active: true,
        },
        // Defaults are for missing items only; keep edits and deactivations.
        update: {},
      });
    }

    await this.seedAdminUsers();
  }

  private async seedAdminUsers() {
    if (process.env.NODE_ENV === 'production') {
      await this.bootstrapProductionAdmin();
      return;
    }
    for (const item of DEV_ADMIN_CREDENTIALS) {
      const existing = await this.prisma.adminUser.findUnique({
        where: { username: item.username },
      });
      if (existing) continue;
      try {
        await this.prisma.adminUser.create({
          data: {
            id: randomUUID(),
            username: item.username,
            passwordHash: hashPassword(item.password),
            role: item.role,
            enabled: true,
          },
        });
      } catch {
        // 并发启动时可能已由另一进程写入
      }
    }
  }

  private async bootstrapProductionAdmin() {
    const username = process.env.BOOTSTRAP_ADMIN_USERNAME?.trim();
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
    if (!username && !password) return;

    const [developmentSuperAdmin] = DEV_ADMIN_CREDENTIALS;
    const legacy = username === developmentSuperAdmin.username
      ? await this.prisma.adminUser.findUnique({ where: { username } })
      : null;
    const replaceLegacy = legacy?.enabled && legacy.role === developmentSuperAdmin.role &&
      verifyPassword(developmentSuperAdmin.password, legacy.passwordHash);
    if (!replaceLegacy && (await this.prisma.adminUser.count()) > 0) return;
    if (!username || username.length < 3 || !password || password.length < 12 || isPublishedAdminPassword(password)) {
      throw new Error('初始管理员需要至少 3 个字符的用户名和至少 12 个字符的独立密码');
    }
    const passwordHash = hashPassword(password);
    if (replaceLegacy) {
      // 只替换刚刚验证过的旧默认凭据。并发改密时保留已更新的账号。
      await this.prisma.adminUser.updateMany({
        where: { id: legacy.id, username, enabled: true, role: legacy.role, passwordHash: legacy.passwordHash },
        data: { passwordHash },
      });
      return;
    }
    await this.prisma.adminUser.upsert({
      where: { username },
      update: {},
      create: { id: randomUUID(), username, passwordHash, role: 'SUPER_ADMIN', enabled: true },
    });
  }

  async getOrCreateParent(openid: string): Promise<ParentUser> {
    const parent = await this.prisma.parent.upsert({
      where: { openid },
      update: { openid },
      create: { id: randomUUID(), openid, nickname: '家长' },
    });
    return this.toParent(parent);
  }

  async findParent(id: string): Promise<ParentUser | undefined> {
    const parent = await this.prisma.parent.findUnique({ where: { id } });
    return parent ? this.toParent(parent) : undefined;
  }

  async saveParent(parent: ParentUser): Promise<void> {
    // A delayed select must never recreate a family after erasure.
    const selected = await this.prisma.parent.updateMany({
      where: { id: parent.id, children: { some: { id: parent.currentChildId || '' } } },
      data: { currentChildId: parent.currentChildId },
    });
    if (!selected.count) throw new ConflictException('孩子档案已变化，请刷新后重新选择。');
  }

  async listChildren(parentId: string): Promise<ChildProfile[]> {
    const children = await this.prisma.child.findMany({
      where: { parentId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return children.map((child) => this.toChild(child));
  }

  async findChild(id: string): Promise<ChildProfile | undefined> {
    const child = await this.prisma.child.findUnique({ where: { id } });
    return child ? this.toChild(child) : undefined;
  }

  async findChildCreation(id: string) {
    const child = await this.prisma.child.findUnique({ where: { id } });
    if (!child) return undefined;
    return { child: this.toChild(child), fingerprint: child.creationRequestFingerprint };
  }

  async requireActiveLearning(parentId:string,childId:string,db:Prisma.TransactionClient=this.prisma) {
    const pending=await db.familyCredential.findFirst({where:{parentId,erasureScope:{in:['family','child:'+childId]}},select:{erasureScope:true}});
    if(pending)throw new ConflictException('档案清理中，学习已暂停。请家长在隐私中心继续核对。');
  }

  async createChildAndSelect(child: ChildProfile, fingerprint?: string): Promise<void> {
    await this.prisma.$transaction(async db => {
      if(await db.childRemoval.findUnique({where:{id:child.id}}))
        throw new ConflictException('原建档请求对应的孩子已经删除。请刷新后重新建档。');
      if(await db.familyCredential.findFirst({where:{parentId:child.parentId,erasureScope:'family'}}))
        throw new ConflictException('家庭注销尚未完成，暂时不能增加档案。请先在隐私中心核对。');
      // Child.textbookId is retained for legacy imports, without a foreign key.
      if (child.textbookId && !await db.textbook.findFirst({
        where: { id: child.textbookId, grade: child.grade, units:{some:{words:{some:{retired:false}}}} }, select: { id: true },
      })) throw new ConflictException('教材已变化，请重新选择。');
      await db.child.create({ data: { ...child, creationRequestFingerprint: fingerprint } });
      await db.parent.update({ where: { id: child.parentId }, data: { currentChildId: child.id } });
    });
  }

  // A parent may edit the book and goal in different tabs. Update just the
  // field being changed so a late response can't undo the other edit.
  async updateLearningPlan(
    parentId: string, id: string,
    data: { newWordsPerDay: number; paceWithReviews?: boolean } | { textbookId: string; fromTextbookId?:string },
    expected?: { newWordsPerDay: number; paceWithReviews?: boolean },
  ) {
    if ('textbookId' in data) {
      return this.prisma.$transaction(async db => {
        await this.requireActiveLearning(parentId, id, db);
        const book = await db.textbook.findFirst({ where: { id: data.textbookId,units:{some:{words:{some:{retired:false}}}} }, select: { grade: true } });
        const prior=await db.child.findFirst({where:{parentId,id}});
        if(prior && data.fromTextbookId!==undefined && (currentCatalogId(prior.textbookId)??'')!==data.fromTextbookId && prior.textbookId!==data.textbookId)
          throw new ConflictException('词书已在另一台设备更新，请刷新档案后重新选择。');
        if (!book) throw new ConflictException('教材已变化，请重新选择。');
        const result = await db.child.updateMany({ where: { parentId, id, grade: book.grade }, data:{textbookId:data.textbookId} });
        if (!result.count) return undefined;
        return this.toChild(await db.child.findUniqueOrThrow({ where: { id } }));
      });
    }
    return this.prisma.$transaction(async db => {
      await this.requireActiveLearning(parentId, id, db);
      const updated = await db.child.updateMany({ where: { parentId, id, ...expected }, data });
      return updated.count ? this.toChild(await db.child.findUniqueOrThrow({where:{id}})) : undefined;
    });
  }

  async promoteChild(parentId:string, id:string, grade:number, expectedBook:string, nextBook:string): Promise<ChildProfile> {
    return this.prisma.$transaction(async db => {
      await this.requireActiveLearning(parentId, id, db);
      const child = await db.child.findFirst({ where: { id, parentId } });
      if (child?.grade === grade + 1 && child.textbookId === nextBook) return this.toChild(child);
      if (!child || child.grade !== grade || (currentCatalogId(child.textbookId) ?? '') !== expectedBook) {
        throw new ConflictException('年级或教材已变化，请刷新后重新确认。');
      }
      const book = await db.textbook.findFirst({ where: {
        id: nextBook, grade: grade + 1, units: { some: { words: { some: { retired: false } } } },
      }, select: { id: true } });
      if (!book) throw new ConflictException('下一年级暂时没有可用的教材内容。');
      // The same child ID keeps all answer, review, test, wallet and room references.
      const changed = await db.child.updateMany({
        where: { id, parentId, grade, textbookId: child.textbookId },
        data: { grade: grade + 1, textbookId: nextBook, previousBook:child.textbookId, previousGrade:grade,promotedAt:new Date() },
      });
      if (!changed.count) throw new ConflictException('档案已变化，请刷新后重试。');
      return this.toChild(await db.child.findUniqueOrThrow({ where: { id } }));
    });
  }

  async undoPromotion(parentId:string,id:string,bookId:string,expectedBook:string) {
    return this.prisma.$transaction(async tx=>{
      await this.requireActiveLearning(parentId, id, tx);
      const current=await tx.child.findFirst({where:{parentId,id}});
      const valid=current && current.previousBook===bookId && current.previousGrade===current.grade-1 &&
        currentCatalogId(current.textbookId)===expectedBook && !!current.promotedAt;
      if(!valid || !await tx.textbook.findFirst({where:{id:bookId,grade:current!.grade-1,units:{some:{words:{some:{retired:false}}}}}}))
        throw new ConflictException('未找到可恢复的上次升级，请刷新并核对原教材。');
      return this.toChild(await tx.child.update({where:{id},data:{grade:current!.grade-1,textbookId:bookId,previousGrade:null,previousBook:null,promotedAt:null}}));
    });
  }

  async saveChild(child: ChildProfile): Promise<void> {
    await this.prisma.child.upsert({
      where: { id: child.id },
      create: {
        id: child.id,
        parentId: child.parentId,
        nickname: child.nickname,
        grade: child.grade,
        textbookId: child.textbookId,
        newWordsPerDay: child.newWordsPerDay,
        reviewLimitPerDay: child.reviewLimitPerDay,
        paceWithReviews: child.paceWithReviews,
      },
      update: {
        nickname: child.nickname,
        grade: child.grade,
        textbookId: child.textbookId,
        newWordsPerDay: child.newWordsPerDay,
        reviewLimitPerDay: child.reviewLimitPerDay,
        paceWithReviews: child.paceWithReviews,
      },
    });
  }

  async findTextbook(id: string): Promise<Textbook | undefined> {
    const book = await this.prisma.textbook.findUnique({ where: { id } });
    return book ?? undefined;
  }

  async isActiveMember(parentId: string, now = new Date()): Promise<boolean> {
    const membership = await this.prisma.membership.findUnique({
      where: { parentId },
    });
    if (!membership) return false;
    return membership.endAt.getTime() > now.getTime();
  }

  async getMembership(
    parentId: string,
  ): Promise<MembershipRecord | undefined> {
    const membership = await this.prisma.membership.findUnique({
      where: { parentId },
    });
    if (!membership) return undefined;
    return {
      parentId: membership.parentId,
      planId: membership.planId,
      planName: membership.planName,
      startAt: membership.startAt.toISOString(),
      endAt: membership.endAt.toISOString(),
    };
  }

  async setMembership(record: MembershipRecord): Promise<void> {
    await this.prisma.membership.upsert({
      where: { parentId: record.parentId },
      create: {
        parentId: record.parentId,
        planId: record.planId,
        planName: record.planName ?? null,
        startAt: new Date(record.startAt),
        endAt: new Date(record.endAt),
      },
      update: {
        planId: record.planId,
        planName: record.planName ?? null,
        startAt: new Date(record.startAt),
        endAt: new Date(record.endAt),
      },
    });
  }

  async saveOrder(order: OrderRecord): Promise<void> {
    await this.prisma.order.upsert({
      where: { id: order.id },
      create: {
        id: order.id,
        parentId: order.parentId,
        planId: order.planId,
        planName: order.planName,
        planDays: order.planDays,
        amount: order.amount,
        status: order.status,
        outTradeNo: order.outTradeNo,
        channel: order.channel,
        prepayId: order.prepayId,
        transactionId: order.transactionId,
        paidAt: order.paidAt ? new Date(order.paidAt) : null,
        createdAt: new Date(order.createdAt),
      },
      update: {
        status: order.status,
        outTradeNo: order.outTradeNo,
        channel: order.channel,
        prepayId: order.prepayId,
        transactionId: order.transactionId,
        paidAt: order.paidAt ? new Date(order.paidAt) : null,
      },
    });
  }

  async findOrder(id: string): Promise<OrderRecord | undefined> {
    const order = await this.prisma.order.findUnique({ where: { id } });
    return order ? this.toOrder(order) : undefined;
  }

  async findOrderByOutTradeNo(
    outTradeNo: string,
  ): Promise<OrderRecord | undefined> {
    const order = await this.prisma.order.findUnique({ where: { outTradeNo } });
    return order ? this.toOrder(order) : undefined;
  }

  async listOrders(parentId: string, take = 20): Promise<OrderRecord[]> {
    const rows = await this.prisma.order.findMany({
      where: { parentId },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return rows.map((row) => this.toOrder(row));
  }

  async listTextbooks(): Promise<Textbook[]> {
    return (await this.prisma.textbook.findMany()).sort(bySyllabus);
  }

  async listUnits(textbookId?: string): Promise<Unit[]> {
    return this.prisma.unit.findMany({
      where: textbookId ? { textbookId } : undefined,
      orderBy: { order: 'asc' },
    });
  }

  async findUnit(id: string): Promise<Unit | undefined> {
    const unit = await this.prisma.unit.findUnique({ where: { id } });
    return unit ?? undefined;
  }

  async listWords(unitId?: string): Promise<Word[]> {
    return this.prisma.word.findMany({
      where: { ...(unitId ? { unitId } : {}), retired: false },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
  }

  async findWord(id: string): Promise<Word | undefined> {
    const word = await this.prisma.word.findUnique({ where: { id } });
    return word ?? undefined;
  }

  async addAttempts(records: AttemptRecord[], db: Prisma.TransactionClient = this.prisma): Promise<void> {
    if (records.length === 0) return;
    await db.studyAttempt.createMany({
      data: records.map((record) => ({
        id: record.id,
        childId: record.childId,
        wordId: record.wordId,
        correct: record.correct,
        rating: record.rating ?? 0,
        delayedRecall: record.delayedRecall ?? false,
        recallAssessment: record.recallAssessment ?? false,
        assessmentDays: record.assessmentDays,
        assessmentCohortDay: record.assessmentCohortDay,
        outsideWindow: record.outsideWindow ?? false,
        recentExposure: record.recentExposure ?? false,
        exposureGapSeconds: record.exposureGapSeconds,
        exercise: record.exercise,
        skill: record.skill,
        assisted: record.assisted ?? false,
        answerSupport: record.answerSupport,
        lateSyncPending: record.lateSyncPending ?? false,
        freshContext: record.freshContext ?? false,
        spellingSnapshot:record.spellingSnapshot,meaningSnapshot:record.meaningSnapshot,deferredDay:record.deferredDay,
        readingFallback: record.readingFallback ?? false,
        errorKind: record.errorKind,
        diagnosticOnly: record.diagnosticOnly ?? false,
        review: record.review ?? false,
        day: record.day,
        createdAt: new Date(record.createdAt),
      })),
    });
  }

  async attemptsOf(childId: string): Promise<AttemptRecord[]> {
    const attempts = await this.prisma.studyAttempt.findMany({
      where: { childId },
      orderBy: { createdAt: 'asc' },
    });
    return attempts.map((item) => ({
      id: item.id,
      childId: item.childId,
      wordId: item.wordId,
      correct: item.correct,
      createdAt: item.createdAt.toISOString(),
      day: item.day,
    }));
  }

  async countToday(childId: string, day = shanghaiDate(), includeAssessments = true): Promise<number> {
    return this.prisma.studyAttempt.count({
      where: { childId, day, diagnosticOnly: false, recallAssessment: includeAssessments ? undefined : false },
    });
  }

  async streak(childId: string, today = shanghaiDate()): Promise<number> {
    let cursor = today;
    let days = 0;
    // A single day can hold thousands of answers. Only read distinct days
    // in the current streak, in bounded windows, with yesterday's grace.
    for (;;) {
      const from = addDays(cursor, -89);
      const rows = await this.prisma.studyAttempt.groupBy({
        by: ['day'], where: { childId, diagnosticOnly: false, day: { gte: from, lte: cursor } },
      });
      const active = new Set(rows.map(row => row.day));
      if (cursor === today && !active.has(cursor)) cursor = addDays(today, -1);
      while (active.has(cursor)) { days++; cursor = addDays(cursor, -1); }
      if (cursor >= from) return days;
    }
  }

  async getReviewState(
    childId: string,
    wordId: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<ReviewStateRecord | undefined> {
    const row = await db.reviewState.findUnique({
      where: { childId_wordId: { childId, wordId } },
    });
    return row ? this.toReview(row) : undefined;
  }

  /** 只用首答排程。回合内再练不重复计入学习量或错词。 */
  async applyReviewRating(
    childId: string,
    wordId: string,
    rating: Rating,
    db: Prisma.TransactionClient = this.prisma,
    correct = rating !== 1,
    now = new Date(),
    packet?: { previous: ReviewState | null; proof: ReviewProof; exercise: string; introducedAt?:Date },
  ): Promise<ReviewStateRecord> {
    const prev = packet ? packet.previous : await this.getReviewState(childId, wordId, db);
    const last = packet ? { lastExercise: packet.exercise, lastExerciseCorrect: correct } : {};
    const next = applyRating(
      prev
        ? {
            box: prev.box,
            intervalDays: prev.intervalDays,
            ease: prev.ease,
            nextReviewAt: new Date(prev.nextReviewAt),
            lapses: prev.lapses,
            lastRating: prev.lastRating as Rating,
          }
        : null,
      rating, now, packet?.proof,
    );
    const progress = { ...next, ...last, exposureUnknown: false, lastStudiedAt: now };
    const row = await db.reviewState.upsert({
      where: { childId_wordId: { childId, wordId } },
      create: { childId, wordId, createdAt: packet?.introducedAt??now, ...progress },
      update: progress,
    });

    if (!correct) {
      await db.wrongWord.upsert({
        where: { childId_wordId: { childId, wordId } },
        create: { childId, wordId, wrongCount: 1 },
        update: { wrongCount: { increment: 1 } },
      });
    } else if (next.box > 2) {
      await db.wrongWord.deleteMany({ where: { childId, wordId } });
    }

    return this.toReview(row);
  }

  /** @deprecated 兼容旧调用：正确≈认识，错误≈不认识 */
  async markAnswer(
    childId: string,
    wordId: string,
    correct: boolean,
  ): Promise<void> {
    await this.applyReviewRating(childId, wordId, correct ? 3 : 1);
  }

  async listKnownWordIds(childId: string, unitId?: string): Promise<Set<string>> {
    const rows = await this.prisma.reviewState.findMany({
      where: { childId, ...(unitId ? { word: { unitId, retired: false } } : {}) },
      select: { wordId: true },
    });
    return new Set(rows.map((row) => row.wordId));
  }

  async reviewLoad(child: ChildProfile, day: string) {
    const childId = child.id;
    const active = { childId, word: { retired: false } };
    const from = new Date(day + 'T00:00:00+08:00');
    const until = endOfShanghaiDay(day);
    const tomorrow = { ...active, nextReviewAt: { gt: until, lte: endOfShanghaiDay(addDays(day, 1)) } };
    // Use the same child, calendar and settlement rules on Home and Parent.
    // Only scalar counts leave storage, not a child's answer history.
    const [introduced, reviewed, due, scheduledTomorrow, olderTomorrow] = await Promise.all([
      this.countNewIntroducedToday(childId, day),
      this.prisma.studyAttempt.count({ where: { childId, day, review: true, diagnosticOnly: false } }),
      this.prisma.reviewState.count({ where: { ...active, nextReviewAt: { lte: until } } }),
      this.prisma.reviewState.count({ where: tomorrow }),
      this.prisma.reviewState.count({ where: { ...tomorrow, createdAt: { lt: from } } }),
    ]);
    const reviewLimit = this.resolveDailyReviewLimit(child);
    const capacity = capacityForNewWords({ reviewLimit, reviewed, due, scheduledTomorrow, olderTomorrow });
    return { day, introduced, reviewLimit, reviewed, due, scheduledTomorrow, capacity };
  }

  async countNewIntroducedToday(
    childId: string,
    day = shanghaiDate(),
  ): Promise<number> {
    const start = new Date(`${day}T00:00:00+08:00`);
    const end = endOfShanghaiDay(day);
    return this.prisma.reviewState.count({
      where: {
        childId, fromArchive:false,
        createdAt: { gte: start, lte: end },
      },
    });
  }

  async countReviewsDoneToday(
    childId: string,
    day = shanghaiDate(),
  ): Promise<number> {
    // 今日答题里，非当日新建的 ReviewState 视为复习
    const attempts = await this.prisma.studyAttempt.findMany({
      where: { childId, day, recallAssessment: false, diagnosticOnly: false },
      select: { wordId: true, createdAt: true },
    });
    if (attempts.length === 0) return 0;
    let reviewCount = 0;
    for (const attempt of attempts) {
      const state = await this.prisma.reviewState.findUnique({
        where: {
          childId_wordId: { childId, wordId: attempt.wordId },
        },
        select: { createdAt: true },
      });
      if (!state) continue;
      const createdDay = shanghaiDate(state.createdAt);
      if (createdDay < day) reviewCount += 1;
      else if (
        createdDay === day &&
        state.createdAt.getTime() < attempt.createdAt.getTime() - 1000
      ) {
        // 同日再次出现：算复习
        reviewCount += 1;
      }
    }
    return reviewCount;
  }

  resolveDailyNewLimit(child: ChildProfile): number {
    return Math.min(this.limits.maxDaily, Math.max(1, child.newWordsPerDay ?? this.limits.defaultDaily));
  }

  resolveDailyReviewLimit(child: ChildProfile): number {
    return Math.min(40, Math.max(0, child.reviewLimitPerDay ?? 40));
  }

  ratingToCorrect = ratingToCorrect;

  async listWrong(childId: string): Promise<WrongRecord[]> {
    const rows = await this.prisma.wrongWord.findMany({
      where: { childId, word: { retired: false } },
      orderBy: [{ wrongCount: 'desc' }, { wordId: 'asc' }],
    });
    return rows.map((row) => ({
      childId: row.childId,
      wordId: row.wordId,
      wrongCount: row.wrongCount,
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async getReminder(
    parentId: string,
  ): Promise<ReminderSettingRecord | undefined> {
    const row = await this.prisma.reminderSetting.findUnique({
      where: { parentId },
    });
    return row ? this.toReminder(row) : undefined;
  }

  async saveReminderChoice(parentId:string,fields:{enabled?:boolean;accepted?:boolean;acceptedAt?:Date|null;reminderTime?:string|null},expected?:number) {
    return this.prisma.$transaction(async db=>{
      if ((fields.enabled || fields.accepted) &&
          await db.familyCredential.findFirst({where:{parentId,erasureScope:'family'},select:{parentId:true}}))
        throw new ConflictException('家庭注销中，不能开启学习提醒。');
      const current=await db.reminderSetting.findUnique({where:{parentId}});
      if (expected!==undefined && expected!==(current?.version??0) ||
          fields.accepted===true && current && !current.enabled && expected===undefined)
        throw new ConflictException('家庭提醒已在另一端变更，请先重新读取，再确认。');
      return db.reminderSetting.upsert({where:{parentId},create:{parentId,...fields,version:1},
        update:{...fields,version:{increment:1}}});
    });
  }

  async reminderAttempt(parentId:string,day:string) {
    return this.prisma.reminderLog.findFirst({where:{parentId,day},orderBy:{createdAt:'desc'},select:{status:true,createdAt:true}});
  }

  async upsertReminder(
    parentId: string,
    data: Partial<{
      reminderTime: string | null;
      enabled: boolean;
      accepted: boolean;
      acceptedAt: Date | null;
      lastSentAt: Date | null;
      lastSentDay: string | null;
    }>,
  ): Promise<ReminderSettingRecord> {
    const row = await this.prisma.reminderSetting.upsert({
      where: { parentId },
      create: {
        parentId,
        reminderTime: data.reminderTime ?? null,
        enabled: data.enabled ?? false,
        accepted: data.accepted ?? false,
        acceptedAt: data.acceptedAt ?? null,
        lastSentAt: data.lastSentAt ?? null,
        lastSentDay: data.lastSentDay ?? null,
      },
      update: {
        ...(data.reminderTime === undefined ? {} : { reminderTime: data.reminderTime }),
        ...(data.enabled === undefined ? {} : { enabled: data.enabled }),
        ...(data.accepted === undefined ? {} : { accepted: data.accepted }),
        ...(data.acceptedAt === undefined
          ? {}
          : { acceptedAt: data.acceptedAt }),
        ...(data.lastSentAt === undefined
          ? {}
          : { lastSentAt: data.lastSentAt }),
        ...(data.lastSentDay === undefined
          ? {}
          : { lastSentDay: data.lastSentDay }),
      },
    });
    return this.toReminder(row);
  }

  // A pending room cleanup keeps a child in the database. It must not
  // trigger a reminder, but other children can still use the same account.
  private reminderChildren(day: string, scope?: string | null): Prisma.ChildWhereInput {
    return {
      ...(scope?.startsWith('child:') ? { id:{not:scope.slice(6)} } : {}),
      attempts:{none:{day,diagnosticOnly:false}},
      practiceSessions:{none:{mode:{startsWith:'unit-test:'},result:{contains:'"day":"'+day+'"'}}},
    };
  }

  async countUnstudiedChildren(parentId: string, day: string) {
    const login = await this.prisma.familyCredential.findUnique({
      where:{parentId},select:{erasureScope:true},
    });
    if (login?.erasureScope==='family') return 0;
    return this.prisma.child.count({where:{parentId,...this.reminderChildren(day,login?.erasureScope)}});
  }

  async completedUnitToday(childId:string,day:string) {
    return !!await this.prisma.practiceSession.findFirst({
      where:{childId,mode:{startsWith:'unit-test:'},result:{contains:'"day":"'+day+'"'}},select:{id:true},
    });
  }

  // Claim one family notification. Recheck both the selected time and all
  // children atomically in case the last learner finished during the scan.
  async claimReminder(parentId: string, day: string, reminderTime: string | null, version: number) {
    return this.prisma.$transaction(async db => {
      // Recheck the current privacy notice after acquiring delivery credentials.
      // A WeChat receipt from before family binding cannot replace family consent.
      const family = await db.familyCredential.findUnique({
        where:{parentId},select:{consentVersion:true,consentedAt:true,erasureScope:true},
      });
      if (family) {
        if (family.consentVersion!==CONSENT_VERSION || !family.consentedAt || family.erasureScope==='family') return;
      } else if (!await db.wechatConsent.findFirst({where:{parentId,version:CONSENT_VERSION},select:{parentId:true}})) return;
      const result = await db.reminderSetting.updateMany({
        where: {
          // The time may be identical after the parent revokes and re-enables.
          parentId, enabled: true, accepted: true, reminderTime, version,
          parent: {
            children: { some: this.reminderChildren(day,family?.erasureScope) },
            reminderLogs: { none: { day, status: { in: ['sending', 'failed', 'sent'] } } },
          },
          OR: [{ lastSentDay: null }, { lastSentDay: { not: day } }],
        },
        data: { accepted: false },
      });
      if (!result.count) return;
      // Persist the one daily attempt before contacting the provider. A new
      // consent or process restart must not duplicate an uncertain delivery.
      const id = randomUUID();
      await db.reminderLog.create({ data: { id, parentId, day, status: 'sending' } });
      return id;
    });
  }

  async reminderBatch(day:string,now:string) {
    const base={enabled:true};
    const [checked,rows]=await Promise.all([
      this.prisma.reminderSetting.count({where:base}),
      this.prisma.reminderSetting.findMany({where:{...base,AND:[
        {OR:[{lastSentDay:null},{lastSentDay:{not:day}}]},
        {OR:[{reminderTime:{lte:now}},...(now>='20:00'?[{reminderTime:null}]:[])]}
      ]},orderBy:[{reminderTime:'asc'},{parentId:'asc'}]}),
    ]);
    return {checked:Math.max(checked,rows.length),rows:rows.map(r=>this.toReminder(r))};
  }

  async listEnabledReminders(): Promise<ReminderSettingRecord[]> {
    const rows = await this.prisma.reminderSetting.findMany({
      where: { enabled: true },
    });
    return rows.map((row) => this.toReminder(row));
  }

  async listParents(): Promise<ParentUser[]> {
    const rows = await this.prisma.parent.findMany();
    return rows.map((row) => this.toParent(row));
  }

  async finishReminder(id: string, parentId: string, day: string, sentAt?: Date) {
    await this.prisma.$transaction(async db => {
      const receipt = await db.reminderLog.updateMany({
        where: { id, parentId, day, status: 'sending' },
        data: sentAt ? { status: 'sent', reason: '微信订阅消息已发送' }
          : { status: 'failed', reason: '未确认送达，请在小程序重新授权' },
      });
      if (!receipt.count || !sentAt) return;
      await db.reminderSetting.updateMany({
        where: { parentId, OR: [{lastSentDay:null}, {lastSentDay:{lt:day}}] },
        data: { lastSentAt:sentAt, lastSentDay:day },
      });
    });
  }

  private toReminder(row: {
    version?:number;
    parentId: string;
    reminderTime: string | null;
    enabled: boolean;
    accepted: boolean;
    acceptedAt: Date | null;
    lastSentAt: Date | null;
    lastSentDay: string | null;
  }): ReminderSettingRecord {
    return {
      parentId: row.parentId,
      reminderTime: row.reminderTime, version:row.version??0,
      enabled: row.enabled,
      accepted: row.accepted,
      acceptedAt: row.acceptedAt ? row.acceptedAt.toISOString() : null,
      lastSentAt: row.lastSentAt ? row.lastSentAt.toISOString() : null,
      lastSentDay: row.lastSentDay,
    };
  }

  private toParent(parent: {
    id: string;
    openid: string;
    nickname: string;
    currentChildId: string | null;
    authRevision: number;
  }): ParentUser {
    return {
      id: parent.id,
      openid: parent.openid,
      nickname: parent.nickname,
      currentChildId: parent.currentChildId,
      authRevision: parent.authRevision,
    };
  }

  private toChild(child: {
    previousGrade?:number|null; previousBook?:string|null;
    id: string;
    parentId: string;
    nickname: string;
    grade: number;
    textbookId: string | null;
    newWordsPerDay?: number;
    reviewLimitPerDay?: number;
    paceWithReviews?: boolean;
  }): ChildProfile {
    return {
      id: child.id,
      parentId: child.parentId,
      nickname: child.nickname,
      grade: child.grade,
      textbookId: currentCatalogId(child.textbookId),
      previousGrade:child.previousGrade,previousBook:child.previousBook,
      newWordsPerDay: child.newWordsPerDay ?? 10,
      reviewLimitPerDay: child.reviewLimitPerDay ?? 40,
      paceWithReviews: child.paceWithReviews ?? false,
    };
  }

  private toReview(row: {
    childId: string;
    wordId: string;
    box: number;
    intervalDays: number;
    ease: number;
    nextReviewAt: Date;
    lapses: number;
    lastRating: number;
    lastStudiedAt: Date | null;
  }): ReviewStateRecord {
    return {
      childId: row.childId,
      wordId: row.wordId,
      box: row.box,
      intervalDays: row.intervalDays,
      ease: row.ease,
      nextReviewAt: row.nextReviewAt.toISOString(),
      lapses: row.lapses,
      lastRating: row.lastRating,
      lastStudiedAt: row.lastStudiedAt
        ? row.lastStudiedAt.toISOString()
        : null,
    };
  }

  private toOrder(order: {
    planName: string | null;
    planDays: number | null;
    id: string;
    parentId: string;
    planId: string;
    amount: number;
    status: string;
    outTradeNo: string | null;
    channel: string;
    prepayId: string | null;
    transactionId: string | null;
    paidAt: Date | null;
    createdAt: Date;
  }): OrderRecord {
    return {
      id: order.id,
      parentId: order.parentId,
      planId: order.planId,
      planName: order.planName,
      planDays: order.planDays,
      amount: order.amount,
      status: order.status as OrderRecord['status'],
      outTradeNo: order.outTradeNo,
      channel: order.channel === 'wechat' ? 'wechat' : 'mock',
      prepayId: order.prepayId,
      transactionId: order.transactionId,
      paidAt: order.paidAt ? order.paidAt.toISOString() : null,
      createdAt: order.createdAt.toISOString(),
    };
  }
}
