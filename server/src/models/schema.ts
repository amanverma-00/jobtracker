import { pgTable, serial, text, timestamp, integer, boolean, uniqueIndex, pgEnum, index, jsonb } from 'drizzle-orm/pg-core';

export const applicationStatusEnum = pgEnum('applicationStatus', [
  'saved', 'applied', 'interviewing', 'offer', 'rejected', 'archived'
]);

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name'),
  password: text('password').notNull(),
  createdAt: timestamp('createdAt').defaultNow().notNull(),
});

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
});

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
}, (table) => ({ expiresAtIdx: index('sessions_expiry_idx').on(table.expiresAt) }));
