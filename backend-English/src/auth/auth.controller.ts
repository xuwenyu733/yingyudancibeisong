import { Body, Controller, Get, Query, Headers, Ip, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { EraseDto, GuardianRoomDto, RoomApprovalDto, GuardianService } from './guardian';
import { AuthGuard } from './auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { ParentUser } from '../domain/types';
import { FamilyLoginDto, FamilyResetDto, RevokeOtherDevicesDto } from './dto/family-login.dto';
import { AuthService } from './auth.service';
import { BrowserLoginDto } from './dto/browser-login.dto';
import { WechatLoginDto } from './dto/wechat-login.dto';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService, private readonly guardian: GuardianService) {}

  @Post('room-status')
  roomStatus(@Headers('authorization') header: string) {
    return this.authService.checkRoomLogin(header);
  }

  @Get('options')
  options() { return { browserEnabled: this.authService.browserEnabled }; }

  @Post('family/login')
  familyLogin(@Body() dto: FamilyLoginDto, @Ip() address: string, @Headers('user-agent') agent: string) {
    return this.authService.familyLogin(dto, address, agent);
  }

  @Post('family/register')
  registerFamily(@Body() dto: FamilyLoginDto, @Ip() address: string, @Headers('user-agent') agent: string) {
    return this.authService.createFamily(dto, address, undefined, agent);
  }

  @Post('family/bind')
  @UseGuards(AuthGuard)
  bindFamily(@Body() dto: FamilyLoginDto, @Ip() address: string, @CurrentUser() parent: ParentUser, @Headers('user-agent') agent: string) {
    return this.authService.createFamily(dto, address, parent, agent);
  }

  @Post('guardian/unlock')
  @UseGuards(AuthGuard)
  unlock(@CurrentUser() parent: ParentUser, @Body() dto: FamilyLoginDto, @Ip() ip:string) {
    return this.guardian.unlock(parent, dto, ip);
  }

  @Post('guardian/lock')
  @UseGuards(AuthGuard)
  lock(@CurrentUser() parent: ParentUser) { return this.guardian.lock(parent); }

  @Post('guardian/review')
  @UseGuards(AuthGuard)
  review(@CurrentUser() parent:ParentUser,@Headers('x-guardian-grant') grant?:string) {
    return this.guardian.requestReview(parent,grant);
  }

  @Get('guardian/privacy')
  @UseGuards(AuthGuard)
  privacy(@CurrentUser() parent: ParentUser) { return this.guardian.status(parent); }

  @Post('room-approval')
  approveRoom(@Headers('authorization') header: string,@Body() dto: RoomApprovalDto) {
    return this.guardian.consumeRoomApproval(header,dto);
  }

  @Post('guardian/room')
  @UseGuards(AuthGuard)
  roomSettings(@CurrentUser() parent:ParentUser, @Body() dto:GuardianRoomDto, @Ip() address:string) {
    return this.guardian.room(parent,dto,address);
  }

  @Post('guardian/erase')
  @UseGuards(AuthGuard)
  erase(@CurrentUser() parent: ParentUser, @Body() dto: EraseDto, @Ip() address:string) {
    return this.guardian.erase(parent, dto, address);
  }

  @Post('family/confirm')
  @UseGuards(AuthGuard)
  confirmFamily(@Body() dto: FamilyLoginDto, @Ip() address: string, @CurrentUser() parent: ParentUser) {
    return this.authService.confirmFamilyPassword(parent, dto, address);
  }

  @Post('family/recovery-code')
  @UseGuards(AuthGuard)
  recoveryCode(@Body() dto: FamilyLoginDto, @Ip() address: string, @CurrentUser() parent: ParentUser) {
    return this.authService.issueRecoveryCode(parent, dto, address);
  }

  @Post('family/reset')
  resetFamily(@Body() dto: FamilyResetDto, @Ip() address: string, @Headers('user-agent') agent: string) {
    return this.authService.resetFamily(dto, address, agent);
  }

  @Get('devices')
  @UseGuards(AuthGuard)
  devices(@CurrentUser() parent: ParentUser,@Query('cursor') cursor?:string) {
    return this.authService.devices(parent,cursor);
  }

  @Post('devices/:id/alias')
  @UseGuards(AuthGuard)
  alias(@CurrentUser() parent:ParentUser,@Param('id',ParseUUIDPipe) id:string,@Body('alias') alias:unknown,@Headers('x-guardian-grant') grant?:string){
    this.guardian.require(parent,grant);
    return this.authService.alias(parent,id,alias);
  }

  @Post('devices/:id/revoke')
  @UseGuards(AuthGuard)
  revoke(@CurrentUser() parent: ParentUser, @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FamilyLoginDto, @Ip() address: string) {
    return this.authService.revokeDevice(parent, id, dto, address);
  }

  @Post('devices/revoke-others')
  @UseGuards(AuthGuard)
  revokeOthers(@CurrentUser() parent: ParentUser, @Body() dto: RevokeOtherDevicesDto, @Ip() address: string) {
    return this.authService.revokeOthers(parent, dto, address);
  }

  @Post('logout')
  @UseGuards(AuthGuard)
  logout(@CurrentUser() parent: ParentUser) {
    this.guardian.lock(parent);
    return this.authService.signOut(parent);
  }

  @Post('browser')
  browser(@Body() dto: BrowserLoginDto) {
    return this.authService.loginFromBrowser(dto.deviceKey);
  }

  @Post('wechat')
  wechat(@Body() dto: WechatLoginDto) {
    return this.authService.loginByWechatCode(dto.code);
  }
}
