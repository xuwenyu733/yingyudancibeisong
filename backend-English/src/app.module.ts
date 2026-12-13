import { Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AdminModule } from './admin/admin.module';
import { AppController } from './app.controller';
import { PronunciationController } from './pronunciation/pronunciation.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { ChildrenModule } from './children/children.module';
import { MembershipModule } from './membership/membership.module';
import { RemindersModule } from './reminders/reminders.module';
import { ReportsModule } from './reports/reports.module';
import { StoreModule } from './store/store.module';
import { EconomyModule } from './economy/economy.module';
import { StudyModule } from './study/study.module';
import { TextbooksModule } from './textbooks/textbooks.module';

@Module({
  imports: [
    StoreModule,
    AuthModule,
    AdminModule,
    ChildrenModule,
    TextbooksModule,
    StudyModule,
    EconomyModule,
    MembershipModule,
    ReportsModule,
    RemindersModule,
  ],
  controllers: [AppController, PronunciationController],
  providers: [AppService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // A shared browser can change family or child without changing the API URL.
    // Apply this before authentication so sign-in and error responses are covered too.
    consumer.apply((_request: Request, response: Response, next: NextFunction) => {
      response.setHeader('Cache-Control', 'private, no-store');
      next();
    }).forRoutes('{*path}');
  }
}
