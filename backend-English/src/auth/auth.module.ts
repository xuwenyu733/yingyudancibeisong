import { GuardianGuard, GuardianService } from './guardian';
import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';

@Module({
  controllers: [AuthController],
  providers: [AuthService, AuthGuard, GuardianService, GuardianGuard],
  exports: [AuthService, AuthGuard, GuardianService, GuardianGuard],
})
export class AuthModule {}
