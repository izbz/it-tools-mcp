import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { defineTool, fail } from './registry.js';

const HASHES = ['md5', 'sha1', 'sha224', 'sha256', 'sha384', 'sha512', 'sha3-256', 'sha3-512', 'ripemd160'] as const;
const encoding = z.enum(['hex', 'base64']).default('hex').describe('Digest encoding');

// ---------- base32 (RFC 4648) for TOTP secrets ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) fail(`Invalid base32 character "${ch}" in secret`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function hotp(secret: Buffer, counter: number, digits = 6, algorithm = 'sha1'): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac(algorithm, secret).update(msg).digest();
  const offset = h[h.length - 1] & 0xf;
  const code = ((h[offset] & 0x7f) << 24) | (h[offset + 1] << 16) | (h[offset + 2] << 8) | h[offset + 3];
  return String(code % 10 ** digits).padStart(digits, '0');
}

export const cryptoTools = [
  defineTool({
    name: 'hash_text',
    title: 'Hash text',
    description: 'Hash a string with MD5, SHA-1, SHA-2, SHA-3 or RIPEMD-160. Returns every algorithm unless some are named.',
    itToolsPath: '/hash-text',
    input: {
      text: z.string().describe('Text to hash (UTF-8)'),
      algorithms: z.array(z.enum(HASHES)).optional().describe('Algorithms to use; default all'),
      encoding,
    },
    run: ({ text, algorithms, encoding }) => {
      const list = algorithms?.length ? algorithms : HASHES;
      return Object.fromEntries(list.map((a) => [a, crypto.createHash(a).update(text, 'utf8').digest(encoding)]));
    },
  }),

  defineTool({
    name: 'hmac',
    title: 'HMAC generator',
    description: 'Compute an HMAC of a message with a secret key.',
    itToolsPath: '/hmac-generator',
    input: {
      text: z.string(),
      key: z.string().describe('Secret key (UTF-8)'),
      algorithm: z.enum(['md5', 'sha1', 'sha224', 'sha256', 'sha384', 'sha512', 'sha3-256', 'sha3-512', 'ripemd160']).default('sha256'),
      encoding,
    },
    run: ({ text, key, algorithm, encoding }) => ({
      algorithm,
      hmac: crypto.createHmac(algorithm, key).update(text, 'utf8').digest(encoding),
    }),
  }),

  defineTool({
    name: 'bcrypt',
    title: 'Bcrypt hash / compare',
    description: 'Hash a string with bcrypt, or check a string against an existing bcrypt hash.',
    itToolsPath: '/bcrypt',
    input: {
      action: z.enum(['hash', 'compare']),
      text: z.string(),
      hash: z.string().optional().describe('Existing bcrypt hash (for compare)'),
      rounds: z.number().int().min(4).max(15).default(10).describe('Salt rounds (for hash)'),
    },
    run: async ({ action, text, hash, rounds }) => {
      if (action === 'hash') return { hash: await bcrypt.hash(text, rounds), rounds };
      if (!hash) fail('"hash" is required for compare');
      return { match: await bcrypt.compare(text, hash) };
    },
  }),

  defineTool({
    name: 'totp',
    title: 'OTP code generator',
    description:
      'Generate TOTP codes (RFC 6238) from a base32 secret, optionally verify a code, or create a new secret with its otpauth:// URI.',
    itToolsPath: '/otp-generator',
    input: {
      secret: z.string().optional().describe('Base32 secret; omit to generate a new one'),
      code: z.string().optional().describe('Code to verify (accepts the previous/next window too)'),
      digits: z.number().int().min(6).max(8).default(6),
      period: z.number().int().min(10).max(300).default(30),
      algorithm: z.enum(['sha1', 'sha256', 'sha512']).default('sha1'),
      issuer: z.string().default('IT-Tools'),
      account: z.string().default('user'),
    },
    run: ({ secret, code, digits, period, algorithm, issuer, account }) => {
      const generated = !secret;
      const b32 = secret ? secret.toUpperCase().replace(/[\s=-]/g, '') : base32Encode(crypto.randomBytes(20));
      const key = base32Decode(b32);
      if (key.length === 0) fail('Secret is empty');
      const now = Math.floor(Date.now() / 1000);
      const counter = Math.floor(now / period);
      const result: Record<string, unknown> = {
        secret: b32,
        generatedSecret: generated,
        previous: hotp(key, counter - 1, digits, algorithm),
        current: hotp(key, counter, digits, algorithm),
        next: hotp(key, counter + 1, digits, algorithm),
        secondsRemaining: period - (now % period),
        otpauthUri:
          `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}` +
          `?secret=${b32}&issuer=${encodeURIComponent(issuer)}&algorithm=${algorithm.toUpperCase()}&digits=${digits}&period=${period}`,
      };
      if (code !== undefined) {
        const c = code.replace(/\s/g, '');
        result.valid = [result.previous, result.current, result.next].includes(c);
      }
      return result;
    },
  }),

  defineTool({
    name: 'generate_rsa_key_pair',
    title: 'RSA key pair generator',
    description: 'Generate an RSA key pair as PEM (PKCS#8 private key, SPKI public key).',
    itToolsPath: '/rsa-key-pair-generator',
    input: {
      bits: z.union([z.literal(1024), z.literal(2048), z.literal(3072), z.literal(4096)]).default(2048),
    },
    run: ({ bits }) => {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
        modulusLength: bits,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      });
      return { bits, publicKey, privateKey };
    },
  }),

  defineTool({
    name: 'encrypt_text',
    title: 'Encrypt / decrypt text (AES-256-GCM)',
    description:
      'Encrypt text with a passphrase (AES-256-GCM, scrypt key derivation) or decrypt a value produced by this tool. Output is base64 of salt|iv|tag|ciphertext.',
    itToolsPath: '/encryption',
    input: {
      action: z.enum(['encrypt', 'decrypt']),
      text: z.string().describe('Plain text to encrypt, or base64 payload to decrypt'),
      passphrase: z.string().min(1),
    },
    run: ({ action, text, passphrase }) => {
      if (action === 'encrypt') {
        const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
        const key = crypto.scryptSync(passphrase, salt, 32);
        const c = crypto.createCipheriv('aes-256-gcm', key, iv);
        const ct = Buffer.concat([c.update(text, 'utf8'), c.final()]);
        return { ciphertext: Buffer.concat([salt, iv, c.getAuthTag(), ct]).toString('base64') };
      }
      const raw = Buffer.from(text, 'base64');
      if (raw.length < 45) fail('Payload too short to be produced by encrypt_text');
      const salt = raw.subarray(0, 16), iv = raw.subarray(16, 28), tag = raw.subarray(28, 44), ct = raw.subarray(44);
      const key = crypto.scryptSync(passphrase, salt, 32);
      const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
      d.setAuthTag(tag);
      try {
        return { plaintext: Buffer.concat([d.update(ct), d.final()]).toString('utf8') };
      } catch {
        fail('Decryption failed: wrong passphrase or corrupted payload');
      }
    },
  }),
];
