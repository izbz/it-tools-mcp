import { z } from 'zod';
import { defineTool, fail } from './registry.js';

const action = z.enum(['encode', 'decode']);

const HTML_ENCODE: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const HTML_NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™',
  hellip: '…', mdash: '—', ndash: '–', laquo: '«', raquo: '»', euro: '€', pound: '£', yen: '¥', cent: '¢',
  deg: '°', plusmn: '±', times: '×', divide: '÷', para: '¶', sect: '§', middot: '·', bull: '•',
};

export function decodeHtmlEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    return HTML_NAMED[e.toLowerCase()] ?? m;
  });
}

function b64urlDecode(part: string): string {
  return Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

function words(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}
const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

export const encodingTools = [
  defineTool({
    name: 'base64',
    title: 'Base64 encode / decode',
    description: 'Encode text to Base64 or decode Base64 to text. Supports the URL-safe alphabet.',
    itToolsPath: '/base64-string-converter',
    input: { action, text: z.string(), urlSafe: z.boolean().default(false) },
    run: ({ action, text, urlSafe }) => {
      if (action === 'encode') {
        const out = Buffer.from(text, 'utf8').toString(urlSafe ? 'base64url' : 'base64');
        return { result: out };
      }
      const clean = text.trim().replace(/\s/g, '');
      if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(clean)) fail('Input is not valid Base64');
      return { result: Buffer.from(clean.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8') };
    },
  }),

  defineTool({
    name: 'url_encode',
    title: 'URL encode / decode',
    description: 'Percent-encode or decode a string (encodeURIComponent semantics).',
    itToolsPath: '/url-encoder',
    input: { action, text: z.string() },
    run: ({ action, text }) => {
      if (action === 'encode') return { result: encodeURIComponent(text) };
      try {
        return { result: decodeURIComponent(text.replace(/\+/g, ' ')) };
      } catch {
        fail('Input contains an invalid percent-encoding sequence');
      }
    },
  }),

  defineTool({
    name: 'html_entities',
    title: 'HTML entities escape / unescape',
    description: 'Escape text for HTML or turn HTML entities (named, decimal, hex) back into characters.',
    itToolsPath: '/html-entities',
    input: { action, text: z.string() },
    run: ({ action, text }) => ({
      result: action === 'encode' ? text.replace(/[&<>"']/g, (c) => HTML_ENCODE[c]) : decodeHtmlEntities(text),
    }),
  }),

  defineTool({
    name: 'jwt_decode',
    title: 'JWT parser',
    description: 'Decode a JSON Web Token header and payload and explain its time claims. Does not verify the signature.',
    itToolsPath: '/jwt-parser',
    input: { token: z.string().describe('The JWT, with or without a "Bearer " prefix') },
    run: ({ token }) => {
      const parts = token.trim().replace(/^Bearer\s+/i, '').split('.');
      if (parts.length < 2) fail('A JWT has at least two dot-separated parts');
      let header: Record<string, unknown>, payload: Record<string, unknown>;
      try {
        header = JSON.parse(b64urlDecode(parts[0]));
        payload = JSON.parse(b64urlDecode(parts[1]));
      } catch {
        fail('Header or payload is not base64url-encoded JSON');
      }
      const now = Date.now() / 1000;
      const times: Record<string, string> = {};
      for (const claim of ['iat', 'nbf', 'exp', 'auth_time']) {
        const v = payload[claim];
        if (typeof v === 'number') times[claim] = new Date(v * 1000).toISOString();
      }
      const exp = payload.exp;
      return {
        header,
        payload,
        times,
        expired: typeof exp === 'number' ? exp < now : null,
        signaturePresent: Boolean(parts[2]),
        signatureVerified: false,
      };
    },
  }),

  defineTool({
    name: 'number_base_convert',
    title: 'Integer base converter',
    description: 'Convert an integer between bases 2 to 36 (arbitrary size). Accepts 0x/0b/0o prefixes.',
    itToolsPath: '/base-converter',
    input: {
      value: z.string().describe('The number, e.g. "255", "0xff", "11111111"'),
      fromBase: z.number().int().min(2).max(36).optional().describe('Input base; inferred from prefix, else 10'),
      toBase: z.number().int().min(2).max(36).optional().describe('Extra output base'),
    },
    run: ({ value, fromBase, toBase }) => {
      let v = value.trim().replace(/[_\s]/g, '').toLowerCase();
      let neg = false;
      if (v.startsWith('-')) { neg = true; v = v.slice(1); }
      let base = fromBase;
      const prefixes: Record<string, number> = { '0x': 16, '0b': 2, '0o': 8 };
      const p = v.slice(0, 2);
      if (prefixes[p] && (!base || base === prefixes[p])) { base = prefixes[p]; v = v.slice(2); }
      base ??= 10;
      if (!v) fail('No digits given');
      let n = 0n;
      const B = BigInt(base);
      for (const ch of v) {
        const d = parseInt(ch, 36);
        if (Number.isNaN(d) || d >= base) fail(`Digit "${ch}" is not valid in base ${base}`);
        n = n * B + BigInt(d);
      }
      if (neg) n = -n;
      const out: Record<string, string> = {
        binary: n.toString(2), octal: n.toString(8), decimal: n.toString(10), hexadecimal: n.toString(16), base36: n.toString(36),
      };
      if (toBase) out[`base${toBase}`] = n.toString(toBase);
      return out;
    },
  }),

  defineTool({
    name: 'basic_auth_header',
    title: 'Basic auth header generator',
    description: 'Build an HTTP Basic Authorization header from a username and password.',
    itToolsPath: '/basic-auth-generator',
    input: { username: z.string(), password: z.string() },
    run: ({ username, password }) => {
      const encoded = Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
      return { header: `Authorization: Basic ${encoded}`, value: `Basic ${encoded}` };
    },
  }),

  defineTool({
    name: 'case_convert',
    title: 'Case converter',
    description: 'Convert text to camelCase, PascalCase, snake_case, kebab-case, CONSTANT_CASE and more.',
    itToolsPath: '/case-converter',
    input: { text: z.string() },
    run: ({ text }) => {
      const w = words(text);
      return {
        lowercase: text.toLowerCase(),
        uppercase: text.toUpperCase(),
        camelCase: w.map((x, i) => (i ? cap(x) : x)).join(''),
        PascalCase: w.map(cap).join(''),
        snake_case: w.join('_'),
        CONSTANT_CASE: w.join('_').toUpperCase(),
        'kebab-case': w.join('-'),
        'Train-Case': w.map(cap).join('-'),
        'dot.case': w.join('.'),
        'path/case': w.join('/'),
        'Sentence case': cap(w.join(' ')),
        'Title Case': w.map(cap).join(' '),
      };
    },
  }),

  defineTool({
    name: 'text_to_binary',
    title: 'Text to binary / hex',
    description: 'Show the UTF-8 bytes of text as binary, hex and decimal, or turn binary/hex back into text.',
    itToolsPath: '/text-to-binary',
    input: {
      action: z.enum(['encode', 'decode']),
      text: z.string(),
      format: z.enum(['binary', 'hex']).default('binary').describe('Input format when decoding'),
    },
    run: ({ action, text, format }) => {
      if (action === 'encode') {
        const bytes = [...Buffer.from(text, 'utf8')];
        return {
          binary: bytes.map((b) => b.toString(2).padStart(8, '0')).join(' '),
          hex: bytes.map((b) => b.toString(16).padStart(2, '0')).join(' '),
          decimal: bytes.join(' '),
        };
      }
      const clean = text.replace(/[\s,]|0x/gi, '');
      const size = format === 'binary' ? 8 : 2;
      if (!(format === 'binary' ? /^[01]*$/ : /^[0-9a-f]*$/i).test(clean) || clean.length % size)
        fail(`Input is not whole ${format} bytes`);
      const bytes = clean.match(new RegExp(`.{${size}}`, 'g')) ?? [];
      return { result: Buffer.from(bytes.map((b) => parseInt(b, format === 'binary' ? 2 : 16))).toString('utf8') };
    },
  }),
];
