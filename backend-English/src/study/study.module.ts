import { ContinuityService } from './continuity.service';
import { StudyQueries } from './study-queries';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EconomyModule } from '../economy/economy.module';
import { StudyController } from './study.controller';
import { StudyService } from './study.service';

@Module({
  imports: [AuthModule, EconomyModule],
  controllers: [StudyController],
  providers: [StudyService, StudyQueries, ContinuityService],
})
export class StudyModule {}
