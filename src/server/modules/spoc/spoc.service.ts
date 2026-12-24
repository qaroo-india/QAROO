/**
 * Admin Addon — SPOC accounts, Excel credential & question import, tests, and
 * marks-only SPOC test delivery.
 *
 * Security invariants:
 *   1. `isCorrect` NEVER leaves the server in any SPOC test paper or SPOC result.
 *   2. SPOC result payload contains aggregate score / marks ONLY — no answers or
 *      per-question right/wrong feedback.
 *   3. Admin toggling `spocLoginEnabled = false` blocks SPOC login AND SPOC
 *      portal API calls immediately.
 */

import { randomInt } from 'node:crypto';
import {
  spocAnswerSchema,
  spocCreateUserSchema,
  spocQuestionSchema,
  spocResetPasswordSchema,
  spocSettingsSchema,
  spocTestSchema,
  spocTestStatusSchema,
  type SpocAttemptAdminRow,
  type SpocCreatedCredential,
  type SpocCredentialImportResult,
  type SpocCredentialPreviewResult,
  type SpocMarkResult,
  type SpocPaper,
  type SpocPortalTestDto,
  type SpocTestDetail,
  type SpocTestDto,
  type SpocUserDto,
} from '@ims/shared';
import { and, asc, count, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { db } from '../../db';
import { qualified } from '../../db/dialect';
import { affected, first, one, rawOne } from '../../db/query';
import {
  INSTITUTE_SETTINGS_ID,
  instituteSettings,
  spocProfiles,
  spocTestAnswers,
  spocTestAttempts,
  spocTestOptions,
  spocTestQuestions,
  spocTests,
  users,
  type SpocTest,
  type SpocTestAttempt,
} from '../../db/schema';
import { recordAudit } from '../../services/audit';
import { getSettings, loadSettings } from '../../services/settings';
import { ApiError } from '../../utils/ApiError';
import type { RequestContext } from '../../utils/context';
import { containsText } from '../../utils/pagination';
import { hashPassword } from '../auth/password';
import { revokeAllForUser } from '../auth/tokens';
import { parseQuestionSheet, type SkippedQuestionRow } from '../recruitment/questionSheet';
import { generateSpocPassword, parseSpocCredentialSheet } from './credentialSheet';
import { parseSpocTestWorkbook } from './testWorkbook';

const GRACE_MS = 30_000;

/* ------------------------------------------------------------------ *
 * Admin: SPOC login toggle setting
 * ------------------------------------------------------------------ */

export async function getSpocSettings() {
  return { spocLoginEnabled: Boolean(getSettings().spocLoginEnabled) };
}

export async function updateSpocSettings(ctx: RequestContext, raw: unknown) {
  const input = spocSettingsSchema.parse(raw ?? {});
  const updated = await db.transaction(async (tx) => {
    const row = one(
      await tx
        .update(instituteSettings)
        .set({ spocLoginEnabled: input.spocLoginEnabled, updatedById: ctx.actorId || null })
        .where(eq(instituteSettings.id, INSTITUTE_SETTINGS_ID))
        .returning(),
    );
    await recordAudit(tx, ctx, {
      action: 'update',
      entityType: 'settings',
      entityId: INSTITUTE_SETTINGS_ID,
      summary: `${input.spocLoginEnabled ? 'Enabled' : 'Disabled'} SPOC login form on CRM Login`,
      after: { spocLoginEnabled: input.spocLoginEnabled },
    });
    return row;
  });
  await loadSettings();
  return { spocLoginEnabled: Boolean(updated.spocLoginEnabled) };
}

/* ------------------------------------------------------------------ *
 * Admin: SPOC credentials & Excel upload
 * ------------------------------------------------------------------ */

export async function listSpocUsers(q?: string): Promise<SpocUserDto[]> {
  const conditions = [eq(users.accountType, 'spoc')];
  if (q && q.trim()) {
    const term = q.trim();
    conditions.push(
      or(
        containsText(users.name, term),
        containsText(users.email, term),
        containsText(spocProfiles.contactEmail, term),
        containsText(spocProfiles.organization, term),
        containsText(spocProfiles.department, term),
        containsText(spocProfiles.domain, term),
        containsText(spocProfiles.groupName, term),
      )!,
    );
  }
  const rows = await db
    .select({
      u: users,
      p: spocProfiles,
      attemptsCount: sql<number>`(select count(*) from spoc_test_attempts a where a.spoc_user_id = ${qualified('users', 'id')} and a.submitted_at is not null)`.mapWith(Number),
    })
    .from(users)
    .leftJoin(spocProfiles, eq(spocProfiles.userId, users.id))
    .where(and(...conditions))
    .orderBy(desc(users.createdAt));

  return rows.map((r) => ({
    id: r.u.id,
    name: r.u.name,
    email: r.u.email,
    contactEmail: r.p?.contactEmail ?? null,
    phone: r.u.phone,
    organization: r.p?.organization ?? null,
    department: r.p?.department ?? null,
    designation: r.p?.designation ?? null,
    domain: r.p?.domain ?? null,
    groupName: r.p?.groupName ?? null,
    isActive: r.u.isActive,
    lastLoginAt: r.u.lastLoginAt?.toISOString() ?? null,
    createdAt: r.u.createdAt.toISOString(),
    attemptsCount: r.attemptsCount,
  }));
}

export async function createSingleSpocUser(ctx: RequestContext, raw: unknown): Promise<{ user: SpocUserDto; temporaryPassword: string }> {
  const input = spocCreateUserSchema.parse(raw ?? {});
  const email = input.email.trim().toLowerCase();
  if (first(await db.select({ id: users.id }).from(users).where(eq(users.email, email)))) {
    throw ApiError.conflict('An account with this email already exists.');
  }
  const plainPassword = input.password?.trim() || generateSpocPassword();
  const passwordHash = await hashPassword(plainPassword);

  const created = await db.transaction(async (tx) => {
    const user = one(
      await tx
        .insert(users)
        .values({
          name: input.name,
          email,
          phone: input.phone ?? null,
          passwordHash,
          role: 'staff',
          accountType: 'spoc',
          jobRole: null,
          permissions: [],
          mustChangePassword: false,
          createdById: ctx.actorId || null,
        })
        .returning(),
    );
    const profile = one(
      await tx
        .insert(spocProfiles)
        .values({
          userId: user.id,
          contactEmail: input.contactEmail ?? null,
          organization: input.organization ?? null,
          department: input.department ?? null,
          designation: input.designation ?? null,
          domain: input.domain ?? null,
          groupName: input.groupName ?? input.domain ?? null,
          createdById: ctx.actorId || null,
        })
        .returning(),
    );
    await recordAudit(tx, ctx, {
      action: 'create',
      entityType: 'spoc_user',
      entityId: user.id,
      summary: `Created SPOC credential for ${user.name} (${user.email})`,
    });
    return { user, profile };
  });

  return {
    temporaryPassword: plainPassword,
    user: {
      id: created.user.id,
      name: created.user.name,
      email: created.user.email,
      contactEmail: created.profile.contactEmail,
      phone: created.user.phone,
      organization: created.profile.organization,
      department: created.profile.department,
      designation: created.profile.designation,
      domain: created.profile.domain,
      groupName: created.profile.groupName,
      isActive: created.user.isActive,
      lastLoginAt: null,
      createdAt: created.user.createdAt.toISOString(),
      attemptsCount: 0,
    },
  };
}

async function existingUserEmails(): Promise<Set<string>> {
  const rows = await db.select({ email: users.email }).from(users);
  return new Set(rows.map((r) => r.email.toLowerCase()));
}

export async function previewSpocCredentialsSheet(
  file: { buffer: Buffer; originalname: string } | undefined,
  options?: { sheetName?: string; defaultGroupName?: string },
): Promise<SpocCredentialPreviewResult> {
  const parsed = await parseSpocCredentialSheet(file, await existingUserEmails(), options);
  return {
    token: 'stateless',
    sheetName: parsed.sheetName,
    sheetNames: parsed.sheetNames,
    totalRows: parsed.rows.length,
    readyCount: parsed.readyCount,
    invalidCount: parsed.invalidCount,
    duplicateCount: parsed.duplicateCount,
    rows: parsed.rows.map((r) => r.preview),
  };
}

export async function importSpocCredentialsSheet(
  ctx: RequestContext,
  file: { buffer: Buffer; originalname: string } | undefined,
  options?: { sheetName?: string; defaultGroupName?: string },
): Promise<SpocCredentialImportResult> {
  const parsed = await parseSpocCredentialSheet(file, await existingUserEmails(), options);
  const ready = parsed.rows.filter((r) => r.preview.action === 'create');
  const skipped = parsed.rows.filter((r) => r.preview.action !== 'create');
  if (ready.length === 0) {
    throw ApiError.badRequest('No new valid SPOC rows found to import.');
  }

  // Hash all passwords outside the DB transaction so transactions stay short.
  const prepared = await Promise.all(
    ready.map(async (r) => {
      const plainPassword = r.rawPassword || generateSpocPassword();
      const passwordHash = await hashPassword(plainPassword);
      return { row: r.preview.row, data: r.preview.data, plainPassword, passwordHash };
    }),
  );

  const createdCredentials: SpocCreatedCredential[] = await db.transaction(async (tx) => {
    const out: SpocCreatedCredential[] = [];
    for (const item of prepared) {
      const user = one(
        await tx
          .insert(users)
          .values({
            name: item.data.name,
            email: item.data.email,
            phone: item.data.phone || null,
            passwordHash: item.passwordHash,
            role: 'staff',
            accountType: 'spoc',
            jobRole: null,
            permissions: [],
            mustChangePassword: false,
            createdById: ctx.actorId || null,
          })
          .returning(),
      );
      await tx.insert(spocProfiles).values({
        userId: user.id,
        contactEmail: item.data.contactEmail || null,
        organization: item.data.organization || null,
        department: item.data.department || null,
        designation: item.data.designation || null,
        domain: item.data.domain || null,
        groupName: item.data.groupName || item.data.domain || null,
        createdById: ctx.actorId || null,
      });
      out.push({
        row: item.row,
        name: item.data.name,
        email: item.data.email,
        contactEmail: item.data.contactEmail || null,
        phone: item.data.phone || null,
        organization: item.data.organization || null,
        department: item.data.department || null,
        designation: item.data.designation || null,
        domain: item.data.domain || null,
        groupName: item.data.groupName || null,
        password: item.plainPassword,
        status: 'created',
      });
    }
    await recordAudit(tx, ctx, {
      action: 'import',
      entityType: 'spoc_user',
      entityId: 'bulk',
      summary: `Imported ${out.length} SPOC login credential(s) from Excel`,
    });
    return out;
  });

  const skippedCredentials: SpocCreatedCredential[] = skipped.map((r) => ({
    row: r.preview.row,
    name: r.preview.data.name,
    email: r.preview.data.email,
    contactEmail: r.preview.data.contactEmail || null,
    phone: r.preview.data.phone || null,
    organization: r.preview.data.organization || null,
    department: r.preview.data.department || null,
    designation: r.preview.data.designation || null,
    domain: r.preview.data.domain || null,
    groupName: r.preview.data.groupName || null,
    password: '',
    status: 'skipped',
    reason: r.preview.errors.join('; ') || 'Skipped',
  }));

  return {
    createdCount: createdCredentials.length,
    skippedCount: skippedCredentials.length,
    credentials: [...createdCredentials, ...skippedCredentials].sort((a, b) => a.row - b.row),
  };
}

export async function setSpocUserActive(ctx: RequestContext, id: string, active: boolean): Promise<SpocUserDto> {
  const user = first(await db.select().from(users).where(and(eq(users.id, id), eq(users.accountType, 'spoc'))));
  if (!user) throw ApiError.notFound('SPOC account');

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ isActive: active, ...(active ? {} : { tokenVersion: sql`${users.tokenVersion} + 1` }) })
      .where(eq(users.id, id));
    if (!active) await revokeAllForUser(tx, id);
    await recordAudit(tx, ctx, {
      action: 'status_change',
      entityType: 'spoc_user',
      entityId: id,
      summary: `${active ? 'Activated' : 'Deactivated'} SPOC account ${user.name}`,
    });
  });

  const list = await listSpocUsers();
  return list.find((u) => u.id === id)!;
}

export async function resetSpocPassword(ctx: RequestContext, id: string, raw: unknown): Promise<{ password: string }> {
  const input = spocResetPasswordSchema.parse(raw ?? {});
  const user = first(await db.select().from(users).where(and(eq(users.id, id), eq(users.accountType, 'spoc'))));
  if (!user) throw ApiError.notFound('SPOC account');

  const password = input.password?.trim() || generateSpocPassword();
  const passwordHash = await hashPassword(password);

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ passwordHash, mustChangePassword: false, tokenVersion: sql`${users.tokenVersion} + 1` })
      .where(eq(users.id, id));
    await revokeAllForUser(tx, id);
    await recordAudit(tx, ctx, {
      action: 'password_change',
      entityType: 'spoc_user',
      entityId: id,
      summary: `Reset password for SPOC ${user.name}`,
    });
  });

  return { password };
}

/* ------------------------------------------------------------------ *
 * Admin: SPOC tests & questions
 * ------------------------------------------------------------------ */

const T_ID = qualified('spoc_tests', 'id');
const testStats = {
  questionCount: sql<number>`(select count(*) from spoc_test_questions q where q.test_id = ${T_ID} and q.is_active = true)`.mapWith(Number),
  submissions: sql<number>`(select count(*) from spoc_test_attempts a where a.test_id = ${T_ID} and a.submitted_at is not null)`.mapWith(Number),
  averageBps: sql<number | null>`(select avg(a.percent_bps) from spoc_test_attempts a where a.test_id = ${T_ID} and a.submitted_at is not null)`,
  passes: sql<number>`(select count(*) from spoc_test_attempts a where a.test_id = ${T_ID} and a.passed = true)`.mapWith(Number),
};

async function draftMarks(testId: string): Promise<number> {
  return Number(
    (await rawOne<{ n: number }>(db, sql`select coalesce(sum(marks), 0) as n from spoc_test_questions where test_id = ${testId} and is_active = true`))?.n ?? 0,
  );
}

function testQuery() {
  return db.select({ t: spocTests, ...testStats }).from(spocTests);
}

type TestQueryRow = Awaited<ReturnType<typeof testQuery>>[number];

async function toSpocTestDto(r: TestQueryRow): Promise<SpocTestDto> {
  const t = r.t;
  const totalMarks = t.status === 'draft' ? await draftMarks(t.id) : t.totalMarks;
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    instructions: t.instructions,
    status: t.status,
    durationMinutes: t.durationMinutes,
    passPercent: t.passPercent,
    maxAttempts: t.maxAttempts,
    shuffleQuestions: t.shuffleQuestions,
    targetGroup: t.targetGroup,
    questionCount: r.questionCount,
    totalMarks,
    submissions: r.submissions,
    averagePercentBps: r.averageBps === null ? null : Math.round(Number(r.averageBps)),
    passRate: r.submissions > 0 ? r.passes / r.submissions : null,
    availableFrom: t.availableFrom?.toISOString() ?? null,
    availableUntil: t.availableUntil?.toISOString() ?? null,
    createdAt: t.createdAt.toISOString(),
  };
}

async function findTest(id: string): Promise<SpocTest> {
  const t = first(await db.select().from(spocTests).where(eq(spocTests.id, id)));
  if (!t) throw ApiError.notFound('SPOC test');
  return t;
}

export async function listAdminSpocTests(): Promise<SpocTestDto[]> {
  const rows = await testQuery().orderBy(desc(spocTests.createdAt));
  return await Promise.all(rows.map(toSpocTestDto));
}

export async function getAdminSpocTest(id: string): Promise<SpocTestDetail> {
  const row = first(await testQuery().where(eq(spocTests.id, id)));
  if (!row) throw ApiError.notFound('SPOC test');
  const questions = await db
    .select()
    .from(spocTestQuestions)
    .where(eq(spocTestQuestions.testId, id))
    .orderBy(asc(spocTestQuestions.position), asc(spocTestQuestions.createdAt));
  const options = questions.length
    ? await db
        .select()
        .from(spocTestOptions)
        .where(inArray(spocTestOptions.questionId, questions.map((q) => q.id)))
        .orderBy(asc(spocTestOptions.position))
    : [];
  return {
    ...(await toSpocTestDto(row)),
    questions: questions.map((q) => ({
      id: q.id,
      position: q.position,
      text: q.text,
      marks: q.marks,
      isActive: q.isActive,
      options: options
        .filter((o) => o.questionId === q.id)
        .map((o) => ({ id: o.id, position: o.position, text: o.text, isCorrect: o.isCorrect })),
    })),
  };
}

export async function createSpocTest(ctx: RequestContext, raw: unknown): Promise<SpocTestDetail> {
  const input = spocTestSchema.parse(raw ?? {});
  const created = await db.transaction(async (tx) => {
    const row = one(
      await tx
        .insert(spocTests)
        .values({
          title: input.title,
          description: input.description ?? null,
          instructions: input.instructions ?? null,
          durationMinutes: input.durationMinutes,
          passPercent: input.passPercent,
          maxAttempts: input.maxAttempts,
          shuffleQuestions: input.shuffleQuestions,
          targetGroup: input.targetGroup ?? null,
          availableFrom: input.availableFrom ? new Date(input.availableFrom) : null,
          availableUntil: input.availableUntil ? new Date(input.availableUntil) : null,
          createdById: ctx.actorId || null,
        })
        .returning(),
    );
    await recordAudit(tx, ctx, {
      action: 'create',
      entityType: 'spoc_test',
      entityId: row.id,
      summary: `Created SPOC test "${row.title}"`,
    });
    return row;
  });
  return await getAdminSpocTest(created.id);
}

export async function updateSpocTest(ctx: RequestContext, id: string, raw: unknown): Promise<SpocTestDetail> {
  const existing = await findTest(id);
  const input = spocTestSchema.parse(raw ?? {});
  const draft = existing.status === 'draft';
  await db.transaction(async (tx) => {
    await tx
      .update(spocTests)
      .set({
        title: input.title,
        description: input.description ?? null,
        instructions: input.instructions ?? null,
        availableFrom: input.availableFrom ? new Date(input.availableFrom) : null,
        availableUntil: input.availableUntil ? new Date(input.availableUntil) : null,
        ...(draft
          ? {
              durationMinutes: input.durationMinutes,
              passPercent: input.passPercent,
              maxAttempts: input.maxAttempts,
              shuffleQuestions: input.shuffleQuestions,
              targetGroup: input.targetGroup ?? null,
            }
          : {}),
      })
      .where(eq(spocTests.id, id));
    await recordAudit(tx, ctx, {
      action: 'update',
      entityType: 'spoc_test',
      entityId: id,
      summary: `Updated SPOC test "${input.title}"`,
    });
  });
  return await getAdminSpocTest(id);
}

export async function setSpocTestStatus(ctx: RequestContext, id: string, raw: unknown): Promise<SpocTestDetail> {
  const existing = await findTest(id);
  const { status } = spocTestStatusSchema.parse(raw ?? {});
  if (status === existing.status) return await getAdminSpocTest(id);

  const hasAttempts = Boolean(
    first(await db.select({ id: spocTestAttempts.id }).from(spocTestAttempts).where(eq(spocTestAttempts.testId, id))),
  );
  if (status === 'draft' && hasAttempts) {
    throw ApiError.conflict('Attempts already exist for this test; close or archive it instead of returning to draft.');
  }

  let totalMarks = existing.totalMarks;
  if (status === 'published' && existing.status === 'draft') {
    const questions = await db
      .select()
      .from(spocTestQuestions)
      .where(and(eq(spocTestQuestions.testId, id), eq(spocTestQuestions.isActive, true)));
    if (questions.length === 0) {
      throw ApiError.unprocessable('Add at least one question before publishing this test.');
    }
    const opts = await db
      .select()
      .from(spocTestOptions)
      .where(inArray(spocTestOptions.questionId, questions.map((q) => q.id)));
    for (const q of questions) {
      const qOpts = opts.filter((o) => o.questionId === q.id);
      if (qOpts.length < 2 || qOpts.filter((o) => o.isCorrect).length !== 1) {
        throw ApiError.unprocessable(`Question "${q.text.slice(0, 40)}" must have at least 2 options and 1 correct option.`);
      }
    }
    totalMarks = questions.reduce((sum, q) => sum + q.marks, 0);
  }

  await db.transaction(async (tx) => {
    await tx
      .update(spocTests)
      .set({
        status,
        totalMarks,
        ...(status === 'published' && !existing.publishedAt ? { publishedAt: new Date() } : {}),
      })
      .where(eq(spocTests.id, id));
    await recordAudit(tx, ctx, {
      action: 'status_change',
      entityType: 'spoc_test',
      entityId: id,
      summary: `Set SPOC test "${existing.title}" status to ${status}`,
    });
  });

  return await getAdminSpocTest(id);
}

export async function addSpocQuestion(ctx: RequestContext, testId: string, raw: unknown) {
  const test = await findTest(testId);
  if (test.status !== 'draft') throw ApiError.conflict('Questions can only be added while the test is in draft.');
  const input = spocQuestionSchema.parse(raw ?? {});
  const nextPos =
    ((first(await db.select({ n: count() }).from(spocTestQuestions).where(eq(spocTestQuestions.testId, testId))))?.n ?? 0) + 1;

  await db.transaction(async (tx) => {
    const q = one(
      await tx
        .insert(spocTestQuestions)
        .values({ testId, position: nextPos, text: input.text, marks: input.marks })
        .returning(),
    );
    for (let i = 0; i < input.options.length; i += 1) {
      const o = input.options[i]!;
      await tx.insert(spocTestOptions).values({
        questionId: q.id,
        position: i + 1,
        text: o.text,
        isCorrect: o.isCorrect,
      });
    }
    await recordAudit(tx, ctx, {
      action: 'create',
      entityType: 'spoc_question',
      entityId: q.id,
      summary: `Added question to SPOC test "${test.title}"`,
    });
  });
  return await getAdminSpocTest(testId);
}

export async function updateSpocQuestion(ctx: RequestContext, questionId: string, raw: unknown) {
  const existing = first(await db.select().from(spocTestQuestions).where(eq(spocTestQuestions.id, questionId)));
  if (!existing) throw ApiError.notFound('Question');
  const test = await findTest(existing.testId);
  if (test.status !== 'draft') throw ApiError.conflict('Questions can only be edited while the test is in draft.');
  const input = spocQuestionSchema.parse(raw ?? {});

  await db.transaction(async (tx) => {
    await tx.update(spocTestQuestions).set({ text: input.text, marks: input.marks }).where(eq(spocTestQuestions.id, questionId));
    await tx.delete(spocTestOptions).where(eq(spocTestOptions.questionId, questionId));
    for (let i = 0; i < input.options.length; i += 1) {
      const o = input.options[i]!;
      await tx.insert(spocTestOptions).values({
        questionId,
        position: i + 1,
        text: o.text,
        isCorrect: o.isCorrect,
      });
    }
    await recordAudit(tx, ctx, {
      action: 'update',
      entityType: 'spoc_question',
      entityId: questionId,
      summary: `Updated question in SPOC test "${test.title}"`,
    });
  });
  return await getAdminSpocTest(existing.testId);
}

export async function removeSpocQuestion(ctx: RequestContext, questionId: string) {
  const existing = first(await db.select().from(spocTestQuestions).where(eq(spocTestQuestions.id, questionId)));
  if (!existing) throw ApiError.notFound('Question');
  const test = await findTest(existing.testId);
  if (test.status !== 'draft') throw ApiError.conflict('Questions can only be deleted while the test is in draft.');

  await db.transaction(async (tx) => {
    await tx.delete(spocTestQuestions).where(eq(spocTestQuestions.id, questionId));
    await recordAudit(tx, ctx, {
      action: 'delete',
      entityType: 'spoc_question',
      entityId: questionId,
      summary: `Removed question from SPOC test "${test.title}"`,
    });
  });
  return await getAdminSpocTest(existing.testId);
}

export async function createSpocTestFromWorkbook(
  ctx: RequestContext,
  file: { buffer: Buffer; originalname: string } | undefined,
  body?: { sheetName?: string; targetGroup?: string; passPercent?: number; maxAttempts?: number },
): Promise<{ importedCount: number; skipped: SkippedQuestionRow[]; test: SpocTestDetail }> {
  const parsed = await parseSpocTestWorkbook(file, typeof body?.sheetName === 'string' ? body.sheetName : undefined);
  const details = parsed.examDetails;
  const baseName = (file?.originalname ?? 'SPOC Test').replace(/\.(xlsx|csv)$/i, '').trim() || 'SPOC Test';
  const title = details.title || baseName.slice(0, 160);
  const durationMinutes = details.durationMinutes ?? 30;
  const passPercent = body?.passPercent !== undefined ? Number(body.passPercent) : (details.passPercent ?? 40);
  const maxAttempts = body?.maxAttempts !== undefined ? Number(body.maxAttempts) : (details.maxAttempts ?? 1);
  const targetGroup =
    (typeof body?.targetGroup === 'string' && body.targetGroup.trim() ? body.targetGroup.trim() : null) ??
    details.targetGroup ??
    null;
  const shuffleQuestions = details.shuffleQuestions ?? true;

  const created = await db.transaction(async (tx) => {
    const test = one(
      await tx
        .insert(spocTests)
        .values({
          title,
          description: details.description ?? null,
          instructions: details.instructions ?? null,
          durationMinutes,
          passPercent,
          maxAttempts,
          shuffleQuestions,
          targetGroup,
          createdById: ctx.actorId || null,
        })
        .returning(),
    );
    let pos = 0;
    for (const item of parsed.questionSheet.questions) {
      pos += 1;
      const q = one(
        await tx
          .insert(spocTestQuestions)
          .values({ testId: test.id, position: pos, text: item.text, marks: item.marks })
          .returning(),
      );
      for (let i = 0; i < item.options.length; i += 1) {
        const o = item.options[i]!;
        await tx.insert(spocTestOptions).values({
          questionId: q.id,
          position: i + 1,
          text: o.text,
          isCorrect: o.isCorrect,
        });
      }
    }
    await recordAudit(tx, ctx, {
      action: 'import',
      entityType: 'spoc_test',
      entityId: test.id,
      summary: `Created SPOC test "${test.title}" with ${parsed.questionSheet.questions.length} questions from Excel workbook`,
    });
    return test;
  });

  return {
    importedCount: parsed.questionSheet.questions.length,
    skipped: parsed.questionSheet.skipped,
    test: await getAdminSpocTest(created.id),
  };
}

export async function importSpocQuestionsFromSheet(
  ctx: RequestContext,
  testId: string,
  file: { buffer: Buffer; originalname: string } | undefined,
  body?: { sheetName?: string },
): Promise<{ importedCount: number; skipped: SkippedQuestionRow[]; test: SpocTestDetail }> {
  const test = await findTest(testId);
  if (test.status !== 'draft') {
    throw ApiError.conflict('Questions can only be imported while the test is in draft.');
  }
  const parsedWorkbook = await parseSpocTestWorkbook(file, typeof body?.sheetName === 'string' ? body.sheetName : undefined);
  const parsed = parsedWorkbook.questionSheet;

  let nextPos = (first(await db.select({ n: count() }).from(spocTestQuestions).where(eq(spocTestQuestions.testId, testId))))?.n ?? 0;

  await db.transaction(async (tx) => {
    for (const item of parsed.questions) {
      nextPos += 1;
      const q = one(
        await tx
          .insert(spocTestQuestions)
          .values({ testId, position: nextPos, text: item.text, marks: item.marks })
          .returning(),
      );
      for (let i = 0; i < item.options.length; i += 1) {
        const o = item.options[i]!;
        await tx.insert(spocTestOptions).values({
          questionId: q.id,
          position: i + 1,
          text: o.text,
          isCorrect: o.isCorrect,
        });
      }
    }
    await recordAudit(tx, ctx, {
      action: 'import',
      entityType: 'spoc_test',
      entityId: testId,
      summary: `Imported ${parsed.questions.length} question(s) from Excel into SPOC test "${test.title}"`,
    });
  });

  return {
    importedCount: parsed.questions.length,
    skipped: parsed.skipped,
    test: await getAdminSpocTest(testId),
  };
}

export async function adminSpocResults(testId?: string): Promise<SpocAttemptAdminRow[]> {
  await finalizeExpiredSpocAttempts(testId ? { testId } : {});
  const rows = await db
    .select({
      a: spocTestAttempts,
      u: { id: users.id, name: users.name, email: users.email },
      p: { organization: spocProfiles.organization, department: spocProfiles.department, domain: spocProfiles.domain, groupName: spocProfiles.groupName },
      t: { id: spocTests.id, title: spocTests.title },
    })
    .from(spocTestAttempts)
    .innerJoin(users, eq(users.id, spocTestAttempts.spocUserId))
    .leftJoin(spocProfiles, eq(spocProfiles.userId, users.id))
    .innerJoin(spocTests, eq(spocTests.id, spocTestAttempts.testId))
    .where(testId ? eq(spocTestAttempts.testId, testId) : undefined)
    .orderBy(desc(spocTestAttempts.startedAt));

  return rows.map((r) => ({
    attemptId: r.a.id,
    spocId: r.u.id,
    spocName: r.u.name,
    email: r.u.email,
    organization: r.p?.organization ?? null,
    department: r.p?.department ?? null,
    domain: r.p?.domain ?? null,
    groupName: r.p?.groupName ?? null,
    testId: r.t.id,
    testTitle: r.t.title,
    attemptNumber: r.a.attemptNumber,
    startedAt: r.a.startedAt.toISOString(),
    submittedAt: r.a.submittedAt?.toISOString() ?? null,
    autoSubmitted: r.a.autoSubmitted,
    score: r.a.score,
    totalMarks: r.a.totalMarks,
    percentBps: r.a.percentBps,
    passed: r.a.passed,
  }));
}

/* ------------------------------------------------------------------ *
 * SPOC Portal: attend tests & view MARKS ONLY (never answers)
 * ------------------------------------------------------------------ */

function shuffled<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i + 1);
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

function testClosedReason(t: SpocTest): string | null {
  if (t.status !== 'published') return 'Test is not open';
  const now = Date.now();
  if (t.availableFrom && t.availableFrom.getTime() > now) return 'Not open yet';
  if (t.availableUntil && t.availableUntil.getTime() <= now) return 'Test window closed';
  return null;
}

async function gradeSpocAttempt(attempt: SpocTestAttempt, auto: boolean): Promise<void> {
  const test = await findTest(attempt.testId);
  const questions = attempt.questionOrder.length
    ? await db.select().from(spocTestQuestions).where(inArray(spocTestQuestions.id, attempt.questionOrder))
    : [];
  const correctMap = new Map(
    questions.length
      ? (
          await db
            .select({ questionId: spocTestOptions.questionId, id: spocTestOptions.id })
            .from(spocTestOptions)
            .where(and(inArray(spocTestOptions.questionId, questions.map((q) => q.id)), eq(spocTestOptions.isCorrect, true)))
        ).map((o) => [o.questionId, o.id])
      : [],
  );
  const answers = await db.select().from(spocTestAnswers).where(eq(spocTestAnswers.attemptId, attempt.id));
  const total = questions.reduce((sum, q) => sum + q.marks, 0);

  await db.transaction(async (tx) => {
    let score = 0;
    for (const a of answers) {
      const q = questions.find((x) => x.id === a.questionId);
      const isRight = Boolean(q && a.optionId && correctMap.get(q.id) === a.optionId);
      const awarded = isRight ? q!.marks : 0;
      score += awarded;
      await tx.update(spocTestAnswers).set({ isCorrect: isRight, marksAwarded: awarded }).where(eq(spocTestAnswers.id, a.id));
    }
    const percentBps = total > 0 ? Math.round((score * 10_000) / total) : 0;
    const updated = await tx
      .update(spocTestAttempts)
      .set({
        submittedAt: new Date(),
        autoSubmitted: auto,
        score,
        totalMarks: total,
        percentBps,
        passed: percentBps >= test.passPercent * 100,
      })
      .where(and(eq(spocTestAttempts.id, attempt.id), isNull(spocTestAttempts.submittedAt)));
    if (affected(updated) === 0) return;
  });
}

async function finalizeExpiredSpocAttempts(filter: { spocUserId?: string; testId?: string }): Promise<void> {
  const cutoff = new Date(Date.now() - GRACE_MS);
  const expired = await db
    .select()
    .from(spocTestAttempts)
    .where(
      and(
        isNull(spocTestAttempts.submittedAt),
        lt(spocTestAttempts.deadlineAt, cutoff),
        filter.spocUserId ? eq(spocTestAttempts.spocUserId, filter.spocUserId) : undefined,
        filter.testId ? eq(spocTestAttempts.testId, filter.testId) : undefined,
      ),
    );
  for (const a of expired) await gradeSpocAttempt(a, true);
}

async function spocProfileTargetTags(spocUserId: string): Promise<string[]> {
  const p = first(
    await db
      .select({ groupName: spocProfiles.groupName, domain: spocProfiles.domain })
      .from(spocProfiles)
      .where(eq(spocProfiles.userId, spocUserId)),
  );
  return [p?.groupName?.trim(), p?.domain?.trim()].filter((v): v is string => Boolean(v));
}

function testMatchesSpoc(t: SpocTest, spocTags: string[]): boolean {
  if (!t.targetGroup || !t.targetGroup.trim()) return true;
  const target = t.targetGroup.trim().toLowerCase();
  return spocTags.some((tag) => tag.toLowerCase() === target);
}

export async function listPortalSpocTests(spocUserId: string): Promise<SpocPortalTestDto[]> {
  await finalizeExpiredSpocAttempts({ spocUserId });
  const tags = await spocProfileTargetTags(spocUserId);
  const published = await db
    .select({ t: spocTests, questionCount: testStats.questionCount })
    .from(spocTests)
    .where(eq(spocTests.status, 'published'))
    .orderBy(desc(spocTests.publishedAt), desc(spocTests.createdAt));

  const visible = published.filter((r) => testMatchesSpoc(r.t, tags));
  if (visible.length === 0) return [];

  const attempts = await db
    .select()
    .from(spocTestAttempts)
    .where(and(eq(spocTestAttempts.spocUserId, spocUserId), inArray(spocTestAttempts.testId, visible.map((r) => r.t.id))))
    .orderBy(desc(spocTestAttempts.attemptNumber));

  return visible.map((r) => {
    const t = r.t;
    const mine = attempts.filter((a) => a.testId === t.id);
    const open = mine.find((a) => !a.submittedAt) ?? null;
    const submitted = mine.filter((a) => Boolean(a.submittedAt));
    const latest = submitted[0] ?? null;
    const closed = testClosedReason(t);
    const exhausted = mine.length >= t.maxAttempts ? `All ${t.maxAttempts} attempt(s) completed` : null;

    return {
      id: t.id,
      title: t.title,
      description: t.description,
      instructions: t.instructions,
      durationMinutes: t.durationMinutes,
      passPercent: t.passPercent,
      maxAttempts: t.maxAttempts,
      questionCount: r.questionCount,
      totalMarks: t.totalMarks,
      attemptsUsed: mine.length,
      inProgressAttemptId: open?.id ?? null,
      latestAttemptId: latest?.id ?? null,
      latestScore: latest?.score ?? null,
      latestTotalMarks: latest?.totalMarks ?? null,
      latestPercentBps: latest?.percentBps ?? null,
      latestPassed: latest?.passed ?? null,
      availableFrom: t.availableFrom?.toISOString() ?? null,
      availableUntil: t.availableUntil?.toISOString() ?? null,
      blockedReason: open ? null : (closed ?? exhausted),
    };
  });
}

async function attemptForSpoc(spocUserId: string, attemptId: string): Promise<SpocTestAttempt> {
  const a = first(
    await db
      .select()
      .from(spocTestAttempts)
      .where(and(eq(spocTestAttempts.id, attemptId), eq(spocTestAttempts.spocUserId, spocUserId))),
  );
  if (!a) throw ApiError.notFound('Attempt');
  return a;
}

export async function startSpocTest(spocUserId: string, testId: string): Promise<SpocPaper> {
  await finalizeExpiredSpocAttempts({ spocUserId, testId });
  const test = await findTest(testId);
  const tags = await spocProfileTargetTags(spocUserId);
  if (!testMatchesSpoc(test, tags)) throw ApiError.notFound('Test');

  const open = first(
    await db
      .select()
      .from(spocTestAttempts)
      .where(and(eq(spocTestAttempts.testId, testId), eq(spocTestAttempts.spocUserId, spocUserId), isNull(spocTestAttempts.submittedAt))),
  );
  if (open) return await getSpocPaper(spocUserId, open.id);

  const closed = testClosedReason(test);
  if (closed) throw ApiError.unprocessable(closed, 'TEST_NOT_OPEN');

  const used = (first(await db.select({ n: count() }).from(spocTestAttempts).where(and(eq(spocTestAttempts.testId, testId), eq(spocTestAttempts.spocUserId, spocUserId)))))?.n ?? 0;
  if (used >= test.maxAttempts) {
    throw ApiError.unprocessable(`You have used all ${test.maxAttempts} attempt(s).`, 'NO_ATTEMPTS_LEFT');
  }

  const questionIds = (
    await db
      .select({ id: spocTestQuestions.id })
      .from(spocTestQuestions)
      .where(and(eq(spocTestQuestions.testId, testId), eq(spocTestQuestions.isActive, true)))
      .orderBy(asc(spocTestQuestions.position))
  ).map((q) => q.id);
  if (questionIds.length === 0) throw ApiError.unprocessable('This test has no active questions.');

  const now = new Date();
  const byDuration = now.getTime() + test.durationMinutes * 60_000;
  const deadline = new Date(test.availableUntil ? Math.min(byDuration, test.availableUntil.getTime()) : byDuration);

  const attempt = one(
    await db
      .insert(spocTestAttempts)
      .values({
        testId,
        spocUserId,
        attemptNumber: used + 1,
        questionOrder: test.shuffleQuestions ? shuffled(questionIds) : questionIds,
        startedAt: now,
        deadlineAt: deadline,
      })
      .returning(),
  );
  return await getSpocPaper(spocUserId, attempt.id);
}

export async function getSpocPaper(spocUserId: string, attemptId: string): Promise<SpocPaper> {
  const attempt = await attemptForSpoc(spocUserId, attemptId);
  if (attempt.submittedAt) throw ApiError.conflict('This test has already been submitted.', 'ALREADY_SUBMITTED');
  if (attempt.deadlineAt.getTime() + GRACE_MS < Date.now()) {
    await gradeSpocAttempt(attempt, true);
    throw ApiError.conflict('Time is up: your saved answers were submitted.', 'TIME_UP');
  }
  const test = await findTest(attempt.testId);
  const questions = attempt.questionOrder.length
    ? await db.select().from(spocTestQuestions).where(inArray(spocTestQuestions.id, attempt.questionOrder))
    : [];
  // Intentionally omit `isCorrect` so correct answers NEVER leave the server.
  const options = questions.length
    ? await db
        .select({
          id: spocTestOptions.id,
          questionId: spocTestOptions.questionId,
          text: spocTestOptions.text,
          position: spocTestOptions.position,
        })
        .from(spocTestOptions)
        .where(inArray(spocTestOptions.questionId, questions.map((q) => q.id)))
        .orderBy(asc(spocTestOptions.position))
    : [];
  const savedAnswers = await db.select().from(spocTestAnswers).where(eq(spocTestAnswers.attemptId, attempt.id));

  return {
    attemptId: attempt.id,
    testId: test.id,
    testTitle: test.title,
    instructions: test.instructions,
    deadlineAt: attempt.deadlineAt.toISOString(),
    totalMarks: test.totalMarks,
    questions: attempt.questionOrder
      .map((qid) => questions.find((q) => q.id === qid))
      .filter((q): q is NonNullable<typeof q> => Boolean(q))
      .map((q) => ({
        id: q.id,
        text: q.text,
        marks: q.marks,
        options: options.filter((o) => o.questionId === q.id).map((o) => ({ id: o.id, text: o.text })),
      })),
    answers: Object.fromEntries(savedAnswers.filter((a) => a.optionId).map((a) => [a.questionId, a.optionId!])),
  };
}

export async function saveSpocAnswer(spocUserId: string, attemptId: string, raw: unknown): Promise<{ saved: true }> {
  const attempt = await attemptForSpoc(spocUserId, attemptId);
  if (attempt.submittedAt) throw ApiError.conflict('This test has already been submitted.', 'ALREADY_SUBMITTED');
  if (attempt.deadlineAt.getTime() + GRACE_MS < Date.now()) {
    await gradeSpocAttempt(attempt, true);
    throw ApiError.conflict('Time is up: your saved answers were submitted.', 'TIME_UP');
  }
  const input = spocAnswerSchema.parse(raw ?? {});
  if (!attempt.questionOrder.includes(input.questionId)) {
    throw ApiError.validation([{ path: 'questionId', message: 'Question does not belong to this test paper' }]);
  }
  if (input.optionId) {
    const opt = first(await db.select({ questionId: spocTestOptions.questionId }).from(spocTestOptions).where(eq(spocTestOptions.id, input.optionId)));
    if (!opt || opt.questionId !== input.questionId) {
      throw ApiError.unprocessable('That option does not belong to the selected question.', 'INVALID_OPTION');
    }
  }
  await db
    .insert(spocTestAnswers)
    .values({ attemptId, questionId: input.questionId, optionId: input.optionId, answeredAt: new Date() })
    .onConflictDoUpdate({
      target: [spocTestAnswers.attemptId, spocTestAnswers.questionId],
      set: { optionId: input.optionId, answeredAt: new Date() },
    });
  return { saved: true };
}

export async function submitSpocAttempt(spocUserId: string, attemptId: string): Promise<SpocMarkResult> {
  const attempt = await attemptForSpoc(spocUserId, attemptId);
  if (!attempt.submittedAt) {
    await gradeSpocAttempt(attempt, attempt.deadlineAt.getTime() + GRACE_MS < Date.now());
  }
  return await getSpocMarkResult(spocUserId, attemptId);
}

/**
 * Returns MARKS ONLY — never exposes correct answers, option flags,
 * or per-question correctness to SPOC accounts.
 */
export async function getSpocMarkResult(spocUserId: string, attemptId: string): Promise<SpocMarkResult> {
  let attempt = await attemptForSpoc(spocUserId, attemptId);
  if (!attempt.submittedAt) {
    if (attempt.deadlineAt.getTime() + GRACE_MS >= Date.now()) {
      throw ApiError.conflict('This test attempt is still in progress.', 'IN_PROGRESS');
    }
    await gradeSpocAttempt(attempt, true);
    attempt = await attemptForSpoc(spocUserId, attemptId);
  }
  const test = await findTest(attempt.testId);
  const answers = await db
    .select({ optionId: spocTestAnswers.optionId })
    .from(spocTestAnswers)
    .where(eq(spocTestAnswers.attemptId, attempt.id));

  return {
    attemptId: attempt.id,
    testId: attempt.testId,
    testTitle: test.title,
    attemptNumber: attempt.attemptNumber,
    submittedAt: attempt.submittedAt!.toISOString(),
    autoSubmitted: attempt.autoSubmitted,
    score: attempt.score ?? 0,
    totalMarks: attempt.totalMarks ?? 0,
    percentBps: attempt.percentBps ?? 0,
    passed: Boolean(attempt.passed),
    answered: answers.filter((a) => Boolean(a.optionId)).length,
    questionCount: attempt.questionOrder.length,
  };
}
