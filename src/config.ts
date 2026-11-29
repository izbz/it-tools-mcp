export const config = {
  /** Base URL of the IT-Tools instance, without a trailing slash. Required at startup. */
  itToolsUrl: (process.env.ITTOOLS_URL ?? '').trim().replace(/\/+$/, ''),
  port: Number(process.env.PORT ?? 8080),
  host: process.env.HOST ?? '0.0.0.0',
  apiToken: process.env.API_TOKEN || undefined,
  catalogTtlMs: Number(process.env.CATALOG_TTL ?? 3600) * 1000,
};

/** Exit with a clear message when ITTOOLS_URL is missing or malformed. */
export function assertConfig(): void {
  const url = config.itToolsUrl;
  let problem: string | undefined;
  if (!url) problem = 'ITTOOLS_URL is not set.';
  else {
    try {
      const u = new URL(url);
      if (!/^https?:$/.test(u.protocol)) problem = `ITTOOLS_URL must be http(s), got "${url}".`;
    } catch {
      problem = `ITTOOLS_URL is not a valid URL: "${url}".`;
    }
  }
  if (problem) {
    console.error(`${problem} Set it to the address of your IT-Tools instance, e.g. ITTOOLS_URL=http://192.168.1.50:8080`);
    process.exit(1);
  }
}

export function toolUrl(path: string): string {
  return `${config.itToolsUrl}${path.startsWith('/') ? path : `/${path}`}`;
}
