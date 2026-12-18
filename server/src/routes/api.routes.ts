import { Router, type RequestHandler } from 'express';
import { CircuitController } from '../controllers/circuit.controller.js';
import { CircuitService } from '../../../shared/circuit.service.js';
import { sendProblem } from '../problem.js';

export interface ApiRouterOptions {
  /** Applied before the burst test, which runs up to 100 calls at once. */
  burstLimit?: RequestHandler;
  /** Applied before a chaos change, which can set a downstream latency of a minute. */
  chaosLimit?: RequestHandler;
}

const pass: RequestHandler = (_req, _res, next) => next();

export function createApiRouter(circuitService: CircuitService, options: ApiRouterOptions = {}): Router {
  const router = Router();
  const controller = new CircuitController(circuitService);

  // No API route reads a query string, so a stray one is reported rather than ignored.
  router.use((req, res, next) => {
    const names = Object.keys(req.query);
    if (names.length > 0) {
      sendProblem(req, res, 400, `Unknown query ${names.length === 1 ? 'parameter' : 'parameters'} ${names.map((name) => `'${name.slice(0, 40)}'`).join(', ')}. This route takes none.`);
      return;
    }
    next();
  });

  // Health
  router.get('/health', (_req, res) => {
    const stats = circuitService.getGlobalStats();
    res.json({
      status: 'ok',
      service: 'CircuitShield',
      circuitsCount: stats.circuitsCount,
      openCircuits: stats.openCircuitsCount,
    });
  });

  // Telemetry
  router.get('/stats', controller.getStats);

  // Circuits
  router.get('/circuits', controller.getAllCircuits);
  router.get('/circuits/:id', controller.getCircuit);
  router.get('/circuits/:id/config', controller.getConfig);
  router.post('/circuits/:id/execute', controller.executeCall);
  router.post('/circuits/:id/reset', controller.resetCircuit);
  router.post('/circuits/:id/trip', controller.tripCircuit);
  router.post('/circuits/:id/config', controller.updateConfig);
  router.post('/circuits/:id/burst-test', options.burstLimit ?? pass, controller.runBurst);

  // Chaos settings
  router.post('/services/:id/chaos', options.chaosLimit ?? pass, controller.updateChaos);

  return router;
}
