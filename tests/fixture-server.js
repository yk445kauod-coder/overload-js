'use strict';

// Standalone fixture for CLI tests: the CLI is a separate process, so the
// target has to be one too, otherwise a blocking spawn would starve it.
const { startServer } = require('./helpers');

(async () => {
  const server = await startServer();
  process.stdout.write(`${server.url}\n`);
  const shutdown = () => server.close().then(() => process.exit(0));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
})();
