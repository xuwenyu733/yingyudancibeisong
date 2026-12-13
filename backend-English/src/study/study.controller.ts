import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { ParentUser } from '../domain/types';
import { SubmitSessionDto } from './dto/submit-session.dto';
import { StartPracticeDto } from './dto/start-practice.dto';
import { StudyService } from './study.service';
import { ContextEvidenceDto } from './dto/context-evidence.dto';

@Controller()
@UseGuards(AuthGuard)
export class StudyController {
  constructor(private readonly studyService: StudyService) {}

  @Get('study/today')
  today(@CurrentUser() parent: ParentUser) {
    return this.studyService.home(parent);
  }

  @Get('study/learned/:unitId')
  learned(@CurrentUser() parent: ParentUser, @Param('unitId') unitId: string) {
    return this.studyService.learned(parent, unitId);
  }

  @Get('study/review')
  review(@CurrentUser() parent: ParentUser) {
    return this.studyService.review(parent);
  }

  @Post('study/practice')
  start(@CurrentUser() parent: ParentUser, @Body() dto: StartPracticeDto) {
    return this.studyService.start(parent, dto);
  }

  @Post('study/sessions')
  submit(@CurrentUser() parent: ParentUser, @Body() dto: SubmitSessionDto) {
    return this.studyService.submit(parent, dto);
  }

  @Post('study/context-evidence')
  contextEvidence(@CurrentUser() parent: ParentUser, @Body() dto: ContextEvidenceDto) {
    return this.studyService.contextEvidence(parent, dto);
  }

  @Get('wrong-words')
  wrongWords(@CurrentUser() parent: ParentUser) {
    return this.studyService.wrongWords(parent);
  }
}
