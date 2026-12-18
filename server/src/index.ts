import { createApp } from './app.js';
import { ConfigError, readConfig } from './config.js';
import { createLogger } from './logger.js';
import { createShutdown, installShutdownHandlers } from './shutdown.js';

let config;
try {
  config = readConfig();
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  createLogger('fatal').fatal({ err: error }, error.message);
  process.exit(1);
}

const logger = createLogger(config.logLevel);
const { app, lifecycle } = createApp(undefined, { ...config, logger });

const server = app.listen(config.port, () => {
  logger.info(
    { port: config.port, trustProxy: config.trustProxy, corsOrigins: config.corsOrigins.length, node: process.version },
    'CircuitShield listening'
  );
});

installShutdownHandlers(createShutdown({ server, lifecycle, logger, timeoutMs: config.shutdownTimeoutMs }));
