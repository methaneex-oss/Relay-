import { validateExternalEndpointUrl } from './security';
import type { ProjectJobActionType } from './types';

export interface CronPreset {
  id: string;
  label: string;
  expr: string;
}

export const CRON_PRESETS: CronPreset[] = [
  { id: 'every_minute', label: 'Every minute', expr: '* * * * *' },
  { id: 'every_5_min', label: 'Every 5 minutes', expr: '*/5 * * * *' },
  { id: 'every_15_min', label: 'Every 15 minutes', expr: '*/15 * * * *' },
  { id: 'hourly', label: 'Every hour (00 min)', expr: '0 * * * *' },
  { id: 'daily_utc', label: 'Daily (00:00 UTC)', expr: '0 0 * * *' },
  { id: 'weekly_utc', label: 'Weekly (Mon 00:00 UTC)', expr: '0 0 * * 1' },
];

export interface ParsedCronSchedule {
  expr: string;
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  domWildcard: boolean;
  dowWildcard: boolean;
}

function parseCronField(
  token: string,
  minVal: number,
  maxVal: number,
  normalizeSevenToZero = false
): Set<number> {
  const values = new Set<number>();
  const parts = token.split(',').map((p) => p.trim());
  if (parts.length === 0 || parts.some((p) => !p)) {
    throw new Error(`Invalid cron field "${token}".`);
  }

  for (const part of parts) {
    const slashParts = part.split('/');
    if (slashParts.length > 2) {
      throw new Error(`Invalid cron step syntax "${part}".`);
    }
    const [rangeRaw, stepRaw] = slashParts;
    let step = 1;
    if (stepRaw !== undefined) {
      if (!/^\d+$/.test(stepRaw)) {
        throw new Error(`Invalid cron step "${stepRaw}".`);
      }
      step = Number.parseInt(stepRaw, 10);
      if (step <= 0 || step > maxVal + 1) {
        throw new Error(`Cron step "${step}" is out of range.`);
      }
    }

    let start = minVal;
    let end = maxVal;

    if (rangeRaw === '*') {
      start = minVal;
      end = maxVal;
    } else if (rangeRaw.includes('-')) {
      const bounds = rangeRaw.split('-');
      if (bounds.length !== 2 || !/^\d+$/.test(bounds[0]) || !/^\d+$/.test(bounds[1])) {
        throw new Error(`Invalid cron range "${rangeRaw}".`);
      }
      start = Number.parseInt(bounds[0], 10);
      end = Number.parseInt(bounds[1], 10);
      if (start < minVal || end > maxVal || start > end) {
        throw new Error(`Cron range "${rangeRaw}" must fall within ${minVal}-${maxVal}.`);
      }
    } else {
      if (!/^\d+$/.test(rangeRaw)) {
        throw new Error(`Invalid cron value "${rangeRaw}".`);
      }
      const exact = Number.parseInt(rangeRaw, 10);
      if (exact < minVal || exact > maxVal) {
        throw new Error(`Cron value "${exact}" must fall within ${minVal}-${maxVal}.`);
      }
      start = exact;
      end = stepRaw !== undefined ? maxVal : exact;
    }

    for (let v = start; v <= end; v += step) {
      values.add(normalizeSevenToZero && v === 7 ? 0 : v);
    }
  }

  if (values.size === 0) {
    throw new Error(`Cron field "${token}" matched zero valid numbers.`);
  }
  return values;
}

export function parseCronExpression(rawExpr: string): { ok: true; schedule: ParsedCronSchedule } | { ok: false; error: string } {
  const normalized = String(rawExpr || '').trim().replace(/\s+/g, ' ');
  if (!normalized) {
    return { ok: false, error: 'Cron expression is required (5 fields: min hour day month weekday).' };
  }
  const fields = normalized.split(' ');
  if (fields.length !== 5) {
    return { ok: false, error: 'Cron expression must have exactly 5 fields: minute hour day-of-month month day-of-week.' };
  }

  try {
    const [minTok, hourTok, domTok, monTok, dowTok] = fields;
    const minutes = parseCronField(minTok, 0, 59);
    const hours = parseCronField(hourTok, 0, 23);
    const daysOfMonth = parseCronField(domTok, 1, 31);
    const months = parseCronField(monTok, 1, 12);
    const daysOfWeek = parseCronField(dowTok, 0, 7, true);
    return {
      ok: true,
      schedule: {
        expr: normalized,
        minutes,
        hours,
        daysOfMonth,
        months,
        daysOfWeek,
        domWildcard: domTok === '*',
        dowWildcard: dowTok === '*',
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid cron expression.' };
  }
}

export function cronMatchesUtcDate(schedule: ParsedCronSchedule, date: Date): boolean {
  const min = date.getUTCMinutes();
  const hour = date.getUTCHours();
  const dom = date.getUTCDate();
  const month = date.getUTCMonth() + 1;
  const dow = date.getUTCDay();

  if (!schedule.minutes.has(min)) return false;
  if (!schedule.hours.has(hour)) return false;
  if (!schedule.months.has(month)) return false;

  if (schedule.domWildcard && schedule.dowWildcard) {
    return true;
  }
  if (schedule.domWildcard) {
    return schedule.daysOfWeek.has(dow);
  }
  if (schedule.dowWildcard) {
    return schedule.daysOfMonth.has(dom);
  }
  // Standard Vixie cron: if both DOM and DOW are restricted, match either
  return schedule.daysOfMonth.has(dom) || schedule.daysOfWeek.has(dow);
}

export function computeNextCronRun(rawExpr: string, fromDate: Date = new Date()): string | null {
  const parsed = parseCronExpression(rawExpr);
  if (!parsed.ok) return null;

  // Start strictly on the next whole UTC minute boundary
  const cursorMs = Math.floor(fromDate.getTime() / 60000) * 60000 + 60000;
  // Look ahead up to 366 days (in minutes? optimize day skips for speed when needed)
  const maxMinutes = 366 * 24 * 60;
  for (let i = 0; i < maxMinutes; i++) {
    const candidate = new Date(cursorMs + i * 60000);
    // Quick month/day skip optimization when neither DOM nor DOW matches on this UTC day
    if (candidate.getUTCHours() === 0 && candidate.getUTCMinutes() === 0) {
      const m = candidate.getUTCMonth() + 1;
      const dom = candidate.getUTCDate();
      const dow = candidate.getUTCDay();
      const dayMatches =
        parsed.schedule.domWildcard && parsed.schedule.dowWildcard
          ? true
          : parsed.schedule.domWildcard
          ? parsed.schedule.daysOfWeek.has(dow)
          : parsed.schedule.dowWildcard
          ? parsed.schedule.daysOfMonth.has(dom)
          : parsed.schedule.daysOfMonth.has(dom) || parsed.schedule.daysOfWeek.has(dow);
      if (!parsed.schedule.months.has(m) || !dayMatches) {
        i += 24 * 60 - 1;
        continue;
      }
    }
    if (cronMatchesUtcDate(parsed.schedule, candidate)) {
      return candidate.toISOString();
    }
  }
  return null;
}

export interface JobValidationInput {
  name?: string;
  cronExpr?: string;
  actionType?: ProjectJobActionType;
  actionConfig?: {
    command?: string;
    path?: string;
    method?: string;
    url?: string;
    body?: string;
  };
}

export function validateProjectJobInput(input: JobValidationInput):
  | {
      ok: true;
      name: string;
      cronExpr: string;
      actionType: ProjectJobActionType;
      actionConfig: { command?: string; path?: string; method?: string; url?: string; body?: string };
      nextRunAt: string;
    }
  | { ok: false; error: string } {
  const name = String(input.name || '').trim();
  if (!name || name.length > 100) {
    return { ok: false, error: 'Job name is required (max 100 characters).' };
  }

  const cronCheck = parseCronExpression(input.cronExpr || '');
  if (!cronCheck.ok) {
    return { ok: false, error: cronCheck.error };
  }

  const nextRunAt = computeNextCronRun(cronCheck.schedule.expr);
  if (!nextRunAt) {
    return { ok: false, error: 'Cron schedule did not produce a valid future trigger within 366 days.' };
  }

  const actionType = input.actionType;
  const cfg = input.actionConfig || {};

  if (actionType === 'sandbox_command') {
    const cmd = String(cfg.command || '').trim();
    if (!cmd || cmd.length > 500) {
      return { ok: false, error: 'Sandbox worker command is required (max 500 characters).' };
    }
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(cmd)) {
      return { ok: false, error: 'Command contains disallowed control characters.' };
    }
    return {
      ok: true,
      name,
      cronExpr: cronCheck.schedule.expr,
      actionType,
      actionConfig: { command: cmd },
      nextRunAt,
    };
  }

  if (actionType === 'hosted_http') {
    const rawPath = String(cfg.path || '/').trim();
    if (!rawPath.startsWith('/') || rawPath.startsWith('//') || rawPath.includes('..') || rawPath.length > 300) {
      return { ok: false, error: 'Hosted HTTP worker path must start with "/" and avoid protocol-relative or traversal segments.' };
    }
    const method = String(cfg.method || 'POST').trim().toUpperCase();
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      return { ok: false, error: 'Hosted HTTP worker method must be GET, POST, PUT, PATCH, or DELETE.' };
    }
    const body = cfg.body !== undefined ? String(cfg.body).slice(0, 8000) : undefined;
    return {
      ok: true,
      name,
      cronExpr: cronCheck.schedule.expr,
      actionType,
      actionConfig: { path: rawPath, method, ...(body ? { body } : {}) },
      nextRunAt,
    };
  }

  if (actionType === 'external_webhook') {
    const urlCheck = validateExternalEndpointUrl(String(cfg.url || ''));
    if (!urlCheck.ok) {
      return { ok: false, error: urlCheck.error };
    }
    const method = String(cfg.method || 'POST').trim().toUpperCase();
    if (!['GET', 'POST', 'PUT', 'PATCH'].includes(method)) {
      return { ok: false, error: 'External webhook method must be GET, POST, PUT, or PATCH.' };
    }
    const body = cfg.body !== undefined ? String(cfg.body).slice(0, 8000) : undefined;
    return {
      ok: true,
      name,
      cronExpr: cronCheck.schedule.expr,
      actionType,
      actionConfig: { url: urlCheck.url.toString(), method, ...(body ? { body } : {}) },
      nextRunAt,
    };
  }

  return { ok: false, error: 'Action type must be sandbox_command, hosted_http, or external_webhook.' };
}
