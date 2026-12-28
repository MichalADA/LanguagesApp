import { Link } from "react-router-dom";
import { SpokenText } from "@/components/AudioButton";
import { useT } from "@/i18n";
import { TEST_SECTIONS, type SummaryStep } from "../types";
import { TEST_SECTION_THRESHOLD, type LessonEvaluation } from "../grading";
import { ResultSign, ScoreLine } from "./LessonStep";

/** Sekcja „dobrze opanowana” — wskazówka, co powtórzyć (niezależna od progu zaliczenia). */
const STRONG = 0.75;

export function TestResult({
  step,
  evaluation,
  onRetry,
  onRestart,
  moduleHref,
  courseHref,
}: {
  step: SummaryStep;
  evaluation: LessonEvaluation;
  onRetry: () => void;
  onRestart: () => void;
  moduleHref: string;
  courseHref: string;
}) {
  const t = useT();
  const { sections, passed, mistakes } = evaluation;
  const scored = TEST_SECTIONS.filter((section) => sections[section] && sections[section]!.total > 0);
  const strong = scored.filter((s) => sections[s]!.correct / sections[s]!.total >= STRONG);
  const weak = scored.filter((s) => !strong.includes(s));

  return (
    <div className="step step-summary test-result">
      {passed ? (
        <>
          <ResultSign title={step.title} verdict={t("curriculum.player.testPassed")} evaluation={evaluation} href={courseHref} label={t("curriculum.player.backToCourse")} />
          {step.closing && (
            <p className="test-closing">
              <SpokenText text={step.closing.target} src={step.closing.audioSrc} /> <span className="muted">— {step.closing.source}</span>
            </p>
          )}
        </>
      ) : (
        <>
          <h2 className="summary-title">{t("curriculum.player.testFailed")}</h2>
          <ScoreLine evaluation={evaluation} />
        </>
      )}

      <ul className="test-sections">
        {scored.map((section) => {
          const score = sections[section]!;
          const good = strong.includes(section);
          const below = score.correct / score.total < TEST_SECTION_THRESHOLD;
          return (
            <li key={section} className={good ? "strong" : "weak"}>
              <span className="test-section-name">{t(`curriculum.player.sections.${section}`)}</span>
              <span className="bar" aria-hidden="true">
                <span style={{ width: `${(score.correct / score.total) * 100}%` }} />
              </span>
              <span className="test-section-score">
                {score.correct} / {score.total}
              </span>
              <span className="test-section-label">{t(below ? "curriculum.player.belowThreshold" : good ? "curriculum.player.strong" : "curriculum.player.review")}</span>
            </li>
          );
        })}
      </ul>
      <p className="meta">{t("curriculum.player.productionNote")}</p>
      {weak.length > 0 && <p className="muted">{t("curriculum.player.testAdvice")}</p>}

      <div className="summary-actions">
        {!passed && (
          <button type="button" className="btn btn-lg" onClick={onRestart}>
            {t("curriculum.player.testRetake")}
          </button>
        )}
        {mistakes.length > 0 && (
          <button type="button" className="btn-ghost" onClick={onRetry}>
            {t("curriculum.player.retryMistakes", { n: mistakes.length })}
          </button>
        )}
        <Link className="text-link" to={moduleHref}>
          {t("curriculum.player.backToModule")}
        </Link>
      </div>
    </div>
  );
}
