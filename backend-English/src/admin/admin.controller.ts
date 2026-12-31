import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  HttpCode,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuditLookupDto, LookupDto, OrderLookupDto, ReviewLookupDto } from './dto/lookup.dto';
import { AdminAuditInterceptor } from './admin-audit.interceptor';
import { AdminAuthService } from './admin-auth.service';
import { AdminGuard, Public, Roles } from './admin.guard';
import { AdminService } from './admin.service';
import { CurrentAdmin } from './current-admin.decorator';
import {
  AdminLoginDto,
  AssignCreditDto,
  CreditHistoryDto,
  ReviewDecisionDto,
  CreateAdminDto,
  UpdateAdminDto,
  UpsertShopItemDto,
  UpsertTaskDto,
  UpsertTextbookDto,
  UpsertUnitDto,
  UpsertWordDto,
  WalletCreditDto,
} from './dto/admin.dto';
import { AdminUserRecord } from './admin.types';
import { WordImportDto } from './dto/word-import.dto';

@Controller('admin')
@UseGuards(AdminGuard)
@UseInterceptors(AdminAuditInterceptor)
export class AdminController {
  constructor(
    private readonly auth: AdminAuthService,
    private readonly admin: AdminService,
  ) {}

  @Public()
  @Post('auth/login')
  login(@Body() dto: AdminLoginDto, @Ip() address: string) {
    return this.auth.login(dto.username, dto.password, address);
  }

  @Get('me')
  me(@CurrentAdmin() admin: AdminUserRecord) {
    return admin;
  }

  @Post('auth/end-sessions')
  endSessions(@CurrentAdmin() actor: AdminUserRecord) {
    return this.auth.endSessions(actor);
  }

  @Get('dashboard')
  async dashboard(@CurrentAdmin() actor: AdminUserRecord) {
    const data = await this.admin.dashboard(actor);
    if (actor.role !== 'EDITOR') return data;
    const { words, learning, recentAudits } = data;
    return { words, learning, recentAudits };
  }

  @Get('audit-retention')
  @Roles('SUPER_ADMIN')
  auditRetention() {
    return this.admin.auditRetention();
  }

  @Get('audits')
  @Roles('SUPER_ADMIN')
  audits(
    @Query('until') until?: string,
    @Query('q') q?: string,
    @Query('start') start?: string,
    @Query('end') end?: string,
    @Query('method') method?: string,
    @Query('outcome') outcome?: string,
    @Query('action') action?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.admin.listAudits({
      until,
      q,
      start,
      end,
      method,
      outcome,
      action,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  @Get('textbooks')
  textbooks() {
    return this.admin.listTextbooks();
  }

  @Post('textbooks')
  upsertTextbook(@Body() dto: UpsertTextbookDto) {
    return this.admin.upsertTextbook(dto);
  }

  @Delete('textbooks/:id')
  deleteTextbook(@Param('id') id: string, @Query('expectedVersion') expectedVersion: string) {
    return this.admin.deleteTextbook(id, expectedVersion);
  }

  @Get('units')
  units(@Query('textbookId') textbookId?: string) {
    return this.admin.listUnits(textbookId);
  }

  @Post('units')
  upsertUnit(@Body() dto: UpsertUnitDto) {
    return this.admin.upsertUnit(dto);
  }

  @Delete('units/:id')
  deleteUnit(@Param('id') id: string, @Query('expectedVersion') expectedVersion: string) {
    return this.admin.deleteUnit(id, expectedVersion);
  }

  @Get('catalog-snapshot')
  snapshot() {
    return this.admin.exportSnapshot();
  }

  @Get('words')
  words(
    @Query('unitId') unitId?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.admin.listWords({
      unitId,
      q,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : 50,
    });
  }

  @Post('words/import/preview')
  previewImport(@Body() dto: WordImportDto) {
    return this.admin.importPreview(dto);
  }

  @Get('words/import/latest/:unitId')
  latestImport(@Param('unitId') unitId: string) {
    return this.admin.latestImport(unitId);
  }

  @Post('words/import/rollback/:unitId')
  rollbackImport(
    @Param('unitId') unitId: string,
    @Body('revision') revision: number,
    @Body('keepEdited') keep?: boolean,
  ) {
    return this.admin.rollbackImport(unitId, revision, keep === true);
  }

  @Post('words/import/publish')
  publishImport(@Body() dto: WordImportDto) {
    return this.admin.publishImport(dto);
  }

  @Post('words')
  upsertWord(@Body() dto: UpsertWordDto) {
    return this.admin.upsertWord(dto);
  }

  @Delete('words/:id')
  deleteWord(@Param('id') id: string, @Query('expectedVersion') expectedVersion: string) {
    return this.admin.deleteWord(id, expectedVersion);
  }

  @Post('parents/lookup')
  @HttpCode(200)
  parentLookup(@Body() input: LookupDto) {
    return this.admin.listParents(input);
  }

  @Post('children/lookup')
  @HttpCode(200)
  childLookup(@Body() input: LookupDto) {
    return this.admin.listChildren(input);
  }

  @Post('orders/lookup')
  @HttpCode(200)
  orderLookup(@CurrentAdmin() actor: AdminUserRecord, @Body() input: OrderLookupDto) {
    const full = actor.role === 'SUPER_ADMIN';
    if (!full && input.parentId !== undefined) throw new ForbiddenException('需要核对申请权限。');
    return this.admin.listOrders(input, full);
  }

  @Post('audits/lookup')
  @HttpCode(200)
  @Roles('SUPER_ADMIN')
  auditLookup(@Body() input: AuditLookupDto) {
    return this.admin.listAudits(input);
  }

  @Post('privacy-reviews/lookup')
  @HttpCode(200)
  @Roles('SUPER_ADMIN')
  reviewLookup(@Body() input: ReviewLookupDto) {
    return this.admin.privacyTickets(input.page ?? 1, input.q, input.stage);
  }

  @Get('parents')
  parents(
    @Query('until') until?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.admin.listParents({
      until,
      q,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  @Get('children')
  children(
    @Query('until') until?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.admin.listChildren({
      until,
      q,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  @Get('orders')
  orders(
    @CurrentAdmin() actor: AdminUserRecord,
    @Query('until') until?: string,
    @Query('q') q?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.admin.listOrders({
      until,
      q,
      status,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    }, actor.role === 'SUPER_ADMIN');
  }

  @Get('shop')
  shop() {
    return this.admin.listShop();
  }

  @Post('shop')
  @Roles('SUPER_ADMIN')
  upsertShop(@Body() dto: UpsertShopItemDto) {
    return this.admin.upsertShop(dto);
  }

  @Delete('shop/:id')
  @Roles('SUPER_ADMIN')
  deleteShop(@Param('id') id: string, @Query('expectedVersion') expectedVersion: string) {
    return this.admin.deleteShop(id, expectedVersion);
  }

  @Get('tasks')
  tasks() {
    return this.admin.listTasks();
  }

  @Post('tasks')
  @Roles('SUPER_ADMIN')
  upsertTask(@Body() dto: UpsertTaskDto) {
    return this.admin.upsertTask(dto);
  }

  @Delete('tasks/:id')
  @Roles('SUPER_ADMIN')
  deleteTask(@Param('id') id: string, @Query('expectedVersion') expectedVersion: string) {
    return this.admin.deleteTask(id, expectedVersion);
  }

  @Get('admins')
  @Roles('SUPER_ADMIN')
  admins() {
    return this.admin.listAdmins();
  }

  @Post('admins')
  @Roles('SUPER_ADMIN')
  createAdmin(@Body() dto: CreateAdminDto) {
    return this.admin.createAdmin(dto);
  }

  @Patch('admins/:id')
  @Roles('SUPER_ADMIN')
  updateAdmin(@Param('id') id: string, @Body() dto: UpdateAdminDto, @CurrentAdmin() actor: AdminUserRecord) {
    return this.admin.updateAdmin(id, dto, actor);
  }

  @Post('wallets/manual')
  @HttpCode(200)
  @Roles('SUPER_ADMIN')
  manualLookup(@Body() input: CreditHistoryDto) {
    return this.admin.manualCredits(input.childId, input.eventId, input.before, input.amount, input.day);
  }

  @Post('wallets/credit')
  @Roles('SUPER_ADMIN')
  assignCredit(@Body() input: AssignCreditDto) {
    if (!input.eventId?.trim()) throw new BadRequestException('请保留原操作编号后重试。');
    return this.admin.creditWallet(input.childId, input);
  }

  @Post('privacy-reviews/acknowledge')
  @Roles('SUPER_ADMIN')
  reviewDecision(@Body() input: ReviewDecisionDto, @CurrentAdmin() actor: AdminUserRecord) {
    return this.admin.acknowledgePrivacy(input.ticket, actor.username, input.outcome);
  }

  // Earlier builds may be checking an outstanding receipt.
  @Get('wallets/:childId/manual')
  @Roles('SUPER_ADMIN')
  manual(
    @Param('childId') child: string,
    @Query('eventId') event?: string,
    @Query('before') before?: string,
    @Query('amount') amount?: string,
    @Query('day') day?: string,
  ) {
    return this.admin.manualCredits(child, event, before, amount ? Number(amount) : undefined, day);
  }

  @Get('privacy-reviews')
  @Roles('SUPER_ADMIN')
  reviews(@Query('page') page?: string, @Query('q') q?: string, @Query('stage') stage?: string) {
    return this.admin.privacyTickets(Number(page) || 1, q, stage);
  }

  @Post('privacy-reviews/:ticket/acknowledge')
  @Roles('SUPER_ADMIN')
  acknowledge(
    @Param('ticket') ticket: string,
    @CurrentAdmin() actor: AdminUserRecord,
    @Body('outcome') outcome?: string,
  ) {
    return this.admin.acknowledgePrivacy(ticket, actor.username, outcome);
  }

  @Post('wallets/:childId/credit')
  @Roles('SUPER_ADMIN')
  credit(@Param('childId') childId: string, @Body() dto: WalletCreditDto) {
    return this.admin.creditWallet(childId, dto);
  }
}
