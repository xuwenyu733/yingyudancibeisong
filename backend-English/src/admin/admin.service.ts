import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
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
import { hashPassword, isPublishedAdminPassword, validNewAdminPassword } from './password';
import { createHash } from 'crypto';
import { Prisma as Db } from '@prisma/client';
import { DAILY_TASKS, LIMITS, SHOP_CATALOG, TEXTBOOKS, UNITS } from '../data/seed';
import {
  checkVersion,
  digest,
  revision as withVersion,
  parseTable,
  spellingKey,
  senseKey,
  validateContent,
} from './content-review';
import { mediaPreview } from './content-review';
import { pepBooks, pepUnits, currentCatalogId } from '../data/pep-catalog';
import { WordImportDto } from './dto/word-import.dto';
import { auditRoute, auditDetail, retentionThreshold } from './audit-view';

// Use public status and the revocation counter only. Never derive an editor
// identifier from a password, password hash or authorization token.
function staffVersion(row: { id: string; role: string; enabled: boolean; sessionRevision: number }) {
  return digest([row.id, row.role, row.enabled, row.sessionRevision]);
}

// Some families still store a demo ID that the study screens resolve to
// its replacement book. Protect those readers as well as direct references.
function storedBookIds(id: string) {
  const aliases = TEXTBOOKS.filter((book) => book.id !== id && currentCatalogId(book.id) === id);
  return [id, ...aliases.map((book) => book.id)];
}

function newWordId(unitId: string) {
  // Keep the generated ID within the same 128-character limit as a saved answer.
  const suffix = randomUUID();
  return unitId.length + suffix.length + 2 <= 128 ? unitId + '-w' + suffix : 'w-' + suffix;
}

function versioned(row: {
  id: string;
  unitId: string;
  spelling: string;
  meaning: string;
  phonetic: string;
  example: string;
}) {
  const { id, unitId, spelling, meaning, phonetic, example } = row;
  const expectedVersion = createHash('sha256')
    .update(JSON.stringify([id, unitId, spelling, meaning, phonetic, example]))
    .digest('hex');
  return { id, unitId, spelling, meaning, phonetic, example, expectedVersion };
}

async function lastPosition(db: Db.TransactionClient, unitId: string) {
  const data = await db.word.aggregate({ where: { unitId }, _max: { sortOrder: true } });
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

    return this.prisma.$transaction(async (tx) => {
      const minute = new Date(now.valueOf() - 30 * 60000);
      const dueScope = { nextReviewAt: { lte: now }, word: { retired: false } };
      const period = { createdAt: { gte: since, lte: now } };
      const [
        opened,
        finished,
        due,
        formal,
        diagnostic,
        unsettled,
        dueGroups,
        methods,
        quiet,
        unseen,
        delayed,
        retained,
      ] = await Promise.all([
        tx.practiceSession.count({ where: period }),
        tx.practiceSession.count({ where: { ...period, result: { not: null } } }),
        tx.reviewState.count({ where: { nextReviewAt: { lte: now }, word: { retired: false } } }),
        tx.studyAttempt.count({
          where: { day: { gte: first, lte: shanghaiDate(now) }, diagnosticOnly: false },
        }),
        tx.studyAttempt.count({
          where: { day: { gte: first, lte: shanghaiDate(now) }, diagnosticOnly: true },
        }),
        tx.practiceSession.groupBy({
          by: ['mode'],
          where: { ...period, result: null },
          _count: { _all: true },
        }),
        tx.reviewState.groupBy({
          by: ['childId'],
          where: dueScope,
          _min: { nextReviewAt: true },
          _count: { _all: true },
        }),
        tx.studyAttempt.groupBy({
          by: ['answerSupport'],
          where: { day: { gte: first, lte: shanghaiDate(now) }, diagnosticOnly: false },
          _count: { _all: true },
        }),
        tx.practiceSession.count({
          where: { ...period, result: null, checkpoint: { is: { updatedAt: { lt: minute } } } },
        }),
        tx.practiceSession.count({ where: { ...period, result: null, checkpoint: null } }),
        tx.studyAttempt.count({
          where: {
            day: { gte: first, lte: shanghaiDate(now) },
            recallAssessment: true,
            outsideWindow: false,
            recentExposure: false,
          },
        }),
        tx.studyAttempt.count({
          where: {
            day: { gte: first, lte: shanghaiDate(now) },
            recallAssessment: true,
            outsideWindow: false,
            recentExposure: false,
            correct: true,
            assisted: false,
            readingFallback: false,
            answerSupport: 'independent',
          },
        }),
      ]);
      const includeFamilies = actor.role !== 'EDITOR';
      const [parents, children, words, orders, paid, statusGroups, recentAudits] = await Promise.all([
        includeFamilies ? tx.parent.count() : 0,
        includeFamilies ? tx.child.count() : 0,
        tx.word.count({ where: { retired: false } }),
        includeFamilies ? tx.order.count() : 0,
        includeFamilies ? tx.order.count({ where: { status: 'paid' } }) : 0,
        includeFamilies ? tx.order.groupBy({
          by: ['status'],
          _count: { _all: true },
        }) : [],

        tx.adminAuditLog.findMany({
          where: actor.role === 'SUPER_ADMIN' ? {} : { adminId: actor.id },
          select: { id: true, username: true, action: true, path: true, createdAt: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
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
      // Aggregate in the database, using explicit Shanghai day boundaries even for older ISO timestamps.
      for (const [day, bucket] of dayMap) {
        if (!includeFamilies) break;
        const start = new Date(day + 'T00:00:00+08:00');
        const where = { createdAt: { gte: start, lt: new Date(start.getTime() + 86400000), lte: now } };
        const daily = await tx.order.groupBy({ by: ['status'], where, _count: { _all: true } });
        for (const item of daily) {
          bucket.total += item._count._all;
          if (item.status === 'paid') bucket.paid += item._count._all;
        }
      }
      const loads = dueGroups.map((x) => x._count._all).sort((a, b) => a - b);
      const middle = Math.floor(loads.length / 2);
      const median = loads.length ? (loads[middle] + loads[Math.floor((loads.length - 1) / 2)]) / 2 : 0;
      const oldest = dueGroups.reduce(
        (days, x) => Math.max(days, Math.floor((+now - +(x._min.nextReviewAt ?? now)) / 86400000)),
        0,
      );
      const last7Days = [...dayMap.entries()].map(([day, value]) => ({
        day,
        total: value.total,
        paid: value.paid,
      }));

      return {
        parents,
        children,
        words,
        learning: {
          opened,
          finished,
          due,
          formal,
          diagnostic,
          quiet,
          unseen,
          duePeople: loads.length,
          median,
          oldest,
          delayed,
          retained,
          methods: methods.map((m) => ({ name: m.answerSupport || '未知', count: m._count._all })),
          unsettled: unsettled.map((row) => ({ mode: row.mode, count: row._count._all })),
        },
        orders,
        paidOrders: paid,
        orderByStatus,
        last7Days,
        recentAudits: recentAudits.map((row) => ({
          id: row.id,
          username: row.username,
          action: row.action,
          path: auditRoute(row.path),
          createdAt: row.createdAt.toISOString(),
        })),
      };
    });
  }

  async auditRetention() {
    const days = Number(process.env.ADMIN_AUDIT_RETENTION_DAYS);
    const ipDays = Number(process.env.ADMIN_IP_RETENTION_DAYS);
    const limit = retentionThreshold(days), ipLimit = retentionThreshold(ipDays);
    const [pending, expired, addresses] = await Promise.all([
      this.prisma.adminAuditQueue.count(),
      limit ? this.prisma.adminAuditLog.count({ where: { createdAt: { lt: limit } } }) : 0,
      ipLimit
        ? this.prisma.adminAuditLog.count({ where: { createdAt: { lt: ipLimit }, ip: { not: '' } } })
        : 0,
    ]);
    return { pending, days: limit ? days : null, ipDays: ipLimit ? ipDays : null, expired, addresses };
  }

  async listAudits(params: {
    until?: string;
    q?: string;
    page?: number;
    pageSize?: number;
    start?: string;
    end?: string;
    method?: string;
    outcome?: string;
    action?: string;
  }) {
    const { page, pageSize, skip } = this.pageOf(params.page, params.pageSize);
    const q = params.q?.trim();
    const until = this.cutoff(params.until);
    const day = (text?: string) => {
      if (!text) return;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new BadRequestException('请检查日期');
      const date = new Date(text + 'T00:00:00+08:00');
      if (!Number.isFinite(+date) || shanghaiDate(date) !== text) throw new BadRequestException('请检查日期');
      return date;
    };
    const start = day(params.start),
      end = day(params.end);
    if (end && start && end < start) throw new BadRequestException('结束日期不能早于开始日期');
    const where: Db.AdminAuditLogWhereInput = {
      createdAt: { gte: start, lte: until, lt: end ? new Date(+end + 86400000) : undefined },
      method: params.method || undefined,
      action: params.action ? { contains: params.action } : undefined,
      detail: params.outcome ? { contains: '"outcome":"' + params.outcome } : undefined,
      ...(q
        ? {
            OR: [
              { username: { contains: q } },
              { action: { contains: q } },
              { path: { contains: q } },
              { detail: { contains: q } },
            ],
          }
        : {}),
    };
    const ipLimit = retentionThreshold(Number(process.env.ADMIN_IP_RETENTION_DAYS));
    const [total, rows] = await Promise.all([
      this.prisma.adminAuditLog.count({ where }),
      this.prisma.adminAuditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
      }),
    ]);
    return {
      total,
      until: String(+until),
      page,
      pageSize,
      items: rows.map((row) => ({
        id: row.id,
        adminId: row.adminId,
        username: row.username,
        role: row.role,
        method: row.method,
        path: auditRoute(row.path),
        action: row.action,
        detail: auditDetail(row.detail),
        ip: ipLimit && row.createdAt < ipLimit ? '' : row.ip,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  // ---- catalog ----
  async listTextbooks() {
    return (
      await this.prisma.textbook.findMany({
        orderBy: [{ grade: 'asc' }, { volume: 'asc' }],
        include: { _count: { select: { units: true } } },
      })
    ).map((row) => ({
      ...withVersion(row),
      locked: [...pepBooks, ...TEXTBOOKS].some((t) => t.id === row.id),
    }));
  }

  async upsertTextbook(dto: UpsertTextbookDto) {
    return this.prisma.$transaction(async (db) => {
      const existing = await db.textbook.findUnique({ where: { id: dto.id } });
      checkVersion(existing, dto.expectedVersion);
      if (
        existing &&
        existing.grade !== dto.grade &&
        (await db.child.findFirst({
          where: { textbookId: { in: storedBookIds(dto.id) } },
          select: { id: true },
        }))
      )
        throw new BadRequestException('已有孩子在使用这本教材，请保留原年级或新建一本教材。');
      const { id, name, publisher, grade, volume } = dto;
      return withVersion(
        await db.textbook.upsert({
          where: { id: dto.id },
          create: { id, name, publisher, grade, volume },
          update: { name: dto.name, publisher: dto.publisher, grade: dto.grade, volume: dto.volume },
        }),
      );
    });
  }

  async deleteTextbook(id: string, expectedVersion: string) {
    if ([...pepBooks, ...TEXTBOOKS].some((t) => t.id === id))
      throw new BadRequestException('内置教材不能删除，请调整在用词条。');
    return this.prisma.$transaction(async (db) => {
      const current = await db.textbook.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('教材已移除，请刷新。');
      checkVersion(current, expectedVersion);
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
    return (
      await this.prisma.unit.findMany({
        where: textbookId ? { textbookId } : undefined,
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        include: { _count: { select: { words: { where: { retired: false } } } } },
      })
    ).map((row) => ({ ...withVersion(row), locked: [...pepUnits, ...UNITS].some((t) => t.id === row.id) }));
  }

  async upsertUnit(dto: UpsertUnitDto) {
    return this.prisma.$transaction(async (db) => {
      if (!(await db.textbook.findUnique({ where: { id: dto.textbookId } })))
        throw new NotFoundException('教材已变化，请重新选择。');
      const previous = await db.unit.findUnique({ where: { id: dto.id } });
      if (previous && previous.textbookId !== dto.textbookId) {
        throw new BadRequestException('该单元编号已属于另一本教材，请换一个新编号。');
      }
      checkVersion(previous, dto.expectedVersion);
      const duplicate = await db.unit.findFirst({
        where: { textbookId: dto.textbookId, id: { not: dto.id }, order: dto.order },
      });
      if (duplicate) throw new BadRequestException('顺序已被「' + duplicate.title + '」使用，请选择空位。');
      return withVersion(
        await db.unit.upsert({
          where: { id: dto.id },
          create: { id: dto.id, title: dto.title, textbookId: dto.textbookId, order: dto.order, free: true },
          update: { title: dto.title, order: dto.order, free: true },
        }),
      );
    });
  }

  async deleteUnit(id: string, expectedVersion: string) {
    if ([...pepUnits, ...UNITS].some((t) => t.id === id))
      throw new BadRequestException('内置单元不能直接删除，请停用其中的单词。');
    return this.prisma.$transaction(async (db) => {
      const current = await db.unit.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('单元已移除，请刷新。');
      checkVersion(current, expectedVersion);
      if (await db.word.count({ where: { unitId: id, retired: false } })) {
        throw new BadRequestException('该单元还有在用单词，请先移除单词。');
      }
      // A rolled-back import may leave invisible words that still own study
      // records. A cascade must not remove a child's learning history.
      const protectedWord = await db.word.findFirst({
        where: {
          unitId: id,
          OR: [
            { attempts: { some: {} } },
            { reviewStates: { some: {} } },
            { wrongWords: { some: {} } },
            { skills: { some: {} } },
          ],
        },
        select: { id: true },
      });
      if (protectedWord) throw new BadRequestException('该单元仍有学习记录，已保留。');
      const removed = await db.unit.deleteMany({ where: { id } });
      if (!removed.count) throw new NotFoundException('单元已变化，请刷新。');
      return { ok: true };
    });
  }

  async listWords(params: { unitId?: string; q?: string; page?: number; pageSize?: number }) {
    const { page, pageSize, skip } = this.pageOf(params.page, params.pageSize);
    const q = params.q?.trim();
    const where = {
      retired: false,
      ...(params.unitId ? { unitId: params.unitId } : {}),
      ...(q
        ? {
            OR: [{ spelling: { contains: q } }, { meaning: { contains: q } }, { phonetic: { contains: q } }],
          }
        : {}),
    };
    const [total, items] = await Promise.all([
      this.prisma.word.count({ where }),
      this.prisma.word.findMany({
        where,
        include: { unit: { select: { title: true, textbook: { select: { name: true } } } } },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        skip,
        take: pageSize,
      }),
    ]);
    return {
      items: items.map((r) => ({ ...versioned(r), location: r.unit.textbook.name + ' · ' + r.unit.title })),
      total,
      page,
      pageSize,
    };
  }

  async importPreview(dto: WordImportDto, db: Db.TransactionClient = this.prisma) {
    const unit = await db.unit.findUnique({ where: { id: dto.unitId }, include: { textbook: true } });
    if (!unit) throw new BadRequestException('选择的单元不存在');
    const lines = parseTable(dto.rows);
    const existing = await db.word.findMany({
      where: { unitId: unit.id, retired: false },
      orderBy: { id: 'asc' },
      select: { id: true, unitId: true, spelling: true, meaning: true, phonetic: true, example: true },
    });
    const byText = new Map<string, typeof existing>();
    for (const w of existing) {
      const key = spellingKey(w.spelling);
      const group = byText.get(key) ?? [];
      group.push(w);
      byText.set(key, group);
    }
    const seen = new Set<string>();
    const rows = lines.map(({ cells, number }) => {
      if (cells.length < 2 || cells.length > 5)
        throw new BadRequestException('第 ' + number + ' 行需要 2 至 5 列。');
      const [raw, meaning, ipa, sentence, choice] = cells;
      const spelling = spellingKey(raw);
      const matches = byText.get(spelling) ?? [];
      const sameMeaning = matches.filter((w) => w.meaning === meaning);
      const before =
        choice === '新增'
          ? null
          : choice
            ? matches.find((w) => w.id === choice)
            : matches.length === 1
              ? matches[0]
              : sameMeaning.length === 1
                ? sameMeaning[0]
                : null;
      if (choice && choice !== '新增' && !before)
        throw new BadRequestException('第 ' + number + ' 行指定的词号与拼写不匹配。');
      const needsChoice = !choice && matches.length > 1 && !before;
      if (choice === '新增' && sameMeaning.length)
        throw new BadRequestException('第 ' + number + ' 行已存在同义项。');
      // Two explicitly added senses may have the same spelling but must
      // remain different meanings. Ambiguous automatic matches stay blocked.
      const rowKey = JSON.stringify([spelling, choice || '', choice === '新增' ? meaning : '']);
      if (seen.has(rowKey) || (before && seen.has('id:' + before.id)))
        throw new BadRequestException('第 ' + number + ' 行目标重复，请检查拼写和空格。');
      seen.add(rowKey);
      if (before) seen.add('id:' + before.id);
      const keep = before?.meaning === meaning;
      const cell = (s: string | undefined, old: string | undefined) =>
        s === '[清空]' ? '' : s || (keep ? old : '') || '';
      const after = {
        spelling,
        meaning,
        phonetic: cell(ipa, before?.phonetic),
        example: cell(sentence, before?.example),
      };
      validateContent(spelling, meaning, after.phonetic, after.example, number);
      const changed =
        !before || Object.entries(after).some(([k, v]) => before[k as keyof typeof after] !== v);
      const media = mediaPreview({ ...after, unitId: unit.id, id: before?.id || 'new' });
      const previousMedia = before ? mediaPreview(before) : null;
      return {
        number,
        before: before || null,
        after,
        changed,
        media,
        previousMedia,
        needsChoice,
        candidates: needsChoice ? matches.map((w) => ({ id: w.id, meaning: w.meaning })) : [],
      };
    });
    const replaced = new Set(rows.filter(row => row.changed && row.before).map(row => row.before!.id));
    const occupied = new Set(existing.filter(word => !replaced.has(word.id)).map(senseKey));
    for (const row of rows) {
      if (!row.changed || row.needsChoice) continue;
      const key = senseKey(row.after);
      if (occupied.has(key)) {
        throw new BadRequestException('第 ' + row.number + ' 行的拼写与释义重复，请核对本单元和本批词表。');
      }
      occupied.add(key);
    }
    const previewId = digest({ unit, rows });
    return { unitId: unit.id, title: unit.textbook.name + ' · ' + unit.title, previewId, rows };
  }

  async publishImport(dto: WordImportDto) {
    return this.prisma.$transaction(
      async (db) => {
        const preview = await this.importPreview(dto, db);
        if (preview.previewId !== dto.previewId)
          throw new BadRequestException('内容已变化，请重新预览后再发布');
        if (preview.rows.some((x) => x.needsChoice))
          throw new BadRequestException('请按预览的词号区分同名词或注明新增。');
        if (preview.rows.some((x) => x.media.checkSentence) && !dto.checkedExamples)
          throw new BadRequestException('部分例句没有找到目标词，请人工核对。');
        const changes = [];
        const additions: Db.WordCreateManyInput[] = [];
        let position = await lastPosition(db, dto.unitId);
        for (const row of preview.rows) {
          if (!row.changed) continue;
          const id = row.before?.id ?? newWordId(dto.unitId);
          if (row.before) await db.word.update({ where: { id }, data: row.after });
          else additions.push({ id, unitId: dto.unitId, sortOrder: ++position, ...row.after });
          const before = row.before && {
            spelling: row.before.spelling,
            meaning: row.before.meaning,
            phonetic: row.before.phonetic,
            example: row.before.example,
          };
          changes.push({ id, before, after: row.after });
        }
        if (!changes.length) return { count: 0, revision: null };
        if (additions.length) await db.word.createMany({ data: additions });
        const revision = await db.wordImportRevision.create({
          data: { unitId: dto.unitId, changes: JSON.stringify(changes) },
        });
        return { count: changes.length, revision: revision.sequence };
      },
      { timeout: 15000 },
    );
  }

  async exportSnapshot() {
    const words = await this.prisma.word.findMany({
      where: { retired: false },
      orderBy: [{ unitId: 'asc' }, { sortOrder: 'asc' }, { id: 'asc' }],
      include: { unit: { select: { title: true, textbook: { select: { name: true } } } } },
    });
    return {
      format: 'wq-catalog-v1',
      createdAt: new Date().toISOString(),
      items: words.map(({ id, unitId, spelling, meaning, phonetic, example, unit }) => ({
        id,
        unitId,
        spelling,
        meaning,
        phonetic,
        example,
        book: unit.textbook.name,
        unitTitle: unit.title,
      })),
    };
  }

  async latestImport(unitId: string) {
    const record = await this.prisma.wordImportRevision.findFirst({
      where: { unitId, revertedAt: null },
      orderBy: { sequence: 'desc' },
    });
    return {
      revision: record?.sequence,
      publishedAt: record?.publishedAt,
      count: record ? (JSON.parse(record.changes) as unknown[]).length : 0,
    };
  }

  async rollbackImport(unitId: string, target: number, keepEdited = false) {
    if (!Number.isSafeInteger(target) || target < 1) throw new BadRequestException('请核对要撤销的批次编号');
    return this.prisma.$transaction(async (db) => {
      const prior = await db.wordImportRevision.findFirst({ where: { unitId, sequence: target } });
      if (!prior) throw new NotFoundException('未找到该单元的对应批次');
      if (prior.revertedAt)
        return {
          count: (JSON.parse(prior.changes) as unknown[]).length,
          revision: target,
          alreadyReverted: true,
        };
      const revision = await db.wordImportRevision.findFirst({
        where: { unitId, revertedAt: null },
        orderBy: { sequence: 'desc' },
      });
      if (revision?.sequence !== target)
        throw new BadRequestException('期间已有新批次，请重新核对，不会撤销其他批次');
      const claimed = await db.wordImportRevision.updateMany({
        where: { sequence: revision.sequence, revertedAt: null },
        data: { revertedAt: new Date() },
      });
      if (!claimed.count) throw new BadRequestException('这次发布已撤销，请刷新词库');
      type Content = { spelling: string; meaning: string; phonetic: string; example: string };
      const changes = JSON.parse(revision.changes) as {
        id: string;
        before: Content | null;
        after: Content;
      }[];
      const preserved: string[] = [];
      const restored = new Set<string>();
      for (const item of changes) {
        const changed = await db.word.updateMany({
          where: { id: item.id, unitId, retired: false, ...item.after },
          data: item.before ?? { retired: true },
        });
        if (!changed.count) {
          if (!keepEdited) throw new BadRequestException('发布后已有其他修改，请选择保留这些编辑再撤销。');
          preserved.push(item.after.spelling);
        } else if (item.before) restored.add(senseKey(item.before));
      }
      // Compare the final transaction state, not an intermediate row in a
      // multi-row correction. A collision must leave the whole batch intact.
      if (restored.size) {
        const active = await db.word.findMany({
          where: {unitId, retired:false},select:{spelling:true,meaning:true},
        });
        const matched = new Set<string>();
        for (const current of active) {
          const key = senseKey(current);
          if (!restored.has(key)) continue;
          if (matched.has(key)) throw new BadRequestException('撤销会产生重复词义，请先核对后续新增的词条。本批次仍保留。');
          matched.add(key);
        }
      }
      return { count: changes.length - preserved.length, revision: revision.sequence, preserved };
    });
  }

  async upsertWord(dto: UpsertWordDto) {
    dto = { ...dto, spelling: spellingKey(dto.spelling), meaning: dto.meaning.trim() };
    validateContent(dto.spelling, dto.meaning, dto.phonetic, dto.example);
    const id = dto.id || (dto.requestId ? 'new-' + dto.requestId : newWordId(dto.unitId));
    return this.prisma.$transaction(async (db) => {
      if (!(await db.unit.findUnique({ where: { id: dto.unitId } })))
        throw new NotFoundException('单元已变化，请重新选择。');
      const previous = await db.word.findUnique({ where: { id } });
      if (previous?.retired) throw new BadRequestException('该单词已移除，请刷新词表后再操作。');
      if (previous && previous.unitId !== dto.unitId) {
        throw new BadRequestException('该单词编号已在别的单元使用，请更换编号或留空自动生成。');
      }
      const content = {
        spelling: dto.spelling,
        phonetic: dto.phonetic,
        meaning: dto.meaning,
        example: dto.example,
      };
      if (previous) {
        if (
          !dto.id &&
          dto.requestId &&
          Object.entries(content).every(([k, v]) => previous[k as keyof typeof content] === v)
        )
          return versioned(previous);
        if (previous.spelling !== dto.spelling)
          throw new BadRequestException('更换单词请用新编号，避免继承旧的学习记录。');
        if (versioned(previous).expectedVersion !== dto.expectedVersion) {
          throw new BadRequestException('单词已更新或编号已占用，请在列表重新选择、核对后再保存。');
        }
        if (previous.meaning !== content.meaning) {
          const peers = await db.word.findMany({
            where: { unitId: dto.unitId, retired: false, spelling: content.spelling, id: { not: id } },
            select: { meaning: true },
          });
          if (peers.some(peer => peer.meaning.trim().normalize('NFC') === content.meaning.normalize('NFC'))) {
            throw new BadRequestException('本单元另有相同拼写和释义，请核对原词条。');
          }
        }
        return versioned(await db.word.update({ where: { id }, data: content }));
      }
      if (dto.expectedVersion) throw new BadRequestException('原词条不存在，请重新检查。');
      const equivalent = await db.word.findFirst({
        where: { unitId: dto.unitId, retired: false, meaning: dto.meaning, spelling: dto.spelling },
      });
      if (equivalent) {
        if (
          !dto.id &&
          !dto.requestId &&
          equivalent.phonetic === dto.phonetic &&
          equivalent.example === dto.example
        )
          return versioned(equivalent);
        throw new BadRequestException('本单元已有相同拼写和释义，请在列表中编辑。');
      }
      return versioned(
        await db.word.create({
          data: {
            id,
            unitId: dto.unitId,
            sortOrder: 1 + (await lastPosition(db, dto.unitId)),
            ...content,
          },
        }),
      );
    });
  }

  async deleteWord(id: string, expectedVersion: string) {
    return this.prisma.$transaction(async (db) => {
      const word = await db.word.findFirst({
        where: { id, retired: false },
        include: {
          _count: { select: { wrongWords: true, reviewStates: true, attempts: true, skills: true } },
        },
      });
      if (!word) throw new NotFoundException('单词已移除，请刷新词表。');
      if (versioned(word).expectedVersion !== expectedVersion)
        throw new BadRequestException('单词内容已经变更，请重新查看拼写与释义后再决定是否删除。');
      const related = Object.values(word._count).reduce((a, b) => a + b, 0);
      if (related) throw new BadRequestException(`该单词已有 ${related} 条学习相关记录，暂不可删除`);
      await db.word.update({ where: { id }, data: { retired: true } });
      return { ok: true };
    });
  }

  private cutoff(value?: string) {
    const stamp = value ? Number(value) : Date.now();
    if (!Number.isSafeInteger(stamp) || stamp < 1 || stamp > Date.now() + 5000)
      throw new BadRequestException('请重新开始查询');
    return new Date(stamp);
  }
  private pageOf(page?: number, pageSize?: number) {
    const size = Number.isSafeInteger(pageSize) ? Math.min(100, Math.max(1, Number(pageSize))) : 20;
    const p = Number.isSafeInteger(page)
      ? Math.min(Math.floor(2147483647 / size), Math.max(1, Number(page)))
      : 1;
    return { page: p, pageSize: size, skip: (p - 1) * size };
  }

  // ---- users / orders ----
  async listParents(params: { until?: string; q?: string; page?: number; pageSize?: number }) {
    const { page, pageSize, skip } = this.pageOf(params.page, params.pageSize);
    const q = params.q?.trim();
    const until = this.cutoff(params.until);
    const criteria = q
      ? {
          OR: [{ nickname: { contains: q } }, { openid: { equals: q } }, { id: { contains: q } }],
        }
      : undefined;
    const where = { ...criteria, createdAt: { lte: until } };
    const [total, rows] = await Promise.all([
      this.prisma.parent.count({ where }),
      this.prisma.parent.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
        select: {
          id: true, nickname: true, openid: true, createdAt: true,
          _count: { select: { children: true, orders: true } },
        },
      }),
    ]);
    return {
      total,
      until: String(+until),
      page,
      pageSize,
      items: rows.map((row) => ({
        id: row.id,
        nickname: row.nickname,
        openid: row.openid.length > 6 ? '••••' + row.openid.slice(-4) : '••••',
        childrenCount: row._count.children,
        ordersCount: row._count.orders,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async listChildren(params: { until?: string; q?: string; page?: number; pageSize?: number }) {
    const { page, pageSize, skip } = this.pageOf(params.page, params.pageSize);
    const q = params.q?.trim();
    const until = this.cutoff(params.until);
    const criteria = q
      ? {
          OR: [
            { nickname: { contains: q } },
            { id: { contains: q } },
            { parent: { nickname: { contains: q } } },
          ],
        }
      : undefined;
    const where = { ...criteria, createdAt: { lte: until } };
    const [total, rows] = await Promise.all([
      this.prisma.child.count({ where }),
      this.prisma.child.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
        select: {
          id: true, nickname: true, grade: true, createdAt: true,
          parent: { select: { nickname: true } },
          wallet: { select: { balance: true } },
          _count: { select: { attempts: { where: { diagnosticOnly: false } } } },
        },
      }),
    ]);
    const ids = rows.map((c) => c.id);
    const [diag, sets] = await Promise.all([
      this.prisma.studyAttempt.groupBy({
        by: ['childId'],
        where: { childId: { in: ids }, diagnosticOnly: true },
        _count: { _all: true },
      }),
      this.prisma.practiceSession.groupBy({
        by: ['childId'],
        where: { childId: { in: ids }, result: { not: null } },
        _count: { _all: true },
      }),
    ]);
    return {
      total,
      until: String(+until),
      page,
      pageSize,
      items: rows.map((row) => ({
        id: row.id,
        nickname: row.nickname,
        grade: row.grade,
        diagnostic: diag.find((d) => d.childId === row.id)?._count._all ?? 0,
        sets: sets.find((s) => s.childId === row.id)?._count._all ?? 0,
        parentNickname: row.parent.nickname,
        balance: row.wallet?.balance ?? 0,
        attempts: row._count.attempts,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async listOrders(params: {
    parentId?: string;
    until?: string;
    q?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  }, includeMerchantReference = false) {
    const { page, pageSize, skip } = this.pageOf(params.page, params.pageSize);
    const q = params.q?.trim();
    const until = this.cutoff(params.until);
    const status = params.status?.trim();
    const where = {
      createdAt: { lte: until },
      ...(status ? { status } : {}),
      ...(params.parentId !== undefined ? { parentId: params.parentId } : {}),
      ...(q
        ? {
            OR: [
              { planId: { contains: q } },
              { outTradeNo: includeMerchantReference ? { contains: q } : { equals: q } },
              { parentId: { equals: q } },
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
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
        select: {
          id: true, planId: true, amount: true, status: true, channel: true,
          paidAt: true, createdAt: true, outTradeNo: includeMerchantReference,
          parent: { select: { nickname: true } },
        },
      }),
    ]);
    return {
      total,
      until: String(+until),
      page,
      pageSize,
      items: rows.map((row) => ({
        id: row.id,
        parentNickname: row.parent.nickname,
        planId: row.planId,
        amount: row.amount,
        status: row.status,
        channel: row.channel,
        outTradeNo: includeMerchantReference ? row.outTradeNo : null,
        paidAt: row.paidAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  // ---- shop / tasks (write = super) ----
  async listShop() {
    const data = await this.prisma.shopItem.findMany({
      orderBy: [{ price: 'asc' }, { id: 'asc' }],
      include: { _count: { select: { inventory: true } } },
    });
    return data.map((row) => {
      const slot = SHOP_CATALOG.find(x => x.id === row.id);
      return {
        ...withVersion(row),
        boundCategory: slot?.category,
        supported: slot?.category === row.category,
        locked: !!slot || row._count.inventory > 0,
      };
    });
  }

  async upsertShop(dto: UpsertShopItemDto) {
    const slot = SHOP_CATALOG.find((item) => item.id === dto.id);
    if (dto.active !== false && (!slot || slot.category !== dto.category)) {
      throw new BadRequestException('小屋还不支持这个商品编号或分类，暂时只能保存为下架草稿。');
    }
    // The room uses predefined actions, never raw instructions from the editor.
    const roomAction = slot ? JSON.stringify(slot.roomAction) : dto.roomAction;
    const { id, name, category, price, desc, active } = dto;
    const fields = { name, category, price, desc, roomAction, active };
    try {
      if (dto.mode === 'edit')
        return await this.prisma.$transaction(async (tx) => {
          const row = await tx.shopItem.findUnique({ where: { id } });
          if (!row) throw new BadRequestException('商品已下架或移除，请刷新。');
          checkVersion(row, dto.expectedVersion);
          if (slot && slot.category !== category && row.category !== category &&
              await tx.inventoryItem.findFirst({ where: { itemId: id }, select: { itemId: true } })) {
            throw new BadRequestException('这件商品已被兑换，请保留原小屋分类。下架不影响孩子继续使用。');
          }
          return withVersion(await tx.shopItem.update({ where: { id }, data: fields }));
        });
      if (dto.mode === 'create') return await this.prisma.shopItem.create({ data: { id, ...fields } });
      throw new BadRequestException('请指定新增或编辑。');
    } catch (e) {
      if (e instanceof Db.PrismaClientKnownRequestError && ['P2002', 'P2025'].includes(e.code))
        throw new BadRequestException('商品已删除或编号已使用，请刷新列表后核对。');
      throw e;
    }
  }

  async deleteShop(id: string, expectedVersion: string) {
    if (SHOP_CATALOG.some((item) => item.id === id))
      throw new BadRequestException('内置商品请改为下架，保留已兑换的物品。');
    const deleted = await this.prisma.$transaction(async (db) => {
      const current = await db.shopItem.findUnique({ where: { id } });
      if (!current) throw new BadRequestException('商品已移除，请重新读取列表。');
      checkVersion(current, expectedVersion);
      return db.shopItem.deleteMany({ where: { id, inventory: { none: {} } } });
    });
    if (!deleted.count) throw new BadRequestException('商品已被兑换或已移除。已兑换的商品请改为下架。');
    return { ok: true };
  }

  async listTasks() {
    const rows = await this.prisma.dailyTaskDef.findMany({
      orderBy: [{ sort: 'asc' }, { id: 'asc' }],
      include: { _count: { select: { claims: true } } },
    });
    return rows.map((row) => ({
      ...withVersion(row),
      locked: DAILY_TASKS.some((x) => x.id === row.id) || row._count.claims > 0,
    }));
  }

  async upsertTask(dto: UpsertTaskDto) {
    const { id, key, title, desc, metric, target, reward, sort } = dto;
    const fields = { key, title, desc, metric, target, reward, sort };
    // The daily counter only includes settled, non-diagnostic answers.
    // At most 40 review slots are available, regardless of a child's new-word goal.
    const limit = 40 + (metric === 'review_correct' ? 0 : LIMITS.maxDaily);
    const checkTarget = (active: boolean) => {
      if (active && target > limit)
        throw new BadRequestException(`该指标每天最多计入 ${limit} 题。请降低目标或保存为停用草稿。`);
    };
    try {
      if (dto.mode === 'edit')
        return await this.prisma.$transaction(async (tx) => {
          const row = await tx.dailyTaskDef.findUnique({ where: { id } });
          if (!row) throw new BadRequestException('任务已移除。');
          checkVersion(row, dto.expectedVersion);
          checkTarget(dto.active ?? row.active);
          return withVersion(
            await tx.dailyTaskDef.update({ where: { id }, data: { ...fields, active: dto.active } }),
          );
        });
      if (dto.mode === 'create') {
        checkTarget(dto.active ?? true);
        return await this.prisma.dailyTaskDef.create({ data: { id, ...fields, active: dto.active } });
      }
      throw new BadRequestException('请指定新增或编辑。');
    } catch (error) {
      if (error instanceof Db.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new BadRequestException('任务编号或标识已使用，请刷新后检查。');
      }
      if (error instanceof Db.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new BadRequestException('任务已移除，请重新读取列表。');
      }
      throw error;
    }
  }

  async deleteTask(id: string, expectedVersion: string) {
    if (DAILY_TASKS.some((item) => item.id === id))
      throw new BadRequestException('内置任务请改为停用，保留领奖历史。');
    const deleted = await this.prisma.$transaction(async (db) => {
      const current = await db.dailyTaskDef.findUnique({ where: { id } });
      if (!current) throw new BadRequestException('任务已移除，请重新读取列表。');
      checkVersion(current, expectedVersion);
      return db.dailyTaskDef.deleteMany({ where: { id, claims: { none: {} } } });
    });
    if (!deleted.count) throw new BadRequestException('任务已有领奖记录或已移除。已领奖的任务请改为停用。');
    return { ok: true };
  }

  // ---- admins ----
  async listAdmins() {
    const rows = await this.prisma.adminUser.findMany({
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => ({
      ...this.adminAuth.toPublic(row),
      expectedVersion: staffVersion(row),
    }));
  }

  async createAdmin(dto: CreateAdminDto) {
    this.assertNewAdminPassword(dto.password);
    const username = dto.username.trim();
    if (username.length < 3) throw new BadRequestException('用户名至少要有 3 个字符。');
    try {
      // One atomic insert handles a double click and two operators saving at once.
      const row = await this.prisma.adminUser.create({
        data: {
          id: randomUUID(),
          username,
          passwordHash: hashPassword(dto.password),
          role: dto.role,
          enabled: true,
        },
      });
      return this.adminAuth.toPublic(row);
    } catch (error) {
      if (error instanceof Db.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new BadRequestException('用户名已存在');
      }
      throw error;
    }
  }

  async updateAdmin(id: string, dto: UpdateAdminDto, actor: { id: string; role: string }) {
    if (dto.password !== undefined) this.assertNewAdminPassword(dto.password);
    const passwordHash = dto.password ? hashPassword(dto.password) : undefined;
    return this.prisma.$transaction(async (db) => {
      const current = await db.adminUser.findUnique({ where: { id: actor.id } });
      if (!current?.enabled || current.role !== 'SUPER_ADMIN')
        throw new ForbiddenException('管理员权限已变化');
      const row = await db.adminUser.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('管理员不存在');
      if (dto.expectedVersion !== staffVersion(row))
        throw new ConflictException('这个管理账号已经变更。请重新核对岗位和状态，再决定是否操作。');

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
        row.enabled && row.role === 'SUPER_ADMIN' && (nextRole !== 'SUPER_ADMIN' || nextEnabled === false);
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
          ...(nextRole !== row.role || dto.enabled === false || passwordHash
            ? { sessionRevision: { increment: 1 } }
            : {}),
          enabled: nextEnabled,
          passwordHash,
        },
      });
      return this.adminAuth.toPublic(updated);
    });
  }

  private assertNewAdminPassword(password: string) {
    if (!validNewAdminPassword(password)) {
      throw new BadRequestException('请设置 15 至 128 个字符的独立密码，不能只包含空白。');
    }
    if (process.env.NODE_ENV === 'production' && isPublishedAdminPassword(password)) {
      throw new BadRequestException('请使用独立密码，正式环境禁止使用开发演示密码');
    }
  }

  async manualCredits(childId: string, eventId?: string, before?: string, amount?: number, day?: string) {
    if (eventId !== undefined && (typeof eventId !== 'string' || eventId.length > 200))
      throw new BadRequestException('操作编号过长');
    if (amount !== undefined && (!Number.isSafeInteger(amount) || amount < 1 || amount > 2147483647))
      throw new BadRequestException('请填写正确金额');
    const from = day ? new Date(day + 'T00:00:00+08:00') : null;
    if (from && (!Number.isFinite(+from) || shanghaiDate(from) !== day))
      throw new BadRequestException('日期有误');
    const anchor = before
      ? await this.prisma.walletLedger.findFirst({
          where: { childId, id: before },
          select: { createdAt: true },
        })
      : null;
    if (before && !anchor) throw new BadRequestException('记录已经变化，请重新查询。');
    const rows = await this.prisma.walletLedger.findMany({
      where: {
        childId,
        ...(from ? { createdAt: { gte: from, lt: new Date(+from + 86400000) } } : {}),
        delta: amount ?? { gt: 0 },
        ...(eventId ? { eventId } : {}),
        ...(anchor
          ? {
              OR: [
                { createdAt: { lt: anchor.createdAt } },
                { createdAt: anchor.createdAt, id: { lt: before } },
              ],
            }
          : {}),
        NOT: ['study:', 'task:', 'checkin:', 'buy:'].map((prefix) => ({ eventId: { startsWith: prefix } })),
      },
      select: { id: true, eventId: true, delta: true, balanceAfter: true, createdAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 21,
    });
    return { items: rows.slice(0, 20), next: rows.length > 20 ? rows[19].id : undefined };
  }

  async privacyTickets(page = 1, q = '', stage = '') {
    const { skip } = this.pageOf(page, 50);
    return this.prisma.familyCredential.findMany({
      where: {
        ...(stage === 'new'
          ? { reviewSeenAt: null }
          : stage === 'open'
            ? { reviewSeenAt: { not: null }, reviewClosedAt: null }
            : stage === 'done'
              ? { reviewClosedAt: { not: null } }
              : {}),
        reviewTicket: q.trim() ? { endsWith: q.trim() } : { not: null },
      },
      select: {
        parentId: true,
        reviewTicket: true,
        reviewOpenedAt: true,
        reviewSeenAt: true,
        reviewOwner: true,
        reviewOutcome: true,
        reviewClosedAt: true,
      },
      orderBy: [
        { reviewClosedAt: 'asc' },
        { reviewSeenAt: 'asc' },
        { reviewOpenedAt: 'asc' },
        { parentId: 'asc' },
      ],
      take: 50,
      skip,
    });
  }

  async acknowledgePrivacy(ticket: string, owner = 'operator', outcome?: string) {
    const outcomes = [
      '待补充资料，请联系服务管理员',
      '已核对，仍需保留历史订单',
      '已核对，请重新检查注销条件',
    ];
    if (outcome && !outcomes.includes(outcome)) throw new BadRequestException('请选择固定处理结果');
    const result = await this.prisma.familyCredential.updateMany({
      where: {
        reviewTicket: ticket,
        reviewClosedAt: null,
        ...(outcome ? { reviewOwner: owner } : { reviewSeenAt: null }),
      },
      data: outcome
        ? { reviewOutcome: outcome, reviewClosedAt: outcome === outcomes[0] ? null : new Date() }
        : { reviewSeenAt: new Date(), reviewOwner: owner },
    });
    return { updated: result.count };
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
