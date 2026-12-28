import { useState } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "@/i18n";
import { useCurriculum } from "@/curriculum/CurriculumProvider";
import { ContinueCourse } from "@/curriculum/components/ContinueCourse";
import { CourseModule } from "@/curriculum/components/CourseModule";
import { CourseProgress } from "@/curriculum/components/CourseProgress";
import { CourseStates } from "@/curriculum/components/CourseStates";
import { LevelSelector } from "@/curriculum/components/LevelSelector";
import type { CefrLevelId } from "@/curriculum/types";

/** Strona kursu (CourseOverview): poziom, postęp i moduły jako akordeon. */
export function CoursePage() {
  const { t } = useI18n();
  const { status, outline, levelView, completed } = useCurriculum();
  // Domyślnie poziom, na którym faktycznie jesteś (pierwszy z nieukończoną lekcją).
  const [picked, setPicked] = useState<CefrLevelId | null>(null);
  const currentLevel = outline?.levels.find((level) => levelView(level.id)?.current)?.id ?? "A1";
  const levelId = picked ?? currentLevel;
  const setLevelId = setPicked;
  // Ręcznie przełączone moduły; domyślnie otwarty jest tylko bieżący.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const view = status === "ready" ? levelView(levelId) : null;
  const currentModuleId = view?.current?.module.module.id;

  return (
    <div className="page page-wide course-page">
      <header className="page-head">
        <h1>{t("curriculum.title")}</h1>
        <p className="lede">{t("curriculum.subtitle")}</p>
      </header>

      <CourseStates />

      {status === "ready" && completed.size === 0 && (
        <p className="placement-cta">
          <span>{t("placement.homeHint")}</span>
          <Link className="text-link" to="/test-poziomujacy">{t("placement.railCta")}</Link>
        </p>
      )}

      {outline && (
        <LevelSelector levels={outline.levels} selected={levelId} onSelect={setLevelId} />
      )}

      {view && (
        <div className="course-layout">
          <section className="course-main" aria-labelledby="modules-title">
            <h2 id="modules-title" className="sr-only">
              {t("curriculum.modules")}
            </h2>
            <ol className="course-modules">
              {view.modules.map((moduleView) => {
                const id = moduleView.module.id;
                const open = toggled[id] ?? id === currentModuleId;
                return (
                  <CourseModule
                    key={id}
                    view={moduleView}
                    open={open}
                    onToggle={() => setToggled((prev) => ({ ...prev, [id]: !open }))}
                  />
                );
              })}
            </ol>
          </section>

          <aside className="course-rail">
            <ContinueCourse view={view} variant="rail" />
            <div className="surface course-rail-progress">
              <CourseProgress view={view} />
            </div>
            {/* Test poziomujący — zawsze pod ręką; przed pierwszą lekcją jako zachęta, potem jako „przeskocz dalej”. */}
            <div className="surface placement-rail">
                            <p>{t(completed.size ? "placement.railTextProgress" : "placement.railText")}</p>
              <Link className="btn-ghost" to="/test-poziomujacy">
                {t("placement.railCta")}
              </Link>
            </div>
            <p className="meta course-rail-note">{t("curriculum.trainingNote")}</p>
          </aside>
        </div>
      )}
    </div>
  );
}
