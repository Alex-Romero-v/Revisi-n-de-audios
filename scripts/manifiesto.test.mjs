import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { generarManifiesto, inferirGrupo } from './manifiesto.mjs';

async function crearPublico(estructura) {
  const raiz = await fs.mkdtemp(path.join(os.tmpdir(), 'silabio-rev-'));
  const publico = path.join(raiz, 'public');
  for (const [ruta, contenido] of Object.entries(estructura)) {
    const destino = path.join(publico, ruta);
    await fs.mkdir(path.dirname(destino), { recursive: true });
    await fs.writeFile(destino, contenido);
  }
  return { raiz, publico };
}

test('inferirGrupo toma la sílaba del nombre', () => {
  assert.equal(inferirGrupo('ge_toma1.mp3'), 'ge');
  assert.equal(inferirGrupo('00_ia_actual.mp3'), 'ia');
  assert.equal(inferirGrupo('XIA-alt.wav'), 'xia');
  assert.equal(inferirGrupo('solo.mp3'), 'solo');
});

test('lee lotes, respeta el orden de lote.json y aplica predeterminados', async () => {
  const { raiz, publico } = await crearPublico({
    'audios/2026-12-13_ge/lote.json': JSON.stringify({
      titulo: 'Sílaba ge',
      predeterminado: { voz: 'V1', modelo: 'M1' },
      audios: { 'ge_b.mp3': { etiqueta: 'propuesta', texto: 'ge' }, 'ge_a.mp3': { modelo: 'M2' } },
    }),
    'audios/2026-12-13_ge/ge_a.mp3': 'aaa',
    'audios/2026-12-13_ge/ge_b.mp3': 'bbb',
    'audios/2026-12-13_ge/ge_c.mp3': 'ccc',
    'audios/2026-12-10_ia/ia_1.mp3': 'iii',
  });
  const m = await generarManifiesto({ publico, raiz });
  assert.deepEqual(m.lotes.map((l) => l.id), ['2026-12-13_ge', '2026-12-10_ia']);
  const ge = m.lotes[0];
  assert.equal(ge.titulo, 'Sílaba ge');
  assert.deepEqual(ge.audios.map((a) => a.archivo), ['ge_b.mp3', 'ge_a.mp3', 'ge_c.mp3']);
  assert.equal(ge.audios[0].voz, 'V1');
  assert.equal(ge.audios[0].etiqueta, 'propuesta');
  assert.equal(ge.audios[1].modelo, 'M2');
  assert.equal(ge.audios[2].grupo, 'ge');
  assert.match(ge.audios[0].url, /^audios\/2026-12-13_ge\/ge_b\.mp3\?v=[0-9a-f]{16}$/);
  assert.equal(m.lotes[1].fecha, '2026-12-10');
  assert.equal(m.avisos.length, 0);
});

test('el hash cambia si cambia el contenido y la firma también', async () => {
  const { raiz, publico } = await crearPublico({ 'audios/l/a.mp3': 'uno' });
  const m1 = await generarManifiesto({ publico, raiz });
  await fs.writeFile(path.join(publico, 'audios/l/a.mp3'), 'dos');
  const m2 = await generarManifiesto({ publico, raiz });
  assert.notEqual(m1.lotes[0].audios[0].hash, m2.lotes[0].audios[0].hash);
  assert.notEqual(m1.firma, m2.firma);
});

test('avisa sin romperse ante JSON dañado, archivos sueltos y vacíos', async () => {
  const { raiz, publico } = await crearPublico({
    'audios/suelto.mp3': 'x',
    'audios/malo/lote.json': '{ no es json',
    'audios/malo/a.mp3': 'x',
    'audios/malo/vacio.mp3': '',
    'audios/malo/notas.txt': 'x',
    'audios/malo2/lote.json': JSON.stringify({ audios: { 'falta.mp3': {} } }),
  });
  const m = await generarManifiesto({ publico, raiz });
  const mensajes = m.avisos.map((a) => `${a.nivel}: ${a.mensaje}`).join('\n');
  assert.match(mensajes, /error: .*malo.*JSON no válido/);
  assert.match(mensajes, /error: .*vacio\.mp3.*vacío/);
  assert.match(mensajes, /suelto\.mp3.*carpeta de lote/);
  assert.match(mensajes, /notas\.txt.*no es un audio/);
  assert.match(mensajes, /falta\.mp3/);
  assert.deepEqual(m.lotes.find((l) => l.id === 'malo').audios.map((a) => a.archivo), ['a.mp3']);
});

test('sin carpeta de audios devuelve un manifiesto vacío', async () => {
  const { raiz, publico } = await crearPublico({ 'index.html': '' });
  const m = await generarManifiesto({ publico, raiz });
  assert.deepEqual(m.lotes, []);
  assert.equal(m.avisos.length, 1);
});
