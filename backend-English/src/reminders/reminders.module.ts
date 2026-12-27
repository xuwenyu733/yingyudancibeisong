import { Injectable, Logger, Module, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RemindersController } from './reminders.controller';
import { RemindersService } from './reminders.service';

// Optional on a single designated server. Existing external jobs may keep
// using the protected run-check endpoint; never send from an offline client.
@Injectable()
export class ReminderScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  constructor(private readonly reminders: RemindersService) {}

  onApplicationBootstrap() {
    if (process.env.REMINDER_DAILY_SCHEDULER !== '1' || this.timer) return;
    const tick = () => {
      const hour = (new Date().getUTCHours() + 8) % 24;
      if (this.running || hour < 19 || hour >= 22) return;
      this.running = true;
      void this.reminders.runDailyCheck(undefined, true)
        .catch(() => Logger.warn('家庭提醒批次未完成，请检查服务状态', ReminderScheduler.name))
        .finally(() => { this.running = false; });
    };
    this.timer = setInterval(tick, 60_000);
    this.timer.unref();
    tick();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
    this.timer = undefined;
  }
}

@Module({
  imports: [AuthModule],
  controllers: [RemindersController],
  providers: [RemindersService, ReminderScheduler],
  exports: [RemindersService],
})
export class RemindersModule {}
