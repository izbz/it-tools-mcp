import { z } from 'zod';
import { catalogHasPath } from '../catalog.js';
import { toolUrl } from '../config.js';
import { cryptoTools } from './crypto.js';
import { dataTools } from './data.js';
import { encodingTools } from './encoding.js';
import { generatorTools } from './generators.js';
import { networkTools } from './network.js';
import type { NativeTool } from './registry.js';
import { ToolInputError } from './registry.js';
import { timeTools } from './time.js';

export const nativeTools: NativeTool[] = [
  ...cryptoTools,
  ...generatorTools,
  ...encodingTools,
  ...networkTools,
  ...timeTools,
  ...dataTools,
];

export const toolsByName = new Map(nativeTools.map((t) => [t.name, t]));

export type RunResult =
  | { ok: true; result: unknown; itToolsUrl?: string }
  | { ok: false; error: string; issues?: unknown };

/** Validate input against the tool's schema and run it. Shared by REST and MCP. */
export async function runTool(tool: NativeTool, input: unknown): Promise<RunResult> {
  const parsed = z.object(tool.input).strict().safeParse(input ?? {});
  if (!parsed.success) {
    return { ok: false, error: 'Invalid input', issues: z.treeifyError(parsed.error) };
  }
  try {
    const result = await tool.run(parsed.data);
    // Link to the matching IT-Tools page unless the loaded catalog shows this build doesn't have it.
    const path = tool.itToolsPath;
    const linkable = path !== undefined && catalogHasPath(path) !== false;
    return { ok: true, result, itToolsUrl: linkable ? toolUrl(path) : undefined };
  } catch (e) {
    if (e instanceof ToolInputError) return { ok: false, error: e.message };
    throw e;
  }
}

export function toolJsonSchema(tool: NativeTool) {
  return z.toJSONSchema(z.object(tool.input), { io: 'input' });
}
