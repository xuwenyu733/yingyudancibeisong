import { Controller, GoneException, Get, Param, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { ParentUser } from '../domain/types';
import { MembershipService } from './membership.service';

@Controller('membership')
export class MembershipController {
  constructor(private readonly membershipService: MembershipService) {}

  @Get('plans')
  plans() {
    return { items: [] };
  }

  @Get('status')
  @UseGuards(AuthGuard)
  status(@CurrentUser() parent: ParentUser) {
    return this.membershipService.status(parent);
  }

  @Get('orders')
  @UseGuards(AuthGuard)
  listOrders(@CurrentUser() parent: ParentUser) {
    return this.membershipService.listOrders(parent);
  }

  @Get('orders/:id')
  @UseGuards(AuthGuard)
  getOrder(@CurrentUser() parent: ParentUser, @Param('id') id: string) {
    return this.membershipService.getOrder(parent, id);
  }

  // Retain historical receipts and reconciliation, but never initiate new payments.
  @Post(['orders', 'orders/:id/mock-pay'])
  @UseGuards(AuthGuard)
  closed() {
    throw new GoneException('所有单元已开放，无需购买。');
  }

  @Post('orders/:id/sync')
  @UseGuards(AuthGuard)
  sync(@CurrentUser() parent: ParentUser, @Param('id') id: string) {
    return this.membershipService.syncOrder(parent, id);
  }
}
