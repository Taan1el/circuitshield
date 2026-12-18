import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { CircuitService } from '../../shared/circuit.service.js';
import { createApp } from '../src/app.js';
import { createLogger } from '../src/logger.js';
import { createShutdown, installShutdownHandlers } from '../src/shutdown.js';

const quiet = createLogger('silent');

function listen(handler: http.RequestListener): Promise<http.Server> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function exited(): { exit: (code: number) => void; done: Promise<number>; codes: number[] } {
  const codes: number[] = [];
  let resolve!: (code: number) => void;
  const done = new Promise<number>((r) => { resolve = r; });
  return { exit: (code) => { codes.push(code); resolve(code); }, done, codes };
}

describe('graceful shutdown', () => {
  it('stops being ready, closes idle keep-alive connections and exits with 0', async () => {
    const { app, lifecycle } = createApp(new CircuitService());
    const server = await listen(app);
    const agent = new http.Agent({ keepAlive: true });
    const port = (server.address() as AddressInfo).port;
    const get = (path: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path, agent }, (res) => {
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      }).on('error', reject);
    });

    expect((await get('/readyz')).status).toBe(200);
    const { exit, done } = exited();
    const shutdown = createShutdown({ server, lifecycle, logger: quiet, timeoutMs: 5000, exit });
    await shutdown('SIGTERM');
    expect(await done).toBe(0);
    expect(lifecycle.shuttingDown).toBe(true);
    expect(server.listening).toBe(false);
    agent.destroy();
  });

  it('answers /readyz with 503 while shutting down but keeps /livez alive', async () => {
    const { app, lifecycle } = createApp(new CircuitService());
    expect((await request(app).get('/readyz')).status).toBe(200);
    lifecycle.shuttingDown = true;
    const ready = await request(app).get('/readyz');
    expect(ready.status).toBe(503);
    expect(ready.body.status).toBe('shutting-down');
    expect(ready.headers.connection).toBe('close');
    expect((await request(app).get('/livez')).status).toBe(200);
  });

  it('cuts connections and exits with 1 when requests do not finish within the timeout', async () => {
    const server = await listen((_req, res) => { res.writeHead(200); res.write('start'); });
    const port = (server.address() as AddressInfo).port;
    const pending = new Promise<void>((resolve) => {
      http.get({ host: '127.0.0.1', port, path: '/' }, (res) => { res.on('data', () => undefined); res.on('error', () => resolve()); res.on('close', () => resolve()); }).on('error', () => resolve());
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const { exit, done } = exited();
    const shutdown = createShutdown({ server, lifecycle: { shuttingDown: false }, logger: quiet, timeoutMs: 100, exit });
    void shutdown('SIGINT');
    expect(await done).toBe(1);
    await pending;
  });

  it('runs once even when the signal arrives twice, and closes extra resources first', async () => {
    const server = await listen((_req, res) => res.end('ok'));
    const { exit, done, codes } = exited();
    const order: string[] = [];
    const shutdown = createShutdown({ server, lifecycle: { shuttingDown: false }, logger: quiet, timeoutMs: 5000, exit, closeResources: () => { order.push('resources'); } });
    await Promise.all([shutdown('SIGTERM'), shutdown('SIGTERM')]);
    await done;
    expect(codes).toEqual([0]);
    expect(order).toEqual(['resources']);
  });

  it('registers handlers for SIGTERM and SIGINT without sending a signal', () => {
    const handlers = new Map<string, () => void>();
    const shutdown = vi.fn(async () => undefined);
    installShutdownHandlers(shutdown, { on: (event: string, listener: () => void) => { handlers.set(event, listener); return process; } } as never);
    expect([...handlers.keys()].sort()).toEqual(['SIGINT', 'SIGTERM']);
    handlers.get('SIGTERM')?.();
    expect(shutdown).toHaveBeenCalledWith('SIGTERM');
  });
});
