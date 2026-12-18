import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import { createApiRouter } from './routes/api.routes.js';
import { CircuitService } from '../../shared/circuit.service.js';
import { readConfig, type ServerConfig } from './config.js';
import { createLogger } from './logger.js';
import { limitRequests } from './limits.js';
import { errorHandler, notFoundHandler, sendProblem } from './problem.js';
import { corsFor, noStore, requestId, securityHeaders } from './security.js';
import type { Lifecycle } from './shutdown.js';

// client/dist is a sibling of the server/ directory. This is resolved
// against the process working directory rather than this module's own
// location, so it depends on the process being started from server/ (which
// is what `npm start --workspace=server` and the Docker image's WORKDIR
// both do). Exported so the convention it depends on can be tested directly.
export function resolveClientDistPath(cwd: string): string {
  return path.resolve(cwd, '../client/dist');
}

/** The largest legitimate request is a small settings object or a call payload, well under this. */
export const JSON_BODY_LIMIT = '16kb';

export interface AppOptions extends Partial<ServerConfig> {
  logger?: Logger;
}

export function createApp(circuitService?: CircuitService, options: AppOptions = {}) {
  const config = { ...readConfig(), ...options };
  const logger = options.logger ?? createLogger(config.logLevel);
  const app = express();
  const service = circuitService || new CircuitService();
  const lifecycle: Lifecycle = { shuttingDown: false };

  app.disable('x-powered-by');
  // A proxy count is trusted only when asked for, so a caller cannot choose its own address with X-Forwarded-For.
  if (config.trustProxy !== false) app.set('trust proxy', config.trustProxy);

  app.use(requestId());
  app.use(pinoHttp({
    logger,
    // Probes run every few seconds; their results show in the status code, not the log.
    autoLogging: { ignore: (req) => req.url === '/livez' || req.url === '/readyz' },
    genReqId: (req) => (req as express.Request).id,
    customLogLevel: (_req, res, error) => (error || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
    customProps: (_req, res) => (res.locals?.problem ? { problem: res.locals.problem } : {}),
    // Method, path and status only. Headers, cookies and query strings are left out of request logs.
    serializers: {
      req: (req) => ({ id: req.id, method: req.method, url: String(req.url).split('?')[0].slice(0, 200), remoteAddress: req.remoteAddress }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
  }));
  app.use(securityHeaders());
  app.use((_req, res, next) => {
    if (lifecycle.shuttingDown) res.setHeader('Connection', 'close');
    next();
  });
  const crossOrigin = corsFor(config.corsOrigins ?? []);
  if (crossOrigin) app.use('/api', crossOrigin);

  // Probes. /livez needs nothing; /readyz checks the service answers and fails while shutting down.
  app.get('/livez', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ status: 'ok' });
  });
  app.get('/readyz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (lifecycle.shuttingDown) {
      res.status(503).json({ status: 'shutting-down' });
      return;
    }
    try {
      service.getGlobalStats();
      res.json({ status: 'ready' });
    } catch (error) {
      res.req.log.error({ err: error }, 'Readiness check failed');
      res.status(503).json({ status: 'unavailable' });
    }
  });

  // API: JSON in, JSON out, with a size limit and a content type check before anything is parsed.
  app.use('/api', noStore, (req, res, next) => {
    const hasBody = Number(req.headers['content-length'] ?? 0) > 0 || req.headers['transfer-encoding'] !== undefined;
    if (hasBody && ['POST', 'PUT', 'PATCH'].includes(req.method) && !req.is('application/json')) {
      sendProblem(req, res, 415, 'The request body must be sent as application/json.');
      return;
    }
    next();
  });
  app.use('/api', express.json({ limit: JSON_BODY_LIMIT }));
  app.use('/api', createApiRouter(service, {
    burstLimit: limitRequests('burst test', config.burstLimit ?? readConfig().burstLimit),
    chaosLimit: limitRequests('chaos', config.chaosLimit ?? readConfig().chaosLimit),
  }));
  app.use('/api', notFoundHandler);

  // Serve static client build if present
  const clientDistPath = resolveClientDistPath(process.cwd());
  if (fs.existsSync(clientDistPath)) {
    app.use(express.static(clientDistPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(clientDistPath, 'index.html'));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return { app, circuitService: service, lifecycle, logger };
}
