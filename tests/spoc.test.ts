/**
 * Admin Addon — SPOC credentials Excel upload, toggleable SPOC login form,
 * question Excel upload, strict CRM isolation, and marks-only results.
 */

import ExcelJS from 'exceljs';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { bootstrap, clientWith, csrfFor, ownerClient, type Client } from './support';

let app: Awaited<ReturnType<typeof bootstrap>>;
let owner: Client;

async function makeXlsx(sheetName: string, rows: (string | number)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  for (const r of rows) ws.addRow(r);
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

beforeAll(async () => {
  app = await bootstrap();
  owner = await ownerClient(app);
});

describe('SPOC Admin Addon end-to-end', () => {
  it('controls SPOC login visibility with the admin checkbox toggle', async () => {
    const initial = await request(app).get('/api/v1/auth/login-config').expect(200);
    expect(initial.body.data.spocLoginEnabled).toBe(false);

    await owner.patch('/api/v1/spoc-admin/settings', { spocLoginEnabled: true }).expect(200);
    const enabled = await request(app).get('/api/v1/auth/login-config').expect(200);
    expect(enabled.body.data.spocLoginEnabled).toBe(true);

    await owner.patch('/api/v1/spoc-admin/settings', { spocLoginEnabled: false }).expect(200);
    const disabled = await request(app).get('/api/v1/auth/login-config').expect(200);
    expect(disabled.body.data.spocLoginEnabled).toBe(false);
  });

  it('downloads both Excel templates for credentials and questions', async () => {
    const credTpl = await owner.get('/api/v1/spoc-admin/credentials/template').expect(200);
    expect(credTpl.headers['content-type']).toContain('spreadsheetml');

    const qTpl = await owner.get('/api/v1/spoc-admin/questions/template').expect(200);
    expect(qTpl.headers['content-type']).toContain('spreadsheetml');
  });

  it('imports SPOC credentials + questions via Excel, blocks CRM, and returns marks only', async () => {
    const spocEmail = `spoc-${Date.now()}@partner.edu`;
    const credBuf = await makeXlsx('SPOCs', [
      ['Name', 'Email', 'Phone', 'Organization', 'Group', 'Password'],
      ['Meena SPOC', spocEmail, '9876543210', 'ABC College', 'Cohort-A', 'SpocPass123'],
      ['Bad Row', 'not-an-email', '', '', '', ''],
    ]);

    const preview = await owner
      .post('/api/v1/spoc-admin/credentials/preview')
      .attach('file', credBuf, 'spocs.xlsx')
      .expect(200);
    expect(preview.body.data.readyCount).toBe(1);
    expect(preview.body.data.invalidCount).toBe(1);

    const imported = await owner
      .post('/api/v1/spoc-admin/credentials/import')
      .attach('file', credBuf, 'spocs.xlsx')
      .expect(201);
    expect(imported.body.data.createdCount).toBe(1);
    expect(imported.body.data.credentials[0].email).toBe(spocEmail);

    // Non-admin staff without spoc permissions cannot access spoc-admin
    const regularStaff = await clientWith(app, { permissions: ['leads:read'] });
    await regularStaff.get('/api/v1/spoc-admin/tests').expect(403);

    // SPOC login blocked when toggle is OFF
    await owner.patch('/api/v1/spoc-admin/settings', { spocLoginEnabled: false }).expect(200);
    const spocAgent = request.agent(app);
    const csrf1 = await csrfFor(spocAgent);
    await spocAgent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', csrf1)
      .send({ email: spocEmail, password: 'SpocPass123', portal: 'crm', audience: 'spoc' })
      .expect(403);

    // Admin enables SPOC login toggle
    await owner.patch('/api/v1/spoc-admin/settings', { spocLoginEnabled: true }).expect(200);

    // SPOC cannot sign in under Office tab
    await spocAgent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', csrf1)
      .send({ email: spocEmail, password: 'SpocPass123', portal: 'crm', audience: 'office' })
      .expect(403);

    // SPOC signs in cleanly under SPOC tab
    await spocAgent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', csrf1)
      .send({ email: spocEmail, password: 'SpocPass123', portal: 'crm', audience: 'spoc' })
      .expect(200);

    // SPOC is completely blocked from CRM back office and Admin Addon routes
    await spocAgent.get('/api/v1/leads').expect(403);
    await spocAgent.get('/api/v1/students').expect(403);
    await spocAgent.get('/api/v1/spoc-admin/tests').expect(403);

    // Admin creates a test and imports questions via Excel
    const testRes = await owner
      .post('/api/v1/spoc-admin/tests')
      .send({ title: 'Campus Partner Assessment', durationMinutes: 30, passPercent: 50, targetGroup: 'Cohort-A' })
      .expect(201);
    const testId = testRes.body.data.id as string;

    const qBuf = await makeXlsx('Questions', [
      ['Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct Answer', 'Marks'],
      ['What is 2 + 2?', '3', '4', '5', '6', 'B', 2],
      ['Capital of Tamil Nadu?', 'Chennai', 'Madurai', 'Coimbatore', 'Salem', 'Option A', 3],
    ]);

    const qImport = await owner
      .post(`/api/v1/spoc-admin/tests/${testId}/questions/import`)
      .attach('file', qBuf, 'questions.xlsx')
      .expect(201);
    expect(qImport.body.data.importedCount).toBe(2);

    await owner.post(`/api/v1/spoc-admin/tests/${testId}/status`, { status: 'published' }).expect(200);

    // SPOC views tests & starts test
    const spocTests = await spocAgent.get('/api/v1/spoc/tests').expect(200);
    expect(spocTests.body.data).toHaveLength(1);
    expect(spocTests.body.data[0].totalMarks).toBe(5);

    const paperRes = await spocAgent
      .post(`/api/v1/spoc/tests/${testId}/start`)
      .set('X-CSRF-Token', csrf1)
      .send({})
      .expect(201);
    const paper = paperRes.body.data;
    expect(paper.questions).toHaveLength(2);
    // Correct answers must NEVER appear in the paper payload
    expect(JSON.stringify(paper)).not.toContain('isCorrect');

    // Answer Q1 (2+2=4 -> B) right, and Q2 wrong (Madurai -> B)
    const q1 = paper.questions.find((q: { text: string }) => q.text.includes('2 + 2'));
    const q2 = paper.questions.find((q: { text: string }) => q.text.includes('Tamil Nadu'));
    await spocAgent
      .put(`/api/v1/spoc/attempts/${paper.attemptId}/answers`)
      .set('X-CSRF-Token', csrf1)
      .send({ questionId: q1.id, optionId: q1.options.find((o: { text: string }) => o.text === '4').id })
      .expect(200);
    await spocAgent
      .put(`/api/v1/spoc/attempts/${paper.attemptId}/answers`)
      .set('X-CSRF-Token', csrf1)
      .send({ questionId: q2.id, optionId: q2.options.find((o: { text: string }) => o.text === 'Madurai').id })
      .expect(200);

    // Submit & assert marks-only payload (no answers, no `correct` count, no option breakdown)
    const submitRes = await spocAgent
      .post(`/api/v1/spoc/attempts/${paper.attemptId}/submit`)
      .set('X-CSRF-Token', csrf1)
      .send({})
      .expect(200);
    const result = submitRes.body.data;
    expect(result.score).toBe(2);
    expect(result.totalMarks).toBe(5);
    expect(result.percentBps).toBe(4000);
    expect(result.passed).toBe(false);
    expect(result.answered).toBe(2);
    expect(result.questionCount).toBe(2);
    expect(result).not.toHaveProperty('correct');
    expect(result).not.toHaveProperty('answers');
    expect(result).not.toHaveProperty('questions');

    // Admin sees SPOC marks and can export them
    const adminResults = await owner.get(`/api/v1/spoc-admin/results?testId=${testId}`).expect(200);
    expect(adminResults.body.data).toHaveLength(1);
    expect(adminResults.body.data[0].score).toBe(2);

    const exportRes = await owner.get(`/api/v1/spoc-admin/results/export?testId=${testId}`).expect(200);
    expect(exportRes.headers['content-type']).toContain('spreadsheetml');

    // Unchecking the checkbox immediately disables SPOC portal access too
    await owner.patch('/api/v1/spoc-admin/settings', { spocLoginEnabled: false }).expect(200);
    await spocAgent.get('/api/v1/spoc/tests').expect(403);
  });
});
