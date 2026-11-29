import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { catalogInfo, categories, getCatalog, searchCatalog } from './catalog.js';
import { config } from './config.js';
import { nativeTools, runTool } from './tools/index.js';
import type { ImageResult } from './tools/registry.js';

const VERSION = '0.1.0';

function text(value: unknown, isError = false): CallToolResult {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }], isError };
}

function isImage(v: unknown): v is ImageResult {
  return Boolean(v && typeof v === 'object' && typeof (v as ImageResult).data === 'string' && typeof (v as ImageResult).mimeType === 'string');
}

export function buildMcpServer(): McpServer {
  const server = new McpServer(
    { name: 'it-tools', version: VERSION },
    {
      instructions:
        `Developer utilities backed by the IT-Tools instance at ${config.itToolsUrl}. ` +
        'Call the native tools (hash_text, ipv4_subnet, jwt_decode, ...) to get results directly. ' +
        'For anything else, call search_it_tools: it searches every tool in the instance and returns a link the user can open. ' +
        'Results that come from search_it_tools are links, not computed answers.',
    },
  );

  // ---- native tools ----
  for (const tool of nativeTools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.itToolsPath ? `${tool.description} (Same as IT-Tools ${tool.itToolsPath}.)` : tool.description,
        inputSchema: tool.input,
        annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: !/generate|totp|encrypt|bcrypt/.test(tool.name) },
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (async (args: any): Promise<CallToolResult> => {
        try {
          const r = await runTool(tool, args);
          if (!r.ok) return text({ error: r.error, issues: r.issues }, true);
          const res = r.result as Record<string, unknown>;
          if (res && typeof res === 'object' && isImage(res.image)) {
            const { image, ...rest } = res;
            return {
              content: [
                { type: 'image', data: image.data, mimeType: image.mimeType },
                { type: 'text', text: JSON.stringify({ ...rest, itToolsUrl: r.itToolsUrl }, null, 2) },
              ],
            };
          }
          return text({ ...((typeof res === 'object' && res) || { result: res }), itToolsUrl: r.itToolsUrl });
        } catch (e) {
          return text({ error: `Internal error: ${(e as Error).message}` }, true);
        }
      }) as never,
    );
  }

  // ---- catalog tools ----
  server.registerTool(
    'search_it_tools',
    {
      title: 'Search IT-Tools',
      description:
        `Search all tools in the IT-Tools instance (${config.itToolsUrl}) by keywords and return their titles, descriptions and URLs. ` +
        'Entries with "nativeTool" can be run directly through that MCP tool; the rest are opened in the browser.',
      inputSchema: {
        query: z.string().describe('Keywords, e.g. "docker compose", "certificate", "wifi qr"; empty lists everything'),
        category: z.string().optional().describe('Restrict to a category from list_it_tools_categories'),
        limit: z.number().int().min(1).max(100).default(15),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, category, limit }) => {
      try {
        return text(await searchCatalog(query, { category, limit }));
      } catch (e) {
        return text({ error: `Could not read the IT-Tools catalog: ${(e as Error).message}` }, true);
      }
    },
  );

  server.registerTool(
    'list_it_tools_categories',
    {
      title: 'List IT-Tools categories',
      description: 'List the tool categories in the IT-Tools instance with how many tools each holds.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        return text({ ...catalogInfo(), categories: await categories() });
      } catch (e) {
        return text({ error: `Could not read the IT-Tools catalog: ${(e as Error).message}` }, true);
      }
    },
  );

  server.registerTool(
    'get_it_tool_link',
    {
      title: 'Get an IT-Tools link',
      description: 'Get the details and URL of one IT-Tools tool by its key (e.g. "docker-run-to-docker-compose-converter").',
      inputSchema: { key: z.string() },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ key }) => {
      try {
        const k = key.replace(/^\/+/, '');
        const hit = (await getCatalog()).find((e) => e.key === k || e.path === `/${k}`);
        return hit ? text(hit) : text({ error: `No tool "${key}". Use search_it_tools to find the key.` }, true);
      } catch (e) {
        return text({ error: `Could not read the IT-Tools catalog: ${(e as Error).message}` }, true);
      }
    },
  );

  return server;
}

export { VERSION };
