import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A store selector must return a value the store owns, or `undefined`/`null`.
 * A selector that builds a new array or object on every read (`?? []`,
 * `.filter(...)`, `Object.values(...)`) makes each read look like a change:
 * React then re-renders, the render reads again, and the tree stops with
 * "Maximum update depth exceeded". The message list hit this on a cold load of
 * a notification link. This scan keeps the same shape out of every screen and
 * store hook, whatever the parameter name or selector shape.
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

/** A selector body ends at a top-level comma or the closing paren of the call. */
function argumentEnd(source: string, start: number): number {
  let index = start;
  let quote = '';
  while (index < source.length) {
    const char = source[index];
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = '';
    } else if (char === '"' || char === "'" || char === '`') quote = char;
    else if (char === '(' || char === '[' || char === '{') index = closing(source, index);
    else if (char === ',' || char === ')') return index;
    index += 1;
  }
  return source.length;
}

const PAREN_CALLBACK =
  /^(?:async\s+)?(?:function\b\s*[A-Za-z0-9_$]*\s*)?\(([^)]*)\)\s*(?::[^=]+)?(=>|\{)/;
const SINGLE_CALLBACK = /^(?:async\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*=>/;
const NAMED_FUNCTION = /^(?:async\s+)?function\b\s*[A-Za-z0-9_$]*\s*\(([^)]*)\)\s*(?::[^=]+)?\{/;

function paramName(list: string): string | null {
  const trimmed = list.trim();
  // Destructuring or several parameters is not a state selector.
  if (!trimmed || /^[{[.]/.test(trimmed) || trimmed.includes(',')) return null;
  const match = /^([A-Za-z_$][A-Za-z0-9_$]*)/.exec(trimmed);
  return match?.[1] ?? null;
}

/** Every `use…(callback)` call that takes one parameter, in any shape. */
export function selectors(source: string): Selector[] {
  const found: Selector[] = [];
  const call = /\buse[A-Za-z0-9_$]*\s*(?=\()/g;
  for (let match = call.exec(source); match; match = call.exec(source)) {
    const open = match.index + match[0].length;
    let start = open + 1;
    while (/\s/.test(source[start] ?? '')) start += 1;
    const head = source.slice(start);

    let param: string | null = null;
    let bodyStart = start;
    const parenBlock = PAREN_CALLBACK.exec(head);
    const named = NAMED_FUNCTION.exec(head);
    const single = SINGLE_CALLBACK.exec(head);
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
    if (!param) continue;

    let body: string;
    if (source[bodyStart] === '{') {
      body = source.slice(bodyStart, closing(source, bodyStart) + 1);
    } else {
      body = source.slice(bodyStart, argumentEnd(source, bodyStart));
    }
    found.push({ param, body });
  }
  return found;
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

  it('never build a value on every read', () => {
    const files = sourceFiles(SRC);
    expect(files.length).toBeGreaterThan(50);

    const offenders: string[] = [];
    let scanned = 0;
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const selector of selectors(source)) {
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
