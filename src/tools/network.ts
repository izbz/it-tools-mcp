import http from 'node:http';
import net from 'node:net';
import { UAParser } from 'ua-parser-js';
import { z } from 'zod';
import { defineTool, fail } from './registry.js';

export function ipToInt(ip: string): number {
  if (!net.isIPv4(ip)) fail(`"${ip}" is not a valid IPv4 address`);
  return ip.split('.').reduce((acc, o) => acc * 256 + Number(o), 0);
}
export function intToIp(n: number): string {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

function maskToPrefix(mask: string): number {
  const n = ipToInt(mask);
  const bin = n.toString(2).padStart(32, '0');
  if (!/^1*0*$/.test(bin)) fail(`"${mask}" is not a contiguous netmask`);
  return bin.indexOf('0') === -1 ? 32 : bin.indexOf('0');
}

function classify(n: number): string[] {
  const inRange = (cidr: string) => {
    const [base, p] = cidr.split('/');
    const size = 2 ** (32 - Number(p));
    const start = ipToInt(base);
    return n >= start && n < start + size;
  };
  const tags: [string, string][] = [
    ['10.0.0.0/8', 'private (RFC 1918)'], ['172.16.0.0/12', 'private (RFC 1918)'], ['192.168.0.0/16', 'private (RFC 1918)'],
    ['100.64.0.0/10', 'carrier-grade NAT (RFC 6598)'], ['127.0.0.0/8', 'loopback'], ['169.254.0.0/16', 'link-local'],
    ['224.0.0.0/4', 'multicast'], ['240.0.0.0/4', 'reserved'], ['0.0.0.0/8', 'this network'],
    ['192.0.2.0/24', 'documentation (TEST-NET-1)'], ['198.51.100.0/24', 'documentation (TEST-NET-2)'],
    ['203.0.113.0/24', 'documentation (TEST-NET-3)'], ['198.18.0.0/15', 'benchmarking'],
  ];
  const hits = tags.filter(([c]) => inRange(c)).map(([, t]) => t);
  return hits.length ? hits : ['public'];
}

function ipClass(n: number): string {
  const first = n >>> 24;
  return first < 128 ? 'A' : first < 192 ? 'B' : first < 224 ? 'C' : first < 240 ? 'D (multicast)' : 'E (reserved)';
}

export const networkTools = [
  defineTool({
    name: 'ipv4_subnet',
    title: 'IPv4 subnet calculator',
    description:
      'Calculate network, broadcast, host range, mask and wildcard for an IPv4 CIDR (e.g. 192.168.1.10/24 or 10.0.0.0 255.255.0.0). Optionally test whether addresses fall inside it.',
    itToolsPath: '/ipv4-subnet-calculator',
    input: {
      cidr: z.string().describe('"a.b.c.d/nn", "a.b.c.d nn.nn.nn.nn" or a bare address (treated as /32)'),
      contains: z.array(z.string()).optional().describe('Addresses to test for membership'),
    },
    run: ({ cidr, contains }) => {
      const m = cidr.trim().split(/[\s/]+/);
      const addr = ipToInt(m[0]);
      let prefix = 32;
      if (m[1] !== undefined) prefix = m[1].includes('.') ? maskToPrefix(m[1]) : Number(m[1]);
      if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) fail('Prefix must be 0 to 32');
      const size = 2 ** (32 - prefix);
      const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
      const network = (addr & mask) >>> 0;
      const broadcast = network + size - 1;
      const usable = prefix >= 31 ? size : size - 2;
      const first = prefix >= 31 ? network : network + 1;
      const last = prefix >= 31 ? broadcast : broadcast - 1;
      const result: Record<string, unknown> = {
        input: cidr,
        address: intToIp(addr),
        cidr: `${intToIp(network)}/${prefix}`,
        prefix,
        netmask: intToIp(mask),
        wildcard: intToIp(~mask >>> 0),
        network: intToIp(network),
        broadcast: prefix >= 31 ? null : intToIp(broadcast),
        firstHost: intToIp(first),
        lastHost: intToIp(last),
        totalAddresses: size,
        usableHosts: usable,
        class: ipClass(network),
        type: classify(addr),
        binaryMask: mask.toString(2).padStart(32, '0').replace(/(.{8})(?!$)/g, '$1.'),
      };
      if (contains?.length) {
        result.contains = Object.fromEntries(
          contains.map((ip) => {
            const n = ipToInt(ip);
            return [ip, n >= network && n <= broadcast];
          }),
        );
      }
      return result;
    },
  }),

  defineTool({
    name: 'ipv4_convert',
    title: 'IPv4 address converter',
    description: 'Show an IPv4 address as decimal, hex, binary, octal and IPv4-mapped IPv6. Accepts dotted or integer form.',
    itToolsPath: '/ipv4-address-converter',
    input: { address: z.string().describe('e.g. "192.168.1.1" or "3232235777"') },
    run: ({ address }) => {
      const a = address.trim();
      const n = /^\d+$/.test(a) ? Number(a) : ipToInt(a);
      if (n > 0xffffffff) fail('Integer is larger than 32 bits');
      const hex = n.toString(16).padStart(8, '0');
      return {
        dotted: intToIp(n),
        decimal: n,
        hexadecimal: `0x${hex}`,
        binary: n.toString(2).padStart(32, '0').replace(/(.{8})(?!$)/g, '$1.'),
        octal: `0${n.toString(8)}`,
        ipv6Mapped: `::ffff:${hex.slice(0, 4)}:${hex.slice(4)}`,
        type: classify(n),
      };
    },
  }),

  defineTool({
    name: 'url_parse',
    title: 'URL parser',
    description: 'Split a URL into protocol, credentials, host, port, path, query parameters and fragment.',
    itToolsPath: '/url-parser',
    input: { url: z.string() },
    run: ({ url }) => {
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        fail('Not a valid absolute URL');
      }
      const params: Record<string, string | string[]> = {};
      for (const [k, v] of u.searchParams) {
        const cur = params[k];
        params[k] = cur === undefined ? v : Array.isArray(cur) ? [...cur, v] : [cur, v];
      }
      return {
        href: u.href, protocol: u.protocol, username: u.username, password: u.password, hostname: u.hostname,
        port: u.port, origin: u.origin, pathname: u.pathname, search: u.search, hash: u.hash, params,
      };
    },
  }),

  defineTool({
    name: 'http_status',
    title: 'HTTP status codes',
    description: 'Look up an HTTP status code, or search status codes by text (e.g. "teapot", "redirect", "5").',
    itToolsPath: '/http-status-codes',
    input: { query: z.string().describe('A code such as "418", a class such as "4", or words') },
    run: ({ query }) => {
      const q = query.trim().toLowerCase();
      const all = Object.entries(http.STATUS_CODES).map(([code, text]) => ({
        code: Number(code),
        text: text ?? '',
        class: ['', 'Informational', 'Success', 'Redirection', 'Client error', 'Server error'][Number(code[0])] ?? '',
      }));
      const matches = /^\d{3}$/.test(q)
        ? all.filter((s) => String(s.code) === q)
        : /^\dxx$|^\d$/.test(q)
          ? all.filter((s) => String(s.code)[0] === q[0])
          : all.filter((s) => `${s.code} ${s.text} ${s.class}`.toLowerCase().includes(q));
      return { matches };
    },
  }),

  defineTool({
    name: 'user_agent_parse',
    title: 'User-agent parser',
    description: 'Identify browser, engine, OS, device and CPU from a User-Agent string.',
    itToolsPath: '/user-agent-parser',
    input: { userAgent: z.string() },
    run: ({ userAgent }) => {
      const r = new UAParser(userAgent).getResult();
      return { browser: r.browser, engine: r.engine, os: r.os, device: r.device, cpu: r.cpu };
    },
  }),

  defineTool({
    name: 'mac_address_format',
    title: 'MAC address formatter',
    description: 'Normalise a MAC address and show it in colon, hyphen, Cisco-dot and bare forms, plus its unicast/multicast and local/universal bits.',
    itToolsPath: '/mac-address-converter',
    input: { mac: z.string() },
    run: ({ mac }) => {
      const hex = mac.replace(/[^0-9a-f]/gi, '').toLowerCase();
      if (hex.length !== 12) fail('A MAC address has 12 hex digits');
      const o = hex.match(/../g)!;
      const first = parseInt(o[0], 16);
      return {
        colon: o.join(':'),
        hyphen: o.join('-').toUpperCase(),
        cisco: hex.match(/..../g)!.join('.'),
        bare: hex,
        oui: o.slice(0, 3).join(':').toUpperCase(),
        multicast: Boolean(first & 1),
        locallyAdministered: Boolean(first & 2),
      };
    },
  }),
];
