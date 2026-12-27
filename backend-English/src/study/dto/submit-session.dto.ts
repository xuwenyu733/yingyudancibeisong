import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  MaxLength,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class AnswerDto {
  @IsString()
  wordId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  answer?: string;

  /** 兼容旧客户端：无 rating 时用 correct 推导 */
  @IsOptional()
  @IsBoolean()
  correct?: boolean;

  @IsOptional()
  @IsBoolean()
  readingFallback?: boolean;

  @IsOptional()
  @IsBoolean()
  assisted?: boolean;

  /** 1 不认识 / 2 模糊 / 3 认识 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  rating?: 1 | 2 | 3;
}

export class SubmitSessionDto {
  @IsOptional() @IsInt() @Min(0) @Max(2147483646)
  syncVersion?: number;

  // A device clock cannot turn a late receipt into an on-time score.
  @IsOptional() @IsInt() @Min(0) @Max(8640000000000000)
  finishedAt?: number;

  // Optional on old drafts. Elapsed time is never an input to the score.
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(14400)
  activeSeconds?: number;

  @IsUUID()
  sessionId!: string;

  @IsOptional()
  @IsString()
  unitId?: string;

  @IsOptional()
  @IsIn(['normal', 'review'])
  mode?: 'normal' | 'review';

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(80)
  @ValidateNested({ each: true })
  @Type(() => AnswerDto)
  answers!: AnswerDto[];
}
