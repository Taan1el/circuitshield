import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { APP_CSP, HEADER_ONLY_CSP } from '../../shared/csp.js';

declare module 'express-serve-static-core' {
  interface Request {
    /** Identifier for this request, taken from a valid X-Request-Id header or generated. */
    id: string;
  }
}

/** Turns a policy string into the directive map helmet expects. */
export function cspDirectives(policy: string): Record<string, string[]> {
  const directives: Record<string, string[]> = {};
  for (const part of policy.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) directives[name] = values;
  }
  return directives;
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

/** Accepts a caller's X-Request-Id only when it is short and plain, so it is safe to log and echo. */
export function requestId(): RequestHandler {
  return (req, res, next) => {
    const incoming = req.get('x-request-id');
    req.id = incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
    res.setHeader('X-Request-Id', req.id);
    next();
  };
}

/** Security headers on every response. The policy matches the one the Pages build carries in its page. */
export function securityHeaders(): RequestHandler[] {
  const helmetHandler = helmet({
    contentSecurityPolicy: { useDefaults: false, directives: cspDirectives(`${APP_CSP}; ${HEADER_ONLY_CSP}`) },
    strictTransportSecurity: { maxAge: 15_552_000, includeSubDomains: true },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    xContentTypeOptions: true,
  });
  const permissions: RequestHandler = (_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  };
  return [helmetHandler, permissions];
}

/** API responses describe live state, so no cache may keep them. */
export function noStore(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  next();
}

/** CORS stays off unless origins are listed. A listed origin is matched exactly and never echoed otherwise. */
export function corsFor(origins: string[]): RequestHandler | null {
  if (origins.length === 0) return null;
  return cors({ origin: origins, methods: ['GET', 'POST'], allowedHeaders: ['Content-Type', 'If-Match', 'X-Request-Id'], exposedHeaders: ['ETag', 'Retry-After', 'X-Request-Id'], maxAge: 600 });
}
