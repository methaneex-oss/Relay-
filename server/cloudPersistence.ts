import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { eq } from 'drizzle-orm';
import { Pool } from 'pg';
import { db as pgDb, isCloudSqlConfigured } from '../src/db/index.ts';
import { cloudBlobs, cloudSnapshots } from '../src/db/schema.ts';
import { BLOBS_DIR, DATA_DIR, getDb } from './db';
import { redactSecrets } from '../src/core/security';
import type { CloudPersistenceStatus } from '../src/core/types';

let persistPool: Pool | null = null;
let debouncedSyncTimer: NodeJS.Timeout | null = null;
let syncInFlight: Promise<{ ok: boolean; snapshotBytes: number; syncedBlobs: number; error?: string }> | null = null;
let lastSyncedAt: string | null = null;
let lastHydratedAt: string | null = null;
let lastError: string | null = null;
let lastSnapshotBytes: number | null = null;
let lastBlobCount: number | null = null;

function getPersistDatabaseUrl(): string {
  return String(process.env.RELAY_PERSIST_DATABASE_URL || '').trim();
}

function getFallbackPool(): Pool | null {
  const connStr = getPersistDatabaseUrl();
  if (!connStr) return null;
  if (!persistPool) {
    const needsSsl = !/sslmode=disable/i.test(connStr) && !/127\.0\.0\.1|localhost/.test(connStr);
    persistPool = new Pool({
      connectionString: connStr,
      max: 3,
      connectionTimeoutMillis: 8000,
      idleTimeoutMillis: 30000,
      ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    });
  }
  return persistPool;
}

function hasAnyCloudDatabase(): boolean {
  return isCloudSqlConfigured() || Boolean(getPersistDatabaseUrl());
}

async function ensureFallbackCloudTables(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS relay_cloud_snapshots (
      id TEXT PRIMARY KEY,
      db_b64 TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS relay_cloud_blobs (
      digest TEXT PRIMARY KEY,
      content_b64 TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

function hasExistingLocalUsers(dbPath: string): boolean {
  if (!fs.existsSync(dbPath)) return false;
  try {
    const probe = new DatabaseSync(dbPath, { readOnly: true, timeout: 1000 });
    try {
      const row = probe.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number } | undefined;
      return (row?.cnt ?? 0) > 0;
    } finally {
      probe.close();
    }
  } catch {
    return false;
  }
}

/**
 * Hydrates data/uab.db and data/blobs/* from Cloud SQL PostgreSQL on cold boot
 * if local container disk was wiped or contains no workspace users yet.
 * Executes a single lazy read with zero reconnect or polling loops.
 */
export async function hydrateFromCloudPersistenceOnStartup(): Promise<{ hydrated: boolean; blobsRestored: number }> {
  if (!hasAnyCloudDatabase()) return { hydrated: false, blobsRestored: 0 };

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(BLOBS_DIR, { recursive: true });
  const dbPath = path.join(DATA_DIR, 'uab.db');

  try {
    if (isCloudSqlConfigured()) {
      if (hasExistingLocalUsers(dbPath)) {
        const meta = await pgDb
          .select({ sizeBytes: cloudSnapshots.sizeBytes, updatedAt: cloudSnapshots.updatedAt })
          .from(cloudSnapshots)
          .where(eq(cloudSnapshots.id, 'primary'));
        if (meta[0]) {
          lastSnapshotBytes = Number(meta[0].sizeBytes);
          lastSyncedAt = new Date(meta[0].updatedAt).toISOString();
        }
        return { hydrated: false, blobsRestored: 0 };
      }

      const snap = await pgDb
        .select({ dbB64: cloudSnapshots.dbB64, sizeBytes: cloudSnapshots.sizeBytes, updatedAt: cloudSnapshots.updatedAt })
        .from(cloudSnapshots)
        .where(eq(cloudSnapshots.id, 'primary'));

      if (!snap[0]?.dbB64) {
        return { hydrated: false, blobsRestored: 0 };
      }

      const dbBuf = Buffer.from(String(snap[0].dbB64), 'base64');
      fs.rmSync(`${dbPath}-wal`, { force: true });
      fs.rmSync(`${dbPath}-shm`, { force: true });
      const tmpPath = `${dbPath}.hydrating`;
      fs.writeFileSync(tmpPath, dbBuf);
      fs.renameSync(tmpPath, dbPath);

      const blobRows = await pgDb
        .select({ digest: cloudBlobs.digest, contentB64: cloudBlobs.contentB64 })
        .from(cloudBlobs);
      let blobsRestored = 0;
      for (const row of blobRows) {
        const digest = String(row.digest || '').trim();
        if (!/^[a-f0-9]{16,128}$/i.test(digest)) continue;
        const target = path.join(BLOBS_DIR, digest);
        if (!fs.existsSync(target)) {
          fs.writeFileSync(target, Buffer.from(String(row.contentB64), 'base64'));
          blobsRestored += 1;
        }
      }

      lastHydratedAt = new Date().toISOString();
      lastSyncedAt = new Date(snap[0].updatedAt).toISOString();
      lastSnapshotBytes = Number(snap[0].sizeBytes || dbBuf.length);
      lastBlobCount = blobRows.length;
      lastError = null;
      console.log(
        `[cloud-persist] Hydrated workspace database (${Math.round(dbBuf.length / 1024)} KB) and ${blobsRestored} missing blob(s) from Cloud SQL.`
      );
      return { hydrated: true, blobsRestored };
    }

    const pool = getFallbackPool();
    if (!pool) return { hydrated: false, blobsRestored: 0 };
    await ensureFallbackCloudTables(pool);
    if (hasExistingLocalUsers(dbPath)) {
      const meta = await pool.query('SELECT size_bytes, updated_at FROM relay_cloud_snapshots WHERE id = $1', ['primary']);
      if (meta.rows[0]) {
        lastSnapshotBytes = Number(meta.rows[0].size_bytes);
        lastSyncedAt = new Date(meta.rows[0].updated_at).toISOString();
      }
      return { hydrated: false, blobsRestored: 0 };
    }

    const snap = await pool.query('SELECT db_b64, size_bytes, updated_at FROM relay_cloud_snapshots WHERE id = $1', [
      'primary',
    ]);
    if (!snap.rows[0]?.db_b64) {
      return { hydrated: false, blobsRestored: 0 };
    }

    const dbBuf = Buffer.from(String(snap.rows[0].db_b64), 'base64');
    fs.rmSync(`${dbPath}-wal`, { force: true });
    fs.rmSync(`${dbPath}-shm`, { force: true });
    const tmpPath = `${dbPath}.hydrating`;
    fs.writeFileSync(tmpPath, dbBuf);
    fs.renameSync(tmpPath, dbPath);

    const blobRes = await pool.query('SELECT digest, content_b64 FROM relay_cloud_blobs');
    let blobsRestored = 0;
    for (const row of blobRes.rows) {
      const digest = String(row.digest || '').trim();
      if (!/^[a-f0-9]{16,128}$/i.test(digest)) continue;
      const target = path.join(BLOBS_DIR, digest);
      if (!fs.existsSync(target)) {
        fs.writeFileSync(target, Buffer.from(String(row.content_b64), 'base64'));
        blobsRestored += 1;
      }
    }

    lastHydratedAt = new Date().toISOString();
    lastSyncedAt = new Date(snap.rows[0].updated_at).toISOString();
    lastSnapshotBytes = Number(snap.rows[0].size_bytes || dbBuf.length);
    lastBlobCount = blobRes.rows.length;
    lastError = null;
    console.log(
      `[cloud-persist] Hydrated workspace database (${Math.round(dbBuf.length / 1024)} KB) and ${blobsRestored} missing blob(s) from PostgreSQL.`
    );
    return { hydrated: true, blobsRestored };
  } catch (err) {
    lastError = redactSecrets(err instanceof Error ? err.message : String(err));
    console.warn(`[cloud-persist] Startup hydration skipped/failed: ${lastError}`);
    return { hydrated: false, blobsRestored: 0 };
  }
}

export async function syncToCloudPersistenceNow(): Promise<{
  ok: boolean;
  snapshotBytes: number;
  syncedBlobs: number;
  error?: string;
}> {
  if (!hasAnyCloudDatabase()) {
    return { ok: false, snapshotBytes: 0, syncedBlobs: 0, error: 'Cloud SQL database is not configured.' };
  }

  if (syncInFlight) {
    return syncInFlight;
  }

  const runSync = async (): Promise<{
    ok: boolean;
    snapshotBytes: number;
    syncedBlobs: number;
    error?: string;
  }> => {
    try {
      const db = getDb();
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');

      const dbPath = path.join(DATA_DIR, 'uab.db');
      const copyPath = path.join(DATA_DIR, 'uab.snapshot.tmp');
      fs.copyFileSync(dbPath, copyPath);
      const dbBuf = fs.readFileSync(copyPath);
      fs.rmSync(copyPath, { force: true });

      if (isCloudSqlConfigured()) {
        await pgDb
          .insert(cloudSnapshots)
          .values({
            id: 'primary',
            dbB64: dbBuf.toString('base64'),
            sizeBytes: dbBuf.length,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: cloudSnapshots.id,
            set: {
              dbB64: dbBuf.toString('base64'),
              sizeBytes: dbBuf.length,
              updatedAt: new Date(),
            },
          });

        const existingRows = await pgDb.select({ digest: cloudBlobs.digest }).from(cloudBlobs);
        const existingSet = new Set<string>(existingRows.map((r) => String(r.digest)));
        let syncedBlobs = 0;

        if (fs.existsSync(BLOBS_DIR)) {
          const files = fs.readdirSync(BLOBS_DIR);
          for (const name of files) {
            if (!/^[a-f0-9]{16,128}$/i.test(name)) continue;
            if (existingSet.has(name)) continue;
            const full = path.join(BLOBS_DIR, name);
            const st = fs.statSync(full);
            if (!st.isFile() || st.size > 20 * 1024 * 1024) continue;
            const buf = fs.readFileSync(full);
            await pgDb
              .insert(cloudBlobs)
              .values({
                digest: name,
                contentB64: buf.toString('base64'),
                sizeBytes: buf.length,
                updatedAt: new Date(),
              })
              .onConflictDoNothing({ target: cloudBlobs.digest });
            syncedBlobs += 1;
          }
          lastBlobCount = existingSet.size + syncedBlobs;
        }

        lastSyncedAt = new Date().toISOString();
        lastSnapshotBytes = dbBuf.length;
        lastError = null;
        return { ok: true, snapshotBytes: dbBuf.length, syncedBlobs };
      }

      const pool = getFallbackPool();
      if (!pool) {
        return { ok: false, snapshotBytes: 0, syncedBlobs: 0, error: 'Database pool is not configured.' };
      }
      await ensureFallbackCloudTables(pool);
      await pool.query(
        `
          INSERT INTO relay_cloud_snapshots (id, db_b64, size_bytes, updated_at)
          VALUES ('primary', $1, $2, NOW())
          ON CONFLICT (id) DO UPDATE SET
            db_b64 = EXCLUDED.db_b64,
            size_bytes = EXCLUDED.size_bytes,
            updated_at = NOW()
        `,
        [dbBuf.toString('base64'), dbBuf.length]
      );

      const existingDigestsRes = await pool.query('SELECT digest FROM relay_cloud_blobs');
      const existingSet = new Set<string>(existingDigestsRes.rows.map((r) => String(r.digest)));
      let syncedBlobs = 0;

      if (fs.existsSync(BLOBS_DIR)) {
        const files = fs.readdirSync(BLOBS_DIR);
        for (const name of files) {
          if (!/^[a-f0-9]{16,128}$/i.test(name)) continue;
          if (existingSet.has(name)) continue;
          const full = path.join(BLOBS_DIR, name);
          const st = fs.statSync(full);
          if (!st.isFile() || st.size > 20 * 1024 * 1024) continue;
          const buf = fs.readFileSync(full);
          await pool.query(
            `
              INSERT INTO relay_cloud_blobs (digest, content_b64, size_bytes, updated_at)
              VALUES ($1, $2, $3, NOW())
              ON CONFLICT (digest) DO NOTHING
            `,
            [name, buf.toString('base64'), buf.length]
          );
          syncedBlobs += 1;
        }
        lastBlobCount = existingSet.size + syncedBlobs;
      }

      lastSyncedAt = new Date().toISOString();
      lastSnapshotBytes = dbBuf.length;
      lastError = null;
      return { ok: true, snapshotBytes: dbBuf.length, syncedBlobs };
    } catch (err) {
      lastError = redactSecrets(err instanceof Error ? err.message : String(err));
      return { ok: false, snapshotBytes: 0, syncedBlobs: 0, error: lastError };
    }
  };

  syncInFlight = runSync().finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}

/**
 * Schedules a debounced persistence snapshot after write operations without
 * creating background polling loops that prevent Cloud SQL scale-to-zero.
 */
export function scheduleCloudPersistenceSync(delayMs = 2000): void {
  if (!hasAnyCloudDatabase()) return;
  if (debouncedSyncTimer) {
    clearTimeout(debouncedSyncTimer);
  }
  debouncedSyncTimer = setTimeout(() => {
    debouncedSyncTimer = null;
    void syncToCloudPersistenceNow();
  }, delayMs);
  debouncedSyncTimer.unref?.();
}

export function startCloudPersistenceSyncLoop(): void {
  if (!hasAnyCloudDatabase()) return;
  const onExit = () => {
    if (debouncedSyncTimer) {
      clearTimeout(debouncedSyncTimer);
      debouncedSyncTimer = null;
    }
    void persistPool?.end().catch(() => {});
  };
  process.once('SIGTERM', onExit);
  process.once('SIGINT', onExit);
}

export async function getCloudPersistenceStatus(): Promise<CloudPersistenceStatus> {
  const configured = hasAnyCloudDatabase();
  if (!configured) {
    return {
      configured: false,
      driver: 'local_disk_only',
      lastSyncedAt: null,
      lastHydratedAt: null,
      lastError: null,
      snapshotBytes: null,
      blobCount: null,
    };
  }

  if (isCloudSqlConfigured() && lastSnapshotBytes === null) {
    try {
      const snap = await pgDb
        .select({ sizeBytes: cloudSnapshots.sizeBytes, updatedAt: cloudSnapshots.updatedAt })
        .from(cloudSnapshots)
        .where(eq(cloudSnapshots.id, 'primary'));
      const blobRows = await pgDb.select({ digest: cloudBlobs.digest }).from(cloudBlobs);
      if (snap[0]) {
        lastSnapshotBytes = Number(snap[0].sizeBytes);
        lastSyncedAt = new Date(snap[0].updatedAt).toISOString();
      }
      lastBlobCount = blobRows.length;
    } catch (err) {
      lastError = redactSecrets(err instanceof Error ? err.message : String(err));
    }
  } else {
    const pool = getFallbackPool();
    if (pool && lastSnapshotBytes === null) {
      try {
        await ensureFallbackCloudTables(pool);
        const snap = await pool.query('SELECT size_bytes, updated_at FROM relay_cloud_snapshots WHERE id = $1', ['primary']);
        const cnt = await pool.query('SELECT COUNT(*) AS cnt FROM relay_cloud_blobs');
        if (snap.rows[0]) {
          lastSnapshotBytes = Number(snap.rows[0].size_bytes);
          lastSyncedAt = new Date(snap.rows[0].updated_at).toISOString();
        }
        lastBlobCount = Number(cnt.rows[0]?.cnt ?? 0);
      } catch (err) {
        lastError = redactSecrets(err instanceof Error ? err.message : String(err));
      }
    }
  }

  return {
    configured: true,
    driver: 'postgres',
    lastSyncedAt,
    lastHydratedAt,
    lastError,
    snapshotBytes: lastSnapshotBytes,
    blobCount: lastBlobCount,
  };
}
