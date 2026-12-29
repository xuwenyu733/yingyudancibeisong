import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Min,
  MinLength,
  Max,
  MaxLength,
  Matches,
} from 'class-validator';

export class AdminLoginDto {
  @IsString()
  @MinLength(2)
  @MaxLength(128)
  username!: string;

  @IsString()
  @MinLength(6)
  password!: string;
}

// Unit and word IDs travel through URLs and the saved practice route.
const practiceId = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,128}$/;
const practiceIdHint = { message: '编号请使用 1 至 128 个英文字母、数字、点、短横线或下划线。' };

export class UpsertTextbookDto {
  @IsOptional()
  @Matches(/^[a-f0-9]{64}$/)
  expectedVersion?:string;
  @IsString()
  @Matches(/^(?!\.{1,2}$)[^\s?#/\\]{1,128}$/, { message: '教材编号需为 1 至 128 个字符，不能含空格或网址分隔符。' })
  id!: string;

  @IsString()
  @Matches(/\S/)
  name!: string;

  @IsString()
  publisher!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(9)
  grade!: number;

  @IsString()
  volume!: string;
}

export class UpsertUnitDto {
  @IsOptional()
  @Matches(/^[a-f0-9]{64}$/)
  expectedVersion?:string;
  @IsString()
  @Matches(practiceId, practiceIdHint)
  id!: string;

  @IsString()
  textbookId!: string;

  @IsString()
  @Matches(/\S/)
  title!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  order!: number;

  @IsBoolean()
  free!: boolean;
}

export class UpsertWordDto {
  @IsOptional()
  @Matches(/^[a-f0-9-]{32,36}$/)
  requestId?:string;
  @IsOptional()
  @Matches(/^[a-f0-9]{64}$/)
  expectedVersion?: string;

  @IsOptional()
  @IsString()
  @Matches(practiceId, practiceIdHint)
  id?: string;

  @IsString()
  unitId!: string;

  @IsString()
  @Matches(/[a-zA-Z]/,{message:'拼写需含英文字母'})
  @MaxLength(80)
  spelling!: string;

  @IsString()
  phonetic!: string;

  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  meaning!: string;

  @IsString()
  example!: string;
}

export class UpsertShopItemDto {
  @IsOptional()
  @Matches(/^[a-f0-9]{64}$/)
  expectedVersion?:string;
  @IsIn(['edit', 'create'], { message: '请刷新页面并明确选择新增或编辑。' })
  mode!: 'edit' | 'create';

  @IsString()
  @Matches(/^(?!\.{1,2}$)\S+$/, { message: '商品编号不能为空或含有空白字符。' })
  id!: string;

  @IsString()
  @Matches(/\S/)
  name!: string;

  @IsString()
  category!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2147483647, { message: '价格超出可用积分范围。' })
  price!: number;

  @IsString()
  desc!: string;

  @IsString()
  roomAction!: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpsertTaskDto {
  @IsOptional()
  @Matches(/^[a-f0-9]{64}$/)
  expectedVersion?:string;
  @IsIn(['edit', 'create'], { message: '请刷新页面并明确选择新增或编辑。' })
  mode!: 'edit' | 'create';

  @IsString()
  @Matches(/^(?!\.{1,2}$)\S+$/, { message: '任务编号不能为空或含有空白字符。' })
  id!: string;

  @IsString()
  @Matches(/\S/)
  key!: string;

  @IsString()
  @Matches(/\S/)
  title!: string;

  @IsString()
  desc!: string;

  @IsIn(['attempts','correct','review_correct'], { message: '请选择答题次数、答对次数或复习答对次数。' })
  metric!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647, { message: '任务目标过大。' })
  target!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2147483647, { message: '任务奖励超出可用积分范围。' })
  reward!: number;

  @Type(() => Number)
  @IsInt()
  @Min(-2147483648)
  @Max(2147483647)
  sort!: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpsertPlanDto {
  @IsString()
  planId!: string;

  @IsString()
  name!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2147483647, { message: '价格超出可用积分范围。' })
  price!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  days!: number;

  @IsBoolean()
  highlight!: boolean;

  @IsString()
  desc!: string;
}

export class CreateAdminDto {
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(3)
  @MaxLength(128)
  username!: string;

  @IsString()
  @MinLength(15, { message: '管理员新密码至少要有 15 个字符' })
  @MaxLength(128, { message: '管理员新密码最多可用 128 个字符' })
  password!: string;

  @IsIn(['ADMIN','SUPER_ADMIN','EDITOR','SUPPORT'])
  role!: 'ADMIN' | 'SUPER_ADMIN' | 'EDITOR' | 'SUPPORT';
}

export class UpdateAdminDto {
  @IsOptional()
  @IsString()
  @MinLength(15, { message: '管理员新密码至少要有 15 个字符' })
  @MaxLength(128, { message: '管理员新密码最多可用 128 个字符' })
  password?: string;

  @IsOptional()
  @IsIn(['ADMIN','SUPER_ADMIN','EDITOR','SUPPORT'])
  role?: 'ADMIN' | 'SUPER_ADMIN' | 'EDITOR' | 'SUPPORT';

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class WalletCreditDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  amount!: number;

  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  reason!: string;

  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  eventId?: string;
}
