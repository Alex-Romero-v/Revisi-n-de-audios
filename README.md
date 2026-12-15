# Silabio · revisión de audios

Página para escuchar y validar los audios generados para Silabio (Bien / Mal + comentario).
Se arma sola a partir de las carpetas de audios: **no hay que tocar la página para añadir audios nuevos**.

## Cómo añadir audios nuevos (lo de cada vez)

1. Crea una carpeta de lote dentro de `public/audios/`, por ejemplo `public/audios/2026-12-14_gi/`.
2. Copia ahí los audios (`.mp3`, `.wav`, `.ogg`, `.m4a`, `.webm`, `.flac`, `.opus`).
3. *(Opcional)* añade `lote.json` con los datos de cada audio (ver abajo).
4. Sube los cambios:

   ```
   git add public/audios
   git commit -m "Audios: 2026-12-14_gi"
   git push
   ```

Vercel despliega solo y la página muestra el lote nuevo arriba, con los audios como **pendientes** y la insignia **nuevo**.
Si alguien ya tenía la página abierta, le aparece un aviso «Hay audios nuevos» en menos de un minuto.

### Atajo: el script `agregar`

Copia los audios y escribe `lote.json` por ti:

```
npm run agregar -- --lote 2026-12-14_gi --grupo gi --texto gi --prompt "[tranquila y amable] Jí." --voz cAvMBIZ0VNTU8XdsUpEq --modelo eleven_v4 ruta/gi_toma1.mp3 ruta/gi_toma2.mp3
```

`npm run agregar -- --ayuda` muestra todas las opciones (`--etiqueta`, `--uso`, `--notas`, `--titulo`, `--descripcion`, `--mover`, `--reemplazar`).

### Solo escucharlos, sin publicar

En la página, el botón **«＋ Añadir audios para escuchar»** (o arrastrar archivos encima) los muestra al momento
en ese navegador. No se suben a ningún sitio y desaparecen al recargar.

## lote.json (opcional)

Sin `lote.json` todo funciona: el título es el nombre de la carpeta y la sílaba se deduce del nombre del archivo
(`ge_toma1.mp3` → `ge`; `00_ia_actual.mp3` → `ia`). Con él puedes dar orden y detalles:

```json
{
  "titulo": "Sílaba gi",
  "fecha": "2026-12-14",
  "descripcion": "Nuevas tomas con grafía «Jí.»",
  "predeterminado": { "voz": "cAvMBIZ0VNTU8XdsUpEq", "modelo": "eleven_v4" },
  "audios": {
    "gi_actual.mp3":  { "grupo": "gi", "etiqueta": "actual (mal)", "notas": "se corta al final" },
    "gi_toma1.mp3":   { "grupo": "gi", "etiqueta": "PROPUESTA", "texto": "gi", "prompt": "[tranquila y amable] Jí." }
  }
}
```

Campos por audio: `grupo`, `etiqueta`, `texto`, `uso`, `prompt`, `voz`, `modelo`, `notas` (todos opcionales).
`predeterminado` se aplica a los audios que no indiquen ese campo. Los audios salen en el orden de `audios`;
los que no aparezcan van después, por nombre. Los lotes se ordenan por fecha (lo más reciente arriba);
si no hay `fecha`, se toma del nombre de la carpeta (`AAAA-MM-DD_…`).

Si algo está mal (JSON roto, archivo vacío, audio fuera de una carpeta de lote…), la página lo muestra en un
recuadro de avisos y sigue funcionando con lo demás.

## Revisar

- ▶ reproducir / ↺ repetir, barra para saltar, velocidad 0.75× o 1× para todos.
- ✔ Bien / ✖ Mal / Quitar marca y comentario por audio.
- Filtros (pendientes, bien, mal, con comentario), selector de lote y búsqueda.
- Atajos con una tarjeta seleccionada: `Espacio` reproducir, `R` repetir, `B` bien, `M` mal, `U` quitar,
  `J`/`K` siguiente/anterior, `C` comentar.

Las marcas se guardan **en el navegador** (localStorage) y quedan ligadas al contenido del archivo:
si un audio se regenera con el mismo nombre, vuelve a salir como pendiente.
Para compartirlas: **Copiar resumen** (texto simple), **Copiar Markdown** (tabla y resumen de prompts en `.md`) o **Exportar revisión** (`.json`, se puede **Importar** en otro equipo).

## Probar en tu PC

Requiere Node 18 o superior; no hay dependencias que instalar.

```
npm run dev
```

Abre http://127.0.0.1:4173. El servidor local relee las carpetas en cada carga, así que basta con copiar audios
y pulsar **↻ Actualizar**.

Otros comandos:

- `npm test` — pruebas del generador.
- `npm run verificar` — revisa página y lotes; falla si hay errores (también corre en GitHub Actions).
- `npm run manifiesto` — genera `public/manifest.json` a mano (Vercel lo hace solo en cada despliegue).

## Desplegar en Vercel (una sola vez)

1. Sube este repositorio a GitHub.
2. En Vercel: **Add New → Project → Import** el repositorio. No cambies nada: `vercel.json` ya indica
   el comando (`node scripts/manifiesto.mjs`) y la carpeta de salida (`public`).
3. Desde entonces cada `git push` a la rama principal publica la página actualizada.

## Estructura

```
public/
  index.html, app.js, styles.css   la página (no hace falta editarla)
  audios/<lote>/*.mp3 + lote.json  los audios
  manifest.json                    generado; no se sube a git
scripts/
  manifiesto.mjs   lee public/audios y genera manifest.json
  agregar.mjs      copia audios a un lote y anota lote.json
  servir.mjs       servidor local
  verificar.mjs    comprobaciones antes de publicar
vercel.json        configuración de despliegue y caché
```

## Límites

- El repositorio crece con cada audio (cada sílaba pesa ~10–50 KB, así que caben miles):
  cuando un lote ya esté revisado puedes borrarlo de `public/audios/` (las marcas exportadas siguen sirviendo de registro).
- La página no tiene contraseña: cualquiera con el enlace puede escuchar los audios. Está marcada como `noindex`
  para que no aparezca en buscadores. Si necesitas restringirla, activa *Deployment Protection* en Vercel.
