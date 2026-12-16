import 'dotenv/config';
import { Logger, ValidationPipe } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { resolveCorsOptions } from './common/cors';
import { validateEnv } from './common/env';
import { WechatPayService } from './pay/wechat-pay.service';

async function bootstrap() {
  // 安全底线：密钥缺失或仍是公开弱值时直接拒绝启动
  validateEnv();
  const corsOptions = resolveCorsOptions(process.env);
  new WechatPayService().assertProductionConfiguration();

  // rawBody：微信支付回调验签需要原始报文
  const app = await NestFactory.create(AppModule, { rawBody: true });
  const accessLog = new Logger('HttpRequest');
  app.use((request: Request, response: Response, next: NextFunction) => {
    const started = performance.now();
    const requestId = randomUUID();
    response.setHeader('X-Request-Id', requestId);
    response.once('finish', () => {
      const elapsedMs = Math.round(performance.now() - started);
      if (response.statusCode >= 500 || elapsedMs >= 1000) {
        const matched: unknown = request.route;
        const route = matched && typeof matched === 'object' && 'path' in matched && typeof matched.path === 'string'
          ? matched.path : 'unmatched';
        accessLog.warn(JSON.stringify({ requestId, method: request.method, route, status: response.statusCode, elapsedMs }));
      }
    });
    next();
  });
  app.setGlobalPrefix('api');
  app.enableCors(corsOptions);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );
  const port = Number(process.env.PORT ?? 3010);
  await app.listen(port, process.env.LEARNING_HTTP_HOST || '0.0.0.0');
}

void bootstrap();
