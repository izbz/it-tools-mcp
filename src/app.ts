import crypto from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express, { type NextFunction, type Request, type Response } from 'express';
import { catalogInfo, categories, getCatalog, searchCatalog, setNativeToolPaths } from './catalog.js';
import { config } from './config.js';
import { buildMcpServer, VERSION } from './mcp.js';
import { nativeTools, runTool, toolJsonSchema, toolsByName } from './tools/index.js';

setNativeToolPaths(new Map(nativeTools.filter((t) => t.itToolsPath).map((t) => [t.itToolsPath!, t.name])));

function requireToken(req: Request, res: Response, next: NextFunction) {
  if (!config.apiToken) return next();
  const header = req.get('authorization') ?? '';
  const given = Buffer.from(header.replace(/^Bearer\s+/i, ''));
  const want = Buffer.from(config.apiToken);
  if (given.length === want.length && crypto.timingSafeEqual(given, want)) return next();
  res.status(401).json({ error: 'Missing or invalid bearer token' });
}

function openApi(baseUrl: string) {
  const paths: Record<string, unknown> = {};
  for (const t of nativeTools) {
    paths[`/api/tools/${t.name}`] = {
      post: {
        operationId: t.name,
        summary: t.title,
        description: t.description,
        tags: ['tools'],
        requestBody: { required: true, content: { 'application/json': { schema: toolJsonSchema(t) } } },
        responses: { 200: { description: 'Result' }, 400: { description: 'Invalid input' } },
      },
    };
  }
  paths['/api/catalog'] = {
    get: {
      operationId: 'searchCatalog',
      summary: 'Search every tool in the IT-Tools instance',
      tags: ['catalog'],
      parameters: [
        { name: 'q', in: 'query', schema: { type: 'string' } },
        { name: 'category', in: 'query', schema: { type: 'string' } },
        { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } },
      ],
      responses: { 200: { description: 'Matches' } },
    },
  };
  paths['/api/catalog/categories'] = { get: { operationId: 'listCategories', tags: ['catalog'], responses: { 200: { description: 'Categories' } } } };
  paths['/api/catalog/{key}'] = {
    get: {
      operationId: 'getCatalogEntry', tags: ['catalog'],
      parameters: [{ name: 'key', in: 'path', required: true, schema: { type: 'string' } }],
      responses: { 200: { description: 'Entry' }, 404: { description: 'Not found' } },
    },
  };
  return {
    openapi: '3.1.0',
    info: { title: 'IT-Tools API', version: VERSION, description: `REST API for the IT-Tools instance at ${config.itToolsUrl}` },
    servers: [{ url: baseUrl }],
    components: config.apiToken ? { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } } : undefined,
    security: config.apiToken ? [{ bearer: [] }] : undefined,
    paths,
  };
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));

  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok', version: VERSION, itTools: config.itToolsUrl, catalog: catalogInfo() });
  });

  app.get('/', (req, res) => {
    const base = `${req.protocol}://${req.get('host')}`;
    res.json({
      name: 'it-tools-mcp',
      version: VERSION,
      itTools: config.itToolsUrl,
      mcp: `${base}/mcp`,
      openapi: `${base}/openapi.json`,
      tools: `${base}/api/tools`,
      catalog: `${base}/api/catalog?q=`,
      auth: config.apiToken ? 'bearer' : 'none',
    });
  });

  app.get('/openapi.json', (req, res) => {
    res.json(openApi(`${req.protocol}://${req.get('host')}`));
  });

  // ---- REST ----
  const api = express.Router();
  api.use(requireToken);

  api.get('/tools', (_req, res) => {
    res.json(
      nativeTools.map((t) => ({
        name: t.name, title: t.title, description: t.description,
        itToolsPath: t.itToolsPath, endpoint: `/api/tools/${t.name}`, inputSchema: toolJsonSchema(t),
      })),
    );
  });

  api.post('/tools/:name', async (req, res, next) => {
    const tool = toolsByName.get(req.params.name);
    if (!tool) return void res.status(404).json({ error: `Unknown tool "${req.params.name}"`, available: [...toolsByName.keys()] });
    try {
      const r = await runTool(tool, req.body);
      if (!r.ok) return void res.status(400).json(r);
      res.json(r);
    } catch (e) {
      next(e);
    }
  });

  api.get('/catalog', async (req, res, next) => {
    try {
      const limit = Math.min(Number(req.query.limit) || 50, 500);
      res.json(await searchCatalog(String(req.query.q ?? ''), { category: req.query.category as string | undefined, limit }));
    } catch (e) {
      next(e);
    }
  });

  api.get('/catalog/categories', async (_req, res, next) => {
    try {
      res.json({ ...catalogInfo(), categories: await categories() });
    } catch (e) {
      next(e);
    }
  });

  api.post('/catalog/refresh', async (_req, res, next) => {
    try {
      await getCatalog(true);
      res.json(catalogInfo());
    } catch (e) {
      next(e);
    }
  });

  api.get('/catalog/:key', async (req, res, next) => {
    try {
      const hit = (await getCatalog()).find((e) => e.key === req.params.key);
      if (!hit) return void res.status(404).json({ error: `No tool "${req.params.key}"` });
      res.json(hit);
    } catch (e) {
      next(e);
    }
  });

  app.use('/api', api);

  // ---- MCP (streamable HTTP, stateless: a fresh server per request) ----
  app.post('/mcp', requireToken, async (req, res) => {
    const server = buildMcpServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      console.error('[mcp]', e);
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
    }
  });
  const notAllowed = (_req: Request, res: Response) => {
    res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed (stateless server)' }, id: null });
  };
  app.get('/mcp', notAllowed);
  app.delete('/mcp', notAllowed);

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    if (err instanceof SyntaxError) return void res.status(400).json({ error: 'Body is not valid JSON' });
    res.status(502).json({ error: err.message });
  });

  return app;
}
