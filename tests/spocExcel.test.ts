import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  buildCreatedCredentialsWorkbook,
  buildSpocResultsWorkbook,
  generateSpocPassword,
  parseSpocCredentialSheet,
  spocCredentialTemplateWorkbook,
} from '../src/server/modules/spoc/credentialSheet';
import { parseQuestionSheet, questionTemplateWorkbook } from '../src/server/modules/recruitment/questionSheet';
import { parseSpocTestWorkbook, spocQuestionWorkbookTemplate } from '../src/server/modules/spoc/testWorkbook';

async function toXlsxBuffer(sheetName: string, rows: (string | number)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  for (const r of rows) ws.addRow(r);
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

describe('SPOC Excel credential & question sheets', () => {
  it('generates and parses the 9-column SPOC credentials template cleanly', async () => {
    const template = await spocCredentialTemplateWorkbook();
    expect(template.length).toBeGreaterThan(1000);

    const parsedTemplate = await parseSpocCredentialSheet(
      { buffer: template, originalname: 'spoc-credentials-template.xlsx' },
      new Set(['existing@college.edu']),
    );
    expect(parsedTemplate.sheetName).toBe('SPOC Credentials');
    expect(parsedTemplate.readyCount).toBe(1);
    expect(parsedTemplate.rows[0]!.preview.data).toMatchObject({
      name: 'Karthik R',
      contactEmail: 'karthik@psgtech.ac.in',
      organization: 'PSG College of Technology',
      department: 'Computer Science',
      designation: 'Placement SPOC',
      domain: 'Full Stack',
      email: 'spoc.karthik@qaroo.in',
    });
  });

  it('supports user header spelling (Organization/Collage_Name & Username/Mailid) and flags duplicates', async () => {
    const buf = await toXlsxBuffer('SPOCs', [
      ['Name', 'Email', 'Phone', 'Organization/Collage_Name', 'Department', 'Designation', 'Domain', 'Username/Mailid', 'Password'],
      ['Anitha', 'anitha@psg.edu', '9876543210', 'PSG Tech', 'CSE', 'Coordinator', 'Data Science', 'spoc_anitha', ''],
      ['Fallback Login', 'fallback@partner.edu', '9876500000', 'XYZ College', 'IT', 'Lead', 'Cloud', '', 'Pass1234'],
      ['Already Exists', 'contact@partner.edu', '', 'XYZ', 'ECE', 'SPOC', 'AI', 'existing@partner.edu', 'Pass1234'],
      ['Dup In File', 'dup@psg.edu', '', 'PSG Tech', 'CSE', 'SPOC', 'Data Science', 'spoc_anitha', 'CustomPass9'],
    ]);

    const parsed = await parseSpocCredentialSheet(
      { buffer: buf, originalname: 'spocs.xlsx' },
      new Set(['existing@partner.edu']),
    );

    expect(parsed.readyCount).toBe(2);
    expect(parsed.duplicateCount).toBe(2);
    expect(parsed.invalidCount).toBe(0);
    expect(parsed.rows[0]!.preview.data).toMatchObject({
      name: 'Anitha',
      email: 'spoc_anitha',
      contactEmail: 'anitha@psg.edu',
      organization: 'PSG Tech',
      department: 'CSE',
      designation: 'Coordinator',
      domain: 'Data Science',
      passwordProvided: false,
    });
    expect(parsed.rows[1]!.preview.data.email).toBe('fallback@partner.edu');
    expect(generateSpocPassword().length).toBe(10);
  });

  it('parses the SPOC questions Excel template and exports credentials/marks workbooks', async () => {
    const qTemplate = await questionTemplateWorkbook();
    const parsedQ = await parseQuestionSheet({ buffer: qTemplate, originalname: 'spoc-questions-template.xlsx' });
    expect(parsedQ.questions).toHaveLength(1);
    expect(parsedQ.questions[0]!.options.find((o) => o.isCorrect)?.text).toBe('PUT');

    const credExport = await buildCreatedCredentialsWorkbook([
      {
        row: 2,
        name: 'Anitha',
        email: 'spoc_anitha',
        contactEmail: 'anitha@psg.edu',
        phone: '9876543210',
        organization: 'PSG Tech',
        department: 'CSE',
        designation: 'Coordinator',
        domain: 'Data Science',
        groupName: 'Data Science',
        password: 'SamplePass99',
        status: 'created',
      },
    ]);
    expect(credExport.buffer.length).toBeGreaterThan(1000);
    expect(credExport.fileName).toContain('spoc-credentials-');

    const marksExport = await buildSpocResultsWorkbook('Partner Test', [
      {
        attemptId: 'att-1',
        spocId: 'u-1',
        spocName: 'Anitha',
        email: 'spoc_anitha',
        organization: 'PSG Tech',
        department: 'CSE',
        domain: 'Data Science',
        groupName: 'Data Science',
        testId: 't-1',
        testTitle: 'Partner Test',
        attemptNumber: 1,
        startedAt: '2026-12-23T10:00:00.000Z',
        submittedAt: '2026-12-23T10:15:00.000Z',
        autoSubmitted: false,
        score: 18,
        totalMarks: 25,
        percentBps: 7200,
        passed: true,
      },
    ]);
    expect(marksExport.buffer.length).toBeGreaterThan(1000);
    expect(marksExport.fileName).toContain('spoc-marks-');
  });

  it('parses multi-sheet Exam Details + Questions workbooks (including formula cells)', async () => {
    const templateBuf = await spocQuestionWorkbookTemplate();
    const parsedTpl = await parseSpocTestWorkbook({ buffer: templateBuf, originalname: 'spoc-questions-template.xlsx' });
    expect(parsedTpl.examDetails.title).toBe('UI/UX Design (Agenda 5.8)');
    expect(parsedTpl.examDetails.durationMinutes).toBe(90);
    expect(parsedTpl.questionSheet.questions).toHaveLength(1);

    // Simulate user workbook with 1-mark and 5-mark sections + formula-style uncached cells
    const wb = new ExcelJS.Workbook();
    const qWs = wb.addWorksheet('Questions');
    qWs.addRow(['Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct Answer', 'Marks']);
    for (let i = 1; i <= 50; i += 1) qWs.addRow([`Concept Q${i}`, 'A', 'B', 'C', 'D', 'A', 1]);
    for (let i = 1; i <= 10; i += 1) qWs.addRow([`Scenario Q${i}`, 'A', 'B', 'C', 'D', 'C', 5]);
    wb.addWorksheet('Field Guide').addRow(['Column name', 'Required?']);
    const dWs = wb.addWorksheet('Exam Details');
    dWs.addRow(['Exam detail', 'Value']);
    dWs.addRow(['Course', 'UI/UX Design (Agenda 5.8)']);
    dWs.addRow(['Question type', 'Multiple choice, 4 options, one correct answer']);
    dWs.addRow(['Total duration (minutes)', { formula: 'F14' }]);
    dWs.addRow(['Marking', 'Full marks for the correct option, 0 for a wrong or blank answer. No negative marking.']);
    dWs.addRow(['Section', 'Question type', 'Questions', 'Marks', 'Minutes per question', 'Total minutes']);
    dWs.addRow(['Section A', '1-mark concept questions', { formula: 'COUNTIF' }, '', 1, '']);
    dWs.addRow(['Section B', '5-mark scenario questions', { formula: 'COUNTIF' }, '', 3, '']);
    dWs.addRow(['Reading instructions and final review', '', '', '', '', 10]);
    dWs.addRow(['Total', '', '', '', '', { formula: 'SUM(F11:F13)' }]);

    const buf = Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    const parsed = await parseSpocTestWorkbook({ buffer: buf, originalname: 'ui-ux-exam.xlsx' });
    expect(parsed.questionSheet.questions).toHaveLength(60);
    expect(parsed.examDetails.title).toBe('UI/UX Design (Agenda 5.8)');
    expect(parsed.examDetails.durationMinutes).toBe(90);
    expect(parsed.examDetails.shuffleQuestions).toBe(false);
    expect(parsed.examDetails.instructions).toContain('No negative marking.');
  });
});
