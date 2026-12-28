import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Icon } from "@/components/Icon";
import { useT } from "@/i18n";
import { useCurriculum, type ReviewSyncState } from "@/curriculum/CurriculumProvider";
import { CourseStates } from "@/curriculum/components/CourseStates";
import { coursePaths, pad2 } from "@/curriculum/components/format";
import { LessonPlayer } from "@/curriculum/player/LessonPlayer";
import { LessonProgress } from "@/curriculum/player/LessonProgress";
import { nextLessonId } from "@/curriculum/progress";
import { fetchLessonContent } from "@/curriculum/repository";
import { enrollmentRefs } from "@/curriculum/srs";
import { sessionKey, type SavedLessonSession } from "@/curriculum/session";
import { flushLessonSessions, prepareLessonSession, queueLessonSession, type SessionScope } from "@/curriculum/sessionSync";
import { useAuth } from "@/auth/useAuth";
import { useCourse } from "@/courses/CourseProvider";
import type { LessonContent } from "@/curriculum/types";
import { PracticeSuggestions } from "@/practice/PracticeSuggestions";

/** /lekcja/:lessonId — pełnoekranowy tryb skupienia, bez sidebaru. */
export function LessonPage() {
  const t = useT();
  const { lessonId = "" } = useParams();
  const { status, outline, levelView, completeLesson, reviewSync, syncReviews } = useCurriculum();
  const [content, setContent] = useState<{ id: string; data: LessonContent | null } | null>(null);

  useEffect(() => {
    let alive = true;
    fetchLessonContent(lessonId)
      .then((data) => alive && setContent({ id: lessonId, data }))
      .catch(() => alive && setContent({ id: lessonId, data: null }));
    return () => {
      alive = false;
    };
  }, [lessonId]);

  const level = outline?.levels.find((item) => item.modules.some((module) => module.lessons.some((lesson) => lesson.id === lessonId)));
  const view = level ? levelView(level.id) : null;
  const moduleView = view?.modules.find((item) => item.lessons.some((row) => row.lesson.id === lessonId));
  const row = moduleView?.lessons.find((item) => item.lesson.id === lessonId);
  const { user, status: authStatus, apiRequest } = useAuth();
  const { course } = useCourse();
  const vocabulary = content?.id === lessonId ? content.data?.vocabulary : undefined;
  // Ukończenie = zaliczenie lekcji (curriculum/grading.ts). Słowa obowiązkowe trafiają do FSRS (srs.ts).
  const onComplete = useCallback(
    (score?: number) => completeLesson(lessonId, vocabulary, score),
    [completeLesson, lessonId, vocabulary],
  );
  const owner = user?.id ?? "guest";
  const storageKey = sessionKey(owner, course.id, lessonId);
  // Konto: stan wznawiania z innych urządzeń wczytujemy przed otwarciem lekcji. Gość: tylko lokalnie.
  const sync = useMemo<SessionScope | null>(
    () => (authStatus === "authenticated" ? { owner, courseId: course.id, request: apiRequest } : null),
    [authStatus, owner, course.id, apiRequest],
  );
  const steps = content?.id === lessonId ? content.data?.steps : undefined;
  const [prepared, setPrepared] = useState<string | null>(null);
  useEffect(() => {
    if (!sync || !steps) return;
    let alive = true;
    void prepareLessonSession(sync, lessonId, steps[0]?.id).then(() => {
      if (!alive) return;
      setPrepared(storageKey);
      void flushLessonSessions(sync);
    });
    return () => {
      alive = false;
    };
  }, [sync, steps, lessonId, storageKey]);

  const timer = useRef<number>();
  const onSessionChange = useCallback(
    (change: SavedLessonSession | { cleared: number }) => {
      if (!sync) return;
      queueLessonSession(sync, lessonId, change);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flushLessonSessions(sync), 1500);
    },
    [sync, lessonId],
  );
  // Wyjście z lekcji albo schowanie karty: nie czekamy na opóźnienie, żeby drugie urządzenie miało świeży stan.
  useEffect(() => {
    if (!sync) return;
    const flushNow = () => {
      window.clearTimeout(timer.current);
      void flushLessonSessions(sync);
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flushNow();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      flushNow();
    };
  }, [sync]);
  const enrolled = vocabulary ? enrollmentRefs(vocabulary).length : 0;

  if (status !== "ready" || !content || content.id !== lessonId || (sync && steps && prepared !== storageKey)) {
    return (
      <div className="lesson-shell">
        <main className="lesson-stage">
          {status === "ready" ? (
            <span className="loading" role="status">{t("curriculum.loading")}</span>
          ) : (
            <CourseStates />
          )}
        </main>
      </div>
    );
  }

  if (!view || !moduleView || !row || !level) {
    return (
      <div className="lesson-shell">
        <main className="lesson-stage lesson-message">
          <h1 className="display">{t("curriculum.player.notFound")}</h1>
          <Link className="btn-ghost" to={coursePaths.overview}>
            {t("curriculum.player.backToCourse")}
          </Link>
        </main>
      </div>
    );
  }

  const moduleHref = coursePaths.module(level.id, moduleView.module.order);
  const next = nextLessonId(level, lessonId);
  const header = {
    position: t("curriculum.player.position", { level: level.id, n: pad2(row.number), total: view.total }),
    title: row.lesson.title,
    meta: t("curriculum.player.meta", { n: row.lesson.order, m: row.lesson.estimatedMinutes }),
    closeTo: moduleHref,
  };

  if (row.status === "locked") {
    return (
      <div className="lesson-shell">
        <LessonProgress {...header} percent={0} />
        <main className="lesson-stage lesson-message">
          <span className="lesson-message-icon"><Icon name="lock" size={22} /></span>
          <h2>{t("curriculum.player.locked")}</h2>
          <p className="muted">{t("curriculum.lockedHint")}</p>
          <Link className="btn-ghost" to={moduleHref}>
            {t("curriculum.player.backToModule")}
          </Link>
        </main>
      </div>
    );
  }

  if (!content.data) {
    const done = row.status === "completed";
    return (
      <div className="lesson-shell">
        <LessonProgress {...header} percent={done ? 100 : 0} />
        <main className="lesson-stage lesson-message">
          <span className="eyebrow">{t("curriculum.player.pendingTitle")}</span>
          <h2 className="display lesson-message-title">{row.lesson.title}</h2>
          <p className="step-lede">{row.lesson.shortDescription}</p>
          <p className="muted">{t("curriculum.player.pendingText")}</p>
          <div className="summary-actions">
            {!done && (
              <button type="button" className="btn btn-lg" onClick={() => onComplete()}>
                {t("curriculum.player.markDone")}
              </button>
            )}
            {done && next && (
              <Link className="btn btn-lg" to={coursePaths.lesson(next)}>
                {t("curriculum.nextLesson")} <Icon name="arrowRight" size={18} />
              </Link>
            )}
            <Link className="btn-ghost" to={coursePaths.lesson("a1-01-02")}>
              {t("curriculum.player.openDemo")}
            </Link>
          </div>
        </main>
      </div>
    );
  }

  const reviewStatus = enrolled ? <ReviewSyncNote state={reviewSync} count={enrolled} onRetry={syncReviews} /> : null;

  return (
    <LessonPlayer
      key={lessonId}
      content={content.data}
      header={header}
      nextHref={next ? coursePaths.lesson(next) : null}
      moduleHref={moduleHref}
      storageKey={storageKey}
      alreadyCompleted={row.status === "completed"}
      onComplete={onComplete}
      onSessionChange={onSessionChange}
      reviewStatus={reviewStatus}
      practice={course.id === "pl-hr" ? (
        <PracticeSuggestions
          level={level.id}
          module={moduleView.module.order}
          lessonNumber={row.number}
          title={t("practice.afterLesson")}
        />
      ) : undefined}
    />
  );
}

/** Czy słowa z lekcji są już w powtórkach FSRS — jasno, bez obietnic na wyrost. */
function ReviewSyncNote({ state, count, onRetry }: { state: ReviewSyncState; count: number; onRetry: () => void }) {
  const t = useT();
  if (state === "local") {
    return (
      <p>
        {t("curriculum.player.reviewLocal", { n: count })} <Link to="/login">{t("curriculum.player.reviewLogin")}</Link>
      </p>
    );
  }
  if (state === "pending") {
    return (
      <p role="alert">
        {t("curriculum.player.reviewPending")}{" "}
        <button type="button" className="linklike" onClick={onRetry}>
          {t("curriculum.player.reviewRetry")}
        </button>
      </p>
    );
  }
  if (state === "syncing") return <p role="status">{t("curriculum.player.reviewSyncing")}</p>;
  return (
    <p>
      {t("curriculum.player.reviewSaved", { n: count })} <Link to="/powtorki">{t("curriculum.player.goReviews")}</Link>
    </p>
  );
}
