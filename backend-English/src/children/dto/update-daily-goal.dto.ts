import { IsBoolean, IsInt, Max, Min, ValidateIf } from 'class-validator';
import { LIMITS } from '../../data/seed';

export class UpdateDailyGoalDto {
  @IsInt()
  @Min(1)
  @Max(LIMITS.maxDaily)
  newWordsPerDay!: number;

  // Older clients omit this field. Do not reset a family's choice on a
  // number-only edit, or coerce the string "false" to true.
  @ValidateIf((_dto, value) => value !== undefined)
  @IsBoolean()
  paceWithReviews?: boolean;

  // Compare the two fields displayed when the editor was opened. Both are
  // optional for older clients, otherwise both must be present and typed.
  @ValidateIf((dto: UpdateDailyGoalDto) => dto.expectedNewWordsPerDay !== undefined || dto.expectedPaceWithReviews !== undefined)
  @IsInt()
  @Min(1)
  @Max(LIMITS.maxDaily)
  expectedNewWordsPerDay?: number;

  @ValidateIf((dto: UpdateDailyGoalDto) => dto.expectedNewWordsPerDay !== undefined || dto.expectedPaceWithReviews !== undefined)
  @IsBoolean()
  expectedPaceWithReviews?: boolean;
}
