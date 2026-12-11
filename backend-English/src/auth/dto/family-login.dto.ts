import { IsString, Length, Matches } from 'class-validator';

export class FamilyLoginDto {
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9_.-]{3,31}$/i, { message: '账号需为 4 到 32 位字母、数字或 . _ -' })
  username!: string;

  @IsString()
  @Length(10, 128)
  password!: string;
}

export class FamilyResetDto extends FamilyLoginDto {
  @IsString()
  @Matches(/^[0-9a-f]{32}$/i)
  recoveryCode!: string;
}
