import { isScored, isValidResult, type StepResult } from "./grading";
import type { LessonStep } from "./types";

/**
 * Wznawianie lekcji po odświeżeniu: bieżący krok i wyniki ćwiczeń, osobno dla
 * każdego profilu (id użytkownika albo „guest”), kursu i lekcji.
 *
 * Odczyt jest ostrożny — zapis to dane z localStorage, które mogły się zestarzeć
 * (nowa wersja lekcji) albo zostać zmienione:
 * - wyniki zostają tylko dla kroków, które nadal istnieją i mają ten sam typ i liczbę pytań,
 * - wznawiamy najpóźniej na pierwszym ćwiczeniu bez wyniku — nie da się „przeskoczyć”
 *   do podsumowania, omijając zadania,
 * - nieczytelny zapis = start od początku.
 *
 * Dla zalogowanych ten zapis jest synchronizowany z kontem — zob. sessionSync.ts.
 */

const SESSION_KEY = "lexodromia.curriculum.session.v1";

export interface SavedLessonSession {
  v: 1;
  /** Podpis struktury lekcji (id i typy kroków) z chwili zapisu. */
  signature: string;
  stepId: string;
  results: Record<string, StepResult>;
  /** Ostatnia czynność ucznia w lekcji (samo otwarcie lekcji go nie zmienia). */
  savedAt: number;
}

export interface RestoredLessonSession {
  index: number;
  results: Record<string, StepResult>;
  /** Lekcja zmieniła się od zapisu — część postępu mogła przepaść. */
  changed: boolean;
  /** Zapis pochodzi z podsumowania (koniec lekcji). */
  finished: boolean;
}

export const sessionKey = (owner: string, courseId: string, lessonId: string) => `${SESSION_KEY}.${owner}.${courseId}.${lessonId}`;

export function lessonSignature(steps: readonly LessonStep[]): string {
  const text = steps.map((step) => `${step.id}:${step.type}`).join("|");
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  return `${steps.length}-${hash.toString(36)}`;
}

/** Najnowszy czas zapisu znany z konta — kolejne zapisy muszą być późniejsze, nawet gdy zegar się spóźnia. */
const floors = new Map<string, number>();
export function raiseSessionFloor(key: string, savedAt: number): void {
  floors.set(key, Math.max(floors.get(key) ?? 0, savedAt));
}

export function readSavedSession(key: string): SavedLessonSession | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null") as SavedLessonSession | null;
    return saved?.v === 1 && typeof saved.stepId === "string" && typeof saved.savedAt === "number" ? saved : null;
  } catch {
    return null;
  }
}

export function writeSavedSession(key: string, value: SavedLessonSession): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Brak storage — lekcja działa, tylko bez wznawiania.
  }
}

const nextSavedAt = (key: string, previous = 0) => Math.max(Date.now(), previous + 1, (floors.get(key) ?? 0) + 1);

function sameResults(a: Record<string, StepResult>, b: Record<string, StepResult>): boolean {
  const ids = Object.keys(a ?? {});
  return (
    ids.length === Object.keys(b ?? {}).length &&
    ids.every((id) => b[id] && a[id].correct === b[id].correct && a[id].total === b[id].total && (a[id].fixed ?? 0) === (b[id].fixed ?? 0))
  );
}

/** Zwraca null, gdy nie ma czego wznawiać (brak zapisu, zapis pusty albo nieczytelny). */
export function restoreLessonSession(key: string, steps: readonly LessonStep[]): RestoredLessonSession | null {
  let saved: Partial<SavedLessonSession> | null = null;
  try {
    const raw = localStorage.getItem(key);
    saved = raw ? (JSON.parse(raw) as Partial<SavedLessonSession>) : null;
  } catch {
    saved = null;
  }
  if (!saved || saved.v !== 1 || typeof saved.stepId !== "string") return null;

  const results: Record<string, StepResult> = {};
  const raw = saved.results && typeof saved.results === "object" ? saved.results : {};
  for (const step of steps) {
    const result = (raw as Record<string, unknown>)[step.id];
    if (isValidResult(step, result)) results[step.id] = { correct: result.correct, total: result.total, ...(result.fixed ? { fixed: result.fixed } : {}) };
  }

  const savedIndex = steps.findIndex((step) => step.id === saved!.stepId);
  const firstOpen = steps.findIndex((step) => isScored(step) && !results[step.id]);
  let index = savedIndex < 0 ? 0 : savedIndex;
  if (firstOpen >= 0) index = Math.min(index, firstOpen);
  const changed = saved.signature !== lessonSignature(steps) || savedIndex < 0;
  const finished = savedIndex === steps.length - 1;
  if (index === 0 && !Object.keys(results).length && !finished) return null;
  return { index, results, changed, finished };
}

/** Zapisuje stan lekcji; zwraca nowy zapis albo null, gdy nic się nie zmieniło (np. samo otwarcie lekcji). */
export function saveLessonSession(key: string, steps: readonly LessonStep[], index: number, results: Record<string, StepResult>): SavedLessonSession | null {
  const step = steps[index];
  if (!step) return null;
  // Początek bez odpowiedzi — nie ma czego wznawiać.
  if (index === 0 && !Object.keys(results).length) {
    clearLessonSession(key);
    return null;
  }
  const signature = lessonSignature(steps);
  const previous = readSavedSession(key);
  if (previous && previous.signature === signature && previous.stepId === step.id && sameResults(previous.results, results)) return null;
  const value: SavedLessonSession = { v: 1, signature, stepId: step.id, results, savedAt: nextSavedAt(key, previous?.savedAt) };
  writeSavedSession(key, value);
  return value;
}

/** Usuwa zapis; zwraca czas wyczyszczenia albo null, gdy nie było czego usuwać. */
export function clearLessonSession(key: string): number | null {
  try {
    if (localStorage.getItem(key) === null) return null;
    const at = nextSavedAt(key, readSavedSession(key)?.savedAt);
    localStorage.removeItem(key);
    return at;
  } catch {
    return null;
  }
}
