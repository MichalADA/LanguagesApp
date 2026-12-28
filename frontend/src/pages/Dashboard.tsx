import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useVocabulary } from "@/vocabulary/VocabularyProvider";
import { useProgress } from "@/progress/ProgressProvider";
import { useCourse } from "@/courses/CourseProvider";
import { useAuth } from "@/auth/useAuth";
import { isLearned, needsReview, statFor } from "@/progress/service";
import { useI18n } from "@/i18n";
import { fetchProgress } from "@/flashcards/flashcardsApi";
import { readPreferences, writePreferences } from "@/flashcards/preferences";
import type { FlashcardProgress, FlashcardMode } from "@/flashcards/types";
import { fetchReviewStats, type ReviewStats } from "@/reviews/api";
import { entriesForLevel, LEARNING_LEVELS, type LearningLevelId } from "@/config/learningLevels";
import { currentStreak, todayKey } from "@/utils/date";
import { useCurriculum } from "@/curriculum/CurriculumProvider";
import { coursePaths } from "@/curriculum/components/format";
import { DailyGoalCard } from "@/xp/DailyGoal";
import { PracticeSuggestions } from "@/practice/PracticeSuggestions";

interface PlanStep {
  key: string;
  title: string;
  meta: string;
  /** Prawa kolumna cennika: czas albo stan. */
  side: string | null;
  minutes?: number;
  /** Napis na przycisku, gdy krok trafia na szyld. */
  cta: string;
  href: string;
  onStart?: () => void;
  done?: boolean;
}

/** Ok. pół minuty na pozycję powtórki — tyle wychodzi średnio w sesji FSRS. */
const reviewMinutes = (n: number) => Math.max(1, Math.round(n / 2));

/** Odmiana liczebnika w języku interfejsu: 1 karta, 3 karty, 18 kart. */
const pluralForm = (n: number, locale: string) => new Intl.PluralRules(locale).select(n);

export function Dashboard() {
  const { t, locale } = useI18n();
  const { course } = useCourse();
  const { entries, loading: vocabularyLoading, error: vocabularyError } = useVocabulary();
  const { state, current, courseId, ready } = useProgress();
  const { status, apiRequest, user } = useAuth();
  const [remote, setRemote] = useState<{ key: string; rows: FlashcardProgress[] } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [reviews, setReviews] = useState<{ key: string; stats: ReviewStats } | null>(null);
  const [reviewsFailedKey, setReviewsFailedKey] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [level, setLevel] = useState<LearningLevelId>("A1");
  const curriculum = useCurriculum();
  // Kurs to główna ścieżka — pokazujemy go nad treningiem, gdy dla języka istnieje.
  // Bieżący poziom = pierwszy z nieukończoną lekcją (po teście poziomującym może to być A2 albo B1).
  const levelIds = curriculum.outline?.levels.map(item => item.id) ?? ["A1" as const];
  const courseView = curriculum.status === "ready"
    ? levelIds.map(id => curriculum.levelView(id)).find(view => view?.current) ?? curriculum.levelView(levelIds[0] ?? "A1")
    : null;
  // Nic jeszcze nie ukończono — podpowiadamy test poziomujący zamiast zaczynania od zera.
  const offerPlacement = curriculum.status === "ready" && curriculum.completed?.size === 0;
  const account = status === "authenticated";
  const key = `${user?.id}:${course.id}`;

  useEffect(() => {
    if (!account) return;
    let alive = true;
    setFailedKey(null);
    fetchProgress(apiRequest, course.id).then(rows => {
      if (alive) setRemote({ key, rows });
    }).catch(() => { if (alive) setFailedKey(key); });
    return () => { alive = false; };
  }, [account, apiRequest, course.id, key, retry]);

  // Harmonogram FSRS obejmuje słowa, zdania i odmianę — to ta sama kolejka,
  // którą otwiera /powtorki, więc liczba w planie zgadza się z sesją.
  useEffect(() => {
    if (!account) return;
    let alive = true;
    setReviewsFailedKey(null);
    fetchReviewStats(apiRequest, course.id).then(stats => {
      if (alive) setReviews({ key, stats });
    }).catch(() => { if (alive) setReviewsFailedKey(key); });
    return () => { alive = false; };
  }, [account, apiRequest, course.id, key, retry]);

  const loading = vocabularyLoading || !ready || (account && remote?.key !== key && failedKey !== key);
  const error = Boolean(vocabularyError) || (account && failedKey === key);
  const available = !loading && !error;
  const progress = useMemo(() => {
    const byId = new Map(remote?.key === key ? remote.rows.map(row => [row.wordRef, row]) : []);
    return new Map(entries.map(entry => {
      const local = statFor(state, courseId, entry);
      const card = byId.get(entry.id);
      return [entry.id, account
        ? { seen: Boolean(card), mastered: card?.status === "MASTERED", due: Boolean(card?.isDue) }
        : { seen: local.attempts > 0, mastered: isLearned(local), due: needsReview(local) }];
    }));
  }, [remote, key, entries, state, courseId, account]);
  const all = [...progress.values()];
  const seen = all.filter(row => row.seen).length;
  const mastered = all.filter(row => row.mastered).length;
  const due = all.filter(row => row.due).length;
  const pool = entriesForLevel(entries, level, course.blocks);
  const levelRows = pool.map(entry => progress.get(entry.id)!);
  const levelMastered = levelRows.filter(row => row.mastered).length;
  const learning = levelRows.filter(row => row.seen && !row.mastered).length;
  const untouched = pool.length - levelMastered - learning;
  const known = levelMastered + learning;
  const percent = pool.length ? Math.round(levelMastered / pool.length * 100) : 0;
  const streak = currentStreak(current.activeDays);
  const activeToday = current.activeDays.includes(todayKey(new Date()));

  const reviewStats = reviews?.key === key ? reviews.stats : null;
  const reviewsFailed = account && reviewsFailedKey === key;
  const reviewCount: number | null = account
    ? (reviewStats?.due ?? null)
    : (available ? due : null);

  const flashcardStart = (mode: FlashcardMode) => {
    writePreferences({ ...readPreferences(), mode, sessionSize: 10 });
  };
  const minutes = (n: number) => t("home.minutes", { n });

  const hasSentences = course.id === "pl-hr";
  const newStep: PlanStep = {
    key: "new",
    title: t("home.headNew", { n: 10 }),
    meta: t(account ? "home.planNewMeta" : "home.planNewGuest"),
    side: minutes(reviewMinutes(10)), minutes: reviewMinutes(10),
    cta: t("home.ctaNew"),
    href: account ? "/fiszki/sesja" : "/gry/bura",
    onStart: () => flashcardStart("NEW"),
  };
  const reviewStep: PlanStep = {
    key: "reviews",
    title: reviewCount ? t(`home.headReviews.${pluralForm(reviewCount, locale)}`, { n: reviewCount }) : t("home.planReviews"),
    meta: t(reviewCount === 0 ? "home.planReviewsNone" : account ? "home.planReviewsMeta" : "home.planReviewsGuest"),
    side: reviewsFailed ? "—" : reviewCount === null ? "…" : reviewCount ? minutes(reviewMinutes(reviewCount)) : t("home.doneShort"),
    minutes: reviewCount ? reviewMinutes(reviewCount) : undefined,
    cta: t("home.ctaReviews"),
    href: reviewCount === 0 ? (account ? "/fiszki" : "/powtorki") : "/powtorki",
    onStart: reviewCount === 0 ? undefined : () => flashcardStart("REVIEW"),
    done: reviewCount === 0,
  };
  const practiceStep: PlanStep = hasSentences
    ? { key: "sentences", title: t("home.headSentences", { n: 10 }), meta: t("home.planSentencesMeta"), side: minutes(reviewMinutes(10)), minutes: reviewMinutes(10), cta: t("home.ctaSentences"), href: "/gry/sentence-builder" }
    : { key: "games", title: t("home.headGames"), meta: t("home.planGamesMeta"), side: null, cta: t("home.ctaGames"), href: "/gry" };
  // Lekcja kursu jest krokiem planu (a nie osobnym blokiem nad nim): jej słowa trafiają potem do FSRS,
  // więc zastępuje losowe nowe słowa z talii — fiszki zostają w trybach.
  const currentView = courseView?.current;
  const currentLesson = currentView?.lesson.lesson;
  const lessonStep: PlanStep | null = currentLesson
    ? {
        key: "lesson",
        title: t("home.headLesson", { n: currentView.lesson.number ?? currentLesson.order ?? 1, title: currentLesson.title }),
        meta: [
          currentView.module?.module ? t("home.onlyLesson", { level: courseView?.level?.id ?? "", n: currentView.module.module.order }) : null,
          courseView?.total ? t("home.planLessonDone", { done: courseView.completedCount, total: courseView.total }) : null,
        ].filter(Boolean).join(". "),
        side: minutes(currentLesson.estimatedMinutes),
        minutes: currentLesson.estimatedMinutes,
        cta: t("home.ctaLesson"),
        href: coursePaths.lesson(currentLesson.id),
      }
    : null;
  const plan = [reviewStep, lessonStep ?? newStep, practiceStep];
  // Pierwszy krok z pracą trafia na szyld (jedyny główny przycisk), reszta do cennika pod spodem.
  const next = plan.find(step => !step.done) ?? newStep;
  const later = plan.filter(step => step !== next);

  return <div className="page page-wide dashboard">
    <section className="sign" aria-labelledby="today-title">
      <div>
        <h1 id="today-title">{next.title}</h1>
        <p>{next.meta}{next.minutes ? `, ${t("home.aboutMin", { n: next.minutes })}` : ""}</p>
      </div>
      <Link className="btn plan-step next" to={next.href} onClick={next.onStart}>{next.cta}</Link>
    </section>

    <div className="dashboard-main">
      <section className="today" aria-labelledby="later-title">
        <h2 id="later-title">{t("home.later")}</h2>
        <ul className="plan-steps">
          {later.map(step => (
            <li key={step.key}>
              <Link className={step.done ? "plan-step done" : "plan-step"} to={step.href} onClick={step.onStart}>
                <span className="menu-name">{step.title}</span>
                {step.side && <span className="menu-side">{step.side}</span>}
                <span className="menu-note">{step.meta}</span>
              </Link>
            </li>
          ))}
        </ul>
        {reviewsFailed && (
          <div className="inline-alert" role="alert">
            <span>{t("reviews.error")}</span>
            <button className="linklike" onClick={() => setRetry(n => n + 1)}>{t("reviews.retry")}</button>
          </div>
        )}
        {offerPlacement && (
          <p className="placement-cta">
            <span>{t("placement.homeHint")}</span>
            <Link className="text-link" to="/test-poziomujacy">{t("placement.homeCta")}</Link>
          </p>
        )}
        <Link className="text-link today-more" to="/gry">{t("home.allGames")}</Link>
      </section>

      {hasSentences && (
        <PracticeSuggestions
          level={courseView?.level?.id ?? "A1"}
          module={currentView?.module?.module?.order}
          lessonNumber={currentView?.lesson.number ?? 0}
          title={t("practice.onHome")}
        />
      )}

      <section className="level-line ruled" aria-labelledby="level-title" aria-busy={loading}>
        {loading && <p className="loading" role="status">{t("home.loading")}</p>}
        {error && (
          <div className="inline-alert" role="alert">
            <span>{t("home.error")}</span>
            {!vocabularyError && <button className="linklike" onClick={() => setRetry(n => n + 1)}>{t("home.retry")}</button>}
          </div>
        )}
        {available && (
          <details className="details level-details">
            <summary>
              <span id="level-title">{t("home.levelLine", { level, known, total: pool.length, pct: percent })}</span>
            </summary>
            <div className="level-body">
              <div className="segmented" role="group" aria-label={t("home.chooseLevel")}>
                {LEARNING_LEVELS.map(item => (
                  <button
                    className={level === item.id ? "on" : ""}
                    aria-pressed={level === item.id}
                    key={item.id}
                    onClick={() => setLevel(item.id)}
                  >
                    {item.id}
                  </button>
                ))}
              </div>
              <div
                className="level-bar"
                role="img"
                aria-label={t("home.progressLabel", { mastered: levelMastered, learning, untouched })}
              >
                <span className="gold" style={{ width: `${pool.length ? levelMastered / pool.length * 100 : 0}%` }} />
                <span className="burgundy" style={{ width: `${pool.length ? learning / pool.length * 100 : 0}%` }} />
              </div>
              <ul className="legend">
                <li><i className="swatch gold" />{t("home.mastered")}<strong>{levelMastered}</strong></li>
                <li><i className="swatch burgundy" />{t("home.learning")}<strong>{learning}</strong></li>
                <li><i className="swatch" />{t("home.untouched")}<strong>{untouched}</strong></li>
              </ul>
              <dl className="details-grid">
                {[{ label: "seen", value: seen }, { label: "mastered", value: mastered }, { label: account ? "due" : "mistakes", value: due }].map(item => (
                  <div key={item.label}><dt>{t(`home.${item.label}`)}</dt><dd>{item.value}</dd></div>
                ))}
              </dl>
              <p className="meta">{t("home.materialNote", { n: percent })} {t(account ? "home.accountSource" : "home.guestSource")}</p>
            </div>
          </details>
        )}
      </section>
    </div>

    <aside className="dashboard-rail">
      <DailyGoalCard />
      {streak > 0 && (
        <section className="streak" aria-labelledby="streak-title">
          <span className="streak-value on">{streak}</span>
          <div>
            <h2 id="streak-title" className="streak-label">{t("home.streakDays")}</h2>
            <span className="meta">{t(activeToday ? "home.streakToday" : "home.streakKeep")}</span>
          </div>
        </section>
      )}
    </aside>
  </div>;
}
