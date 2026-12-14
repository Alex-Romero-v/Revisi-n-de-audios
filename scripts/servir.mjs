#!/usr/bin/env node
// Servidor local sin dependencias: sirve public/ y regenera manifest.json en cada petición,
// así los audios que copies a public/audios/ aparecen con solo pulsar «Actualizar».
//
//   npm run dev            → http://localhost:4173
//   PORT=5000 npm run dev  → otro puerto

import { createReadStream, promises as fs } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { PUBLICO, TIPOS_AUDIO, generarManifiesto } from './manifiesto.mjs';

const PUERTO = Number(process.env.PORT) || 4173;
const HOST = process.env.HOST || '127.0.0.1';

const TIPOS = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.ico', 'image/x-icon'],
  ['.txt', 'text/plain; charset=utf-8'],
  ...TIPOS_AUDIO,
]);

function enviar(res, codigo, cuerpo, tipo = 'text/plain; charset=utf-8') {
  res.writeHead(codigo, { 'Content-Type': tipo, 'Cache-Control': 'no-store' });
  res.end(cuerpo);
}

async function manejar(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return enviar(res, 405, 'Método no permitido');

  let ruta;
  try {
    ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    return enviar(res, 400, 'Ruta no válida');
  }

  if (ruta === '/manifest.json') {
    const m = await generarManifiesto();
    return enviar(res, 200, JSON.stringify(m, null, 2), 'application/json; charset=utf-8');
  }

  if (ruta.endsWith('/')) ruta += 'index.html';
  const archivo = path.resolve(PUBLICO, '.' + ruta);
  if (archivo !== PUBLICO && !archivo.startsWith(PUBLICO + path.sep)) return enviar(res, 403, 'Prohibido');

  let st;
  try {
    st = await fs.stat(archivo);
  } catch {
    return enviar(res, 404, 'No encontrado');
  }
  if (!st.isFile()) return enviar(res, 404, 'No encontrado');

  const tipo = TIPOS.get(path.extname(archivo).toLowerCase()) || 'application/octet-stream';
  const cabeceras = {
    'Content-Type': tipo,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  };

  // Rangos: los navegadores los usan para leer la duración y para saltar dentro del audio.
  const rango = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
  if (rango && (rango[1] || rango[2])) {
    let inicio = rango[1] ? Number(rango[1]) : st.size - Number(rango[2]);
    let fin = rango[1] && rango[2] ? Number(rango[2]) : st.size - 1;
    inicio = Math.max(0, inicio);
    fin = Math.min(st.size - 1, fin);
    if (inicio > fin || inicio >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      return res.end();
    }
    res.writeHead(206, { ...cabeceras, 'Content-Range': `bytes ${inicio}-${fin}/${st.size}`, 'Content-Length': fin - inicio + 1 });
    if (req.method === 'HEAD') return res.end();
    return createReadStream(archivo, { start: inicio, end: fin }).pipe(res);
  }

  res.writeHead(200, { ...cabeceras, 'Content-Length': st.size });
  if (req.method === 'HEAD') return res.end();
  createReadStream(archivo).pipe(res);
}

const servidor = http.createServer((req, res) => {
  manejar(req, res).catch((e) => {
    console.error(e);
    if (!res.headersSent) enviar(res, 500, 'Error interno');
    else res.destroy();
  });
});

servidor.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`El puerto ${PUERTO} está ocupado. Prueba: PORT=4174 npm run dev`);
  else console.error(e);
  process.exit(1);
});

servidor.listen(PUERTO, HOST, () => {
  console.log(`Revisión de audios en http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PUERTO}  (Ctrl+C para salir)`);
});
