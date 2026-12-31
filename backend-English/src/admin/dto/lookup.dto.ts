import { IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

// Searches can contain family names and order references. They belong in the
// request body, not URLs copied into access logs. Only non-sensitive paging
// and filter settings may continue using query parameters.
export class LookupDto {
  @IsOptional()
  @IsString()
  @MaxLength(512)
  q?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  page?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;

  @IsOptional()
  @Matches(/^\d{1,16}$/)
  until?: string;
}

export class OrderLookupDto extends LookupDto {
  // null and '' must fail, never expand a one-family inquiry to every order.
  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^\S{1,128}$/, { message: '请从核对申请重新选择家庭。' })
  parentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  status?: string;
}

export class ReviewLookupDto extends LookupDto {
  @IsOptional()
  @IsString()
  @MaxLength(32)
  stage?: string;
}

export class AuditLookupDto extends LookupDto {
  @IsOptional() @IsString() @MaxLength(32)
  start?: string;
  @IsOptional() @IsString() @MaxLength(32)
  end?: string;
  @IsOptional() @IsString() @MaxLength(16)
  method?: string;
  @IsOptional() @IsString() @MaxLength(30)
  outcome?: string;
  @IsOptional() @IsString() @MaxLength(100)
  action?: string;
}
