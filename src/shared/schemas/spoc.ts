import { z } from 'zod';
import { emailSchema, idSchema, nonEmptyString, optionalString, phoneSchema, timestampSchema } from './common';

const optionalInstant = z
  .union([z.literal(''), z.null(), timestampSchema])
  .optional()
  .transform((v) => (v ? v : undefined));

export const SPOC_TEST_STATUSES = ['draft', 'published', 'closed', 'archived'] as const;

export const spocSettingsSchema = z.object({
  spocLoginEnabled: z.boolean(),
});
export type SpocSettingsInput = z.infer<typeof spocSettingsSchema>;

export const spocTestSchema = z
  .object({
    title: nonEmptyString(160, 'Test title'),
    description: optionalString(2000),
    instructions: optionalString(4000),
    durationMinutes: z.coerce.number().int().min(1).max(600).default(30),
    passPercent: z.coerce.number().int().min(0).max(100).default(40),
    maxAttempts: z.coerce.number().int().min(1).max(20).default(1),
    shuffleQuestions: z.boolean().default(true),
    targetGroup: optionalString(120),
    availableFrom: optionalInstant,
    availableUntil: optionalInstant,
  })
  .superRefine((v, ctx) => {
    if (v.availableFrom && v.availableUntil && v.availableUntil <= v.availableFrom) {
      ctx.addIssue({ code: 'custom', path: ['availableUntil'], message: 'Must be after opening time' });
    }
  });
export type SpocTestInput = z.input<typeof spocTestSchema>;

export const spocTestStatusSchema = z.object({
  status: z.enum(SPOC_TEST_STATUSES),
});

export const spocQuestionSchema = z
  .object({
    text: nonEmptyString(4000, 'Question'),
    marks: z.coerce.number().int().min(1).max(100).default(1),
    options: z
      .array(z.object({ text: nonEmptyString(500, 'Option'), isCorrect: z.boolean().default(false) }))
      .min(2, 'Give at least two options')
      .max(8, 'At most eight options'),
  })
  .superRefine((v, ctx) => {
    const correct = v.options.filter((o) => o.isCorrect).length;
    if (correct !== 1) ctx.addIssue({ code: 'custom', path: ['options'], message: 'Mark exactly one option as correct' });
  });
export type SpocQuestionInput = z.input<typeof spocQuestionSchema>;

export const spocAnswerSchema = z.object({
  questionId: idSchema,
  optionId: idSchema.nullable(),
});

export const spocCreateUserSchema = z.object({
  name: nonEmptyString(120, 'Name'),
  /** Login ID: email or username (min 3 chars, no spaces). */
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, 'Username / Mail ID must be at least 3 characters')
    .max(200, 'Username / Mail ID must be at most 200 characters')
    .refine((v) => !/\s/.test(v), 'Username / Mail ID cannot contain spaces'),
  contactEmail: emailSchema.optional().or(z.literal('').transform(() => undefined)),
  phone: phoneSchema.optional().or(z.literal('').transform(() => undefined)),
  organization: optionalString(160),
  department: optionalString(120),
  designation: optionalString(120),
  domain: optionalString(120),
  groupName: optionalString(120),
  password: z
    .string()
    .trim()
    .min(6, 'Password must be at least 6 characters')
    .max(128, 'Password must be at most 128 characters')
    .optional()
    .or(z.literal('').transform(() => undefined)),
});
export type SpocCreateUserInput = z.input<typeof spocCreateUserSchema>;

export const spocResetPasswordSchema = z.object({
  password: z
    .string()
    .trim()
    .min(6, 'Password must be at least 6 characters')
    .max(128, 'Password must be at most 128 characters')
    .optional()
    .or(z.literal('').transform(() => undefined)),
});

export const spocCredentialCommitSchema = z.object({
  token: z.string().trim().min(16, 'Preview token is required').max(120),
  defaultGroupName: optionalString(120),
});
