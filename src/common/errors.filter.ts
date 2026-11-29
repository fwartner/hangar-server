import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, NotFoundException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import express from 'express';

/** Every error is `{ "error": "message" }` like before (plus `errors` per field where sent); unexpected ones are 500 "Internal error" and logged. */
@Catch()
export class ErrorsFilter implements ExceptionFilter {
  catch(e: unknown, host: ArgumentsHost) {
    const req = host.switchToHttp().getRequest<Request>(), res = host.switchToHttp().getResponse<Response>();
    let status = 500, message = 'Internal error', errors: unknown;
    if (e instanceof HttpException) {
      status = e.getStatus();
      const r = e.getResponse() as any;
      message = typeof r === 'string' ? r : Array.isArray(r?.message) ? r.message[0] : r?.message ?? e.message;
      errors = r?.errors; // per-field messages, e.g. PATCH /api/admin/settings
      if (e instanceof NotFoundException && /^Cannot [A-Z]+ /.test(message)) message = 'Not found'; // unknown route
    }
    if (status === 500) console.error(req.method, req.path, e); // path only: ?token= must not reach the log
    if (res.headersSent) return void res.destroy();
    res.status(status).json(errors ? { error: message, errors } : { error: message });
  }
}

const json = express.json({ limit: '1mb', type: () => true });
const form = express.urlencoded({ limit: '1mb', extended: false });
/** Viewing LUTs arrive as .cube text (a 33-point cube is about 1 MB; 65 points about 9 MB). */
const cube = express.text({ limit: '12mb', type: () => true });

/**
 * Bodies: form posts (share passwords) or JSON whatever the content-type, `{}` when empty. Upload chunks
 * (PATCH /api/uploads/:id) are left alone so the controller can stream them to disk.
 */
export function bodies(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'PATCH' && req.path.startsWith('/api/uploads/')) return next();
  const parser = req.method === 'PUT' && req.path.startsWith('/api/luts/') ? cube :
    (req.headers['content-type'] ?? '').includes('application/x-www-form-urlencoded') ? form : json;
  parser(req, res, (err?: any) => {
    if (err) {
      const status = err.type === 'entity.too.large' ? 413 : err.status ?? 400;
      return void res.status(status).json({ error: status === 413 ? 'Body too large' : 'Invalid JSON' });
    }
    req.body ??= {};
    next();
  });
}
