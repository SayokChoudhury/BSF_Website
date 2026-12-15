import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule, ObserveInstrument } from './app.module.js';
import { configureAdminUiHosting } from './common/http/admin-ui-static.js';
import { loadAndValidateEnv } from './config/env.schema.js';

async function bootstrap() {
  let env;
  try {
    env = loadAndValidateEnv();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\n[Startup Blocked] ${message}\n`);
    process.exit(1);
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    rawBody: true,
    instrument: ObserveInstrument,
  });

  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();

  let storageOrigin: string | null = null;
  try {
    storageOrigin = new URL(env.STORAGE_PUBLIC_BASE_URL).origin;
  } catch {
    storageOrigin = null;
  }

  app.use(
    helmet({
      contentSecurityPolicy:
        env.NODE_ENV === 'production'
          ? {
              directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                styleSrc: [
                  "'self'",
                  "'unsafe-inline'",
                  'https://fonts.googleapis.com',
                ],
                fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
                imgSrc: [
                  "'self'",
                  'data:',
                  'blob:',
                  'https:',
                  ...(storageOrigin ? [storageOrigin] : []),
                ],
                connectSrc: ["'self'"],
                frameAncestors: ["'none'"],
              },
            }
          : false,
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );

  app.enableCors({
    origin: [env.FRONTEND_ORIGIN],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-CSRF-Token',
      'X-Request-Id',
    ],
    exposedHeaders: ['Content-Disposition'],
  });

  app.use(cookieParser());

  if (env.NODE_ENV !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Bolpur Shanti Foundation API')
      .setDescription(
        'Versioned REST API for the Bolpur Shanti Foundation Digital Platform (Public Website & Admin Management Panel).',
      )
      .setVersion('1.0')
      .addCookieAuth('bsf_session')
      .build();
    const swaggerDoc = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, swaggerDoc);
  }

  configureAdminUiHosting(app);

  await app.listen(env.PORT);
}
await bootstrap();
