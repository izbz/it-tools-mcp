import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { z } from 'zod';
import { defineTool, fail } from './registry.js';

export function uuidv7(): string {
  const b = crypto.randomBytes(16);
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i++) b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function ulid(time = Date.now()): string {
  let ts = '';
  let t = time;
  for (let i = 0; i < 10; i++) {
    ts = CROCKFORD[t % 32] + ts;
    t = Math.floor(t / 32);
  }
  let rand = '';
  for (const byte of crypto.randomBytes(16)) rand += CROCKFORD[byte % 32];
  return ts + rand;
}

/** Uniform random pick without modulo bias. */
function randomString(length: number, alphabet: string): string {
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[crypto.randomInt(alphabet.length)];
  return out;
}

const count = z.number().int().min(1).max(100).default(1);

export const generatorTools = [
  defineTool({
    name: 'generate_uuid',
    title: 'UUID generator',
    description: 'Generate UUIDs: v4 (random), v7 (time-ordered) or the nil UUID.',
    itToolsPath: '/uuid-generator',
    input: { version: z.enum(['v4', 'v7', 'nil']).default('v4'), count },
    run: ({ version, count }) => ({
      uuids: Array.from({ length: count }, () =>
        version === 'v4' ? crypto.randomUUID() : version === 'v7' ? uuidv7() : '00000000-0000-0000-0000-000000000000',
      ),
    }),
  }),

  defineTool({
    name: 'generate_ulid',
    title: 'ULID generator',
    description: 'Generate ULIDs (lexicographically sortable, Crockford base32).',
    itToolsPath: '/ulid-generator',
    input: { count },
    run: ({ count }) => ({ ulids: Array.from({ length: count }, () => ulid()) }),
  }),

  defineTool({
    name: 'generate_token',
    title: 'Token / password generator',
    description: 'Generate random tokens or passwords from chosen character sets (cryptographically secure).',
    itToolsPath: '/token-generator',
    input: {
      length: z.number().int().min(1).max(512).default(32),
      uppercase: z.boolean().default(true),
      lowercase: z.boolean().default(true),
      numbers: z.boolean().default(true),
      symbols: z.boolean().default(false),
      excludeAmbiguous: z.boolean().default(false).describe('Leave out look-alike characters such as 0/O and 1/l/I'),
      count,
    },
    run: ({ length, uppercase, lowercase, numbers, symbols, excludeAmbiguous, count }) => {
      let alphabet =
        (uppercase ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' : '') +
        (lowercase ? 'abcdefghijklmnopqrstuvwxyz' : '') +
        (numbers ? '0123456789' : '') +
        (symbols ? '!@#$%^&*()-_=+[]{};:,.<>?/~' : '');
      if (excludeAmbiguous) alphabet = alphabet.replace(/[0OoIl1|]/g, '');
      if (!alphabet) fail('Select at least one character set');
      const entropyBits = Math.round(length * Math.log2(alphabet.length) * 10) / 10;
      return { tokens: Array.from({ length: count }, () => randomString(length, alphabet)), entropyBits };
    },
  }),

  defineTool({
    name: 'generate_qr_code',
    title: 'QR code generator',
    description: 'Generate a QR code for text or a URL. Returns a PNG image and the SVG source.',
    itToolsPath: '/qrcode-generator',
    input: {
      text: z.string().min(1),
      errorCorrection: z.enum(['L', 'M', 'Q', 'H']).default('M'),
      size: z.number().int().min(64).max(2048).default(512).describe('PNG width in pixels'),
      foreground: z.string().default('#000000'),
      background: z.string().default('#ffffff'),
    },
    run: async ({ text, errorCorrection, size, foreground, background }) => {
      const opts = { errorCorrectionLevel: errorCorrection, margin: 2, color: { dark: foreground, light: background } };
      const png = await QRCode.toBuffer(text, { ...opts, type: 'png', width: size });
      const svg = await QRCode.toString(text, { ...opts, type: 'svg' });
      return { svg, image: { mimeType: 'image/png', data: png.toString('base64') } };
    },
  }),

  defineTool({
    name: 'generate_mac_address',
    title: 'MAC address generator',
    description: 'Generate random MAC addresses (locally administered, unicast by default), optionally with a fixed prefix.',
    itToolsPath: '/mac-address-generator',
    input: {
      prefix: z.string().optional().describe('Fixed leading octets, e.g. "52:54:00"'),
      separator: z.enum([':', '-', '.', '']).default(':'),
      uppercase: z.boolean().default(false),
      count,
    },
    run: ({ prefix, separator, uppercase, count }) => {
      const pre = (prefix ?? '').replace(/[^0-9a-f]/gi, '');
      if (pre.length % 2 || pre.length > 12) fail('Prefix must be whole octets, at most 6');
      const make = () => {
        const bytes = crypto.randomBytes(6);
        if (!pre) bytes[0] = (bytes[0] & 0xfc) | 0x02; // locally administered, unicast
        const hex = (pre + bytes.toString('hex')).slice(0, 12);
        const octets = hex.match(/../g)!;
        let mac = separator === '.' ? hex.match(/..../g)!.join('.') : octets.join(separator);
        mac = uppercase ? mac.toUpperCase() : mac.toLowerCase();
        return mac;
      };
      return { macs: Array.from({ length: count }, make) };
    },
  }),
];
