/**
 * Roles and each person's access: the Super Admin's central control.
 *
 * A person's access = their roles' permissions + individual grants -
 * revoked permissions, limited to the modules switched on for them (see
 * computePermissions). Rules, all enforced here on the server:
 *
 *   - roles are created, edited and deleted only with roles:manage
 *     (owner-granted); system roles cannot be deleted or renamed;
 *   - a role never contains an owner-granted permission (bills:generate,
 *     roles:manage): those are given to a person individually, by the owner;
 *   - changing someone's access needs users:write, and nobody can give
 *     access they do not hold themselves;
 *   - only an owner changes an owner's account or their own access;
 *   - every change is audited with what it was before and after.
 *
 * Nothing here signs anyone out: access is re-read on every request, so a
 * change applies to the person's very next request.
 */

import { MODULES, MODULE_LABELS, MODULE_PERMISSIONS, OWNER_GRANTED_PERMISSIONS, PERMISSIONS, nonEmptyString, optionalString, type Module, type Permission } from '@ims/shared';
import { and, asc, count, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db';
import { roles, userRoles, users, type RoleRow, type User } from '../../db/schema';
import { recordAudit } from '../../services/audit';
import { ApiError } from '../../utils/ApiError';
import type { RequestContext } from '../../utils/context';
import { computePermissions, permissionsFor, rolesOf } from '../users/serialize';
import { first, one } from '../../db/query';

const permissionList = z
  .array(z.enum(PERMISSIONS))
  .max(PERMISSIONS.length)
  .transform((list) => [...new Set(list)].sort());

const holds = (ctx: RequestContext, permission: string) => ctx.isOwner || ctx.permissions.includes('*') || ctx.permissions.includes(permission);

/* ------------------------------------------------------------------ *
 * Modules
 * ------------------------------------------------------------------ */

export function modulesCatalogue() {
  return MODULES.map((key) => ({ key, label: MODULE_LABELS[key], permissions: MODULE_PERMISSIONS[key] }));
}

/* ------------------------------------------------------------------ *
 * Roles
 * ------------------------------------------------------------------ */

function roleDto(r: RoleRow, members: number) {
  return { id: r.id, key: r.key, name: r.name, description: r.description, permissions: r.permissions, isSystem: r.isSystem, members, updatedAt: r.updatedAt.toISOString() };
}

export async function listRoles() {
  const rows = await db.select().from(roles).orderBy(asc(roles.isSystem), asc(roles.name));
  const counts = await db.select({ roleId: userRoles.roleId, n: count() }).from(userRoles).groupBy(userRoles.roleId);
  const byRole = new Map(counts.map((c) => [c.roleId, c.n]));
  // System roles first, then custom ones, each by name.
  return rows.sort((a, b) => Number(b.isSystem) - Number(a.isSystem) || a.name.localeCompare(b.name)).map((r) => roleDto(r, byRole.get(r.id) ?? 0));
}

async function roleRow(id: string): Promise<RoleRow> {
  const r = first(await db.select().from(roles).where(eq(roles.id, id)));
  if (!r) throw ApiError.notFound('Role');
  return r;
}

const roleSchema = z.object({
  name: nonEmptyString(80, 'Name'),
  description: optionalString(300),
  permissions: permissionList,
});

function assertRolePermissions(permissions: readonly string[]) {
  const owner = permissions.filter((p) => OWNER_GRANTED_PERMISSIONS.includes(p as Permission));
  if (owner.length) {
    throw ApiError.validation([{ path: 'permissions', message: `${owner.join(', ')} cannot be part of a role: only the owner gives it, to a person` }]);
  }
}

async function assertNameFree(name: string, exceptId?: string) {
  const clash = first(await db
    .select({ id: roles.id })
    .from(roles)
    .where(and(sql`lower(${roles.name}) = ${name.toLowerCase()}`, exceptId ? ne(roles.id, exceptId) : undefined))
    );
  if (clash) throw ApiError.conflict('A role with this name already exists.', 'ROLE_NAME_TAKEN');
}

export async function createRole(ctx: RequestContext, raw: unknown) {
  const input = roleSchema.parse(raw ?? {});
  assertRolePermissions(input.permissions);
  await assertNameFree(input.name);
  const row = await db.transaction(async (tx) => {
    const created = one(await tx
      .insert(roles)
      .values({ name: input.name, description: input.description ?? null, permissions: input.permissions, isSystem: false, createdById: ctx.actorId || null })
      .returning()
      );
    await recordAudit(tx, ctx, { action: 'create', entityType: 'role', entityId: created.id, summary: `Created the role "${created.name}"`, after: created });
    return created;
  });
  return roleDto(row, 0);
}

/** System roles keep their name; their permissions can be changed. */
export async function updateRole(ctx: RequestContext, id: string, raw: unknown) {
  const existing = await roleRow(id);
  const input = roleSchema.parse(raw ?? {});
  assertRolePermissions(input.permissions);
  const name = existing.isSystem ? existing.name : input.name;
  if (!existing.isSystem) await assertNameFree(name, id);
  const row = await db.transaction(async (tx) => {
    const updated = one(await tx
      .update(roles)
      .set({ name, description: input.description ?? null, permissions: input.permissions })
      .where(eq(roles.id, id))
      .returning()
      );
    await recordAudit(tx, ctx, { action: 'update', entityType: 'role', entityId: id, summary: `Changed the role "${name}"`, before: existing, after: updated });
    return updated;
  });
  const members = (first(await db.select({ n: count() }).from(userRoles).where(eq(userRoles.roleId, id))))?.n ?? 0;
  return roleDto(row, members);
}

export async function deleteRole(ctx: RequestContext, id: string) {
  const existing = await roleRow(id);
  if (existing.isSystem) throw ApiError.conflict('A system role cannot be deleted. Change its permissions instead.', 'SYSTEM_ROLE');
  await db.transaction(async (tx) => {
    // Holders lose the role (and only what it gave them) at once.
    await tx.delete(userRoles).where(eq(userRoles.roleId, id));
    await tx.delete(roles).where(eq(roles.id, id));
    await recordAudit(tx, ctx, { action: 'delete', entityType: 'role', entityId: id, summary: `Deleted the role "${existing.name}"`, before: existing });
  });
}

/* ------------------------------------------------------------------ *
 * A person's access
 * ------------------------------------------------------------------ */

async function userRow(id: string): Promise<User> {
  const u = first(await db.select().from(users).where(eq(users.id, id)));
  if (!u) throw ApiError.notFound('User');
  return u;
}

export async function getAccess(userId: string) {
  const u = await userRow(userId);
  const held = await rolesOf(u.id);
  return {
    userId: u.id,
    role: u.role,
    accountType: u.accountType,
    roleIds: held.map((r) => r.id),
    permissions: u.role === 'owner' ? ['*'] : [...u.permissions],
    revokedPermissions: [...u.revokedPermissions],
    disabledModules: [...u.disabledModules],
    effectivePermissions: await permissionsFor(u),
  };
}

const accessSchema = z.object({
  roleIds: z.array(z.string().min(1).max(64)).max(50).transform((l) => [...new Set(l)]),
  permissions: permissionList,
  revokedPermissions: permissionList,
  disabledModules: z.array(z.enum(MODULES)).max(MODULES.length).transform((l) => [...new Set(l)].sort()),
});

export type AccessInput = z.input<typeof accessSchema>;

/**
 * Replace a person's roles, individual grants, revocations and module
 * switches. The resulting access must be within the actor's own (nobody
 * grants what they do not hold).
 */
export async function setAccess(ctx: RequestContext, userId: string, raw: unknown) {
  const input = accessSchema.parse(raw ?? {});
  const target = await userRow(userId);
  if (target.role === 'owner' && !ctx.isOwner) throw ApiError.forbidden("Only an owner can change an owner's access.");
  if (target.id === ctx.actorId && !ctx.isOwner) throw ApiError.forbidden('You cannot change your own access. Ask the Super Admin.');
  if (target.accountType === 'student' || target.accountType === 'candidate' || target.accountType === 'spoc') {
    throw ApiError.unprocessable('Student, candidate and SPOC logins reach only their own portal; they hold no back-office access.', 'PORTAL_ACCOUNT');
  }

  const chosen = input.roleIds.length ? await db.select().from(roles).where(inArray(roles.id, input.roleIds)) : [];
  if (chosen.length !== input.roleIds.length) throw ApiError.validation([{ path: 'roleIds', message: 'One of the roles does not exist' }]);

  const owner = input.permissions.filter((p) => OWNER_GRANTED_PERMISSIONS.includes(p) && !target.permissions.includes(p));
  if (owner.length && !ctx.isOwner) throw ApiError.forbidden(`Only the owner can give ${owner.join(', ')}.`);

  const next = computePermissions({ ...target, permissions: input.permissions, revokedPermissions: input.revokedPermissions, disabledModules: input.disabledModules }, chosen.flatMap((r) => r.permissions));
  if (!ctx.isOwner) {
    const missing = next.filter((p) => !holds(ctx, p));
    if (missing.length) throw ApiError.forbidden(`You cannot give access you do not hold: ${missing.join(', ')}`);
  }

  const before = await getAccess(userId);
  await db.transaction(async (tx) => {
    await tx.update(users).set({ permissions: input.permissions, revokedPermissions: input.revokedPermissions, disabledModules: input.disabledModules }).where(eq(users.id, userId));
    await tx.delete(userRoles).where(eq(userRoles.userId, userId));
    for (const r of chosen) await tx.insert(userRoles).values({ userId, roleId: r.id, assignedById: ctx.actorId || null });
    await recordAudit(tx, ctx, {
      action: 'update',
      entityType: 'user_access',
      entityId: userId,
      summary: `Changed the access of ${target.name}: roles ${chosen.map((r) => r.name).join(', ') || 'none'}${input.disabledModules.length ? `; modules off: ${input.disabledModules.join(', ')}` : ''}`,
      before,
      after: { roleIds: input.roleIds, permissions: input.permissions, revokedPermissions: input.revokedPermissions, disabledModules: input.disabledModules, effectivePermissions: next },
    });
  });
  return await getAccess(userId);
}

/**
 * Give one permission (an approved request). Removes it from the person's
 * revocations, switches its module on, and records it as an individual grant.
 */
export async function grantPermission(ctx: RequestContext, userId: string, permission: Permission) {
  const current = await getAccess(userId);
  const module: Module = (Object.entries(MODULE_PERMISSIONS).find(([, list]) => list.includes(permission))?.[0] ?? 'crm') as Module;
  return await setAccess(ctx, userId, {
    roleIds: current.roleIds,
    permissions: [...new Set([...current.permissions.filter((p) => p !== '*'), permission])] as Permission[],
    revokedPermissions: current.revokedPermissions.filter((p) => p !== permission) as Permission[],
    disabledModules: current.disabledModules.filter((m) => m !== module) as Module[],
  });
}

/** Switch a module on for a person (an approved module request). */
export async function enableModule(ctx: RequestContext, userId: string, module: Module) {
  const current = await getAccess(userId);
  return await setAccess(ctx, userId, {
    roleIds: current.roleIds,
    permissions: current.permissions.filter((p) => p !== '*') as Permission[],
    revokedPermissions: current.revokedPermissions as Permission[],
    disabledModules: current.disabledModules.filter((m) => m !== module) as Module[],
  });
}

export { holds as actorHolds };
