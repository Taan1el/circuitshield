import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { CircuitService } from '../../shared/circuit.service.js';
import { createApp } from '../src/app.js';
import { createLogger } from '../src/logger.js';

function capture() {
  const lines: string[] = [];
  const logger = createLogger('info', { write: (line: string) => { lines.push(line); } });
  return { lines, logger, records: () => lines.map((line) => JSON.parse(line) as Record<string, any>) };
}

describe('structured logs', () => {
  it('writes JSON and redacts credentials wherever they appear', () => {
    const { lines, logger } = capture();
    logger.info({ req: { headers: { authorization: 'Bearer abc', cookie: 'sid=1' } }, password: 'hunter2', user: { token: 't-1', name: 'kept' } }, 'check');
    const text = lines.join('');
    expect(text).not.toMatch(/Bearer abc|sid=1|hunter2|t-1/);
    expect(text).toContain('kept');
    expect(JSON.parse(lines[0]).msg).toBe('check');
  });

  it('gives each request an id, echoes it and logs the request with that id', async () => {
    const { logger, records } = capture();
    const { app } = createApp(new CircuitService(), { logger });
    const generated = await request(app).get('/api/health');
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);

    const supplied = await request(app).get('/api/health').set('X-Request-Id', 'trace-1234.abc');
    expect(supplied.headers['x-request-id']).toBe('trace-1234.abc');

    const entries = records().filter((entry) => entry.req);
    expect(entries.map((entry) => entry.req.id)).toEqual([generated.headers['x-request-id'], 'trace-1234.abc']);
    expect(entries[0].res.statusCode).toBe(200);
  });

  it('replaces an unsafe incoming request id instead of echoing it', async () => {
    const { app } = createApp(new CircuitService(), { logger: capture().logger });
    const res = await request(app).get('/api/health').set('X-Request-Id', 'bad id with spaces');
    expect(res.headers['x-request-id']).not.toContain(' ');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('keeps authorization headers and query strings out of request logs and records the reason for a refusal', async () => {
    const { lines, logger, records } = capture();
    const { app } = createApp(new CircuitService(), { logger });
    await request(app).post('/api/circuits/payments/reset').set('Authorization', 'Bearer secret-value').set('Cookie', 'sid=abc').send({ extra: 1 });
    const text = lines.join('');
    expect(text).not.toMatch(/secret-value|sid=abc/);
    const refused = records().find((entry) => entry.res?.statusCode === 400);
    expect(refused?.level).toBe(40);
    expect(refused?.problem).toMatch(/Unknown field 'extra'/);
  });
});

describe('probe logging', () => {
  it('leaves the liveness and readiness probes out of the request log', async () => {
    const { logger, records } = capture();
    const { app } = createApp(new CircuitService(), { logger });
    await request(app).get('/livez');
    await request(app).get('/readyz');
    await request(app).get('/api/health');
    expect(records().filter((entry) => entry.req).map((entry) => entry.req.url)).toEqual(['/api/health']);
  });
});
