import path from 'node:path';

import { Language, Parser } from '@willbooster/web-tree-sitter';
import { expect, test } from 'vitest';

const ImportTypes = ['', 'function ', 'const '];
await Parser.init();

test.each(['php', 'php_only'])('%s parses the keyword namespace as a segment of imported names', async (dialect) => {
  const parser = new Parser().setLanguage(await Language.load(path.resolve(`tree-sitter-${dialect}.wasm`)));
  try {
    for (const [statement, importedPath] of [
      [String.raw`use Prefix\namespace\Target;`, String.raw`Prefix\namespace\Target`],
      [String.raw`use \namespace\Target;`, String.raw`\namespace\Target`],
      [String.raw`use Prefix\{Nested\namespace\Target};`, String.raw`Nested\namespace\Target`],
    ] as const) {
      const source = `<?php ${statement} $following = 1;`;
      const tree = parser.parse(source)!;
      try {
        expect(tree.rootNode.hasError, statement).toBe(false);
        expect(tree.rootNode.descendantsOfType('namespace_use_declaration').map((node) => node.text)).toEqual([
          statement,
        ]);
        expect(tree.rootNode.descendantsOfType('qualified_name').map((node) => node.text)).toEqual([importedPath]);
        expect(tree.rootNode.lastNamedChild?.text).toBe('$following = 1;');
      } finally {
        tree.delete();
      }
    }
  } finally {
    parser.delete();
  }
});

test.each(['php', 'php_only'])(
  '%s preserves comments and whitespace around a final group separator',
  async (dialect) => {
    const parser = new Parser().setLanguage(await Language.load(path.resolve(`tree-sitter-${dialect}.wasm`)));
    try {
      for (const start of ['array', String.raw`\array`]) {
        for (const type of ImportTypes) {
          for (const trivia of [' ', '/**/', ' /* gap */ ', '\r\n', '// gap\n', '# gap\n']) {
            for (const separator of [String.raw`\{`, String.raw`\ {`, String.raw`\/* gap */{`]) {
              const statement = `use ${type}${start}\\Prefix${trivia}${separator}Target};`;
              const tree = parser.parse(`<?php ${statement} $following = 1;`)!;
              try {
                expect(tree.rootNode.hasError, statement).toBe(false);
                expect(tree.rootNode.descendantsOfType('namespace_use_declaration').map((node) => node.text)).toEqual([
                  statement,
                ]);
                expect(tree.rootNode.lastNamedChild?.text).toBe('$following = 1;');
              } finally {
                tree.delete();
              }
            }
          }
        }
      }
    } finally {
      parser.delete();
    }
  }
);

test.each(['php', 'php_only'])('%s preserves qualified keyword import paths and names', async (dialect) => {
  const parser = new Parser().setLanguage(await Language.load(path.resolve(`tree-sitter-${dialect}.wasm`)));
  try {
    for (const name of ['array', 'ARRAY', 'ArRaY', 'const', 'function', 'match', 'if', 'mixed', 'string']) {
      for (const type of ImportTypes) {
        for (const [statement, importedPath] of [
          [`use ${type}${name}\\Target as Alias;`, `${name}\\Target`],
          [`use ${type}\\${name} as Alias;`, `\\${name}`],
          [`use ${type}Prefix\\${name} as Alias;`, `Prefix\\${name}`],
          [`use ${type}\\${name}\\{Target};`, `\\${name}`],
          [`use ${type}${name}\\Prefix\\{Target};`, `${name}\\Prefix`],
          [`use Prefix\\{${type}${name}\\Target as Alias};`, `${name}\\Target`],
        ] as const) {
          const source = `<?php namespace ${name}; ${statement} $following = 1;`;
          const tree = parser.parse(source)!;
          try {
            expect(tree.rootNode.hasError, statement).toBe(false);
            const imports = tree.rootNode.descendantsOfType('namespace_use_declaration');
            expect(imports.map((node) => node.text)).toEqual([statement]);
            expect(tree.rootNode.descendantsOfType('qualified_name').map((node) => node.text)).toEqual([importedPath]);
            expect(tree.rootNode.lastNamedChild?.text).toBe('$following = 1;');
          } finally {
            tree.delete();
          }
        }
      }
    }
  } finally {
    parser.delete();
  }
});
