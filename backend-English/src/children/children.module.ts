import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OfflineImportService } from './offline-import.service';
import { ChildrenController } from './children.controller';
import { ChildrenService } from './children.service';

@Module({
  imports: [AuthModule],
  controllers: [ChildrenController],
  providers: [ChildrenService, OfflineImportService],
})
export class ChildrenModule {}
