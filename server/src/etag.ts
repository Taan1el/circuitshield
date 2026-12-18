import { createHash } from 'node:crypto';
import { CONFIG_RULES } from '../../shared/validation.js';
import type { CircuitConfig } from '../../shared/types.js';

/** A strong validator for a circuit's settings. It changes only when a setting does, not when calls change the metrics. */
export function configEtag(config: CircuitConfig): string {
  const ordered = CONFIG_RULES.map((rule) => [rule.key, config[rule.key]]);
  return `"${createHash('sha256').update(JSON.stringify(ordered)).digest('hex').slice(0, 32)}"`;
}

/**
 * If-Match uses strong comparison: `*` matches any existing resource and a
 * weak validator (W/"...") never matches. Returns true when the header is
 * absent, because the header is optional.
 */
export function ifMatchSatisfied(header: string | undefined, current: string): boolean {
  if (header === undefined) return true;
  const candidates = header.split(',').map((entry) => entry.trim()).filter(Boolean);
  if (candidates.length === 0) return false;
  return candidates.some((entry) => entry === '*' || (!entry.startsWith('W/') && entry === current));
}
