import { IsOptional, Matches } from 'class-validator';

export class BrowserLoginDto {
  @IsOptional()
  @Matches(/^[0-9a-f]{64}$/)
  deviceKey?: string;
}
