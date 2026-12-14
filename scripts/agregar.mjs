#!/usr/bin/env node
// Copia audios a public/audios/<lote>/ y anota sus datos en lote.json.
//
// Uso:
//   npm run agregar -- --lote 2026-12-14_gi --grupo gi --texto gi \
//     --prompt "[tranquila y amable] Jí." --voz cAvMBIZ0VNTU8XdsUpEq --modelo eleven_v4 \
//     ruta/gi_toma1.mp3 ruta/gi_toma2.mp3
//
// Opciones (todas opcionales salvo --lote):
//   --lote <nombre>        carpeta del lote (se crea si no existe). Sugerido: AAAA-MM-DD_tema
//   --titulo <texto>       título del lote (solo al crearlo o si se indica)
//   --descripcion <texto>  descripción del lote
//   --grupo, --etiqueta, --texto, --uso, --prompt, --voz, --modelo, --notas
//                          datos que se aplican a todos los audios indicados
//   --mover                mueve los archivos en vez de copiarlos
//   --reemplazar           sobrescribe si ya existe un audio con el mismo nombre

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { CAMPOS, PUBLICO, esAudio, escribirManifiesto, imprimirResumen } from './manifiesto.mjs';

const OPCIONES_TEXTO = new Set(['lote', 'titulo', 'descripcion', ...CAMPOS]);
const BANDERAS = new Set(['mover', 'reemplazar', 'ayuda', 'help', 'h']);

function salir(mensaje) {
  console.error(`Error: ${mensaje}\nUsa --ayuda para ver las opciones.`);
  process.exit(1);
}

function leerArgumentos(argv) {
  const opciones = {};
  const archivos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('-') || a === '-') {
      archivos.push(a);
      continue;
    }
    let [nombre, valor] = a.replace(/^--?/, '').split(/=(.*)/s);
    if (BANDERAS.has(nombre)) {
      opciones[nombre] = true;
      continue;
    }
    if (!OPCIONES_TEXTO.has(nombre)) salir(`opción desconocida «${a}».`);
    if (valor === undefined) {
      valor = argv[++i];
      if (valor === undefined) salir(`falta el valor de --${nombre}.`);
    }
    opciones[nombre] = valor;
  }
  return { opciones, archivos };
}

async function existe(ruta) {
  try {
    await fs.access(ruta);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const { opciones, archivos } = leerArgumentos(process.argv.slice(2));
  if (opciones.ayuda || opciones.help || opciones.h) {
    const fuente = await fs.readFile(new URL(import.meta.url), 'utf8');
    console.log(fuente.split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
    return;
  }

  const lote = (opciones.lote || '').trim();
  if (!lote) salir('indica el lote con --lote (p. ej. --lote 2026-12-14_gi).');
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._ -]*$/u.test(lote)) salir('el nombre del lote solo admite letras, números, guiones, puntos y espacios.');
  if (!archivos.length) salir('indica al menos un archivo de audio.');

  for (const a of archivos) {
    if (!esAudio(a)) salir(`«${a}» no es un audio admitido (mp3, wav, ogg, m4a, aac, webm, flac, opus).`);
    let st;
    try {
      st = await fs.stat(a);
    } catch {
      salir(`no existe «${a}».`);
    }
    if (!st.isFile() || st.size === 0) salir(`«${a}» está vacío o no es un archivo.`);
  }

  const dirLote = path.join(PUBLICO, 'audios', lote);
  await fs.mkdir(dirLote, { recursive: true });
  const rutaMeta = path.join(dirLote, 'lote.json');

  let meta = {};
  if (await existe(rutaMeta)) {
    try {
      meta = JSON.parse((await fs.readFile(rutaMeta, 'utf8')).replace(/^﻿/, ''));
    } catch (e) {
      salir(`${rutaMeta} no es JSON válido (${e.message}); corrígelo antes de agregar.`);
    }
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) salir(`${rutaMeta} debe ser un objeto JSON.`);
  } else {
    const fecha = (lote.match(/^(\d{4}-\d{2}-\d{2})/) || [])[1] || new Date().toISOString().slice(0, 10);
    meta = { titulo: opciones.titulo || lote, fecha, descripcion: opciones.descripcion || '', audios: {} };
  }
  if (opciones.titulo) meta.titulo = opciones.titulo;
  if (opciones.descripcion) meta.descripcion = opciones.descripcion;

  // Normaliza "audios" a objeto para poder añadir.
  if (Array.isArray(meta.audios)) {
    const obj = {};
    for (const item of meta.audios) if (item && item.archivo) obj[item.archivo] = { ...item, archivo: undefined };
    meta.audios = JSON.parse(JSON.stringify(obj));
  } else if (!meta.audios || typeof meta.audios !== 'object') {
    meta.audios = {};
  }

  const datosComunes = {};
  for (const campo of CAMPOS) if (opciones[campo]) datosComunes[campo] = opciones[campo];

  for (const origen of archivos) {
    const nombre = path.basename(origen);
    const destino = path.join(dirLote, nombre);
    if (path.resolve(origen) !== path.resolve(destino)) {
      if ((await existe(destino)) && !opciones.reemplazar) {
        salir(`ya existe ${path.relative(process.cwd(), destino)}. Usa --reemplazar o cambia el nombre.`);
      }
      if (opciones.mover) {
        try {
          await fs.rename(origen, destino);
        } catch (e) {
          if (e.code !== 'EXDEV') throw e;
          await fs.copyFile(origen, destino);
          await fs.unlink(origen);
        }
      } else {
        await fs.copyFile(origen, destino);
      }
    }
    meta.audios[nombre] = { ...(meta.audios[nombre] || {}), ...datosComunes };
    console.log(`✓ ${lote}/${nombre}`);
  }

  const temporal = `${rutaMeta}.${process.pid}.tmp`;
  await fs.writeFile(temporal, JSON.stringify(meta, null, 2) + '\n', 'utf8');
  await fs.rename(temporal, rutaMeta);

  imprimirResumen(await escribirManifiesto());
  console.log('\nListo. Para publicarlo: git add public/audios && git commit -m "Audios: ' + lote + '" && git push');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
