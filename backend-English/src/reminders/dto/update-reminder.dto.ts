import { IsInt, Min, IsOptional, IsBoolean, IsIn, ValidateIf } from 'class-validator';

export class UpdateReminderDto {
  @IsOptional() @IsInt() @Min(0) expectedVersion?:number;
  @ValidateIf((dto: UpdateReminderDto, enabled) => dto.reminderTime === undefined || enabled !== undefined)
  @IsBoolean()
  enabled?: boolean;

  @ValidateIf((_, time) => time !== undefined)
  @IsIn(['', '19:00', '19:30', '20:00', '20:30', '21:00'], { message: '请选择有效的提醒时间。' })
  reminderTime?: string;
}
