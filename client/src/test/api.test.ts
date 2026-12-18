import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorMessage, isJsonContentType, runBurstTest, updateCircuitConfig } from '../services/api.js';

function respond(status: number, body: string, contentType: string, statusText = ''): Response {
  return new Response(body, { status, statusText, headers: { 'Content-Type': contentType } });
}

afterEach(() => vi.unstubAllGlobals());

describe('reading error responses', () => {
  it('treats application/problem+json and other +json types as JSON', () => {
    expect(isJsonContentType('application/problem+json; charset=utf-8')).toBe(true);
    expect(isJsonContentType('application/json')).toBe(true);
    expect(isJsonContentType('application/vnd.api+json')).toBe(true);
    expect(isJsonContentType('text/html')).toBe(false);
    expect(isJsonContentType(null)).toBe(false);
  });

  it('shows the detail of a problem document', async () => {
    const res = respond(429, JSON.stringify({ type: 'about:blank', title: 'Too Many Requests', status: 429, detail: 'Too many burst test requests. Try again in 12 seconds.', error: 'Too many burst test requests. Try again in 12 seconds.' }), 'application/problem+json; charset=utf-8', 'Too Many Requests');
    expect(await errorMessage(res, 'Burst test failed')).toBe('Burst test failed: Too many burst test requests. Try again in 12 seconds.');
  });

  it('falls back to the error field, then to the status text', async () => {
    expect(await errorMessage(respond(400, '{"error":"Field x is wrong"}', 'application/json'), 'Failed')).toBe('Failed: Field x is wrong');
    expect(await errorMessage(respond(502, '<html>bad gateway</html>', 'text/html', 'Bad Gateway'), 'Failed')).toBe('Failed: Bad Gateway');
    expect(await errorMessage(respond(500, 'not json', 'application/problem+json', 'Internal Server Error'), 'Failed')).toBe('Failed: Internal Server Error');
  });

  it('surfaces the server message when a request fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(400, JSON.stringify({ detail: "Field 'resetTimeoutMs' must be a number between 0 and 600000" }), 'application/problem+json')));
    await expect(updateCircuitConfig('payments', { resetTimeoutMs: -1 })).rejects.toThrow("Config update failed: Field 'resetTimeoutMs' must be a number between 0 and 600000");
  });
});

describe('burst test request', () => {
  it('sends only the fields the server takes, named as the server names them', async () => {
    const fetchMock = vi.fn(async () => respond(200, JSON.stringify({ data: { circuitId: 'payments' } }), 'application/json'));
    vi.stubGlobal('fetch', fetchMock);
    await runBurstTest({ circuitId: 'payments', concurrency: 8, simulatedLatencyMs: 120, simulatedErrorRatePercent: 30 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/circuits/payments/burst-test');
    expect(JSON.parse(String(init.body))).toEqual({ concurrency: 8, latencyMs: 120, errorRatePercent: 30 });
  });
});
