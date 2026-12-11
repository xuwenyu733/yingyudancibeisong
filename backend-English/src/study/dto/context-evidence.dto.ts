import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsUUID,
  Matches, MaxLength, ValidateNested,
} from 'class-validator';

export const ROOM_LESSON_STEPS = {
  garden: ['water', 'pick', 'put', 'share'],
  'garden-junior': ['dry', 'compare', 'record', 'explain'],
  'garden-transfer': ['transfer-water', 'transfer-put'],
  'garden-junior-transfer': ['transfer-water', 'record'],
  'room-water': ['water'],
  'room-share': ['share'],
} as const;

class ContextStepDto {
  @Matches(/^[a-z]+(?:-[a-z]+)*$/)
  @MaxLength(48)
  stepId!: string;

  @IsBoolean()
  firstCorrect!: boolean;

  @IsBoolean()
  assisted!: boolean;
}

export class ContextEvidenceDto {
  @Matches(/^[A-Za-z0-9_-]{1,160}$/)
  childId!: string;

  @IsUUID()
  attemptId!: string;

  @IsIn(Object.keys(ROOM_LESSON_STEPS))
  activity!: keyof typeof ROOM_LESSON_STEPS;

  @IsIn([1])
  version!: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => ContextStepDto)
  steps!: ContextStepDto[];

  @IsInt()
  startedAt!: number;

  @IsInt()
  completedAt!: number;
}
