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
 * store hook.
 */

const SRC = new URL('..', import.meta.url).pathname.replace(/\/$/, '');

/** The selector bodies in a file, each taken from `(state) =>` to its closing paren. */
function selectorBodies(source: string): string[] {
  const bodies: string[] = [];
  // Any hook called with `(state) =>`: this covers the store hooks and aliases
  // such as ChatsScreen's `useChat`.
  const start = /use[A-Za-z0-9_]*\(\s*\(state\)\s*=>/g;
  for (let match = start.exec(source); match; match = start.exec(source)) {
    let depth = 1;
    let index = match.index + match[0].length;
    let quote = '';
    while (index < source.length) {
      const char = source[index];
      if (quote) {
        if (char === '\\') index += 1;
        else if (char === quote) quote = '';
      } else if (char === '"' || char === "'" || char === '`') {
        quote = char;
      } else if (char === '(' || char === '[' || char === '{') {
        depth += 1;
      } else if (char === ')' || char === ']' || char === '}') {
        depth -= 1;
        if (depth === 0) break;
      } else if (char === ';' && depth === 1 && source[index + 1] === '\n') {
        break;
      }
      index += 1;
    }
    bodies.push(source.slice(match.index + match[0].length, index).trim());
    start.lastIndex = index;
  }
  return bodies;
}

/** What a selector must not do: build a value that no store state holds. */
const UNSTABLE = [
  {
    label: 'a fresh empty array or object',
    pattern: /(\?\?|\|\|)\s*\(?\s*(\[\s*\]|\{\s*\})/,
  },
  { label: 'a derived array', pattern: /state\.[\s\S]*?\.(filter|map|slice|sort|concat|flat)\(/ },
  {
    label: 'a new collection',
    pattern: /(new\s+(Set|Map|Array)|Object\.(values|keys|entries)|Array\.from)\s*\(\s*state\./,
  },
];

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
  it('never build a value on every read', () => {
    const files = sourceFiles(SRC);
    expect(files.length).toBeGreaterThan(50);

    const offenders: string[] = [];
    let scanned = 0;
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const body of selectorBodies(source)) {
        scanned += 1;
        for (const rule of UNSTABLE) {
          if (rule.pattern.test(body)) {
            offenders.push(`${file.slice(SRC.length + 1)}: ${rule.label}: ${body.slice(0, 80)}`);
          }
        }
      }
    }

    // A silent zero would mean the scan missed every hook.
    expect(scanned).toBeGreaterThan(100);
    expect(offenders).toEqual([]);
  });
});
