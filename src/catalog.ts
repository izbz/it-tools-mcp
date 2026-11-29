/**
 * Reads the tool catalog straight from the IT-Tools instance.
 *
 * IT-Tools is a static SPA, so there is no catalog endpoint: the tool list is
 * read from the same JavaScript the browser loads (see bundle-parser.ts).
 * Bundle file names are content-hashed, so they are found again from
 * index.html on every refresh.
 */
import { parseTools } from './bundle-parser.js';
import { config, toolUrl } from './config.js';

export interface CatalogEntry {
  key: string;
  title: string;
  description: string;
  category: string;
  keywords: string[];
  path: string;
  url: string;
  /** Name of the native tool in this server that does the same job, if any */
  nativeTool?: string;
}

/** Which bundle layout the instance uses. */
export type CatalogFormat = 'split' | 'single';

let cache: { at: number; entries: CatalogEntry[]; paths: Set<string>; format: CatalogFormat } | undefined;
let inflight: Promise<CatalogEntry[]> | undefined;
let nativeByPath = new Map<string, string>();

export function setNativeToolPaths(map: Map<string, string>) {
  nativeByPath = map;
}

async function fetchText(url: string | URL): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.text();
}

/** File name of a chunk such as "tools.store-AbC123.js" referenced from html or another chunk. */
function findChunk(source: string, prefix: string): string | undefined {
  const re = new RegExp(`["'\`(/](${prefix.replace('.', '\\.')}-[A-Za-z0-9_-]+\\.js)["'\`)]`);
  return re.exec(source)?.[1];
}

/** Read the catalog from ITTOOLS_URL now, without the cache. */
export async function loadCatalog(): Promise<{ entries: CatalogEntry[]; format: CatalogFormat }> {
  const base = new URL(`${config.itToolsUrl}/`);
  const html = await fetchText(base);
  const entryRef = /<script[^>]+src=["']([^"']*\/index-[\w-]+\.js)["']/.exec(html)?.[1];
  if (!entryRef) throw new Error(`No IT-Tools app script found at ${base.href}; is ITTOOLS_URL an IT-Tools instance?`);
  const entryUrl = new URL(entryRef, base);
  // Chunks sit next to the entry script.
  const chunkUrl = (file: string) => new URL(file, entryUrl);

  let storeFile = findChunk(html, 'tools.store');
  let i18nFile = findChunk(html, 'i18n.plugin');
  let entry: string | undefined;
  if (!storeFile || !i18nFile) {
    entry = await fetchText(entryUrl);
    storeFile ??= findChunk(entry, 'tools.store');
    i18nFile ??= findChunk(entry, 'i18n.plugin');
  }

  let code: string, i18n: string, format: CatalogFormat;
  if (storeFile) {
    format = 'split';
    [code, i18n] = await Promise.all([
      fetchText(chunkUrl(storeFile)),
      i18nFile ? fetchText(chunkUrl(i18nFile)) : Promise.resolve(''),
    ]);
    if (!i18n) i18n = code;
  } else {
    format = 'single';
    code = i18n = entry ?? (await fetchText(entryUrl));
  }

  const tools = parseTools(code, i18n);
  if (tools.length === 0) {
    throw new Error(`Found the IT-Tools app at ${base.href} but no tools in its bundles; this build may not be supported yet`);
  }
  const entries = tools.map((t) => ({ ...t, url: toolUrl(t.path), nativeTool: nativeByPath.get(t.path) }));
  return { entries, format };
}

/** Whether the loaded catalog has a page at `path`; undefined until it has loaded. */
export function catalogHasPath(path: string): boolean | undefined {
  return cache ? cache.paths.has(path) : undefined;
}

export async function getCatalog(force = false): Promise<CatalogEntry[]> {
  if (!force && cache && Date.now() - cache.at < config.catalogTtlMs) return cache.entries;
  inflight ??= loadCatalog()
    .then(({ entries, format }) => {
      cache = { at: Date.now(), entries, paths: new Set(entries.map((e) => e.path)), format };
      return entries;
    })
    .catch((err) => {
      if (cache) {
        console.warn(`[catalog] refresh failed, serving cached copy: ${(err as Error).message}`);
        return cache.entries;
      }
      throw err;
    })
    .finally(() => {
      inflight = undefined;
    });
  return inflight;
}

export function catalogInfo() {
  return {
    source: config.itToolsUrl,
    loadedAt: cache ? new Date(cache.at).toISOString() : null,
    count: cache?.entries.length ?? 0,
    format: cache?.format ?? null,
  };
}

export async function searchCatalog(query: string, opts: { category?: string; limit?: number } = {}) {
  const all = await getCatalog();
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const cat = opts.category?.toLowerCase();
  const scored = all
    .filter((e) => !cat || e.category.toLowerCase() === cat)
    .map((e) => {
      if (!terms.length) return { e, score: 1 };
      let score = 0;
      const title = e.title.toLowerCase(), key = e.key, desc = e.description.toLowerCase();
      const kw = e.keywords.map((k) => k.toLowerCase());
      for (const t of terms) {
        let s = 0;
        if (title === t || key === t) s += 20;
        if (title.includes(t)) s += 8;
        if (key.includes(t)) s += 6;
        if (kw.some((k) => k === t)) s += 5;
        else if (kw.some((k) => k.includes(t))) s += 3;
        if (desc.includes(t)) s += 2;
        if (s === 0) return { e, score: 0 }; // every term must match somewhere
        score += s;
      }
      if (e.nativeTool) score += 1;
      return { e, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.e.title.localeCompare(b.e.title));
  return { total: scored.length, results: scored.slice(0, opts.limit ?? 20).map((x) => x.e) };
}

export async function categories() {
  const all = await getCatalog();
  const counts = new Map<string, number>();
  for (const e of all) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}
