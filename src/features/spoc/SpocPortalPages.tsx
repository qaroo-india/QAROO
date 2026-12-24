/**
 * SPOC Test Portal:
 *   - List of published SPOC tests for the signed-in SPOC
 *   - Timed MCQ test-taking experience (answers never leave the server)
 *   - Marks-only result view (score & percentage only; NEVER answers)
 */

import type { SpocMarkResult, SpocPaper, SpocPortalTestDto } from '@ims/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, BookOpenCheck, CircleCheck, CircleX, Clock, LoaderCircle, LogOut } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAuth } from '@/auth/AuthProvider';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState, ErrorState, LoadingBlock } from '@/components/ui/Feedback';
import { PageHeader } from '@/components/ui/PageHeader';
import { api, ApiRequestError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { toastError } from '@/lib/forms';
import { dateTime, percent } from '@/utils/format';

const bpsText = (bps: number | null) => (bps === null ? '—' : percent(bps / 10_000, 1));

function SpocTestCard({ test, onStart }: { test: SpocPortalTestDto; onStart: (t: SpocPortalTestDto) => void }) {
  const navigate = useNavigate();
  const hasMarks = test.latestAttemptId !== null && test.latestScore !== null && test.latestTotalMarks !== null;

  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium text-fg">{test.title}</p>
            {test.description && <p className="mt-0.5 text-sm text-fg-muted">{test.description}</p>}
          </div>
          {hasMarks && (
            <Badge tone={test.latestPassed ? 'success' : 'warning'}>
              {test.latestPassed ? 'Passed' : 'Not passed'} · {test.latestScore}/{test.latestTotalMarks} ({bpsText(test.latestPercentBps)})
            </Badge>
          )}
        </div>

        <p className="text-sm text-fg-subtle">
          {test.questionCount} questions · {test.totalMarks} marks · {test.durationMinutes} minutes · pass mark {test.passPercent}% · attempts {test.attemptsUsed}/{test.maxAttempts}
        </p>

        {(test.availableFrom || test.availableUntil) && (
          <p className="text-xs text-fg-subtle">
            {test.availableFrom && `Opens ${dateTime(test.availableFrom)}`}
            {test.availableFrom && test.availableUntil && ' · '}
            {test.availableUntil && `Closes ${dateTime(test.availableUntil)}`}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          {test.inProgressAttemptId ? (
            <Button onClick={() => navigate(`/spoc/attempts/${test.inProgressAttemptId}`)}>Continue test</Button>
          ) : test.blockedReason ? (
            <p className="text-sm text-fg-muted">{test.blockedReason}</p>
          ) : (
            <Button onClick={() => onStart(test)}>{test.attemptsUsed ? 'Retake test' : 'Start test'}</Button>
          )}
          {test.latestAttemptId && !test.inProgressAttemptId && (
            <Button variant="secondary" onClick={() => navigate(`/spoc/attempts/${test.latestAttemptId}`)}>
              <Award aria-hidden className="size-4" /> View marks
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export function SpocTestsPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const tests = useQuery({
    queryKey: ['spoc', 'tests'],
    queryFn: () => api.get<SpocPortalTestDto[]>('/spoc/tests'),
  });
  const [starting, setStarting] = useState<SpocPortalTestDto | null>(null);
  const start = useMutation({
    mutationFn: (id: string) => api.post<SpocPaper>(`/spoc/tests/${id}/start`),
    onSuccess: (paper) => {
      setStarting(null);
      navigate(`/spoc/attempts/${paper.attemptId}`);
    },
    onError: (e) => toastError(e),
  });

  const completed = (tests.data ?? []).filter((t) => t.latestAttemptId !== null && t.latestScore !== null);

  return (
    <>
      <PageHeader
        title="SPOC Tests & Marks"
        description="Attend your assigned online test below. Only your marks and score percentage are displayed after submission."
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void auth.signOut().then(() => window.location.assign('/app/login'))}
          >
            <LogOut aria-hidden className="size-4" />
            Sign out
          </Button>
        }
      />

      {tests.isPending ? (
        <LoadingBlock />
      ) : tests.error ? (
        <ErrorState error={tests.error} onRetry={() => void tests.refetch()} />
      ) : tests.data.length === 0 ? (
        <Card>
          <EmptyState
            icon={BookOpenCheck}
            title="No tests available yet"
            description="When the administrator publishes a test for you, it will appear here."
          />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {tests.data.map((t) => (
            <SpocTestCard key={t.id} test={t} onStart={setStarting} />
          ))}
        </div>
      )}

      {completed.length > 0 && (
        <>
          <h2 className="mt-8 mb-3 text-sm font-semibold text-fg">My marks</h2>
          <Card>
            <ul className="divide-y">
              {completed.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                  <div className="min-w-0">
                    <Link to={`/spoc/attempts/${t.latestAttemptId}`} className="font-medium text-fg hover:underline">
                      {t.title}
                    </Link>
                    <p className="text-xs text-fg-subtle">
                      Attempts used: {t.attemptsUsed}/{t.maxAttempts}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-medium tabular-nums text-fg">
                      {t.latestScore}/{t.latestTotalMarks} · {bpsText(t.latestPercentBps)}
                    </span>
                    <Badge tone={t.latestPassed ? 'success' : 'danger'}>{t.latestPassed ? 'Pass' : 'Fail'}</Badge>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}

      <ConfirmDialog
        open={Boolean(starting)}
        onOpenChange={(o) => !o && setStarting(null)}
        title={`Start ${starting?.title}?`}
        description={`You have ${starting?.durationMinutes} minutes from now. The timer cannot be paused, answers are saved automatically, and only your total marks will be shown after submission.`}
        confirmLabel="Start test"
        loading={start.isPending}
        onConfirm={() => starting && start.mutate(starting.id)}
      />
    </>
  );
}

function Countdown({ deadlineAt, onExpire }: { deadlineAt: string; onExpire: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const fired = useRef(false);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const left = Math.max(0, Math.floor((new Date(deadlineAt).getTime() - now) / 1000));
  useEffect(() => {
    if (left === 0 && !fired.current) {
      fired.current = true;
      onExpire();
    }
  }, [left, onExpire]);

  const mm = String(Math.floor(left / 60)).padStart(2, '0');
  const ss = String(left % 60).padStart(2, '0');

  return (
    <span
      role="timer"
      aria-label={`${Math.ceil(left / 60)} minutes left`}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-control border px-3 py-1.5 font-mono text-sm tabular-nums',
        left <= 60 ? 'border-danger/40 bg-danger-soft text-danger' : left <= 300 ? 'border-warning/40 text-warning' : 'text-fg',
      )}
    >
      <Clock aria-hidden className="size-4" />
      {mm}:{ss}
    </span>
  );
}

/** Displays ONLY marks & score summary — never answers or question breakdown. */
function MarkResultView({ result }: { result: SpocMarkResult }) {
  return (
    <Card className="mx-auto max-w-xl">
      <CardContent className="space-y-4 py-8 text-center">
        <span
          className={cn(
            'mx-auto grid size-12 place-items-center rounded-2xl border',
            result.passed ? 'border-success/30 bg-success-soft text-success' : 'border-danger/30 bg-danger-soft text-danger',
          )}
        >
          {result.passed ? <CircleCheck aria-hidden className="size-6" /> : <CircleX aria-hidden className="size-6" />}
        </span>
        <div>
          <p className="text-lg font-semibold text-fg">{result.passed ? 'Passed' : 'Not passed'}</p>
          <p className="text-sm text-fg-muted">
            {result.testTitle} · Attempt {result.attemptNumber}
          </p>
        </div>
        <p className="text-4xl font-semibold tabular-nums text-fg">
          {result.score}
          <span className="text-lg text-fg-subtle">/{result.totalMarks}</span>
        </p>
        <p className="text-sm text-fg-muted">
          Score: {bpsText(result.percentBps)} · {result.answered} of {result.questionCount} questions answered
          {result.autoSubmitted && (
            <>
              <br />
              Submitted automatically when time ran out.
            </>
          )}
        </p>
        <p className="text-xs text-fg-subtle">Only total marks are shown for SPOC tests.</p>
        <Link to="/spoc" className="inline-block text-sm font-medium text-primary hover:underline">
          Back to tests &amp; marks
        </Link>
      </CardContent>
    </Card>
  );
}

const FINISHED = new Set(['ALREADY_SUBMITTED', 'TIME_UP']);

export function SpocAttemptPage() {
  const { attemptId } = useParams();
  const queryClient = useQueryClient();

  const paper = useQuery({
    queryKey: ['spoc', 'paper', attemptId],
    queryFn: () => api.get<SpocPaper>(`/spoc/attempts/${attemptId}/paper`),
    enabled: Boolean(attemptId),
    retry: (count, error) => !(error instanceof ApiRequestError && error.status < 500) && count < 2,
  });

  const finished = paper.error instanceof ApiRequestError && FINISHED.has(paper.error.code);
  const [submitted, setSubmitted] = useState<SpocMarkResult | null>(null);
  const result = useQuery({
    queryKey: ['spoc', 'result', attemptId],
    queryFn: () => api.get<SpocMarkResult>(`/spoc/attempts/${attemptId}/result`),
    enabled: Boolean(attemptId) && finished && !submitted,
  });

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (paper.data) setAnswers(paper.data.answers);
  }, [paper.data]);

  const submit = useCallback(async () => {
    if (!attemptId) return;
    setSubmitting(true);
    try {
      const r = await api.post<SpocMarkResult>(`/spoc/attempts/${attemptId}/submit`);
      setSubmitted(r);
      void queryClient.invalidateQueries({ queryKey: ['spoc'] });
    } catch (error) {
      toastError(error);
    } finally {
      setSubmitting(false);
      setConfirming(false);
    }
  }, [attemptId, queryClient]);

  const choose = async (questionId: string, optionId: string) => {
    const previous = answers[questionId];
    setAnswers((a) => ({ ...a, [questionId]: optionId }));
    setSaving((s) => ({ ...s, [questionId]: true }));
    try {
      await api.put(`/spoc/attempts/${attemptId}/answers`, { questionId, optionId });
    } catch (error) {
      if (error instanceof ApiRequestError && FINISHED.has(error.code)) {
        void submit();
        return;
      }
      setAnswers((a) => {
        const next = { ...a };
        if (previous) next[questionId] = previous;
        else delete next[questionId];
        return next;
      });
      toastError(error, 'Could not save that answer. Try again.');
    } finally {
      setSaving((s) => ({ ...s, [questionId]: false }));
    }
  };

  const done = submitted ?? result.data;
  if (done) {
    return (
      <>
        <PageHeader title="Test Marks" breadcrumbs={[{ label: 'Tests & marks', to: '/spoc' }, { label: done.testTitle }]} />
        <MarkResultView result={done} />
      </>
    );
  }
  if (paper.isPending || (finished && result.isPending)) return <LoadingBlock />;
  if (paper.error && !finished) return <ErrorState error={paper.error} onRetry={() => void paper.refetch()} />;
  if (result.error) return <ErrorState error={result.error} onRetry={() => void result.refetch()} />;
  if (!paper.data) return <LoadingBlock />;

  const p = paper.data;
  const answered = p.questions.filter((q) => answers[q.id]).length;
  const anySaving = Object.values(saving).some(Boolean);

  return (
    <>
      <div className="sticky top-16 z-20 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-card border bg-surface/95 px-4 py-3 shadow-card backdrop-blur-md">
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold text-fg">{p.testTitle}</h1>
          <p className="text-xs text-fg-subtle">
            {answered} of {p.questions.length} answered · {p.totalMarks} marks{anySaving ? ' · saving…' : ' · all answers saved'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Countdown deadlineAt={p.deadlineAt} onExpire={() => void submit()} />
          <Button loading={submitting} onClick={() => setConfirming(true)}>
            Submit
          </Button>
        </div>
      </div>

      {p.instructions && <Card className="mb-4 p-4 text-sm whitespace-pre-line text-fg-muted">{p.instructions}</Card>}

      <ol className="space-y-4">
        {p.questions.map((q, i) => (
          <li key={q.id}>
            <Card>
              <CardHeader>
                <CardTitle className="font-medium">
                  <span className="mr-2 text-fg-subtle">{i + 1}.</span>
                  <span className="whitespace-pre-line">{q.text}</span>
                </CardTitle>
                <span className="flex shrink-0 items-center gap-1 text-xs text-fg-subtle">
                  {saving[q.id] && <LoaderCircle aria-label="Saving" className="size-3.5 animate-spin" />}
                  {q.marks} mark{q.marks === 1 ? '' : 's'}
                </span>
              </CardHeader>
              <CardContent>
                <fieldset>
                  <legend className="sr-only">Question {i + 1}</legend>
                  <div className="space-y-2">
                    {q.options.map((o) => (
                      <label
                        key={o.id}
                        className={cn(
                          'flex cursor-pointer items-start gap-3 rounded-control border px-3 py-2 text-sm transition-colors',
                          answers[q.id] === o.id ? 'border-primary bg-primary-soft text-fg' : 'hover:bg-surface-raised',
                        )}
                      >
                        <input
                          type="radio"
                          name={q.id}
                          value={o.id}
                          checked={answers[q.id] === o.id}
                          onChange={() => void choose(q.id, o.id)}
                          className="mt-0.5 accent-[var(--color-primary)]"
                        />
                        <span className="whitespace-pre-line">{o.text}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </CardContent>
            </Card>
          </li>
        ))}
      </ol>

      <div className="mt-6 flex justify-end">
        <Button loading={submitting} onClick={() => setConfirming(true)}>
          Submit test
        </Button>
      </div>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Submit your test?"
        description={
          answered < p.questions.length
            ? `${p.questions.length - answered} question${p.questions.length - answered === 1 ? ' is' : 's are'} unanswered. You cannot change answers after submitting.`
            : 'You cannot change answers after submitting.'
        }
        confirmLabel="Submit"
        loading={submitting}
        onConfirm={() => void submit()}
      />
    </>
  );
}
