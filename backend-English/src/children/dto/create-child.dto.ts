import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf, Matches,
} from 'class-validator';

function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class CreateChildDto {
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(12)
  @Matches(/^[^<>\u0000-\u001f\u007f]+$/, {message:'昵称请勿包含尖括号或换行。'})
  nickname!: string;

  @IsInt()
  @Min(1)
  @Max(9)
  grade!: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  newWordsPerDay?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  paceWithReviews?: boolean;

  @IsOptional()
  @IsString()
  textbookId?: string;

  @ValidateIf((_, requestId) => requestId !== undefined)
  @IsUUID('4')
  requestId?: string;
}
