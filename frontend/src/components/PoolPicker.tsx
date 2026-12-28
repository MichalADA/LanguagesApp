import type { PoolSelection, PoolSource } from "@/progress/types";
import { useCourse } from "@/courses/CourseProvider";
import { useVocabulary } from "@/vocabulary/VocabularyProvider";
import { useT } from "@/i18n";
import { LEARNING_LEVELS, levelForLegacyBlock } from "@/config/learningLevels";
import { VOCABULARY_SUPPLEMENT_TAG } from "@/vocabulary/types";
import type { LearningLevelId } from "@/config/learningLevels";

function sameSource(a: PoolSource, b: PoolSource): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "level" && b.kind === "level") return a.level === b.level;
  if (a.kind === "block" && b.kind === "block") return a.block === b.block;
  return true;
}

interface Props {
  value: PoolSelection;
  onChange: (next: PoolSelection) => void;
  poolSize: number;
  maxTopics?: number;
  sentenceCounts?: Record<LearningLevelId, number>;
}

/** Wybór puli słów. Wspólny dla wszystkich gier, sterowany danymi kursu. */
export function PoolPicker({ value, onChange, poolSize, maxTopics = 14, sentenceCounts }: Props) {
  const t = useT();
  const { course } = useCourse();
  const { topics, entries } = useVocabulary();

  const supplementSize = entries.filter((entry) => entry.tags.includes(VOCABULARY_SUPPLEMENT_TAG)).length;

  const selectedLevel =
    value.source.kind === "level"
      ? value.source.level
      : value.source.kind === "block"
        ? levelForLegacyBlock(value.source.block, course.blocks)
        : null;

  const set = (source: PoolSource) => () => onChange({ ...value, source });
  const row = (key: string, on: boolean, label: string, note: string, onClick: () => void) => (
    <button key={key} type="button" className={on ? "tile on" : "tile"} aria-pressed={on} onClick={onClick}>
      <span className="tile-name">{label}</span>
      <span className="tile-note">{note}</span>
    </button>
  );
  const levels = LEARNING_LEVELS.map((level) =>
    row(level.id, selectedLevel === level.id, level.id, sentenceCounts ? t("sentences.count", { n: sentenceCounts[level.id] }) : t(level.nameKey), set({ kind: "level", level: level.id })),
  );

  if (sentenceCounts) {
    return (
      <div className="pool-picker">
        <h2>{t("sentences.chooseLevel")}</h2>
        <div className="pool-list">{levels}</div>
        <span className="stat-note">{t("sentences.exactLevel")}</span>
      </div>
    );
  }

  const more: { source: PoolSource; label: string; note: string }[] = [
    { source: { kind: "difficult" }, label: t("pool.difficult"), note: t("pool.difficultNote") },
    { source: { kind: "mistakes" }, label: t("pool.mistakes"), note: t("pool.mistakesNote") },
    { source: { kind: "learned" }, label: t("pool.learned"), note: t("pool.learnedNote") },
    ...(supplementSize > 0 ? [{ source: { kind: "supplement" } as PoolSource, label: t("pool.supplement"), note: t("pool.supplementNote", { n: supplementSize }) }] : []),
  ];
  const picked = more.find((item) => sameSource(value.source, item.source));
  // Tag bez tłumaczenia (nowy temat w danych kursu) pokazujemy tak, jak jest zapisany.
  const topicLabel = (topic: string) => {
    const key = `pool.topics.${topic}`;
    const label = t(key);
    return label === key ? topic : label;
  };

  return (
    <div className="pool-picker">
      <h2>{t("pool.step1")}</h2>
      <div className="pool-list">
        {row("all", value.source.kind === "all", t("pool.allWords"), t("pool.allNote", { n: entries.length }), set({ kind: "all" }))}
        {levels}
      </div>
      {/* Domyślnie zwinięte: do zagrania wystarcza lista wyżej. Wybór ze środka widać w nagłówku. */}
      <details className="pool-more">
        <summary>{picked ? `${t("pool.reviews")}: ${picked.label}` : t("pool.reviews")}</summary>
        <div className="pool-list">{more.map((item) => row(item.source.kind, item === picked, item.label, item.note, set(item.source)))}</div>
      </details>
      <details className="pool-more">
        <summary>{value.topic ? `${t("pool.step2")}: ${topicLabel(value.topic)}` : t("pool.step2")}</summary>
        <div className="pool-topics">
          <button type="button" className={value.topic === null ? "chip on" : "chip"} aria-pressed={value.topic === null} onClick={() => onChange({ ...value, topic: null })}>
            {t("pool.noFilter")}
          </button>
          {topics.filter((topic) => topic !== VOCABULARY_SUPPLEMENT_TAG).slice(0, maxTopics).map((topic) => (
            <button key={topic} type="button" className={value.topic === topic ? "chip on" : "chip"} aria-pressed={value.topic === topic} onClick={() => onChange({ ...value, topic })}>
              {topicLabel(topic)}
            </button>
          ))}
        </div>
      </details>
      <span className="stat-note" role="status">{poolSize > 0 ? t("pool.size", { n: poolSize }) : t("pool.empty")}</span>
    </div>
  );
}
