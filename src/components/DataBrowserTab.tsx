import { useEffect, useState, type FormEvent } from 'react';
import {
  Database,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Check,
  X,
  Pencil,
  Download,
  Terminal,
  Table2,
  Cloud,
  Link2,
  AlertTriangle,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  ALLOWED_COLUMN_TYPES,
  ensureUniqueDatabaseCandidates,
  formatRowsAsCsv,
  type AllowedColumnType,
  type NewTableColumnSpec,
  type SqliteColumnMeta,
  type SqliteTableSummary,
} from '../core/databaseInspector';
import type { ExternalDbEngine, PlatformTopology } from '../core/types';

interface DbCandidateInfo {
  id: string;
  label: string;
  source: string;
  engine: ExternalDbEngine;
  relPath: string;
  sizeBytes: number;
}

interface SqlConsoleResult {
  dbId: string;
  engine?: ExternalDbEngine;
  isReadOnly: boolean;
  columns: string[];
  rows: Array<Record<string, unknown>>;
  totalReturned: number;
  truncated: boolean;
  changes: number;
  lastInsertRowid?: number;
  durationMs: number;
}

interface DataBrowserTabProps {
  projectId: string;
  topology?: PlatformTopology | null;
}

export function DataBrowserTab({ projectId, topology }: DataBrowserTabProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [databases, setDatabases] = useState<DbCandidateInfo[]>([]);
  const [selectedDbId, setSelectedDbId] = useState<string>('');
  const [selectedEngine, setSelectedEngine] = useState<ExternalDbEngine>('sqlite');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [tables, setTables] = useState<SqliteTableSummary[]>([]);
  const [selectedTable, setSelectedTable] = useState<string>('');
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [tableMeta, setTableMeta] = useState<SqliteTableSummary | null>(null);
  const [searchFilter, setSearchFilter] = useState('');

  const [showAddRow, setShowAddRow] = useState(false);
  const [newRowValues, setNewRowValues] = useState<Record<string, string>>({});
  const [savingRow, setSavingRow] = useState(false);

  const [editingRowKey, setEditingRowKey] = useState<string | null>(null);
  const [editRowValues, setEditRowValues] = useState<Record<string, string>>({});

  // External Postgres/MySQL connection state
  const [showAddConn, setShowAddConn] = useState(false);
  const [extLabel, setExtLabel] = useState('');
  const [extUrl, setExtUrl] = useState('');
  const [addingConn, setAddingConn] = useState(false);

  // Provision Cloud Postgres state (Neon / Supabase)
  const [showProvisionDb, setShowProvisionDb] = useState(false);
  const [provisionProvider, setProvisionProvider] = useState<'neon' | 'supabase'>('neon');
  const [provisioningDb, setProvisioningDb] = useState(false);

  // Visual Table Builder state
  const [showNewTable, setShowNewTable] = useState(false);
  const [newTableName, setNewTableName] = useState('');
  const [newTableColumns, setNewTableColumns] = useState<NewTableColumnSpec[]>([
    { name: 'title', type: 'TEXT', notNull: true, defaultValue: '' },
    { name: 'created_at', type: 'DATETIME', notNull: false, defaultValue: 'CURRENT_TIMESTAMP' },
  ]);
  const [creatingTable, setCreatingTable] = useState(false);

  // SQL Console state
  const [showSqlConsole, setShowSqlConsole] = useState(false);
  const [sqlInput, setSqlInput] = useState("SELECT name FROM sqlite_master WHERE type = 'table';");
  const [runningSql, setRunningSql] = useState(false);
  const [sqlResult, setSqlResult] = useState<SqlConsoleResult | null>(null);

  function defaultSqlFor(engine: ExternalDbEngine, table?: string): string {
    if (table) {
      return engine === 'mysql'
        ? `SELECT * FROM \`${table}\` LIMIT 50;`
        : `SELECT * FROM "${table}" LIMIT 50;`;
    }
    if (engine === 'postgres') {
      return 'SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = current_schema();';
    }
    if (engine === 'mysql') {
      return 'SHOW TABLES;';
    }
    return "SELECT name FROM sqlite_master WHERE type = 'table';";
  }

  async function loadDatabases(preferredDbId?: string, preferredTable?: string) {
    setLoading(true);
    setError(null);
    setConnectionError(null);
    try {
      const qs = preferredDbId ? `?dbId=${encodeURIComponent(preferredDbId)}` : '';
      const res = await apiFetch<{
        databases: DbCandidateInfo[];
        selectedDbId: string | null;
        selectedEngine?: ExternalDbEngine;
        tables: SqliteTableSummary[];
        connectionError?: string | null;
      }>(`/api/projects/${projectId}/data/dbs${qs}`);

      const safeDatabases = ensureUniqueDatabaseCandidates(res.databases || []);
      setDatabases(safeDatabases);
      const matchedSelected =
        res.selectedDbId && safeDatabases.some((d) => d.id === res.selectedDbId)
          ? res.selectedDbId
          : safeDatabases[0]?.id ?? '';
      const nextDbId = matchedSelected;
      const nextEngine =
        res.selectedEngine || safeDatabases.find((d) => d.id === nextDbId)?.engine || 'sqlite';
      setSelectedDbId(nextDbId);
      setSelectedEngine(nextEngine);
      setConnectionError(res.connectionError || null);
      setTables(res.tables);

      if (res.tables.length > 0) {
        const targetCandidate = preferredTable || selectedTable;
        const keepTable = res.tables.some((t) => t.name === targetCandidate) ? targetCandidate : res.tables[0].name;
        setSelectedTable(keepTable);
        setSqlInput((prev) =>
          prev.includes('sqlite_master') || prev.includes('pg_tables') || prev === 'SHOW TABLES;'
            ? defaultSqlFor(nextEngine, keepTable)
            : prev
        );
        await loadRows(nextDbId, keepTable);
      } else {
        setSelectedTable('');
        setRows([]);
        setTotalRows(0);
        setTableMeta(null);
        setSqlInput(defaultSqlFor(nextEngine));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to inspect databases.');
    } finally {
      setLoading(false);
    }
  }

  async function loadRows(dbId: string, tableName: string) {
    if (!dbId || !tableName) return;
    setError(null);
    try {
      const params = new URLSearchParams({
        dbId,
        table: tableName,
        limit: '50',
        offset: '0',
      });
      const res = await apiFetch<{
        dbId: string;
        engine?: ExternalDbEngine;
        table: SqliteTableSummary;
        totalRows: number;
        rows: Array<Record<string, unknown>>;
      }>(`/api/projects/${projectId}/data/rows?${params.toString()}`);
      setTableMeta(res.table);
      setTotalRows(res.totalRows);
      setRows(res.rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load table rows.');
    }
  }

  useEffect(() => {
    void loadDatabases();
  }, [projectId]);

  function getRowIdentifier(row: Record<string, unknown>): {
    rowId?: number;
    rowKey?: string | number;
    displayKey: string;
    canMutate: boolean;
  } {
    if (selectedEngine === 'sqlite' && row._rowid_ !== undefined && row._rowid_ !== null) {
      const n = Number(row._rowid_);
      return { rowId: n, displayKey: String(n), canMutate: Number.isSafeInteger(n) && n > 0 };
    }
    const pkCol = tableMeta?.primaryKeyColumn;
    if (pkCol && row[pkCol] !== undefined && row[pkCol] !== null && row[pkCol] !== '') {
      const raw = row[pkCol];
      const val = typeof raw === 'number' || typeof raw === 'string' ? raw : String(raw);
      return { rowKey: val, displayKey: String(val), canMutate: true };
    }
    return { displayKey: '', canMutate: false };
  }

  async function handleAddExternalConn(e: FormEvent) {
    e.preventDefault();
    if (!extUrl.trim() || addingConn) return;
    setAddingConn(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ connection: { id: string; label: string } }>(
        `/api/projects/${projectId}/data/connections`,
        {
          method: 'POST',
          body: JSON.stringify({
            label: extLabel.trim(),
            connectionUrl: extUrl.trim(),
          }),
        }
      );
      setExtLabel('');
      setExtUrl('');
      setShowAddConn(false);
      setNotice(`Connected "${res.connection.label}".`);
      await loadDatabases(res.connection.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect external database.');
    } finally {
      setAddingConn(false);
    }
  }

  async function handleRemoveExternalConn(dbId: string) {
    if (!dbId.startsWith('ext:')) return;
    setError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/data/connections/${encodeURIComponent(dbId)}`, {
        method: 'DELETE',
      });
      await loadDatabases();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove connection.');
    }
  }

  async function handleProvisionCloudPostgres(e: FormEvent) {
    e.preventDefault();
    if (provisioningDb) return;
    setProvisioningDb(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ databaseUrlLabel: string; secretNames: string[] }>(
        `/api/projects/${projectId}/provision-db`,
        {
          method: 'POST',
          body: JSON.stringify({ provider: provisionProvider }),
        }
      );
      setShowProvisionDb(false);
      setNotice(
        `Provisioned managed Postgres (${res.databaseUrlLabel}) and saved ${res.secretNames.join(', ')} to App Runtime Secrets.`
      );
      await loadDatabases('secret:DATABASE_URL');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to provision managed Cloud Postgres.');
    } finally {
      setProvisioningDb(false);
    }
  }

  async function handleInsertRow(e: FormEvent) {
    e.preventDefault();
    if (!selectedDbId || !selectedTable) return;
    setSavingRow(true);
    setError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/data/rows`, {
        method: 'POST',
        body: JSON.stringify({
          dbId: selectedDbId,
          table: selectedTable,
          values: newRowValues,
        }),
      });
      setNewRowValues({});
      setShowAddRow(false);
      await loadDatabases(selectedDbId, selectedTable);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to insert row.');
    } finally {
      setSavingRow(false);
    }
  }

  async function handleSaveEditRow(ident: { rowId?: number; rowKey?: string | number }) {
    if (!selectedDbId || !selectedTable) return;
    setSavingRow(true);
    setError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/data/rows`, {
        method: 'PATCH',
        body: JSON.stringify({
          dbId: selectedDbId,
          table: selectedTable,
          rowId: ident.rowId,
          rowKey: ident.rowKey,
          updates: editRowValues,
        }),
      });
      setEditingRowKey(null);
      setEditRowValues({});
      await loadRows(selectedDbId, selectedTable);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update row.');
    } finally {
      setSavingRow(false);
    }
  }

  async function handleDeleteRow(ident: { rowId?: number; rowKey?: string | number }) {
    if (!selectedDbId || !selectedTable) return;
    setError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/data/rows`, {
        method: 'DELETE',
        body: JSON.stringify({
          dbId: selectedDbId,
          table: selectedTable,
          rowId: ident.rowId,
          rowKey: ident.rowKey,
        }),
      });
      await loadDatabases(selectedDbId, selectedTable);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete row.');
    }
  }

  async function handleCreateTable(e: FormEvent) {
    e.preventDefault();
    if (!newTableName.trim()) {
      setError('Enter a table name first.');
      return;
    }
    const validColumns = newTableColumns
      .map((c) => ({ ...c, name: c.name.trim() }))
      .filter((c) => c.name.length > 0);
    if (validColumns.length === 0) {
      setError('Add at least one named column.');
      return;
    }
    setCreatingTable(true);
    setError(null);
    try {
      const res = await apiFetch<{ ok: true; dbId: string; tableName: string }>(
        `/api/projects/${projectId}/data/tables`,
        {
          method: 'POST',
          body: JSON.stringify({
            dbId: selectedDbId || undefined,
            tableName: newTableName.trim(),
            columns: validColumns,
          }),
        }
      );
      setShowNewTable(false);
      setNewTableName('');
      setNewTableColumns([
        { name: 'title', type: 'TEXT', notNull: true, defaultValue: '' },
        { name: 'created_at', type: 'DATETIME', notNull: false, defaultValue: 'CURRENT_TIMESTAMP' },
      ]);
      await loadDatabases(res.dbId, res.tableName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create table.');
    } finally {
      setCreatingTable(false);
    }
  }

  async function handleRunSql(e: FormEvent) {
    e.preventDefault();
    if (!selectedDbId || !sqlInput.trim()) return;
    setRunningSql(true);
    setError(null);
    try {
      const res = await apiFetch<SqlConsoleResult>(`/api/projects/${projectId}/data/query`, {
        method: 'POST',
        body: JSON.stringify({
          dbId: selectedDbId,
          sql: sqlInput.trim(),
        }),
      });
      setSqlResult(res);
      if (!res.isReadOnly) {
        await loadDatabases(selectedDbId, selectedTable || undefined);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SQL execution failed.');
    } finally {
      setRunningSql(false);
    }
  }

  function handleExportCsv(cols: string[], dataRows: Array<Record<string, unknown>>, filenameBase: string) {
    const csv = formatRowsAsCsv(cols, dataRows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filenameBase.replace(/[^a-z0-9_-]+/gi, '_') || 'table'}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const columns: SqliteColumnMeta[] = tableMeta?.columns ?? [];
  const queryLower = searchFilter.trim().toLowerCase();
  const visibleRows = queryLower
    ? rows.filter((r) =>
        columns.some((c) => String(r[c.name] ?? '').toLowerCase().includes(queryLower))
      )
    : rows;
  const selectedDbMeta = databases.find((d) => d.id === selectedDbId) ?? null;
  const isExternalDb =
    selectedDbId.startsWith('ext:') || selectedDbId.startsWith('secret:') || selectedEngine !== 'sqlite';
  const persistenceWarning = Boolean(topology?.workspaceStorage?.ephemeralWarning);

  const connectExternalNode = showAddConn ? (
    <form
      onSubmit={handleAddExternalConn}
      className="p-3.5 bg-slate-100/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5 text-left"
    >
      <div className="flex items-center justify-between">
        <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
          <Link2 className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" aria-hidden="true" />
          <span>Connect External PostgreSQL or MySQL</span>
        </div>
        <button
          type="button"
          aria-label="Close external database form"
          onClick={() => setShowAddConn(false)}
          className="inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <input
          type="text"
          aria-label="Connection label"
          value={extLabel}
          onChange={(e) => setExtLabel(e.target.value)}
          placeholder="Label (e.g. Prod Postgres)"
          className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
        />
        <input
          type="password"
          required
          aria-label="Database connection URL"
          value={extUrl}
          onChange={(e) => setExtUrl(e.target.value)}
          placeholder="postgres://user:pass@host:5432/db or mysql://..."
          className="sm:col-span-2 px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
        />
      </div>
      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <span>Encrypted at rest. Private/loopback hosts (localhost, 127.0.0.1, RFC1918) are blocked by SSRF policy.</span>
        <button
          type="submit"
          disabled={addingConn || !extUrl.trim()}
          className="px-3 py-1.5 font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-md disabled:opacity-45 whitespace-nowrap shadow-xs transition-colors"
        >
          {addingConn ? 'Saving...' : 'Save & Inspect'}
        </button>
      </div>
    </form>
  ) : null;

  const provisionCloudNode = showProvisionDb ? (
    <form
      onSubmit={handleProvisionCloudPostgres}
      className="p-3.5 bg-slate-100/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5 text-left"
    >
      <div className="flex items-center justify-between">
        <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
          <Cloud className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" aria-hidden="true" />
          <span>Provision Managed Cloud PostgreSQL</span>
        </div>
        <button
          type="button"
          aria-label="Close provision cloud database form"
          onClick={() => setShowProvisionDb(false)}
          className="inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <p className="text-[11px] text-slate-600 dark:text-slate-300">
        Creates a real managed PostgreSQL database via your workspace&apos;s connected Neon API Key or Supabase OAuth integration and injects <span className="font-mono">DATABASE_URL</span> into this project&apos;s Runtime Secrets automatically.
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-xs text-slate-900 dark:text-slate-100">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="radio"
              name="provisionProvider"
              className="accent-blue-600 dark:accent-blue-500"
              checked={provisionProvider === 'neon'}
              onChange={() => setProvisionProvider('neon')}
            />
            <span>Neon Postgres</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="radio"
              name="provisionProvider"
              className="accent-blue-600 dark:accent-blue-500"
              checked={provisionProvider === 'supabase'}
              onChange={() => setProvisionProvider('supabase')}
            />
            <span>Supabase Postgres</span>
          </label>
        </div>
        <button
          type="submit"
          disabled={provisioningDb}
          className="px-3.5 py-1.5 font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-md disabled:opacity-45 whitespace-nowrap shadow-xs transition-colors"
        >
          {provisioningDb ? 'Provisioning...' : `Provision ${provisionProvider === 'neon' ? 'Neon' : 'Supabase'} DB`}
        </button>
      </div>
    </form>
  ) : null;

  const newTableFormNode = showNewTable ? (
    <form
      onSubmit={handleCreateTable}
      className="p-3.5 bg-slate-100/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3 text-left"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
          <Table2 className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" aria-hidden="true" />
          <span>
            {databases.length === 0
              ? 'Create SQLite Database & Table'
              : `Create New Table (${selectedEngine.toUpperCase()})`}
          </span>
        </div>
        <button
          type="button"
          aria-label="Close new table designer"
          onClick={() => setShowNewTable(false)}
          className="inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div>
        <label htmlFor="new-table-name" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
          Table name (an auto-increment <span className="font-mono">id</span> primary key is added automatically if omitted)
        </label>
        <input
          id="new-table-name"
          type="text"
          value={newTableName}
          onChange={(e) => setNewTableName(e.target.value)}
          placeholder="e.g. tasks, customers, invoices"
          className="w-full sm:max-w-xs px-2.5 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
        />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Columns</span>
          <button
            type="button"
            onClick={() =>
              setNewTableColumns((prev) => [
                ...prev,
                { name: '', type: 'TEXT', notNull: false, defaultValue: '' },
              ])
            }
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <Plus className="w-3 h-3" aria-hidden="true" />
            <span>Add column</span>
          </button>
        </div>
        {newTableColumns.map((col, idx) => (
          <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
            <input
              type="text"
              aria-label={`Column ${idx + 1} name`}
              value={col.name}
              onChange={(e) =>
                setNewTableColumns((prev) =>
                  prev.map((c, i) => (i === idx ? { ...c, name: e.target.value } : c))
                )
              }
              placeholder="column_name"
              className="sm:col-span-4 px-2 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            />
            <select
              aria-label={`Column ${idx + 1} type`}
              value={col.type}
              onChange={(e) =>
                setNewTableColumns((prev) =>
                  prev.map((c, i) => (i === idx ? { ...c, type: e.target.value as AllowedColumnType } : c))
                )
              }
              className="sm:col-span-3 px-2 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            >
              {ALLOWED_COLUMN_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label={`Column ${idx + 1} default value`}
              value={col.defaultValue ?? ''}
              onChange={(e) =>
                setNewTableColumns((prev) =>
                  prev.map((c, i) => (i === idx ? { ...c, defaultValue: e.target.value } : c))
                )
              }
              placeholder="Default (optional)"
              className="sm:col-span-3 px-2 py-1.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            />
            <div className="sm:col-span-2 flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                <input
                  type="checkbox"
                  className="accent-blue-600 dark:accent-blue-500"
                  checked={Boolean(col.notNull)}
                  onChange={(e) =>
                    setNewTableColumns((prev) =>
                      prev.map((c, i) => (i === idx ? { ...c, notNull: e.target.checked } : c))
                    )
                  }
                />
                <span>Not null</span>
              </label>
              {newTableColumns.length > 1 && (
                <button
                  type="button"
                  aria-label={`Remove column ${idx + 1}`}
                  onClick={() =>
                    setNewTableColumns((prev) => prev.filter((_, i) => i !== idx))
                  }
                  className="inline-flex items-center justify-center w-7 h-7 text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50/70 dark:hover:bg-red-950/30 rounded-md transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={() => setShowNewTable(false)}
          className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={creatingTable || !newTableName.trim()}
          className="px-3 py-1.5 font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-md disabled:opacity-50 transition-colors"
        >
          {creatingTable ? 'Creating...' : 'Create table'}
        </button>
      </div>
    </form>
  ) : null;

  if (loading && databases.length === 0) {
    return (
      <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-800 rounded-xl">
        Loading database schema...
      </div>
    );
  }

  if (databases.length === 0) {
    return (
      <div className="space-y-4 text-xs">
        {error && (
          <div role="alert" className="p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-lg">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200 rounded-lg">
            {notice}
          </div>
        )}
        <div className="p-6 text-center border border-dashed border-slate-300 dark:border-slate-700 rounded-xl space-y-3 bg-white dark:bg-slate-900">
          <Database className="w-6 h-6 text-slate-600 dark:text-slate-300 mx-auto" aria-hidden="true" />
          <div className="space-y-1 max-w-md mx-auto">
            <div className="font-semibold text-slate-900 dark:text-slate-100">No database detected in this project yet</div>
            <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
              Create a local SQLite database inside this sandbox, connect an external PostgreSQL or MySQL URL, or provision a managed Cloud Postgres instance.
              {persistenceWarning
                ? ' Local SQLite resets if the host container rebuilds; use Cloud Postgres or an external database for durable production data.'
                : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowNewTable(true);
                setShowAddConn(false);
                setShowProvisionDb(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-lg shadow-xs transition-colors"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Create SQLite database</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowAddConn((v) => !v);
                setShowProvisionDb(false);
                setShowNewTable(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Connect Postgres / MySQL</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowProvisionDb((v) => !v);
                setShowAddConn(false);
                setShowNewTable(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Provision Cloud Postgres</span>
            </button>
            <button
              type="button"
              onClick={() => void loadDatabases()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Scan</span>
            </button>
          </div>
        </div>
        {connectExternalNode}
        {provisionCloudNode}
        {newTableFormNode}
      </div>
    );
  }

  return (
    <div className="space-y-4 text-xs">
      {/* Database & Action Header */}
      <div className="space-y-2.5 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <label htmlFor="data-db-select" className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
              Database
            </label>
            <select
              id="data-db-select"
              value={selectedDbId}
              onChange={(e) => void loadDatabases(e.target.value)}
              className="w-full min-w-0 max-w-sm truncate px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            >
              {databases.map((db) => (
                <option key={db.id} value={db.id}>
                  {db.label} · {db.engine.toUpperCase()}
                  {db.engine === 'sqlite' ? ` (${Math.max(1, Math.round(db.sizeBytes / 1024))} KB)` : ''}
                </option>
              ))}
            </select>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
              · {selectedEngine.toUpperCase()}
            </span>
            {selectedDbId.startsWith('ext:') && (
              <button
                type="button"
                aria-label="Remove external database connection"
                onClick={() => void handleRemoveExternalConn(selectedDbId)}
                className="inline-flex items-center justify-center w-8 h-8 text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50/70 dark:hover:bg-red-950/30 rounded-md shrink-0 transition-colors"
                title="Disconnect external database"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => void loadDatabases(selectedDbId)}
            aria-label="Refresh database tables"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setShowNewTable((v) => !v);
              setShowAddRow(false);
              setShowAddConn(false);
              setShowProvisionDb(false);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>New Table</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowAddConn((v) => !v);
              setShowProvisionDb(false);
              setShowNewTable(false);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
          >
            <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Connect Postgres / MySQL</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowProvisionDb((v) => !v);
              setShowAddConn(false);
              setShowNewTable(false);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
          >
            <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Provision Cloud Postgres</span>
          </button>

          <button
            type="button"
            aria-pressed={showSqlConsole}
            onClick={() => setShowSqlConsole((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 font-medium border rounded-lg whitespace-nowrap transition-colors ${
              showSqlConsole
                ? 'bg-blue-600 text-white border-blue-600 dark:bg-blue-500 dark:border-blue-500'
                : 'border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
            <span>SQL Console</span>
          </button>

          {selectedTable && columns.length > 0 && (
            <button
              type="button"
              onClick={() =>
                handleExportCsv(
                  columns.map((c) => c.name),
                  visibleRows,
                  selectedTable
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </button>
          )}

          {selectedTable && (
            <button
              type="button"
              onClick={() => {
                setNewRowValues({});
                setShowAddRow((v) => !v);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-lg whitespace-nowrap shadow-xs transition-colors"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Add row</span>
            </button>
          )}
        </div>
      </div>

        <div className="p-2.5 rounded-lg bg-slate-100/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 flex items-start gap-2">
          <Database className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            {isExternalDb ? (
              <>
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  External / Managed {selectedEngine.toUpperCase()}
                </span>{' '}
                — stored outside this container and persists across container rebuilds.
              </>
            ) : (
              <>
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  App Sandbox SQLite ({selectedDbMeta?.relPath || 'local file'})
                </span>{' '}
                — lives on the app workspace disk.{' '}
                {persistenceWarning
                  ? 'Container rebuilds wipe local disk unless RELAY_PERSIST_DATABASE_URL is configured or you connect Cloud Postgres above.'
                  : 'PostgreSQL cloud backup is enabled on this host.'}
              </>
            )}
          </span>
        </div>

      {notice && (
        <div role="status" className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200 rounded-lg">
          {notice}
        </div>
      )}

      {(error || connectionError) && (
        <div role="alert" className="p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-lg flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error || connectionError}</span>
        </div>
      )}

      {connectExternalNode}
      {provisionCloudNode}
      {newTableFormNode}

      {/* Safe SQL Console */}
      {showSqlConsole && (
        <div className="p-3.5 bg-slate-100/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              SQL Console ({selectedEngine.toUpperCase()}) <span className="font-normal text-slate-500 dark:text-slate-400">· Single-statement execution (max 200 rows)</span>
            </span>
            <button
              type="button"
              aria-label="Close SQL console"
              onClick={() => setShowSqlConsole(false)}
              className="inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          <form onSubmit={handleRunSql} className="space-y-2">
            <textarea
              rows={3}
              aria-label="SQL query statement"
              value={sqlInput}
              onChange={(e) => setSqlInput(e.target.value)}
              placeholder={defaultSqlFor(selectedEngine, selectedTable || undefined)}
              className="w-full p-2.5 font-mono text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Administrative directives (ATTACH, CREATE EXTENSION, DROP DATABASE, INTO OUTFILE) are blocked.
              </span>
              <button
                type="submit"
                disabled={runningSql || !sqlInput.trim()}
                className="px-3 py-1.5 font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-md disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                {runningSql ? 'Running...' : 'Run SQL'}
              </button>
            </div>
          </form>

          {sqlResult && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-white dark:bg-slate-950">
              <div className="px-3 py-1.5 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                <span>
                  {sqlResult.isReadOnly
                    ? `${sqlResult.totalReturned} row(s) returned${sqlResult.truncated ? ' (capped at 200)' : ''}`
                    : `${sqlResult.changes} row(s) affected`}
                </span>
                <div className="flex items-center gap-3">
                  <span>{sqlResult.durationMs} ms</span>
                  {sqlResult.isReadOnly && sqlResult.columns.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleExportCsv(sqlResult.columns, sqlResult.rows, 'sql_result')}
                      className="text-slate-900 dark:text-slate-100 font-medium hover:underline"
                    >
                      Download CSV
                    </button>
                  )}
                </div>
              </div>
              {sqlResult.isReadOnly && (
                <div className="overflow-x-auto max-h-56">
                  {sqlResult.columns.length === 0 ? (
                    <div className="p-3 text-center text-slate-500 dark:text-slate-400">Query returned 0 rows.</div>
                  ) : (
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        <tr>
                          {sqlResult.columns.map((col, cIdx) => (
                            <th key={`${col}_${cIdx}`} className="px-2.5 py-1.5 font-semibold whitespace-nowrap">
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums text-slate-900 dark:text-slate-100">
                        {sqlResult.rows.map((r, rIdx) => (
                          <tr key={rIdx}>
                            {sqlResult.columns.map((col, cIdx) => {
                              const val = r[col];
                              return (
                                <td key={`${col}_${cIdx}`} className="px-2.5 py-1.5 max-w-[200px] truncate font-mono text-[11px]">
                                  {val === null || val === undefined ? (
                                    <span className="text-slate-500 dark:text-slate-400 italic">NULL</span>
                                  ) : (
                                    String(val)
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Table Selector Strip */}
      {tables.length === 0 ? (
        <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-500 dark:text-slate-400 text-center">
          {connectionError
            ? 'Unable to inspect tables while connection is failing.'
            : `This ${selectedEngine.toUpperCase()} database contains 0 user tables yet. Use + New Table above to create one.`}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {tables.map((t) => (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => {
                    setSelectedTable(t.name);
                    setEditingRowKey(null);
                    setShowAddRow(false);
                    setSqlInput(defaultSqlFor(selectedEngine, t.name));
                    void loadRows(selectedDbId, t.name);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border font-mono text-[11px] transition-colors ${
                    selectedTable === t.name
                      ? 'bg-blue-600 text-white border-blue-600 dark:bg-blue-500 dark:border-blue-500 font-semibold shadow-xs'
                      : 'bg-slate-100/70 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>{t.name}</span>
                  <span className="opacity-75 tabular-nums">({t.rowCount})</span>
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-52">
              <Search className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 absolute left-2.5 top-2" aria-hidden="true" />
              <input
                type="search"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Filter rows..."
                aria-label="Filter table rows"
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
              />
            </div>
          </div>

          {/* Add Row Inline Form */}
          {showAddRow && columns.length > 0 && (
            <form onSubmit={handleInsertRow} className="p-3 bg-slate-100/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Insert into <span className="font-mono">{selectedTable}</span>
                </span>
                <button
                  type="button"
                  aria-label="Close insert form"
                  onClick={() => setShowAddRow(false)}
                  className="inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {columns.map((col) => (
                  <div key={col.name}>
                    <label className="block text-[11px] font-mono text-slate-500 dark:text-slate-400 mb-1">
                      {col.name} <span className="opacity-70">{col.type}{col.pk ? ' PK' : ''}</span>
                    </label>
                    <input
                      type="text"
                      value={newRowValues[col.name] ?? ''}
                      onChange={(e) =>
                        setNewRowValues((prev) => ({ ...prev, [col.name]: e.target.value }))
                      }
                      placeholder={col.pk ? 'Auto if blank' : col.dflt_value ? `Default: ${col.dflt_value}` : ''}
                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                    />
                  </div>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={savingRow}
                  className="px-3 py-1.5 font-medium bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-400 shadow-xs rounded-md disabled:opacity-50 transition-colors"
                >
                  {savingRow ? 'Saving...' : 'Insert row'}
                </button>
              </div>
            </form>
          )}

          {/* Data Grid */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-white dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-100 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  <tr>
                    {columns.map((col) => (
                      <th key={col.name} className="px-3 py-2 font-semibold whitespace-nowrap">
                        {col.name}{col.pk ? ' *' : ''}
                      </th>
                    ))}
                    <th className="px-3 py-2 text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums text-slate-900 dark:text-slate-100">
                  {visibleRows.length === 0 ? (
                    <tr>
                      <td colSpan={Math.max(1, columns.length + 1)} className="px-3 py-6 text-center text-slate-500 dark:text-slate-400">
                        {rows.length === 0 ? 'No rows in this table yet.' : 'No rows match your filter.'}
                      </td>
                    </tr>
                  ) : (
                    visibleRows.map((row, idx) => {
                      const ident = getRowIdentifier(row);
                      const rowReactKey = ident.displayKey ? `${ident.displayKey}_${idx}` : `row_${idx}`;
                      const isEditing = ident.canMutate && editingRowKey === ident.displayKey;
                      return (
                        <tr key={rowReactKey} className="hover:bg-slate-100/60 dark:hover:bg-slate-800">
                          {columns.map((col) => {
                            const val = row[col.name];
                            const isNum = /INT|REAL|FLOA|DOUB|NUM/i.test(col.type);
                            return (
                              <td
                                key={col.name}
                                className={`px-3 py-2 max-w-[220px] truncate ${isNum ? 'font-mono' : ''}`}
                                title={val === null || val === undefined ? 'NULL' : String(val)}
                              >
                                {isEditing && !col.pk ? (
                                  <input
                                    type="text"
                                    aria-label={`Edit ${col.name}`}
                                    value={editRowValues[col.name] ?? (val === null || val === undefined ? '' : String(val))}
                                    onChange={(e) =>
                                      setEditRowValues((prev) => ({ ...prev, [col.name]: e.target.value }))
                                    }
                                    className="w-full min-w-[90px] px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 dark:focus:border-blue-400"
                                  />
                                ) : val === null || val === undefined ? (
                                  <span className="text-slate-500 dark:text-slate-400 italic">NULL</span>
                                ) : (
                                  String(val)
                                )}
                              </td>
                            );
                          })}
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            {isEditing ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  aria-label={`Save row ${ident.displayKey}`}
                                  onClick={() => void handleSaveEditRow(ident)}
                                  className="inline-flex items-center justify-center w-7 h-7 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 rounded-md transition-colors"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  aria-label="Cancel edit"
                                  onClick={() => {
                                    setEditingRowKey(null);
                                    setEditRowValues({});
                                  }}
                                  className="inline-flex items-center justify-center w-7 h-7 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={!ident.canMutate}
                                  title={!ident.canMutate ? 'Table has no primary key; use SQL Console' : undefined}
                                  aria-label={`Edit row ${ident.displayKey || idx}`}
                                  onClick={() => {
                                    const init: Record<string, string> = {};
                                    for (const c of columns) {
                                      if (!c.pk) init[c.name] = row[c.name] === null || row[c.name] === undefined ? '' : String(row[c.name]);
                                    }
                                    setEditRowValues(init);
                                    setEditingRowKey(ident.displayKey);
                                  }}
                                  className="inline-flex items-center justify-center w-7 h-7 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 rounded-md transition-colors"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={!ident.canMutate}
                                  title={!ident.canMutate ? 'Table has no primary key; use SQL Console' : undefined}
                                  aria-label={`Delete row ${ident.displayKey || idx}`}
                                  onClick={() => void handleDeleteRow(ident)}
                                  className="inline-flex items-center justify-center w-7 h-7 text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50/70 dark:hover:bg-red-950/30 disabled:opacity-30 rounded-md transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div className="px-3 py-1.5 bg-slate-100 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex justify-between tabular-nums">
              <span>Showing {visibleRows.length} of {totalRows} row(s)</span>
              <span>
                {selectedEngine.toUpperCase()} · {columns.length} column(s)
                {tableMeta?.primaryKeyColumn ? ` · PK: ${tableMeta.primaryKeyColumn}` : ''}
              </span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
