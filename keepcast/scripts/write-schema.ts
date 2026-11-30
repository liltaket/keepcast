// Writes schema/keepcast.schema.json (used by editors and AI assistants).
// With --check, fails when the committed file is out of date.
import { readFileSync, writeFileSync } from 'node:fs';
import { configJsonSchema } from '../src/layout/schema.ts';

const target = new URL('../../schema/keepcast.schema.json', import.meta.url);
const schema = {
  ...(configJsonSchema() as object),
  $id: 'https://raw.githubusercontent.com/liltaket/keepcast/main/schema/keepcast.schema.json',
  title: 'KeepCast configuration (keepcast.yaml)',
};
const text = `${JSON.stringify(schema, null, 2)}\n`;
if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(target, 'utf8');
  } catch {
    // Missing counts as out of date.
  }
  if (current !== text) {
    console.error('schema/keepcast.schema.json is out of date: run npm run schema');
    process.exit(1);
  }
  console.log('schema is up to date');
} else {
  writeFileSync(target, text);
  console.log('wrote schema/keepcast.schema.json');
}
