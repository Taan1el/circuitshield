import { describe, expect, it } from 'vitest';
import { ConfigError, parseOrigins, readConfig } from '../src/config.js';

describe('server settings', () => {
  it('uses safe defaults: no proxy trusted, no CORS origins, quiet logs under test', () => {
    const config = readConfig({ NODE_ENV: 'test' });
    expect(config.port).toBe(4004);
    expect(config.trustProxy).toBe(false);
    expect(config.corsOrigins).toEqual([]);
    expect(config.logLevel).toBe('silent');
    expect(config.burstLimit.limit).toBe(10);
    expect(config.chaosLimit.limit).toBe(30);
    expect(config.shutdownTimeoutMs).toBe(10_000);
  });

  it('logs at info outside tests and honours LOG_LEVEL', () => {
    expect(readConfig({}).logLevel).toBe('info');
    expect(readConfig({ LOG_LEVEL: 'warn' }).logLevel).toBe('warn');
  });

  it('reads TRUST_PROXY as a hop count and never as true', () => {
    expect(readConfig({ TRUST_PROXY: '1' }).trustProxy).toBe(1);
    expect(readConfig({ TRUST_PROXY: '0' }).trustProxy).toBe(false);
    expect(() => readConfig({ TRUST_PROXY: 'true' })).toThrow(ConfigError);
    expect(() => readConfig({ TRUST_PROXY: '-1' })).toThrow(ConfigError);
  });

  it('rejects values that cannot work, naming the setting', () => {
    expect(() => readConfig({ PORT: 'abc' })).toThrow(/PORT must be a whole number/);
    expect(() => readConfig({ PORT: '70000' })).toThrow(ConfigError);
    expect(() => readConfig({ RATE_LIMIT_BURST_PER_MINUTE: '0' })).toThrow(/RATE_LIMIT_BURST_PER_MINUTE/);
  });

  it('accepts exact origins only, never a wildcard or null', () => {
    expect(parseOrigins('https://a.example, http://localhost:5173/')).toEqual(['https://a.example', 'http://localhost:5173']);
    expect(() => parseOrigins('*')).toThrow(ConfigError);
    expect(() => parseOrigins('null')).toThrow(ConfigError);
    expect(() => parseOrigins('https://a.example/path')).toThrow(ConfigError);
    expect(() => parseOrigins('ftp://a.example')).toThrow(ConfigError);
  });
});
