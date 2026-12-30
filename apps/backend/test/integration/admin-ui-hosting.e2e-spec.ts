import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { configureAdminUiHosting } from '../../src/common/http/admin-ui-static.js';

describe('Admin UI SPA Hosting (e2e)', () => {
  let app: INestApplication<App>;
  let hosted = false;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    hosted = configureAdminUiHosting(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves built Admin SPA at /admin, supports history fallback routes, and returns 404 for missing asset files', async () => {
    expect(hosted).toBe(true);

    const rootRes = await request(app.getHttpServer())
      .get('/admin')
      .expect(200);
    expect(rootRes.headers['content-type']).toContain('text/html');
    expect(rootRes.text).toContain('<div id="root"></div>');
    expect(rootRes.text).toContain('/admin/assets/');

    const loginRes = await request(app.getHttpServer())
      .get('/admin/login')
      .expect(200);
    expect(loginRes.headers['content-type']).toContain('text/html');

    const dashboardRes = await request(app.getHttpServer())
      .get('/admin/dashboard')
      .expect(200);
    expect(dashboardRes.headers['content-type']).toContain('text/html');

    const dottedPatientRes = await request(app.getHttpServer())
      .get('/admin/admissions/Dr.%20A.Sen')
      .expect(200);
    expect(dottedPatientRes.headers['content-type']).toContain('text/html');

    await request(app.getHttpServer())
      .get('/admin/assets/missing-bundle-xyz.js')
      .expect(404);

    await request(app.getHttpServer())
      .get('/admin/missing-file.css')
      .expect(404);
  });
});
