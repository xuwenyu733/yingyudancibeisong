import { Body, Controller, Get, Ip, Post, UseGuards } from '@nestjs/common';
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

  @Get('options')
  options() { return { browserEnabled: this.authService.browserEnabled }; }

  @Post('family/login')
  familyLogin(@Body() dto: FamilyLoginDto, @Ip() address: string) {
    return this.authService.familyLogin(dto, address);
  }

  @Post('family/register')
  registerFamily(@Body() dto: FamilyLoginDto, @Ip() address: string) {
    return this.authService.createFamily(dto, address);
  }

  @Post('family/bind')
  @UseGuards(AuthGuard)
  bindFamily(@Body() dto: FamilyLoginDto, @Ip() address: string, @CurrentUser() parent: ParentUser) {
    return this.authService.createFamily(dto, address, parent);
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
  resetFamily(@Body() dto: FamilyResetDto, @Ip() address: string) {
    return this.authService.resetFamily(dto, address);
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
