/**
 * Shared DTOs for the Admin Addon (SPOC Portal & Tests).
 *
 * Security rule: SPOC test papers and SPOC results NEVER include correct
 * answer flags, per-question correctness, or answer keys. SPOCs see only their
 * aggregate marks / score summary.
 */

export type SpocTestStatus = 'draft' | 'published' | 'closed' | 'archived';

export interface SpocUserDto {
  id: string;
  name: string;
  /** Login ID (from Username/Mailid or Email). */
  email: string;
  /** Personal / contact email when separate from login ID. */
  contactEmail: string | null;
  phone: string | null;
  organization: string | null;
  department: string | null;
  designation: string | null;
  domain: string | null;
  groupName: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  attemptsCount: number;
}

export interface SpocCredentialPreviewRow {
  row: number;
  valid: boolean;
  errors: string[];
  warnings: string[];
  action: 'create' | 'skip' | 'duplicate';
  data: {
    name: string;
    email: string;
    contactEmail: string;
    phone: string;
    organization: string;
    department: string;
    designation: string;
    domain: string;
    groupName: string;
    passwordProvided: boolean;
  };
}

export interface SpocCredentialPreviewResult {
  token: string;
  sheetName: string | null;
  sheetNames: string[];
  totalRows: number;
  readyCount: number;
  invalidCount: number;
  duplicateCount: number;
  rows: SpocCredentialPreviewRow[];
}

export interface SpocCreatedCredential {
  row: number;
  name: string;
  /** Login ID (Username/Mailid). */
  email: string;
  contactEmail: string | null;
  phone: string | null;
  organization: string | null;
  department: string | null;
  designation: string | null;
  domain: string | null;
  groupName: string | null;
  password: string;
  status: 'created' | 'skipped';
  reason?: string;
}

export interface SpocCredentialImportResult {
  createdCount: number;
  skippedCount: number;
  credentials: SpocCreatedCredential[];
}

export interface SpocTestDto {
  id: string;
  title: string;
  description: string | null;
  instructions: string | null;
  status: SpocTestStatus;
  durationMinutes: number;
  passPercent: number;
  maxAttempts: number;
  shuffleQuestions: boolean;
  targetGroup: string | null;
  questionCount: number;
  totalMarks: number;
  submissions: number;
  averagePercentBps: number | null;
  passRate: number | null;
  availableFrom: string | null;
  availableUntil: string | null;
  createdAt: string;
}

export interface SpocQuestionDto {
  id: string;
  position: number;
  text: string;
  marks: number;
  isActive: boolean;
  options: {
    id: string;
    position: number;
    text: string;
    isCorrect: boolean;
  }[];
}

export interface SpocTestDetail extends SpocTestDto {
  questions: SpocQuestionDto[];
}

export interface SpocAttemptAdminRow {
  attemptId: string;
  spocId: string;
  spocName: string;
  email: string;
  organization: string | null;
  department: string | null;
  domain: string | null;
  groupName: string | null;
  testId: string;
  testTitle: string;
  attemptNumber: number;
  startedAt: string;
  submittedAt: string | null;
  autoSubmitted: boolean;
  score: number | null;
  totalMarks: number | null;
  percentBps: number | null;
  passed: boolean | null;
}

export interface SpocPortalTestDto {
  id: string;
  title: string;
  description: string | null;
  instructions: string | null;
  durationMinutes: number;
  passPercent: number;
  maxAttempts: number;
  questionCount: number;
  totalMarks: number;
  attemptsUsed: number;
  inProgressAttemptId: string | null;
  latestAttemptId: string | null;
  latestScore: number | null;
  latestTotalMarks: number | null;
  latestPercentBps: number | null;
  latestPassed: boolean | null;
  availableFrom: string | null;
  availableUntil: string | null;
  blockedReason: string | null;
}

export interface SpocPaper {
  attemptId: string;
  testId: string;
  testTitle: string;
  instructions: string | null;
  deadlineAt: string;
  totalMarks: number;
  questions: {
    id: string;
    text: string;
    marks: number;
    options: { id: string; text: string }[];
  }[];
  answers: Record<string, string>;
}

/**
 * SPOC result payload — intentionally carries aggregate marks ONLY.
 * No correct answer keys, no per-question marks, no answer counts.
 */
export interface SpocMarkResult {
  attemptId: string;
  testId: string;
  testTitle: string;
  attemptNumber: number;
  submittedAt: string;
  autoSubmitted: boolean;
  score: number;
  totalMarks: number;
  percentBps: number;
  passed: boolean;
  answered: number;
  questionCount: number;
}
