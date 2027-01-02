import { sql } from 'drizzle-orm';
import { pgTable, serial, text, timestamp, integer, boolean, uniqueIndex, pgEnum, index, jsonb, primaryKey } from 'drizzle-orm/pg-core';

export const applicationStatusEnum = pgEnum('applicationStatus', [
  'saved', 'applied', 'interviewing', 'offer', 'rejected', 'archived'
]);

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name'),
  password: text('password').notNull(),
  verifiedAt: timestamp('verifiedAt', { withTimezone: true }),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
});

export const accountCodes = pgTable('accountCodes', {
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  purpose: text('purpose').notNull(),
  digest: text('digest').notNull(),
  issued: timestamp('issued', { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.userId, table.purpose] })]);

export const accountEvents = pgTable('accountEvents', {
  id: serial('id').primaryKey(),
  userId: integer('userId').notNull().references(() => users.id, { onDelete: 'cascade' }),
  event: text('event').notNull(),
  createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
}, table => [index('account_events_user_idx').on(table.userId, table.id.desc())]);

export const userProfileUrls = pgTable('userProfileUrls', {
  id: serial('id').primaryKey(),
  userId: integer('userId')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  url: text('url').notNull(),
  websiteName: text('websiteName'),
  isActive: boolean('isActive').default(true),
  lastScrapedAt: timestamp('lastScrapedAt'),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index('user_profile_urls_user_id_idx').on(table.userId),
}));

export const jobListings = pgTable('jobListings', {
  id: serial('id').primaryKey(),
  url: text('url').notNull().unique(),
  title: text('title').notNull(),
  company: text('company'),
  location: text('location'),
  description: text('description'),
  salaryMin: integer('salaryMin'),
  salaryMax: integer('salaryMax'),
  postedDate: timestamp('postedDate'),
  scrapedAt: timestamp('scrapedAt').defaultNow().notNull(),
  sourceWebsite: text('sourceWebsite'),
  externalId: text('externalId'),
}, table => [
  uniqueIndex('posting_site_id_idx').on(table.sourceWebsite, table.externalId)
    .where(sql`${table.sourceWebsite} IN ('naukri','wellfound')`),
]);

export const applications = pgTable(
  'applications',
  {
    id: serial('id').primaryKey(),
    userId: integer('userId')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    jobListingId: integer('jobListingId')
      .references(() => jobListings.id, { onDelete: 'cascade' })
      .notNull(),
    status: applicationStatusEnum('status').notNull().default('saved'),
    appliedDate: timestamp('appliedDate'),
    notes: text('notes'),
    tags: text('tags').array().notNull().default([]),
    priority: text('priority').notNull().default('none'),
    snapshot: jsonb('snapshot'),
    reminderAt: timestamp('reminderAt', { withTimezone: true }),
    reminderSent: boolean('reminderSent').default(false),
    reminderVersion: integer('reminderVersion').notNull().default(0),
    reminderDispatchedAt: timestamp('reminderDispatchedAt', { withTimezone: true }),
    createdAt: timestamp('createdAt').defaultNow().notNull(),
    updatedAt: timestamp('updatedAt').defaultNow().notNull(),
  },
  (table) => ({
    uniqueUserJob: uniqueIndex('unique_user_job').on(table.userId, table.jobListingId),
    userIdIdx: index('applications_user_id_idx').on(table.userId),
    jobListingIdIdx: index('applications_job_listing_id_idx').on(table.jobListingId),
    statusIdx: index('applications_status_idx').on(table.status),
  })
);

export const distinctApplications = pgTable('distinctApplications', {
  firstId: integer('firstId').notNull().references(() => applications.id, { onDelete: 'cascade' }),
  secondId: integer('secondId').notNull().references(() => applications.id, { onDelete: 'cascade' }),
}, table => [primaryKey({ columns: [table.firstId, table.secondId] })]);

export const reminderAttempts = pgTable('reminderAttempts', {
  id: serial('id').primaryKey(),
  applicationId: integer('applicationId').references(() => applications.id, { onDelete: 'cascade' }).notNull(),
  version: integer('version').notNull(),
  scheduledAt: timestamp('scheduledAt', { withTimezone: true }).notNull(),
  attemptedAt: timestamp('attemptedAt', { withTimezone: true }).defaultNow().notNull(),
  sent: boolean('sent').notNull(),
}, table => ({ byApplication: index('reminder_attempts_application_idx').on(table.applicationId, table.version, table.id.desc()) }));

export const applicationStatusHistory = pgTable('applicationStatusHistory', {
  id: serial('id').primaryKey(),
  applicationId: integer('applicationId')
    .references(() => applications.id, { onDelete: 'cascade' })
    .notNull(),
  status: applicationStatusEnum('status').notNull(),
  changedAt: timestamp('changedAt').defaultNow().notNull(),
}, (table) => ({
  applicationIdIdx: index('application_status_history_application_id_idx').on(table.applicationId),
}));

export const sessions = pgTable('sessions', {
  tokenHash: text('tokenHash').primaryKey(),
  userId: integer('userId').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  expiresAt: timestamp('expiresAt', { withTimezone: true }).notNull(),
}, (table) => ({
  expiresAtIdx: index('sessions_expiry_idx').on(table.expiresAt),
  userIdIdx: index('sessions_user_idx').on(table.userId),
}));
