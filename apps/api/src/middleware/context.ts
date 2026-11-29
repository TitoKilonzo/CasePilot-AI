import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '@prisma/client';
import type { Logger } from '../lib/logger.js';

export interface AuthContext {
  user: {
    id: string;
    email: string;
    fullName: string;
    role: UserRole;
    mfaEnabled: boolean;
    mustChangePassword: boolean;
  };
  session: { id: string; mfaVerified: boolean };
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      auth?: AuthContext;
      log: Logger;
    }
  }
}

const SAFE_ID = /^[A-Za-z0-9-]{8,64}$/;

/** Assigns a request id (never trusting an inbound value that isn't a plain id) and logs the request. */
export function requestContext(log: Logger) {
  return (req: Request, res: Response, next: NextFunction) => {
    const inbound = req.header('x-request-id');
    req.requestId = inbound && SAFE_ID.test(inbound) ? inbound : randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    req.log = log;
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      log.info('http', {
        requestId: req.requestId,
        method: req.method,
        route: req.route?.path ? `${req.baseUrl}${req.route.path}` : req.baseUrl || 'unmatched',
        status: res.statusCode,
        ms: Number((process.hrtime.bigint() - started) / 1_000_000n),
        userId: req.auth?.user.id,
      });
    });
    next();
  };
}

export const clientIp = (req: Request) => req.ip ?? null;
export const actorOf = (req: Request) => (req.auth ? { id: req.auth.user.id, role: req.auth.user.role } : null);
