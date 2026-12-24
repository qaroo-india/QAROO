/**
 * Admin Addon & SPOC Portal routes.
 *
 *   /api/v1/spoc-admin/*   backOffice + spoc:read / spoc:write
 *   /api/v1/spoc/*         SPOC accounts only (attend tests & view marks only)
 */

import { spocCredentialCommitSchema, type SpocCreatedCredential } from '@ims/shared';
import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import { requireAccount, requirePermission } from '../../middleware/auth';
import { getSettings } from '../../services/settings';
import { ApiError } from '../../utils/ApiError';
import { contextFrom } from '../../utils/context';
import { created, ok } from '../../utils/respond';
import { sendDownload } from '../../utils/sendFile';
import { paramId } from '../../utils/validate';
import { spocQuestionWorkbookTemplate } from './testWorkbook';
import {
  buildCreatedCredentialsWorkbook,
  buildSpocResultsWorkbook,
  spocCredentialTemplateWorkbook,
} from './credentialSheet';
import {
  addSpocQuestion,
  adminSpocResults,
  createSingleSpocUser,
  createSpocTest,
  createSpocTestFromWorkbook,
  getAdminSpocTest,
  getSpocMarkResult,
  getSpocPaper,
  getSpocSettings,
  importSpocCredentialsSheet,
  importSpocQuestionsFromSheet,
  listAdminSpocTests,
  listPortalSpocTests,
  listSpocUsers,
  previewSpocCredentialsSheet,
  removeSpocQuestion,
  resetSpocPassword,
  saveSpocAnswer,
  setSpocTestStatus,
  setSpocUserActive,
  startSpocTest,
  submitSpocAttempt,
  updateSpocQuestion,
  updateSpocSettings,
  updateSpocTest,
} from './spoc.service';

const uploadSheet = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024, files: 1, fields: 4, fieldSize: 2_000 },
}).single('file');

/* ------------------------------------------------------------------ *
 * Admin Addon routes (/api/v1/spoc-admin)
 * ------------------------------------------------------------------ */

export const spocAdminRouter = Router();

spocAdminRouter.get('/settings', requirePermission('spoc:read'), async (_req, res) => {
  ok(res, await getSpocSettings());
});

spocAdminRouter.patch('/settings', requirePermission('spoc:write'), async (req, res) => {
  ok(res, await updateSpocSettings(contextFrom(req), req.body));
});

/* SPOC Credentials & Excel upload ---------------------------------- */

spocAdminRouter.get('/credentials/template', requirePermission('spoc:read'), async (_req, res) => {
  const buffer = await spocCredentialTemplateWorkbook();
  sendDownload(
    res,
    {
      buffer,
      fileName: 'spoc-credentials-template.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    },
    'attachment',
  );
});

spocAdminRouter.post('/credentials/export', requirePermission('spoc:read'), async (req, res) => {
  const list = Array.isArray(req.body?.credentials) ? (req.body.credentials as SpocCreatedCredential[]) : [];
  if (list.length === 0) throw ApiError.badRequest('No credentials provided to export.');
  const file = await buildCreatedCredentialsWorkbook(list);
  sendDownload(res, file, 'attachment');
});

spocAdminRouter.post('/credentials/preview', requirePermission('spoc:write'), uploadSheet, async (req, res) => {
  const sheetName = typeof req.body?.sheetName === 'string' ? req.body.sheetName : undefined;
  const defaultGroupName = typeof req.body?.defaultGroupName === 'string' ? req.body.defaultGroupName : undefined;
  ok(res, await previewSpocCredentialsSheet(req.file, { sheetName, defaultGroupName }));
});

spocAdminRouter.post('/credentials/import', requirePermission('spoc:write'), uploadSheet, async (req, res) => {
  const sheetName = typeof req.body?.sheetName === 'string' ? req.body.sheetName : undefined;
  const defaultGroupName = typeof req.body?.defaultGroupName === 'string' ? req.body.defaultGroupName : undefined;
  // Support optional commit metadata validation if fields provided
  if (req.body?.token) spocCredentialCommitSchema.parse(req.body);
  created(res, await importSpocCredentialsSheet(contextFrom(req), req.file, { sheetName, defaultGroupName }));
});

spocAdminRouter.get('/users', requirePermission('spoc:read'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : undefined;
  ok(res, await listSpocUsers(q));
});

spocAdminRouter.post('/users', requirePermission('spoc:write'), async (req, res) => {
  created(res, await createSingleSpocUser(contextFrom(req), req.body));
});

spocAdminRouter.post('/users/:id/activate', requirePermission('spoc:write'), async (req, res) => {
  ok(res, await setSpocUserActive(contextFrom(req), paramId(req), true));
});

spocAdminRouter.post('/users/:id/deactivate', requirePermission('spoc:write'), async (req, res) => {
  ok(res, await setSpocUserActive(contextFrom(req), paramId(req), false));
});

spocAdminRouter.post('/users/:id/reset-password', requirePermission('spoc:write'), async (req, res) => {
  ok(res, await resetSpocPassword(contextFrom(req), paramId(req), req.body));
});

/* SPOC Tests & Excel Question upload ------------------------------- */

spocAdminRouter.get('/questions/template', requirePermission('spoc:read'), async (_req, res) => {
  const buffer = await spocQuestionWorkbookTemplate();
  sendDownload(
    res,
    {
      buffer,
      fileName: 'spoc-questions-template.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    },
    'attachment',
  );
});

spocAdminRouter.post('/tests/import-workbook', requirePermission('spoc:write'), uploadSheet, async (req, res) => {
  created(res, await createSpocTestFromWorkbook(contextFrom(req), req.file, req.body));
});

spocAdminRouter.get('/tests', requirePermission('spoc:read'), async (_req, res) => {
  ok(res, await listAdminSpocTests());
});

spocAdminRouter.post('/tests', requirePermission('spoc:write'), async (req, res) => {
  created(res, await createSpocTest(contextFrom(req), req.body));
});

spocAdminRouter.get('/tests/:id', requirePermission('spoc:read'), async (req, res) => {
  ok(res, await getAdminSpocTest(paramId(req)));
});

spocAdminRouter.put('/tests/:id', requirePermission('spoc:write'), async (req, res) => {
  ok(res, await updateSpocTest(contextFrom(req), paramId(req), req.body));
});

spocAdminRouter.post('/tests/:id/status', requirePermission('spoc:write'), async (req, res) => {
  ok(res, await setSpocTestStatus(contextFrom(req), paramId(req), req.body));
});

spocAdminRouter.post('/tests/:id/questions', requirePermission('spoc:write'), async (req, res) => {
  created(res, await addSpocQuestion(contextFrom(req), paramId(req), req.body));
});

spocAdminRouter.post('/tests/:id/questions/import', requirePermission('spoc:write'), uploadSheet, async (req, res) => {
  created(res, await importSpocQuestionsFromSheet(contextFrom(req), paramId(req), req.file, req.body));
});

spocAdminRouter.put('/questions/:questionId', requirePermission('spoc:write'), async (req, res) => {
  ok(res, await updateSpocQuestion(contextFrom(req), paramId(req, 'questionId'), req.body));
});

spocAdminRouter.delete('/questions/:questionId', requirePermission('spoc:write'), async (req, res) => {
  ok(res, await removeSpocQuestion(contextFrom(req), paramId(req, 'questionId')));
});

spocAdminRouter.get('/results', requirePermission('spoc:read'), async (req, res) => {
  const testId = typeof req.query.testId === 'string' && req.query.testId ? req.query.testId : undefined;
  ok(res, await adminSpocResults(testId));
});

spocAdminRouter.get('/results/export', requirePermission('spoc:read'), async (req, res) => {
  const testId = typeof req.query.testId === 'string' && req.query.testId ? req.query.testId : undefined;
  const rows = await adminSpocResults(testId);
  const title = testId ? (rows[0]?.testTitle ?? 'test') : 'all-tests';
  sendDownload(res, await buildSpocResultsWorkbook(title, rows), 'attachment');
});

/* ------------------------------------------------------------------ *
 * SPOC Portal routes (/api/v1/spoc) — SPOC accounts ONLY
 * ------------------------------------------------------------------ */

const requireSpocEnabled: RequestHandler = (_req, _res, next) => {
  if (!getSettings().spocLoginEnabled) {
    throw new ApiError(403, 'SPOC_LOGIN_DISABLED', 'SPOC portal is currently disabled by the administrator.');
  }
  next();
};

export const spocPortalRouter = Router();
spocPortalRouter.use(requireAccount('spoc'), requireSpocEnabled);

spocPortalRouter.get('/tests', async (req, res) => {
  ok(res, await listPortalSpocTests(req.auth!.user.id));
});

spocPortalRouter.post('/tests/:id/start', async (req, res) => {
  created(res, await startSpocTest(req.auth!.user.id, paramId(req)));
});

spocPortalRouter.get('/attempts/:attemptId/paper', async (req, res) => {
  ok(res, await getSpocPaper(req.auth!.user.id, paramId(req, 'attemptId')));
});

spocPortalRouter.put('/attempts/:attemptId/answers', async (req, res) => {
  ok(res, await saveSpocAnswer(req.auth!.user.id, paramId(req, 'attemptId'), req.body));
});

spocPortalRouter.post('/attempts/:attemptId/submit', async (req, res) => {
  ok(res, await submitSpocAttempt(req.auth!.user.id, paramId(req, 'attemptId')));
});

spocPortalRouter.get('/attempts/:attemptId/result', async (req, res) => {
  ok(res, await getSpocMarkResult(req.auth!.user.id, paramId(req, 'attemptId')));
});
