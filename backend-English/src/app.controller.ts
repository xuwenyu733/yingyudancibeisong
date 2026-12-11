import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { AppService } from './app.service';
import { PrismaService } from './prisma/prisma.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService, private readonly prisma: PrismaService) {}

  @Get('ready')
  async ready() {
    try { await this.prisma.$queryRaw`SELECT 1`; }
    catch { throw new ServiceUnavailableException('学习数据库尚未就绪'); }
    const previewBuild = process.env.LEARNING_PREVIEW_BUILD;
    return previewBuild && /^[a-f0-9]{64}$/.test(previewBuild) ? { ok: true, previewBuild } : { ok: true };
  }

  @Get('health')
  getHealth() {
    return this.appService.getHealth();
  }
}
