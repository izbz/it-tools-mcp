import YAML from 'yaml';
import { z } from 'zod';
import { defineTool, fail } from './registry.js';

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    fail(`Invalid JSON: ${(e as Error).message}`);
  }
}

function sortDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortDeep((v as Record<string, unknown>)[k])]));
  return v;
}

function csvCell(v: unknown, delimiter: string): string {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /["\r\n]/.test(s) || s.includes(delimiter) ? `"${s.replace(/"/g, '""')}"` : s;
}

// ---------- colors ----------
type RGB = { r: number; g: number; b: number; a: number };
const NAMED: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', lime: '#00ff00', blue: '#0000ff', yellow: '#ffff00',
  cyan: '#00ffff', magenta: '#ff00ff', gray: '#808080', grey: '#808080', orange: '#ffa500', purple: '#800080', pink: '#ffc0cb',
  brown: '#a52a2a', navy: '#000080', teal: '#008080', silver: '#c0c0c0', maroon: '#800000', olive: '#808000',
};

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  s /= 100; l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

export function parseColor(input: string): RGB {
  let s = input.trim().toLowerCase();
  if (NAMED[s]) s = NAMED[s];
  let m = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    return {
      r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? Math.round((parseInt(h.slice(6, 8), 16) / 255) * 1000) / 1000 : 1,
    };
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : Number(m[4]);
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
  }
  m = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    const [r, g, b] = hslToRgb(Number(m[1]) % 360, Number(m[2]), Number(m[3]));
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : Number(m[4]);
    return { r: Math.round(r), g: Math.round(g), b: Math.round(b), a };
  }
  fail(`Unrecognised color "${input}". Use hex, rgb(), hsl() or a basic color name.`);
}

function rgbToHsl({ r, g, b }: RGB): [number, number, number] {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B), l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
    h *= 60;
  }
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)];
}

// ---------- roman ----------
const ROMAN: [number, string][] = [
  [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
];

export const dataTools = [
  defineTool({
    name: 'json_format',
    title: 'JSON prettify / minify',
    description: 'Validate JSON and pretty-print or minify it, optionally sorting keys.',
    itToolsPath: '/json-prettify',
    input: {
      json: z.string(),
      indent: z.number().int().min(0).max(8).default(2).describe('0 minifies'),
      sortKeys: z.boolean().default(false),
    },
    run: ({ json, indent, sortKeys }) => {
      let v = parseJson(json);
      if (sortKeys) v = sortDeep(v);
      return { result: JSON.stringify(v, null, indent || undefined) };
    },
  }),

  defineTool({
    name: 'json_yaml_convert',
    title: 'JSON ⇄ YAML converter',
    description: 'Convert JSON to YAML or YAML to JSON.',
    itToolsPath: '/json-to-yaml-converter',
    input: { input: z.string(), from: z.enum(['json', 'yaml']) },
    run: ({ input, from }) => {
      if (from === 'json') return { result: YAML.stringify(parseJson(input)) };
      try {
        return { result: JSON.stringify(YAML.parse(input), null, 2) };
      } catch (e) {
        fail(`Invalid YAML: ${(e as Error).message}`);
      }
    },
  }),

  defineTool({
    name: 'json_to_csv',
    title: 'JSON to CSV',
    description: 'Convert a JSON array of objects to CSV. Columns are the union of all keys; nested values are JSON-encoded.',
    itToolsPath: '/json-to-csv',
    input: { json: z.string(), delimiter: z.string().length(1).default(',') },
    run: ({ json, delimiter }) => {
      const v = parseJson(json);
      const rows = (Array.isArray(v) ? v : [v]) as unknown[];
      if (!rows.every((r) => r && typeof r === 'object' && !Array.isArray(r))) fail('Expected an array of objects');
      const cols = [...new Set(rows.flatMap((r) => Object.keys(r as object)))];
      const lines = [cols.map((c) => csvCell(c, delimiter)).join(delimiter)];
      for (const r of rows) lines.push(cols.map((c) => csvCell((r as Record<string, unknown>)[c], delimiter)).join(delimiter));
      return { result: lines.join('\n'), rows: rows.length, columns: cols };
    },
  }),

  defineTool({
    name: 'text_stats',
    title: 'Text statistics',
    description: 'Count characters, bytes, words, lines and sentences in text.',
    itToolsPath: '/text-statistics',
    input: { text: z.string() },
    run: ({ text }) => ({
      characters: [...text].length,
      charactersNoSpaces: [...text.replace(/\s/g, '')].length,
      bytesUtf8: Buffer.byteLength(text, 'utf8'),
      words: text.trim() ? text.trim().split(/\s+/).length : 0,
      lines: text ? text.split(/\r\n|\r|\n/).length : 0,
      sentences: (text.match(/[^.!?]+[.!?]+/g) ?? []).length,
      paragraphs: text.trim() ? text.trim().split(/\n\s*\n/).length : 0,
    }),
  }),

  defineTool({
    name: 'regex_test',
    title: 'Regex tester',
    description: 'Run a JavaScript regular expression against text and list every match with its groups and position.',
    itToolsPath: '/regex-tester',
    input: {
      pattern: z.string(),
      flags: z.string().default('g').describe('JS flags, e.g. "gi"; "g" is always added'),
      text: z.string(),
      replace: z.string().optional().describe('Optional replacement string ($1, $<name> supported)'),
    },
    run: ({ pattern, flags, text, replace }) => {
      let re: RegExp;
      try {
        re = new RegExp(pattern, flags.includes('g') ? flags : `${flags}g`);
      } catch (e) {
        fail(`Invalid regex: ${(e as Error).message}`);
      }
      const matches = [];
      for (const m of text.matchAll(re)) {
        matches.push({ match: m[0], index: m.index, groups: m.slice(1), namedGroups: m.groups ?? null });
        if (matches.length >= 1000) break;
      }
      const out: Record<string, unknown> = { count: matches.length, matches };
      if (replace !== undefined) out.replaced = text.replace(re, replace);
      return out;
    },
  }),

  defineTool({
    name: 'chmod_calc',
    title: 'Chmod calculator',
    description: 'Convert Unix permissions between octal ("755") and symbolic ("rwxr-xr-x") form, including setuid/setgid/sticky.',
    itToolsPath: '/chmod-calculator',
    input: { mode: z.string().describe('"755", "4755", "rwxr-xr-x" or "-rw-r--r--"') },
    run: ({ mode }) => {
      const m = mode.trim();
      let bits: number;
      if (/^[0-7]{3,4}$/.test(m)) bits = parseInt(m, 8);
      else {
        const s = m.length === 10 ? m.slice(1) : m;
        if (!/^[r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-]$/.test(s)) fail('Use 3-4 octal digits or 9 rwx characters');
        bits = 0;
        const map = [0o400, 0o200, 0o100, 0o40, 0o20, 0o10, 0o4, 0o2, 0o1];
        [...s].forEach((c, i) => {
          if (c === 'r' || c === 'w' || c === 'x' || c === 's' || c === 't') bits |= map[i];
          if ((c === 's' || c === 'S') && i === 2) bits |= 0o4000;
          if ((c === 's' || c === 'S') && i === 5) bits |= 0o2000;
          if ((c === 't' || c === 'T') && i === 8) bits |= 0o1000;
        });
      }
      const sym = (r: number, w: number, x: number, special: number, ch: string) =>
        (bits & r ? 'r' : '-') + (bits & w ? 'w' : '-') +
        (bits & special ? (bits & x ? ch : ch.toUpperCase()) : bits & x ? 'x' : '-');
      const symbolic = sym(0o400, 0o200, 0o100, 0o4000, 's') + sym(0o40, 0o20, 0o10, 0o2000, 's') + sym(0o4, 0o2, 0o1, 0o1000, 't');
      const who = (shift: number) => ({ read: Boolean(bits & (4 << shift)), write: Boolean(bits & (2 << shift)), execute: Boolean(bits & (1 << shift)) });
      const octal = (bits & 0o7000 ? bits.toString(8).padStart(4, '0') : (bits & 0o777).toString(8).padStart(3, '0'));
      return {
        octal, symbolic, command: `chmod ${octal} <file>`,
        owner: who(6), group: who(3), others: who(0),
        setuid: Boolean(bits & 0o4000), setgid: Boolean(bits & 0o2000), sticky: Boolean(bits & 0o1000),
      };
    },
  }),

  defineTool({
    name: 'color_convert',
    title: 'Color converter',
    description: 'Convert a color between hex, RGB, HSL and CMYK. Accepts hex, rgb(), hsl() or basic names.',
    itToolsPath: '/color-converter',
    input: { color: z.string() },
    run: ({ color }) => {
      const c = parseColor(color);
      const [h, s, l] = rgbToHsl(c);
      const hx = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');
      const k = 1 - Math.max(c.r, c.g, c.b) / 255;
      const cm = (v: number) => (k === 1 ? 0 : Math.round(((1 - v / 255 - k) / (1 - k)) * 100));
      return {
        hex: `#${hx(c.r)}${hx(c.g)}${hx(c.b)}${c.a < 1 ? hx(c.a * 255) : ''}`,
        rgb: c.a < 1 ? `rgba(${c.r}, ${c.g}, ${c.b}, ${c.a})` : `rgb(${c.r}, ${c.g}, ${c.b})`,
        hsl: c.a < 1 ? `hsla(${h}, ${s}%, ${l}%, ${c.a})` : `hsl(${h}, ${s}%, ${l}%)`,
        cmyk: `cmyk(${cm(c.r)}%, ${cm(c.g)}%, ${cm(c.b)}%, ${Math.round(k * 100)}%)`,
        components: { ...c, h, s, l },
      };
    },
  }),

  defineTool({
    name: 'roman_numeral',
    title: 'Roman numeral converter',
    description: 'Convert between integers (1–3999) and Roman numerals.',
    itToolsPath: '/roman-numeral-converter',
    input: { value: z.string().describe('An integer such as "2024" or a numeral such as "MMXXIV"') },
    run: ({ value }) => {
      const v = value.trim().toUpperCase();
      if (/^\d+$/.test(v)) {
        let n = Number(v);
        if (n < 1 || n > 3999) fail('Roman numerals cover 1 to 3999');
        let out = '';
        for (const [num, sym] of ROMAN) while (n >= num) { out += sym; n -= num; }
        return { arabic: Number(v), roman: out };
      }
      if (!/^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(v) || !v) fail(`"${value}" is not a valid Roman numeral`);
      let n = 0, i = 0;
      for (const [num, sym] of ROMAN) while (v.startsWith(sym, i)) { n += num; i += sym.length; }
      return { arabic: n, roman: v };
    },
  }),
];
