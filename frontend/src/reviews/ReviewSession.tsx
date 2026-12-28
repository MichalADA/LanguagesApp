import { createEventId } from "@/utils/eventId";
import {
  startLearningSession,
  finishLearningSession,
} from "@/learning/learningApi";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/auth/useAuth";
import { useQuizKeyboard } from "@/hooks/useQuizKeyboard";
import { useCourse } from "@/courses/CourseProvider";
import { useVocabulary } from "@/vocabulary/VocabularyProvider";
import { useGrammar } from "@/grammar/GrammarProvider";
import { useI18n } from "@/i18n";
import { loadSentences } from "@/sentences/loader";
import { AnswerInput } from "@/components/AnswerInput";
import { AudioButton } from "@/components/AudioButton";
import { loadCurriculumReviewItems } from "@/curriculum/reviewItems";
import { pendingLessonVocabulary, syncLessonVocabulary } from "@/curriculum/srs";
import { fetchLessonContent } from "@/curriculum/repository";
import { fetchDue, submitReview, type ReviewAnswer } from "./api";
import { useXp } from "@/xp/XpProvider";
import { reviewXp } from "@/xp/goals";
import {
  createReviewTasks,
  matchedExpected,
  repeatAfterError,
  reviewVerdict,
  type ReviewTask,
} from "./tasks";

export function ReviewSession() {
  const { course } = useCourse();
  return <Session key={course.id} />;
}
function Session() {
  const { t, locale } = useI18n(),
    { apiRequest, status } = useAuth(),
    { course } = useCourse();
  const { entries, loading: vocabLoading, error: vocabError } = useVocabulary(),
    { verbs, loading: grammarLoading, error: grammarError } = useGrammar();
  const [queue, setQueue] = useState<ReviewTask[]>([]),
    [index, setIndex] = useState(0),
    [answer, setAnswer] = useState("");
  const [phase, setPhase] = useState<
    "loading" | "play" | "done" | "empty" | "error"
  >("loading");
  const [feedback, setFeedback] = useState<"hit" | "near" | "miss" | null>(null),
    [error, setError] = useState(false),
    [retry, setRetry] = useState(0),
    [correct, setCorrect] = useState(0),
    [wrong, setWrong] = useState(0);
  const [saving, setSaving] = useState(false),
    [unavailable, setUnavailable] = useState(0);
  const busy = useRef(false),
    pending = useRef<ReviewAnswer | null>(null),
    started = useRef(Date.now()),
    failures = useRef(new Map<string, number>());
  const inFlight = useRef<Promise<unknown>>(Promise.resolve());
  const [finishing, setFinishing] = useState(false),
    [finishError, setFinishError] = useState(false);
  const sessionRef = useRef<string | null>(null);
  const { award } = useXp();
  const task = queue[index];
  // Lekcje ukończone w trybie gościa na tym urządzeniu: ich słowa można świadomie dodać do konta.
  const [guestLessons, setGuestLessons] = useState(() => pendingLessonVocabulary("guest", course.id).length);
  const [importing, setImporting] = useState(false),
    [importError, setImportError] = useState(false);
  async function importGuest() {
    setImporting(true);
    setImportError(false);
    const result = await syncLessonVocabulary(apiRequest, "guest", course.id, (lessonId) =>
      fetchLessonContent(lessonId).then((content) => content?.vocabulary ?? null),
    );
    setImporting(false);
    setGuestLessons(pendingLessonVocabulary("guest", course.id).length);
    if (result.pending) setImportError(true);
    if (result.synced) setRetry((n) => n + 1);
  }
  useEffect(() => {
    if (status !== "authenticated" || vocabLoading || grammarLoading) return;
    if (vocabError || grammarError) {
      setPhase("error");
      return;
    }
    let alive = true;
    setPhase("loading");
    Promise.all([
      fetchDue(apiRequest, course.id),
      course.id === "pl-hr" ? loadSentences() : Promise.resolve([]),
      loadCurriculumReviewItems(course.id),
    ])
      .then(async ([items, sentences, phrases]) => {
        if (!alive) return;
        const tasks = createReviewTasks(items, entries, verbs, sentences, phrases);
        setUnavailable(items.length - tasks.length);
        if (tasks.length) {
          const session = await startLearningSession(apiRequest, course.id);
          if (!alive) {
            await finishLearningSession(apiRequest, session.id);
            return;
          }
          sessionRef.current = session.id;
        }
        setQueue(tasks);
        setIndex(0);
        setCorrect(0);
        setWrong(0);
        setFeedback(null);
        setAnswer("");
        setError(false);
        pending.current = null;
        failures.current.clear();
        started.current = Date.now();
        setPhase(tasks.length ? "play" : "empty");
      })
      .catch(() => {
        if (alive) setPhase("error");
      });
    return () => {
      alive = false;
    };
  }, [
    apiRequest,
    status,
    course.id,
    entries,
    verbs,
    vocabLoading,
    grammarLoading,
    vocabError,
    grammarError,
    retry,
  ]);
  useEffect(
    () => () => {
      const id = sessionRef.current;
      if (id)
        void inFlight.current
          .catch(() => undefined)
          .then(() => finishLearningSession(apiRequest, id))
          .catch(() => undefined);
    },
    [apiRequest],
  );
  async function closeSession() {
    const id = sessionRef.current;
    if (!id) return;
    setFinishing(true);
    setFinishError(false);
    try {
      await finishLearningSession(apiRequest, id);
      sessionRef.current = null;
    } catch {
      setFinishError(true);
    } finally {
      setFinishing(false);
    }
  }
  async function submit(value = answer) {
    if (busy.current || feedback !== null || !task || !value.trim()) return;
    busy.current = true;
    setSaving(true);
    setError(false);
    const verdict = reviewVerdict(task, value);
    const hit = verdict !== "miss";
    pending.current ??= {
      sessionId: sessionRef.current ?? undefined,
      eventId: createEventId(),
      course: course.id,
      itemType: task.item.itemType,
      itemId: task.item.itemId,
      gameType: task.gameType,
      direction: task.direction,
      answer: value,
      correct: hit,
      usedHint: false,
      responseTimeMs: Math.min(86400000, Date.now() - started.current),
      attemptsBeforeCorrect: failures.current.get(task.item.itemId) ?? 0,
      ...(verdict === "near" ? { nearMiss: true } : {}),
    };
    try {
      inFlight.current = submitReview(apiRequest, pending.current);
      await inFlight.current;
      setFeedback(pending.current.nearMiss ? "near" : pending.current.correct ? "hit" : "miss");
      if (pending.current.correct) setCorrect((n) => n + 1);
      else {
        setWrong((n) => n + 1);
        failures.current.set(
          task.item.itemId,
          (failures.current.get(task.item.itemId) ?? 0) + 1,
        );
        if ((failures.current.get(task.item.itemId) ?? 0) <= 2)
          setQueue((q) => repeatAfterError(q, index));
      }
      pending.current = null;
    } catch {
      setError(true);
      busy.current = false;
    } finally {
      setSaving(false);
    }
  }
  useEffect(() => {
    busy.current = false;
  }, [index, phase, feedback]);
  function next() {
    if (feedback === null || busy.current) return;
    busy.current = true;
    setFeedback(null);
    setAnswer("");
    started.current = Date.now();
    if (index + 1 >= queue.length) {
      setPhase("done");
      // XP konta: 1 za każdą poprawną odpowiedź w sesji (maks. 50).
      if (correct > 0)
        void award({
          courseId: course.id,
          source: "review",
          sourceId: sessionRef.current ?? `review-${started.current}`,
          xp: reviewXp(correct),
        }).catch(() => undefined);
      void closeSession();
    } else setIndex((n) => n + 1);
  }
  const optionHandlers = useMemo<Array<(() => void) | null>>(() => {
    if (phase !== "play" || !task?.options || feedback !== null || saving || error) return [];
    return task.options.slice(0, 4).map((option) => () => {
      setAnswer(option);
      void submit(option);
    });
  }, [phase, task, feedback, saving, error]);
  useQuizKeyboard({
    answers: optionHandlers,
    onSubmit: phase === "play" && feedback !== null ? next : undefined,
  });
  if (status !== "authenticated")
    return (
      <div className="page">
        <h1>{t("reviews.title")}</h1>
        <p>{t("reviews.login")}</p>
        {guestLessons > 0 && <p className="muted">{t("reviews.guestWaiting", { n: guestLessons })}</p>}
        <Link to="/login" className="btn">
          {t("reviews.loginAction")}
        </Link>
      </div>
    );
  return (
    <div className="page">
      <header className="page-head">
        <h1>{t("reviews.title")}</h1>
        <p className="lede">{t("reviews.description")}</p>
      </header>
      {guestLessons > 0 && (
        <section className="panel panel-pad stack review-import">
          <p>{t("reviews.guestImport", { n: guestLessons })}</p>
          <button className="btn" disabled={importing} onClick={() => void importGuest()}>
            {t("reviews.guestImportAction")}
          </button>
          {importError && <p role="alert">{t("reviews.guestImportError")}</p>}
        </section>
      )}
      {phase === "loading" && <p role="status">{t("reviews.loading")}</p>}
      {phase === "error" && (
        <section role="alert">
          <p>{t("reviews.loadError")}</p>
          <button className="btn" onClick={() => setRetry((n) => n + 1)}>
            {t("reviews.retry")}
          </button>
        </section>
      )}
      {(phase === "empty" || phase === "done") && (
        <section className="panel panel-pad stack">
          <h2>{t(phase === "done" ? "reviews.done" : "reviews.empty")}</h2>
          {phase === "done" && (
            <p>
              {t("reviews.score", {
                correct,
                wrong,
                accuracy: Math.round((100 * correct) / (correct + wrong || 1)),
              })}
            </p>
          )}
          <p>{t(phase === "done" ? "reviews.nextDue" : "reviews.emptyText")}</p>
          {unavailable > 0 && (
            <p>{t("reviews.unavailable", { n: unavailable })}</p>
          )}
          {finishError && (
            <div role="alert">
              <p>{t("reviews.finishError")}</p>
              <button
                className="btn"
                disabled={finishing}
                onClick={() => void closeSession()}
              >
                {t("reviews.retry")}
              </button>
            </div>
          )}
          {phase === "empty" && (
            <Link to="/kurs" className="btn">
              {t("reviews.toCourse")}
            </Link>
          )}
          <button
            className={phase === "empty" ? "btn-ghost" : "btn"}
            disabled={finishing || finishError}
            onClick={() => setRetry((n) => n + 1)}
          >
            {t("reviews.refresh")}
          </button>
          <Link to="/gry" className="btn-ghost">
            {t("reviews.games")}
          </Link>
        </section>
      )}
      {phase === "play" && task && (
        <section className="review-stage">
          <div className="review-count">
            <span>{t(`reviews.types.${task.item.itemType}`)}</span>
            <span>{t("reviews.progress", { n: index + 1, total: queue.length })}</span>
          </div>
          <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={queue.length} aria-valuenow={index} aria-label={t("reviews.progress", { n: index, total: queue.length })}>
            <span style={{ width: `${(100 * index) / queue.length}%` }} />
          </div>
          <h2 className="review-prompt" lang={task.direction === "TARGET_TO_SOURCE" ? course.targetLanguage : undefined}>{task.prompt}</h2>
          {task.options ? (
            <div className="grid grid-2">
              {task.options.map((option) => (
                <button
                  key={option}
                  className="btn-ghost"
                  disabled={saving || feedback !== null || error}
                  onClick={() => {
                    setAnswer(option);
                    void submit(option);
                  }}
                >
                  {option}
                </button>
              ))}
            </div>
          ) : (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <span className="muted">{task.direction === "TARGET_TO_SOURCE" ? t("reviews.answerSource", { language: course.sourceNameIn[locale] }) : t("reviews.answerTarget", { language: course.targetName[locale] })}</span>
              <AnswerInput
                value={answer}
                onChange={(value) => setAnswer(value.slice(0, 500))}
                onSubmit={() => void submit()}
                placeholder={t("reviews.answer")}
                characters={task.direction === "TARGET_TO_SOURCE" ? [] : course.specialCharacters}
                focusKey={index}
                disabled={saving || feedback !== null || error}
              />
              {feedback === null && (
                <button className="btn" disabled={saving || !answer.trim() || error}>
                  {t("reviews.check")}
                </button>
              )}
            </form>
          )}
          {error && (
            <div role="alert">
              <p>{t("reviews.saveError")}</p>
              <button
                className="btn"
                disabled={saving}
                onClick={() => void submit(pending.current?.answer)}
              >
                {t("reviews.retry")}
              </button>
            </div>
          )}
          {feedback !== null && (
            <div className={`stack review-feedback ${feedback}`} role="status">
              <strong>
                {t(feedback === "hit" ? "reviews.correct" : feedback === "near" ? "reviews.near" : "reviews.incorrect")}
              </strong>
              <p>
                {t("reviews.expected")}:{" "}
                <span className="target">{feedback === "near" ? matchedExpected(task, answer) : task.expected[0]}</span>
                {task.direction === "SOURCE_TO_TARGET" && <AudioButton src={task.audioSrc} text={task.expected[0]} size="sm" />}
              </p>
              {task.direction === "TARGET_TO_SOURCE" && task.audioSrc && (
                <p>
                  <span className="target">{task.prompt}</span> <AudioButton src={task.audioSrc} text={task.prompt} size="sm" />
                </p>
              )}
              <button className="btn" onClick={next}>
                {t("reviews.next")}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
