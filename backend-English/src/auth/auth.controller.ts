import { Body, Controller, Get, Headers, Ip, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from './auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { ParentUser } from '../domain/types';
import { FamilyLoginDto, FamilyResetDto } from './dto/family-login.dto';
import { AuthService } from './auth.service';
import { BrowserLoginDto } from './dto/browser-login.dto';
import { WechatLoginDto } from './dto/wechat-login.dto';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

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
  devices(@CurrentUser() parent: ParentUser) {
    return this.authService.devices(parent);
  }

  @Post('devices/:id/revoke')
  @UseGuards(AuthGuard)
  revoke(@CurrentUser() parent: ParentUser, @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FamilyLoginDto, @Ip() address: string) {
    return this.authService.revokeDevice(parent, id, dto, address);
  }

  @Post('logout')
  @UseGuards(AuthGuard)
  logout(@CurrentUser() parent: ParentUser) {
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
