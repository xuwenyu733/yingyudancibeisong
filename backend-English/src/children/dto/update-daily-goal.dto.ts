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

  // A review edit compares the plan that the parent saw. Unchanged older
  // clients may still edit just their new-word goal without resetting reviews.
  @ValidateIf((dto: UpdateDailyGoalDto) => dto.reviewLimitPerDay !== undefined || dto.expectedReviewLimitPerDay !== undefined)
  @IsInt()
  @Min(0)
  @Max(40)
  reviewLimitPerDay?: number;

  @ValidateIf((dto: UpdateDailyGoalDto) => dto.reviewLimitPerDay !== undefined || dto.expectedReviewLimitPerDay !== undefined)
  @IsInt()
  @Min(0)
  @Max(40)
  expectedReviewLimitPerDay?: number;

  // Compare the two fields displayed when the editor was opened. Both are
  // optional for older clients, otherwise both must be present and typed.
  @ValidateIf((dto: UpdateDailyGoalDto) => dto.expectedNewWordsPerDay !== undefined || dto.expectedPaceWithReviews !== undefined || dto.reviewLimitPerDay !== undefined)
  @IsInt()
  @Min(1)
  @Max(LIMITS.maxDaily)
  expectedNewWordsPerDay?: number;

  @ValidateIf((dto: UpdateDailyGoalDto) => dto.expectedNewWordsPerDay !== undefined || dto.expectedPaceWithReviews !== undefined || dto.reviewLimitPerDay !== undefined)
  @IsBoolean()
  expectedPaceWithReviews?: boolean;
}
