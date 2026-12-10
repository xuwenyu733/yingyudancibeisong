import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class StartPracticeDto {
  @IsOptional()
  @IsIn(['normal', 'review'])
  mode?: 'normal' | 'review';

  @IsOptional()
  @IsString()
  @MaxLength(128)
  unitId?: string;

  @IsOptional()
  @IsIn(['today'])
  focus?: 'today';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(128, { each: true })
  wordIds?: string[];
}
