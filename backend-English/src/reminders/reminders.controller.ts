import { GuardianGuard } from '../auth/guardian';
import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { ParentUser } from '../domain/types';
import { UpdateReminderDto } from './dto/update-reminder.dto';
import { RemindersService } from './reminders.service';

@Controller('reminders')
@UseGuards(AuthGuard)
export class RemindersController {
  constructor(private readonly remindersService: RemindersService) {}

  @Get('status')
  status(@CurrentUser() parent: ParentUser) {
    return this.remindersService.status(parent);
  }

  @Post('enabled')
  @UseGuards(GuardianGuard)
  setEnabled(
    @CurrentUser() parent: ParentUser,
    @Body() dto: UpdateReminderDto,
  ) {
    return this.remindersService.setEnabled(parent, dto.enabled, dto.reminderTime, dto.expectedVersion);
  }

  @Post('accept')
  @UseGuards(GuardianGuard)
  accept(@CurrentUser() parent: ParentUser, @Body('expectedVersion') expectedVersion?:number,
    @Body('templateId') templateId?:string) {
    return this.remindersService.markAccepted(parent, expectedVersion, templateId);
  }

  // The old client calls mock-send. Both paths must remain read-only previews.
  @Post(['preview', 'mock-send'])
  preview(@CurrentUser() parent: ParentUser) {
    return this.remindersService.preview(parent);
  }
}
