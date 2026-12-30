import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { redactSensitiveUrlParams } from './common/utils/request-client.util.js';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { createObserveModule } from '@nestjs/observe';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter.js';
import { AuditLogInterceptor } from './common/interceptors/audit-log.interceptor.js';
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor.js';
import { MailerModule } from './infrastructure/mailer/mailer.module.js';
import { PrismaModule } from './infrastructure/prisma/prisma.module.js';
import { RevalidationModule } from './infrastructure/revalidation/revalidation.module.js';
import { StorageModule } from './infrastructure/storage/storage.module.js';
import { AnnouncementsModule } from './modules/announcements/announcements.module.js';
import { AdmissionsModule } from './modules/admissions/admissions.module.js';
import { AuditLogsModule } from './modules/audit-logs/audit-logs.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { BlogModule } from './modules/blog/blog.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { EnquiriesModule } from './modules/enquiries/enquiries.module.js';
import { FaqsModule } from './modules/faqs/faqs.module.js';
import { FinanceModule } from './modules/finance/finance.module.js';
import { GalleryModule } from './modules/gallery/gallery.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { MediaModule } from './modules/media/media.module.js';
import { PagesModule } from './modules/pages/pages.module.js';
import { ServicesModule } from './modules/services/services.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { StaffModule } from './modules/staff/staff.module.js';
import { TestimonialsModule } from './modules/testimonials/testimonials.module.js';
import { UsersRbacModule } from './modules/users-rbac/users-rbac.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

const DEFAULT_THROTTLE_LIMIT =
  process.env.E2E_TEST_MODE === 'true' ? 10_000 : 60;

const PII_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  'req.body.password',
  'req.body.newPassword',
  'req.body.confirmPassword',
  'req.body.token',
  'req.body.phone',
  'req.body.mobileNumber',
  'req.body.emergencyContactNumber',
  'req.body.fullAddress',
  'req.body.email',
  'req.body.guardianEmail',
  'req.body.recipientEmail',
  'req.body.message',
  'req.body.psychiatricHistory',
  'req.body.currentMedications',
  'req.body.doctorObservations',
  'req.body.emergencyMedicalNotes',
  'req.body.dailyProgressReport',
  'req.body.medicationRecords',
];

const observeAppKey = process.env.OBSERVE_APP_KEY?.trim();
const observeAppSecret = process.env.OBSERVE_APP_SECRET?.trim();
const optionalObserveImports =
  observeAppKey && observeAppSecret
    ? [
        ObserveModule.forRoot({
          appKey: observeAppKey,
          appSecret: observeAppSecret,
          serviceId: 'backend',
        }),
      ]
    : [];

export function serializeHttpRequestForLog(req: {
  id?: unknown;
  method?: string;
  url?: string;
  headers?: Record<string, unknown>;
}) {
  let sanitizedHeaders = req.headers;
  if (req.headers && typeof req.headers === 'object') {
    const hasReferer = typeof req.headers.referer === 'string';
    const hasReferrer = typeof req.headers.referrer === 'string';
    if (hasReferer || hasReferrer) {
      sanitizedHeaders = {
        ...req.headers,
        ...(hasReferer
          ? { referer: redactSensitiveUrlParams(req.headers.referer as string) }
          : {}),
        ...(hasReferrer
          ? {
              referrer: redactSensitiveUrlParams(req.headers.referrer as string),
            }
          : {}),
      };
    }
  }
  return {
    id: req.id,
    method: req.method,
    url: redactSensitiveUrlParams(req.url),
    headers: sanitizedHeaders,
  };
}

@Module({
  imports: [
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box when OBSERVE_APP_KEY and
    // OBSERVE_APP_SECRET are both configured.
    ...optionalObserveImports,
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.NODE_ENV === 'test' ? 'silent' : 'info',
        redact: {
          paths: PII_REDACT_PATHS,
          censor: '[REDACTED]',
        },
        serializers: {
          req: serializeHttpRequestForLog,
        },
        genReqId: (req) => {
          const headerId = req.headers['x-request-id'];
          if (typeof headerId === 'string' && headerId.length > 0) {
            return headerId;
          }
          return randomUUID();
        },
      },
    }),
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60_000,
        limit: DEFAULT_THROTTLE_LIMIT,
      },
    ]),
    PrismaModule,
    MailerModule,
    RevalidationModule,
    StorageModule,
    AnnouncementsModule,
    AdmissionsModule,
    AuditLogsModule,
    AuthModule,
    BlogModule,
    DashboardModule,
    EnquiriesModule,
    FaqsModule,
    FinanceModule,
    GalleryModule,
    HealthModule,
    MediaModule,
    PagesModule,
    ServicesModule,
    SettingsModule,
    StaffModule,
    TestimonialsModule,
    UsersRbacModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditLogInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ResponseEnvelopeInterceptor,
    },
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
  ],
})
export class AppModule {}
