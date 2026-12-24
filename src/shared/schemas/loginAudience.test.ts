import { audienceMismatchMessage, loginSchema } from '@ims/shared';
import { describe, expect, it } from 'vitest';

const owner = { role: 'owner' as const, accountType: 'team' as const, jobRole: null };
const admin = { role: 'staff' as const, accountType: 'team' as const, jobRole: 'administrator' };
const crmStaff = { role: 'staff' as const, accountType: 'team' as const, jobRole: 'counsellor' };
const faculty = { role: 'staff' as const, accountType: 'faculty' as const, jobRole: null };
const student = { role: 'staff' as const, accountType: 'student' as const, jobRole: null };
const candidate = { role: 'staff' as const, accountType: 'candidate' as const, jobRole: null };

describe('CRM Login audience rules', () => {
  it('Office admits only owner/admin credentials and blocks staff, faculty and students', () => {
    expect(audienceMismatchMessage(owner, 'crm', 'office')).toBeNull();
    expect(audienceMismatchMessage(admin, 'crm', 'office')).toBeNull();
    expect(audienceMismatchMessage(crmStaff, 'crm', 'office')).toContain('Admin credentials only');
    expect(audienceMismatchMessage(faculty, 'crm', 'office')).toContain('Admin credentials only');
    expect(audienceMismatchMessage(student, 'crm', 'office')).toContain('Student tab');
  });

  it('Faculty / Staff admits faculty and non-admin staff and blocks admin and students', () => {
    expect(audienceMismatchMessage(faculty, 'crm', 'faculty')).toBeNull();
    expect(audienceMismatchMessage(crmStaff, 'crm', 'faculty')).toBeNull();
    expect(audienceMismatchMessage(owner, 'crm', 'faculty')).toContain('Office tab');
    expect(audienceMismatchMessage(admin, 'crm', 'faculty')).toContain('Office tab');
    expect(audienceMismatchMessage(student, 'crm', 'faculty')).toContain('Student tab');
  });

  it('Student admits only students and blocks everyone else', () => {
    expect(audienceMismatchMessage(student, 'crm', 'student')).toBeNull();
    expect(audienceMismatchMessage(owner, 'crm', 'student')).toContain('student accounts only');
    expect(audienceMismatchMessage(admin, 'crm', 'student')).toContain('student accounts only');
    expect(audienceMismatchMessage(crmStaff, 'crm', 'student')).toContain('student accounts only');
    expect(audienceMismatchMessage(faculty, 'crm', 'student')).toContain('student accounts only');
  });

  it('keeps candidates restricted to Interview Portal and validates audience in loginSchema', () => {
    expect(audienceMismatchMessage(candidate, 'crm', 'office')).toContain('Interview Portal');
    expect(audienceMismatchMessage(candidate, 'interview')).toBeNull();
    expect(loginSchema.parse({ email: 'a@b.com', password: 'secret', portal: 'crm', audience: 'faculty' }).audience).toBe('faculty');
  });

  it('isolates SPOC logins strictly to the SPOC tab', () => {
    const spoc = { role: 'staff' as const, accountType: 'spoc' as const, jobRole: null };
    expect(audienceMismatchMessage(spoc, 'crm', 'spoc')).toBeNull();
    expect(audienceMismatchMessage(spoc, 'crm', 'office')).toContain('SPOC tab');
    expect(audienceMismatchMessage(spoc, 'crm', 'faculty')).toContain('SPOC tab');
    expect(audienceMismatchMessage(spoc, 'crm', 'student')).toContain('SPOC tab');
    expect(audienceMismatchMessage(admin, 'crm', 'spoc')).toContain('SPOC accounts only');
    expect(loginSchema.parse({ email: 'spoc_psg01', password: 'secret', portal: 'crm', audience: 'spoc' }).email).toBe('spoc_psg01');
  });
});
