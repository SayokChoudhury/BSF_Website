import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';

describe('AppController & Common Envelope (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/ (GET) wraps response in standard success envelope', async () => {
    const res = await request(app.getHttpServer()).get('/').expect(200);
    expect(res.body).toEqual({
      success: true,
      data: 'Hello World!',
    });
  });

  it('/api/v1/health (GET) verifies database connectivity', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      status: 'ok',
      db: 'up',
    });
    expect(typeof res.body.data.timestamp).toBe('string');
  });

  it('/api/v1/does-not-exist (GET) returns standard 404 error envelope', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/does-not-exist')
      .expect(404);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: 'NOT_FOUND',
        message: 'Cannot GET /api/v1/does-not-exist',
      },
    });
  });

  it('malformed JSON body returns standard 400 error envelope', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/does-not-exist')
      .set('Content-Type', 'application/json')
      .send('{"broken": ')
      .expect(400);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: 'BAD_REQUEST',
        message: expect.any(String),
      },
    });
  });

  afterEach(async () => {
    await app.close();
  });
});
