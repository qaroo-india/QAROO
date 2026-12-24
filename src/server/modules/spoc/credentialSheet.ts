import { randomInt } from 'node:crypto';
import type { SpocAttemptAdminRow, SpocCreatedCredential, SpocCredentialPreviewRow } from '@ims/shared';
import { ApiError } from '../../utils/ApiError';
import { buildExportFile, buildTemplateWorkbook, readTable } from '../../services/tabular';

const MAX_CREDENTIAL_ROWS = 2_000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOGIN_ID_RE = /^[^\s]{3,200}$/;
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

export function generateSpocPassword(length = 10): string {
  const chars: string[] = [];
  for (let i = 0; i < length - 2; i += 1) {
    chars.push(PASSWORD_ALPHABET[randomInt(0, PASSWORD_ALPHABET.length)]!);
  }
  chars.push(String(randomInt(2, 10)));
  chars.push('ABCDEFGHJKLMNPQRSTUVWXYZ'[randomInt(0, 23)]!);
  return chars.join('');
}

const ALIASES = {
  name: new Set(['name', 'fullname', 'spocname', 'contactname', 'personname', 'candidatename', 'studentname']),
  contactEmail: new Set(['email', 'emailaddress', 'personalemail', 'contactemail', 'mail']),
  loginId: new Set(['usernamemailid', 'username', 'mailid', 'emailid', 'loginid', 'loginemail', 'userid']),
  phone: new Set(['phone', 'mobile', 'phonenumber', 'mobilenumber', 'mobileno', 'mobno', 'contactnumber', 'contact', 'whatsapp']),
  organization: new Set([
    'organizationcollagename',
    'organizationcollegename',
    'organization',
    'organisation',
    'collage',
    'collagename',
    'college',
    'collegename',
    'company',
    'companyname',
    'institution',
    'institute',
  ]),
  department: new Set(['department', 'dept', 'branch', 'stream']),
  designation: new Set(['designation', 'role', 'title', 'position']),
  domain: new Set(['domain', 'track', 'streamdomain', 'specialization', 'specialisation', 'subject']),
  groupName: new Set(['group', 'groupname', 'batch', 'cohort', 'slot', 'testgroup']),
  password: new Set(['password', 'passcode', 'pin', 'temporarypassword', 'temppassword']),
};

function normHeader(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export interface ParsedCredentialRow {
  preview: SpocCredentialPreviewRow;
  rawPassword: string;
}

export interface ParsedCredentialSheet {
  sheetName: string | null;
  sheetNames: string[];
  rows: ParsedCredentialRow[];
  readyCount: number;
  invalidCount: number;
  duplicateCount: number;
}

/**
 * Parse an uploaded `.xlsx` or `.csv` SPOC credential sheet supporting the
 * full 9-column format:
 *   Name | Email | Phone | Organization/Collage_Name | Department | Designation | Domain | Username/Mailid | Password
 * If `Username/Mailid` is blank, it falls back to `Email` as the login ID.
 */
export async function parseSpocCredentialSheet(
  file: { buffer: Buffer; originalname: string } | undefined,
  existingEmails: Set<string>,
  options?: { sheetName?: string; defaultGroupName?: string },
): Promise<ParsedCredentialSheet> {
  if (!file?.buffer || file.buffer.length === 0) {
    throw ApiError.badRequest('Upload an Excel (.xlsx) or CSV (.csv) file containing SPOC credentials.');
  }

  const table = await readTable(file.buffer, file.originalname || 'spoc-credentials.xlsx', {
    sheetName: options?.sheetName,
  });
  if (table.headers.length === 0 || table.rows.length === 0) {
    throw ApiError.badRequest('The uploaded file has no data rows.');
  }
  if (table.rows.length > MAX_CREDENTIAL_ROWS) {
    throw ApiError.badRequest(`Upload at most ${MAX_CREDENTIAL_ROWS} SPOC rows at once.`);
  }

  let nameCol = -1;
  let contactEmailCol = -1;
  let loginIdCol = -1;
  let phoneCol = -1;
  let orgCol = -1;
  let deptCol = -1;
  let desigCol = -1;
  let domainCol = -1;
  let groupCol = -1;
  let passwordCol = -1;

  table.headers.forEach((raw, idx) => {
    const n = normHeader(raw);
    if (nameCol < 0 && ALIASES.name.has(n)) nameCol = idx;
    else if (loginIdCol < 0 && ALIASES.loginId.has(n)) loginIdCol = idx;
    else if (contactEmailCol < 0 && ALIASES.contactEmail.has(n)) contactEmailCol = idx;
    else if (phoneCol < 0 && ALIASES.phone.has(n)) phoneCol = idx;
    else if (orgCol < 0 && ALIASES.organization.has(n)) orgCol = idx;
    else if (deptCol < 0 && ALIASES.department.has(n)) deptCol = idx;
    else if (desigCol < 0 && ALIASES.designation.has(n)) desigCol = idx;
    else if (domainCol < 0 && ALIASES.domain.has(n)) domainCol = idx;
    else if (groupCol < 0 && ALIASES.groupName.has(n)) groupCol = idx;
    else if (passwordCol < 0 && ALIASES.password.has(n)) passwordCol = idx;
  });

  if (nameCol < 0 || (loginIdCol < 0 && contactEmailCol < 0)) {
    throw ApiError.badRequest('Missing required columns: include "Name" and either "Username/Mailid" or "Email".');
  }

  const seenInFile = new Set<string>();
  const rows: ParsedCredentialRow[] = [];
  let readyCount = 0;
  let invalidCount = 0;
  let duplicateCount = 0;
  const fallbackGroup = options?.defaultGroupName?.trim() ?? '';

  for (let i = 0; i < table.rows.length; i += 1) {
    const cells = table.rows[i]!;
    const rowNumber = table.headerRow + 1 + i;
    const name = (cells[nameCol] ?? '').trim();
    const rawContactEmail = contactEmailCol >= 0 ? (cells[contactEmailCol] ?? '').trim().toLowerCase() : '';
    const rawLoginId = loginIdCol >= 0 ? (cells[loginIdCol] ?? '').trim().toLowerCase() : '';
    const email = rawLoginId || rawContactEmail;
    const contactEmail = rawContactEmail || (EMAIL_RE.test(email) ? email : '');

    const phone = phoneCol >= 0 ? (cells[phoneCol] ?? '').trim() : '';
    const organization = orgCol >= 0 ? (cells[orgCol] ?? '').trim() : '';
    const department = deptCol >= 0 ? (cells[deptCol] ?? '').trim() : '';
    const designation = desigCol >= 0 ? (cells[desigCol] ?? '').trim() : '';
    const domain = domainCol >= 0 ? (cells[domainCol] ?? '').trim() : '';
    const groupName = (groupCol >= 0 ? (cells[groupCol] ?? '').trim() : '') || fallbackGroup || domain;
    const rawPassword = passwordCol >= 0 ? (cells[passwordCol] ?? '').trim() : '';

    const errors: string[] = [];
    const warnings: string[] = [];

    if (!name) errors.push('Name is required');
    else if (name.length > 120) errors.push('Name exceeds 120 characters');

    if (!email) {
      errors.push('Username/Mailid (or Email) is required');
    } else if (!LOGIN_ID_RE.test(email)) {
      errors.push('Username/Mailid must be 3–200 characters with no spaces');
    }

    if (rawContactEmail && (!EMAIL_RE.test(rawContactEmail) || rawContactEmail.length > 200)) {
      errors.push('Email is not a valid email address');
    }

    if (rawPassword && (rawPassword.length < 6 || rawPassword.length > 128)) {
      errors.push('Password must be 6–128 characters (or leave blank to auto-generate)');
    }

    const isDup = Boolean(email && (existingEmails.has(email) || seenInFile.has(email)));
    if (email) seenInFile.add(email);

    if (!rawPassword) {
      warnings.push('Password blank — will auto-generate');
    }
    if (!rawLoginId && rawContactEmail) {
      warnings.push('Using Email as Username/Mailid');
    }

    let action: SpocCredentialPreviewRow['action'] = 'create';
    if (errors.length > 0) {
      action = 'skip';
      invalidCount += 1;
    } else if (isDup) {
      action = 'duplicate';
      errors.push(existingEmails.has(email) ? 'Login with this Username/Mailid already exists' : 'Duplicate Username/Mailid in file');
      duplicateCount += 1;
    } else {
      readyCount += 1;
    }

    rows.push({
      rawPassword,
      preview: {
        row: rowNumber,
        valid: errors.length === 0 && action === 'create',
        errors,
        warnings,
        action,
        data: {
          name,
          email,
          contactEmail,
          phone,
          organization,
          department,
          designation,
          domain,
          groupName,
          passwordProvided: Boolean(rawPassword),
        },
      },
    });
  }

  return {
    sheetName: table.sheetName,
    sheetNames: table.sheetNames,
    rows,
    readyCount,
    invalidCount,
    duplicateCount,
  };
}

export async function spocCredentialTemplateWorkbook(): Promise<Buffer> {
  return await buildTemplateWorkbook({
    sheetName: 'SPOC Credentials',
    headers: [
      'Name',
      'Email',
      'Phone',
      'Organization/Collage_Name',
      'Department',
      'Designation',
      'Domain',
      'Username/Mailid',
      'Password',
    ],
    example: [
      'Karthik R',
      'karthik@psgtech.ac.in',
      '9876543210',
      'PSG College of Technology',
      'Computer Science',
      'Placement SPOC',
      'Full Stack',
      'spoc.karthik@qaroo.in',
      '',
    ],
    guide: [
      { column: 'Name', required: true, example: 'Karthik R', notes: 'Full name of the SPOC (Single Point of Contact).' },
      { column: 'Email', required: false, example: 'karthik@psgtech.ac.in', notes: 'Contact email address (also used as login ID if Username/Mailid is left blank).' },
      { column: 'Phone', required: false, example: '9876543210', notes: 'Contact mobile number.' },
      { column: 'Organization/Collage_Name', required: false, example: 'PSG College of Technology', notes: 'College, university, or company name.' },
      { column: 'Department', required: false, example: 'Computer Science', notes: 'Academic department or business unit.' },
      { column: 'Designation', required: false, example: 'Placement SPOC', notes: 'SPOC designation or role.' },
      { column: 'Domain', required: false, example: 'Full Stack', notes: 'Domain/track (can also target domain-specific SPOC tests).' },
      { column: 'Username/Mailid', required: true, example: 'spoc.karthik@qaroo.in', notes: 'Login username or mail ID used to sign in on the CRM SPOC tab. Falls back to Email if blank.' },
      { column: 'Password', required: false, example: '', notes: 'Leave blank to auto-generate a secure 10-character password, or enter a custom password (6–128 chars).' },
    ],
  });
}

export async function buildCreatedCredentialsWorkbook(credentials: SpocCreatedCredential[]): Promise<{ buffer: Buffer; fileName: string; mimeType: string }> {
  const stamp = new Date().toISOString().slice(0, 10);
  return await buildExportFile({
    format: 'xlsx',
    sheetName: 'SPOC Logins',
    fileBase: 'spoc-credentials',
    stamp,
    headers: [
      'Row',
      'Name',
      'Email',
      'Phone',
      'Organization/Collage_Name',
      'Department',
      'Designation',
      'Domain',
      'Username/Mailid',
      'Password',
      'Status',
      'Notes',
    ],
    rows: credentials.map((c) => [
      c.row,
      c.name,
      c.contactEmail ?? '',
      c.phone ?? '',
      c.organization ?? '',
      c.department ?? '',
      c.designation ?? '',
      c.domain ?? '',
      c.email,
      c.password,
      c.status,
      c.reason ?? '',
    ]),
  });
}

export async function buildSpocResultsWorkbook(testTitle: string, rows: SpocAttemptAdminRow[]): Promise<{ buffer: Buffer; fileName: string; mimeType: string }> {
  const stamp = new Date().toISOString().slice(0, 10);
  const safeBase = `spoc-marks-${testTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || 'results'}`;
  return await buildExportFile({
    format: 'xlsx',
    sheetName: 'SPOC Marks',
    fileBase: safeBase,
    stamp,
    headers: ['SPOC Name', 'Username/Mailid', 'Organization/Collage_Name', 'Department', 'Domain', 'Test', 'Attempt #', 'Score', 'Total Marks', 'Percentage', 'Result', 'Submitted At'],
    rows: rows.map((r) => [
      r.spocName,
      r.email,
      r.organization ?? '',
      r.department ?? '',
      r.domain ?? '',
      r.testTitle,
      r.attemptNumber,
      r.score ?? '',
      r.totalMarks ?? '',
      r.percentBps !== null ? `${(r.percentBps / 100).toFixed(1)}%` : '',
      r.submittedAt ? (r.passed ? 'Pass' : 'Fail') : 'In Progress',
      r.submittedAt ? r.submittedAt.slice(0, 19).replace('T', ' ') : '',
    ]),
  });
}
