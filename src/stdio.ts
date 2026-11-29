#!/usr/bin/env node
// Local stdio entry point: lets a desktop MCP client launch the server as a process.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { setNativeToolPaths } from './catalog.js';
import { assertConfig } from './config.js';
import { buildMcpServer } from './mcp.js';
import { nativeTools } from './tools/index.js';

assertConfig();
setNativeToolPaths(new Map(nativeTools.filter((t) => t.itToolsPath).map((t) => [t.itToolsPath!, t.name])));
await buildMcpServer().connect(new StdioServerTransport());
