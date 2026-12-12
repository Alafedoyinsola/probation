// The files that make up a trial cell, read from this repo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function cellFiles({ fixture } = {}) {
  const files = {};
  for (const f of ['warden.mjs', 'argsgen.mjs', 'tap.cjs', 'py/sitecustomize.py']) {
    files[f] = fs.readFileSync(path.join(ROOT, 'cell', f), 'utf8');
  }
  if (fixture) {
    if (!/^[a-z0-9-]+$/.test(fixture)) throw new Error('bad fixture name');
    const add = (dir) => {
      for (const ent of fs.readdirSync(path.join(ROOT, 'fixtures', dir), { withFileTypes: true })) {
        if (ent.isFile()) files[`fixtures/${dir}/${ent.name}`] = fs.readFileSync(path.join(ROOT, 'fixtures', dir, ent.name), 'utf8');
      }
    };
    add('_lib');
    add(fixture);
  }
  return files;
}

export function listFixtures() {
  return fs.readdirSync(path.join(ROOT, 'fixtures'), { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
    .map((d) => {
      const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures', d.name, 'package.json'), 'utf8'));
      return { id: d.name, name: pkg.name, version: pkg.version, description: pkg.description };
    });
}
