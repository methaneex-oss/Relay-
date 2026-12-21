import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Client as PgClient } from 'pg';
import mysql from 'mysql2/promise';
import { decryptSecret, encryptSecret, newId } from './crypto';
import { getDb, getProjectSecretsMap, HOSTED_DIR, recordAudit } from './db';
import { provisionSandbox } from './runner';
import {
  assertAllowlistedIdentifier,
  buildEngineDeleteByKeyQuery,
  buildEngineSelectQuery,
  buildEngineUpdateByKeyQuery,
  buildSafeCreateTableSql,
  buildSafeDeleteQuery,
  buildSafeInsertQuery,
  buildSafeUpdateQuery,
  ensureUniqueDatabaseCandidates,
  isSqliteDatabaseFilename,
  quoteIdentifierForEngine,
  quoteSqliteIdentifier,
  validateExternalDatabaseUrl,
  validateSafeUserSqlQuery,
  type NewTableColumnSpec,
  type SqliteColumnMeta,
  type SqliteTableSummary,
} from '../src/core/databaseInspector';
import { redactSecrets, resolveSafePath } from '../src/core/security';
import type { ExternalDbEngine } from '../src/core/types';

export interface ProjectDatabaseCandidate {
  id: string;
  label: string;
  source: 'sandbox' | 'hosted' | 'external' | 'secret';
  engine: ExternalDbEngine;
  relPath: string;
  absPath?: string;
  connectionUrl?: string;
  sizeBytes: number;
}

function scanDirForSqliteFiles(
  baseDir: string,
  source: 'sandbox' | 'hosted',
  prefixLabel: string,
  scopeId?: string
): ProjectDatabaseCandidate[] {
  const results: ProjectDatabaseCandidate[] = [];
  if (!baseDir || !fs.existsSync(baseDir)) return results;

  const walk = (curr: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(curr, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (
        entry.name === 'node_modules' ||
        entry.name === '.git' ||
        entry.name === 'dist' ||
        entry.name === '__pycache__'
      ) {
        continue;
      }
      const full = path.join(curr, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(baseDir, full).replace(/\\/g, '/');
        if (isSqliteDatabaseFilename(rel)) {
          const safe = resolveSafePath(baseDir, rel);
          if (!safe.ok) continue;
          const st = fs.statSync(safe.fullPath);
          results.push({
            id: scopeId ? `${source}:${scopeId}:${rel}` : `${source}:${rel}`,
            label: `${rel} (${prefixLabel})`,
            source,
            engine: 'sqlite',
            relPath: rel,
            absPath: safe.fullPath,
            sizeBytes: st.size,
          });
        }
      }
    }
  };

  walk(baseDir);
  return results;
}

export function listProjectDatabaseCandidates(projectId: string, workspaceId: string): ProjectDatabaseCandidate[] {
  const db = getDb();
  const project = db
    .prepare('SELECT id, stack_profile_id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
    .get(projectId, workspaceId) as
    | { id: string; stack_profile_id: string; active_revision_id: string | null }
    | undefined;
  if (!project) throw new Error('Project not found.');

  const candidates: ProjectDatabaseCandidate[] = [];

  const sandboxes = db
    .prepare('SELECT id, workdir, branch_name FROM sandboxes WHERE project_id = ? ORDER BY updated_at DESC LIMIT 3')
    .all(projectId) as Array<{ id: string; workdir: string; branch_name: string }>;

  if (sandboxes.length === 0) {
    const sbx = provisionSandbox({
      projectId: project.id,
      workspaceId,
      runId: null,
      agentId: null,
      branchName: 'main',
      runtimeProfileId: project.stack_profile_id,
      baseRevisionId: project.active_revision_id,
    });
    candidates.push(...scanDirForSqliteFiles(sbx.workdir, 'sandbox', 'workspace', sbx.id));
  } else {
    const seenAbs = new Set<string>();
    const seenBranches = new Set<string>();
    for (const sbx of sandboxes) {
      const baseBranch = sbx.branch_name || 'workspace';
      const branchLabel = seenBranches.has(baseBranch)
        ? `${baseBranch} · ${sbx.id.slice(-6)}`
        : baseBranch;
      seenBranches.add(baseBranch);
      for (const found of scanDirForSqliteFiles(sbx.workdir, 'sandbox', branchLabel, sbx.id)) {
        if (found.absPath && !seenAbs.has(found.absPath)) {
          seenAbs.add(found.absPath);
          candidates.push(found);
        }
      }
    }
  }

  const hostedDir = path.join(HOSTED_DIR, project.id);
  for (const found of scanDirForSqliteFiles(hostedDir, 'hosted', 'live hosted')) {
    candidates.push(found);
  }

  // External connections explicitly added for this project
  const extRows = db
    .prepare(
      'SELECT id, label, engine, sanitized_label, encrypted_url, url_iv, url_tag FROM project_db_connections WHERE project_id = ? ORDER BY created_at DESC'
    )
    .all(project.id) as Array<{
    id: string;
    label: string;
    engine: string;
    sanitized_label: string;
    encrypted_url: string;
    url_iv: string;
    url_tag: string;
  }>;

  for (const row of extRows) {
    try {
      const decrypted = decryptSecret(row.encrypted_url, row.url_iv, row.url_tag);
      const check = validateExternalDatabaseUrl(decrypted);
      if (!check.ok) continue;
      candidates.push({
        id: `ext:${row.id}`,
        label: `${row.label} (${row.sanitized_label})`,
        source: 'external',
        engine: check.engine,
        relPath: row.sanitized_label,
        connectionUrl: check.normalizedUrl,
        sizeBytes: 0,
      });
    } catch {
      // ignore undecryptable row
    }
  }

  // Auto-discovered from Project Runtime Secrets (e.g. DATABASE_URL provisioned via Neon/Supabase)
  const secrets = getProjectSecretsMap(project.id);
  for (const [key, val] of Object.entries(secrets)) {
    const check = validateExternalDatabaseUrl(val);
    if (!check.ok) continue;
    candidates.push({
      id: `secret:${key}`,
      label: `${key} (${check.sanitizedLabel})`,
      source: 'secret',
      engine: check.engine,
      relPath: check.sanitizedLabel,
      connectionUrl: check.normalizedUrl,
      sizeBytes: 0,
    });
  }

  return ensureUniqueDatabaseCandidates(candidates);
}

export function addProjectExternalDbConnection(params: {
  projectId: string;
  workspaceId: string;
  userId: string;
  label: string;
  connectionUrl: string;
}) {
  const db = getDb();
  const project = db
    .prepare('SELECT id FROM projects WHERE id = ? AND workspace_id = ?')
    .get(params.projectId, params.workspaceId);
  if (!project) throw new Error('Project not found.');

  const urlCheck = validateExternalDatabaseUrl(params.connectionUrl);
  if (!urlCheck.ok) {
    throw new Error(urlCheck.error);
  }

  const cleanLabel = params.label.trim() || `${urlCheck.engine.toUpperCase()} Database`;
  if (cleanLabel.length > 80) {
    throw new Error('Connection label must be 80 characters or fewer.');
  }

  const id = newId('dbconn');
  const enc = encryptSecret(urlCheck.normalizedUrl);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO project_db_connections (
      id, project_id, label, engine, sanitized_label, encrypted_url, url_iv, url_tag, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    params.projectId,
    cleanLabel,
    urlCheck.engine,
    urlCheck.sanitizedLabel,
    enc.ciphertext,
    enc.iv,
    enc.tag,
    params.userId,
    now,
    now
  );

  recordAudit({
    workspaceId: params.workspaceId,
    actorId: params.userId,
    action: 'data.external_db_connected',
    targetType: 'project',
    targetId: params.projectId,
    metadata: { connId: id, engine: urlCheck.engine, sanitizedLabel: urlCheck.sanitizedLabel },
  });

  return {
    id: `ext:${id}`,
    label: `${cleanLabel} (${urlCheck.sanitizedLabel})`,
    engine: urlCheck.engine,
    sanitizedLabel: urlCheck.sanitizedLabel,
  };
}

export function deleteProjectExternalDbConnection(projectId: string, workspaceId: string, rawConnId: string): void {
  const db = getDb();
  const project = db.prepare('SELECT id FROM projects WHERE id = ? AND workspace_id = ?').get(projectId, workspaceId);
  if (!project) throw new Error('Project not found.');
  const cleanId = rawConnId.startsWith('ext:') ? rawConnId.slice(4) : rawConnId;
  db.prepare('DELETE FROM project_db_connections WHERE id = ? AND project_id = ?').run(cleanId, projectId);
}

function matchCandidate(candidates: ProjectDatabaseCandidate[], dbId?: string): ProjectDatabaseCandidate | undefined {
  if (!dbId) return candidates[0];
  return (
    candidates.find((c) => c.id === dbId) ??
    (dbId.startsWith('sandbox:')
      ? candidates.find((c) => c.source === 'sandbox' && `sandbox:${c.relPath}` === dbId)
      : undefined)
  );
}

function resolveCandidateById(projectId: string, workspaceId: string, dbId?: string): ProjectDatabaseCandidate {
  const candidates = listProjectDatabaseCandidates(projectId, workspaceId);
  if (candidates.length === 0) {
    throw new Error(
      'No database found in this project yet. Create a table, start Preview, or connect PostgreSQL / MySQL.'
    );
  }
  if (!dbId) return candidates[0];
  const matched = matchCandidate(candidates, dbId);
  if (!matched) {
    throw new Error('Requested database connection does not belong to this project.');
  }
  return matched;
}

function openProjectDb(absPath: string): DatabaseSync {
  return new DatabaseSync(absPath, { timeout: 2000 });
}

async function withPgClient<T>(rawUrl: string, fn: (client: PgClient) => Promise<T>): Promise<T> {
  const check = validateExternalDatabaseUrl(rawUrl);
  if (!check.ok || check.engine !== 'postgres') {
    throw new Error(check.ok ? 'Expected a PostgreSQL connection URL.' : check.error);
  }
  const needsSsl = !/sslmode=disable|ssl=false/i.test(check.normalizedUrl);
  const client = new PgClient({
    connectionString: check.normalizedUrl,
    connectionTimeoutMillis: 6000,
    query_timeout: 12000,
    ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
  try {
    await client.connect();
    return await fn(client);
  } catch (err) {
    throw new Error(redactSecrets(err instanceof Error ? err.message : String(err), [rawUrl, check.normalizedUrl]));
  } finally {
    await client.end().catch(() => {});
  }
}

async function withMysqlConn<T>(rawUrl: string, fn: (conn: mysql.Connection) => Promise<T>): Promise<T> {
  const check = validateExternalDatabaseUrl(rawUrl);
  if (!check.ok || check.engine !== 'mysql') {
    throw new Error(check.ok ? 'Expected a MySQL connection URL.' : check.error);
  }
  const conn = await mysql.createConnection({
    uri: check.normalizedUrl,
    connectTimeout: 6000,
  });
  try {
    return await fn(conn);
  } catch (err) {
    throw new Error(redactSecrets(err instanceof Error ? err.message : String(err), [rawUrl, check.normalizedUrl]));
  } finally {
    await conn.end().catch(() => {});
  }
}

function inspectSqliteSchema(sqlite: DatabaseSync): {
  tables: SqliteTableSummary[];
  tableNames: string[];
} {
  const tableRows = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC")
    .all() as Array<{ name: string }>;

  const tableNames = tableRows.map((t) => String(t.name));
  const tables: SqliteTableSummary[] = [];

  for (const tableName of tableNames) {
    const safeIdent = quoteSqliteIdentifier(tableName);
    const cols = sqlite.prepare(`PRAGMA table_info(${safeIdent})`).all() as unknown as SqliteColumnMeta[];
    const countRow = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM ${safeIdent}`).get() as { cnt: number } | undefined;
    const pkCol = cols.find((c) => Number(c.pk || 0) > 0)?.name ?? null;
    tables.push({
      name: tableName,
      rowCount: Number(countRow?.cnt ?? 0),
      primaryKeyColumn: pkCol,
      columns: cols.map((c) => ({
        cid: Number(c.cid),
        name: String(c.name),
        type: String(c.type || 'TEXT'),
        notnull: Number(c.notnull || 0),
        dflt_value: c.dflt_value === null || c.dflt_value === undefined ? null : String(c.dflt_value),
        pk: Number(c.pk || 0),
      })),
    });
  }

  return { tables, tableNames };
}

async function inspectPgSchema(client: PgClient): Promise<{
  tables: SqliteTableSummary[];
  tableNames: string[];
}> {
  const tablesRes = await client.query<{ tablename: string }>(
    'SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = current_schema() ORDER BY tablename ASC'
  );
  const tableNames = tablesRes.rows.map((r) => String(r.tablename));
  const tables: SqliteTableSummary[] = [];

  for (const tableName of tableNames) {
    const safeIdent = quoteIdentifierForEngine(tableName, 'postgres');
    const [colRes, pkRes, countRes] = await Promise.all([
      client.query<{
        ordinal_position: number;
        column_name: string;
        data_type: string;
        is_nullable: string;
        column_default: string | null;
      }>(
        `
          SELECT ordinal_position, column_name, data_type, is_nullable, column_default
          FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = $1
          ORDER BY ordinal_position ASC
        `,
        [tableName]
      ),
      client.query<{ column_name: string }>(
        `
          SELECT a.attname AS column_name
          FROM pg_index i
          JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
          JOIN pg_class c ON c.oid = i.indrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE i.indisprimary AND n.nspname = current_schema() AND c.relname = $1
          ORDER BY array_position(i.indkey, a.attnum) ASC
        `,
        [tableName]
      ),
      client.query<{ cnt: string }>(`SELECT COUNT(*) AS cnt FROM ${safeIdent}`),
    ]);

    const pkCols = pkRes.rows.map((p) => String(p.column_name));
    const pkSet = new Set(pkCols);
    tables.push({
      name: tableName,
      rowCount: Number(countRes.rows[0]?.cnt ?? 0),
      primaryKeyColumn: pkCols[0] ?? null,
      columns: colRes.rows.map((c, idx) => ({
        cid: idx,
        name: String(c.column_name),
        type: String(c.data_type || 'TEXT').toUpperCase(),
        notnull: c.is_nullable === 'NO' ? 1 : 0,
        dflt_value: c.column_default === null || c.column_default === undefined ? null : String(c.column_default),
        pk: pkSet.has(String(c.column_name)) ? 1 : 0,
      })),
    });
  }

  return { tables, tableNames };
}

async function inspectMysqlSchema(conn: mysql.Connection): Promise<{
  tables: SqliteTableSummary[];
  tableNames: string[];
}> {
  const [tableRowsRaw] = await conn.query(
    `SELECT table_name AS tbl_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name ASC`
  );
  const tableNames = (tableRowsRaw as Array<Record<string, unknown>>).map((r) => String(r.tbl_name));
  const tables: SqliteTableSummary[] = [];

  for (const tableName of tableNames) {
    const safeIdent = quoteIdentifierForEngine(tableName, 'mysql');
    const [colRowsRaw] = await conn.query(
      `
        SELECT ordinal_position AS ord_pos, column_name AS col_name, data_type AS dt,
               is_nullable AS nullable_flag, column_default AS col_def, column_key AS col_key
        FROM information_schema.columns
        WHERE table_schema = DATABASE() AND table_name = ?
        ORDER BY ordinal_position ASC
      `,
      [tableName]
    );
    const [countRowsRaw] = await conn.query(`SELECT COUNT(*) AS cnt FROM ${safeIdent}`);
    const countRow = (countRowsRaw as Array<Record<string, unknown>>)[0];
    const cols = (colRowsRaw as Array<Record<string, unknown>>).map((c, idx) => ({
      cid: idx,
      name: String(c.col_name),
      type: String(c.dt || 'TEXT').toUpperCase(),
      notnull: String(c.nullable_flag || '') === 'NO' ? 1 : 0,
      dflt_value: c.col_def === null || c.col_def === undefined ? null : String(c.col_def),
      pk: String(c.col_key || '') === 'PRI' ? 1 : 0,
    }));
    const pkCol = cols.find((c) => c.pk > 0)?.name ?? null;
    tables.push({
      name: tableName,
      rowCount: Number(countRow?.cnt ?? 0),
      primaryKeyColumn: pkCol,
      columns: cols,
    });
  }

  return { tables, tableNames };
}

export async function inspectProjectDatabase(params: {
  projectId: string;
  workspaceId: string;
  dbId?: string;
}) {
  const candidates = listProjectDatabaseCandidates(params.projectId, params.workspaceId);
  if (candidates.length === 0) {
    return {
      databases: [] as Array<{
        id: string;
        label: string;
        source: string;
        engine: ExternalDbEngine;
        relPath: string;
        sizeBytes: number;
      }>,
      selectedDbId: null as string | null,
      selectedEngine: 'sqlite' as ExternalDbEngine,
      tables: [] as SqliteTableSummary[],
      connectionError: null as string | null,
    };
  }

  const selected = (params.dbId ? matchCandidate(candidates, params.dbId) : undefined) ?? candidates[0];
  const databases = candidates.map(({ id, label, source, engine, relPath, sizeBytes }) => ({
    id,
    label,
    source,
    engine,
    relPath,
    sizeBytes,
  }));

  try {
    if (selected.engine === 'postgres') {
      const { tables } = await withPgClient(selected.connectionUrl!, inspectPgSchema);
      return { databases, selectedDbId: selected.id, selectedEngine: selected.engine, tables, connectionError: null };
    }
    if (selected.engine === 'mysql') {
      const { tables } = await withMysqlConn(selected.connectionUrl!, inspectMysqlSchema);
      return { databases, selectedDbId: selected.id, selectedEngine: selected.engine, tables, connectionError: null };
    }
    const sqlite = openProjectDb(selected.absPath!);
    try {
      const { tables } = inspectSqliteSchema(sqlite);
      return { databases, selectedDbId: selected.id, selectedEngine: selected.engine, tables, connectionError: null };
    } finally {
      sqlite.close();
    }
  } catch (err) {
    return {
      databases,
      selectedDbId: selected.id,
      selectedEngine: selected.engine,
      tables: [] as SqliteTableSummary[],
      connectionError: err instanceof Error ? err.message : 'Unable to connect to database.',
    };
  }
}

export async function queryProjectTableRows(params: {
  projectId: string;
  workspaceId: string;
  dbId?: string;
  table: string;
  limit?: number;
  offset?: number;
}) {
  const candidate = resolveCandidateById(params.projectId, params.workspaceId, params.dbId);

  if (candidate.engine === 'postgres') {
    return withPgClient(candidate.connectionUrl!, async (client) => {
      const { tables, tableNames } = await inspectPgSchema(client);
      const matchedName = assertAllowlistedIdentifier(params.table, tableNames);
      const tableMeta = tables.find((t) => t.name === matchedName)!;
      const { sql, countSql, params: sqlParams } = buildEngineSelectQuery({
        engine: 'postgres',
        table: matchedName,
        allowlistedTables: tableNames,
        allowlistedColumns: tableMeta.columns.map((c) => c.name),
        primaryKeyColumn: tableMeta.primaryKeyColumn,
        limit: params.limit,
        offset: params.offset,
      });
      const [rowsRes, countRes] = await Promise.all([
        client.query<Record<string, unknown>>(sql, sqlParams),
        client.query<{ cnt: string }>(countSql),
      ]);
      return {
        dbId: candidate.id,
        engine: candidate.engine,
        table: tableMeta,
        totalRows: Number(countRes.rows[0]?.cnt ?? rowsRes.rows.length),
        rows: rowsRes.rows,
      };
    });
  }

  if (candidate.engine === 'mysql') {
    return withMysqlConn(candidate.connectionUrl!, async (conn) => {
      const { tables, tableNames } = await inspectMysqlSchema(conn);
      const matchedName = assertAllowlistedIdentifier(params.table, tableNames);
      const tableMeta = tables.find((t) => t.name === matchedName)!;
      const { sql, countSql, params: sqlParams } = buildEngineSelectQuery({
        engine: 'mysql',
        table: matchedName,
        allowlistedTables: tableNames,
        allowlistedColumns: tableMeta.columns.map((c) => c.name),
        primaryKeyColumn: tableMeta.primaryKeyColumn,
        limit: params.limit,
        offset: params.offset,
      });
      const [rowsRaw] = await conn.query(sql, sqlParams);
      const [countRaw] = await conn.query(countSql);
      const rows = rowsRaw as Array<Record<string, unknown>>;
      const countRow = (countRaw as Array<Record<string, unknown>>)[0];
      return {
        dbId: candidate.id,
        engine: candidate.engine,
        table: tableMeta,
        totalRows: Number(countRow?.cnt ?? rows.length),
        rows,
      };
    });
  }

  const sqlite = openProjectDb(candidate.absPath!);
  try {
    const { tables, tableNames } = inspectSqliteSchema(sqlite);
    const matchedName = assertAllowlistedIdentifier(params.table, tableNames);
    const tableMeta = tables.find((t) => t.name === matchedName)!;
    const { sql, countSql, params: sqlParams } = buildEngineSelectQuery({
      engine: 'sqlite',
      table: matchedName,
      allowlistedTables: tableNames,
      allowlistedColumns: tableMeta.columns.map((c) => c.name),
      limit: params.limit,
      offset: params.offset,
    });
    const rows = sqlite.prepare(sql).all(...sqlParams) as Array<Record<string, unknown>>;
    const countRow = sqlite.prepare(countSql).get() as { cnt: number } | undefined;
    return {
      dbId: candidate.id,
      engine: candidate.engine,
      table: tableMeta,
      totalRows: Number(countRow?.cnt ?? rows.length),
      rows,
    };
  } finally {
    sqlite.close();
  }
}

export async function insertProjectTableRow(params: {
  projectId: string;
  workspaceId: string;
  dbId?: string;
  table: string;
  values: Record<string, unknown>;
}) {
  const candidate = resolveCandidateById(params.projectId, params.workspaceId, params.dbId);

  if (candidate.engine === 'postgres') {
    return withPgClient(candidate.connectionUrl!, async (client) => {
      const { tables, tableNames } = await inspectPgSchema(client);
      const matchedName = assertAllowlistedIdentifier(params.table, tableNames);
      const tableMeta = tables.find((t) => t.name === matchedName)!;
      const { sql, params: sqlParams } = buildSafeInsertQuery({
        engine: 'postgres',
        table: matchedName,
        allowlistedTables: tableNames,
        columns: tableMeta.columns,
        values: params.values,
      });
      const res = await client.query(sql, sqlParams);
      return { ok: true, rowCount: Number(res.rowCount ?? 1) };
    });
  }

  if (candidate.engine === 'mysql') {
    return withMysqlConn(candidate.connectionUrl!, async (conn) => {
      const { tables, tableNames } = await inspectMysqlSchema(conn);
      const matchedName = assertAllowlistedIdentifier(params.table, tableNames);
      const tableMeta = tables.find((t) => t.name === matchedName)!;
      const { sql, params: sqlParams } = buildSafeInsertQuery({
        engine: 'mysql',
        table: matchedName,
        allowlistedTables: tableNames,
        columns: tableMeta.columns,
        values: params.values,
      });
      const [res] = await conn.query(sql, sqlParams);
      return { ok: true, lastInsertRowid: Number((res as mysql.ResultSetHeader).insertId ?? 0) };
    });
  }

  const sqlite = openProjectDb(candidate.absPath!);
  try {
    const { tables, tableNames } = inspectSqliteSchema(sqlite);
    const matchedName = assertAllowlistedIdentifier(params.table, tableNames);
    const tableMeta = tables.find((t) => t.name === matchedName)!;
    const { sql, params: sqlParams } = buildSafeInsertQuery({
      engine: 'sqlite',
      table: matchedName,
      allowlistedTables: tableNames,
      columns: tableMeta.columns,
      values: params.values,
    });
    const result = sqlite
      .prepare(sql)
      .run(...sqlParams.map((v): string | number | null => (typeof v === 'boolean' ? (v ? 1 : 0) : v)));
    return { ok: true, lastInsertRowid: Number(result.lastInsertRowid) };
  } finally {
    sqlite.close();
  }
}

export async function updateProjectTableRow(params: {
  projectId: string;
  workspaceId: string;
  dbId?: string;
  table: string;
  rowId?: number;
  rowKey?: string | number;
  updates: Record<string, unknown>;
}) {
  const candidate = resolveCandidateById(params.projectId, params.workspaceId, params.dbId);

  if (candidate.engine === 'postgres') {
    return withPgClient(candidate.connectionUrl!, async (client) => {
      const { tables, tableNames } = await inspectPgSchema(client);
      const matchedName = assertAllowlistedIdentifier(params.table, tableNames);
      const tableMeta = tables.find((t) => t.name === matchedName)!;
      if (!tableMeta.primaryKeyColumn) {
        throw new Error(`Table "${matchedName}" has no primary key; update rows via SQL Console.`);
      }
      const pkValue = params.rowKey ?? params.rowId;
      if (pkValue === undefined || pkValue === null || pkValue === '') {
        throw new Error('Primary key value (rowKey) is required to update a PostgreSQL row.');
      }
      const { sql, params: sqlParams } = buildEngineUpdateByKeyQuery({
        engine: 'postgres',
        table: matchedName,
        allowlistedTables: tableNames,
        columns: tableMeta.columns,
        primaryKeyColumn: tableMeta.primaryKeyColumn,
        primaryKeyValue: pkValue,
        updates: params.updates,
      });
      const res = await client.query(sql, sqlParams);
      return { ok: true, changes: Number(res.rowCount ?? 0) };
    });
  }

  if (candidate.engine === 'mysql') {
    return withMysqlConn(candidate.connectionUrl!, async (conn) => {
      const { tables, tableNames } = await inspectMysqlSchema(conn);
      const matchedName = assertAllowlistedIdentifier(params.table, tableNames);
      const tableMeta = tables.find((t) => t.name === matchedName)!;
      if (!tableMeta.primaryKeyColumn) {
        throw new Error(`Table "${matchedName}" has no primary key; update rows via SQL Console.`);
      }
      const pkValue = params.rowKey ?? params.rowId;
      if (pkValue === undefined || pkValue === null || pkValue === '') {
        throw new Error('Primary key value (rowKey) is required to update a MySQL row.');
      }
      const { sql, params: sqlParams } = buildEngineUpdateByKeyQuery({
        engine: 'mysql',
        table: matchedName,
        allowlistedTables: tableNames,
        columns: tableMeta.columns,
        primaryKeyColumn: tableMeta.primaryKeyColumn,
        primaryKeyValue: pkValue,
        updates: params.updates,
      });
      const [res] = await conn.query(sql, sqlParams);
      return { ok: true, changes: Number((res as mysql.ResultSetHeader).affectedRows ?? 0) };
    });
  }

  const sqlite = openProjectDb(candidate.absPath!);
  try {
    const { tables, tableNames } = inspectSqliteSchema(sqlite);
    const matchedName = assertAllowlistedIdentifier(params.table, tableNames);
    const tableMeta = tables.find((t) => t.name === matchedName)!;
    if (typeof params.rowId === 'number' && params.rowId > 0) {
      const { sql, params: sqlParams } = buildSafeUpdateQuery({
        table: matchedName,
        allowlistedTables: tableNames,
        columns: tableMeta.columns,
        rowId: params.rowId,
        updates: params.updates,
      });
      const result = sqlite
        .prepare(sql)
        .run(...sqlParams.map((v): string | number | null => (typeof v === 'boolean' ? (v ? 1 : 0) : v)));
      return { ok: true, changes: Number(result.changes) };
    }
    if (!tableMeta.primaryKeyColumn || params.rowKey === undefined || params.rowKey === null || params.rowKey === '') {
      throw new Error('rowId or primary key value (rowKey) is required.');
    }
    const { sql, params: sqlParams } = buildEngineUpdateByKeyQuery({
      engine: 'sqlite',
      table: matchedName,
      allowlistedTables: tableNames,
      columns: tableMeta.columns,
      primaryKeyColumn: tableMeta.primaryKeyColumn,
      primaryKeyValue: params.rowKey,
      updates: params.updates,
    });
    const result = sqlite
      .prepare(sql)
      .run(...sqlParams.map((v): string | number | null => (typeof v === 'boolean' ? (v ? 1 : 0) : v)));
    return { ok: true, changes: Number(result.changes) };
  } finally {
    sqlite.close();
  }
}

export async function deleteProjectTableRow(params: {
  projectId: string;
  workspaceId: string;
  dbId?: string;
  table: string;
  rowId?: number;
  rowKey?: string | number;
}) {
  const candidate = resolveCandidateById(params.projectId, params.workspaceId, params.dbId);

  if (candidate.engine === 'postgres') {
    return withPgClient(candidate.connectionUrl!, async (client) => {
      const { tables, tableNames } = await inspectPgSchema(client);
      const matchedName = assertAllowlistedIdentifier(params.table, tableNames);
      const tableMeta = tables.find((t) => t.name === matchedName)!;
      if (!tableMeta.primaryKeyColumn) {
        throw new Error(`Table "${matchedName}" has no primary key; delete rows via SQL Console.`);
      }
      const pkValue = params.rowKey ?? params.rowId;
      if (pkValue === undefined || pkValue === null || pkValue === '') {
        throw new Error('Primary key value (rowKey) is required to delete a PostgreSQL row.');
      }
      const { sql, params: sqlParams } = buildEngineDeleteByKeyQuery({
        engine: 'postgres',
        table: matchedName,
        allowlistedTables: tableNames,
        columns: tableMeta.columns,
        primaryKeyColumn: tableMeta.primaryKeyColumn,
        primaryKeyValue: pkValue,
      });
      const res = await client.query(sql, sqlParams);
      return { ok: true, changes: Number(res.rowCount ?? 0) };
    });
  }

  if (candidate.engine === 'mysql') {
    return withMysqlConn(candidate.connectionUrl!, async (conn) => {
      const { tables, tableNames } = await inspectMysqlSchema(conn);
      const matchedName = assertAllowlistedIdentifier(params.table, tableNames);
      const tableMeta = tables.find((t) => t.name === matchedName)!;
      if (!tableMeta.primaryKeyColumn) {
        throw new Error(`Table "${matchedName}" has no primary key; delete rows via SQL Console.`);
      }
      const pkValue = params.rowKey ?? params.rowId;
      if (pkValue === undefined || pkValue === null || pkValue === '') {
        throw new Error('Primary key value (rowKey) is required to delete a MySQL row.');
      }
      const { sql, params: sqlParams } = buildEngineDeleteByKeyQuery({
        engine: 'mysql',
        table: matchedName,
        allowlistedTables: tableNames,
        columns: tableMeta.columns,
        primaryKeyColumn: tableMeta.primaryKeyColumn,
        primaryKeyValue: pkValue,
      });
      const [res] = await conn.query(sql, sqlParams);
      return { ok: true, changes: Number((res as mysql.ResultSetHeader).affectedRows ?? 0) };
    });
  }

  const sqlite = openProjectDb(candidate.absPath!);
  try {
    const { tables, tableNames } = inspectSqliteSchema(sqlite);
    const matchedName = assertAllowlistedIdentifier(params.table, tableNames);
    const tableMeta = tables.find((t) => t.name === matchedName)!;
    if (typeof params.rowId === 'number' && params.rowId > 0) {
      const { sql, params: sqlParams } = buildSafeDeleteQuery({
        table: matchedName,
        allowlistedTables: tableNames,
        rowId: params.rowId,
      });
      const result = sqlite.prepare(sql).run(...sqlParams);
      return { ok: true, changes: Number(result.changes) };
    }
    if (!tableMeta.primaryKeyColumn || params.rowKey === undefined || params.rowKey === null || params.rowKey === '') {
      throw new Error('rowId or primary key value (rowKey) is required.');
    }
    const { sql, params: sqlParams } = buildEngineDeleteByKeyQuery({
      engine: 'sqlite',
      table: matchedName,
      allowlistedTables: tableNames,
      columns: tableMeta.columns,
      primaryKeyColumn: tableMeta.primaryKeyColumn,
      primaryKeyValue: params.rowKey,
    });
    const result = sqlite
      .prepare(sql)
      .run(...sqlParams.map((v): string | number | null => (typeof v === 'boolean' ? (v ? 1 : 0) : v)));
    return { ok: true, changes: Number(result.changes) };
  } finally {
    sqlite.close();
  }
}

export async function createProjectDatabaseTable(params: {
  projectId: string;
  workspaceId: string;
  dbId?: string;
  tableName: string;
  columns: NewTableColumnSpec[];
}) {
  const db = getDb();
  const project = db
    .prepare('SELECT id, stack_profile_id, active_revision_id FROM projects WHERE id = ? AND workspace_id = ?')
    .get(params.projectId, params.workspaceId) as
    | { id: string; stack_profile_id: string; active_revision_id: string | null }
    | undefined;
  if (!project) throw new Error('Project not found.');

  const candidates = listProjectDatabaseCandidates(params.projectId, params.workspaceId);
  const selected = params.dbId ? candidates.find((c) => c.id === params.dbId) : candidates[0];
  if (params.dbId && !selected) {
    throw new Error('Requested database connection is invalid.');
  }

  if (selected && selected.engine === 'postgres') {
    const ddl = buildSafeCreateTableSql({ tableName: params.tableName, columns: params.columns, engine: 'postgres' });
    await withPgClient(selected.connectionUrl!, async (client) => {
      await client.query(ddl);
    });
    return { ok: true, dbId: selected.id, tableName: params.tableName.trim(), ddl };
  }

  if (selected && selected.engine === 'mysql') {
    const ddl = buildSafeCreateTableSql({ tableName: params.tableName, columns: params.columns, engine: 'mysql' });
    await withMysqlConn(selected.connectionUrl!, async (conn) => {
      await conn.query(ddl);
    });
    return { ok: true, dbId: selected.id, tableName: params.tableName.trim(), ddl };
  }

  const ddl = buildSafeCreateTableSql({
    tableName: params.tableName,
    columns: params.columns,
    engine: 'sqlite',
  });

  let absPath: string;
  let nextDbId: string;
  if (selected && selected.absPath) {
    absPath = selected.absPath;
    nextDbId = selected.id;
  } else {
    const sbx = provisionSandbox({
      projectId: project.id,
      workspaceId: params.workspaceId,
      runId: null,
      agentId: null,
      branchName: 'main',
      runtimeProfileId: project.stack_profile_id,
      baseRevisionId: project.active_revision_id,
    });
    const safe = resolveSafePath(sbx.workdir, 'data/app.db');
    if (!safe.ok) throw new Error('Invalid database path.');
    fs.mkdirSync(path.dirname(safe.fullPath), { recursive: true });
    absPath = safe.fullPath;
    nextDbId = `sandbox:${sbx.id}:data/app.db`;
  }

  const sqlite = openProjectDb(absPath);
  try {
    sqlite.exec(ddl);
    return { ok: true, dbId: nextDbId, tableName: params.tableName.trim(), ddl };
  } finally {
    sqlite.close();
  }
}

export async function executeProjectDatabaseQuery(params: {
  projectId: string;
  workspaceId: string;
  dbId?: string;
  sql: string;
}) {
  const check = validateSafeUserSqlQuery(params.sql);
  if (!check.ok) {
    throw new Error(check.error);
  }
  const candidate = resolveCandidateById(params.projectId, params.workspaceId, params.dbId);
  const started = Date.now();

  if (candidate.engine === 'postgres') {
    return withPgClient(candidate.connectionUrl!, async (client) => {
      const res = await client.query<Record<string, unknown>>(check.sql);
      if (check.isReadOnly || res.fields?.length > 0) {
        const truncated = res.rows.length > 200;
        const rows = truncated ? res.rows.slice(0, 200) : res.rows;
        const columns = rows.length > 0 ? Object.keys(rows[0]) : res.fields.map((f) => f.name);
        return {
          dbId: candidate.id,
          engine: candidate.engine,
          isReadOnly: true,
          columns,
          rows,
          totalReturned: rows.length,
          truncated,
          changes: 0,
          durationMs: Date.now() - started,
        };
      }
      return {
        dbId: candidate.id,
        engine: candidate.engine,
        isReadOnly: false,
        columns: [] as string[],
        rows: [] as Array<Record<string, unknown>>,
        totalReturned: 0,
        truncated: false,
        changes: Number(res.rowCount ?? 0),
        durationMs: Date.now() - started,
      };
    });
  }

  if (candidate.engine === 'mysql') {
    return withMysqlConn(candidate.connectionUrl!, async (conn) => {
      const [rawResult] = await conn.query(check.sql);
      if (Array.isArray(rawResult)) {
        const allRows = rawResult as Array<Record<string, unknown>>;
        const truncated = allRows.length > 200;
        const rows = truncated ? allRows.slice(0, 200) : allRows;
        const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
        return {
          dbId: candidate.id,
          engine: candidate.engine,
          isReadOnly: true,
          columns,
          rows,
          totalReturned: rows.length,
          truncated,
          changes: 0,
          durationMs: Date.now() - started,
        };
      }
      const header = rawResult as mysql.ResultSetHeader;
      return {
        dbId: candidate.id,
        engine: candidate.engine,
        isReadOnly: false,
        columns: [] as string[],
        rows: [] as Array<Record<string, unknown>>,
        totalReturned: 0,
        truncated: false,
        changes: Number(header.affectedRows ?? 0),
        lastInsertRowid: header.insertId ? Number(header.insertId) : undefined,
        durationMs: Date.now() - started,
      };
    });
  }

  const sqlite = openProjectDb(candidate.absPath!);
  try {
    if (check.isReadOnly) {
      const allRows = sqlite.prepare(check.sql).all() as Array<Record<string, unknown>>;
      const truncated = allRows.length > 200;
      const rows = truncated ? allRows.slice(0, 200) : allRows;
      const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
      return {
        dbId: candidate.id,
        engine: candidate.engine,
        isReadOnly: true,
        columns,
        rows,
        totalReturned: rows.length,
        truncated,
        changes: 0,
        durationMs: Date.now() - started,
      };
    }

    const res = sqlite.prepare(check.sql).run();
    return {
      dbId: candidate.id,
      engine: candidate.engine,
      isReadOnly: false,
      columns: [] as string[],
      rows: [] as Array<Record<string, unknown>>,
      totalReturned: 0,
      truncated: false,
      changes: Number(res.changes ?? 0),
      lastInsertRowid: res.lastInsertRowid !== undefined ? Number(res.lastInsertRowid) : undefined,
      durationMs: Date.now() - started,
    };
  } finally {
    sqlite.close();
  }
}
