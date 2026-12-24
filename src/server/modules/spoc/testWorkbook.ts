/**
 * Parses an Excel workbook containing `Questions` and optional `Exam Details`
 * sheets (e.g. Course/Title, Duration, Marking rules, Sections, Modules) to
 * create or populate a SPOC test in one upload.
 */

import ExcelJS from 'exceljs';
import { ApiError } from '../../utils/ApiError';
import { sanitizeCell } from '../reports/render/excel';
import { parseQuestionSheet, type QuestionSheetResult } from '../recruitment/questionSheet';

export interface ParsedExamDetails {
  title: string | null;
  description: string | null;
  instructions: string | null;
  durationMinutes: number | null;
  passPercent: number | null;
  maxAttempts: number | null;
  targetGroup: string | null;
  shuffleQuestions: boolean | null;
}

export interface ParsedSpocWorkbook {
  examDetails: ParsedExamDetails;
  questionSheet: QuestionSheetResult;
}

function cellString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((r) => r.text).join('').trim();
    if ('text' in value && typeof value.text === 'string') return value.text.trim();
    if ('result' in value) return cellString(value.result as ExcelJS.CellValue);
    if ('error' in value) return '';
  }
  return String(value).trim();
}

function parsePositiveInt(raw: string): number | null {
  const cleaned = raw.replace(/[^\d]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Extract metadata from an optional `Exam Details` worksheet if present.
 * Handles both cached formula values and uncached formula cells by computing
 * section durations when needed.
 */
async function extractExamDetails(
  file: { buffer: Buffer; originalname: string },
  questionsCount: number,
  markCounts: Map<number, number>,
): Promise<ParsedExamDetails> {
  const empty: ParsedExamDetails = {
    title: null,
    description: null,
    instructions: null,
    durationMinutes: null,
    passPercent: null,
    maxAttempts: null,
    targetGroup: null,
    shuffleQuestions: null,
  };
  if (!file.originalname.toLowerCase().endsWith('.xlsx')) return empty;

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file.buffer as unknown as ArrayBuffer);
  const ws =
    wb.worksheets.find((s) => s.name.trim().toLowerCase() === 'exam details') ??
    wb.worksheets.find((s) => s.name.trim().toLowerCase().includes('detail'));
  if (!ws) return empty;

  const kv = new Map<string, string>();
  const sectionNotes: string[] = [];
  let computedMinutes = 0;
  let hasSectionRows = false;
  let inSectionTable = false;

  ws.eachRow({ includeEmpty: false }, (row) => {
    const colA = cellString(row.getCell(1).value);
    const colB = cellString(row.getCell(2).value);
    const colC = cellString(row.getCell(3).value);
    const colD = cellString(row.getCell(4).value);
    const colE = cellString(row.getCell(5).value);
    const colF = cellString(row.getCell(6).value);

    const lowerA = colA.toLowerCase();
    if (lowerA === 'section' && colB.toLowerCase().includes('question')) {
      inSectionTable = true;
      return;
    }
    if (lowerA === 'module') {
      inSectionTable = false;
      return;
    }
    if (inSectionTable) {
      if (lowerA === 'total') {
        inSectionTable = false;
        const totalMin = parsePositiveInt(colF);
        if (totalMin) computedMinutes = totalMin;
        return;
      }
      hasSectionRows = true;
      const minsPerQ = parsePositiveInt(colE);
      const explicitRowTotal = parsePositiveInt(colF);
      const qMatch = colB.match(/(\d+)\s*-?\s*mark/i);
      const qMarkValue = qMatch ? Number(qMatch[1]) : null;
      const qCount = parsePositiveInt(colC) ?? (qMarkValue !== null ? markCounts.get(qMarkValue) ?? 0 : 0);

      if (explicitRowTotal) {
        computedMinutes += explicitRowTotal;
      } else if (minsPerQ && qCount > 0) {
        computedMinutes += minsPerQ * qCount;
      }
      const desc = [colA, colB, qCount ? `${qCount} Q` : '', colD ? `${colD} marks` : ''].filter(Boolean).join(' · ');
      if (desc) sectionNotes.push(desc);
      return;
    }

    if (colA && colB && lowerA !== 'exam detail') {
      kv.set(lowerA, colB);
    }
  });

  const title = kv.get('course') ?? kv.get('test title') ?? kv.get('title') ?? kv.get('exam') ?? null;
  const questionType = kv.get('question type') ?? null;
  const marking = kv.get('marking') ?? null;
  const durationRaw =
    kv.get('total duration (minutes)') ??
    kv.get('duration (minutes)') ??
    kv.get('duration') ??
    '';
  const durationMinutes =
    parsePositiveInt(durationRaw) ?? (computedMinutes > 0 && computedMinutes <= 600 ? computedMinutes : null);

  const passRaw = kv.get('pass percentage') ?? kv.get('pass mark (%)') ?? kv.get('pass percent') ?? '';
  const passParsed = parsePositiveInt(passRaw);
  const passPercent = passParsed !== null && passParsed <= 100 ? passParsed : null;

  const attemptsRaw = kv.get('max attempts') ?? kv.get('attempts') ?? '';
  const attemptsParsed = parsePositiveInt(attemptsRaw);
  const maxAttempts = attemptsParsed !== null && attemptsParsed <= 20 ? attemptsParsed : null;

  const targetGroup = kv.get('target group') ?? kv.get('domain') ?? kv.get('group') ?? null;

  const instructionLines: string[] = [];
  if (questionType) instructionLines.push(`Format: ${questionType}`);
  if (marking) instructionLines.push(`Marking: ${marking}`);
  if (sectionNotes.length > 0) {
    instructionLines.push('', 'Sections:', ...sectionNotes.map((s) => `- ${s}`));
  }

  return {
    title,
    description: questionType ? `${questionsCount} questions · ${questionType}` : null,
    instructions: instructionLines.length > 0 ? instructionLines.join('\n') : null,
    durationMinutes,
    passPercent,
    maxAttempts,
    targetGroup,
    shuffleQuestions: hasSectionRows ? false : null,
  };
}

export async function parseSpocTestWorkbook(
  file: { buffer: Buffer; originalname: string } | undefined,
  requestedSheet?: string,
): Promise<ParsedSpocWorkbook> {
  if (!file?.buffer || file.buffer.length === 0) {
    throw ApiError.badRequest('Upload an Excel (.xlsx) or CSV (.csv) workbook.');
  }

  // Prefer the explicit "Questions" worksheet when present in multi-sheet workbooks
  let sheetToRead = requestedSheet;
  if (!sheetToRead && file.originalname.toLowerCase().endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.buffer as unknown as ArrayBuffer);
    const qSheet = wb.worksheets.find((s) => s.name.trim().toLowerCase() === 'questions');
    if (qSheet) sheetToRead = qSheet.name;
  }

  const questionSheet = await parseQuestionSheet(file, sheetToRead);
  if (questionSheet.questions.length === 0) {
    throw ApiError.badRequest(questionSheet.skipped[0]?.reason ?? 'No valid questions found in the Questions sheet.');
  }

  const markCounts = new Map<number, number>();
  for (const q of questionSheet.questions) {
    markCounts.set(q.marks, (markCounts.get(q.marks) ?? 0) + 1);
  }

  const examDetails = await extractExamDetails(file, questionSheet.questions.length, markCounts);
  return { examDetails, questionSheet };
}

/** 3-sheet SPOC question workbook template (`Questions`, `Field Guide`, `Exam Details`). */
export async function spocQuestionWorkbookTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'QAROO CRM';

  const qWs = wb.addWorksheet('Questions');
  const qHeader = qWs.addRow(['Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct Answer', 'Marks']);
  qHeader.font = { bold: true, color: { argb: 'FF0F172A' } };
  qHeader.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF6' } };
  });
  qWs.addRow([
    'Which HTTP method is used to update an existing resource in REST?',
    'GET',
    'PUT',
    'HEAD',
    'TRACE',
    'B',
    1,
  ]);
  qWs.views = [{ state: 'frozen', ySplit: 1 }];
  [48, 22, 22, 22, 22, 16, 10].forEach((w, i) => {
    qWs.getColumn(i + 1).width = w;
  });

  const gWs = wb.addWorksheet('Field Guide');
  const gHeader = gWs.addRow(['Column name', 'Required?', 'Example value', 'Instructions & accepted values']);
  gHeader.font = { bold: true, color: { argb: 'FF0F172A' } };
  gHeader.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF6' } };
  });
  for (const row of [
    ['Question', 'Required', 'What does SQL stand for?', 'Question prompt text (max 4,000 characters).'],
    ['Option A', 'Required', 'Structured Query Language', 'First option choice (max 500 chars). Minimum 2 options required.'],
    ['Option B', 'Required', 'Simple Question List', 'Second option choice (max 500 chars).'],
    ['Option C', 'Optional', 'System Query Link', 'Optional 3rd choice. Supports Option E through Option H too.'],
    ['Option D', 'Optional', 'Sequential Query Logic', 'Optional 4th choice.'],
    ['Correct Answer', 'Required', 'A', 'Accepts option letter (A–H), number (1–8), or exact option text.'],
    ['Marks', 'Optional', '1', 'Whole number from 1 to 100. Defaults to 1 if blank.'],
  ]) {
    gWs.addRow(row.map((v) => sanitizeCell(v)));
  }
  gWs.views = [{ state: 'frozen', ySplit: 1 }];
  [20, 12, 26, 62].forEach((w, i) => {
    gWs.getColumn(i + 1).width = w;
  });

  const dWs = wb.addWorksheet('Exam Details');
  const dHeader = dWs.addRow(['Exam detail', 'Value']);
  dHeader.font = { bold: true, color: { argb: 'FF0F172A' } };
  dHeader.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF6' } };
  });
  for (const row of [
    ['Course', 'UI/UX Design (Agenda 5.8)'],
    ['Question type', 'Multiple choice, 4 options, one correct answer'],
    ['Total duration (minutes)', 90],
    ['Pass percentage', 40],
    ['Max attempts', 1],
    ['Target domain', ''],
    ['Marking', 'Full marks for the correct option, 0 for a wrong or blank answer. No negative marking.'],
  ]) {
    dWs.addRow(row);
  }
  [28, 60].forEach((w, i) => {
    dWs.getColumn(i + 1).width = w;
  });

  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}
