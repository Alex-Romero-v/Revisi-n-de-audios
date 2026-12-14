#!/usr/bin/env node
// Revisa que la página y los lotes estén bien antes de publicar. Sale con código 1 si hay errores.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PUBLICO, generarManifiesto, imprimirResumen } from './manifiesto.mjs';

const errores = [];

for (const f of ['index.html', 'app.js', 'styles.css']) {
  try {
    await fs.access(path.join(PUBLICO, f));
  } catch {
    errores.push(`falta public/${f}`);
  }
}

const m = await generarManifiesto();
imprimirResumen(m);
for (const a of m.avisos) if (a.nivel === 'error') errores.push(a.mensaje);

const ids = new Set();
for (const l of m.lotes) {
  for (const a of l.audios) {
    if (ids.has(a.id)) errores.push(`audio repetido: ${a.id}`);
    ids.add(a.id);
  }
}

if (errores.length) {
  console.error(`\n✖ ${errores.length} error(es):`);
  for (const e of errores) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('\n✔ Todo en orden.');
