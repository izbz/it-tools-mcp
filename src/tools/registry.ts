import { z } from 'zod';

export interface ImageResult {
  mimeType: string;
  /** base64 data, no data: prefix */
  data: string;
}

export interface NativeTool<S extends z.ZodRawShape = z.ZodRawShape> {
  /** snake_case name used for MCP and the REST route */
  name: string;
  title: string;
  description: string;
  /** Path of the matching tool in IT-Tools, e.g. /hash-text */
  itToolsPath?: string;
  input: S;
  run: (args: z.infer<z.ZodObject<S>>) => unknown | Promise<unknown>;
}

/** Helper that keeps the input type tied to the schema. */
export function defineTool<S extends z.ZodRawShape>(tool: NativeTool<S>): NativeTool {
  return tool as unknown as NativeTool;
}

/** Thrown for bad user input: REST answers 400, MCP answers isError. */
export class ToolInputError extends Error {}

export function fail(message: string): never {
  throw new ToolInputError(message);
}
