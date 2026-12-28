import type { AuthenticatedRequest } from "@/auth/AuthContext";
import { createEventId } from "@/utils/eventId";
import type { CourseOutline, GeneratedLesson, LessonContent, LessonMaterial } from "./types";
import { PL_HR_OUTLINE } from "./data/a1";
import { HR_A1_LESSONS } from "./data/hr-a1/lessons";
import { HR_A2_LESSONS } from "./data/hr-a2/lessons";
import { HR_B1_LESSONS } from "./data/hr-b1/lessons";

/**
 * Warstwa dostępu do danych kursu. Treść (outline, lekcje) jest w paczce aplikacji;
 * ukończone lekcje: gość → localStorage, konto → backend (niżej).
 *
 * Przeniesienie treści do backendu backendu = podmiana ciał tych funkcji, np.:
 *   fetchCourseOutline  → GET /curriculum/:courseId                  (CourseOutline)
 *   fetchLessonContent  → GET /curriculum/lessons/:lessonId           (LessonContent)
 *   fetchLessonMaterial → GET /curriculum/lessons/:lessonId/material  (LessonMaterial z CSV)
 * Funkcje są już asynchroniczne, więc komponenty mają stany ładowania
 * i błędu i nie wymagają zmian.
 */

const OUTLINES: Record<string, CourseOutline> = {
  "pl-hr": PL_HR_OUTLINE,
};

/** Każda lekcja to osobny chunk — ładujemy tylko tę, którą użytkownik otwiera. */
const LESSON_LOADERS: Record<string, () => Promise<GeneratedLesson>> = {
  ...HR_A1_LESSONS,
  ...HR_A2_LESSONS,
  ...HR_B1_LESSONS,
};

export async function fetchCourseOutline(courseId: string): Promise<CourseOutline | null> {
  return OUTLINES[courseId] ?? null;
}

export async function fetchLessonContent(lessonId: string): Promise<LessonContent | null> {
  const load = LESSON_LOADERS[lessonId];
  return load ? (await load()).content : null;
}

/** Pełny materiał z CSV (słowa, zdania, blueprinty, źródła) — nie jest potrzebny playerowi. */
export async function fetchLessonMaterial(lessonId: string): Promise<LessonMaterial | null> {
  const load = LESSON_LOADERS[lessonId];
  return load ? (await load()).material : null;
}

/* ---------- Postęp: ukończone lekcje, per profil i kurs ----------
 *
 * Gość: tylko localStorage. Konto: źródłem prawdy jest backend (/me/curriculum), a lokalna lista
 * to kopia na wypadek braku sieci. Ukończenie trafia najpierw do kolejki z eventId; ponowienie
 * wysyła ten sam eventId, więc backend nie policzy go dwa razy (wzorzec z xp/repository.ts).
 * XP przyznaje wyłącznie xp/repository.ts — scalanie i ponowienia go nie dotykają.
 */

const PROGRESS_KEY = "lexodromia.curriculum.v1";
const LESSON_ID = /^[a-z0-9][a-z0-9:._-]{0,119}$/i;

export interface ProgressScope {
  owner: string;
  courseId: string;
  /** Obecne dla zalogowanych. */
  request?: AuthenticatedRequest;
}

export type PendingCompletion =
  /** Zaliczona lekcja (score: wynik w %, brak dla lekcji bez ćwiczeń). */
  | { kind: "complete"; eventId: string; lessonId: string; score?: number }
  /** Lekcje zaliczone bez podejścia (test poziomujący). */
  | { kind: "merge"; eventId: string; lessonIds: string[] };

type Owned = Pick<ProgressScope, "owner" | "courseId">;
const localKey = ({ owner, courseId }: Owned) => `${PROGRESS_KEY}.${owner}.${courseId}`;
const outboxKey = ({ owner, courseId }: Owned) => `${PROGRESS_KEY}.outbox.${owner}.${courseId}`;
const mergedKey = ({ owner, courseId }: Owned) => `${PROGRESS_KEY}.merged.${owner}.${courseId}`;

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Brak dostępu do storage (tryb prywatny) — postęp zostaje w pamięci sesji.
  }
}

const union = (...lists: (readonly string[])[]) => [...new Set(lists.flat())];

function readLocal(scope: Owned): string[] | null {
  const value = read(localKey(scope)) as { completed?: unknown } | null;
  return Array.isArray(value?.completed) ? value.completed.filter((id): id is string => typeof id === "string") : null;
}
const writeLocal = (scope: Owned, completed: string[]) => write(localKey(scope), { completed });

export function readCompletionOutbox(scope: Owned): PendingCompletion[] {
  const value = read(outboxKey(scope));
  return Array.isArray(value)
    ? value.filter(
        (e): e is PendingCompletion =>
          typeof e?.eventId === "string" && ((e.kind === "complete" && typeof e.lessonId === "string") || (e.kind === "merge" && Array.isArray(e.lessonIds))),
      )
    : [];
}

const post = <T>(request: AuthenticatedRequest, path: string, body: unknown) =>
  request<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

interface AccountProgress {
  lessons: { lessonId: string }[];
}
const mergeLessons = (request: AuthenticatedRequest, courseId: string, lessonIds: string[]) =>
  post<AccountProgress>(request, "/me/curriculum/merge", { course: courseId, lessonIds });

/** Wysyła kolejkę; wpis znika dopiero po potwierdzeniu. Nie rzuca — reszta czeka na następną okazję. */
async function flush(scope: ProgressScope, request: AuthenticatedRequest): Promise<void> {
  const { courseId } = scope;
  for (const e of readCompletionOutbox(scope)) {
    try {
      if (e.kind === "merge") await mergeLessons(request, courseId, e.lessonIds);
      else await post(request, `/me/curriculum/lessons/${encodeURIComponent(e.lessonId)}/complete`, { course: courseId, eventId: e.eventId, score: e.score });
      write(outboxKey(scope), readCompletionOutbox(scope).filter((x) => x.eventId !== e.eventId));
    } catch (error) {
      // Wpis odrzucony na stałe (400/404) zostaje, ale nie blokuje następnych; przy innych błędach przerywamy.
      const status = (error as { status?: number }).status;
      if (status !== 400 && status !== 404) return;
    }
  }
}

/**
 * Ukończone lekcje; null = profil nie ma jeszcze zapisu (obowiązuje seed z danych).
 * Konto: dosyła kolejkę, raz scala listę sprzed synchronizacji i pobiera stan z backendu.
 * Bez sieci zwraca kopię lokalną; gdy i jej nie ma — rzuca (lepszy błąd niż kurs „od zera”).
 */
export async function fetchCompletedLessons(scope: ProgressScope): Promise<string[] | null> {
  const { courseId, request } = scope;
  if (!request) return readLocal(scope);
  await flush(scope, request);
  const pending = () => readCompletionOutbox(scope).flatMap((e) => (e.kind === "merge" ? e.lessonIds : [e.lessonId]));

  let merged = read(mergedKey(scope)) === true;
  if (!merged) {
    const local = (readLocal(scope) ?? []).filter((id) => LESSON_ID.test(id));
    try {
      if (local.length) await mergeLessons(request, courseId, local);
      write(mergedKey(scope), true);
      merged = true;
    } catch {
      // Spróbujemy przy następnym wczytaniu; do tego czasu lokalna lista jest doliczana do widoku.
    }
  }
  try {
    const account = await request<AccountProgress>(`/me/curriculum?course=${encodeURIComponent(courseId)}`);
    const completed = union(account.lessons.map((l) => l.lessonId), pending(), merged ? [] : readLocal(scope) ?? []);
    writeLocal(scope, completed);
    return completed;
  } catch (error) {
    const local = readLocal(scope);
    if (!local && !pending().length) throw error;
    return union(local ?? [], pending());
  }
}

async function record(scope: ProgressScope, lessonIds: string[], entry: PendingCompletion): Promise<void> {
  writeLocal(scope, union(readLocal(scope) ?? [], lessonIds));
  if (!scope.request) return;
  // Najpierw kolejka (przetrwa odświeżenie), potem wysyłka.
  write(outboxKey(scope), [...readCompletionOutbox(scope), entry]);
  await flush(scope, scope.request);
}

/** Zaliczona lekcja — także ponownie (konto liczy podejścia i najlepszy wynik). */
export const saveLessonCompletion = (scope: ProgressScope, lessonId: string, score?: number): Promise<void> =>
  record(scope, [lessonId], { kind: "complete", eventId: createEventId(), lessonId, score });

/** Lekcje uznane za ukończone bez podejścia (test poziomujący). */
export const saveMarkedLessons = (scope: ProgressScope, lessonIds: string[]): Promise<void> =>
  record(scope, lessonIds, { kind: "merge", eventId: createEventId(), lessonIds });
