export interface RateLimitSetting {
  limit: number;
  windowMs: number;
}

export interface ServerConfig {
  port: number;
  logLevel: string;
  /** Number of proxy hops to trust for the client address, or false to trust none. */
  trustProxy: number | false;
  /** Origins allowed to call the API from another site. Empty means cross-origin requests get no CORS headers. */
  corsOrigins: string[];
  burstLimit: RateLimitSetting;
  chaosLimit: RateLimitSetting;
  shutdownTimeoutMs: number;
}

export class ConfigError extends Error {}

type Env = Record<string, string | undefined>;

function integer(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(`${name} must be a whole number between ${min} and ${max}, got '${raw}'.`);
  }
  return value;
}

/** Turns a list such as "https://a.example, https://b.example" into exact origins. Rejects '*' and 'null'. */
export function parseOrigins(raw: string | undefined): string[] {
  if (!raw || raw.trim() === '') return [];
  return raw.split(',').map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    let url: URL;
    try {
      url = new URL(entry);
    } catch {
      throw new ConfigError(`CORS_ORIGINS has '${entry}', which is not an origin such as https://app.example.`);
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.origin !== entry.replace(/\/$/, '')) {
      throw new ConfigError(`CORS_ORIGINS has '${entry}'. List exact origins only, such as https://app.example.`);
    }
    return url.origin;
  });
}

/** Reads the server settings from the environment and refuses values that cannot work. */
export function readConfig(env: Env = process.env): ServerConfig {
  const hops = integer(env, 'TRUST_PROXY', 0, 0, 10);
  const underTest = env.NODE_ENV === 'test' || env.VITEST !== undefined;
  return {
    port: integer(env, 'PORT', 4004, 0, 65535),
    logLevel: env.LOG_LEVEL?.trim() || (underTest ? 'silent' : 'info'),
    trustProxy: hops > 0 ? hops : false,
    corsOrigins: parseOrigins(env.CORS_ORIGINS),
    burstLimit: { limit: integer(env, 'RATE_LIMIT_BURST_PER_MINUTE', 10, 1, 10_000), windowMs: 60_000 },
    chaosLimit: { limit: integer(env, 'RATE_LIMIT_CHAOS_PER_MINUTE', 30, 1, 10_000), windowMs: 60_000 },
    shutdownTimeoutMs: integer(env, 'SHUTDOWN_TIMEOUT_MS', 10_000, 100, 120_000),
  };
}
