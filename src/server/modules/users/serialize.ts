/**
 * Shapes users take on the way out. Every response goes through one of these,
 * so a password hash or token version can never reach the network.
 */

import { ALL_PERMISSIONS, PERMISSIONS, moduleOf, type InstituteInfo, type JobRole, type SessionUser, type UserSummary } from '@ims/shared';
import { eq, sql } from 'drizzle-orm';
import { db } from '../../db';
import { roles, students, trainers, userRoles, type InstituteSettings, type PublicUser, type User } from '../../db/schema';
import type { DbLike } from '../../db/types';
import { first } from '../../db/query';
import { defaultSignature } from '../../pdf/brandAssets';

/**
 * Owners always hold the wildcard, whatever their stored list says. Student
 * and candidate logins hold nothing: the portal is reached by account type, never by
 * back-office permissions, so a mis-granted permission cannot open staff data.
 */
type AccessFields = Pick<User, 'id' | 'role' | 'permissions' | 'accountType'> & Partial<Pick<User, 'revokedPermissions' | 'disabledModules'>>;

/** The ids and permissions of a person's roles. */
export async function rolesOf(userId: string, database: DbLike = db): Promise<{ id: string; permissions: string[] }[]> {
  return await database
    .select({ id: roles.id, permissions: roles.permissions })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(eq(userRoles.userId, userId))
    ;
}

/**
 * What a person may do, computed on the server for every request:
 * (their roles' permissions + individual grants) - revoked permissions,
 * keeping only permissions of modules that are switched on for them.
 * Owners always hold everything; student and candidate logins hold no
 * back-office permission at all (their portals go by account type).
 */
export function computePermissions(user: AccessFields, rolePermissions: readonly string[]): string[] {
  if (user.accountType === 'student' || user.accountType === 'candidate' || user.accountType === 'spoc') return [];
  if (user.role === 'owner') return [ALL_PERMISSIONS];
  const granted = new Set<string>([...user.permissions, ...rolePermissions]);
  for (const p of user.revokedPermissions ?? []) granted.delete(p);
  const disabled = new Set<string>(user.disabledModules ?? []);
  const known = new Set<string>(PERMISSIONS);
  return [...granted].filter((p) => known.has(p) && !disabled.has(moduleOf(p))).sort();
}

export async function permissionsFor(user: AccessFields, database: DbLike = db): Promise<string[]> {
  if (user.accountType === 'student' || user.accountType === 'candidate' || user.accountType === 'spoc' || user.role === 'owner') return computePermissions(user, []);
  const held = await rolesOf(user.id, database);
  return computePermissions(user, held.flatMap((r) => r.permissions));
}

export interface AccountLinks {
  studentId: string | null;
  trainerId: string | null;
}

/**
 * Student records in these states may not use the portal (graduated students
 * still may: they download certificates and receipts).
 */
export const PORTAL_BLOCKED_STUDENT_STATUSES: readonly string[] = ['inactive', 'suspended'];

/** True when the student record behind a student login is inactive or suspended. */
export async function studentPortalBlocked(userId: string, database: DbLike = db): Promise<boolean> {
  const record = first(await database.select({ status: students.status }).from(students).where(eq(students.userId, userId)));
  return Boolean(record && PORTAL_BLOCKED_STUDENT_STATUSES.includes(record.status));
}

/** The student or trainer record a portal login belongs to. */
export async function accountLinks(user: Pick<User, 'id' | 'accountType'> & { email?: string }, database: DbLike = db): Promise<AccountLinks> {
  if (user.accountType === 'student') {
    let studentId = (first(await database.select({ id: students.id }).from(students).where(eq(students.userId, user.id))))?.id ?? null;
    if (!studentId && user.email) {
      const match = first(await database.select({ id: students.id }).from(students).where(sql`lower(${students.email}) = ${user.email.toLowerCase()}`));
      if (match) {
        studentId = match.id;
        try {
          await database.update(students).set({ userId: user.id }).where(eq(students.id, match.id));
        } catch {
          // ignore unique constraint if already linked elsewhere
        }
      }
    }
    return { studentId, trainerId: null };
  }
  if (user.accountType === 'faculty') {
    let trainerId = (first(await database.select({ id: trainers.id }).from(trainers).where(eq(trainers.userId, user.id))))?.id ?? null;
    if (!trainerId && user.email) {
      const match = first(await database.select({ id: trainers.id }).from(trainers).where(sql`lower(${trainers.email}) = ${user.email.toLowerCase()}`));
      if (match) {
        trainerId = match.id;
        try {
          await database.update(trainers).set({ userId: user.id }).where(eq(trainers.id, match.id));
        } catch {
          // ignore unique constraint if already linked elsewhere
        }
      }
    }
    return { studentId: null, trainerId };
  }
  return { studentId: null, trainerId: null };
}

/** Only office staff have a job role; the owner is the admin. */
function jobRoleOf(user: Pick<User, 'role' | 'accountType' | 'jobRole'>): JobRole | null {
  return user.role === 'staff' && user.accountType === 'team' ? (user.jobRole ?? null) : null;
}

export function toPublicUser(user: User): PublicUser {
  const { passwordHash: _p, tokenVersion: _t, failedLoginCount: _f, lockedUntil: _l, ...rest } = user;
  return rest;
}

export async function toSessionUser(user: User | PublicUser, given?: AccountLinks): Promise<SessionUser> {
  const links = given ?? (await accountLinks(user));
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    accountType: user.accountType,
    jobRole: jobRoleOf(user),
    studentId: links.studentId,
    trainerId: links.trainerId,
    hasPhoto: Boolean(user.photoKey),
    permissions: await permissionsFor(user),
    mustChangePassword: user.mustChangePassword,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
  };
}

export async function toUserSummary(user: User | PublicUser, given?: AccountLinks): Promise<UserSummary> {
  const links = given ?? (await accountLinks(user));
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    accountType: user.accountType,
    jobRole: jobRoleOf(user),
    // Individual grants (what the staff form edits); owners show the wildcard.
    permissions: user.role === 'owner' ? [ALL_PERMISSIONS] : [...user.permissions],
    roleIds: (await rolesOf(user.id)).map((r) => r.id),
    revokedPermissions: [...(user.revokedPermissions ?? [])],
    disabledModules: [...(user.disabledModules ?? [])],
    effectivePermissions: await permissionsFor(user),
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
    staffCode: user.staffCode,
    designation: user.designation,
    department: user.department,
    employmentType: user.employmentType,
    joinedOn: user.joinedOn,
    specialisation: user.specialisation,
    bio: user.bio,
    hasPhoto: Boolean(user.photoKey),
    trainerId: links.trainerId,
    studentId: links.studentId,
  };
}

export function toInstituteInfo(settings: InstituteSettings): InstituteInfo {
  return {
    name: settings.name,
    legalName: settings.legalName,
    tagline: settings.tagline,
    logoUrl: settings.logoUrl,
    email: settings.email,
    phone: settings.phone,
    website: settings.website,
    address: settings.address,
    taxId: settings.taxId,
    cin: settings.cin,
    receiptNote: settings.receiptNote,
    receiptTerms: settings.receiptTerms,
    signatoryName: settings.signatoryName,
    billStartNumber: settings.billStartNumber,
    hasReceiptLogo: Boolean(settings.receiptLogoKey),
    // With nothing uploaded, bills carry the built-in signature with the company stamp.
    hasSignature: Boolean(settings.signatureKey) || Boolean(defaultSignature()),
    signatureIsDefault: !settings.signatureKey && Boolean(defaultSignature()),
    timezone: settings.timezone,
    currency: settings.currency,
    locale: settings.locale,
    fiscalYearStartMonth: settings.fiscalYearStartMonth,
    weekStartsOn: settings.weekStartsOn,
    studentCodePrefix: settings.studentCodePrefix,
    admissionNumberPrefix: settings.admissionNumberPrefix,
    receiptNumberPrefix: settings.receiptNumberPrefix,
    leadCodePrefix: settings.leadCodePrefix,
    expenseCodePrefix: settings.expenseCodePrefix,
    expenseApprovalRequired: settings.expenseApprovalRequired,
    dueReminderDays: settings.dueReminderDays,
    unassignedAlertDays: settings.unassignedAlertDays,
    reportRecipients: settings.reportRecipients,
    spocLoginEnabled: Boolean(settings.spocLoginEnabled),
  };
}
