import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
};

/**
 * Single exit for errors. Never leaks stack traces, SQL, provider messages or input values.
 * Zod issues are reduced to path + code (Zod's default messages can echo user input).
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = req.requestId;
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'The request is not valid.',
        details: err.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), code: i.code })),
        requestId,
      },
    });
  }
  if (err instanceof AppError) {
    if (err.status === 429 && (err.details as { retryAfterSec?: number } | undefined)?.retryAfterSec) {
      res.setHeader('Retry-After', String((err.details as { retryAfterSec: number }).retryAfterSec));
    }
    return res.status(err.status).json({ error: { code: err.code, message: err.message, requestId } });
  }
  const type = (err as { type?: string })?.type;
  if (type === 'entity.too.large') return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large.', requestId } });
  if (type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'MALFORMED_JSON', message: 'Request body is not valid JSON.', requestId } });
  req.log.error('unhandled_error', { requestId, name: (err as Error)?.name, message: (err as Error)?.message });
  return res.status(500).json({ error: { code: 'INTERNAL', message: 'The request could not be completed.', requestId } });
};
