import { Controller, Post, UseGuards, UseInterceptors } from '@nestjs/common';
import { RemindersService } from '../reminders/reminders.service';
import { AdminAuditInterceptor } from './admin-audit.interceptor';
import { AdminGuard, Roles } from './admin.guard';

// Keep the operations URL, but never allow a family session to run a batch.
@Controller('reminders')
@UseGuards(AdminGuard)
@Roles('SUPER_ADMIN')
@UseInterceptors(AdminAuditInterceptor)
export class ReminderChecksController {
  constructor(private readonly reminders: RemindersService) {}

  @Post('run-check')
  runCheck() {
    return this.reminders.runDailyCheck();
  }
}
