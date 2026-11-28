import { HttpException } from '@nestjs/common';

/** Error with the old `{ error: message }` body (see ErrorsFilter). */
export const fail = (status: number, message: string) => new HttpException(message, status);

export const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.slice(0, max) : undefined);
export const trimmed = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
export const color = (v: unknown) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : v === null ? null : undefined);
export const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : v === null ? null : undefined);
export const tagList = (v: unknown) => Array.isArray(v)
  ? [...new Set(v.filter((t) => typeof t === 'string' && t.trim()).map((t: string) => t.trim().slice(0, 40)))].slice(0, 50) : undefined;
export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
export const now = () => new Date();

/** Only the fields that were sent; 400 when nothing was. */
export function changes<T extends Record<string, unknown>>(fields: T): Partial<T> {
  const set = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Partial<T>;
  if (!Object.keys(set).length) throw fail(400, 'Nothing to change');
  return set;
}
