// Every configuration example in the docs must be valid keepcast.yaml.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { ConfigSchema, formatIssues } from '../src/layout/schema.ts';

const root = new URL('../../', import.meta.url).pathname;
const markdown = ['README.md', 'keepcast/DOCS.md', ...readdirSync(join(root, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];
const examples = readdirSync(join(root, 'examples')).filter((f) => f.endsWith('.yaml')).map((f) => `examples/${f}`);

for (const file of markdown) {
  const text = readFileSync(join(root, file), 'utf8');
  const blocks = [...text.matchAll(/```yaml\n([\s\S]*?)```/g)].map((m) => m[1]!).filter((b) => /^(defaults|screens|layouts):/m.test(b));
  blocks.forEach((block, index) => {
    test(`${file} example ${index + 1} is valid`, () => {
      const result = ConfigSchema.safeParse(parse(block));
      assert.ok(result.success, result.success ? '' : formatIssues(result.error).join('\n'));
    });
  });
}

for (const file of examples) {
  test(`${file} is valid`, () => {
    const result = ConfigSchema.safeParse(parse(readFileSync(join(root, file), 'utf8')));
    assert.ok(result.success, result.success ? '' : formatIssues(result.error).join('\n'));
  });
}
