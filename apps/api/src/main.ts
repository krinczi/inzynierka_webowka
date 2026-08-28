import 'reflect-metadata';
import { loadLocalEnv } from './common/env/load-env';

loadLocalEnv();

import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { validateRuntimeSecurity } from './common/env/runtime-security';

async function bootstrap() {
  validateRuntimeSecurity();
  const app = await NestFactory.create(AppModule);
  const origins = (process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim());

  app.setGlobalPrefix('api');
  if (process.env.NODE_ENV === 'production') {
    const trustProxyHops = Number.parseInt(process.env.TRUST_PROXY_HOPS ?? '1', 10);
    app.getHttpAdapter().getInstance().set('trust proxy', trustProxyHops);
  }
  app.enableCors({
    origin: origins,
    credentials: true
  });
  app.use(helmet());
  app.use(compression());
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true
    })
  );

  if (process.env.NODE_ENV !== 'production' || process.env.SWAGGER_ENABLED === 'true') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('STM32H753 IoT Management API')
      .setDescription(
        'REST API for users, devices, telemetry, events, diagnostics and service jobs.'
      )
      .setVersion('1.0.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, swaggerConfig));
  }

  const port = Number(process.env.API_PORT ?? 3000);
  await app.listen(port);
  console.log(`API listening on port ${port}.`);
}

void bootstrap();
