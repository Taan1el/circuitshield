import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { CircuitService } from '../../shared/circuit.service.js';
import { createApp } from '../src/app.js';
import { createLogger } from '../src/logger.js';
import { cspDirectives } from '../src/security.js';
import { configEtag, ifMatchSatisfied } from '../src/etag.js';
import { LOCAL_CSP } from '../../client/localBuild.js';

function build(options: Parameters<typeof createApp>[1] = {}, service = new CircuitService()) {
  return { ...createApp(service, options), service };
}

describe('response headers', () => {
  it('sends the security header set on API and page responses and hides the framework', async () => {
    const { app } = build();
    for (const path of ['/api/health', '/livez']) {
      const res = await request(app).get(path);
      expect(res.headers['strict-transport-security']).toMatch(/max-age=\d+/);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(res.headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
      expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
      expect(res.headers['x-powered-by']).toBeUndefined();
    }
  });

  it('marks API responses, including errors, as not cacheable', async () => {
    const { app } = build();
    expect((await request(app).get('/api/circuits')).headers['cache-control']).toBe('no-store');
    expect((await request(app).get('/api/circuits/nope')).headers['cache-control']).toBe('no-store');
  });

  it('sends the same Content-Security-Policy the Pages build puts in its page, plus the header-only directives', async () => {
    const { app } = build();
    const header = (await request(app).get('/livez')).headers['content-security-policy'];
    const sent = cspDirectives(header);
    for (const [name, values] of Object.entries(cspDirectives(LOCAL_CSP))) expect(sent[name]).toEqual(values);
    expect(sent['object-src']).toEqual(["'none'"]);
    expect(sent['frame-ancestors']).toEqual(["'none'"]);
    expect(header).not.toMatch(/unsafe-eval|script-src[^;]*unsafe-inline/);
  });

  it('sends no CORS headers unless an origin is listed, and never echoes an unlisted one', async () => {
    const off = build().app;
    const none = await request(off).get('/api/health').set('Origin', 'https://evil.test');
    expect(none.headers['access-control-allow-origin']).toBeUndefined();

    const on = build({ corsOrigins: ['https://app.example'] }).app;
    const allowed = await request(on).get('/api/health').set('Origin', 'https://app.example');
    expect(allowed.headers['access-control-allow-origin']).toBe('https://app.example');
    const denied = await request(on).get('/api/health').set('Origin', 'https://evil.test');
    expect(denied.headers['access-control-allow-origin']).not.toBe('https://evil.test');
    const nullOrigin = await request(on).get('/api/health').set('Origin', 'null');
    expect(nullOrigin.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('body size and content type', () => {
  it('answers 413 for a body over 16 KB and 415 for a body that is not JSON', async () => {
    const { app } = build();
    const big = await request(app).post('/api/circuits/payments/execute').send({ payload: 'x'.repeat(20_000) });
    expect(big.status).toBe(413);
    expect(big.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(big.body.status).toBe(413);

    const text = await request(app).post('/api/circuits/payments/execute').set('Content-Type', 'text/plain').send('payload');
    expect(text.status).toBe(415);
    expect(text.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(text.body.detail).toMatch(/application\/json/);
  });

  it('still accepts a POST with no body at all, as the console sends for reset and trip', async () => {
    const { app } = build();
    expect((await request(app).post('/api/circuits/payments/reset')).status).toBe(200);
  });

  it('answers 400 for malformed JSON without echoing the parser message', async () => {
    const { app } = build();
    const res = await request(app).post('/api/circuits/payments/config').set('Content-Type', 'application/json').send('{"resetTimeoutMs": ');
    expect(res.status).toBe(400);
    expect(res.body.detail).toBe('The request body is not valid JSON.');
    expect(JSON.stringify(res.body)).not.toMatch(/Unexpected|position|at /);
  });
});

describe('problem+json errors', () => {
  it('describes a 404 with type, title, status, detail and instance and keeps success and error', async () => {
    const { app } = build();
    const res = await request(app).get('/api/circuits/missing').set('X-Request-Id', 'req-42');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      detail: "Circuit 'missing' not found",
      instance: 'urn:request:req-42',
      success: false,
      error: "Circuit 'missing' not found",
    });
  });

  it('answers unknown API routes with a problem, not an HTML page', async () => {
    const { app } = build();
    const res = await request(app).get('/api/nothing-here');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/problem\+json/);
  });

  it('turns a failure inside a handler into a generic 500 and keeps the details in the log only', async () => {
    const lines: string[] = [];
    const logger = createLogger('info', { write: (line: string) => { lines.push(line); } });
    const service = new CircuitService();
    service.getAllCircuits = () => { throw new Error("SELECT * FROM users failed at C:\\srv\\app\\db.ts:12 token=abc"); };
    const { app } = build({ logger }, service);
    const res = await request(app).get('/api/circuits');
    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toMatch(/problem\+json/);
    expect(res.body).toMatchObject({ status: 500, title: 'Internal Server Error', detail: 'Internal server error', error: 'Internal server error', success: false });
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/SELECT|C:\\|db\.ts|token=abc|stack/);
    const logged = lines.join('');
    expect(logged).toMatch(/SELECT \* FROM users/);
    expect(logged).toMatch(/Unhandled error/);
  });
});

describe('allowlist validation', () => {
  let app: ReturnType<typeof build>['app'];
  beforeEach(() => { app = build().app; });

  it('rejects ids that are not plain ids before looking anything up', async () => {
    const res = await request(app).get('/api/circuits/' + encodeURIComponent('a b;drop'));
    expect(res.status).toBe(400);
    const long = await request(app).post(`/api/circuits/${'a'.repeat(65)}/trip`);
    expect(long.status).toBe(400);
  });

  it('rejects unknown query parameters on every route', async () => {
    const res = await request(app).get('/api/circuits?debug=1');
    expect(res.status).toBe(400);
    expect(res.body.detail).toMatch(/Unknown query parameter 'debug'/);
  });

  it('rejects fields a fixed-shape route does not take instead of ignoring them', async () => {
    const config = await request(app).post('/api/circuits/payments/config').send({ resetTimeoutMs: 100, role: 'admin' });
    expect(config.status).toBe(400);
    expect(config.body.detail).toMatch(/Unknown field 'role'/);
    const chaos = await request(app).post('/api/services/payments/chaos').send({ latencyMs: 10, circuitId: 'x' });
    expect(chaos.status).toBe(400);
    const burst = await request(app).post('/api/circuits/payments/burst-test').send({ concurrency: 2, simulatedLatencyMs: 10 });
    expect(burst.status).toBe(400);
    const trip = await request(app).post('/api/circuits/payments/trip').send({ force: true });
    expect(trip.status).toBe(400);
    const execute = await request(app).post('/api/circuits/payments/execute').send({ payload: {}, extra: 1 });
    expect(execute.status).toBe(400);
  });

  it('accepts the documented body for each route', async () => {
    expect((await request(app).post('/api/circuits/payments/burst-test').send({ concurrency: 3, latencyMs: 5, errorRatePercent: 0 })).status).toBe(200);
    expect((await request(app).post('/api/circuits/payments/execute').send({ payload: { amountEur: 5 } })).status).toBe(200);
    expect((await request(app).post('/api/circuits/payments/execute').send({})).status).toBe(200);
  });

  it('bounds the execute payload by depth, size and text length', async () => {
    const deep = { a: { b: { c: { d: { e: { f: 1 } } } } } };
    expect((await request(app).post('/api/circuits/payments/execute').send({ payload: deep })).status).toBe(400);
    expect((await request(app).post('/api/circuits/payments/execute').send({ payload: Array.from({ length: 51 }, (_, i) => i) })).status).toBe(400);
    expect((await request(app).post('/api/circuits/payments/execute').send({ payload: 'y'.repeat(1001) })).status).toBe(400);
  });

  it('refuses a chaos change for a service the gateway does not run, so ids cannot pile up', async () => {
    const res = await request(app).post('/api/services/made-up/chaos').send({ latencyMs: 10, errorRatePercent: 0 });
    expect(res.status).toBe(404);
  });
});

describe('rate limits', () => {
  it('limits the burst test and answers 429 with Retry-After and a problem body', async () => {
    const { app } = build({ burstLimit: { limit: 2, windowMs: 60_000 } });
    expect((await request(app).post('/api/circuits/payments/burst-test').send({ concurrency: 1 })).status).toBe(200);
    expect((await request(app).post('/api/circuits/payments/burst-test').send({ concurrency: 1 })).status).toBe(200);
    const limited = await request(app).post('/api/circuits/payments/burst-test').send({ concurrency: 1 });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(limited.headers['content-type']).toMatch(/problem\+json/);
    expect(limited.body).toMatchObject({ status: 429, success: false });
    expect(limited.body.detail).toMatch(/Try again in \d+ second/);
    // Other routes are not affected.
    expect((await request(app).get('/api/circuits')).status).toBe(200);
  });

  it('limits chaos changes on their own counter', async () => {
    const { app } = build({ chaosLimit: { limit: 1, windowMs: 60_000 } });
    const body = { latencyMs: 10, errorRatePercent: 0 };
    expect((await request(app).post('/api/services/payments/chaos').send(body)).status).toBe(200);
    expect((await request(app).post('/api/services/payments/chaos').send(body)).status).toBe(429);
    expect((await request(app).post('/api/circuits/payments/burst-test').send({ concurrency: 1 })).status).toBe(200);
  });

  it('does not trust X-Forwarded-For unless a proxy hop count is set', async () => {
    const off = build({ burstLimit: { limit: 1, windowMs: 60_000 } }).app;
    await request(off).post('/api/circuits/payments/burst-test').set('X-Forwarded-For', '10.0.0.1').send({ concurrency: 1 });
    const spoofed = await request(off).post('/api/circuits/payments/burst-test').set('X-Forwarded-For', '10.0.0.2').send({ concurrency: 1 });
    expect(spoofed.status).toBe(429);

    const on = build({ burstLimit: { limit: 1, windowMs: 60_000 }, trustProxy: 1 }).app;
    await request(on).post('/api/circuits/payments/burst-test').set('X-Forwarded-For', '10.0.0.1').send({ concurrency: 1 });
    const other = await request(on).post('/api/circuits/payments/burst-test').set('X-Forwarded-For', '10.0.0.2').send({ concurrency: 1 });
    expect(other.status).toBe(200);
  });
});

describe('settings ETag and If-Match', () => {
  it('sends a strong ETag for the settings that does not change when only metrics change', async () => {
    const { app } = build();
    const first = await request(app).get('/api/circuits/payments/config');
    expect(first.status).toBe(200);
    expect(first.headers.etag).toMatch(/^"[0-9a-f]{32}"$/);
    expect(first.body.data.slidingWindowSize).toBeGreaterThan(0);
    await request(app).post('/api/circuits/payments/execute').send({});
    const second = await request(app).get('/api/circuits/payments/config');
    expect(second.headers.etag).toBe(first.headers.etag);
    const cached = await request(app).get('/api/circuits/payments/config').set('If-None-Match', first.headers.etag);
    expect(cached.status).toBe(304);
  });

  it('applies an edit that carries the current ETag and answers with the new one', async () => {
    const { app } = build();
    const read = await request(app).get('/api/circuits/payments/config');
    const edit = await request(app).post('/api/circuits/payments/config').set('If-Match', read.headers.etag).send({ resetTimeoutMs: 1500 });
    expect(edit.status).toBe(200);
    expect(edit.body.data.config.resetTimeoutMs).toBe(1500);
    expect(edit.headers.etag).not.toBe(read.headers.etag);
    expect(edit.headers.etag).toBe((await request(app).get('/api/circuits/payments/config')).headers.etag);
  });

  it('answers 412 and changes nothing when a second client edits with a stale ETag', async () => {
    const { app } = build();
    const read = await request(app).get('/api/circuits/payments/config');
    await request(app).post('/api/circuits/payments/config').set('If-Match', read.headers.etag).send({ resetTimeoutMs: 1500 });
    const stale = await request(app).post('/api/circuits/payments/config').set('If-Match', read.headers.etag).send({ resetTimeoutMs: 9000 });
    expect(stale.status).toBe(412);
    expect(stale.headers['content-type']).toMatch(/problem\+json/);
    expect(stale.headers.etag).toBeDefined();
    expect((await request(app).get('/api/circuits/payments')).body.data.config.resetTimeoutMs).toBe(1500);
  });

  it('keeps If-Match optional so existing callers work unchanged', async () => {
    const { app } = build();
    expect((await request(app).post('/api/circuits/payments/config').send({ resetTimeoutMs: 2000 })).status).toBe(200);
    expect((await request(app).post('/api/circuits/payments/config').set('If-Match', '*').send({ resetTimeoutMs: 2100 })).status).toBe(200);
  });

  it('compares strongly: a weak validator never matches and a list matches any member', () => {
    const tag = configEtag(new CircuitService().getCircuit('payments')!.config);
    expect(ifMatchSatisfied(undefined, tag)).toBe(true);
    expect(ifMatchSatisfied(tag, tag)).toBe(true);
    expect(ifMatchSatisfied(`W/${tag}`, tag)).toBe(false);
    expect(ifMatchSatisfied(`"other", ${tag}`, tag)).toBe(true);
    expect(ifMatchSatisfied('', tag)).toBe(false);
  });
});

describe('health probes', () => {
  it('keeps /api/health and adds /livez and /readyz', async () => {
    const { app } = build();
    expect((await request(app).get('/api/health')).body.status).toBe('ok');
    expect((await request(app).get('/livez')).body).toEqual({ status: 'ok' });
    expect((await request(app).get('/readyz')).body).toEqual({ status: 'ready' });
  });

  it('reports not ready when the service cannot answer', async () => {
    const service = new CircuitService();
    service.getGlobalStats = () => { throw new Error('broken'); };
    const { app } = build({}, service);
    expect((await request(app).get('/readyz')).status).toBe(503);
    expect((await request(app).get('/livez')).status).toBe(200);
  });
});
