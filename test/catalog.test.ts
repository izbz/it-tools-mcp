import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { blockEnd, englishMessages, parseTools, toolMessages, unescapeJs } from '../src/bundle-parser.js';
import { catalogInfo, getCatalog, loadCatalog, searchCatalog, setNativeToolPaths } from '../src/catalog.js';
import { config } from '../src/config.js';
import { nativeTools, runTool, toolsByName } from '../src/tools/index.js';

// ---------------------------------------------------------------------------
// Hand-written samples shaped like each IT-Tools build's minified output.
// ---------------------------------------------------------------------------

/** sharevb/it-tools: tools.store chunk (backtick strings, inline categories). */
const SPLIT_STORE = [
  'var a=h({name:d(`tools.token-generator.title`),path:`/token-generator`,description:d(`tools.token-generator.description`),',
  'keywords:[`token`,`random`,`password`],component:()=>p(()=>import(`./token-generator.tool-x.js`),__vite__mapDeps([1,2]),import.meta.url),category:`Generators`});',
  'var b=h({name:d(`tools.hash-text.title`),path:`/hash-text`,description:`Hash with MD5, SHA1 \\u0026 more`,',
  'keywords:`hash.digest.md5`.split(`.`),component:()=>p(()=>import(`./hash-text.tool-y.js`)),category:`Crypto`});',
  'var c=h({name:d(`tools.text-to-hash-text.title`),path:`/text-to-hash-text`,description:d(`tools.text-to-hash-text.description`),keywords:[`x`],category:`Text`});',
].join('');

/** sharevb/it-tools: i18n.plugin chunk (vue-i18n AST messages, English only). */
const SPLIT_I18N = [
  'const m={tools:{',
  '"text-to-hash-text":{title:{t:0,b:{t:2,i:[{t:3}],s:`Longer key that contains hash-text`}},description:{t:0,b:{t:2,i:[{t:3}],s:`Not this one`}}},',
  '"hash-text":{title:{t:0,b:{t:2,i:[{t:3}],s:`Hash text`}},description:{t:0,b:{t:2,i:[{t:3}],s:`Should be ignored: the tool has a literal description`}}},',
  '"token-generator":{title:{t:0,b:{t:2,i:[{t:3}],s:`Token generator`}},description:{t:0,b:{t:2,i:[{t:3}],s:`Generate random strings.`}},uppercase:{t:0,b:{t:2,i:[{t:3}],s:`Uppercase`}}}',
  '}};',
].join('');

/** CorentinTh/it-tools: one entry bundle (double quotes, category lists, every language). */
const fn = (text: string) => `e=>{const{normalize:t}=e;return t(["${text}"])}`;
const SINGLE_ENTRY = [
  'import"./x.js";',
  'const Foe=He({name:ce("tools.token-generator.title"),path:"/token-generator",description:ce("tools.token-generator.description"),',
  'keywords:["token","random"],component:()=>Me(()=>import("./token-generator.tool-c7.js"),["assets/token-generator.tool-c7.js"]),icon:FZ,redirectFrom:["/old"]}),',
  'xoe=He({name:"Email normalizer",path:"/email-normalizer",description:"Normalize \\"email\\" addresses",keywords:["email"],',
  'component:()=>Me(()=>import("./email.js"),["assets/email.js"]),createdAt:new Date("2024-08-15")}),',
  // Data right after a tool must not be read as part of it:
  'Zre=He({name:ce("tools.http-status-codes.title"),path:"/http-status-codes",description:ce("tools.http-status-codes.description"),keywords:["http"]}),',
  'qq=[{category:"1xx informational response",codes:[{code:100}]}],',
  // A decoy list using a reused short name that is not a tool variable:
  'dz=[{name:"Decoy",components:[Foe,e]}],',
  'ik=[{name:"Crypto",components:[Foe]},{name:"Web",components:[xoe,Zre]}],',
  // Messages: German first, then English, then Spanish.
  'iee=mv({},',
  `{de:{home:{x:${fn('Start')}},tools:{"token-generator":{title:${fn('Token-Generator')},description:${fn('Erzeuge Zeichenketten')}}}}},`,
  `{en:{home:{x:${fn('Home')}},tools:{"token-generator":{title:${fn('Token generator')},description:${fn('Generate random strings, e.g. \\"abc\\".')}},`,
  `"http-status-codes":{title:${fn('HTTP status codes')},description:${fn('All codes {and} their meaning')}}}}},`,
  `{es:{home:{x:${fn('Inicio')}},tools:{"token-generator":{title:${fn('Generador de tokens')}}}}}`,
  ');',
].join('');

// ---------------------------------------------------------------------------

describe('bundle parser helpers', () => {
  it('unescapes JS string escapes', () => {
    expect(unescapeJs('a\\"b\\n\\u00e9\\x41\\u{1F600}\\\\')).toBe('a"b\néA😀\\');
  });
  it('finds matching brackets while skipping strings', () => {
    const src = 'x({a:"}",b:`)`,c:[1,{d:2}]})y';
    expect(src[blockEnd(src, 1)]).toBe(')');
  });
  it('picks the English block when several languages are bundled', () => {
    const en = englishMessages(SINGLE_ENTRY);
    expect(en).toContain('Token generator');
    expect(en).not.toContain('Token-Generator');
    expect(en).not.toContain('Generador');
    expect(englishMessages(SPLIT_I18N)).toBe(SPLIT_I18N);
  });
  it('matches whole keys only', () => {
    expect(toolMessages(SPLIT_I18N, 'hash-text').title).toBe('Hash text');
  });
});

describe('parseTools: sharevb split bundles', () => {
  const tools = parseTools(SPLIT_STORE, SPLIT_I18N);
  const byPath = Object.fromEntries(tools.map((t) => [t.path, t]));
  it('reads every tool', () => {
    expect(tools.map((t) => t.path).sort()).toEqual(['/hash-text', '/text-to-hash-text', '/token-generator']);
  });
  it('reads translated titles, inline categories and keywords', () => {
    expect(byPath['/token-generator']).toEqual({
      key: 'token-generator', title: 'Token generator', description: 'Generate random strings.',
      category: 'Generators', keywords: ['token', 'random', 'password'], path: '/token-generator',
    });
  });
  it('prefers a literal description and handles split keyword strings', () => {
    expect(byPath['/hash-text'].description).toBe('Hash with MD5, SHA1 & more');
    expect(byPath['/hash-text'].keywords).toEqual(['hash', 'digest', 'md5']);
  });
});

describe('parseTools: CorentinTh single bundle', () => {
  const tools = parseTools(SINGLE_ENTRY, SINGLE_ENTRY);
  const byPath = Object.fromEntries(tools.map((t) => [t.path, t]));
  it('reads every tool', () => {
    expect(tools.map((t) => t.path).sort()).toEqual(['/email-normalizer', '/http-status-codes', '/token-generator']);
  });
  it('uses English messages', () => {
    expect(byPath['/token-generator'].title).toBe('Token generator');
    expect(byPath['/token-generator'].description).toBe('Generate random strings, e.g. "abc".');
  });
  it('takes categories from the category list, ignoring decoys and later data', () => {
    expect(byPath['/token-generator'].category).toBe('Crypto');
    expect(byPath['/http-status-codes'].category).toBe('Web');
    expect(byPath['/email-normalizer'].category).toBe('Web');
  });
  it('handles literal names and escaped descriptions', () => {
    expect(byPath['/email-normalizer'].title).toBe('Email normalizer');
    expect(byPath['/email-normalizer'].description).toBe('Normalize "email" addresses');
  });
});

// ---------------------------------------------------------------------------
// End to end: the loader against a fake IT-Tools served locally.
// ---------------------------------------------------------------------------

const files: Record<string, string> = {
  // sharevb layout, installed under a subpath
  '/sub/': '<html><head><script type="module" crossorigin src="./assets/index-Ab1.js"></script>' +
    '<link rel="modulepreload" href="./assets/tools.store-Cd2.js"><link rel="modulepreload" href="./assets/i18n.plugin-Ef3.js"></head></html>',
  '/sub/assets/index-Ab1.js': 'console.log(1)',
  '/sub/assets/tools.store-Cd2.js': SPLIT_STORE,
  '/sub/assets/i18n.plugin-Ef3.js': SPLIT_I18N,
  // CorentinTh layout at the root, with absolute asset paths
  '/': '<html><head><script type="module" crossorigin src="/assets/index-61effc08.js"></script></head></html>',
  '/assets/index-61effc08.js': SINGLE_ENTRY,
  // Not IT-Tools at all
  '/other/': '<html><body>hello</body></html>',
};

let server: http.Server;
let base = '';
const savedUrl = config.itToolsUrl;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const body = files[req.url ?? ''];
    res.writeHead(body === undefined ? 404 : 200, { 'content-type': req.url?.endsWith('.js') ? 'text/javascript' : 'text/html' });
    res.end(body ?? 'not found');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  setNativeToolPaths(new Map(nativeTools.map((t) => [t.itToolsPath!, t.name])));
});
afterAll(() => {
  config.itToolsUrl = savedUrl;
  server.close();
});

describe('catalog loader', () => {
  it('loads the split layout from a subpath', async () => {
    config.itToolsUrl = `${base}/sub`;
    const c = await getCatalog(true);
    expect(catalogInfo()).toMatchObject({ format: 'split', count: 3 });
    const tg = c.find((e) => e.key === 'token-generator')!;
    expect(tg.url).toBe(`${base}/sub/token-generator`);
    expect(tg.nativeTool).toBe('generate_token');
  });

  it('loads the single-bundle layout and links only to pages that exist', async () => {
    config.itToolsUrl = base;
    await getCatalog(true);
    expect(catalogInfo()).toMatchObject({ format: 'single', count: 3 });
    expect((await searchCatalog('token')).results[0].key).toBe('token-generator');

    const withPage = await runTool(toolsByName.get('generate_token')!, {});
    expect(withPage.ok && withPage.itToolsUrl).toBe(`${base}/token-generator`);
    const withoutPage = await runTool(toolsByName.get('hash_text')!, { text: 'x' });
    expect(withoutPage.ok && withoutPage.itToolsUrl).toBeUndefined();
  });

  it('explains when the address is not an IT-Tools instance', async () => {
    config.itToolsUrl = `${base}/other`;
    await expect(loadCatalog()).rejects.toThrow(/No IT-Tools app script found/);
    config.itToolsUrl = `${base}/missing`;
    await expect(loadCatalog()).rejects.toThrow(/HTTP 404/);
  });
});
