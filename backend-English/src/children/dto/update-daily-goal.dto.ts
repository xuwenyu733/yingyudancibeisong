import { IsInt, Max, Min } from 'class-validator';
import { LIMITS } from '../../data/seed';

export class UpdateDailyGoalDto {
  @IsInt()
  @Min(1)
  @Max(LIMITS.maxDaily)
  newWordsPerDay!: number;
}
