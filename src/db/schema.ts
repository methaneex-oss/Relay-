import { relations } from 'drizzle-orm';
import { integer, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  name: text('name').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow(),
});

export const cloudSnapshots = pgTable('cloud_snapshots', {
  id: text('id').primaryKey(),
  dbB64: text('db_b64').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const cloudBlobs = pgTable('cloud_blobs', {
  digest: text('digest').primaryKey(),
  contentB64: text('content_b64').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, () => ({}));
