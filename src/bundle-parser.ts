/**
 * Pure functions that pull the tool list out of IT-Tools' compiled JavaScript.
 *
 * Two layouts are supported:
 *
 * - sharevb/it-tools: tools live in a `tools.store-*.js` chunk, each with an
 *   inline category, and English messages are compiled to vue-i18n ASTs in
 *   `i18n.plugin-*.js`:
 *     name:d(`tools.KEY.title`),path:`/KEY`,description:...,keywords:[...],...,category:`Crypto`
 *     "KEY":{title:{t:0,b:{t:2,i:[{t:3}],s:`Title`}},description:{...s:`Text`}}
 *
 * - CorentinTh/it-tools: everything is in the entry `index-*.js`. Categories
 *   are a separate list of tool variables, and every language is bundled:
 *     Foe=He({name:ce("tools.KEY.title"),path:"/KEY",description:...,keywords:[...]})
 *     [{name:"Crypto",components:[Foe,xoe]},...]
 *     ...,{en:{home:{...},tools:{"KEY":{title:e=>{...return t(["Title"])},...}}}},...
 *
 * Minified identifiers and quote styles differ between builds, so the
 * patterns only rely on property names that come from the IT-Tools source.
 */

export interface ParsedTool {
  key: string;
  title: string;
  description: string;
  category: string;
  keywords: string[];
  path: string;
}

/** A JS string literal in any quote style (template literals taken as plain text). */
const STR = String.raw`(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60)`;

export function unescapeJs(s: string): string {
  return s.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (_m, e: string) => {
    if (e.length > 1 && e[0] === 'u') return String.fromCodePoint(parseInt(e[1] === '{' ? e.slice(2, -1) : e.slice(1), 16));
    if (e.length === 3 && e[0] === 'x') return String.fromCharCode(parseInt(e.slice(1), 16));
    const simple: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '0': '\0', '\n': '' };
    return simple[e] ?? e;
  });
}

/** Strip the quotes from a string literal and resolve its escapes. */
export function unquote(lit: string): string {
  return unescapeJs(lit.slice(1, -1));
}

/** Index of the bracket that closes the one at `open`, skipping string literals. */
export function blockEnd(src: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '{' || c === '[' || c === '(') depth++;
    else if (c === '}' || c === ']' || c === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return src.length;
}

/**
 * The English messages. Builds that bundle every language wrap each one as
 * `{en:{home:...}}`; when no such block exists the whole text is used.
 */
export function englishMessages(i18n: string): string {
  const re = /[{,(]\s*(?:en|"en"|'en'|"en-US"|en_US)\s*:\s*(\{)\s*(?:home|tools|404|"404"|about|layout|search)\s*:/g;
  let best = '';
  for (const m of i18n.matchAll(re)) {
    const open = m.index + m[0].indexOf('{', 1);
    const block = i18n.slice(open, blockEnd(i18n, open) + 1);
    if (block.length > best.length) best = block;
  }
  return best || i18n;
}

/** First string literal in `seg`: the message text in both the AST and the function forms. */
function firstString(seg: string): string | undefined {
  const m = new RegExp(STR).exec(seg);
  return m ? unquote(m[0]).replace(/\s+/g, ' ').trim() : undefined;
}

/** The title and description for a tool key, from the English messages. */
export function toolMessages(messages: string, key: string): { title?: string; description?: string } {
  for (const needle of [`"${key}":{`, `'${key}':{`, `${key}:{`]) {
    let idx = messages.indexOf(needle);
    while (idx >= 0) {
      const before = messages[idx - 1] ?? '';
      const open = idx + needle.length - 1;
      // An unquoted needle must not be the tail of a longer key ("x-foo" when looking for "foo").
      const boundary = needle[0] === '"' || needle[0] === "'" || !/[\w$-]/.test(before);
      if (boundary && /^\{\s*(?:title|description)\s*:/.test(messages.slice(open, open + 20))) {
        const obj = messages.slice(open, blockEnd(messages, open) + 1);
        const t = /[{,]\s*title\s*:/.exec(obj);
        const d = /[{,]\s*description\s*:/.exec(obj);
        const titleSeg = t ? obj.slice(t.index + t[0].length, d && d.index > t.index ? d.index : undefined) : '';
        const descSeg = d ? obj.slice(d.index + d[0].length) : '';
        return { title: titleSeg ? firstString(titleSeg) : undefined, description: descSeg ? firstString(descSeg) : undefined };
      }
      idx = messages.indexOf(needle, idx + 1);
    }
  }
  return {};
}

function humanize(key: string): string {
  return key.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

/**
 * Map of tool variable name -> category, from lists like [{name:"Crypto",components:[a,b]}].
 * Minifiers reuse short names across scopes, so a list only counts when every
 * entry is a known tool variable, and the first list that names a tool wins.
 */
export function categoryLists(code: string, toolVars: Set<string>): Map<string, string> {
  const map = new Map<string, string>();
  const re = new RegExp(String.raw`\{\s*name\s*:\s*(${STR})\s*,\s*components\s*:\s*\[([^\]]*)\]`, 'g');
  for (const m of code.matchAll(re)) {
    const vars = m[2].split(',').map((v) => v.trim()).filter(Boolean);
    if (!vars.length || !vars.every((v) => toolVars.has(v))) continue;
    const name = unquote(m[1]);
    for (const v of vars) if (!map.has(v)) map.set(v, name);
  }
  return map;
}

/**
 * Parse tool definitions from `code` (the tools chunk, or the whole entry
 * bundle) using English messages found in `i18n` (may be the same text).
 */
export function parseTools(code: string, i18n: string): ParsedTool[] {
  const defRe = new RegExp(String.raw`name:(?:[\w$]+\((["'\x60])tools\.([\w-]+)\.title\1\)|(${STR})),path:(${STR})`, 'g');
  const hits = [...code.matchAll(defRe)].map((m, i, all) => {
    // The definition's own object literal: `({name:...})`. Fields are only read
    // inside it, so data that follows (e.g. a table of HTTP codes) can't leak in.
    const open = m.index - 1;
    const nextStart = i + 1 < all.length ? all[i + 1].index : code.length;
    const end = code[open] === '{' ? Math.min(blockEnd(code, open), nextStart) : Math.min(nextStart, m.index + 20000);
    // Tool variable, for category lists: `Foe=He({name:...`
    const varName = /([\w$]+)\s*=\s*[\w$]+\(\{$/.exec(code.slice(Math.max(0, m.index - 60), m.index))?.[1];
    return { m, body: code.slice(m.index + m[0].length, end), varName };
  });
  const toolVars = new Set(hits.map((h) => h.varName).filter((v): v is string => Boolean(v)));
  const categoriesByVar = categoryLists(code, toolVars);
  const messages = englishMessages(i18n);
  const out: ParsedTool[] = [];
  const seen = new Set<string>();

  for (const { m, body, varName } of hits) {
    const path = unquote(m[4]);
    if (!path.startsWith('/') || seen.has(path)) continue;
    seen.add(path);
    const key = m[2] ?? path.replace(/^\//, '');

    const descLit = new RegExp(String.raw`^,description:(${STR})`).exec(body)?.[1];
    const split = new RegExp(String.raw`keywords:(${STR})\.split\((${STR})\)`).exec(body);
    const arr = /keywords:\[([^\]]*)\]/.exec(body)?.[1];
    const keywords = split
      ? unquote(split[1]).split(unquote(split[2])).filter(Boolean)
      : arr
        ? [...arr.matchAll(new RegExp(STR, 'g'))].map((k) => unquote(k[0]))
        : [];
    const catLit = new RegExp(String.raw`category:(${STR})`).exec(body)?.[1];
    const category = catLit ? unquote(catLit) : (varName && categoriesByVar.get(varName)) || 'Other';

    const msgs = m[2] ? toolMessages(messages, key) : {};
    const title = (m[3] ? unquote(m[3]) : msgs.title) || humanize(key);
    const description = (descLit ? unquote(descLit) : msgs.description) ?? '';
    out.push({ key, title, description: description.replace(/\s+/g, ' ').trim(), category, keywords, path });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}
