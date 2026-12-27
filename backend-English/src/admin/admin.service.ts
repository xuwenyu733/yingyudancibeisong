import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { addDays, shanghaiDate } from '../common/day';
import { WalletService } from '../economy/wallet.service';
import { PrismaService } from '../prisma/prisma.service';
import { DataStore } from '../store/data.store';
import { AdminAuthService } from './admin-auth.service';
import {
  CreateAdminDto,
  UpdateAdminDto,
  UpsertShopItemDto,
  UpsertTaskDto,
  UpsertTextbookDto,
  UpsertUnitDto,
  UpsertWordDto,
  WalletCreditDto,
} from './dto/admin.dto';
import { hashPassword, isPublishedAdminPassword } from './password';
import { createHash } from 'crypto';
import { Prisma as Db } from '@prisma/client';
import { DAILY_TASKS, SHOP_CATALOG, TEXTBOOKS } from '../data/seed';
import { currentCatalogId } from '../data/pep-catalog';
import { WordImportDto } from './dto/word-import.dto';

// Some families still store a demo ID that the study screens resolve to
// its replacement book. Protect those readers as well as direct references.
function storedBookIds(id: string) {
  const aliases = TEXTBOOKS.filter(book => book.id !== id && currentCatalogId(book.id) === id);
  return [id, ...aliases.map(book => book.id)];
}

function newWordId(unitId: string) {
  // Keep the generated ID within the same 128-character limit as a saved answer.
  const suffix = randomUUID();
  return unitId.length + suffix.length + 2 <= 128 ? unitId + '-w' + suffix : 'w-' + suffix;
}

function versioned(row: {id:string;unitId:string;spelling:string;meaning:string;phonetic:string;example:string}) {
  const {id,unitId,spelling,meaning,phonetic,example}=row;
  const expectedVersion=createHash('sha256').update(JSON.stringify([id,unitId,spelling,meaning,phonetic,example])).digest('hex');
  return { id, unitId, spelling, meaning, phonetic, example, expectedVersion };
}

async function lastPosition(db: Db.TransactionClient, unitId:string) {
  const data=await db.word.aggregate({where:{unitId}, _max:{sortOrder:true}});
  return data._max.sortOrder ?? 0;
}

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly store: DataStore,
    private readonly wallet: WalletService,
    private readonly adminAuth: AdminAuthService,
  ) {}

  async dashboard(actor: { id: string; role: string }, now = new Date()) {
    const first = addDays(shanghaiDate(now), -6);
    const since = new Date(first + 'T00:00:00+08:00');

    const period={createdAt:{gte:since,lte:now}};
    const [opened,finished,due,formal,diagnostic,unsettled] = await Promise.all([
      this.prisma.practiceSession.count({where:period}),
      this.prisma.practiceSession.count({where:{...period,result:{not:null}}}),
      this.prisma.reviewState.count({where:{nextReviewAt:{lte:now},word:{retired:false}}}),
      this.prisma.studyAttempt.count({where:{day:{gte:first,lte:shanghaiDate(now)},diagnosticOnly:false}}),
      this.prisma.studyAttempt.count({where:{day:{gte:first,lte:shanghaiDate(now)},diagnosticOnly:true}}),
      this.prisma.practiceSession.groupBy({by:['mode'],where:{...period,result:null},_count:{_all:true}}),
    ]);
    const [
      parents,
      children,
      words,
      orders,
      paid,
      statusGroups,
      recentOrders,
      recentAudits,
    ] = await Promise.all([
      this.prisma.parent.count(),
      this.prisma.child.count(),
      this.prisma.word.count({where:{retired:false}}),
      this.prisma.order.count(),
      this.prisma.order.count({ where: { status: 'paid' } }),
      this.prisma.order.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
      this.prisma.order.findMany({
        where: { createdAt: { gte: since, lte: now } },
        select: { createdAt: true, status: true },
      }),
      this.prisma.adminAuditLog.findMany({
        where: actor.role === 'SUPER_ADMIN' ? {} : { adminId: actor.id },
        select: { id: true, username: true, action: true, path: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 8,
      }),
    ]);

    const orderByStatus = statusGroups.map((row) => ({
      status: row.status,
      count: row._count._all,
    }));

    const dayMap = new Map<string, { total: number; paid: number }>();
    for (let i = 0; i < 7; i += 1) {
      const key = addDays(first, i);
      dayMap.set(key, { total: 0, paid: 0 });
    }
    for (const order of recentOrders) {
      const key = shanghaiDate(order.createdAt);
      const bucket = dayMap.get(key);
      if (!bucket) continue;
      bucket.total += 1;
      if (order.status === 'paid') bucket.paid += 1;
    }
    const last7Days = [...dayMap.entries()].map(([day, value]) => ({
      day,
      total: value.total,
      paid: value.paid,
    }));

    return {
      parents,
      children,
      words,
      learning:{opened, finished, due, formal, diagnostic, unsettled:unsettled.map(row=>({mode:row.mode,count:row._count._all}))},
      orders,
      paidOrders: paid,
      orderByStatus,
      last7Days,
      recentAudits: recentAudits.map((row) => ({
        id: row.id,
        username: row.username,
        action: row.action,
        path: row.path,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async listAudits(params: { q?: string; page?: number; pageSize?: number }) {
    const { page, pageSize, skip } = this.pageOf(params.page, params.pageSize);
    const q = params.q?.trim();
    const where = q
      ? {
          OR: [
            { username: { contains: q } },
            { action: { contains: q } },
            { path: { contains: q } },
            { detail: { contains: q } },
          ],
        }
      : undefined;
    const [total, rows] = await Promise.all([
      this.prisma.adminAuditLog.count({ where }),
      this.prisma.adminAuditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
      }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => ({
        id: row.id,
        adminId: row.adminId,
        username: row.username,
        role: row.role,
        method: row.method,
        path: row.path,
        action: row.action,
        detail: row.detail,
        ip: row.ip,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  // ---- catalog ----
  async listTextbooks() {
    return this.prisma.textbook.findMany({
      orderBy: [{ grade: 'asc' }, { volume: 'asc' }],
      include: { _count: { select: { units: true } } },
    });
  }

  async upsertTextbook(dto: UpsertTextbookDto) {
    return this.prisma.$transaction(async db => {
      const existing = await db.textbook.findUnique({ where: { id: dto.id } });
      if (existing && existing.grade !== dto.grade && await db.child.findFirst({
        where: { textbookId: { in: storedBookIds(dto.id) } }, select: { id: true },
      })) throw new BadRequestException('已有孩子在使用这本教材，请保留原年级或新建一本教材。');
      return db.textbook.upsert({
        where: { id: dto.id },
        create: dto,
        update: { name: dto.name, publisher: dto.publisher, grade: dto.grade, volume: dto.volume },
      });
    });
  }

  async deleteTextbook(id: string) {
    return this.prisma.$transaction(async db => {
      if (await db.unit.count({ where: { textbookId: id } })) {
        throw new BadRequestException('请先移除教材中的单元。');
      }
      if (await db.child.count({ where: { textbookId: { in: storedBookIds(id) } } })) {
        throw new BadRequestException('还有孩子使用这本教材，请先切换教材。');
      }
      const removed = await db.textbook.deleteMany({ where: { id, units: { none: {} } } });
      if (!removed.count) throw new NotFoundException('教材已变化，请刷新');
      return { ok: true };
    });
  }

  async listUnits(textbookId?: string) {
    return this.prisma.unit.findMany({
      where: textbookId ? { textbookId } : undefined,
      orderBy: { order: 'asc' },
      include: { _count: { select: { words: { where: { retired: false } } } } },
    });
  }

  async upsertUnit(dto: UpsertUnitDto) {
    return this.prisma.$transaction(async db => {
      if (!await db.textbook.findUnique({ where: { id: dto.textbookId } })) throw new NotFoundException('教材已变化，请重新选择。');
      const previous = await db.unit.findUnique({ where: { id: dto.id } });
      if (previous && previous.textbookId !== dto.textbookId) {
        throw new BadRequestException('该单元编号已属于另一本教材，请换一个新编号。');
      }
      return db.unit.upsert({
        where: { id: dto.id },
        create: { ...dto, free: true },
        update: { title: dto.title, order: dto.order, free: true },
      });
    });
  }

  async deleteUnit(id: string) {
    return this.prisma.$transaction(async db => {
      if (await db.word.count({ where: { unitId: id, retired: false } })) {
        throw new BadRequestException('该单元还有在用单词，请先移除单词。');
      }
      // A rolled-back import may leave invisible words that still own study
      // records. A cascade must not remove a child's learning history.
      const protectedWord = await db.word.findFirst({
        where: { unitId: id, OR: [
          { attempts: { some: {} } }, { reviewStates: { some: {} } },
          { wrongWords: { some: {} } }, { skills: { some: {} } },
        ] }, select: { id: true },
      });
      if (protectedWord) throw new BadRequestException('该单元仍有学习记录，已保留。');
      const removed = await db.unit.deleteMany({ where: { id } });
      if (!removed.count) throw new NotFoundException('单元已变化，请刷新。');
      return { ok: true };
    });
  }

  async listWords(params: {
    unitId?: string;
    q?: string;
    page?: number;
    pageSize?: number;
  }) {
    const { page, pageSize, skip } = this.pageOf(params.page, params.pageSize);
    const q = params.q?.trim();
    const where = {
      retired: false,
      ...(params.unitId ? { unitId: params.unitId } : {}),
      ...(q
        ? {
            OR: [
              { spelling: { contains: q } },
              { meaning: { contains: q } },
              { phonetic: { contains: q } },
            ],
          }
        : {}),
    };
    const [total, items] = await Promise.all([
      this.prisma.word.count({ where }),
      this.prisma.word.findMany({
        where,
        orderBy: [{sortOrder:'asc'},{ id:'asc' }],
        skip,
        take: pageSize,
      }),
    ]);
    return { items:items.map(versioned), total, page, pageSize };
  }

  async importPreview(dto: WordImportDto, db: Db.TransactionClient = this.prisma) {
    const unit = await db.unit.findUnique({ where: { id: dto.unitId } });
    if (!unit) throw new NotFoundException('选择的单元不存在');
    const lines = dto.rows.replace(/^\uFEFF/, '').split(/\r?\n/).map((line, index) => ({ line, number: index + 1 })).filter((row) => row.line.trim());
    const [first, second] = lines[0]?.line.split('\t').map(cell => cell.trim().toLowerCase()) ?? [];
    // “spelling” itself is a vocabulary word. Do not silently drop the first data row.
    if (first === '单词' || first === '拼写' ||
        (first === 'spelling' && /^(meaning|definition|translation|中文|中文释义|释义)$/.test(second))) lines.shift();
    if (!lines.length || lines.length > 100) throw new BadRequestException('每次请粘贴 1 至 100 行单词');
    const existing = await db.word.findMany({ where: { unitId: unit.id, retired: false }, orderBy: { id: 'asc' } });
    const seen = new Set<string>();
    const rows = [];
    for (const row of lines) {
      const cells = row.line.split('\t').map((cell) => cell.trim());
      const [spelling = '', meaning = '', phonetic, example] = cells;
      if (cells.length < 2 || cells.length > 4 || !/[A-Za-z]/.test(spelling) || !meaning || spelling.length > 80 || meaning.length > 200 || (phonetic?.length ?? 0) > 80 || (example?.length ?? 0) > 300) {
        throw new BadRequestException('第 ' + row.number + ' 行格式有误，应为单词、中文释义、可选音标和例句');
      }
      const key = spelling.normalize('NFC');
      if (seen.has(key)) throw new BadRequestException('第 ' + row.number + ' 行单词重复：' + spelling);
      seen.add(key);
      const matches = existing.filter((word) => word.spelling.normalize('NFC') === key);
      if (matches.length > 1) throw new BadRequestException('单元已有多个同名词，请逐条更正：' + spelling);
      const before = matches[0];
      const after = { spelling, meaning, phonetic: phonetic || before?.phonetic || '', example: example || before?.example || '' };
      rows.push({ before: before || null, after });
    }
    const previewId = createHash('sha256').update(JSON.stringify({ unitId: unit.id, rows })).digest('hex');
    return { unitId: unit.id, title: unit.title, previewId, rows };
  }

  async publishImport(dto: WordImportDto) {
    return this.prisma.$transaction(async (db) => {
      const preview = await this.importPreview(dto, db);
      if (preview.previewId !== dto.previewId) throw new BadRequestException('内容已变化，请重新预览后再发布');
      const changes = [];
      let position = await lastPosition(db, dto.unitId);
      for (const row of preview.rows) {
        const id = row.before?.id ?? newWordId(dto.unitId);
        if (row.before) await db.word.update({ where: { id }, data: row.after });
        else await db.word.create({ data: { id, unitId: dto.unitId, sortOrder: ++position, ...row.after } });
        const before = row.before && {
          spelling: row.before.spelling, meaning: row.before.meaning,
          phonetic: row.before.phonetic, example: row.before.example,
        };
        changes.push({ id, before, after: row.after });
      }
      const revision = await db.wordImportRevision.create({
        data: { unitId: dto.unitId, changes: JSON.stringify(changes) },
      });
      return { count: changes.length, revision: revision.sequence };
    });
  }

  async latestImport(unitId: string) {
    const record = await this.prisma.wordImportRevision.findFirst({
      where:{unitId, revertedAt:null},orderBy:{sequence:'desc'},
    });
    return { revision:record?.sequence, publishedAt:record?.publishedAt, count:record ? (JSON.parse(record.changes) as unknown[]).length : 0 };
  }

  async rollbackImport(unitId: string, target: number) {
    if (!Number.isSafeInteger(target) || target < 1) throw new BadRequestException('请核对要撤销的批次编号');
    return this.prisma.$transaction(async (db) => {
      const prior = await db.wordImportRevision.findFirst({where:{unitId,sequence:target}});
      if(!prior) throw new NotFoundException('未找到该单元的对应批次');
      if(prior.revertedAt) return { count:(JSON.parse(prior.changes) as unknown[]).length, revision:target, alreadyReverted:true };
      const revision = await db.wordImportRevision.findFirst({
        where: { unitId, revertedAt: null },
        orderBy: { sequence: 'desc' },
      });
      if (revision?.sequence !== target) throw new BadRequestException('期间已有新批次，请重新核对，不会撤销其他批次');
      const claimed = await db.wordImportRevision.updateMany({
        where: { sequence: revision.sequence, revertedAt: null },
        data: { revertedAt: new Date() },
      });
      if (!claimed.count) throw new BadRequestException('这次发布已撤销，请刷新词库');
      type Content = { spelling: string; meaning: string; phonetic: string; example: string };
      const changes = JSON.parse(revision.changes) as { id: string; before: Content | null; after: Content }[];
      for (const item of changes) {
        const changed = await db.word.updateMany({
          where: { id: item.id, unitId, retired: false, ...item.after },
          data: item.before ?? { retired: true },
        });
        if (!changed.count) throw new BadRequestException('发布后已有其他修改，请核对词库并逐条处理');
      }
      return { count: changes.length, revision: revision.sequence };
    });
  }

  async upsertWord(dto: UpsertWordDto) {
    const id = dto.id || newWordId(dto.unitId);
    return this.prisma.$transaction(async db => {
      if (!await db.unit.findUnique({ where: { id: dto.unitId } })) throw new NotFoundException('单元已变化，请重新选择。');
      const previous = await db.word.findUnique({ where: { id } });
      if (previous?.retired) throw new BadRequestException('该单词已移除，请刷新词表后再操作。');
      if (previous && previous.unitId !== dto.unitId) {
        throw new BadRequestException('该单词编号已在别的单元使用，请更换编号或留空自动生成。');
      }
      const content = { spelling: dto.spelling, phonetic: dto.phonetic, meaning: dto.meaning, example: dto.example };
      if (previous) {
        if (previous.spelling !== dto.spelling) throw new BadRequestException('更换单词请用新编号，避免继承旧的学习记录。');
        if (versioned(previous).expectedVersion !== dto.expectedVersion) {
          throw new BadRequestException('单词已更新或编号已占用，请在列表重新选择、核对后再保存。');
        }
        return versioned(await db.word.update({where:{id},data:content}));
      }
      if(dto.expectedVersion) throw new BadRequestException('原词条不存在，请重新检查。');
      return versioned(await db.word.create({data:{
        id, unitId:dto.unitId, sortOrder: 1 + await lastPosition(db,dto.unitId), ...content,
      }}));
    });
  }

  async deleteWord(id: string) {
    return this.prisma.$transaction(async db => {
      const word = await db.word.findFirst({
        where: { id, retired: false },
        select: { _count: { select: { wrongWords: true, reviewStates: true, attempts: true, skills: true } } },
      });
      if (!word) throw new NotFoundException('单词已移除，请刷新词表。');
      const related = Object.values(word._count).reduce((a, b) => a + b, 0);
      if (related) throw new BadRequestException(`该单词已有 ${related} 条学习相关记录，暂不可删除`);
      await db.word.update({ where: { id }, data: { retired: true } });
      return { ok: true };
    });
  }

  private pageOf(page?: number, pageSize?: number) {
    const size = Number.isSafeInteger(pageSize) ? Math.min(100, Math.max(1, Number(pageSize))) : 20;
    const p = Number.isSafeInteger(page) ? Math.min(Math.floor(2147483647 / size), Math.max(1, Number(page))) : 1;
    return { page: p, pageSize: size, skip: (p - 1) * size };
  }

  // ---- users / orders ----
  async listParents(params: { q?: string; page?: number; pageSize?: number }) {
    const { page, pageSize, skip } = this.pageOf(params.page, params.pageSize);
    const q = params.q?.trim();
    const where = q
      ? {
          OR: [
            { nickname: { contains: q } },
            { openid: { equals: q } },
            { id: { contains: q } },
          ],
        }
      : undefined;
    const [total, rows] = await Promise.all([
      this.prisma.parent.count({ where }),
      this.prisma.parent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
        include: {
          _count: { select: { children: true, orders: true } },
          membership: true,
        },
      }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => ({
        id: row.id,
        nickname: row.nickname,
        openid: row.openid.length>6 ? '••••'+row.openid.slice(-4) : '••••',
        childrenCount: row._count.children,
        ordersCount: row._count.orders,
        memberUntil: row.membership?.endAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async listChildren(params: { q?: string; page?: number; pageSize?: number }) {
    const { page, pageSize, skip } = this.pageOf(params.page, params.pageSize);
    const q = params.q?.trim();
    const where = q
      ? {
          OR: [
            { nickname: { contains: q } },
            { id: { contains: q } },
            { parent: { nickname: { contains: q } } },
          ],
        }
      : undefined;
    const [total, rows] = await Promise.all([
      this.prisma.child.count({ where }),
      this.prisma.child.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
        include: {
          parent: { select: { nickname: true } },
          wallet: true,
          _count: { select: { attempts: {where:{diagnosticOnly:false}} } },
        },
      }),
    ]);
    const ids=rows.map(c=>c.id);
    const [diag,sets]=await Promise.all([
      this.prisma.studyAttempt.groupBy({by:['childId'],where:{childId:{in:ids},diagnosticOnly:true},_count:{_all:true}}),
      this.prisma.practiceSession.groupBy({by:['childId'],where:{childId:{in:ids},result:{not:null}},_count:{_all:true}}),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => ({
        id: row.id,
        nickname: row.nickname,
        grade: row.grade,
        diagnostic:diag.find(d=>d.childId===row.id)?._count._all??0,
        sets:sets.find(s=>s.childId===row.id)?._count._all??0,
        parentNickname: row.parent.nickname,
        balance: row.wallet?.balance ?? 0,
        attempts: row._count.attempts,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async listOrders(params: {
    q?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  }) {
    const { page, pageSize, skip } = this.pageOf(params.page, params.pageSize);
    const q = params.q?.trim();
    const status = params.status?.trim();
    const where = {
      ...(status ? { status } : {}),
      ...(q
        ? {
            OR: [
              { planId: { contains: q } },
              { outTradeNo: { contains: q } },
              { parentId: { equals:q } },
              { id: { contains: q } },
              { parent: { nickname: { contains: q } } },
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
        include: { parent: { select: { nickname: true } } },
      }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => ({
        id: row.id,
        parentNickname: row.parent.nickname,
        planId: row.planId,
        amount: row.amount,
        status: row.status,
        channel: row.channel,
        outTradeNo: row.outTradeNo,
        paidAt: row.paidAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  // ---- shop / tasks (write = super) ----
  async listShop() {
    return this.prisma.shopItem.findMany({ orderBy: { price: 'asc' } });
  }

  async upsertShop(dto: UpsertShopItemDto) {
    const slot = SHOP_CATALOG.find(item => item.id === dto.id);
    if (dto.active !== false && (!slot || slot.category !== dto.category)) {
      throw new BadRequestException('小屋还不支持这个商品编号或分类，暂时只能保存为下架草稿。');
    }
    // The room uses predefined actions, never raw instructions from the editor.
    const roomAction = slot ? JSON.stringify(slot.roomAction) : dto.roomAction;
    const {id,name,category,price,desc,active}=dto;
    const fields={name,category,price,desc,roomAction,active};
    try {
      if(dto.mode==='edit')return await this.prisma.shopItem.update({where:{id},data:fields});
      if(dto.mode==='create')return await this.prisma.shopItem.create({data:{id,...fields}});
      throw new BadRequestException('请指定新增或编辑。');
    } catch(e) {
      if(e instanceof Db.PrismaClientKnownRequestError && ['P2002','P2025'].includes(e.code)) throw new BadRequestException('商品已删除或编号已使用，请刷新列表后核对。');
      throw e;
    }
  }

  async deleteShop(id: string) {
    if (SHOP_CATALOG.some(item => item.id === id)) throw new BadRequestException('内置商品请改为下架，保留已兑换的物品。');
    const deleted = await this.prisma.shopItem.deleteMany({ where: { id, inventory: { none: {} } } });
    if (!deleted.count) throw new BadRequestException('商品已被兑换或已移除。已兑换的商品请改为下架。');
    return { ok: true };
  }

  async listTasks() {
    return this.prisma.dailyTaskDef.findMany({ orderBy: { sort: 'asc' } });
  }

  async upsertTask(dto: UpsertTaskDto) {
    const { id, key, title, desc, metric, target, reward, sort } = dto;
    const fields = { key, title, desc, metric, target, reward, sort };
    try {
      if(dto.mode==='edit')return await this.prisma.dailyTaskDef.update({where:{id},data:{...fields,active:dto.active}});
      if(dto.mode==='create')return await this.prisma.dailyTaskDef.create({data:{id,...fields,active:dto.active}});
      throw new BadRequestException('请指定新增或编辑。');
    } catch (error) {
      if (error instanceof Db.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new BadRequestException('任务编号或标识已使用，请刷新后检查。');
      }
      if(error instanceof Db.PrismaClientKnownRequestError && error.code==='P2025') {
        throw new BadRequestException('任务已移除，请重新读取列表。');
      }
      throw error;
    }
  }

  async deleteTask(id: string) {
    if (DAILY_TASKS.some(item => item.id === id)) throw new BadRequestException('内置任务请改为停用，保留领奖历史。');
    const deleted = await this.prisma.dailyTaskDef.deleteMany({ where: { id, claims: { none: {} } } });
    if (!deleted.count) throw new BadRequestException('任务已有领奖记录或已移除。已领奖的任务请改为停用。');
    return { ok: true };
  }

  // ---- admins ----
  async listAdmins() {
    const rows = await this.prisma.adminUser.findMany({
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => this.adminAuth.toPublic(row));
  }

  async createAdmin(dto: CreateAdminDto) {
    this.assertNewAdminPassword(dto.password);
    const username = dto.username.trim();
    if (username.length < 3) throw new BadRequestException('用户名至少要有 3 个字符。');
    try {
      // One atomic insert handles a double click and two operators saving at once.
      const row = await this.prisma.adminUser.create({
        data: { id: randomUUID(), username, passwordHash: hashPassword(dto.password), role: dto.role, enabled: true },
      });
      return this.adminAuth.toPublic(row);
    } catch (error) {
      if (error instanceof Db.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new BadRequestException('用户名已存在');
      }
      throw error;
    }
  }

  async updateAdmin(
    id: string,
    dto: UpdateAdminDto,
    actor: { id: string; role: string },
  ) {
    if (dto.password !== undefined) this.assertNewAdminPassword(dto.password);
    const passwordHash = dto.password ? hashPassword(dto.password) : undefined;
    return this.prisma.$transaction(async db => {
      const current = await db.adminUser.findUnique({ where: { id: actor.id } });
      if (!current?.enabled || current.role !== 'SUPER_ADMIN') throw new ForbiddenException('管理员权限已变化');
      const row = await db.adminUser.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('管理员不存在');

      if (id === actor.id) {
        if (dto.enabled === false) {
          throw new BadRequestException('不能禁用自己的账号');
        }
        if (dto.role && dto.role !== row.role) {
          throw new BadRequestException('不能修改自己的角色');
        }
      }

      const nextRole = dto.role ?? row.role;
      const nextEnabled = dto.enabled ?? row.enabled;
      const demotingSuper =
        row.enabled && row.role === 'SUPER_ADMIN' &&
        (nextRole !== 'SUPER_ADMIN' || nextEnabled === false);
      if (demotingSuper) {
        const supers = await db.adminUser.count({
          where: { role: 'SUPER_ADMIN', enabled: true },
        });
        if (supers <= 1) {
          throw new BadRequestException('至少保留一名启用的超级管理员');
        }
      }

      const updated = await db.adminUser.update({
        where: { id },
        data: {
          role: nextRole,
          enabled: nextEnabled,
          passwordHash,
        },
      });
      return this.adminAuth.toPublic(updated);
    });
  }

  private assertNewAdminPassword(password: string) {
    if (process.env.NODE_ENV === 'production' && isPublishedAdminPassword(password)) {
      throw new BadRequestException('请使用独立密码，正式环境禁止使用开发演示密码');
    }
  }

  async manualCredits(childId:string, eventId?:string) {
    if(eventId!==undefined && (typeof eventId!=='string'||eventId.length>200))throw new BadRequestException('操作编号过长');
    const rows=await this.prisma.walletLedger.findMany({
      where:{childId,delta:{gt:0},...(eventId?{eventId}:{}),
        NOT:['study:','task:','checkin:','buy:'].map(prefix=>({eventId:{startsWith:prefix}}))},
      select:{eventId:true,delta:true,balanceAfter:true,createdAt:true},
      orderBy:[{createdAt:'desc'},{id:'desc'}],take:20,
    });
    return {items:rows};
  }

  async privacyTickets() {
    return this.prisma.familyCredential.findMany({
      where:{reviewTicket:{not:null}},
      select:{parentId:true,reviewTicket:true,reviewOpenedAt:true,reviewSeenAt:true},
      orderBy:[{reviewSeenAt:'asc'},{reviewOpenedAt:'asc'}],take:100
    });
  }

  async acknowledgePrivacy(ticket:string) {
    const result=await this.prisma.familyCredential.updateMany({
      where:{reviewTicket:ticket,reviewSeenAt:null},data:{reviewSeenAt:new Date()}
    });
    return {updated:result.count};
  }

  async creditWallet(childId: string, dto: WalletCreditDto) {
    const child = await this.store.findChild(childId);
    if (!child) throw new NotFoundException('孩子不存在');
    const eventId = dto.eventId?.trim() || `admin-credit:${childId}:${randomUUID()}`;
    // Older manual receipts remain valid. Internal ledger prefixes are reserved.
    if (/^(?:study|task|checkin|buy):/.test(eventId)) {
      throw new BadRequestException('手动发放不能使用系统积分编号。');
    }
    return this.wallet.credit({
      childId,
      eventId,
      amount: dto.amount,
      reason: dto.reason || '后台手动加积分',
    });
  }
}
