import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../..');
const dockerfile = readFileSync(path.join(root, 'Dockerfile'), 'utf8');
const ignore = readFileSync(path.join(root, '.dockerignore'), 'utf8').split(/\r?\n/);

describe('container definition', () => {
  it('builds in stages and runs the compiled server as a non-root user in production mode', () => {
    expect(dockerfile.match(/^FROM /gm)?.length).toBeGreaterThanOrEqual(3);
    expect(dockerfile).toMatch(/^ENV NODE_ENV=production$/m);
    expect(dockerfile).toMatch(/^USER node$/m);
    expect(dockerfile).toMatch(/^CMD \["node", "dist\/server\/src\/index\.js"\]$/m);
  });

  it('checks /livez with node, so the image needs no curl', () => {
    const healthcheck = dockerfile.match(/^HEALTHCHECK[\s\S]*?\n\s*CMD .*$/m)?.[0] ?? '';
    expect(healthcheck).toContain('/livez');
    expect(healthcheck).toContain('"node"');
    expect(healthcheck).not.toMatch(/curl|wget/);
  });

  it('installs only production dependencies into the runtime image and keeps secrets out of ARG and ENV', () => {
    expect(dockerfile).toMatch(/npm ci --omit=dev/);
    expect(dockerfile).toMatch(/COPY --from=deps \/app\/node_modules/);
    expect(dockerfile).not.toMatch(/^(ARG|ENV)\s+\w*(SECRET|TOKEN|PASSWORD|KEY)\w*/im);
  });

  it('leaves dependencies, history and environment files out of the build context', () => {
    for (const entry of ['node_modules', '.git', 'dist', 'coverage', '.env', '.env.*']) expect(ignore).toContain(entry);
  });
});
