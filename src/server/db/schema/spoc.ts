/**
 * Admin Addon — SPOC (Single Point of Contact) test portal.
 *
 * SPOC accounts can only sign in when the admin has enabled the SPOC login
 * toggle, can only attend published SPOC tests, and can only view their own
 * aggregate marks (never correct answers or answer keys).
 */

import { SPOC_TEST_STATUSES, type SpocTestStatus } from '@ims/shared';
import { bool, check, enumStr, id, index, inList, instant, int, json, ref, sql, str, table, timestamps, uniqueIndex } from '../dialect';
import { users } from './users';

export const spocProfiles = table(
  'spoc_profiles',
  {
    id: id(),
    userId: ref('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    contactEmail: str('contact_email'),
    organization: str('organization'),
    department: str('department'),
    designation: str('designation'),
    domain: str('domain'),
    /** Optional cohort / batch label from Excel upload to scope tests. */
    groupName: str('group_name'),
    createdById: ref('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('spoc_profiles_user_unique').on(t.userId),
    index('spoc_profiles_group_idx').on(t.groupName),
  ],
);

export const spocTests = table(
  'spoc_tests',
  {
    id: id(),
    title: str('title').notNull(),
    description: str('description'),
    instructions: str('instructions'),
    status: enumStr('status', SPOC_TEST_STATUSES).$type<SpocTestStatus>().notNull().default('draft'),
    durationMinutes: int('duration_minutes').notNull().default(30),
    passPercent: int('pass_percent').notNull().default(40),
    maxAttempts: int('max_attempts').notNull().default(1),
    shuffleQuestions: bool('shuffle_questions').notNull().default(true),
    /** Null = available to all SPOC accounts; otherwise matches spoc_profiles.group_name. */
    targetGroup: str('target_group'),
    availableFrom: instant('available_from'),
    availableUntil: instant('available_until'),
    totalMarks: int('total_marks').notNull().default(0),
    publishedAt: instant('published_at'),
    createdById: ref('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    index('spoc_tests_status_idx').on(t.status),
    check('spoc_tests_status_check', inList(t.status, SPOC_TEST_STATUSES)),
    check('spoc_tests_duration_range', sql`${t.durationMinutes} between 1 and 600`),
    check('spoc_tests_pass_range', sql`${t.passPercent} between 0 and 100`),
    check('spoc_tests_attempts_range', sql`${t.maxAttempts} between 1 and 20`),
    check('spoc_tests_window', sql`${t.availableFrom} is null or ${t.availableUntil} is null or ${t.availableUntil} > ${t.availableFrom}`),
  ],
);

export const spocTestQuestions = table(
  'spoc_test_questions',
  {
    id: id(),
    testId: ref('test_id')
      .notNull()
      .references(() => spocTests.id, { onDelete: 'cascade' }),
    position: int('position').notNull().default(0),
    text: str('text').notNull(),
    marks: int('marks').notNull().default(1),
    isActive: bool('is_active').notNull().default(true),
    ...timestamps(),
  },
  (t) => [
    index('spoc_test_questions_test_idx').on(t.testId, t.position),
    check('spoc_test_questions_marks_range', sql`${t.marks} between 1 and 100`),
  ],
);

export const spocTestOptions = table(
  'spoc_test_options',
  {
    id: id(),
    questionId: ref('question_id')
      .notNull()
      .references(() => spocTestQuestions.id, { onDelete: 'cascade' }),
    position: int('position').notNull().default(0),
    text: str('text').notNull(),
    isCorrect: bool('is_correct').notNull().default(false),
  },
  (t) => [
    index('spoc_test_options_question_idx').on(t.questionId, t.position),
    uniqueIndex('spoc_test_options_one_correct').on(t.questionId).where(sql`is_correct = true`),
  ],
);

export const spocTestAttempts = table(
  'spoc_test_attempts',
  {
    id: id(),
    testId: ref('test_id')
      .notNull()
      .references(() => spocTests.id, { onDelete: 'cascade' }),
    spocUserId: ref('spoc_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    attemptNumber: int('attempt_number').notNull(),
    questionOrder: json<string[]>('question_order').notNull(),
    startedAt: instant('started_at').notNull(),
    deadlineAt: instant('deadline_at').notNull(),
    submittedAt: instant('submitted_at'),
    autoSubmitted: bool('auto_submitted').notNull().default(false),
    score: int('score'),
    totalMarks: int('total_marks'),
    percentBps: int('percent_bps'),
    passed: bool('passed'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('spoc_test_attempts_number_unique').on(t.testId, t.spocUserId, t.attemptNumber),
    index('spoc_test_attempts_user_idx').on(t.spocUserId),
    check('spoc_test_attempts_number_positive', sql`${t.attemptNumber} >= 1`),
    check('spoc_test_attempts_score_range', sql`${t.score} is null or (${t.score} >= 0 and ${t.score} <= ${t.totalMarks})`),
    check('spoc_test_attempts_graded_together', sql`(${t.submittedAt} is null) = (${t.score} is null)`),
  ],
);

export const spocTestAnswers = table(
  'spoc_test_answers',
  {
    id: id(),
    attemptId: ref('attempt_id')
      .notNull()
      .references(() => spocTestAttempts.id, { onDelete: 'cascade' }),
    questionId: ref('question_id')
      .notNull()
      .references(() => spocTestQuestions.id, { onDelete: 'cascade' }),
    optionId: ref('option_id').references(() => spocTestOptions.id, { onDelete: 'set null' }),
    isCorrect: bool('is_correct').notNull().default(false),
    marksAwarded: int('marks_awarded').notNull().default(0),
    answeredAt: instant('answered_at').notNull(),
  },
  (t) => [
    uniqueIndex('spoc_test_answers_attempt_question_unique').on(t.attemptId, t.questionId),
    check('spoc_test_answers_marks_nonneg', sql`${t.marksAwarded} >= 0`),
  ],
);

export type SpocProfile = typeof spocProfiles.$inferSelect;
export type SpocTest = typeof spocTests.$inferSelect;
export type SpocTestAttempt = typeof spocTestAttempts.$inferSelect;
