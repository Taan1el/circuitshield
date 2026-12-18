import type {
  CircuitBreakerInfo,
  CircuitConfig,
  ExecutionResult,
  BurstTestRequest,
  BurstTestResult,
  GlobalStats,
  DownstreamServiceConfig,
} from '../../../shared/types.js';

const API_BASE = '/api';

/** True for application/json and for any +json type such as application/problem+json. */
export function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const type = contentType.split(';')[0].trim().toLowerCase();
  return type === 'application/json' || type.endsWith('+json');
}

/**
 * The message for a failed response. The server describes a failure as a
 * problem document (application/problem+json) with a `detail`; older
 * responses carry `error`. Falls back to the status text when the body is
 * not JSON or has neither.
 */
export async function errorMessage(res: Response, prefix: string): Promise<string> {
  let detail = '';
  if (isJsonContentType(res.headers.get('content-type'))) {
    try {
      const body = await res.json();
      const text = typeof body?.detail === 'string' ? body.detail : typeof body?.error === 'string' ? body.error : '';
      detail = text.slice(0, 300);
    } catch {
      // The body was not readable JSON; the status text below is used instead.
    }
  }
  return `${prefix}: ${detail || res.statusText || `status ${res.status}`}`;
}

export async function fetchStats(): Promise<GlobalStats> {
  const res = await fetch(`${API_BASE}/stats`);
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to fetch stats'));
  const json = await res.json();
  return json.data;
}

export async function fetchCircuits(): Promise<CircuitBreakerInfo[]> {
  const res = await fetch(`${API_BASE}/circuits`);
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to fetch circuits'));
  const json = await res.json();
  return json.data;
}

export async function executeCircuitCall(circuitId: string, payload?: any): Promise<ExecutionResult> {
  const res = await fetch(`${API_BASE}/circuits/${encodeURIComponent(circuitId)}/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload }),
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Execution failed'));
  const json = await res.json();
  return json.data;
}

export async function resetCircuit(circuitId: string): Promise<CircuitBreakerInfo> {
  const res = await fetch(`${API_BASE}/circuits/${encodeURIComponent(circuitId)}/reset`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Reset failed'));
  const json = await res.json();
  return json.data;
}

export async function tripCircuit(circuitId: string): Promise<CircuitBreakerInfo> {
  const res = await fetch(`${API_BASE}/circuits/${encodeURIComponent(circuitId)}/trip`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Trip failed'));
  const json = await res.json();
  return json.data;
}

export async function updateCircuitConfig(circuitId: string, config: Partial<CircuitConfig>): Promise<CircuitBreakerInfo> {
  const res = await fetch(`${API_BASE}/circuits/${encodeURIComponent(circuitId)}/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Config update failed'));
  const json = await res.json();
  return json.data;
}

export async function updateServiceChaos(serviceId: string, latencyMs: number, errorRatePercent: number): Promise<DownstreamServiceConfig> {
  const res = await fetch(`${API_BASE}/services/${encodeURIComponent(serviceId)}/chaos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ latencyMs, errorRatePercent }),
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Chaos update failed'));
  const json = await res.json();
  return json.data;
}

export async function runBurstTest(req: BurstTestRequest): Promise<BurstTestResult> {
  const res = await fetch(`${API_BASE}/circuits/${encodeURIComponent(req.circuitId)}/burst-test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      concurrency: req.concurrency,
      latencyMs: req.simulatedLatencyMs,
      errorRatePercent: req.simulatedErrorRatePercent,
    }),
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Burst test failed'));
  const json = await res.json();
  return json.data;
}