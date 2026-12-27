import { CONSENT_VERSION } from './family-login.dto';
import { Equals, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class WechatLoginDto {
  @Equals(CONSENT_VERSION, { message: '请监护人阅读并同意儿童个人信息保护规则。' })
  guardianConsent!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  code!: string;
}
