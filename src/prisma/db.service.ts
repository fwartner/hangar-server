import { Global, Injectable, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../generated/prisma/client';
import { config } from '../config';
import { Events } from '../events';

export type Tx = Prisma.TransactionClient;
export type Db = PrismaClient | Tx;

const taken = new WeakMap<object, number>();

/**
 * Next sync sequence number; every write that clients must see takes one, inside the same transaction as the write.
 * The `meta.seq` row lock serializes writers until commit, so a committed seq N means every change up to N is visible.
 */
export async function nextSeq(tx: Tx): Promise<number> {
  const [row] = await tx.$queryRaw<{ v: string }[]>`UPDATE meta SET v = (v::bigint + 1)::text, updated_at = now() WHERE k = 'seq' RETURNING v`;
  const seq = Number(row.v);
  taken.set(tx, Math.max(taken.get(tx) ?? 0, seq));
  return seq;
}

export async function currentSeq(db: Db): Promise<number> {
  const row = await db.meta.findUnique({ where: { k: 'seq' } });
  return Number(row?.v ?? 0);
}

/** Who can see a shoot changed: clients with an older cursor get a full copy instead of a delta. */
export async function accessChanged(tx: Tx) {
  const v = String(await nextSeq(tx));
  await tx.meta.upsert({ where: { k: 'access_seq' }, create: { k: 'access_seq', v }, update: { v } });
}

export async function tombstone(tx: Tx, entity: string, entityId: string) {
  await tx.tombstone.create({ data: { seq: await nextSeq(tx), entity, entityId } });
}

@Injectable()
export class DbService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(private readonly events: EventEmitter2) {
    super({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) });
  }

  /** Postgres may start after us (compose, reboots): wait for it instead of exiting. Others await `ready()` too. */
  private waiting?: Promise<void>;
  ready() { return this.waiting ??= this.waitForDb(); }
  onModuleInit() { return this.ready(); }

  private async waitForDb() {
    for (let attempt = 1; ; attempt++) {
      try { await this.$queryRaw`SELECT 1`; return; } catch (e: any) {
        const wait = Math.min(attempt, 10);
        console.warn(`Database not reachable (${e?.code ?? e?.message ?? e}), retrying in ${wait}s`);
        await new Promise((r) => setTimeout(r, wait * 1000));
      }
    }
  }

  onModuleDestroy() { return this.$disconnect(); }

  /** Run writes in one transaction; listeners hear about the newest seq once it is committed. */
  async tx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    let seq = 0;
    const out = await this.$transaction(async (tx) => {
      const r = await fn(tx);
      seq = taken.get(tx) ?? 0;
      return r;
    }, { timeout: 20_000 });
    if (seq) this.events.emit(Events.seq, seq);
    return out;
  }
}

@Global()
@Module({ providers: [DbService], exports: [DbService] })
export class DbModule {}
