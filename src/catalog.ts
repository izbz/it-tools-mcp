/**
 * Reads the tool catalog straight from the IT-Tools instance.
 *
 * IT-Tools is a static SPA, so there is no catalog endpoint. The tool list is
 * compiled into the `tools.store-*.js` chunk and the English titles and
 * descriptions into `i18n.plugin-*.js`. Both file names are content-hashed, so
 * they are discovered from index.html on every refresh.
 */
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

let cache: { at: number; entries: CatalogEntry[] } | undefined;
let inflight: Promise<CatalogEntry[]> | undefined;
let nativeByPath = new Map<string, string>();

export function setNativeToolPaths(map: Map<string, string>) {
  nativeByPath = map;
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.text();
}

function humanize(key: string): string {
  return key.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

/** Find a chunk URL (e.g. "tools.store") referenced from html or another chunk. */
function findChunk(source: string, prefix: string): string | undefined {
  const re = new RegExp(`["'\`(]\\.?/?(?:assets/)?(${prefix.replace('.', '\\.')}-[A-Za-z0-9_-]+\\.js)`);
  return re.exec(source)?.[1];
}

function i18nText(i18n: string, key: string, field: 'title' | 'description'): string | undefined {
  for (const needle of [`"${key}":{title:`, `${key}:{title:`]) {
    let idx = i18n.indexOf(needle);
    while (idx >= 0) {
      // Avoid matching the tail of a longer key, e.g. "foo-bar" inside "x-foo-bar".
      const before = i18n[idx - 1];
      if (needle.startsWith('"') || !/[\w-]/.test(before ?? '')) {
        const seg = i18n.slice(idx, idx + 4000);
        return new RegExp(`${field}:\\{[^\`]*?s:\`([^\`]*)\``).exec(seg)?.[1];
      }
      idx = i18n.indexOf(needle, idx + 1);
    }
  }
  return undefined;
}

/**
 * Each tool is compiled to roughly
 *   name:d(`tools.KEY.title`),path:`/KEY`,description:d(`...`),keywords:[`a`,`b`],...,category:`Cat`
 * but a few use literal strings or computed keyword lists, so every field is
 * read on its own from the slice of code around each path.
 */
export function parseCatalog(store: string, i18n: string): Omit<CatalogEntry, 'url' | 'nativeTool'>[] {
  const out: Omit<CatalogEntry, 'url' | 'nativeTool'>[] = [];
  const seen = new Set<string>();
  const pathRe = /name:(?:\w+\(`tools\.([\w-]+)\.title`\)|`([^`]*)`),path:`(\/[^`]*)`/g;
  const hits = [...store.matchAll(pathRe)];
  hits.forEach((m, i) => {
    const path = m[3];
    if (seen.has(path)) return;
    seen.add(path);
    const bodyEnd = i + 1 < hits.length ? hits[i + 1].index : store.length;
    const body = store.slice(m.index + m[0].length, Math.min(bodyEnd, m.index + 20000));
    const key = m[1] ?? path.replace(/^\//, '');

    const descLiteral = /^,description:`((?:\\.|[^`\\])*)`/.exec(body)?.[1];
    // keywords:[`a`,`b`] or keywords:`a.b.c`.split(`.`)
    const kwArray = /^[^]*?keywords:\[([^\]]*)\]/.exec(body)?.[1];
    const kwSplit = /keywords:`([^`]*)`\.split\(`([^`]*)`\)/.exec(body);
    const keywords =
      kwArray !== undefined && !kwSplit
        ? [...kwArray.matchAll(/`([^`]*)`/g)].map((k) => k[1])
        : kwSplit
          ? kwSplit[1].split(kwSplit[2]).filter(Boolean)
          : [];
    const category = /category:`([^`]+)`/.exec(body)?.[1] ?? 'Other';

    const title = (m[1] ? i18nText(i18n, key, 'title') : m[2]) || humanize(key);
    const description = descLiteral ?? (i18nText(i18n, key, 'description') || '');
    out.push({ key, title, description: description.replace(/\\n/g, ' ').trim(), category, keywords, path });
  });
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

async function load(): Promise<CatalogEntry[]> {
  const base = config.itToolsUrl;
  const html = await fetchText(`${base}/`);
  let storeFile = findChunk(html, 'tools.store');
  let i18nFile = findChunk(html, 'i18n.plugin');
  if (!storeFile || !i18nFile) {
    const entry = /src="\.?\/?(assets\/index-[^"]+\.js)"/.exec(html)?.[1];
    if (entry) {
      const js = await fetchText(`${base}/${entry}`);
      storeFile ??= findChunk(js, 'tools.store');
      i18nFile ??= findChunk(js, 'i18n.plugin');
    }
  }
  if (!storeFile) throw new Error(`Could not find the tools.store chunk on ${base}; is this an IT-Tools instance?`);
  const [store, i18n] = await Promise.all([
    fetchText(`${base}/assets/${storeFile}`),
    i18nFile ? fetchText(`${base}/assets/${i18nFile}`) : Promise.resolve(''),
  ]);
  const entries = parseCatalog(store, i18n);
  if (entries.length === 0) throw new Error('Found the tools chunk but parsed no tools; the bundle format may have changed');
  return entries.map((e) => ({ ...e, url: toolUrl(e.path), nativeTool: nativeByPath.get(e.path) }));
}

export async function getCatalog(force = false): Promise<CatalogEntry[]> {
  if (!force && cache && Date.now() - cache.at < config.catalogTtlMs) return cache.entries;
  inflight ??= load()
    .then((entries) => {
      cache = { at: Date.now(), entries };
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
  return { source: config.itToolsUrl, loadedAt: cache ? new Date(cache.at).toISOString() : null, count: cache?.entries.length ?? 0 };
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
