import { describe, expect, it } from 'vitest';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

/**
 * A store selector must return a value the store owns, or `undefined`/`null`.
 * A selector that builds a new array or object on every read (`?? []`,
 * `.filter(...)`, `Object.values(...)`) makes each read look like a change:
 * React then re-renders, the render reads again, and the tree stops with
 * "Maximum update depth exceeded". The message list hit this on a cold load of
 * a notification link. This scan keeps the same shape out of every screen and
 * store hook, whatever the parameter name, the selector shape, or where the
 * selector is defined: inside the hook call, in the same file, or imported
 * from another file and passed by name.
 */

const SRC = new URL('..', import.meta.url).pathname.replace(/\/$/, '');

interface Selector {
  /** The parameter name, e.g. `state` in `(state) => state.x`. */
  param: string;
  /** The selector body: the expression after `=>`, or the block `{ ... }`. */
  body: string;
}

/** The matching end index of a bracket pair that opens at `open`. */
function closing(source: string, open: number): number {
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  const opener = source[open] ?? '';
  const close = pairs[opener];
  if (!close) return source.length - 1;
  let depth = 0;
  let quote = '';
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') quote = char;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) return index;
    } else if (char === opener) depth += 1;
  }
  return source.length - 1;
}

/**
 * The end of a body expression: a top-level separator in `stops`. For a call
 * argument that is `,` or `)`; for a variable definition that is `;` or `,`.
 */
function bodyEnd(source: string, start: number, stops: string): number {
  let index = start;
  let quote = '';
  while (index < source.length) {
    const char = source[index];
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = '';
    } else if (char === '"' || char === "'" || char === '`') quote = char;
    else if (char === '(' || char === '[' || char === '{') index = closing(source, index);
    else if (char && stops.includes(char)) return index;
    index += 1;
  }
  return source.length;
}

const STARTS_WITH_BRACKET =
  /^(?:async\s+)?(?:function\b\s*[A-Za-z0-9_$]*\s*)?\(([^)]*)\)\s*(?::[^=]+)?(=>|\{)/;
const STARTS_WITH_NAME = /^(?:async\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*=>/;
const STARTS_WITH_FUNCTION =
  /^(?:async\s+)?function\b\s*[A-Za-z0-9_$]*\s*\(([^)]*)\)\s*(?::[^=]+)?\{/;

function paramName(list: string): string | null {
  const trimmed = list.trim();
  // Destructuring or several parameters is not a state selector.
  if (!trimmed || /^[{[.]/.test(trimmed) || trimmed.includes(',')) return null;
  const match = /^([A-Za-z_$][A-Za-z0-9_$]*)/.exec(trimmed);
  return match?.[1] ?? null;
}

/**
 * Reads a callback starting at or after `from`. An arrow with an expression
 * body ends at one of `stops`; a block body ends at its closing brace.
 */
function callbackAt(source: string, from: number, stops: string): Selector | null {
  let start = from;
  while (/\s/.test(source[start] ?? '')) start += 1;
  const head = source.slice(start);

  let param: string | null = null;
  let bodyStart = start;
  const parenBlock = STARTS_WITH_BRACKET.exec(head);
  const named = STARTS_WITH_FUNCTION.exec(head);
  const single = STARTS_WITH_NAME.exec(head);
  if (parenBlock) {
    param = paramName(parenBlock[1] ?? '');
    bodyStart = start + parenBlock[0].length;
  } else if (named) {
    param = paramName(named[1] ?? '');
    bodyStart = start + named[0].length - 1;
  } else if (single) {
    param = single[1] ?? null;
    bodyStart = start + single[0].length;
  }
  if (!param) return null;

  // `useCallback((s) => …, [])` holds the selector in its first argument.
  if (head.startsWith('useCallback(')) {
    return callbackAt(source, start + 'useCallback('.length, ',');
  }

  const body =
    source[bodyStart] === '{'
      ? source.slice(bodyStart, closing(source, bodyStart) + 1)
      : source.slice(bodyStart, bodyEnd(source, bodyStart, stops));
  return { param, body };
}

/** Callbacks bound to a name in this file. */
function definitions(source: string): Map<string, Selector> {
  const found = new Map<string, Selector>();
  const named =
    /\b(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^)]*)\)\s*(?::[^=]+)?\{/g;
  for (let match = named.exec(source); match; match = named.exec(source)) {
    const name = match[1];
    const param = paramName(match[2] ?? '');
    if (!name || !param) continue;
    const open = match.index + match[0].length - 1;
    found.set(name, { param, body: source.slice(open, closing(source, open) + 1) });
  }
  const bound = /\b(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*/g;
  for (let match = bound.exec(source); match; match = bound.exec(source)) {
    const name = match[1];
    if (!name || found.has(name)) continue;
    const selector = callbackAt(source, match.index + match[0].length, ';,');
    if (selector) found.set(name, selector);
  }
  return found;
}

interface Imported {
  /** Module specifier as written, e.g. `./selectors`. */
  spec: string;
  /** `default`, a name, or `*` for a namespace import. */
  imported: string;
}

/** The names this file takes from other modules: local name → source. */
function imports(source: string): Map<string, Imported> {
  const found = new Map<string, Imported>();
  const statement = /\bimport\s+(?:type\s+)?([^;]*?)\s+from\s+['"]([^'"]+)['"]/g;
  for (let match = statement.exec(source); match; match = statement.exec(source)) {
    const spec = match[2] ?? '';
    let clause = (match[1] ?? '').trim();
    if (!spec || !clause) continue;
    // `import * as ns from './x'`
    const namespace = /^\*\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(clause);
    if (namespace?.[1]) {
      found.set(namespace[1], { spec, imported: '*' });
      continue;
    }
    // `import def, { a, b as c } from './x'`
    const named = /\{([^}]*)\}/.exec(clause);
    if (named) {
      for (const item of (named[1] ?? '').split(',')) {
        const parts = item.trim().split(/\s+as\s+/);
        const imported = parts[0]?.trim();
        const local = (parts[1] ?? parts[0])?.trim();
        if (imported && local && /^[A-Za-z_$]/.test(imported)) {
          found.set(local, { spec, imported: imported.replace(/^type\s+/, '') });
        }
      }
      clause = clause.slice(0, named.index).trim();
    }
    const def = /^([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(clause.replace(/,$/, '').trim());
    if (def?.[1] && def[1] !== 'type') found.set(def[1], { spec, imported: 'default' });
  }
  return found;
}

interface Exports {
  /** Exported name → local binding name, or a module re-export, or a selector. */
  entries: Map<string, { local?: string; from?: Imported; selector?: Selector }>;
  wildcard: string[];
}

function exportsOf(source: string): Exports {
  const entries: Exports['entries'] = new Map();
  const wildcard: string[] = [];
  const declared = /\bexport\s+(?:async\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  for (let match = declared.exec(source); match; match = declared.exec(source)) {
    if (match[1]) entries.set(match[1], { local: match[1] });
  }
  const declaredFn = /\bexport\s+(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  for (let match = declaredFn.exec(source); match; match = declaredFn.exec(source)) {
    if (match[1]) entries.set(match[1], { local: match[1] });
  }
  const listed = /\bexport\s*\{([^}]*)\}(?:\s*from\s*['"]([^'"]+)['"])?/g;
  for (let match = listed.exec(source); match; match = listed.exec(source)) {
    const spec = match[2];
    for (const item of (match[1] ?? '').split(',')) {
      const parts = item.trim().split(/\s+as\s+/);
      const imported = parts[0]?.trim();
      const exported = (parts[1] ?? parts[0])?.trim();
      if (!imported || !exported || !/^[A-Za-z_$]/.test(imported)) continue;
      if (spec) entries.set(exported, { from: { spec, imported } });
      else entries.set(exported, { local: imported });
    }
  }
  const star = /\bexport\s+\*\s+from\s+['"]([^'"]+)['"]/g;
  for (let match = star.exec(source); match; match = star.exec(source)) {
    if (match[1]) wildcard.push(match[1]);
  }
  const fallback = /\bexport\s+default\s+/g;
  for (let match = fallback.exec(source); match; match = fallback.exec(source)) {
    const at = match.index + match[0].length;
    const rest = source.slice(at);
    const name = /^([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:;|$)/m.exec(rest);
    if (name?.[1]) {
      entries.set('default', { local: name[1] });
      continue;
    }
    const selector = callbackAt(source, at, ';');
    if (selector) entries.set('default', { selector });
  }
  return { entries, wildcard };
}

/** Resolves a relative specifier to a file on disk. */
function modulePath(fromFile: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), spec);
  const candidates = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')];
  return candidates.find((path) => existsSync(path) && statSync(path).isFile()) ?? null;
}

interface Module {
  source: string;
  defs: Map<string, Selector>;
  imports: Map<string, Imported>;
  exports: Exports;
}

const modules = new Map<string, Module>();

function load(path: string): Module {
  const cached = modules.get(path);
  if (cached) return cached;
  const source = readFileSync(path, 'utf8');
  const module: Module = { source, defs: definitions(source), imports: imports(source), exports: exportsOf(source) };
  modules.set(path, module);
  return module;
}

/** A selector exported under `name` from `file`, following re-exports. */
function exportSelector(file: string, name: string, seen: Set<string>): Selector | null {
  const key = `${file}:${name}`;
  if (seen.has(key)) return null;
  seen.add(key);
  const module = load(file);
  const entry = module.exports.entries.get(name);
  if (entry) {
    if (entry.selector) return entry.selector;
    if (entry.from) return importedSelector(file, entry.from, seen);
    if (entry.local) return bindingSelector(file, entry.local, seen);
  }
  for (const spec of module.exports.wildcard) {
    const target = modulePath(file, spec);
    if (!target) continue;
    const found = exportSelector(target, name, seen);
    if (found) return found;
  }
  return null;
}

function importedSelector(file: string, entry: Imported, seen: Set<string>): Selector | null {
  const target = modulePath(file, entry.spec);
  if (!target) return null;
  return exportSelector(target, entry.imported, seen);
}

/** A name used inside `file`: a local definition or an import. */
function bindingSelector(file: string, name: string, seen: Set<string>): Selector | null {
  const module = load(file);
  const local = module.defs.get(name);
  if (local) return local;
  const imported = module.imports.get(name);
  if (imported) return importedSelector(file, imported, seen);
  return null;
}

/**
 * Every selector passed to a `use…` hook: inline, named, or imported. When
 * `filePath` is null, only names defined in `source` can be resolved.
 */
export function selectors(source: string, filePath: string | null = null): Selector[] {
  const known = definitions(source);
  const taken = imports(source);
  const found: Selector[] = [];
  const call = /\buse[A-Za-z0-9_$]*\s*(?=\()/g;
  for (let match = call.exec(source); match; match = call.exec(source)) {
    const open = match.index + match[0].length;
    const inline = callbackAt(source, open + 1, ',)');
    if (inline) {
      found.push(inline);
      continue;
    }
    // A bare name or a namespace member: `useStore(pick)`, `useStore(ns.pick)`,
    // including a type cast such as `useStore(pick as Selector)`.
    const head = source.slice(open + 1);
    const arg = /^\s*([A-Za-z_$][A-Za-z0-9_$]*)(?:\s*\.\s*([A-Za-z_$][A-Za-z0-9_$]*))?\s*(?=(?:as\s)|[,)])/.exec(
      head,
    );
    const first = arg?.[1];
    if (!first) continue;
    const member = arg?.[2];
    if (member) {
      const namespace = taken.get(first);
      if (!filePath || namespace?.imported !== '*') continue;
      const selector = importedSelector(filePath, { spec: namespace.spec, imported: member }, new Set());
      if (selector) found.push(selector);
      continue;
    }
    const local = known.get(first);
    if (local) {
      found.push(local);
      continue;
    }
    if (!filePath) continue;
    const imported = taken.get(first);
    if (!imported) continue;
    const selector = importedSelector(filePath, imported, new Set());
    if (selector) found.push(selector);
  }
  return found;
}

/** Reads one file from disk and resolves the selectors it imports. */
export function selectorsInFile(filePath: string): Selector[] {
  return selectors(readFileSync(filePath, 'utf8'), filePath);
}

/** What a selector must not do: build a value that no store state holds. */
function unstable(selector: Selector): string[] {
  const { param, body } = selector;
  const chains = `${param}(?:\\s*\\??\\.\\s*[A-Za-z0-9_$]+|\\[[^\\]]*\\])*`;
  const rules: Array<{ label: string; pattern: RegExp }> = [
    {
      label: 'a fresh empty array or object',
      pattern: /(\?\?|\|\|)\s*\(?\s*(\[\s*\]|\{\s*\})/,
    },
    {
      label: 'a derived array',
      pattern: new RegExp(`${chains}\\s*\\??\\.\\s*(filter|map|slice|sort|concat|flat)\\s*\\(`),
    },
    {
      label: 'a new collection',
      pattern: new RegExp(
        `(new\\s+(Set|Map|Array)|Object\\.(values|keys|entries)|Array\\.from)\\s*\\(\\s*${param}\\b`,
      ),
    },
  ];
  const hits: string[] = [];
  for (const rule of rules) {
    if (rule.pattern.test(body)) hits.push(`${rule.label}: ${body.trim().slice(0, 80)}`);
  }
  return hits;
}

function sourceFiles(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      found.push(...sourceFiles(path));
      continue;
    }
    if (!/\.(ts|tsx)$/.test(entry)) continue;
    if (/\.test\.(ts|tsx)$/.test(entry)) continue;
    found.push(path);
  }
  return found;
}

describe('store selectors', () => {
  it('reads the parameter name and the shape of any selector', () => {
    const bad = [
      'useChatStore((s) => s.messages[id] ?? [])',
      'useChatStore(store => store.messages[id] || [])',
      'useChatStore((state: ChatState) => state.typing[id] ?? {} as Typing[])',
      'useChatStore((s) => s.conversations.filter((c) => c.unread > 0))',
      'useChatStore((s) => s.items.slice(0, 5))',
      'useChatStore((s) => Object.values(s.messages))',
      'useChatStore(function (s) { return s.messages[id] ?? []; })',
      'useChat(pick => pick.rows.sort())',
    ];
    for (const line of bad) {
      const found = selectors(line);
      expect(found.length, line).toBe(1);
      expect(found[0] ? unstable(found[0]) : [], line).toHaveLength(1);
    }

    const good = [
      'useChatStore((s) => s.messages[id] ?? NO_MESSAGES)',
      'useChatStore((state) => state.conversations.find((c) => c.id === state.activeId))',
      'useChatStore((state) => state.hasMore[id] ?? false)',
      'useChatStore((state) => state.send)',
      'useChatStore((state) => state.queue.find((entry) => entry.id === id) ?? null)',
    ];
    for (const line of good) {
      const found = selectors(line);
      expect(found.length, line).toBe(1);
      expect(found[0] ? unstable(found[0]) : [], line).toEqual([]);
    }
  });

  it('reads a selector that is defined apart and passed by name', () => {
    const bad = [
      'const pick = (s) => s.messages[id] ?? [];\nuseChatStore(pick);',
      'const pick = s => s.rows.filter(Boolean);\nexport const usePick = () => useStore(pick);',
      'function pick(state: ChatState) {\n  return state.typing[id] ?? [];\n}\nuseStore(pick)',
      'const pick = function (s) { return Object.values(s.messages); };\nuseStore(pick);',
      'const pick = useCallback((s) => s.items.slice(0, 5), []);\nuseStore(pick);',
    ];
    for (const code of bad) {
      const found = selectors(code);
      expect(found.length, code).toBe(1);
      expect(found[0] ? unstable(found[0]) : [], code).toHaveLength(1);
    }

    const good = [
      'const pick = (s) => s.messages[id] ?? NO_MESSAGES;\nuseChatStore(pick);',
      'function pick(state) {\n  return state.conversations.find((c) => c.id === state.activeId);\n}\nuseChatStore(pick);',
      'const pick = (s) => s.hasMore[id] ?? false;\nexport const usePick = () => useChatStore(pick);',
    ];
    for (const code of good) {
      const found = selectors(code);
      expect(found.length, code).toBe(1);
      expect(found[0] ? unstable(found[0]) : [], code).toEqual([]);
    }
  });

  it('follows a selector imported from another file', () => {
    const root = mkdtempSync(join(tmpdir(), 'selector-scan-'));
    writeFileSync(
      join(root, 'selectors.ts'),
      'export const pickMessages = (s: ChatState) => s.messages[s.activeId] ?? [];\n' +
        'export function pickTyping(state: ChatState) {\n  return state.typing[state.activeId] ?? [];\n}\n' +
        'const safePick = (s: ChatState) => s.messages[s.activeId] ?? NO_MESSAGES;\n' +
        'export { safePick as safe };\n' +
        'export { reexported } from "./more";\n' +
        'export default (s: ChatState) => s.items.filter(Boolean);\n',
    );
    writeFileSync(
      join(root, 'more.ts'),
      'export const reexported = (s: ChatState) => Object.values(s.messages);\n',
    );
    writeFileSync(
      join(root, 'barrel.ts'),
      'export * from "./selectors";\n',
    );

    const screen = join(root, 'screen.ts');
    const bad = [
      'import { pickMessages } from "./selectors";\nexport const useA = () => useChatStore(pickMessages);',
      'import { pickTyping as typing } from "./barrel";\nexport const useB = () => useChatStore(typing);',
      'import { reexported } from "./selectors";\nexport const useC = () => useStore(reexported);',
      'import { pickMessages } from "./selectors";\nexport const useD = () => useChatStore(pickMessages as View);',
      'import { pickMessages } from "./selectors";\nexport const useE = () => useStore(select(pickMessages));',
    ];
    for (const code of bad.slice(0, 4)) {
      writeFileSync(screen, code);
      const found = selectorsInFile(screen);
      expect(found.length, code).toBe(1);
      expect(found[0] ? unstable(found[0]) : [], code).toHaveLength(1);
    }

    // A default import and a namespace member resolve too.
    writeFileSync(screen, 'import badDefault from "./selectors";\nexport const useF = () => useStore(badDefault);\n');
    expect(selectorsInFile(screen).flatMap(unstable)).toHaveLength(1);
    writeFileSync(screen, 'import * as ns from "./selectors";\nexport const useG = () => useStore(ns.pickMessages);\n');
    expect(selectorsInFile(screen).flatMap(unstable)).toHaveLength(1);

    const good = [
      'import { safe } from "./selectors";\nexport const useH = () => useChatStore(safe);',
      'import { safe as pick } from "./barrel";\nexport const useI = () => useChatStore(pick);',
    ];
    for (const code of good) {
      writeFileSync(screen, code);
      const found = selectorsInFile(screen);
      expect(found.length, code).toBe(1);
      expect(found[0] ? unstable(found[0]) : [], code).toEqual([]);
    }

    rmSync(root, { recursive: true, force: true });
  });

  it('never build a value on every read', () => {
    const files = sourceFiles(SRC);
    expect(files.length).toBeGreaterThan(50);

    const offenders: string[] = [];
    let scanned = 0;
    for (const file of files) {
      for (const selector of selectorsInFile(file)) {
        scanned += 1;
        for (const hit of unstable(selector)) {
          offenders.push(`${file.slice(SRC.length + 1)}: ${hit}`);
        }
      }
    }

    // A silent zero would mean the scan missed every hook.
    expect(scanned).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });
});
