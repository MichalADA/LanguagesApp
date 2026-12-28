/** Motyw: wybór, zapamiętanie i kompletność tokenów ciemnej wersji. */
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
async function setup({ systemDark = false, stored = null } = {}) {
  const store = new Map(stored ? [['lexodromia.theme', stored]] : []);
  const media = { matches: systemDark, listeners: [], addEventListener: (_, fn) => media.listeners.push(fn) };
  const root = { dataset: {} };
  const meta = { content: '', setAttribute: (_, v) => { meta.content = v; } };
  const env = {
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    window: { matchMedia: () => media, addEventListener() {} },
    document: { documentElement: root, querySelector: () => meta },
  };
  const { outputText } = ts.transpileModule(await read('../src/theme.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  const exports = {};
  new Function('exports', ...Object.keys(env), outputText)(exports, ...Object.values(env));
  return { theme: exports, store, media, root, meta };
}

test('domyślnie jak w systemie i podąża za jego zmianą', async () => {
  const { theme, media, root } = await setup({ systemDark: true });
  theme.initTheme();
  assert.equal(root.dataset.theme, 'dark');
  media.matches = false;
  media.listeners.forEach((fn) => fn());
  assert.equal(root.dataset.theme, 'light');
});

test('własny wybór jest zapamiętany i ważniejszy od systemu; nieznany zapis = jak w systemie', async () => {
  const { theme, media, root, store, meta } = await setup();
  theme.initTheme();
  theme.setTheme('dark');
  assert.deepEqual([root.dataset.theme, store.get('lexodromia.theme'), theme.readTheme()], ['dark', 'dark', 'dark']);
  assert.notEqual(meta.content, '');
  media.listeners.forEach((fn) => fn());
  assert.equal(root.dataset.theme, 'dark');
  theme.setTheme('system');
  assert.deepEqual([root.dataset.theme, store.size], ['light', 0]);
  assert.equal((await setup({ stored: 'różowy' })).theme.readTheme(), 'system');
});

test('kolor paska przeglądarki zgadza się z tłem w obu motywach, a ciemny podmienia tylko istniejące tokeny', async () => {
  const [css, source, html] = await Promise.all([read('../src/styles.css'), read('../src/theme.ts'), read('../index.html')]);
  const block = (start) => css.slice(css.indexOf(start), css.indexOf('\n}', css.indexOf(start)));
  const light = block('\n:root {');
  const dark = block('\n:root[data-theme="dark"] {');
  const background = (text) => text.match(/--background: (#\w+)/)[1];
  assert.ok(source.includes(`light: "${background(light)}"`) && source.includes(`dark: "${background(dark)}"`));
  assert.ok(html.includes(`content="${background(light)}"`) && html.includes(`"${background(dark)}"`));
  for (const [, name] of dark.matchAll(/(--[\w-]+):/g)) assert.ok(light.includes(`${name}:`), name);
});
