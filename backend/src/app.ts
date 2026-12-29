import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { info } from 'node:console';
import { prepareExport, type PreviewResponse } from './export-project.js';
import { review, type ReviewResponse } from './review.js';
import { validateProject, type ValidationResponse } from './validate-project.js';
import { convertProject, type CandidateResponse } from './convert-project.js';
import { project, type ProjectResponse } from './project.js';
import { projectLimits } from './project-policy.js';
import express, { type ErrorRequestHandler, type Express, type RequestHandler } from 'express';
import { GroqProvider } from './groq.js';
import {
  envelope, errors, failure, limits, readInput, RequestError, safeName, type Failure, type Operation,
} from './contracts.js';
import { processFile, type FileSuccess, type Services } from './service.js';

export interface AccessEvent {
  requestId: string;
  operation: Operation | 'health' | 'project' | 'other';
  status: number;
  durationMs: number;
}
export interface ApiOptions extends Partial<Services> {
  log?: (event: AccessEvent) => void;
}
export interface HealthResponse {
  ok: true;
  requestId: string;
  status: 'healthy';
  capabilities: { aiEnabled: boolean; limits: typeof limits };
}
export interface BatchResponse {
  ok: true;
  requestId: string;
  results: (FileSuccess | Failure)[];
  summary: { total: number; succeeded: number; failed: number; incomplete: number; scenarios: number; steps: number };
}
export type ApiResponse = PreviewResponse | ReviewResponse | ValidationResponse | CandidateResponse | ProjectResponse | HealthResponse | BatchResponse | ((FileSuccess | Failure) & { requestId: string });

const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const projectRoutes = ['/api/project/import', '/api/project/analyze', '/api/project/convert', '/api/project/validate',
  '/api/project/review','/api/project/review/decision','/api/project/review/complete', '/api/project/export/preview','/api/project/export'];
const routes = [...projectRoutes, '/api/health', '/api/parse', '/api/convert', '/api/validate'];

export function createApp(options: ApiOptions = {}): Express {
  const app = express();
  const services: Services = { environment: options.environment ?? env, transport: options.transport };
  const log = options.log ?? (event => info(JSON.stringify(event)));
  const origins = new Set((services.environment.QE_CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',').map(v => v.trim()).filter(v => /^https?:\/\//.test(v) && localHost.test(v.split('//')[1])));
  let active = 0;

  app.disable('x-powered-by');
  app.disable('etag');
  app.set('query parser', false);
  app.use((req, res, next) => {
    const requestId = randomUUID();
    const started = Date.now();
    res.locals.requestId = requestId;
    res.set({ 'X-Request-ID': requestId, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.once('finish', () => log({
      requestId, operation: res.locals.operation ?? 'other', status: res.statusCode, durationMs: Date.now() - started,
    }));
    if (!localHost.test(req.headers.host ?? '')) throw new RequestError('FORBIDDEN');
    const origin = req.get('Origin');
    res.vary('Origin');
    if (origin !== undefined) {
      if (!origins.has(origin)) throw new RequestError('FORBIDDEN');
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Access-Control-Expose-Headers', 'X-Request-ID');
    }
    next();
  });
  app.options(routes, (req, res) => {
    res.set('Access-Control-Allow-Methods', req.path === '/api/health' ? 'GET' : 'POST');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    res.sendStatus(204);
  });
  app.get('/api/health', (_req, res) => {
    res.locals.operation = 'health';
    res.json({
      ok: true, requestId: res.locals.requestId, status: 'healthy',
      capabilities: { aiEnabled: new GroqProvider(services.environment, services.transport).configured(), limits },
    } satisfies HealthResponse);
  });

  const json = express.json({ limit: limits.jsonBytes, inflate: false, strict: false });
  function handler(operation: Operation): RequestHandler {
    return async (req, res) => {
      const { requestId } = res.locals;
      const { files, batch, options } = envelope(req.body, operation);
      if (active >= limits.concurrent) throw new RequestError('BUSY');
      active++;
      try {
        const names = new Set<string>();
        const results: BatchResponse['results'] = [];
        for (const file of files) {
          if (res.destroyed) return;
          try {
            const input = readInput(file, operation, batch);
            const name = input.filename.toLowerCase();
            if (names.has(name)) throw new RequestError('DUPLICATE_FILENAME');
            names.add(name);
            results.push(await processFile(operation, input, options, services));
          } catch (error) {
            results.push(failure(error, safeName(file), options.mode==='ai-assisted' ? options.dataClassification : undefined));
          }
        }
        if (!batch) {
          const result = results[0];
          res.status(result.ok ? 200 : errors[result.error.code][0]).json({ requestId, ...result });
          return;
        }
        const successes = results.filter((r): r is FileSuccess => r.ok);
        res.json({
          ok: true, requestId, results,
          summary: {
            total: results.length, succeeded: successes.length, failed: results.length - successes.length,
            incomplete: successes.filter(r => 'complete' in r && !r.complete).length,
            scenarios: successes.reduce((sum, r) => sum + r.summary.scenarios, 0),
            steps: successes.reduce((sum, r) => sum + r.summary.steps, 0),
          },
        } satisfies BatchResponse);
      } finally {
        active--;
      }
    };
  }

  for (const operation of ['parse', 'convert', 'validate'] as const) {
    app.post('/api/' + operation, (req, res, next) => {
      res.locals.operation = operation;
      if (!req.is('application/json')) throw new RequestError('JSON_REQUIRED');
      next();
    }, json, handler(operation));
  }
  app.post(projectRoutes, (req, res, next) => {
    res.locals.operation = 'project';
    if (!req.is('application/json')) throw new RequestError('JSON_REQUIRED');
    if (active >= limits.concurrent) throw new RequestError('BUSY');
    active++;
    res.once('close', () => { active--; });
    next();
  }, express.json({ limit: projectLimits.json, inflate: false }), async (req, res) => {
    const operation=req.path.toLowerCase().replace(/\/$/,"").split("/").at(-1)!;
    if (operation==="preview" || operation==="export") {
      const {preview,zip}=await prepareExport(req.body,operation==="export");
      if (operation==="preview") res.json({ok:true,requestId:res.locals.requestId,preview} satisfies PreviewResponse);
      else res.attachment(preview.filename).type("application/zip").send(zip);
      return;
    }
    if (["review","decision","complete"].includes(operation)) {
      const response=await review(operation,req.body);
      res.json({ok:true,requestId:res.locals.requestId,...response} satisfies ReviewResponse);
      return;
    }
    if (/\/validate\/?$/i.test(req.path)) {
      const report = await validateProject(req.body);
      res.json({ ok:true,requestId:res.locals.requestId,report } satisfies ValidationResponse);
      return;
    }
    if (/\/convert\/?$/i.test(req.path)) {
      const candidate = await convertProject(req.body, services);
      res.json({ ok: true, requestId: res.locals.requestId, candidate } satisfies CandidateResponse);
      return;
    }
    res.json({ ok: true, requestId: res.locals.requestId,
      project: project(req.body, req.path.toLowerCase().replace(/\/$/, '').endsWith('/analyze')),
    } satisfies ProjectResponse);
  });
  app.use(() => { throw new RequestError('NOT_FOUND'); });
  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (res.headersSent) return _next(new RequestError('INTERNAL'));
    const issue = error instanceof RequestError ? error : new RequestError(
      error?.type === 'entity.too.large' ? 'TOO_LARGE'
        : error?.type === 'entity.parse.failed' ? 'INVALID_JSON'
        : error?.status === 415 ? 'JSON_REQUIRED' : 'INTERNAL');
    res.status(errors[issue.code][0]).json({ requestId: res.locals.requestId, ...failure(issue) });
  };
  app.use(handleError);
  return app;
}
