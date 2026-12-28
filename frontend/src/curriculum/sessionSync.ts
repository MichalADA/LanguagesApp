import type { AuthenticatedRequest } from "@/auth/AuthContext";
import { raiseSessionFloor, readSavedSession, sessionKey, writeSavedSession, clearLessonSession, type SavedLessonSession } from "./session";

/**
 * Wznawianie lekcji na koncie (GET/PUT /me/curriculum/lessons/:id/session). Zapis lokalny
 * (session.ts) zostaje podstawą playera; tu tylko synchronizujemy go z kontem:
 * - każda zmiana trafia do kolejki w localStorage (ostatni stan lekcji), potem do backendu,
 * - `savedAt` = ostatnia czynność ucznia; backend odrzuca zapis starszy od swojego,
 * - wyczyszczenie (lekcja zaliczona / od nowa) to też zapis (`state: null`), więc spóźniony
 *   stan z innego urządzenia nie wskrzesi lekcji,
 * - `blind`: lekcję otwarto bez wglądu w stan konta (brak sieci). Taki zapis nie zastąpi
 *   stanu konta, w którym jest więcej rozwiązanych ćwiczeń.
 */
const OUTBOX_KEY = "lexodromia.curriculum.session.outbox.v1";
const OPEN_TIMEOUT_MS = 4000;

type SessionState = Pick<SavedLessonSession, "signature" | "stepId" | "results">;
interface AccountSession {
  savedAt: number;
  state: SessionState | null;
}
interface OutboxEntry extends AccountSession {
  blind?: boolean;
}
export interface SessionScope {
  owner: string;
  courseId: string;
  request: AuthenticatedRequest;
}

const outboxKey = ({ owner, courseId }: SessionScope) => `${OUTBOX_KEY}.${owner}.${courseId}`;
const path = (lessonId: string) => `/me/curriculum/lessons/${encodeURIComponent(lessonId)}/session`;
const blindSessions = new Set<string>();

export function readSessionOutbox(scope: SessionScope): Record<string, OutboxEntry> {
  try {
    const value = JSON.parse(localStorage.getItem(outboxKey(scope)) ?? "{}") as Record<string, OutboxEntry>;
    return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([, entry]) => typeof entry?.savedAt === "number")) : {};
  } catch {
    return {};
  }
}

function setEntry(scope: SessionScope, lessonId: string, entry: OutboxEntry | null): void {
  const outbox = readSessionOutbox(scope);
  if (entry) outbox[lessonId] = entry;
  else delete outbox[lessonId];
  try {
    if (Object.keys(outbox).length) localStorage.setItem(outboxKey(scope), JSON.stringify(outbox));
    else localStorage.removeItem(outboxKey(scope));
  } catch {
    // Brak storage — lekcja działa, tylko bez zapisu na koncie.
  }
}

const answered = (state: SessionState | null) => Object.keys(state?.results ?? {}).length;

/** Czy stan konta ma pierwszeństwo przed lokalnym. */
function accountWins(account: AccountSession, local: OutboxEntry): boolean {
  if (local.blind && local.state && answered(account.state) > answered(local.state)) return true;
  return account.savedAt > local.savedAt;
}

const fetchSession = async (scope: SessionScope, lessonId: string) =>
  (await scope.request<{ session: AccountSession | null }>(`${path(lessonId)}?course=${encodeURIComponent(scope.courseId)}`)).session;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Przed otwarciem lekcji: nowszy z dwóch stanów (konto / to urządzenie) ląduje w zapisie lokalnym. Nie rzuca. */
export async function prepareLessonSession(scope: SessionScope, lessonId: string, firstStepId?: string): Promise<void> {
  const key = sessionKey(scope.owner, scope.courseId, lessonId);
  let account: AccountSession | null;
  try {
    account = await withTimeout(fetchSession(scope, lessonId), OPEN_TIMEOUT_MS);
  } catch {
    blindSessions.add(key);
    return;
  }
  blindSessions.delete(key);
  const pending = readSessionOutbox(scope)[lessonId];
  const saved = readSavedSession(key);
  // Zapis „pierwszy krok, bez odpowiedzi” nic nie znaczy — nie może wygrać z kontem.
  const useful = saved && (answered(saved) > 0 || saved.stepId !== firstStepId) ? saved : null;
  const local: OutboxEntry | null = pending ?? (useful && toEntry(useful));
  if (account) raiseSessionFloor(key, account.savedAt);
  if (account && (!local || accountWins(account, local))) {
    setEntry(scope, lessonId, null);
    if (account.state) writeSavedSession(key, { v: 1, ...account.state, savedAt: account.savedAt });
    else clearLessonSession(key);
  } else if (local) {
    // Lokalny stan jest nowszy (albo sprzed synchronizacji z kontem) — dosyłamy go.
    if (!account || account.savedAt !== local.savedAt) setEntry(scope, lessonId, { savedAt: local.savedAt, state: local.state });
  }
}

const toEntry = ({ savedAt, signature, stepId, results }: SavedLessonSession): OutboxEntry => ({ savedAt, state: { signature, stepId, results } });

/** Zmiana stanu lekcji → kolejka (null = wyczyszczono). Wysyłkę robi `flushLessonSessions`. */
export function queueLessonSession(scope: SessionScope, lessonId: string, change: SavedLessonSession | { cleared: number }): void {
  const key = sessionKey(scope.owner, scope.courseId, lessonId);
  const entry: OutboxEntry = "cleared" in change ? { savedAt: change.cleared, state: null } : toEntry(change);
  setEntry(scope, lessonId, blindSessions.has(key) ? { ...entry, blind: true } : entry);
}

const running = new Map<string, Promise<void>>();

/** Wysyła kolejkę; wywołania dla tego samego kursu idą jedno po drugim. Nie rzuca. */
export function flushLessonSessions(scope: SessionScope): Promise<void> {
  const id = outboxKey(scope);
  const run = (running.get(id) ?? Promise.resolve()).then(() => flush(scope));
  running.set(id, run);
  return run;
}

async function flush(scope: SessionScope): Promise<void> {
  for (const [lessonId, entry] of Object.entries(readSessionOutbox(scope))) {
    const key = sessionKey(scope.owner, scope.courseId, lessonId);
    try {
      if (entry.blind && entry.state) {
        const account = await fetchSession(scope, lessonId);
        // Zostaje w kolejce: ocenimy ponownie po kolejnych odpowiedziach albo przy otwarciu lekcji.
        if (account && accountWins(account, entry)) continue;
      }
      const result = await scope.request<{ applied: boolean; session: AccountSession }>(path(lessonId), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course: scope.courseId, savedAt: entry.savedAt, state: entry.state }),
      });
      raiseSessionFloor(key, result.session.savedAt);
      if (result.applied) {
        blindSessions.delete(key);
        // Spieszący się zegar: backend przyciął czas — przyjmujemy jego wersję, żeby nie udawać nowszych.
        const saved = readSavedSession(key);
        if (saved?.savedAt === entry.savedAt && saved.savedAt !== result.session.savedAt) writeSavedSession(key, { ...saved, savedAt: result.session.savedAt });
      }
      if (readSessionOutbox(scope)[lessonId]?.savedAt === entry.savedAt) setEntry(scope, lessonId, null);
    } catch (error) {
      // 400/404: tego zapisu backend nigdy nie przyjmie. Inne błędy — ponowimy później.
      const status = (error as { status?: number }).status;
      if (status !== 400 && status !== 404) return;
      setEntry(scope, lessonId, null);
    }
  }
}
