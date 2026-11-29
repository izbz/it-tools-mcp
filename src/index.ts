import { createApp } from './app.js';
import { getCatalog } from './catalog.js';
import { assertConfig, config } from './config.js';

assertConfig();
const app = createApp();
const server = app.listen(config.port, config.host, () => {
  console.log(`it-tools-mcp listening on http://${config.host}:${config.port}`);
  console.log(`  IT-Tools:  ${config.itToolsUrl}`);
  console.log(`  MCP:       POST /mcp   REST: /api   OpenAPI: /openapi.json`);
  console.log(`  Auth:      ${config.apiToken ? 'bearer token required' : 'none (set API_TOKEN to require one)'}`);
  getCatalog()
    .then((c) => console.log(`  Catalog:   ${c.length} tools loaded`))
    .catch((e) => console.warn(`  Catalog:   not loaded yet (${(e as Error).message})`));
});

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => server.close(() => process.exit(0)));
