import { describe, expect, it } from 'vitest';
import { catalogInfo, getCatalog, setNativeToolPaths } from '../src/catalog.js';
import { config } from '../src/config.js';
import { base32Decode, hotp } from '../src/tools/crypto.js';
import { nativeTools, runTool, toolsByName } from '../src/tools/index.js';

async function run(name: string, input: unknown) {
  const tool = toolsByName.get(name);
  if (!tool) throw new Error(`no tool ${name}`);
  return runTool(tool, input);
}
async function ok(name: string, input: unknown): Promise<any> {
  const r = await run(name, input);
  if (!r.ok) throw new Error(`${name}: ${r.error} ${JSON.stringify(r.issues ?? '')}`);
  return r.result;
}

describe('crypto', () => {
  it('hashes known vectors', async () => {
    const r = await ok('hash_text', { text: 'abc' });
    expect(r.md5).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(r.sha256).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(r['sha3-256']).toBe('3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532');
  });
  it('hmac rfc 4231 case 2', async () => {
    const r = await ok('hmac', { text: 'what do ya want for nothing?', key: 'Jefe', algorithm: 'sha256' });
    expect(r.hmac).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  });
  it('bcrypt round trip', async () => {
    const { hash } = await ok('bcrypt', { action: 'hash', text: 'pw', rounds: 4 });
    expect((await ok('bcrypt', { action: 'compare', text: 'pw', hash })).match).toBe(true);
    expect((await ok('bcrypt', { action: 'compare', text: 'nope', hash })).match).toBe(false);
  });
  it('hotp rfc 4226 vectors', () => {
    const key = Buffer.from('12345678901234567890');
    expect([0, 1, 2, 9].map((c) => hotp(key, c))).toEqual(['755224', '287082', '359152', '520489']);
    expect(base32Decode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ').toString()).toBe('12345678901234567890');
  });
  it('totp verifies its own code', async () => {
    const a = await ok('totp', {});
    const b = await ok('totp', { secret: a.secret, code: a.current });
    expect(b.valid).toBe(true);
  });
  it('aes encrypt/decrypt', async () => {
    const { ciphertext } = await ok('encrypt_text', { action: 'encrypt', text: 'héllo', passphrase: 'k' });
    expect((await ok('encrypt_text', { action: 'decrypt', text: ciphertext, passphrase: 'k' })).plaintext).toBe('héllo');
    expect((await run('encrypt_text', { action: 'decrypt', text: ciphertext, passphrase: 'x' })).ok).toBe(false);
  });
});

describe('generators', () => {
  it('uuids', async () => {
    const v4 = await ok('generate_uuid', { count: 3 });
    expect(v4.uuids).toHaveLength(3);
    expect(v4.uuids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect((await ok('generate_uuid', { version: 'v7' })).uuids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab]/);
  });
  it('ulid', async () => {
    expect((await ok('generate_ulid', {})).ulids[0]).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });
  it('token honours charset', async () => {
    const r = await ok('generate_token', { length: 64, uppercase: false, lowercase: false, numbers: true });
    expect(r.tokens[0]).toMatch(/^\d{64}$/);
    expect((await run('generate_token', { uppercase: false, lowercase: false, numbers: false })).ok).toBe(false);
  });
  it('qr returns png', async () => {
    const r = await ok('generate_qr_code', { text: 'hello', size: 128 });
    expect(Buffer.from(r.image.data, 'base64').subarray(1, 4).toString()).toBe('PNG');
    expect(r.svg).toContain('<svg');
  });
  it('mac generator prefix', async () => {
    expect((await ok('generate_mac_address', { prefix: '52:54:00' })).macs[0]).toMatch(/^52:54:00(:[0-9a-f]{2}){3}$/);
  });
});

describe('encoding', () => {
  it('base64', async () => {
    expect((await ok('base64', { action: 'encode', text: 'hé?' })).result).toBe('aMOpPw==');
    expect((await ok('base64', { action: 'encode', text: 'hé?', urlSafe: true })).result).toBe('aMOpPw');
    expect((await ok('base64', { action: 'decode', text: 'aMOpPw' })).result).toBe('hé?');
  });
  it('url + html', async () => {
    expect((await ok('url_encode', { action: 'encode', text: 'a b&c' })).result).toBe('a%20b%26c');
    expect((await ok('html_entities', { action: 'decode', text: '&lt;a&gt; &#x41;&#66; &copy;' })).result).toBe('<a> AB ©');
  });
  it('jwt', async () => {
    const t = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    const r = await ok('jwt_decode', { token: t });
    expect(r.header.alg).toBe('HS256');
    expect(r.payload.name).toBe('John Doe');
    expect(r.times.iat).toBe('2018-01-18T01:30:22.000Z');
  });
  it('bases', async () => {
    const r = await ok('number_base_convert', { value: '0xff' });
    expect(r).toMatchObject({ decimal: '255', binary: '11111111', octal: '377' });
    expect((await ok('number_base_convert', { value: '18446744073709551616' })).hexadecimal).toBe('10000000000000000');
  });
  it('case', async () => {
    const r = await ok('case_convert', { text: 'helloWorld fooBAR' });
    expect(r.snake_case).toBe('hello_world_foo_bar');
    expect(r.PascalCase).toBe('HelloWorldFooBar');
  });
  it('binary', async () => {
    expect((await ok('text_to_binary', { action: 'encode', text: 'A' })).binary).toBe('01000001');
    expect((await ok('text_to_binary', { action: 'decode', text: '48 69', format: 'hex' })).result).toBe('Hi');
  });
});

describe('network', () => {
  it('subnet /24', async () => {
    const r = await ok('ipv4_subnet', { cidr: '192.168.1.77/24', contains: ['192.168.1.5', '192.168.2.1'] });
    expect(r).toMatchObject({
      network: '192.168.1.0', broadcast: '192.168.1.255', firstHost: '192.168.1.1', lastHost: '192.168.1.254',
      usableHosts: 254, netmask: '255.255.255.0', wildcard: '0.0.0.255',
    });
    expect(r.contains).toEqual({ '192.168.1.5': true, '192.168.2.1': false });
    expect(r.type).toContain('private (RFC 1918)');
  });
  it('subnet edge prefixes and dotted mask', async () => {
    expect((await ok('ipv4_subnet', { cidr: '10.0.0.0 255.255.0.0' })).prefix).toBe(16);
    expect((await ok('ipv4_subnet', { cidr: '10.0.0.0/31' })).usableHosts).toBe(2);
    expect((await ok('ipv4_subnet', { cidr: '0.0.0.0/0' })).broadcast).toBe('255.255.255.255');
    expect((await run('ipv4_subnet', { cidr: '300.1.1.1/24' })).ok).toBe(false);
  });
  it('ip convert', async () => {
    const r = await ok('ipv4_convert', { address: '192.168.1.1' });
    expect(r.decimal).toBe(3232235777);
    expect(r.ipv6Mapped).toBe('::ffff:c0a8:0101');
  });
  it('http status', async () => {
    expect((await ok('http_status', { query: '418' })).matches[0].text).toMatch(/teapot/i);
  });
  it('user agent', async () => {
    const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
    expect((await ok('user_agent_parse', { userAgent: ua })).browser.name).toBe('Chrome');
  });
  it('mac format', async () => {
    expect((await ok('mac_address_format', { mac: 'AA-BB-CC-DD-EE-FF' })).cisco).toBe('aabb.ccdd.eeff');
  });
});

describe('time and data', () => {
  it('date', async () => {
    const r = await ok('date_convert', { value: '1700000000', timeZone: 'UTC' });
    expect(r.iso).toBe('2023-11-14T22:13:20.000Z');
    expect((await ok('date_convert', { value: '1700000000000' })).unixSeconds).toBe(1700000000);
  });
  it('cron', async () => {
    const r = await ok('cron_describe', { expression: '0 9 * * 1-5', count: 3 });
    expect(r.description).toMatch(/09:00/);
    expect(r.nextRuns).toHaveLength(3);
    expect((await run('cron_describe', { expression: 'nope' })).ok).toBe(false);
  });
  it('json', async () => {
    expect((await ok('json_format', { json: '{"b":1,"a":[1,2]}', indent: 0, sortKeys: true })).result).toBe('{"a":[1,2],"b":1}');
    expect((await ok('json_yaml_convert', { input: 'a: 1\nb: [x]', from: 'yaml' })).result).toContain('"a": 1');
    expect((await ok('json_to_csv', { json: '[{"a":1,"b":"x,y"},{"a":2,"c":true}]' })).result).toBe('a,b,c\n1,"x,y",\n2,,true');
    expect((await run('json_format', { json: '{bad' })).ok).toBe(false);
  });
  it('chmod', async () => {
    expect((await ok('chmod_calc', { mode: '755' })).symbolic).toBe('rwxr-xr-x');
    expect((await ok('chmod_calc', { mode: '-rwsr-xr-x' })).octal).toBe('4755');
    expect((await ok('chmod_calc', { mode: '1777' })).symbolic).toBe('rwxrwxrwt');
  });
  it('color', async () => {
    const r = await ok('color_convert', { color: '#ff8000' });
    expect(r.rgb).toBe('rgb(255, 128, 0)');
    expect(r.hsl).toBe('hsl(30, 100%, 50%)');
    expect((await ok('color_convert', { color: 'hsl(120, 100%, 25%)' })).hex).toBe('#008000');
  });
  it('roman', async () => {
    expect((await ok('roman_numeral', { value: '1994' })).roman).toBe('MCMXCIV');
    expect((await ok('roman_numeral', { value: 'mmxxiv' })).arabic).toBe(2024);
  });
  it('regex + stats', async () => {
    const r = await ok('regex_test', { pattern: '(\\d+)', text: 'a1 b22', replace: '#$1' });
    expect(r.count).toBe(2);
    expect(r.replaced).toBe('a#1 b#22');
    expect((await ok('text_stats', { text: 'Hi there. Bye!' })).words).toBe(3);
  });
  it('rejects unknown fields', async () => {
    expect((await run('base64', { action: 'encode', text: 'x', bogus: 1 })).ok).toBe(false);
  });
});

// Talks to the real instance; skipped when it is not reachable.
// Set ITTOOLS_URL to run it, e.g. ITTOOLS_URL=http://192.168.1.50:8080 npm test
const reachable =
  Boolean(config.itToolsUrl) &&
  (await fetch(`${config.itToolsUrl}/`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false));
describe.skipIf(!reachable)(`catalog from ${config.itToolsUrl || 'ITTOOLS_URL'}`, () => {
  it('parses the live catalog', async () => {
    setNativeToolPaths(new Map(nativeTools.map((t) => [t.itToolsPath!, t.name])));
    const catalog = await getCatalog(true);
    const { format } = catalogInfo();
    // sharevb builds ship hundreds of tools; the original about ninety.
    expect(catalog.length).toBeGreaterThan(format === 'split' ? 300 : 50);
    expect(catalog.filter((e) => e.category === 'Other')).toEqual([]);
    const tg = catalog.find((e) => e.key === 'token-generator')!;
    expect(tg.title).toBe('Token generator');
    expect(tg.nativeTool).toBe('generate_token');
  });

  it('every native tool links to a page that exists (sharevb fork)', async () => {
    const catalog = await getCatalog();
    if (catalogInfo().format !== 'split') return;
    const paths = new Set(catalog.map((e) => e.path));
    const missing = nativeTools.filter((t) => t.itToolsPath && !paths.has(t.itToolsPath)).map((t) => `${t.name} -> ${t.itToolsPath}`);
    expect(missing).toEqual([]);
  });
});
