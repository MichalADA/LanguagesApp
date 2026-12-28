/**
 * Motyw: jasny, ciemny albo jak w systemie (domyślnie). Kolory są w styles.css jako tokeny;
 * tutaj tylko atrybut data-theme na <html>. Ten sam wybór przed pierwszym rysowaniem strony
 * robi krótki skrypt w index.html (żeby ciemny motyw nie mignął na jasno).
 */
export type ThemeChoice = "system" | "light" | "dark";
export const THEME_CHOICES: readonly ThemeChoice[] = ["system", "light", "dark"];

const KEY = "lexodromia.theme";
/** Kolor paska przeglądarki na telefonie = tło strony. */
const BAR = { light: "#e6e5df", dark: "#17201d" } as const;

export function resolveTheme(choice: ThemeChoice, systemDark: boolean): "light" | "dark" {
  return choice === "system" ? (systemDark ? "dark" : "light") : choice;
}

export function readTheme(): ThemeChoice {
  try {
    const raw = localStorage.getItem(KEY);
    return raw === "light" || raw === "dark" ? raw : "system";
  } catch {
    return "system";
  }
}

const systemDark = () => window.matchMedia("(prefers-color-scheme: dark)");

function apply(choice: ThemeChoice): void {
  const theme = resolveTheme(choice, systemDark().matches);
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BAR[theme]);
}

export function setTheme(choice: ThemeChoice): void {
  try {
    if (choice === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // Brak storage — wybór działa do odświeżenia strony.
  }
  apply(choice);
}

/** Przy starcie: ustawia motyw i podąża za systemem oraz za zmianą w innej karcie. */
export function initTheme(): void {
  apply(readTheme());
  systemDark().addEventListener("change", () => apply(readTheme()));
  window.addEventListener("storage", (event) => {
    if (event.key === KEY || event.key === null) apply(readTheme());
  });
}
