#!/usr/bin/env node
// Local stdio entry point: lets a desktop MCP client launch the server as a process.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { getCatalog, setNativeToolPaths } from './catalog.js';
import { assertConfig } from './config.js';
import { buildMcpServer } from './mcp.js';
import { nativeTools } from './tools/index.js';

assertConfig();
setNativeToolPaths(new Map(nativeTools.filter((t) => t.itToolsPath).map((t) => [t.itToolsPath!, t.name])));
await buildMcpServer().connect(new StdioServerTransport());
// Load the catalog in the background so result links reflect this instance. Logs go to stderr.
getCatalog().catch((e) => console.error(`[catalog] not loaded yet: ${(e as Error).message}`));
