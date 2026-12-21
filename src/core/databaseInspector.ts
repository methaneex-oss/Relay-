import type { ExternalDbEngine } from './types';

export interface SqliteColumnMeta {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

export interface SqliteTableSummary {
  name: string;
  rowCount: number;
  primaryKeyColumn?: string | null;
  columns: SqliteColumnMeta[];
}

const DB_EXTENSIONS = ['.db', '.sqlite', '.sqlite3'];
const IGNORED_PATH_SEGMENTS = new Set(['node_modules', '.git', '.next', 'dist', '__pycache__', '.cache']);

/**
 * Checks whether a relative file path looks like an application SQLite database
 * outside ignored dependency/build folders.
 */
export function isSqliteDatabaseFilename(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized) return false;
  const segments = normalized.split('/');
  if (segments.some((seg) => IGNORED_PATH_SEGMENTS.has(seg))) {
    return false;
  }
  const lower = normalized.toLowerCase();
  if (lower.endsWith('-wal') || lower.endsWith('-shm') || lower.endsWith('-journal')) {
    return false;
  }
  return DB_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function detectDatabaseUrlEngine(rawUrl: string): 'postgres' | 'mysql' | null {
  const trimmed = String(rawUrl || '').trim().toLowerCase();
  if (trimmed.startsWith('postgres://') || trimmed.startsWith('postgresql://')) return 'postgres';
  if (trimmed.startsWith('mysql://') || trimmed.startsWith('mysql2://')) return 'mysql';
  return null;
}

/**
 * SSRF-safe validation for external PostgreSQL / MySQL connection URLs.
 * Blocks loopback, RFC1918 private subnets, cloud metadata IPs, and invalid protocols.
 */
export function validateExternalDatabaseUrl(rawUrl: string):
  | { ok: true; engine: 'postgres' | 'mysql'; sanitizedLabel: string; normalizedUrl: string }
  | { ok: false; error: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Database connection URL is required.' };
  }
  const engine = detectDatabaseUrlEngine(trimmed);
  if (!engine) {
    return { ok: false, error: 'Only postgres://, postgresql://, and mysql:// connection URLs are supported.' };
  }

  let parsed: URL;
  try {
    const parseable = trimmed.replace(/^mysql2:\/\//i, 'mysql://');
    parsed = new URL(parseable);
  } catch {
    return { ok: false, error: 'Invalid database connection URL syntax.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) {
    return { ok: false, error: 'Database URL must include a hostname.' };
  }
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { ok: false, error: 'Loopback and internal database hosts are blocked by SSRF policy.' };
  }

  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 127 ||
      a === 10 ||
      a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return { ok: false, error: 'Private, loopback, and cloud-metadata IP addresses are blocked.' };
    }
  }
  if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return { ok: false, error: 'Private IPv6 addresses are blocked.' };
  }

  const dbPath = parsed.pathname.replace(/^\/+/, '');
  const portPart = parsed.port ? `:${parsed.port}` : '';
  const protoLabel = engine === 'postgres' ? 'postgres' : 'mysql';
  const sanitizedLabel = `${protoLabel}://${host}${portPart}${dbPath ? `/${dbPath}` : ''}`;

  return {
    ok: true,
    engine,
    sanitizedLabel,
    normalizedUrl: parsed.toString(),
  };
}

export function quoteSqliteIdentifier(identifier: string): string {
  if (typeof identifier !== 'string' || identifier.length === 0 || identifier.length > 128) {
    throw new Error('Invalid SQLite identifier.');
  }
  if (/[\x00-\x1f\x7f]/.test(identifier)) {
    throw new Error('SQLite identifier contains disallowed control characters.');
  }
  return `"${identifier.replace(/"/g, '""')}"`;
}

export function quoteIdentifierForEngine(identifier: string, engine: ExternalDbEngine): string {
  if (typeof identifier !== 'string' || identifier.length === 0 || identifier.length > 128) {
    throw new Error('Invalid SQL identifier.');
  }
  if (/[\x00-\x1f\x7f]/.test(identifier)) {
    throw new Error('SQL identifier contains disallowed control characters.');
  }
  if (engine === 'mysql') {
    return `\`${identifier.replace(/`/g, '``')}\``;
  }
  return `"${identifier.replace(/"/g, '""')}"`;
}

export function assertAllowlistedIdentifier(candidate: string, allowlist: readonly string[]): string {
  if (!candidate || typeof candidate !== 'string') {
    throw new Error('Identifier is required.');
  }
  const matched = allowlist.find((item) => item === candidate);
  if (!matched) {
    throw new Error(`Identifier "${candidate}" does not exist in inspected database schema.`);
  }
  return matched;
}

export function normalizeCellInputValue(
  raw: unknown,
  declaredType: string,
  engine: ExternalDbEngine = 'sqlite'
): string | number | boolean | null {
  if (raw === null || raw === undefined) return null;
  const upperType = (declaredType || '').toUpperCase();
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'boolean') {
    return engine === 'postgres' ? raw : raw ? 1 : 0;
  }
  const str = String(raw);
  if (
    str === '' &&
    (upperType.includes('INT') ||
      upperType.includes('REAL') ||
      upperType.includes('NUM') ||
      upperType.includes('BOOL') ||
      upperType.includes('DOUBLE') ||
      upperType.includes('FLOAT'))
  ) {
    return null;
  }
  if (upperType.includes('BOOL')) {
    const low = str.trim().toLowerCase();
    if (low === 'true' || low === '1' || low === 'yes') return engine === 'postgres' ? true : 1;
    if (low === 'false' || low === '0' || low === 'no') return engine === 'postgres' ? false : 0;
  }
  if (upperType.includes('INT') && /^-?\d+$/.test(str.trim())) {
    const n = Number.parseInt(str.trim(), 10);
    if (Number.isSafeInteger(n)) return n;
  }
  if (
    (upperType.includes('REAL') ||
      upperType.includes('FLOA') ||
      upperType.includes('DOUB') ||
      upperType.includes('DEC') ||
      upperType.includes('NUM')) &&
    /^-?\d+(\.\d+)?$/.test(str.trim())
  ) {
    const n = Number.parseFloat(str.trim());
    if (Number.isFinite(n)) return n;
  }
  return str;
}

function placeholderFor(engine: ExternalDbEngine, indexOneBased: number): string {
  return engine === 'postgres' ? `$${indexOneBased}` : '?';
}

export function buildSafeSelectQuery(params: {
  table: string;
  allowlistedTables: readonly string[];
  allowlistedColumns: readonly string[];
  limit?: number;
  offset?: number;
}): { sql: string; countSql: string; params: number[] } {
  const safeTable = quoteSqliteIdentifier(assertAllowlistedIdentifier(params.table, params.allowlistedTables));
  const limit = Math.min(Math.max(1, Math.floor(params.limit ?? 50)), 200);
  const offset = Math.max(0, Math.floor(params.offset ?? 0));

  const colsSql =
    params.allowlistedColumns.length > 0
      ? params.allowlistedColumns.map((c) => quoteSqliteIdentifier(c)).join(', ')
      : '*';

  return {
    sql: `SELECT rowid AS _rowid_, ${colsSql} FROM ${safeTable} ORDER BY rowid DESC LIMIT ? OFFSET ?`,
    countSql: `SELECT COUNT(*) AS cnt FROM ${safeTable}`,
    params: [limit, offset],
  };
}

export function buildEngineSelectQuery(params: {
  engine: ExternalDbEngine;
  table: string;
  allowlistedTables: readonly string[];
  allowlistedColumns: readonly string[];
  primaryKeyColumn?: string | null;
  limit?: number;
  offset?: number;
}): { sql: string; countSql: string; params: number[] } {
  if (params.engine === 'sqlite') {
    return buildSafeSelectQuery(params);
  }
  const safeTable = quoteIdentifierForEngine(
    assertAllowlistedIdentifier(params.table, params.allowlistedTables),
    params.engine
  );
  const limit = Math.min(Math.max(1, Math.floor(params.limit ?? 50)), 200);
  const offset = Math.max(0, Math.floor(params.offset ?? 0));
  const colsSql =
    params.allowlistedColumns.length > 0
      ? params.allowlistedColumns.map((c) => quoteIdentifierForEngine(c, params.engine)).join(', ')
      : '*';

  let orderClause = '';
  if (params.primaryKeyColumn && params.allowlistedColumns.includes(params.primaryKeyColumn)) {
    orderClause = ` ORDER BY ${quoteIdentifierForEngine(params.primaryKeyColumn, params.engine)} DESC`;
  }

  return {
    sql: `SELECT ${colsSql} FROM ${safeTable}${orderClause} LIMIT ${placeholderFor(params.engine, 1)} OFFSET ${placeholderFor(params.engine, 2)}`,
    countSql: `SELECT COUNT(*) AS cnt FROM ${safeTable}`,
    params: [limit, offset],
  };
}

export function buildSafeInsertQuery(params: {
  table: string;
  allowlistedTables: readonly string[];
  columns: readonly SqliteColumnMeta[];
  values: Record<string, unknown>;
  engine?: ExternalDbEngine;
}): { sql: string; params: Array<string | number | boolean | null> } {
  const engine = params.engine ?? 'sqlite';
  const safeTable = quoteIdentifierForEngine(
    assertAllowlistedIdentifier(params.table, params.allowlistedTables),
    engine
  );
  const colMap = new Map(params.columns.map((c) => [c.name, c]));

  const colsToInsert: string[] = [];
  const boundValues: Array<string | number | boolean | null> = [];

  for (const [key, val] of Object.entries(params.values || {})) {
    const meta = colMap.get(key);
    if (!meta) {
      throw new Error(`Unknown column "${key}" for table "${params.table}".`);
    }
    if (meta.pk > 0 && (val === '' || val === null || val === undefined)) {
      continue;
    }
    colsToInsert.push(quoteIdentifierForEngine(meta.name, engine));
    boundValues.push(normalizeCellInputValue(val, meta.type, engine));
  }

  if (colsToInsert.length === 0) {
    return {
      sql: engine === 'mysql' ? `INSERT INTO ${safeTable} () VALUES ()` : `INSERT INTO ${safeTable} DEFAULT VALUES`,
      params: [],
    };
  }

  const placeholders = colsToInsert.map((_, idx) => placeholderFor(engine, idx + 1)).join(', ');
  return {
    sql: `INSERT INTO ${safeTable} (${colsToInsert.join(', ')}) VALUES (${placeholders})`,
    params: boundValues,
  };
}

export function buildSafeUpdateQuery(params: {
  table: string;
  allowlistedTables: readonly string[];
  columns: readonly SqliteColumnMeta[];
  rowId: number;
  updates: Record<string, unknown>;
}): { sql: string; params: Array<string | number | boolean | null> } {
  if (!Number.isSafeInteger(params.rowId) || params.rowId <= 0) {
    throw new Error('A valid positive integer rowId is required.');
  }
  const safeTable = quoteSqliteIdentifier(assertAllowlistedIdentifier(params.table, params.allowlistedTables));
  const colMap = new Map(params.columns.map((c) => [c.name, c]));

  const assignments: string[] = [];
  const boundValues: Array<string | number | boolean | null> = [];

  for (const [key, val] of Object.entries(params.updates || {})) {
    const meta = colMap.get(key);
    if (!meta) {
      throw new Error(`Unknown column "${key}" for table "${params.table}".`);
    }
    assignments.push(`${quoteSqliteIdentifier(meta.name)} = ?`);
    boundValues.push(normalizeCellInputValue(val, meta.type, 'sqlite'));
  }

  if (assignments.length === 0) {
    throw new Error('At least one column update is required.');
  }

  boundValues.push(params.rowId);
  return {
    sql: `UPDATE ${safeTable} SET ${assignments.join(', ')} WHERE rowid = ?`,
    params: boundValues,
  };
}

export function buildEngineUpdateByKeyQuery(params: {
  engine: ExternalDbEngine;
  table: string;
  allowlistedTables: readonly string[];
  columns: readonly SqliteColumnMeta[];
  primaryKeyColumn: string;
  primaryKeyValue: string | number;
  updates: Record<string, unknown>;
}): { sql: string; params: Array<string | number | boolean | null> } {
  const safeTable = quoteIdentifierForEngine(
    assertAllowlistedIdentifier(params.table, params.allowlistedTables),
    params.engine
  );
  const colMap = new Map(params.columns.map((c) => [c.name, c]));
  const pkMeta = colMap.get(params.primaryKeyColumn);
  if (!pkMeta) {
    throw new Error(`Primary key column "${params.primaryKeyColumn}" does not exist on "${params.table}".`);
  }

  const assignments: string[] = [];
  const boundValues: Array<string | number | boolean | null> = [];

  let idx = 1;
  for (const [key, val] of Object.entries(params.updates || {})) {
    const meta = colMap.get(key);
    if (!meta) {
      throw new Error(`Unknown column "${key}" for table "${params.table}".`);
    }
    if (meta.name === pkMeta.name) continue;
    assignments.push(`${quoteIdentifierForEngine(meta.name, params.engine)} = ${placeholderFor(params.engine, idx)}`);
    boundValues.push(normalizeCellInputValue(val, meta.type, params.engine));
    idx++;
  }

  if (assignments.length === 0) {
    throw new Error('At least one non-key column update is required.');
  }

  boundValues.push(normalizeCellInputValue(params.primaryKeyValue, pkMeta.type, params.engine));
  return {
    sql: `UPDATE ${safeTable} SET ${assignments.join(', ')} WHERE ${quoteIdentifierForEngine(pkMeta.name, params.engine)} = ${placeholderFor(params.engine, idx)}`,
    params: boundValues,
  };
}

export function buildSafeDeleteQuery(params: {
  table: string;
  allowlistedTables: readonly string[];
  rowId: number;
}): { sql: string; params: [number] } {
  if (!Number.isSafeInteger(params.rowId) || params.rowId <= 0) {
    throw new Error('A valid positive integer rowId is required.');
  }
  const safeTable = quoteSqliteIdentifier(assertAllowlistedIdentifier(params.table, params.allowlistedTables));
  return {
    sql: `DELETE FROM ${safeTable} WHERE rowid = ?`,
    params: [params.rowId],
  };
}

export function buildEngineDeleteByKeyQuery(params: {
  engine: ExternalDbEngine;
  table: string;
  allowlistedTables: readonly string[];
  columns: readonly SqliteColumnMeta[];
  primaryKeyColumn: string;
  primaryKeyValue: string | number;
}): { sql: string; params: Array<string | number | boolean | null> } {
  const safeTable = quoteIdentifierForEngine(
    assertAllowlistedIdentifier(params.table, params.allowlistedTables),
    params.engine
  );
  const pkMeta = params.columns.find((c) => c.name === params.primaryKeyColumn);
  if (!pkMeta) {
    throw new Error(`Primary key column "${params.primaryKeyColumn}" does not exist on "${params.table}".`);
  }
  return {
    sql: `DELETE FROM ${safeTable} WHERE ${quoteIdentifierForEngine(pkMeta.name, params.engine)} = ${placeholderFor(params.engine, 1)}`,
    params: [normalizeCellInputValue(params.primaryKeyValue, pkMeta.type, params.engine)],
  };
}

export const ALLOWED_COLUMN_TYPES = ['TEXT', 'INTEGER', 'REAL', 'BOOLEAN', 'DATETIME'] as const;
export type AllowedColumnType = (typeof ALLOWED_COLUMN_TYPES)[number];

export interface NewTableColumnSpec {
  name: string;
  type: AllowedColumnType;
  notNull?: boolean;
  defaultValue?: string;
}

const SIMPLE_IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;

export function buildSafeCreateTableSql(params: {
  tableName: string;
  columns: readonly NewTableColumnSpec[];
  engine?: ExternalDbEngine;
}): string {
  const engine = params.engine ?? 'sqlite';
  const tableName = String(params.tableName || '').trim();
  if (
    !SIMPLE_IDENT_RE.test(tableName) ||
    tableName.toLowerCase().startsWith('sqlite_') ||
    tableName.toLowerCase().startsWith('pg_')
  ) {
    throw new Error('Table name must start with a letter or underscore and use only letters, numbers, and underscores.');
  }
  if (!Array.isArray(params.columns) || params.columns.length === 0 || params.columns.length > 32) {
    throw new Error('Provide between 1 and 32 columns for the new table.');
  }

  const seenCols = new Set<string>();
  const colDefs: string[] = [];
  const hasExplicitId = params.columns.some((c) => String(c.name || '').trim().toLowerCase() === 'id');
  if (!hasExplicitId) {
    if (engine === 'postgres') {
      colDefs.push('"id" SERIAL PRIMARY KEY');
    } else if (engine === 'mysql') {
      colDefs.push('`id` INT NOT NULL AUTO_INCREMENT PRIMARY KEY');
    } else {
      colDefs.push('"id" INTEGER PRIMARY KEY AUTOINCREMENT');
    }
    seenCols.add('id');
  }

  for (const col of params.columns) {
    const colName = String(col.name || '').trim();
    if (!SIMPLE_IDENT_RE.test(colName)) {
      throw new Error(`Invalid column name "${colName}". Use letters, numbers, and underscores only.`);
    }
    const lower = colName.toLowerCase();
    if (seenCols.has(lower)) {
      throw new Error(`Duplicate column name "${colName}".`);
    }
    seenCols.add(lower);

    const upperType = String(col.type || 'TEXT').trim().toUpperCase();
    if (!(ALLOWED_COLUMN_TYPES as readonly string[]).includes(upperType)) {
      throw new Error(`Unsupported column type "${col.type}".`);
    }

    let sqlType = upperType;
    if (engine === 'sqlite') {
      sqlType = upperType === 'BOOLEAN' ? 'INTEGER' : upperType === 'DATETIME' ? 'TEXT' : upperType;
    } else if (engine === 'postgres') {
      sqlType =
        upperType === 'BOOLEAN'
          ? 'BOOLEAN'
          : upperType === 'DATETIME'
          ? 'TIMESTAMPTZ'
          : upperType === 'REAL'
          ? 'DOUBLE PRECISION'
          : upperType;
    } else {
      sqlType =
        upperType === 'BOOLEAN'
          ? 'TINYINT(1)'
          : upperType === 'DATETIME'
          ? 'DATETIME'
          : upperType === 'INTEGER'
          ? 'INT'
          : upperType === 'REAL'
          ? 'DOUBLE'
          : 'TEXT';
    }

    const qCol = quoteIdentifierForEngine(colName, engine);
    let def = `${qCol} ${sqlType}`;

    if (lower === 'id' && upperType === 'INTEGER') {
      if (engine === 'postgres') {
        def = `${qCol} SERIAL PRIMARY KEY`;
      } else if (engine === 'mysql') {
        def = `${qCol} INT NOT NULL AUTO_INCREMENT PRIMARY KEY`;
      } else {
        def += ' PRIMARY KEY AUTOINCREMENT';
      }
    } else {
      if (col.notNull) def += ' NOT NULL';
      if (col.defaultValue !== undefined && col.defaultValue !== '') {
        const trimmedDef = String(col.defaultValue).trim();
        if (upperType === 'DATETIME' && trimmedDef.toUpperCase() === 'CURRENT_TIMESTAMP') {
          def += ' DEFAULT CURRENT_TIMESTAMP';
        } else if (upperType === 'BOOLEAN' && engine === 'postgres') {
          const low = trimmedDef.toLowerCase();
          def += low === '1' || low === 'true' ? ' DEFAULT TRUE' : ' DEFAULT FALSE';
        } else if ((upperType === 'INTEGER' || upperType === 'REAL' || upperType === 'BOOLEAN') && /^-?\d+(\.\d+)?$/.test(trimmedDef)) {
          def += ` DEFAULT ${trimmedDef}`;
        } else {
          def += ` DEFAULT '${trimmedDef.replace(/'/g, "''")}'`;
        }
      }
    }
    colDefs.push(def);
  }

  return `CREATE TABLE ${quoteIdentifierForEngine(tableName, engine)} (${colDefs.join(', ')})`;
}

const FORBIDDEN_SQL_RE =
  /\b(attach|detach|load_extension|vacuum\s+into|load\s+data|into\s+outfile|into\s+dumpfile|create\s+extension|alter\s+system|drop\s+database|drop\s+schema)\b|pragma\s+(writable_schema|database_list)|\bcopy\b[\s\S]*\b(program|from\s+'\/|to\s+'\/)/i;

export function validateSafeUserSqlQuery(rawSql: string):
  | {
      ok: true;
      sql: string;
      isReadOnly: boolean;
    }
  | {
      ok: false;
      error: string;
    } {
  const sql = String(rawSql || '').trim();
  if (!sql) {
    return { ok: false, error: 'SQL statement is required.' };
  }
  if (sql.length > 10000) {
    return { ok: false, error: 'SQL statement exceeds 10,000 characters.' };
  }
  if (FORBIDDEN_SQL_RE.test(sql)) {
    return {
      ok: false,
      error: 'Disallowed administrative, filesystem, extension-loading, or database-drop SQL directive blocked.',
    };
  }

  const withoutTrailingSemi = sql.replace(/;\s*$/, '');
  const strippedStrings = withoutTrailingSemi
    .replace(/'([^']|'')*'/g, "''")
    .replace(/"([^"]|"")*"/g, '""')
    .replace(/`([^`]|``)*`/g, '``');
  if (strippedStrings.includes(';')) {
    return { ok: false, error: 'Run one SQL statement at a time.' };
  }

  const firstKeyword = withoutTrailingSemi
    .replace(/^(\s*--[^\n]*\n|\s*\/\*[\s\S]*?\*\/\s*)*/g, '')
    .trim()
    .split(/\s+/)[0]
    ?.toUpperCase();

  const isReadOnly =
    firstKeyword === 'SELECT' ||
    firstKeyword === 'WITH' ||
    firstKeyword === 'EXPLAIN' ||
    firstKeyword === 'PRAGMA' ||
    firstKeyword === 'SHOW' ||
    firstKeyword === 'DESCRIBE' ||
    firstKeyword === 'DESC';
  return { ok: true, sql: withoutTrailingSemi, isReadOnly };
}

function escapeCsvCell(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let str = String(raw);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatRowsAsCsv(
  columns: readonly string[],
  rows: ReadonlyArray<Record<string, unknown>>
): string {
  const header = columns.map((c) => escapeCsvCell(c)).join(',');
  const lines = rows.map((row) => columns.map((c) => escapeCsvCell(row[c])).join(','));
  return [header, ...lines].join('\r\n');
}

export function ensureUniqueDatabaseCandidates<T extends { id: string; label: string }>(
  candidates: readonly T[]
): T[] {
  const usedIds = new Set<string>();
  const labelCounts = new Map<string, number>();

  return candidates.map((candidate) => {
    let id = candidate.id;
    if (usedIds.has(id)) {
      let suffix = 2;
      while (usedIds.has(`${candidate.id}#${suffix}`)) {
        suffix += 1;
      }
      id = `${candidate.id}#${suffix}`;
    }
    usedIds.add(id);

    const nextLabelCount = (labelCounts.get(candidate.label) ?? 0) + 1;
    labelCounts.set(candidate.label, nextLabelCount);
    const label = nextLabelCount > 1 ? `${candidate.label} #${nextLabelCount}` : candidate.label;

    if (id === candidate.id && label === candidate.label) {
      return candidate;
    }
    return { ...candidate, id, label };
  });
}

