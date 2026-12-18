import { STATUS_CODES } from 'node:http';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';

export const PROBLEM_JSON = 'application/problem+json';

/** The text clients already read as `error`. Nothing internal ever goes in it. */
export const INTERNAL_ERROR_MESSAGE = 'Internal server error';

/**
 * Writes an RFC 9457 problem document. `error` and `success` stay in the body
 * because the console and existing callers read them.
 */
export function sendProblem(req: Request, res: Response, status: number, detail: string, extra: Record<string, unknown> = {}): void {
  if (status >= 400 && status < 500) res.locals.problem = detail;
  res
    .status(status)
    .type(PROBLEM_JSON)
    .json({
      type: 'about:blank',
      title: STATUS_CODES[status] ?? 'Error',
      status,
      detail,
      instance: `urn:request:${req.id}`,
      success: false,
      error: detail,
      ...extra,
    });
}

/** A problem a handler raises on purpose, with a message that is safe to show. */
export class HttpError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}, public headers: Record<string, string> = {}) {
    super(message);
  }
}

export const notFoundHandler: RequestHandler = (req, res) => {
  sendProblem(req, res, 404, 'No such route.');
};

interface ParserError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
  expose?: boolean;
}

/** The one place errors become responses. A stack, a path or a library message is logged, never sent. */
export const errorHandler: ErrorRequestHandler = (err: ParserError, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof HttpError) {
    for (const [name, value] of Object.entries(err.headers)) res.setHeader(name, value);
    sendProblem(req, res, err.status, err.message, err.extra);
    return;
  }
  if (err.type === 'entity.too.large') {
    sendProblem(req, res, 413, 'The request body is too large. The limit is 16 KB.');
    return;
  }
  if (err.type === 'entity.parse.failed') {
    sendProblem(req, res, 400, 'The request body is not valid JSON.');
    return;
  }
  if (err.type === 'charset.unsupported' || err.type === 'encoding.unsupported') {
    sendProblem(req, res, 415, 'The request body must be UTF-8 JSON without compression.');
    return;
  }
  const status = err.status ?? err.statusCode;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    sendProblem(req, res, status, STATUS_CODES[status] ?? 'The request could not be processed.');
    return;
  }
  req.log.error({ err }, 'Unhandled error');
  sendProblem(req, res, 500, INTERNAL_ERROR_MESSAGE);
};
