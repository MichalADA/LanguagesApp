/** Postęp kursu na koncie: kolejka ukończeń, jednorazowe scalenie, wznawianie lekcji między urządzeniami. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
if (!globalThis.crypto?.getRandomValues) globalThis.crypto = (await import('node:crypto')).webcrypto;
let storage = new Map();
globalThis.localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) };

/** Osobny egzemplarz modułów = osobne urządzenie (stan w pamięci nie może przeciekać). */
function loadModules() {
  const cache = new Map();
  const load = (file) => {
    if (cache.has(file)) return cache.get(file);
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
    const exports = {};
    cache.set(file, exports);
    const req = (id) => {
      // Treść lekcji nie jest tu potrzebna.
      if (id.startsWith('./data/')) return {};
      if (!id.startsWith('.') && !id.startsWith('@/')) return require(id);
      const base = id.startsWith('@/') ? join(SRC, id.slice(2)) : resolve(dirname(file), id);
      return load([`${base}.ts`, `${base}.tsx`].find(existsSync));
    };
    new Function('require', 'exports', outputText)(req, exports);
    return exports;
  };
  const src = (name) => load(join(SRC, 'curriculum', name));
  return { repo: src('repository.ts'), session: src('session.ts'), sync: src('sessionSync.ts') };
}

/** Backend w pamięci — te same reguły co backend/src/curriculum (sprawdzone tam na Postgresie). */
function createServer() {
  const s = { online: true, loseResponse: false, reject: null, calls: [], events: new Set(), lessons: new Map(), sessions: new Map() };
  const list = () => ({ lessons: [...s.lessons].map(([lessonId, l]) => ({ lessonId, ...l })) });
  const handle = (path, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    const id = path.match(/lessons\/([^/]+)\//)?.[1];
    if (path.endsWith('/merge')) {
      for (const lessonId of body.lessonIds) if (!s.lessons.has(lessonId)) s.lessons.set(lessonId, { attempts: 0, bestScore: null });
      return list();
    }
    if (path.endsWith('/complete')) {
      if (s.events.has(body.eventId)) return { duplicate: true };
      s.events.add(body.eventId);
      const old = s.lessons.get(id) ?? { attempts: 0, bestScore: null };
      s.lessons.set(id, { attempts: old.attempts + 1, bestScore: Math.max(old.bestScore ?? 0, body.score ?? 0) });
      return { duplicate: false };
    }
    if (path.includes('/session')) {
      const existing = s.sessions.get(id) ?? null;
      if (!body) return { session: existing };
      const savedAt = Math.min(body.savedAt, Date.now());
      if (existing && existing.savedAt > savedAt) return { applied: false, session: existing };
      s.sessions.set(id, { savedAt, state: body.state });
      return { applied: true, session: s.sessions.get(id) };
    }
    return list();
  };
  s.request = async (path, init) => {
    s.calls.push(`${init?.method ?? 'GET'} ${path}`);
    if (!s.online) throw Object.assign(new Error('NETWORK'), { code: 'NETWORK' });
    if (s.reject?.(path)) throw Object.assign(new Error('rejected'), { status: 400 });
    const result = handle(path, init);
    if (s.loseResponse) throw Object.assign(new Error('NETWORK'), { code: 'NETWORK' });
    return structuredClone(result);
  };
  return s;
}
function device(server) {
  const store = new Map();
  const modules = loadModules();
  const scope = { owner: 'u1', courseId: 'pl-hr', request: server.request };
  return { ...modules, store, scope, use: () => { storage = store; } };
}

const LEGACY = 'lexodromia.curriculum.v1.u1.pl-hr';
const LESSON = 'a1-01-02';
const steps = [
  { id: 'intro', type: 'intro' },
  ...['c1', 'c2', 'c3', 'c4'].map((id) => ({ id, type: 'choice', options: [], correctIndex: 0 })),
  { id: 'summary', type: 'summary' },
];
const answers = (n) => Object.fromEntries(steps.slice(1, n + 1).map((s) => [s.id, { correct: 1, total: 1 }]));
/** Uczeń robi `n` ćwiczeń — jak LessonPage: zapis lokalny → kolejka. */
function play(dev, n) {
  const key = dev.session.sessionKey('u1', 'pl-hr', LESSON);
  const saved = dev.session.saveLessonSession(key, steps, n + 1, answers(n));
  if (saved) dev.sync.queueLessonSession(dev.scope, LESSON, saved);
  return saved;
}
function finish(dev) {
  const cleared = dev.session.clearLessonSession(dev.session.sessionKey('u1', 'pl-hr', LESSON));
  if (cleared !== null) dev.sync.queueLessonSession(dev.scope, LESSON, { cleared });
}
const open = async (dev) => {
  await dev.sync.prepareLessonSession(dev.scope, LESSON, 'intro');
  return dev.session.restoreLessonSession(dev.session.sessionKey('u1', 'pl-hr', LESSON), steps)?.index ?? 0;
};
const sleep = (ms = 3) => new Promise((r) => setTimeout(r, ms));

let server;
beforeEach(() => { server = createServer(); storage = new Map(); });

test('gość: tylko localStorage, bez backendu i bez kolejki', async () => {
  const { repo } = loadModules();
  const scope = { owner: 'guest', courseId: 'pl-hr' };
  assert.equal(await repo.fetchCompletedLessons(scope), null, 'brak zapisu = seed');
  await repo.saveLessonCompletion(scope, 'a1-01-01', 90);
  await repo.saveMarkedLessons(scope, ['a1-01-01', 'a1-01-02']);
  assert.deepEqual(await repo.fetchCompletedLessons(scope), ['a1-01-01', 'a1-01-02']);
  assert.deepEqual([...storage.keys()], ['lexodromia.curriculum.v1.guest.pl-hr'], 'ten sam klucz i format co wcześniej');
});

test('kolejka: ukończenie offline przetrwa, ponowienie niesie ten sam eventId i liczy się raz', async () => {
  const a = device(server);
  a.use();
  await a.repo.fetchCompletedLessons(a.scope);
  server.online = false;
  await a.repo.saveLessonCompletion(a.scope, 'a1-01-01', 80);
  assert.equal(a.repo.readCompletionOutbox(a.scope).length, 1);
  assert.deepEqual(await a.repo.fetchCompletedLessons(a.scope), ['a1-01-01'], 'offline widać kopię lokalną');
  // Backend zapisał, ale odpowiedź zginęła.
  Object.assign(server, { online: true, loseResponse: true });
  await a.repo.fetchCompletedLessons(a.scope);
  assert.equal(server.lessons.get('a1-01-01').attempts, 1);
  assert.equal(a.repo.readCompletionOutbox(a.scope).length, 1, 'bez potwierdzenia wpis zostaje');
  server.loseResponse = false;
  assert.deepEqual(await a.repo.fetchCompletedLessons(a.scope), ['a1-01-01']);
  assert.deepEqual(server.lessons.get('a1-01-01'), { attempts: 1, bestScore: 80 });
  assert.equal(a.repo.readCompletionOutbox(a.scope).length, 0);
  // Powtórka zaliczonej lekcji to nowe podejście.
  await a.repo.saveLessonCompletion(a.scope, 'a1-01-01', 95);
  assert.deepEqual(server.lessons.get('a1-01-01'), { attempts: 2, bestScore: 95 });
});

test('kolejka: wpis odrzucony na stałe nie blokuje następnych i nie ginie', async () => {
  const a = device(server);
  a.use();
  server.reject = (path) => path.includes('/bad/');
  await a.repo.saveLessonCompletion(a.scope, 'bad', 80);
  await a.repo.saveLessonCompletion(a.scope, 'a1-01-01', 80);
  assert.ok(server.lessons.has('a1-01-01'));
  assert.deepEqual(a.repo.readCompletionOutbox(a.scope).map((e) => e.lessonId), ['bad']);
});

test('nowe urządzenie: postęp z konta; bez sieci i bez kopii — błąd zamiast kursu od zera', async () => {
  const a = device(server);
  a.use();
  await a.repo.saveLessonCompletion(a.scope, 'a1-01-01', 80);
  const b = device(server);
  b.use();
  server.online = false;
  await assert.rejects(b.repo.fetchCompletedLessons(b.scope));
  server.online = true;
  assert.deepEqual(await b.repo.fetchCompletedLessons(b.scope), ['a1-01-01']);
});

test('pierwsze logowanie: lokalne ukończenia scalają się z kontem raz, bez XP', async () => {
  server.lessons.set('a1-01-01', { attempts: 3, bestScore: 90 });
  server.lessons.set('a1-01-05', { attempts: 1, bestScore: 70 });
  const a = device(server);
  a.use();
  storage.set(LEGACY, JSON.stringify({ completed: ['a1-01-01', 'a1-01-02', 'zły id!', 7] }));
  // Nieudane scalenie: nic nie znika, spróbujemy ponownie.
  server.online = false;
  assert.ok((await a.repo.fetchCompletedLessons(a.scope)).includes('a1-01-02'));
  server.online = true;
  const completed = await a.repo.fetchCompletedLessons(a.scope);
  assert.deepEqual(completed.sort(), ['a1-01-01', 'a1-01-02', 'a1-01-05']);
  assert.deepEqual(server.lessons.get('a1-01-01'), { attempts: 3, bestScore: 90 }, 'istniejący wiersz bez zmian');
  assert.deepEqual(server.lessons.get('a1-01-02'), { attempts: 0, bestScore: null });
  await a.repo.fetchCompletedLessons(a.scope);
  assert.equal(server.calls.filter((c) => c.endsWith('/merge')).length, 2, 'jedna nieudana i jedna udana próba');
  assert.ok(server.calls.every((c) => !c.includes('/me/xp')));
});

test('scalenie dotyczy tylko zalogowanego profilu', async () => {
  const a = device(server);
  a.use();
  storage.set('lexodromia.curriculum.v1.guest.pl-hr', JSON.stringify({ completed: ['a1-01-01'] }));
  storage.set('lexodromia.curriculum.v1.u2.pl-hr', JSON.stringify({ completed: ['a1-01-02'] }));
  assert.deepEqual(await a.repo.fetchCompletedLessons(a.scope), []);
  assert.equal(server.lessons.size, 0);
});

test('test poziomujący: jeden zbiorczy zapis, bez liczenia podejść', async () => {
  const a = device(server);
  a.use();
  await a.repo.saveMarkedLessons(a.scope, ['a1-01-01', 'a1-01-02']);
  assert.deepEqual(server.calls, ['POST /me/curriculum/merge']);
  assert.equal(server.lessons.get('a1-01-02').attempts, 0);
});

test('wznawianie: drugie urządzenie otwiera lekcję tam, gdzie skończyło pierwsze', async () => {
  const [a, b] = [device(server), device(server)];
  a.use();
  assert.equal(await open(a), 0);
  play(a, 2);
  await a.sync.flushLessonSessions(a.scope);
  assert.deepEqual(a.sync.readSessionOutbox(a.scope), {});
  await sleep();
  b.use();
  assert.equal(await open(b), 3);
  assert.equal(play(b, 2), null, 'samo otwarcie nie tworzy „nowszego” zapisu');
  play(b, 3);
  await b.sync.flushLessonSessions(b.scope);
  await sleep();
  a.use();
  assert.equal(await open(a), 4, 'nowszy stan z konta zastępuje starszy lokalny');
});

test('wznawianie: starszy zapis z kolejki nie nadpisuje nowszego ani nie wskrzesza zaliczonej lekcji', async () => {
  const [a, b] = [device(server), device(server)];
  a.use();
  await open(a);
  play(a, 1); // zostaje w kolejce — nie zdążył się wysłać
  await sleep();
  b.use();
  await open(b);
  play(b, 3);
  await b.sync.flushLessonSessions(b.scope);
  a.use();
  await a.sync.flushLessonSessions(a.scope);
  assert.equal(Object.keys(server.sessions.get(LESSON).state.results).length, 3);
  // Kolejna czynność na A jest już naprawdę nowsza.
  await sleep();
  b.use();
  finish(b);
  await b.sync.flushLessonSessions(b.scope);
  a.use();
  assert.equal(await open(a), 0, 'zaliczona gdzie indziej — lokalny stary stan znika');
  assert.equal(server.sessions.get(LESSON).state, null);
});

test('wznawianie: lekcja otwarta bez sieci nie zastępuje stanu konta z większym postępem', async () => {
  const [a, b] = [device(server), device(server)];
  a.use();
  await open(a);
  play(a, 3);
  await a.sync.flushLessonSessions(a.scope);
  await sleep();
  b.use();
  server.online = false;
  assert.equal(await open(b), 0);
  play(b, 1);
  server.online = true;
  await b.sync.flushLessonSessions(b.scope);
  assert.equal(Object.keys(server.sessions.get(LESSON).state.results).length, 3);
  assert.equal(await open(b), 4, 'przy ponownym otwarciu wraca dalszy stan');
  // Gdy praca offline zajdzie dalej niż konto — wygrywa.
  server.online = false;
  await open(b);
  await sleep();
  play(b, 4);
  server.online = true;
  await b.sync.flushLessonSessions(b.scope);
  assert.equal(Object.keys(server.sessions.get(LESSON).state.results).length, 4);
});

test('wznawianie: zapis sprzed synchronizacji trafia na konto przy otwarciu lekcji', async () => {
  const a = device(server);
  a.use();
  a.session.saveLessonSession(a.session.sessionKey('u1', 'pl-hr', LESSON), steps, 3, answers(2));
  assert.equal(await open(a), 3);
  await a.sync.flushLessonSessions(a.scope);
  assert.equal(server.sessions.get(LESSON).state.stepId, 'c3');
});

test('wznawianie: rozjechane zegary urządzeń nie blokują zapisów', async (t) => {
  const real = Date.now;
  t.after(() => { Date.now = real; });
  const at = (offset, fn) => { Date.now = () => real() + offset; try { return fn(); } finally { Date.now = real; } };
  const [fast, slow] = [device(server), device(server)];
  fast.use();
  await open(fast);
  at(3_600_000, () => play(fast, 1)); // godzina do przodu
  await fast.sync.flushLessonSessions(fast.scope);
  await sleep();
  slow.use();
  assert.equal(await open(slow), 2);
  at(-3_600_000, () => play(slow, 2)); // godzina do tyłu
  await slow.sync.flushLessonSessions(slow.scope);
  assert.equal(server.sessions.get(LESSON).state.stepId, 'c3');
  fast.use();
  assert.equal(await open(fast), 3, 'spieszący się zegar nie udaje nowszego stanu');
});
