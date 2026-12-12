import { IsIn, IsInt, IsOptional, IsString } from 'class-validator';

export class CreateOrderDto {
  @IsString()
  @IsIn(['month', 'term'])
  planId!: 'month' | 'term';

  // Older clients send only a plan ID. These fields guard against a stale
  // offer; the service never uses client input as the billing amount.
  @IsOptional()
  @IsInt()
  expectedPrice?: number;

  @IsOptional()
  @IsInt()
  expectedDays?: number;

  @IsOptional()
  @IsString()
  expectedName?: string;
}
