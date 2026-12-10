import { Body, Controller, Post } from '@nestjs/common';
import { AuthService } from './auth.service';
import { BrowserLoginDto } from './dto/browser-login.dto';
import { WechatLoginDto } from './dto/wechat-login.dto';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('browser')
  browser(@Body() dto: BrowserLoginDto) {
    return this.authService.loginFromBrowser(dto.deviceKey);
  }

  @Post('wechat')
  wechat(@Body() dto: WechatLoginDto) {
    return this.authService.loginByWechatCode(dto.code);
  }
}
