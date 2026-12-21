import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertAllowlistedIdentifier,
  buildSafeDeleteQuery,
  buildSafeInsertQuery,
  buildSafeSelectQuery,
  buildSafeUpdateQuery,
  isSqliteDatabaseFilename,
  quoteSqliteIdentifier,
  type SqliteColumnMeta,
} from './databaseInspector';

const SAMPLE_COLS: SqliteColumnMeta[] = [
  { cid: 0, name: 'id', type: 'INTEGER', notnull: 1, dflt_value: null, pk: 1 },
  { cid: 1, name: 'title', type: 'TEXT', notnull: 1, dflt_value: null, pk: 0 },
  { cid: 2, name: 'amount', type: 'INTEGER', notnull: 0, dflt_value: '0', pk: 0 },
];

test('isSqliteDatabaseFilename matches project SQLite databases and ignores dependencies and WAL sidecars', () => {
  assert.equal(isSqliteDatabaseFilename('app.db'), true);
  assert.equal(isSqliteDatabaseFilename('data/app.sqlite3'), true);
  assert.equal(isSqliteDatabaseFilename('data/app.db-wal'), false);
  assert.equal(isSqliteDatabaseFilename('node_modules/pkg/test.db'), false);
  assert.equal(isSqliteDatabaseFilename('server.js'), false);
});

test('assertAllowlistedIdentifier and quoteSqliteIdentifier prevent SQL injection via identifiers', () => {
  assert.equal(quoteSqliteIdentifier('users'), '"users"');
  assert.equal(quoteSqliteIdentifier('weird"name'), '"weird""name"');
  assert.throws(() => quoteSqliteIdentifier(''));
  assert.throws(() => quoteSqliteIdentifier('bad\x00name'));

  assert.equal(assertAllowlistedIdentifier('items', ['users', 'items']), 'items');
  assert.throws(() => assertAllowlistedIdentifier('items; DROP TABLE users;--', ['users', 'items']));
});

test('buildSafeSelectQuery, insert, update, and delete always parameterize values and validate schema', () => {
  const sel = buildSafeSelectQuery({
    table: 'items',
    allowlistedTables: ['users', 'items'],
    allowlistedColumns: ['id', 'title', 'amount'],
    limit: 500,
    offset: -10,
  });
  assert.equal(sel.sql, 'SELECT rowid AS _rowid_, "id", "title", "amount" FROM "items" ORDER BY rowid DESC LIMIT ? OFFSET ?');
  assert.deepEqual(sel.params, [200, 0]);

  const ins = buildSafeInsertQuery({
    table: 'items',
    allowlistedTables: ['items'],
    columns: SAMPLE_COLS,
    values: { id: '', title: "O'Reilly", amount: '42' },
  });
  assert.equal(ins.sql, 'INSERT INTO "items" ("title", "amount") VALUES (?, ?)');
  assert.deepEqual(ins.params, ["O'Reilly", 42]);

  assert.throws(() =>
    buildSafeInsertQuery({
      table: 'items',
      allowlistedTables: ['items'],
      columns: SAMPLE_COLS,
      values: { hacked_col: '1' },
    })
  );

  const upd = buildSafeUpdateQuery({
    table: 'items',
    allowlistedTables: ['items'],
    columns: SAMPLE_COLS,
    rowId: 7,
    updates: { title: 'Updated' },
  });
  assert.equal(upd.sql, 'UPDATE "items" SET "title" = ? WHERE rowid = ?');
  assert.deepEqual(upd.params, ['Updated', 7]);

  const del = buildSafeDeleteQuery({
    table: 'items',
    allowlistedTables: ['items'],
    rowId: 7,
  });
  assert.equal(del.sql, 'DELETE FROM "items" WHERE rowid = ?');
  assert.deepEqual(del.params, [7]);
});

import {
  buildSafeCreateTableSql,
  formatRowsAsCsv,
  validateSafeUserSqlQuery,
} from './databaseInspector';

test('buildSafeCreateTableSql creates safe autoincrement id and validates identifiers/types', () => {
  const sql = buildSafeCreateTableSql({
    tableName: 'tasks',
    columns: [
      { name: 'title', type: 'TEXT', notNull: true },
      { name: 'priority', type: 'INTEGER', defaultValue: '1' },
      { name: 'completed', type: 'BOOLEAN', defaultValue: '0' },
    ],
  });
  assert.equal(
    sql,
    'CREATE TABLE "tasks" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "title" TEXT NOT NULL, "priority" INTEGER DEFAULT 1, "completed" INTEGER DEFAULT 0)'
  );
  assert.throws(() => buildSafeCreateTableSql({ tableName: 'sqlite_master', columns: [{ name: 'a', type: 'TEXT' }] }));
  assert.throws(() => buildSafeCreateTableSql({ tableName: 'bad-name', columns: [{ name: 'a', type: 'TEXT' }] }));
});

test('validateSafeUserSqlQuery allows single read/write queries and blocks multi-statements and ATTACH', () => {
  const okRead = validateSafeUserSqlQuery('SELECT * FROM items;');
  assert.equal(okRead.ok, true);
  if (okRead.ok) {
    assert.equal(okRead.isReadOnly, true);
    assert.equal(okRead.sql, 'SELECT * FROM items');
  }

  const okWrite = validateSafeUserSqlQuery("INSERT INTO items (title) VALUES ('a;b')");
  assert.equal(okWrite.ok, true);
  if (okWrite.ok) assert.equal(okWrite.isReadOnly, false);

  assert.equal(validateSafeUserSqlQuery('SELECT 1; DROP TABLE users;').ok, false);
  assert.equal(validateSafeUserSqlQuery("ATTACH DATABASE '/tmp/x.db' AS x").ok, false);
});

test('formatRowsAsCsv escapes quotes and neutralizes formula injection prefixes', () => {
  const csv = formatRowsAsCsv(
    ['name', 'formula', 'note'],
    [{ name: 'Alice', formula: '=SUM(A1:A2)', note: 'hi, "there"' }]
  );
  assert.equal(csv, 'name,formula,note\r\nAlice,\'=SUM(A1:A2),"hi, ""there"""');
});

import {
  buildEngineDeleteByKeyQuery,
  buildEngineSelectQuery,
  buildEngineUpdateByKeyQuery,
  quoteIdentifierForEngine,
  validateExternalDatabaseUrl,
} from './databaseInspector';

test('validateExternalDatabaseUrl validates Postgres/MySQL URLs and blocks SSRF loopback/private IPs', () => {
  const pgOk = validateExternalDatabaseUrl('postgresql://appuser:secret@db.example.com:5432/prod_app');
  assert.equal(pgOk.ok, true);
  if (pgOk.ok) {
    assert.equal(pgOk.engine, 'postgres');
    assert.equal(pgOk.sanitizedLabel, 'postgres://db.example.com:5432/prod_app');
  }

  const myOk = validateExternalDatabaseUrl('mysql://user:pw@mysql.example.net/orders');
  assert.equal(myOk.ok, true);
  if (myOk.ok) assert.equal(myOk.engine, 'mysql');

  assert.equal(validateExternalDatabaseUrl('postgres://user:pw@127.0.0.1:5432/db').ok, false);
  assert.equal(validateExternalDatabaseUrl('mysql://user:pw@169.254.169.254/db').ok, false);
  assert.equal(validateExternalDatabaseUrl('https://db.example.com/db').ok, false);
});

test('multi-engine builders produce dialect-safe Postgres and MySQL parameterized SQL', () => {
  assert.equal(quoteIdentifierForEngine('my`col', 'mysql'), '`my``col`');

  const pgSel = buildEngineSelectQuery({
    engine: 'postgres',
    table: 'items',
    allowlistedTables: ['items'],
    allowlistedColumns: ['id', 'title'],
    primaryKeyColumn: 'id',
    limit: 25,
    offset: 50,
  });
  assert.equal(pgSel.sql, 'SELECT "id", "title" FROM "items" ORDER BY "id" DESC LIMIT $1 OFFSET $2');

  const pgUpd = buildEngineUpdateByKeyQuery({
    engine: 'postgres',
    table: 'items',
    allowlistedTables: ['items'],
    columns: SAMPLE_COLS,
    primaryKeyColumn: 'id',
    primaryKeyValue: '42',
    updates: { title: 'Pg Row', amount: '9' },
  });
  assert.equal(pgUpd.sql, 'UPDATE "items" SET "title" = $1, "amount" = $2 WHERE "id" = $3');
  assert.deepEqual(pgUpd.params, ['Pg Row', 9, 42]);

  const myDel = buildEngineDeleteByKeyQuery({
    engine: 'mysql',
    table: 'items',
    allowlistedTables: ['items'],
    columns: SAMPLE_COLS,
    primaryKeyColumn: 'id',
    primaryKeyValue: 42,
  });
  assert.equal(myDel.sql, 'DELETE FROM `items` WHERE `id` = ?');
  assert.deepEqual(myDel.params, [42]);

  const pgCreate = buildSafeCreateTableSql({
    tableName: 'events',
    engine: 'postgres',
    columns: [{ name: 'name', type: 'TEXT', notNull: true }],
  });
  assert.equal(pgCreate, 'CREATE TABLE "events" ("id" SERIAL PRIMARY KEY, "name" TEXT NOT NULL)');

  assert.equal(validateSafeUserSqlQuery("COPY users FROM PROGRAM 'id'").ok, false);
  assert.equal(validateSafeUserSqlQuery('DROP DATABASE prod;').ok, false);
});

import { ensureUniqueDatabaseCandidates } from './databaseInspector';

test('ensureUniqueDatabaseCandidates disambiguates colliding ids and labels without mutating unique items', () => {
  const unique = [
    { id: 'sandbox:sbx_1:app.db', label: 'app.db (main)' },
    { id: 'hosted:app.db', label: 'app.db (live hosted)' },
  ];
  assert.deepEqual(ensureUniqueDatabaseCandidates(unique), unique);

  const colliding = [
    { id: 'sandbox:app.db', label: 'app.db (main)' },
    { id: 'sandbox:app.db', label: 'app.db (main)' },
    { id: 'sandbox:app.db', label: 'app.db (deploy)' },
  ];
  assert.deepEqual(ensureUniqueDatabaseCandidates(colliding), [
    { id: 'sandbox:app.db', label: 'app.db (main)' },
    { id: 'sandbox:app.db#2', label: 'app.db (main) #2' },
    { id: 'sandbox:app.db#3', label: 'app.db (deploy)' },
  ]);
});

