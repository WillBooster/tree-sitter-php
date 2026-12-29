import fs from 'node:fs';
import path from 'node:path';

import { Language, Parser } from '@willbooster/web-tree-sitter';
import { describe, expect, test } from 'vitest';

const Root = path.join(import.meta.dirname, '../..');
const Prefixes = { php: '<?php\n', php_only: '' };
const ErrorLine = '$ a\n';
await Parser.init();

for (const [grammar, prefix] of Object.entries(Prefixes)) {
  const wasmPath = path.join(Root, `tree-sitter-${grammar}.wasm`);
  const parser = new Parser();
  parser.setLanguage(await Language.load(wasmPath));

  describe(grammar, () => {
    // The tests load the existing Wasm build, so a stale one would hide an edit that makes error recovery slower than
    // linear.
    test('uses a Wasm build built from the current parser', () => {
      const sources = [
        'tree-sitter.json',
        'common/define-grammar.js',
        'common/scanner.h',
        `${grammar}/grammar.js`,
        `${grammar}/src/parser.c`,
        `${grammar}/src/scanner.c`,
        `${grammar}/src/tree_sitter/parser.h`,
      ].map((name) => fs.statSync(path.join(Root, name)).mtimeMs);
      expect(
        Math.max(...sources) > fs.statSync(wasmPath).mtimeMs,
        `generation inputs or ${grammar}/src/ changed after the Wasm build was built; run \`bun run build/ci\``
      ).toBe(false);
    });

    test('parses interpolation-heavy heredoc lines in linear time', { timeout: 60_000 }, () => {
      for (const fragment of ['$foo x ', '{$foo}SQL.PHP_EOL ']) {
        const source = (count: number): string => `${prefix}$a = <<<SQL\n${fragment.repeat(count)}\nSQL;\n`;
        expectLinearCpuTime(parser, source(200), source(2000), false, fragment);
      }
    });

    test.each([
      ['line comments inside an expression', (count: number) => `${prefix}$a = [1\n${'// x\n'.repeat(count)}];\n`],
      [
        'nested if-else statements',
        (count: number) => `${prefix}${'if ($a) '.repeat(count)}b();${' else c();'.repeat(count)}\n`,
      ],
    ])('parses %s in linear time', { timeout: 60_000 }, (_name, source) => {
      expectLinearCpuTime(parser, source(400), source(4000), false);
    });

    // Thread CPU time excludes parallel test processes and background Wasm compilation.
    test.each([
      ['invalid variable', ErrorLine, 2000],
      ['non-ASCII identifier', '\u00A0\n', 1000],
      ['unterminated nowdoc', "$a = <<<'A'\n", 1000],
    ])('recovers from repeated %s lines in linear time', { timeout: 60_000 }, (_name, line, count) => {
      const small = prefix + line.repeat(count);
      const large = prefix + line.repeat(count * 10);
      expectLinearCpuTime(parser, small, large);
    });
  });
}

function expectLinearCpuTime(
  parser: Parser,
  small: string,
  large: string,
  expectedError = true,
  context?: string
): void {
  parseCpuTime(parser, large, expectedError);
  parseCpuTime(parser, large, expectedError);
  let smallFastest = Infinity;
  for (let run = 0; run < 5; run++) {
    smallFastest = Math.min(smallFastest, parseCpuTime(parser, small, expectedError));
  }

  const limit = 18;
  let fastestRatio = Infinity;
  for (let run = 0; run < 5 && fastestRatio >= limit; run++) {
    fastestRatio = Math.min(fastestRatio, parseCpuTime(parser, large, expectedError) / smallFastest);
  }
  expect(fastestRatio, context).toBeLessThan(limit);
}

function parseCpuTime(parser: Parser, source: string, expectedError = true): number {
  const start = process.threadCpuUsage();
  let elapsed = 0;
  let parses = 0;
  // A single parse can finish within one CPU timer tick on Linux and ARM runners.
  do {
    const tree = parser.parse(source);
    if (!tree) throw new Error('The parser returned no tree');
    const { hasError } = tree.rootNode;
    tree.delete();
    expect(hasError).toBe(expectedError);
    parses++;
    const { system, user } = process.threadCpuUsage(start);
    elapsed = system + user;
  } while (elapsed < 10_000);
  return elapsed / parses;
}
