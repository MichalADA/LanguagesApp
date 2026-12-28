import { Link } from "react-router-dom";
import { useT } from "@/i18n";
import { grammarHref, grammarSheetFor, listeningSuggestion } from "./suggestions";

interface Props {
  level: string;
  module?: number;
  lessonNumber?: number;
  /** Nagłówek sekcji — po lekcji „Utrwal lekcję”, na stronie głównej „Poćwicz też”. */
  title: string;
  className?: string;
}

/** Dwa wiersze cennika: słuchanie i gramatyka dopasowane do miejsca w kursie. */
export function PracticeSuggestions({ level, module, lessonNumber = 0, title, className }: Props) {
  const t = useT();
  const listening = listeningSuggestion(level, lessonNumber);
  const sheet = grammarSheetFor(level, module, lessonNumber);
  return (
    <section className={["practice-suggest", className].filter(Boolean).join(" ")} aria-label={title}>
      <h2>{title}</h2>
      <ul className="menu">
        <li>
          <Link className="menu-row" to={listening.href}>
            <span className="menu-name">{t(`practice.listeningKind.${listening.kind}`)}</span>
            <span className="menu-side">{listening.level}</span>
            <span className="menu-note">{t(`practice.listeningHint.${listening.kind}`)}</span>
          </Link>
        </li>
        <li>
          <Link className="menu-row" to={grammarHref(sheet)}>
            <span className="menu-name">{sheet?.title ?? t("practice.grammarAll")}</span>
            {sheet && <span className="menu-side">{sheet.level}</span>}
            <span className="menu-note">{t("practice.grammarHint")}</span>
          </Link>
        </li>
      </ul>
    </section>
  );
}
