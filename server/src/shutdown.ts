import type { Server } from 'node:http';
import type { Logger } from 'pino';

/** Whether the process still takes new work. The readiness probe reads it. */
export interface Lifecycle {
  shuttingDown: boolean;
}

export interface ShutdownOptions {
  server: Server;
  lifecycle: Lifecycle;
  logger: Logger;
  timeoutMs: number;
  exit?: (code: number) => void;
  /** Closes anything else the process holds, such as a database. This server holds nothing but its own memory. */
  closeResources?: () => Promise<void> | void;
}

/**
 * Builds the shutdown routine: stop reporting ready, stop accepting
 * connections, drop idle keep-alive ones, wait for requests in flight, and
 * leave. If that takes longer than the timeout, the remaining connections are
 * cut and the process exits with a failure code. Running it twice does nothing new.
 */
export function createShutdown(options: ShutdownOptions): (signal: string) => Promise<void> {
  const { server, lifecycle, logger, timeoutMs, exit = (code) => process.exit(code), closeResources } = options;
  let running: Promise<void> | undefined;

  return (signal: string) => {
    if (running) return running;
    running = (async () => {
      lifecycle.shuttingDown = true;
      logger.info({ signal, timeoutMs }, 'Shutting down');

      const forced = setTimeout(() => {
        logger.error({ timeoutMs }, 'Shutdown timed out, closing remaining connections');
        server.closeAllConnections();
        exit(1);
      }, timeoutMs);
      forced.unref();

      try {
        const closed = new Promise<void>((resolve, reject) => {
          server.close((error) => (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING' ? reject(error) : resolve()));
        });
        server.closeIdleConnections();
        await closed;
        await closeResources?.();
        clearTimeout(forced);
        logger.info('Shutdown complete');
        exit(0);
      } catch (error) {
        clearTimeout(forced);
        logger.error({ err: error }, 'Shutdown failed');
        exit(1);
      }
    })();
    return running;
  };
}

export function installShutdownHandlers(shutdown: (signal: string) => Promise<void>, target: Pick<NodeJS.Process, 'on'> = process): void {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    target.on(signal, () => { void shutdown(signal); });
  }
}
