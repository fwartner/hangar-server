import { Global, HttpException, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Prisma } from '../generated/prisma/client';
import { fail } from '../common/util';
import { config } from '../config';
import { Events } from '../events';
import { DbService } from '../prisma/db.service';
import { type Key, KEYS, type Stored, type Value, def, describe, effective, fromEnv, isKey, validate } from './registry';
import { decrypt, encrypt, secretKey } from './secrets';

/**
 * The one place the rest of the server reads settings from. Values are cached in memory and reloaded after every
 * change, which also emits `settings.changed` { keys, userId }.
 * ponytail: one server process; with several, reload on a Postgres NOTIFY instead of only locally.
 */
@Injectable()
export class SettingsService implements OnModuleInit {
  private readonly env = new Map<Key, unknown>();
  private rows = new Map<Key, Stored>();
  private readonly key: Buffer;
  /** Seal and open other secrets (e.g. two-factor keys) with the same server key as secret settings. */
  seal(plain: string) { return encrypt(this.key, plain); }
  unseal(sealed: string) { return decrypt(this.key, sealed); }

  constructor(private readonly db: DbService, private readonly events: EventEmitter2) {
    for (const k of KEYS) { const v = fromEnv(k); if (v !== undefined) this.env.set(k, v); }
    this.key = secretKey(config.data);
  }

  async onModuleInit() { await this.db.ready(); await this.reload(); }

  private async reload() {
    const rows = new Map<Key, Stored>();
    for (const r of await this.db.setting.findMany()) {
      if (!isKey(r.key)) continue; // a setting an older/newer version knew about
      let value: unknown = r.value;
      if (def(r.key).secret) {
        try { value = decrypt(this.key, (r.value as { enc: string }).enc); } catch {
          console.warn(`Setting ${r.key} cannot be decrypted (HANGAR_SECRET_KEY or secret.key changed); enter it again.`);
          continue;
        }
      }
      rows.set(r.key, { value, updatedAt: r.updatedAt, updatedBy: r.updatedBy });
    }
    this.rows = rows;
  }

  /** Password policy check for accounts and share links; throws the 400 the API reports. */
  checkPassword(pw: string) {
    const min = this.get('security.passwordMinLength');
    if (pw.length < min) throw fail(400, `Passwords need at least ${min} characters`);
  }

  get<K extends Key>(k: K): Value<K> { return effective(k, this.env, this.rows).value as Value<K>; }
  locked(k: Key) { return this.env.has(k); }
  list() { return describe(this.env, this.rows); }

  /**
   * Partial update; `null` (or "" for a secret) resets a key to its default. Validates everything first and fails
   * with 400 `{ error, errors: { key: message } }` without writing anything. Hidden (setup) keys only with `internal`.
   */
  async update(patch: Record<string, unknown>, userId: string | null, internal = false) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw fail(400, 'Send an object of settings');
    const errors: Record<string, string> = {}, writes: [Key, unknown][] = [];
    for (const [k, v] of Object.entries(patch)) {
      if (!isKey(k) || (def(k).hidden && !internal)) { errors[k] = 'Unknown setting'; continue; }
      const d = def(k);
      if (this.env.has(k)) { errors[k] = `Set by environment (${d.env})`; continue; }
      if (v === null || (d.secret && v === '')) { writes.push([k, null]); continue; }
      const r = validate(d, v);
      if ('error' in r) errors[k] = r.error; else writes.push([k, r.value]);
    }
    if (Object.keys(errors).length) throw new HttpException({ message: 'Some settings are not valid', errors }, 400);
    if (!writes.length) throw fail(400, 'Nothing to change');
    await this.db.$transaction(writes.map(([key, v]) => {
      if (v === null) return this.db.setting.deleteMany({ where: { key } });
      const value = def(key).secret ? { enc: encrypt(this.key, String(v)) } : v as Prisma.InputJsonValue;
      return this.db.setting.upsert({ where: { key }, create: { key, value, updatedBy: userId }, update: { value, updatedBy: userId } });
    }));
    await this.reload();
    this.events.emit(Events.settingsChanged, { keys: writes.map(([k]) => k), userId });
  }
}

@Global()
@Module({ providers: [SettingsService], exports: [SettingsService] })
export class SettingsModule {}
