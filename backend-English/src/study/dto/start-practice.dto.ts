import { ArrayMaxSize, IsInt, Min, Max, IsArray, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class StartPracticeDto {
  @IsOptional()
  @IsIn(['normal', 'review'])
  mode?: 'normal' | 'review';

  @IsOptional()
  @IsString()
  @MaxLength(128)
  unitId?: string;

  @IsOptional()
  @IsIn(['today', 'recall', 'recall30', 'mistakes', 'dictation', 'tiles', 'unitTest', 'unitExtra', 'learned', 'units', 'rewrite', 'listenSkill', 'readSkill', 'buildSkill', 'writeSkill', 'useSkill'])
  focus?: 'today' | 'recall' | 'recall30' | 'mistakes' | 'dictation' | 'tiles' | 'unitTest' | 'unitExtra' | 'learned' | 'units' | 'rewrite' |
    'listenSkill' | 'readSkill' | 'buildSkill' | 'writeSkill' | 'useSkill';

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9999)
  group?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(128, { each: true })
  wordIds?: string[];
}
