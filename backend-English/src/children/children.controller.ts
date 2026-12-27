import { GuardianGuard } from '../auth/guardian';
import { OfflineImportDto, OfflineImportService } from './offline-import.service';
import { Body, Controller, Get, Ip, Param, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { ParentUser } from '../domain/types';
import { ChildrenService } from './children.service';
import { CreateChildDto } from './dto/create-child.dto';
import { UpdateDailyGoalDto } from './dto/update-daily-goal.dto';
import { UpdateChildTextbookDto } from './dto/update-child-textbook.dto';

@Controller('children')
@UseGuards(AuthGuard)
export class ChildrenController {
  constructor(private readonly childrenService: ChildrenService, private readonly offlineImport: OfflineImportService) {}

  @Post('offline-import')
  importOffline(@CurrentUser() parent:ParentUser, @Body() dto:OfflineImportDto, @Ip() address:string) {
    return this.offlineImport.import(parent,dto,address);
  }

  @Get()
  list(@CurrentUser() parent: ParentUser) {
    return this.childrenService.list(parent);
  }

  @Post()
  create(@CurrentUser() parent: ParentUser, @Body() dto: CreateChildDto) {
    return this.childrenService.create(parent, dto);
  }

  @Post(':id/current')
  @UseGuards(GuardianGuard)
  select(@CurrentUser() parent: ParentUser, @Param('id') id: string) {
    return this.childrenService.select(parent, id);
  }

  @Post(':id/daily-goal')
  @UseGuards(GuardianGuard)
  updateDailyGoal(@CurrentUser() parent: ParentUser, @Param('id') id: string, @Body() dto: UpdateDailyGoalDto) {
    return this.childrenService.updateGoal(parent, id, dto);
  }

  @Post(':id/textbook')
  @UseGuards(GuardianGuard)
  updateTextbook(
    @CurrentUser() parent: ParentUser,
    @Param('id') id: string,
    @Body() dto: UpdateChildTextbookDto,
  ) {
    return this.childrenService.updateTextbook(parent, id, dto.textbookId, dto);
  }
}
