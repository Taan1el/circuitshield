import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { CircuitService } from '../../../shared/circuit.service.js';
import type { CircuitBreakerInfo } from '../../../shared/types.js';
import {
  rejectUnknownKeys,
  validateBurstRequest,
  validateChaosPatch,
  validateCircuitConfigPatch,
  validateExecuteBody,
  validateId,
} from '../../../shared/validation.js';
import { configEtag, ifMatchSatisfied } from '../etag.js';
import { sendProblem } from '../problem.js';

function paramId(req: Request): string {
  const raw = req.params.id;
  return Array.isArray(raw) ? raw[0] : String(raw);
}

/** Passes anything a handler throws or rejects with to the one error handler, which logs it and sends a generic 500. */
function guarded(handler: (req: Request, res: Response) => Promise<void> | void): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve()
      .then(() => handler(req, res))
      .catch(next);
  };
}

export class CircuitController {
  constructor(private circuitService: CircuitService) {}

  /** The id in the path must look like an id, and a circuit with it must exist. Answers the request itself when not. */
  private circuitFor(req: Request, res: Response): CircuitBreakerInfo | null {
    const id = validateId(paramId(req));
    if ('error' in id) {
      sendProblem(req, res, 400, id.error);
      return null;
    }
    const circuit = this.circuitService.getCircuit(id.value);
    if (!circuit) {
      sendProblem(req, res, 404, `Circuit '${id.value}' not found`);
      return null;
    }
    return circuit;
  }

  /** Same for routes that take no body at all. */
  private emptyBody(req: Request, res: Response): boolean {
    const unknown = rejectUnknownKeys(req.body, []);
    if (unknown) {
      sendProblem(req, res, 400, unknown.error);
      return false;
    }
    return true;
  }

  public getStats = guarded((_req, res) => {
    res.json({ success: true, data: this.circuitService.getGlobalStats() });
  });

  public getAllCircuits = guarded((_req, res) => {
    res.json({ success: true, data: this.circuitService.getAllCircuits() });
  });

  public getCircuit = guarded((req, res) => {
    const circuit = this.circuitFor(req, res);
    if (!circuit) return;
    res.json({ success: true, data: circuit });
  });

  public getConfig = guarded((req, res) => {
    const circuit = this.circuitFor(req, res);
    if (!circuit) return;
    res.setHeader('ETag', configEtag(circuit.config));
    res.json({ success: true, data: circuit.config });
  });

  public executeCall = guarded(async (req, res) => {
    const circuit = this.circuitFor(req, res);
    if (!circuit) return;
    const validated = validateExecuteBody(req.body);
    if ('error' in validated) {
      sendProblem(req, res, 400, validated.error);
      return;
    }
    const result = await this.circuitService.executeCall(circuit.id, validated.value.payload);
    res.json({ success: true, data: result });
  });

  public resetCircuit = guarded((req, res) => {
    const circuit = this.circuitFor(req, res);
    if (!circuit || !this.emptyBody(req, res)) return;
    this.circuitService.forceReset(circuit.id);
    res.json({ success: true, data: this.circuitService.getCircuit(circuit.id), message: `Circuit '${circuit.id}' reset to CLOSED` });
  });

  public tripCircuit = guarded((req, res) => {
    const circuit = this.circuitFor(req, res);
    if (!circuit || !this.emptyBody(req, res)) return;
    this.circuitService.forceTrip(circuit.id);
    res.json({ success: true, data: this.circuitService.getCircuit(circuit.id), message: `Circuit '${circuit.id}' tripped to OPEN` });
  });

  public updateConfig = guarded((req, res) => {
    const circuit = this.circuitFor(req, res);
    if (!circuit) return;
    const current = configEtag(circuit.config);
    // If-Match is optional. When a caller sends the settings it read, an edit made in between is not overwritten.
    if (!ifMatchSatisfied(req.get('if-match'), current)) {
      res.setHeader('ETag', current);
      sendProblem(req, res, 412, 'The settings changed since you read them. Read them again and repeat your change.');
      return;
    }
    const unknown = rejectUnknownKeys(req.body, ['failureRateThresholdPercent', 'slowCallRateThresholdPercent', 'slowCallDurationThresholdMs', 'minCallsThreshold', 'slidingWindowSize', 'resetTimeoutMs', 'halfOpenTrialCalls', 'bulkheadMaxConcurrent', 'bulkheadMaxWaitMs']);
    const validated = unknown ?? validateCircuitConfigPatch(req.body, circuit.config);
    if ('error' in validated) {
      sendProblem(req, res, 400, validated.error);
      return;
    }
    this.circuitService.updateCircuitConfig(circuit.id, validated.value);
    const updated = this.circuitService.getCircuit(circuit.id);
    if (updated) res.setHeader('ETag', configEtag(updated.config));
    res.json({ success: true, data: updated });
  });

  public updateChaos = guarded((req, res) => {
    const id = validateId(paramId(req));
    if ('error' in id) {
      sendProblem(req, res, 400, id.error);
      return;
    }
    // Only a service the gateway runs can be changed, so ids made up by a caller cannot pile up in memory.
    if (!this.circuitService.getCircuit(id.value)) {
      sendProblem(req, res, 404, `Service '${id.value}' not found`);
      return;
    }
    const unknown = rejectUnknownKeys(req.body, ['latencyMs', 'errorRatePercent']);
    const validated = unknown ?? validateChaosPatch(req.body);
    if ('error' in validated) {
      sendProblem(req, res, 400, validated.error);
      return;
    }
    const updated = this.circuitService.updateDownstreamChaos(id.value, validated.value.latencyMs, validated.value.errorRatePercent);
    res.json({ success: true, data: updated });
  });

  public runBurst = guarded(async (req, res) => {
    const circuit = this.circuitFor(req, res);
    if (!circuit) return;
    const unknown = rejectUnknownKeys(req.body, ['concurrency', 'latencyMs', 'errorRatePercent']);
    const validated = unknown ?? validateBurstRequest(req.body);
    if ('error' in validated) {
      sendProblem(req, res, 400, validated.error);
      return;
    }
    const result = await this.circuitService.runBurstTest({
      circuitId: circuit.id,
      concurrency: validated.value.concurrency,
      simulatedLatencyMs: validated.value.latencyMs,
      simulatedErrorRatePercent: validated.value.errorRatePercent,
    });
    res.json({ success: true, data: result });
  });
}
