import { DEFAULT_FACULTY_PERMISSIONS, hasPermission, JOB_ROLE_PERMISSIONS, type AccountType, type JobRole, type Permission } from '@ims/shared';
import { describe, expect, it } from 'vitest';
import { firstAllowedPath, isExternalPath, roleLabel, visibleItems, visibleQuickActions, visibleSections } from './navigation';

const viewer = (accountType: AccountType, granted: readonly string[], jobRole: JobRole | null = null) => ({ accountType, jobRole, can: (permission: Permission) => hasPermission(granted, permission) });
const labels = (v: ReturnType<typeof viewer>) => visibleItems(v).map((i) => i.label);

describe('navigation follows who signed in', () => {
  it('shows an owner the whole back office, and no student pages', () => {
    const items = labels(viewer('team', ['*']));
    expect(items).toContain('Executive dashboard');
    expect(items).toContain('Attendance');
    expect(items).toContain('Placement drives');
    expect(items).toContain('Inventory & assets');
    expect(items).not.toContain('My teaching');
    expect(items).not.toContain('Fees & receipts');
  });

  it('shows staff only what they may open, dropping empty groups', () => {
    const sections = visibleSections(viewer('team', ['leads:read', 'payments:read']));
    const items = sections.flatMap((s) => s.items.map((i) => i.label));
    expect(items).toEqual(['Enquiries & leads', 'Fees & payments', 'Earlier receipts', 'Website messages', 'Notifications', 'Tasks', 'Leave', 'Inventory & assets', 'Help & requests']);
    expect(sections.map((s) => s.label)).not.toContain('Administration');
  });

  it('gives faculty a teaching workspace without office pages', () => {
    const items = labels(viewer('faculty', DEFAULT_FACULTY_PERMISSIONS));
    expect(items).toEqual(['My teaching', 'Batches & trainers', 'Class schedule', 'Attendance', 'Exams', 'Study material', 'Notifications', 'Tasks', 'Leave', 'Inventory & assets', 'Help & requests']);
    // Even a wrongly granted office permission does not surface office pages.
    expect(labels(viewer('faculty', ['payments:read', 'reports:read']))).not.toContain('Fees & payments');
    expect(visibleQuickActions(viewer('faculty', DEFAULT_FACULTY_PERMISSIONS)).map((a) => a.label)).toEqual(['Schedule a class', 'Take attendance', 'Create an exam', 'Share material']);
  });

  it('gives students only their portal', () => {
    const items = labels(viewer('student', []));
    expect(items).toEqual(['Overview', 'Classes', 'Attendance', 'Exams & results', 'Study material', 'Fees & receipts', 'Certificates', 'Placement', 'Notifications', 'Help & support', 'My profile']);
    expect(visibleQuickActions(viewer('student', ['*']))).toEqual([]);
  });

  it('gives a counsellor an enquiries-and-admissions menu that opens on Enquiries', () => {
    const counsellor = viewer('team', JOB_ROLE_PERMISSIONS.counsellor, 'counsellor');
    const sections = visibleSections(counsellor);
    expect(sections[0]!.label).toBe('Growth');
    expect(sections[0]!.items.map((i) => i.label)).toEqual(['Enquiries & leads', 'Students', 'Admissions', 'Courses']);
    const items = labels(counsellor);
    expect(items).not.toContain('Fees & payments');
    expect(items).not.toContain('Expenses');
    expect(items).not.toContain('Executive dashboard');
    expect(firstAllowedPath(counsellor)).toBe('/leads');
  });

  it('gives office staff a fees-first menu that opens on Fees & payments', () => {
    const office = viewer('team', JOB_ROLE_PERMISSIONS.office_staff, 'office_staff');
    const sections = visibleSections(office);
    expect(sections[0]!.label).toBe('Finance');
    expect(sections[0]!.items.map((i) => i.label)).toEqual(['Fees & payments', 'Instalment plans', 'Loans & financing', 'Expenses', 'Earlier receipts']);
    const items = labels(office);
    expect(items).not.toContain('Enquiries & leads');
    expect(items).toEqual(expect.arrayContaining(['Students', 'Batches & trainers', 'Class schedule', 'Certificates', 'Inventory & assets']));
    expect(firstAllowedPath(office)).toBe('/payments');
  });

  it('keeps the dashboard on top for an admin, and names every role', () => {
    const admin = viewer('team', ['*']);
    expect(visibleSections(admin)[0]!.label).toBe('Overview');
    expect(firstAllowedPath(admin)).toBe('/');
    // A job role never hides the dashboard from someone allowed to see it.
    expect(visibleSections(viewer('team', ['reports:read', 'payments:read'], 'office_staff')).map((s) => s.label).slice(0, 2)).toEqual(['Overview', 'Finance']);
    expect(roleLabel({ role: 'owner', accountType: 'team' })).toBe('Owner / Admin');
    expect(roleLabel({ role: 'staff', accountType: 'team', jobRole: 'counsellor' })).toBe('Counsellor');
    expect(roleLabel({ role: 'staff', accountType: 'team', jobRole: 'office_staff' })).toBe('Office staff');
    expect(roleLabel({ role: 'staff', accountType: 'team', jobRole: null })).toBe('Staff');
    expect(roleLabel({ role: 'staff', accountType: 'faculty' })).toBe('Faculty');
    expect(roleLabel({ role: 'staff', accountType: 'student' })).toBe('Student');
  });

  it('gives an administrator the whole back office and an accountant a finance-first menu', () => {
    const administrator = viewer('team', JOB_ROLE_PERMISSIONS.administrator, 'administrator');
    expect(labels(administrator)).toEqual(
      expect.arrayContaining(['Executive dashboard', 'Enquiries & leads', 'Fees & payments', 'Attendance', 'Placement drives', 'Inventory & assets']),
    );
    expect(visibleSections(administrator)[0]!.label).toBe('Overview');
    expect(firstAllowedPath(administrator)).toBe('/');
    expect(roleLabel({ role: 'staff', accountType: 'team', jobRole: 'administrator' })).toBe('Admin');

    const accountant = viewer('team', JOB_ROLE_PERMISSIONS.accountant, 'accountant');
    expect(visibleSections(accountant).map((s) => s.label).slice(0, 2)).toEqual(['Overview', 'Finance']);
    const items = labels(accountant);
    expect(items).toEqual(expect.arrayContaining(['Fees & payments', 'Instalment plans', 'Loans & financing', 'Expenses']));
    expect(items).not.toContain('Enquiries & leads');
    // Accountants read financial reports, so they open on the dashboard's collection figures.
    expect(firstAllowedPath(accountant)).toBe('/');
    expect(roleLabel({ role: 'staff', accountType: 'team', jobRole: 'accountant' })).toBe('Accountant');
  });

  it('starts a content manager and HR in the website admin, a page of its own', () => {
    const content = viewer('team', JOB_ROLE_PERMISSIONS.content_manager, 'content_manager');
    expect(visibleSections(content)[0]!.label).toBe('Website & hiring');
    expect(labels(content)).toEqual(expect.arrayContaining(['Website content', 'Job vacancies']));
    expect(labels(content)).not.toContain('Job applications');
    expect(firstAllowedPath(content)).toBe('/admin');
    expect(isExternalPath('/admin')).toBe(true);
    expect(roleLabel({ role: 'staff', accountType: 'team', jobRole: 'content_manager' })).toBe('Website Manager');

    const hr = viewer('team', JOB_ROLE_PERMISSIONS.hr, 'hr');
    expect(labels(hr)).toEqual(expect.arrayContaining(['Job vacancies', 'Job applications', 'Document center']));
    expect(labels(hr)).not.toContain('Website content');
    expect(firstAllowedPath(hr)).toBe('/admin/careers');
    expect(roleLabel({ role: 'staff', accountType: 'team', jobRole: 'hr' })).toBe('Interview Admin (HR)');

    // Pages of the application itself are never treated as leaving it.
    expect(isExternalPath('/leads')).toBe(false);
  });

  it('gives a job candidate only the candidate portal', () => {
    const candidate = viewer('candidate', []);
    expect(labels(candidate)).toEqual(['Overview', 'Assessments', 'Help & support', 'My profile']);
    expect(firstAllowedPath(candidate)).toBe('/candidate');
    expect(visibleQuickActions(candidate)).toEqual([]);
    expect(roleLabel({ role: 'staff', accountType: 'candidate' })).toBe('Job candidate');
    // Even a mistakenly granted permission shows no office page.
    expect(labels(viewer('candidate', ['leads:read']))).not.toContain('Enquiries & leads');
  });

  it('shows the bill generator only with its own permission', () => {
    expect(labels(viewer('team', ['payments:read']))).not.toContain('Bill generator');
    expect(labels(viewer('team', ['payments:read', 'bills:generate']))).toContain('Bill generator');
    expect(labels(viewer('team', [...JOB_ROLE_PERMISSIONS.administrator], 'administrator'))).not.toContain('Bill generator');
    expect(labels(viewer('team', ['*']))).toContain('Bill generator');
  });

  it('shows the Super Admin console only to an owner, not to an Admin holding every permission', () => {
    expect(visibleItems({ accountType: 'team', can: () => true, isOwner: true }).map((i) => i.label)).toContain('Super Admin console');
    expect(visibleItems({ accountType: 'team', can: () => true, isOwner: false }).map((i) => i.label)).not.toContain('Super Admin console');
  });

  it('gives everyone a line to the Super Admin, who has the inbox instead', () => {
    expect(visibleItems({ accountType: 'team', can: () => false, isOwner: false }).map((i) => i.label)).toContain('Help & requests');
    expect(visibleItems({ accountType: 'team', can: () => true, isOwner: true }).map((i) => i.label)).not.toContain('Help & requests');
  });

  it('hides interview portal navigation from team and HR menus', () => {
    const interviewer = viewer('team', JOB_ROLE_PERMISSIONS.interviewer, 'interviewer');
    expect(labels(interviewer)).not.toContain('My interviews');
    expect(firstAllowedPath(interviewer)).toBe('/notifications');
    expect(labels(viewer('team', ['applications:read']))).not.toContain('My interviews');
    expect(labels(viewer('team', ['applications:read']))).not.toContain('Assessments');
  });

  it('gives SPOC accounts only the SPOC test portal and blocks back-office menus', () => {
    const spoc = viewer('spoc', []);
    expect(labels(spoc)).toEqual(['Tests & marks']);
    expect(firstAllowedPath(spoc)).toBe('/spoc');
    expect(visibleQuickActions(spoc)).toEqual([]);
    expect(roleLabel({ role: 'staff', accountType: 'spoc' })).toBe('SPOC');
    expect(labels(viewer('spoc', ['*']))).toEqual(['Tests & marks']);
  });

  it('lands each kind of account on its home', () => {
    expect(firstAllowedPath(viewer('team', ['payments:read']))).toBe('/payments');
    expect(firstAllowedPath(viewer('team', ['reports:read']))).toBe('/');
    expect(firstAllowedPath(viewer('team', []))).toBe('/notifications');
    expect(firstAllowedPath(viewer('faculty', []))).toBe('/');
    expect(firstAllowedPath(viewer('student', []))).toBe('/portal');
    expect(firstAllowedPath(viewer('spoc', []))).toBe('/spoc');
  });
});
