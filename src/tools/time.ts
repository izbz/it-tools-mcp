import { CronExpressionParser } from 'cron-parser';
import cronstrue from 'cronstrue';
import { z } from 'zod';
import { defineTool, fail } from './registry.js';

function inZone(d: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      second: '2-digit', hour12: false, timeZoneName: 'shortOffset',
    }).format(d);
  } catch {
    fail(`Unknown time zone "${timeZone}"`);
  }
}

function relative(d: Date): string {
  const diff = (d.getTime() - Date.now()) / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1],
  ];
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  for (const [unit, secs] of units) if (Math.abs(diff) >= secs || unit === 'second') return rtf.format(Math.round(diff / secs), unit);
  return '';
}

export const timeTools = [
  defineTool({
    name: 'date_convert',
    title: 'Date / timestamp converter',
    description:
      'Convert a date between ISO 8601, Unix seconds, Unix milliseconds, RFC 2822/HTTP and a chosen time zone. Omit the value for "now".',
    itToolsPath: '/date-converter',
    input: {
      value: z.string().optional().describe('ISO date, Unix seconds or ms, or any Date-parsable string; default now'),
      timeZone: z.string().default('UTC').describe('IANA zone for the local rendering, e.g. "America/New_York"'),
    },
    run: ({ value, timeZone }) => {
      let d: Date;
      const v = value?.trim();
      if (!v) d = new Date();
      else if (/^-?\d+(\.\d+)?$/.test(v)) {
        const n = Number(v);
        d = new Date(Math.abs(n) < 1e11 ? n * 1000 : n);
      } else d = new Date(v);
      if (Number.isNaN(d.getTime())) fail(`Could not parse "${value}" as a date`);
      return {
        iso: d.toISOString(),
        unixSeconds: Math.floor(d.getTime() / 1000),
        unixMilliseconds: d.getTime(),
        utc: d.toUTCString(),
        timeZone,
        local: inZone(d, timeZone),
        relative: relative(d),
        dayOfWeek: d.toLocaleDateString('en-US', { weekday: 'long', timeZone }),
      };
    },
  }),

  defineTool({
    name: 'cron_describe',
    title: 'Crontab explainer',
    description: 'Explain a cron expression in plain English and list its next run times.',
    itToolsPath: '/crontab-generator',
    input: {
      expression: z.string().describe('5 or 6 field cron expression, e.g. "*/15 9-17 * * 1-5"'),
      count: z.number().int().min(1).max(50).default(5).describe('How many upcoming runs to list'),
      timeZone: z.string().default('UTC'),
    },
    run: ({ expression, count, timeZone }) => {
      let description: string;
      try {
        description = cronstrue.toString(expression, { use24HourTimeFormat: true, verbose: true });
      } catch (e) {
        fail(`Invalid cron expression: ${String(e)}`);
      }
      let next: string[];
      try {
        const it = CronExpressionParser.parse(expression, { tz: timeZone });
        next = Array.from({ length: count }, () => it.next().toISOString() ?? '');
      } catch (e) {
        fail(`Could not compute run times: ${(e as Error).message}`);
      }
      return { expression, description, timeZone, nextRuns: next };
    },
  }),
];
