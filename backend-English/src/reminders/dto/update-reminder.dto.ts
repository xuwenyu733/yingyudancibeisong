import { IsInt, Min, IsBoolean, IsIn, ValidateIf } from 'class-validator';
import { REMINDER_TIMES } from '../reminder-times';

export class UpdateReminderDto {
  @ValidateIf((_, value) => value !== undefined) @IsInt() @Min(0) expectedVersion?:number;
  @ValidateIf((dto: UpdateReminderDto, enabled) => dto.reminderTime === undefined || enabled !== undefined)
  @IsBoolean()
  enabled?: boolean;

  @ValidateIf((_, time) => time !== undefined)
  @IsIn(REMINDER_TIMES, { message: '请选择有效的提醒时间。' })
  reminderTime?: string;
}
