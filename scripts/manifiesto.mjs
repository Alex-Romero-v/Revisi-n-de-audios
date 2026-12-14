#!/usr/bin/env node
// Recorre public/audios/<lote>/ y genera public/manifest.json, que la página lee.
// Se ejecuta solo en cada despliegue de Vercel (buildCommand) y en el servidor local.
//
//   node scripts/manifiesto.mjs             genera el manifiesto
//   node scripts/manifiesto.mjs --estricto  además sale con código 1 si hay errores

import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUBLICO = path.join(RAIZ, 'public');

export const TIPOS_AUDIO = new Map([
  ['.mp3', 'audio/mpeg'],
  ['.wav', 'audio/wav'],
  ['.ogg', 'audio/ogg'],
  ['.oga', 'audio/ogg'],
  ['.opus', 'audio/ogg'],
  ['.m4a', 'audio/mp4'],
  ['.aac', 'audio/aac'],
  ['.webm', 'audio/webm'],
  ['.flac', 'audio/flac'],
]);

// Campos de texto que se copian de lote.json a cada audio.
export const CAMPOS = ['grupo', 'etiqueta', 'texto', 'uso', 'prompt', 'voz', 'modelo', 'notas'];

const TAMANO_AVISO = 5 * 1024 * 1024;
const NOMBRE_LOTE = /^[\p{L}\p{N}][\p{L}\p{N}._ -]*$/u;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export function esAudio(nombre) {
  return TIPOS_AUDIO.has(path.extname(nombre).toLowerCase());
}

// «00_ia_actual.mp3» → «ia»; «ge_toma1.mp3» → «ge».
export function inferirGrupo(nombre) {
  const base = nombre.replace(/\.[^.]+$/, '').replace(/^\d+[_\- ]+/, '');
  const m = base.match(/^[^_\- ]+/);
  return (m ? m[0] : base).toLowerCase();
}

function textoLimpio(v) {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

function compararNombres(a, b) {
  return a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' });
}

async function hashArchivo(ruta) {
  const h = createHash('sha256');
  h.update(await fs.readFile(ruta));
  return h.digest('hex').slice(0, 16);
}

async function leerJSON(ruta, avisos, raiz) {
  let crudo;
  try {
    crudo = await fs.readFile(ruta, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    avisos.push({ nivel: 'error', mensaje: `${path.relative(raiz, ruta)}: no se pudo leer (${e.message})` });
    return null;
  }
  try {
    return JSON.parse(crudo.replace(/^﻿/, ''));
  } catch (e) {
    avisos.push({ nivel: 'error', mensaje: `${path.relative(raiz, ruta)}: JSON no válido (${e.message}). Se ignoran sus datos.` });
    return null;
  }
}

// lote.json admite "audios" como objeto { "archivo.mp3": {...} } o como lista [{ "archivo": "...", ... }].
function normalizarMetaAudios(meta, avisos, nombreLote) {
  const mapa = new Map();
  const crudo = meta.audios;
  if (crudo == null) return mapa;
  if (Array.isArray(crudo)) {
    for (const item of crudo) {
      const archivo = item && textoLimpio(item.archivo);
      if (!archivo) {
        avisos.push({ nivel: 'aviso', mensaje: `${nombreLote}/lote.json: una entrada de "audios" no tiene "archivo".` });
        continue;
      }
      mapa.set(archivo, item);
    }
  } else if (typeof crudo === 'object') {
    for (const [archivo, datos] of Object.entries(crudo)) {
      mapa.set(archivo, datos && typeof datos === 'object' ? datos : {});
    }
  } else {
    avisos.push({ nivel: 'error', mensaje: `${nombreLote}/lote.json: "audios" debe ser un objeto o una lista.` });
  }
  return mapa;
}

async function procesarLote(dirLote, nombreLote, avisos, raiz) {
  let meta = await leerJSON(path.join(dirLote, 'lote.json'), avisos, raiz);
  if (meta !== null && (typeof meta !== 'object' || Array.isArray(meta))) {
    avisos.push({ nivel: 'error', mensaje: `${nombreLote}/lote.json: debe ser un objeto JSON.` });
    meta = null;
  }
  meta = meta || {};
  const predeterminado = meta.predeterminado && typeof meta.predeterminado === 'object' ? meta.predeterminado : {};
  const metaAudios = normalizarMetaAudios(meta, avisos, nombreLote);

  const entradas = await fs.readdir(dirLote, { withFileTypes: true });
  const archivos = entradas
    .filter((e) => e.isFile() && !e.name.startsWith('.') && esAudio(e.name))
    .map((e) => e.name);
  const presentes = new Set(archivos);

  for (const e of entradas) {
    if (e.isFile() && !e.name.startsWith('.') && e.name !== 'lote.json' && !esAudio(e.name)) {
      avisos.push({ nivel: 'aviso', mensaje: `${nombreLote}/${e.name}: no es un audio admitido; se ignora.` });
    }
  }
  for (const archivo of metaAudios.keys()) {
    if (!presentes.has(archivo)) {
      avisos.push({ nivel: 'aviso', mensaje: `${nombreLote}/lote.json menciona «${archivo}», pero ese archivo no está en la carpeta.` });
    }
  }

  // Primero en el orden de lote.json; después el resto por nombre.
  const orden = [...metaAudios.keys()].filter((a) => presentes.has(a));
  const resto = archivos.filter((a) => !metaAudios.has(a)).sort(compararNombres);

  const audios = [];
  let mtimeMax = 0;
  for (const archivo of [...orden, ...resto]) {
    const ruta = path.join(dirLote, archivo);
    const st = await fs.stat(ruta);
    mtimeMax = Math.max(mtimeMax, st.mtimeMs);
    if (st.size === 0) {
      avisos.push({ nivel: 'error', mensaje: `${nombreLote}/${archivo}: el archivo está vacío.` });
      continue;
    }
    if (st.size > TAMANO_AVISO) {
      avisos.push({ nivel: 'aviso', mensaje: `${nombreLote}/${archivo}: pesa ${(st.size / 1048576).toFixed(1)} MB; ¿seguro que es una sílaba?` });
    }
    const datos = metaAudios.get(archivo) || {};
    const hash = await hashArchivo(ruta);
    const ext = path.extname(archivo).toLowerCase();
    const audio = {
      id: `${nombreLote}/${archivo}`,
      lote: nombreLote,
      archivo,
      url: `audios/${encodeURIComponent(nombreLote)}/${encodeURIComponent(archivo)}?v=${hash}`,
      hash,
      bytes: st.size,
      formato: ext.slice(1),
      tipo: TIPOS_AUDIO.get(ext),
    };
    for (const campo of CAMPOS) {
      const v = textoLimpio(datos[campo]) || textoLimpio(predeterminado[campo]);
      if (v) audio[campo] = v;
    }
    if (!audio.grupo) audio.grupo = inferirGrupo(archivo);
    audios.push(audio);
  }

  let fecha = textoLimpio(meta.fecha);
  if (fecha && !FECHA.test(fecha)) {
    avisos.push({ nivel: 'aviso', mensaje: `${nombreLote}/lote.json: "fecha" debe tener la forma AAAA-MM-DD.` });
    fecha = '';
  }
  if (!fecha) fecha = (nombreLote.match(/^(\d{4}-\d{2}-\d{2})/) || [])[1] || '';
  if (!fecha && mtimeMax) fecha = new Date(mtimeMax).toISOString().slice(0, 10);

  if (audios.length === 0) {
    avisos.push({ nivel: 'aviso', mensaje: `${nombreLote}: la carpeta no tiene audios.` });
  }

  return {
    id: nombreLote,
    titulo: textoLimpio(meta.titulo) || nombreLote,
    descripcion: textoLimpio(meta.descripcion),
    fecha,
    audios,
  };
}

export async function generarManifiesto({ publico = PUBLICO, raiz = RAIZ } = {}) {
  const avisos = [];
  const dirAudios = path.join(publico, 'audios');
  let entradas = [];
  try {
    entradas = await fs.readdir(dirAudios, { withFileTypes: true });
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    avisos.push({ nivel: 'aviso', mensaje: 'No existe la carpeta public/audios; todavía no hay audios.' });
  }

  const lotes = [];
  for (const e of entradas.sort((a, b) => compararNombres(a.name, b.name))) {
    if (e.name.startsWith('.') || e.name.startsWith('_')) continue;
    if (e.isFile()) {
      if (esAudio(e.name)) {
        avisos.push({ nivel: 'aviso', mensaje: `audios/${e.name}: los audios van dentro de una carpeta de lote (p. ej. audios/2026-12-14_gi/); se ignora.` });
      }
      continue;
    }
    if (!e.isDirectory()) continue;
    if (!NOMBRE_LOTE.test(e.name)) {
      avisos.push({ nivel: 'error', mensaje: `audios/${e.name}: nombre de lote no válido (usa letras, números, guiones o puntos).` });
      continue;
    }
    lotes.push(await procesarLote(path.join(dirAudios, e.name), e.name, avisos, raiz));
  }

  // Lo más reciente primero.
  lotes.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || compararNombres(b.id, a.id));

  const firma = createHash('sha256')
    .update(JSON.stringify(lotes))
    .digest('hex')
    .slice(0, 16);

  return { version: 1, generado: new Date().toISOString(), firma, lotes, avisos };
}

export async function escribirManifiesto(opciones = {}) {
  const publico = opciones.publico || PUBLICO;
  const manifiesto = await generarManifiesto(opciones);
  await fs.mkdir(publico, { recursive: true });
  const destino = path.join(publico, 'manifest.json');
  const temporal = `${destino}.${process.pid}.tmp`;
  await fs.writeFile(temporal, JSON.stringify(manifiesto, null, 2) + '\n', 'utf8');
  await fs.rename(temporal, destino);
  return manifiesto;
}

export function imprimirResumen(m) {
  const total = m.lotes.reduce((n, l) => n + l.audios.length, 0);
  console.log(`Manifiesto: ${m.lotes.length} lote(s), ${total} audio(s).`);
  for (const l of m.lotes) console.log(`  · ${l.id} (${l.fecha || 'sin fecha'}): ${l.audios.length} audio(s)`);
  for (const a of m.avisos) console.log(`  ${a.nivel === 'error' ? 'ERROR' : 'aviso'}: ${a.mensaje}`);
}

const esPrincipal = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (esPrincipal) {
  const estricto = process.argv.includes('--estricto');
  escribirManifiesto()
    .then((m) => {
      imprimirResumen(m);
      if (estricto && m.avisos.some((a) => a.nivel === 'error')) process.exit(1);
    })
    .catch((e) => {
      console.error('No se pudo generar el manifiesto:', e);
      process.exit(1);
    });
}
