import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';

import { CONSENT_VERSION } from '../../common/guardian-consent';
export { CONSENT_VERSION };

export class FamilyLoginDto {
  @IsOptional()
  @IsIn([CONSENT_VERSION])
  guardianConsent?: string;

  @IsString()
  @Matches(/^[a-z0-9][a-z0-9_.-]{3,31}$/i, { message: '家庭账号需为 4–32 位，首位为英文字母或数字，其余可用英文字母、数字或 . _ -。' })
  username!: string;

  @IsString()
  @Length(10, 128, { message: '密码长度应为 10–128 个字符。' })
  password!: string;
}

export class RevokeOtherDevicesDto extends FamilyLoginDto {
  @IsString()
  @Matches(/^[a-f0-9]{64}$/, { message: '登录记录已变化，请先刷新列表。' })
  selection!: string;
}

export class FamilyResetDto extends FamilyLoginDto {
  @IsString()
  @Matches(/^[0-9a-f]{32}$/i, { message: '恢复码为 32 位，只含数字和字母 A–F，不分大小写。' })
  recoveryCode!: string;
}
