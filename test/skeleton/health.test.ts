import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createTestContext, type TestContext } from '../helpers/app.js';

describe('esqueleto: GET /health', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('responde 200 com o banco no ar', async () => {
    const response = await request(ctx.app).get('/health').expect(200);
    expect(response.body).toEqual({ status: 'ok', database: 'ok' });
  });

  it('responde 503 quando o banco não responde', async () => {
    const broken = createApp({
      ...ctx.deps,
      db: { query: () => Promise.reject(new Error('fora do ar')) } as unknown as typeof ctx.db,
    });
    const response = await request(broken).get('/health').expect(503);
    expect(response.body).toEqual({ status: 'error', database: 'unavailable' });
  });
});
