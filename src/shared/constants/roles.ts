/**
 * Roles and permissions.
 *
 * Permissions are plain `resource:action` strings so they can be stored on a
 * user row, sent in a token, and checked by one middleware without a lookup
 * table. The owner role is deliberately NOT "every permission listed" -- it is
 * a wildcard, so adding a new permission never silently locks the owner out.
 */

export const ROLES = ['owner', 'staff'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner / Admin',
  staff: 'Staff',
};

/**
 * Who an account is for. It decides which application the person sees:
 *   team    -- owner and office staff: the full back office, by permission;
 *   faculty -- a trainer: only their own batches (enforced on the server);
 *   student -- the student portal only, scoped to their own records;
 *   candidate -- a job applicant: the candidate portal only (their own
 *               applications, interviews and assessments; never results).
 * Kept separate from `role` (owner/staff), which governs administration.
 */
export const ACCOUNT_TYPES = ['team', 'faculty', 'student', 'candidate', 'spoc'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  team: 'Team member',
  faculty: 'Faculty',
  student: 'Student',
  candidate: 'Job candidate',
  spoc: 'SPOC',
};

export const LOGIN_AUDIENCES = ['office', 'faculty', 'student', 'spoc'] as const;
export type LoginAudience = (typeof LOGIN_AUDIENCES)[number];

/** Admin credentials allowed under the CRM "Office" login tab. */
export function isAdminCredential(user: { role: Role; accountType: AccountType; jobRole: string | null }): boolean {
  return user.role === 'owner' || (user.accountType === 'team' && user.jobRole === 'administrator');
}

/**
 * Checks whether a signed-in user belongs to the selected CRM login tab:
 *   office  -> Owner & Administrator credentials only
 *   faculty -> Faculty / trainers AND all other non-admin staff credentials
 *   student -> Student accounts only
 */
export function audienceMismatchMessage(
  user: { role: Role; accountType: AccountType; jobRole: string | null },
  portal?: 'crm' | 'interview' | 'super-admin',
  audience?: LoginAudience,
): string | null {
  if (portal === 'crm' && user.accountType === 'candidate') {
    return 'Job candidates must sign in through the Interview Portal.';
  }
  if (!audience) return null;

  const isAdmin = isAdminCredential(user);
  const isStudent = user.accountType === 'student';
  const isSpoc = user.accountType === 'spoc';
  const isFacultyOrStaff =
    user.accountType === 'faculty' || (user.accountType === 'team' && !isAdmin);

  if (audience === 'office') {
    if (isAdmin) return null;
    if (isStudent) return 'Student accounts must sign in under the Student tab.';
    if (isSpoc) return 'SPOC accounts must sign in under the SPOC tab.';
    return 'Office login is for Admin credentials only. Please use the Faculty / Staff tab.';
  }
  if (audience === 'faculty') {
    if (isFacultyOrStaff) return null;
    if (isStudent) return 'Student accounts must sign in under the Student tab.';
    if (isSpoc) return 'SPOC accounts must sign in under the SPOC tab.';
    if (isAdmin) return 'Admin credentials must sign in under the Office tab.';
    return 'Please sign in from the appropriate portal.';
  }
  if (audience === 'student') {
    if (isStudent) return null;
    if (isSpoc) return 'SPOC accounts must sign in under the SPOC tab.';
    return 'Student login is for student accounts only. Please select the Office or Faculty / Staff tab.';
  }
  if (audience === 'spoc') {
    if (isSpoc) return null;
    return 'SPOC login is for SPOC accounts only. Please select the appropriate tab.';
  }
  return null;
}

export const PERMISSIONS = [
  // Leads and CRM
  'leads:read',
  'leads:write',
  'leads:assign',
  'leads:export',

  // Students
  'students:read',
  'students:write',

  // Courses
  'courses:read',
  'courses:write',

  // Admissions
  'admissions:read',
  'admissions:write',
  'admissions:cancel',

  // Money -- recording a payment and reversing one are separate powers on
  // purpose, so a counsellor can take a fee but not undo one.
  'payments:read',
  'payments:write',
  'payments:reverse',
  'payments:refund',
  'feePlans:read',
  'feePlans:write',
  'discounts:approve',

  // Financing
  'loans:read',
  'loans:write',
  'loans:approve',
  'loans:disburse',

  // Delivery
  'batches:read',
  'batches:write',
  'batches:assign',

  // Placement
  'placements:read',
  'placements:write',
  'placements:offer',

  // Teaching: class schedule, attendance, exams, study material, certificates
  'schedule:read',
  'schedule:write',
  'attendance:read',
  'attendance:write',
  'exams:read',
  'exams:write',
  'materials:read',
  'materials:write',
  'certificates:read',
  'certificates:issue',

  // People operations. Every team member and faculty can request leave and
  // assets and work on their own tasks; these grant the management side.
  'leave:approve',
  'tasks:assign',
  'inventory:read',
  'inventory:write',
  'inventory:approve',

  // Give or remove student / faculty portal logins
  'portal:manage',

  // Expenses
  'expenses:read',
  'expenses:write',
  'expenses:approve',

  // Intelligence
  'reports:read',
  'reports:financial',
  'reports:export',
  'reports:email',

  // Documents -- 'restricted' guards loan paperwork and identity documents.
  'documents:read',
  'documents:write',
  'documents:restricted',

  // Bulk import of leads and students from CSV/Excel
  'data:import',

  // The bill generator (bills for walk-in payers as well as students). Held
  // only by the owner unless the owner grants it: no job role includes it.
  'bills:generate',

  // The public website: page copy, programmes, solutions, MOUs, CSR projects.
  // Publishing (and removing) is separate from editing, so a writer's draft
  // goes live only when someone trusted with the website publishes it.
  'website:read',
  'website:write',
  'website:publish',

  // Recruitment: vacancies on the careers page and the applications they bring
  'jobPostings:read',
  'jobPostings:write',
  'applications:read',
  'applications:write',
  // Interviewers: see the rounds assigned to them and record their feedback
  'interviews:feedback',

  // Administration
  'users:read',
  'users:write',
  'settings:read',
  'settings:write',
  'audit:read',
  // Admin Addon: SPOC accounts, Excel credentials, question banks & test marks
  'spoc:read',
  'spoc:write',
  // Create, edit and delete roles (owner-granted only, like the bill generator)
  'roles:manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** Wildcard held only by the owner role. */
export const ALL_PERMISSIONS = '*' as const;

/**
 * Default grants when a user is created. An owner gets the wildcard; staff get
 * a conservative read-mostly set that the owner widens per user. Nothing here
 * is authoritative at request time -- the server always re-reads the stored
 * grants, never trusts a client claim.
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<Role, readonly (Permission | typeof ALL_PERMISSIONS)[]> =
  {
    owner: [ALL_PERMISSIONS],
    staff: [
      'leads:read',
      'leads:write',
      'students:read',
      'students:write',
      'courses:read',
      'admissions:read',
      'admissions:write',
      'payments:read',
      'payments:write',
      'feePlans:read',
      'loans:read',
      'batches:read',
      'placements:read',
      'placements:write',
      'expenses:read',
      'reports:read',
      'documents:read',
      'documents:write',
    ],
  };

/**
 * Starting grants for a faculty login. The server additionally limits every
 * faculty request to the batches they teach, whatever is granted here.
 */
export const DEFAULT_FACULTY_PERMISSIONS: readonly Permission[] = [
  'batches:read',
  'schedule:read',
  'schedule:write',
  'attendance:read',
  'attendance:write',
  'exams:read',
  'exams:write',
  'materials:read',
  'materials:write',
];

/**
 * What an office (team) account does day to day. The owner is the super
 * admin. Other office accounts are:
 *   - administrator -- runs the whole back office: every permission, but not
 *     the owner's powers (only an owner creates, promotes or changes owners,
 *     and nobody can grant a permission they do not hold);
 *   - accountant    -- fees, payments, refunds, loans, expenses and financial
 *     reports;
 *   - counsellor    -- enquiries to admission;
 *   - office staff  -- fees, payments, expenses and day-to-day operations;
 *   - CRM manager   -- the whole CRM module;
 *   - CRM staff     -- the CRM's everyday set;
 *   - website manager (content_manager) -- the public website and its vacancies;
 *   - interview admin (hr) -- vacancies, applications, assessments, interviews;
 *   - interviewer   -- the interview rounds assigned to them, and their feedback.
 * The job role picks the starting permissions when the account is created,
 * and shapes that person's side navigation and landing page. Permissions stay
 * authoritative: the owner can still widen or narrow them per person, and the
 * server checks permissions, never the job role.
 */
export const JOB_ROLES = ['administrator', 'crm_manager', 'crm_staff', 'accountant', 'counsellor', 'office_staff', 'content_manager', 'hr', 'interviewer'] as const;
export type JobRole = (typeof JOB_ROLES)[number];

export const JOB_ROLE_LABELS: Record<JobRole, string> = {
  administrator: 'Admin',
  crm_manager: 'CRM Manager',
  crm_staff: 'CRM Staff',
  accountant: 'Accountant',
  counsellor: 'Counsellor',
  office_staff: 'Office staff',
  content_manager: 'Website Manager',
  hr: 'Interview Admin (HR)',
  interviewer: 'Interviewer',
};

export const JOB_ROLE_PERMISSIONS: Record<JobRole, readonly Permission[]> = {
  // Every permission in the catalogue (permissions added later are included
  // automatically) except the bill generator, which only the owner grants.
  // Still not an owner: see the comment on JOB_ROLES.
  administrator: PERMISSIONS.filter((p) => p !== 'bills:generate' && p !== 'roles:manage'),
  // The whole CRM module: enquiries to placement, money, teaching, reports.
  crm_manager: [
    'leads:read', 'leads:write', 'leads:assign', 'leads:export',
    'students:read', 'students:write', 'courses:read', 'courses:write',
    'admissions:read', 'admissions:write', 'admissions:cancel',
    'payments:read', 'payments:write', 'payments:reverse', 'payments:refund',
    'feePlans:read', 'feePlans:write', 'discounts:approve',
    'loans:read', 'loans:write', 'loans:approve', 'loans:disburse',
    'batches:read', 'batches:write', 'batches:assign',
    'placements:read', 'placements:write', 'placements:offer',
    'schedule:read', 'schedule:write', 'attendance:read', 'attendance:write',
    'exams:read', 'exams:write', 'materials:read', 'materials:write',
    'certificates:read', 'certificates:issue',
    'leave:approve', 'tasks:assign', 'inventory:read', 'inventory:write', 'inventory:approve',
    'portal:manage', 'expenses:read', 'expenses:write', 'expenses:approve',
    'reports:read', 'reports:financial', 'reports:export', 'reports:email',
    'documents:read', 'documents:write', 'documents:restricted', 'data:import',
  ],
  // The CRM's everyday staff set (what a new staff account always started with).
  crm_staff: [
    'leads:read', 'leads:write', 'students:read', 'students:write', 'courses:read',
    'admissions:read', 'admissions:write', 'payments:read', 'payments:write', 'feePlans:read',
    'loans:read', 'batches:read', 'placements:read', 'placements:write', 'expenses:read',
    'reports:read', 'documents:read', 'documents:write',
  ],
  accountant: [
    'students:read',
    'courses:read',
    'admissions:read',
    'payments:read',
    'payments:write',
    'payments:reverse',
    'payments:refund',
    'feePlans:read',
    'feePlans:write',
    'discounts:approve',
    'loans:read',
    'loans:write',
    'loans:approve',
    'loans:disburse',
    'expenses:read',
    'expenses:write',
    'expenses:approve',
    'reports:read',
    'reports:financial',
    'reports:export',
    'reports:email',
    'documents:read',
    'documents:write',
  ],
  counsellor: [
    'leads:read',
    'leads:write',
    'students:read',
    'students:write',
    'courses:read',
    'admissions:read',
    'admissions:write',
    'batches:read',
    'documents:read',
    'documents:write',
    'applications:read',
  ],
  office_staff: [
    'students:read',
    'students:write',
    'courses:read',
    'admissions:read',
    'payments:read',
    'payments:write',
    'feePlans:read',
    'feePlans:write',
    'loans:read',
    'expenses:read',
    'expenses:write',
    'batches:read',
    'batches:assign',
    'schedule:read',
    'attendance:read',
    'certificates:read',
    'documents:read',
    'documents:write',
    'inventory:read',
    'applications:read',
  ],
  content_manager: ['website:read', 'website:write', 'website:publish', 'jobPostings:read', 'jobPostings:write'],
  hr: ['jobPostings:read', 'jobPostings:write', 'applications:read', 'applications:write', 'interviews:feedback', 'leave:approve', 'documents:read'],
  interviewer: ['interviews:feedback'],
};

/** True when `granted` satisfies `required`, honouring the owner wildcard. */
export function hasPermission(
  granted: readonly string[] | undefined,
  required: Permission,
): boolean {
  if (!granted || granted.length === 0) return false;
  return granted.includes(ALL_PERMISSIONS) || granted.includes(required);
}

/** True only when every required permission is satisfied. */
export function hasAllPermissions(
  granted: readonly string[] | undefined,
  required: readonly Permission[],
): boolean {
  return required.every((p) => hasPermission(granted, p));
}

/** True when at least one of the required permissions is satisfied. */
export function hasAnyPermission(
  granted: readonly string[] | undefined,
  required: readonly Permission[],
): boolean {
  return required.some((p) => hasPermission(granted, p));
}
