/* Silabio · revisión de audios
 * Lee manifest.json (generado a partir de public/audios/<lote>/) y muestra cada audio
 * para escucharlo y marcarlo como Bien / Mal con comentario. Las marcas se guardan en
 * localStorage, ligadas al contenido del archivo (hash): si un audio se regenera con el
 * mismo nombre, vuelve a quedar pendiente.
 */
'use strict';

(() => {
  const CLAVE_ALMACEN = 'silabio-revision:v1';
  const LOTE_LOCAL = '__locales';
  const INTERVALO_REVISAR_MS = 60_000;

  const ESTADOS = {
    pendiente: 'Pendiente',
    bien: 'Bien',
    mal: 'Mal',
  };

  // ---------------------------------------------------------------- utilidades

  const $ = (sel) => document.querySelector(sel);

  /** Crea un elemento. Los hijos de texto se insertan como texto (nunca como HTML). */
  function h(etiqueta, atributos, ...hijos) {
    const el = document.createElement(etiqueta);
    for (const [k, v] of Object.entries(atributos || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
    for (const hijo of hijos.flat(Infinity)) {
      if (hijo == null || hijo === false) continue;
      el.append(hijo instanceof Node ? hijo : document.createTextNode(String(hijo)));
    }
    return el;
  }

  function formatoBytes(n) {
    if (!Number.isFinite(n)) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1048576).toFixed(2)} MB`;
  }

  function formatoSeg(s) {
    if (!Number.isFinite(s)) return '—';
    return `${s.toFixed(s < 10 ? 2 : 1)} s`;
  }

  function formatoFechaHora(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
  }

  function hoyISO() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function inferirGrupo(nombre) {
    const base = nombre.replace(/\.[^.]+$/, '').replace(/^\d+[_\- ]+/, '');
    const m = base.match(/^[^_\- ]+/);
    return (m ? m[0] : base).toLowerCase();
  }

  function normalizar(t) {
    return String(t || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase();
  }

  let temporizadorNotificacion = 0;
  function notificar(mensaje) {
    let el = $('.notificacion');
    if (!el) {
      el = h('div', { class: 'notificacion', role: 'status' });
      document.body.append(el);
    }
    el.textContent = mensaje;
    clearTimeout(temporizadorNotificacion);
    temporizadorNotificacion = setTimeout(() => el.remove(), 3500);
  }

  // ------------------------------------------------------------------ almacén

  const almacen = (() => {
    let disponible = true;
    try {
      const k = '__silabio_prueba__';
      localStorage.setItem(k, k);
      localStorage.removeItem(k);
    } catch {
      disponible = false;
    }
    let memoria = { revisiones: {}, vistos: {}, preferencias: {} };

    function leer() {
      if (!disponible) return memoria;
      try {
        const d = JSON.parse(localStorage.getItem(CLAVE_ALMACEN) || 'null');
        if (d && typeof d === 'object') {
          return {
            revisiones: d.revisiones && typeof d.revisiones === 'object' ? d.revisiones : {},
            vistos: d.vistos && typeof d.vistos === 'object' ? d.vistos : {},
            preferencias: d.preferencias && typeof d.preferencias === 'object' ? d.preferencias : {},
          };
        }
      } catch {
        /* datos dañados: se empieza de cero */
      }
      return { revisiones: {}, vistos: {}, preferencias: {} };
    }

    function guardar(datos) {
      memoria = datos;
      if (!disponible) return;
      try {
        localStorage.setItem(CLAVE_ALMACEN, JSON.stringify(datos));
      } catch (e) {
        notificar(`No se pudo guardar en este navegador (${e.name}). Exporta la revisión para no perderla.`);
      }
    }

    return { leer, guardar, disponible: () => disponible };
  })();

  const datos = almacen.leer();
  let temporizadorGuardar = 0;
  function guardarPronto() {
    clearTimeout(temporizadorGuardar);
    temporizadorGuardar = setTimeout(() => almacen.guardar(datos), 250);
  }
  window.addEventListener('pagehide', () => {
    clearTimeout(temporizadorGuardar);
    almacen.guardar(datos);
  });

  // ------------------------------------------------------------------- estado

  const estado = {
    manifiesto: null,
    manifiestoPendiente: null,
    locales: [],
    lote: datos.preferencias.lote || '*',
    filtro: datos.preferencias.filtro || 'todos',
    busqueda: '',
    velocidad: Number(datos.preferencias.velocidad) || 1,
    tarjetas: new Map(), // clave → { audio, el, refs }
    activa: null, // clave de la tarjeta seleccionada
  };

  function claveDe(audio) {
    return audio.local ? `local:${audio.archivo}:${audio.bytes}` : `${audio.id}@${audio.hash}`;
  }

  function revisionDe(clave) {
    return datos.revisiones[clave] || null;
  }

  function estadoDe(clave) {
    const r = revisionDe(clave);
    return r && (r.estado === 'bien' || r.estado === 'mal') ? r.estado : 'pendiente';
  }

  function todosLosAudios() {
    const lotes = estado.manifiesto ? estado.manifiesto.lotes : [];
    return [...estado.locales, ...lotes.flatMap((l) => l.audios)];
  }

  function lotesVisibles() {
    const lotes = [];
    if (estado.locales.length) {
      lotes.push({
        id: LOTE_LOCAL,
        titulo: 'Añadidos en este navegador',
        descripcion: 'Solo los ves tú y desaparecen al cerrar o recargar la página. Para publicarlos, súbelos a public/audios/.',
        fecha: hoyISO(),
        audios: estado.locales,
      });
    }
    if (estado.manifiesto) lotes.push(...estado.manifiesto.lotes);
    return estado.lote === '*' ? lotes : lotes.filter((l) => l.id === estado.lote);
  }

  function coincide(audio) {
    const clave = claveDe(audio);
    const e = estadoDe(clave);
    if (estado.filtro === 'comentados') {
      const r = revisionDe(clave);
      if (!r || !r.comentario) return false;
    } else if (estado.filtro !== 'todos' && e !== estado.filtro) {
      return false;
    }
    if (estado.busqueda) {
      const texto = normalizar(
        [audio.archivo, audio.grupo, audio.etiqueta, audio.texto, audio.uso, audio.prompt, audio.notas, audio.lote].join(' ')
      );
      return normalizar(estado.busqueda)
        .split(/\s+/)
        .filter(Boolean)
        .every((p) => texto.includes(p));
    }
    return true;
  }

  // -------------------------------------------------------------- reproductor

  const reproductor = new Audio();
  reproductor.preload = 'auto';
  let claveSonando = null;

  function tarjetaSonando() {
    return claveSonando ? estado.tarjetas.get(claveSonando) : null;
  }

  function aplicarVelocidad() {
    reproductor.playbackRate = estado.velocidad;
    reproductor.defaultPlaybackRate = estado.velocidad;
    for (const b of document.querySelectorAll('#velocidades button')) {
      b.setAttribute('aria-pressed', String(Number(b.dataset.velocidad) === estado.velocidad));
    }
  }

  function pintarTiempo(t) {
    if (!t) return;
    const dur = Number.isFinite(reproductor.duration) && claveSonando === claveDe(t.audio) ? reproductor.duration : t.duracion;
    const actual = claveSonando === claveDe(t.audio) ? reproductor.currentTime : 0;
    t.refs.tiempo.textContent = `${actual.toFixed(1)} s / ${Number.isFinite(dur) ? dur.toFixed(1) + ' s' : '—'}`;
    t.refs.barra.value = Number.isFinite(dur) && dur > 0 ? String(Math.round((actual / dur) * 1000)) : '0';
  }

  function pintarBotonReproducir(t) {
    if (!t) return;
    const sonando = claveSonando === claveDe(t.audio) && !reproductor.paused;
    t.refs.reproducir.textContent = sonando ? '❚❚ Pausa' : '▶ Reproducir';
    t.refs.reproducir.setAttribute('aria-label', sonando ? 'Pausar' : 'Reproducir');
    t.el.classList.toggle('tarjeta--sonando', sonando);
  }

  async function reproducir(clave, { desdeInicio = false, posicion = null } = {}) {
    const t = estado.tarjetas.get(clave);
    if (!t) return;
    const anterior = tarjetaSonando();
    if (claveSonando !== clave) {
      reproductor.pause();
      claveSonando = clave;
      reproductor.src = t.audio.url;
      if (anterior) {
        pintarBotonReproducir(anterior);
        pintarTiempo(anterior);
      }
    } else if (!reproductor.paused && !desdeInicio && posicion == null) {
      reproductor.pause();
      return;
    }
    if (desdeInicio) reproductor.currentTime = 0;
    if (posicion != null) {
      const fijar = () => {
        if (Number.isFinite(reproductor.duration)) reproductor.currentTime = posicion * reproductor.duration;
      };
      if (reproductor.readyState >= 1) fijar();
      else reproductor.addEventListener('loadedmetadata', fijar, { once: true });
    }
    aplicarVelocidad();
    marcarVisto(clave);
    try {
      await reproductor.play();
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      t.el.classList.add('tarjeta--error');
      t.refs.tiempo.textContent = 'No se pudo reproducir';
    }
  }

  for (const evento of ['play', 'pause', 'ended', 'emptied']) {
    reproductor.addEventListener(evento, () => pintarBotonReproducir(tarjetaSonando()));
  }
  reproductor.addEventListener('timeupdate', () => pintarTiempo(tarjetaSonando()));
  reproductor.addEventListener('loadedmetadata', () => {
    const t = tarjetaSonando();
    if (t && Number.isFinite(reproductor.duration)) {
      t.duracion = reproductor.duration;
      t.refs.duracion.textContent = formatoSeg(reproductor.duration);
    }
    reproductor.playbackRate = estado.velocidad;
  });
  reproductor.addEventListener('ended', () => pintarTiempo(tarjetaSonando()));
  reproductor.addEventListener('error', () => {
    const t = tarjetaSonando();
    if (!t || !reproductor.error) return;
    t.el.classList.add('tarjeta--error');
    t.refs.tiempo.textContent = 'Error al cargar el audio';
  });

  // Carga solo los metadatos (duración) de las tarjetas que se ven.
  const observadorDuracion =
    'IntersectionObserver' in window
      ? new IntersectionObserver(
          (entradas) => {
            for (const e of entradas) {
              if (!e.isIntersecting) continue;
              observadorDuracion.unobserve(e.target);
              const t = estado.tarjetas.get(e.target.dataset.clave);
              if (t) medirDuracion(t);
            }
          },
          { rootMargin: '300px' }
        )
      : null;

  function medirDuracion(t) {
    if (Number.isFinite(t.duracion)) return;
    const a = new Audio();
    a.preload = 'metadata';
    const limpiar = () => {
      a.onloadedmetadata = a.onerror = null;
      a.removeAttribute('src');
      a.load();
    };
    a.onloadedmetadata = () => {
      if (Number.isFinite(a.duration)) {
        t.duracion = a.duration;
        t.refs.duracion.textContent = formatoSeg(a.duration);
        if (claveSonando !== claveDe(t.audio)) pintarTiempo(t);
      }
      limpiar();
    };
    a.onerror = () => {
      t.el.classList.add('tarjeta--error');
      t.refs.duracion.textContent = 'no se pudo leer';
      t.refs.tiempo.textContent = 'Error al cargar el audio';
      limpiar();
    };
    a.src = t.audio.url;
  }

  // -------------------------------------------------------------- revisiones

  function marcarVisto(clave) {
    if (datos.vistos[clave]) return;
    datos.vistos[clave] = 1;
    guardarPronto();
    const t = estado.tarjetas.get(clave);
    if (t && t.refs.nuevo) {
      t.refs.nuevo.remove();
      t.refs.nuevo = null;
    }
  }

  function fijarEstado(clave, nuevo) {
    const r = { ...(revisionDe(clave) || {}) };
    if (nuevo === 'pendiente') delete r.estado;
    else r.estado = nuevo;
    r.actualizado = new Date().toISOString();
    if (!r.estado && !r.comentario) delete datos.revisiones[clave];
    else datos.revisiones[clave] = r;
    marcarVisto(clave);
    guardarPronto();
    pintarEstadoTarjeta(clave);
    pintarContadores();
    pintarSelectorLotes();
  }

  function fijarComentario(clave, texto) {
    const r = { ...(revisionDe(clave) || {}) };
    const limpio = texto.trim();
    if (limpio) r.comentario = texto;
    else delete r.comentario;
    r.actualizado = new Date().toISOString();
    if (!r.estado && !r.comentario) delete datos.revisiones[clave];
    else datos.revisiones[clave] = r;
    guardarPronto();
    pintarContadores();
  }

  function pintarEstadoTarjeta(clave) {
    const t = estado.tarjetas.get(clave);
    if (!t) return;
    const e = estadoDe(clave);
    t.el.classList.toggle('tarjeta--bien', e === 'bien');
    t.el.classList.toggle('tarjeta--mal', e === 'mal');
    t.refs.insignia.className = `insignia insignia--${e}`;
    t.refs.insignia.textContent = ESTADOS[e];
    t.refs.bien.setAttribute('aria-pressed', String(e === 'bien'));
    t.refs.mal.setAttribute('aria-pressed', String(e === 'mal'));
    t.refs.quitar.disabled = e === 'pendiente';
  }

  function pintarContadores() {
    const audios = lotesVisibles().flatMap((l) => l.audios);
    const cuenta = { pendiente: 0, bien: 0, mal: 0 };
    let comentados = 0;
    for (const a of audios) {
      const c = claveDe(a);
      cuenta[estadoDe(c)]++;
      const r = revisionDe(c);
      if (r && r.comentario) comentados++;
    }
    const cont = $('#contadores');
    cont.replaceChildren(
      h('span', { class: 'contador' }, `${audios.length} audio${audios.length === 1 ? '' : 's'}`),
      h('span', { class: 'contador contador--pendiente' }, `${cuenta.pendiente} pendiente${cuenta.pendiente === 1 ? '' : 's'}`),
      h('span', { class: 'contador contador--bien' }, `${cuenta.bien} bien`),
      h('span', { class: 'contador contador--mal' }, `${cuenta.mal} mal`),
      h('span', { class: 'contador' }, `${comentados} con comentario`)
    );
  }

  // -------------------------------------------------------------- renderizado

  function crearTarjeta(audio) {
    const clave = claveDe(audio);
    const revision = revisionDe(clave) || {};
    const refs = {};

    const filas = [
      ['Texto esperado', audio.texto],
      ['Uso', audio.uso],
      ['Prompt', audio.prompt, 'mono'],
      ['Voz', audio.voz, 'mono'],
      ['Modelo', audio.modelo, 'mono'],
      ['Notas', audio.notas],
    ].filter(([, v]) => v);

    refs.duracion = h('dd', null, 'calculando…');
    refs.insignia = h('span', { class: 'insignia' });
    refs.nuevo = !audio.local && !datos.vistos[clave] ? h('span', { class: 'insignia insignia--nuevo' }, 'nuevo') : null;
    refs.reproducir = h('button', { type: 'button', class: 'btn-reproducir' }, '▶ Reproducir');
    refs.barra = h('input', { type: 'range', min: '0', max: '1000', value: '0', step: '1', 'aria-label': 'Posición' });
    refs.tiempo = h('span', { class: 'tarjeta__tiempo' }, '0.0 s / —');
    refs.bien = h('button', { type: 'button', class: 'btn-bien', 'aria-pressed': 'false' }, '✔ Bien');
    refs.mal = h('button', { type: 'button', class: 'btn-mal', 'aria-pressed': 'false' }, '✖ Mal');
    refs.quitar = h('button', { type: 'button', class: 'btn-quitar' }, 'Quitar marca');
    refs.comentario = h('textarea', { rows: '2', placeholder: '¿Qué se oye mal? ¿Qué cambiarías?' });
    refs.comentario.value = revision.comentario || '';

    const titulo = audio.etiqueta ? `${audio.grupo} · ${audio.etiqueta}` : audio.grupo || audio.archivo;

    const el = h(
      'article',
      { class: 'tarjeta', tabindex: '0', dataset: { clave }, 'aria-label': `${titulo} (${audio.archivo})` },
      h(
        'div',
        { class: 'tarjeta__cabeza' },
        h('div', null, h('h3', { class: 'tarjeta__titulo' }, titulo), h('p', { class: 'tarjeta__archivo' }, audio.archivo)),
        h(
          'div',
          { class: 'insignias' },
          audio.local ? h('span', { class: 'insignia insignia--local' }, 'local') : null,
          refs.nuevo,
          refs.insignia
        )
      ),
      h(
        'dl',
        { class: 'datos' },
        filas.map(([k, v, clase]) => [h('dt', null, k), h('dd', { class: clase }, v)]),
        h('dt', null, 'Duración'),
        refs.duracion,
        h('dt', null, 'Tamaño'),
        h('dd', null, formatoBytes(audio.bytes)),
        h('dt', null, 'Formato'),
        h('dd', null, audio.formato || '—')
      ),
      h(
        'div',
        { class: 'reproduccion' },
        refs.reproducir,
        h('button', { type: 'button', class: 'btn-repetir', onclick: () => reproducir(clave, { desdeInicio: true }) }, '↺ Repetir'),
        refs.barra,
        refs.tiempo
      ),
      h('div', { class: 'veredicto' }, refs.bien, refs.mal, refs.quitar),
      h('label', { class: 'comentario' }, 'Comentario', refs.comentario)
    );

    refs.reproducir.addEventListener('click', () => reproducir(clave));
    refs.barra.addEventListener('input', () => {
      const pos = Number(refs.barra.value) / 1000;
      if (claveSonando === clave && Number.isFinite(reproductor.duration)) {
        reproductor.currentTime = pos * reproductor.duration;
      } else {
        reproducir(clave, { posicion: pos });
      }
    });
    refs.bien.addEventListener('click', () => fijarEstado(clave, estadoDe(clave) === 'bien' ? 'pendiente' : 'bien'));
    refs.mal.addEventListener('click', () => fijarEstado(clave, estadoDe(clave) === 'mal' ? 'pendiente' : 'mal'));
    refs.quitar.addEventListener('click', () => fijarEstado(clave, 'pendiente'));
    let temporizadorComentario = 0;
    refs.comentario.addEventListener('input', () => {
      clearTimeout(temporizadorComentario);
      temporizadorComentario = setTimeout(() => fijarComentario(clave, refs.comentario.value), 300);
    });
    refs.comentario.addEventListener('blur', () => {
      clearTimeout(temporizadorComentario);
      fijarComentario(clave, refs.comentario.value);
    });
    el.addEventListener('focusin', () => activar(clave, { enfocar: false }));
    el.addEventListener('pointerdown', () => activar(clave, { enfocar: false }));

    const t = { audio, el, refs, duracion: NaN };
    estado.tarjetas.set(clave, t);
    if (observadorDuracion) observadorDuracion.observe(el);
    else medirDuracion(t);
    return t;
  }

  function render() {
    const lista = $('#lista');
    if (observadorDuracion) observadorDuracion.disconnect();
    const sonando = claveSonando;
    estado.tarjetas.clear();

    if (!estado.manifiesto && !estado.locales.length) {
      lista.replaceChildren();
      pintarContadores();
      return;
    }

    const fragmento = document.createDocumentFragment();
    let mostrados = 0;
    for (const lote of lotesVisibles()) {
      const audios = lote.audios.filter(coincide);
      if (!audios.length) continue;
      mostrados += audios.length;

      const grupos = new Map();
      for (const a of audios) {
        const g = a.grupo || '—';
        if (!grupos.has(g)) grupos.set(g, []);
        grupos.get(g).push(a);
      }

      const seccion = h(
        'section',
        { class: 'lote', 'aria-labelledby': `lote-${lote.id}` },
        h('h2', { class: 'lote__titulo', id: `lote-${lote.id}` }, lote.titulo),
        h(
          'p',
          { class: 'lote__meta' },
          [lote.fecha, `${lote.audios.length} audio${lote.audios.length === 1 ? '' : 's'}`, lote.descripcion].filter(Boolean).join(' · ')
        )
      );
      for (const [grupo, lista] of grupos) {
        const revisados = lista.filter((a) => estadoDe(claveDe(a)) !== 'pendiente').length;
        seccion.append(
          h(
            'div',
            { class: 'grupo' },
            h('h3', { class: 'grupo__titulo' }, grupo, h('small', null, `${revisados}/${lista.length} revisados`)),
            h('div', { class: 'tarjetas' }, lista.map((a) => crearTarjeta(a).el))
          )
        );
      }
      fragmento.append(seccion);
    }

    if (!mostrados) {
      const hayAudios = lotesVisibles().some((l) => l.audios.length);
      fragmento.append(
        h(
          'p',
          { class: 'vacio' },
          hayAudios
            ? 'Ningún audio coincide con el filtro o la búsqueda.'
            : 'Todavía no hay audios. Súbelos a public/audios/<lote>/ o añádelos con el botón «Añadir audios para escuchar».'
        )
      );
    }
    lista.replaceChildren(fragmento);

    for (const [clave] of estado.tarjetas) pintarEstadoTarjeta(clave);
    if (sonando && estado.tarjetas.has(sonando)) {
      pintarBotonReproducir(estado.tarjetas.get(sonando));
      pintarTiempo(estado.tarjetas.get(sonando));
    } else if (sonando) {
      reproductor.pause();
      claveSonando = null;
    }
    if (estado.activa && estado.tarjetas.has(estado.activa)) {
      estado.tarjetas.get(estado.activa).el.classList.add('tarjeta--activa');
    } else {
      estado.activa = null;
    }
    pintarContadores();
  }

  function pintarSelectorLotes() {
    const sel = $('#sel-lote');
    const lotes = [];
    if (estado.locales.length) lotes.push({ id: LOTE_LOCAL, titulo: 'Añadidos en este navegador', audios: estado.locales });
    if (estado.manifiesto) lotes.push(...estado.manifiesto.lotes);
    if (estado.lote !== '*' && !lotes.some((l) => l.id === estado.lote)) estado.lote = '*';
    const total = lotes.reduce((n, l) => n + l.audios.length, 0);
    sel.replaceChildren(
      h('option', { value: '*' }, `Todos los lotes (${total})`),
      ...lotes.map((l) => {
        const pend = l.audios.filter((a) => estadoDe(claveDe(a)) === 'pendiente').length;
        return h('option', { value: l.id }, `${l.titulo} — ${pend} pend. de ${l.audios.length}`);
      })
    );
    sel.value = estado.lote;
  }

  function pintarFiltros() {
    for (const b of document.querySelectorAll('#filtros button')) {
      b.setAttribute('aria-pressed', String(b.dataset.filtro === estado.filtro));
    }
  }

  function pintarAvisos() {
    const avisos = (estado.manifiesto && estado.manifiesto.avisos) || [];
    const caja = $('#avisos');
    caja.hidden = !avisos.length;
    if (!avisos.length) return;
    const errores = avisos.filter((a) => a.nivel === 'error').length;
    $('#avisos-resumen').textContent = `${avisos.length} aviso${avisos.length === 1 ? '' : 's'} al leer las carpetas de audios${
      errores ? ` (${errores} error${errores === 1 ? '' : 'es'})` : ''
    }`;
    $('#avisos-lista').replaceChildren(...avisos.map((a) => h('li', { class: a.nivel }, a.mensaje)));
  }

  function pintarEstadoManifiesto(texto) {
    const m = estado.manifiesto;
    $('#estado-manifiesto').textContent =
      texto || (m ? `Publicado: ${formatoFechaHora(m.generado)}${almacen.disponible() ? '' : ' · las marcas no se guardarán al cerrar'}` : '');
  }

  function persistirPreferencias() {
    datos.preferencias = { lote: estado.lote, filtro: estado.filtro, velocidad: estado.velocidad };
    guardarPronto();
  }

  // -------------------------------------------------------------- manifiesto

  async function pedirManifiesto() {
    const r = await fetch(`manifest.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const m = await r.json();
    if (!m || !Array.isArray(m.lotes)) throw new Error('formato inesperado');
    return m;
  }

  function aplicarManifiesto(m) {
    estado.manifiesto = m;
    estado.manifiestoPendiente = null;
    $('#aviso-nuevos').hidden = true;
    pintarSelectorLotes();
    pintarAvisos();
    pintarEstadoManifiesto();
    render();
  }

  async function cargar({ silencioso = false } = {}) {
    if (location.protocol === 'file:') {
      pintarEstadoManifiesto('Abre la página con «npm run dev» (o desde Vercel), no como archivo.');
      return;
    }
    if (!silencioso) pintarEstadoManifiesto('Cargando…');
    try {
      aplicarManifiesto(await pedirManifiesto());
      if (!silencioso) notificar('Lista actualizada.');
    } catch (e) {
      pintarEstadoManifiesto(`No se pudo leer manifest.json (${e.message}).`);
      if (!estado.manifiesto) render();
    }
  }

  async function revisarCambios() {
    if (document.hidden || location.protocol === 'file:' || !estado.manifiesto) return;
    try {
      const m = await pedirManifiesto();
      if (m.firma && m.firma !== estado.manifiesto.firma) {
        estado.manifiestoPendiente = m;
        $('#aviso-nuevos').hidden = false;
      }
    } catch {
      /* sin conexión: se reintenta luego */
    }
  }

  // ---------------------------------------------------- audios locales (drop)

  function anadirLocales(archivos) {
    let nuevos = 0;
    for (const f of archivos) {
      const esAudio = (f.type && f.type.startsWith('audio/')) || /\.(mp3|wav|ogg|oga|opus|m4a|aac|webm|flac)$/i.test(f.name);
      if (!esAudio) continue;
      const audio = {
        local: true,
        id: `${LOTE_LOCAL}/${f.name}`,
        lote: LOTE_LOCAL,
        archivo: f.name,
        grupo: inferirGrupo(f.name),
        bytes: f.size,
        formato: (f.name.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase(),
        url: URL.createObjectURL(f),
      };
      const previo = estado.locales.findIndex((a) => claveDe(a) === claveDe(audio));
      if (previo >= 0) {
        URL.revokeObjectURL(estado.locales[previo].url);
        estado.locales[previo] = audio;
      } else {
        estado.locales.push(audio);
        nuevos++;
      }
    }
    if (!nuevos && !archivos.length) return;
    pintarSelectorLotes();
    render();
    notificar(nuevos ? `${nuevos} audio${nuevos === 1 ? '' : 's'} añadido${nuevos === 1 ? '' : 's'} para escuchar.` : 'No había audios nuevos en la selección.');
    const primero = document.querySelector(`[data-clave^="local:"]`);
    if (primero) primero.scrollIntoView({ block: 'nearest' });
  }

  // ------------------------------------------------------- exportar/importar

  function filasRevision() {
    const filas = [];
    for (const a of todosLosAudios()) {
      const clave = claveDe(a);
      const r = revisionDe(clave) || {};
      filas.push({
        clave,
        lote: a.local ? '(local)' : a.lote,
        archivo: a.archivo,
        grupo: a.grupo || '',
        etiqueta: a.etiqueta || '',
        texto: a.texto || '',
        prompt: a.prompt || '',
        voz: a.voz || '',
        modelo: a.modelo || '',
        hash: a.hash || '',
        estado: estadoDe(clave),
        comentario: r.comentario || '',
        actualizado: r.actualizado || '',
      });
    }
    return filas;
  }

  function exportar() {
    const contenido = {
      tipo: 'silabio-revision-audios',
      version: 1,
      exportado: new Date().toISOString(),
      pagina: location.origin + location.pathname,
      firma: estado.manifiesto ? estado.manifiesto.firma : null,
      revisiones: filasRevision(),
    };
    const blob = new Blob([JSON.stringify(contenido, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `revision-audios-${hoyISO()}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function textoResumen() {
    const filas = filasRevision();
    const porLote = new Map();
    for (const f of filas) {
      if (!porLote.has(f.lote)) porLote.set(f.lote, []);
      porLote.get(f.lote).push(f);
    }
    const lineas = [`Revisión de audios Silabio — ${new Date().toLocaleString('es-MX')}`];
    for (const [lote, lista] of porLote) {
      const pend = lista.filter((f) => f.estado === 'pendiente').length;
      lineas.push('', `## ${lote} (${lista.length - pend}/${lista.length} revisados)`);
      for (const f of lista) {
        if (f.estado === 'pendiente' && !f.comentario) continue;
        const etiqueta = f.estado === 'pendiente' ? 'PENDIENTE' : f.estado.toUpperCase();
        lineas.push(`- ${f.archivo} — ${etiqueta}${f.comentario ? ` — ${f.comentario.trim().replace(/\s*\n\s*/g, ' / ')}` : ''}`);
      }
      if (pend) lineas.push(`- (${pend} sin revisar)`);
    }
    return lineas.join('\n');
  }

  function escaparCeldaMd(texto) {
    return String(texto || '')
      .trim()
      .replace(/\|/g, '\\|')
      .replace(/\s*\r?\n\s*/g, ' / ');
  }

  function tituloDeLote(idLote) {
    if (idLote === '(local)') return 'Añadidos en este navegador';
    const l = estado.manifiesto && estado.manifiesto.lotes.find((x) => x.id === idLote);
    return l && l.titulo ? l.titulo : idLote;
  }

  function textoMarkdown() {
    const filas = filasRevision();
    const bien = filas.filter((f) => f.estado === 'bien').length;
    const mal = filas.filter((f) => f.estado === 'mal').length;
    const pend = filas.length - bien - mal;

    const porLote = new Map();
    for (const f of filas) {
      if (!porLote.has(f.lote)) porLote.set(f.lote, []);
      porLote.get(f.lote).push(f);
    }

    const etiquetaEstado = {
      bien: '✅ Bien',
      mal: '❌ Mal',
      pendiente: '⏳ Pendiente',
    };

    const lineas = [
      '# Revisión de audios Silabio',
      '',
      `- **Fecha:** ${new Date().toLocaleString('es-MX')}`,
      `- **Página:** ${location.origin + location.pathname}`,
      `- **Totales:** ${filas.length} audios · ${bien} bien · ${mal} mal · ${pend} pendientes`,
    ];

    for (const [lote, lista] of porLote) {
      const lBien = lista.filter((f) => f.estado === 'bien').length;
      const lMal = lista.filter((f) => f.estado === 'mal').length;
      const lPend = lista.length - lBien - lMal;
      const titulo = tituloDeLote(lote);
      lineas.push(
        '',
        `## ${titulo} (\`${lote}\`)`,
        '',
        `_${lista.length} audios: ${lBien} bien · ${lMal} mal · ${lPend} pendientes_`,
        '',
        '| Grupo | Archivo | Etiqueta | Prompt | Estado | Comentario |',
        '| :--- | :--- | :--- | :--- | :--- | :--- |'
      );
      for (const f of lista) {
        const promptMd = f.prompt ? `\`${escaparCeldaMd(f.prompt).replace(/`/g, "'")}\`` : '—';
        const comentarioMd = f.comentario ? escaparCeldaMd(f.comentario) : '—';
        lineas.push(
          `| ${escaparCeldaMd(f.grupo) || '—'} | \`${escaparCeldaMd(f.archivo)}\` | ${escaparCeldaMd(f.etiqueta) || '—'} | ${promptMd} | ${etiquetaEstado[f.estado]} | ${comentarioMd} |`
        );
      }
    }

    const aprobados = filas.filter((f) => f.estado === 'bien');
    const rechazados = filas.filter((f) => f.estado === 'mal');
    if (aprobados.length || rechazados.length) {
      lineas.push('', '## Resumen para prompts');
      if (aprobados.length) {
        lineas.push('', '### ✅ Aprobados');
        for (const f of aprobados) {
          lineas.push(
            `- **${f.grupo || f.archivo}** (\`${f.archivo}\`): ${f.prompt ? `\`${f.prompt}\`` : '(sin prompt)'}${f.comentario ? ` — ${escaparCeldaMd(f.comentario)}` : ''}`
          );
        }
      }
      if (rechazados.length) {
        lineas.push('', '### ❌ Rechazados');
        for (const f of rechazados) {
          lineas.push(
            `- **${f.grupo || f.archivo}** (\`${f.archivo}\`): ${f.prompt ? `\`${f.prompt}\`` : '(sin prompt)'}${f.comentario ? ` — ${escaparCeldaMd(f.comentario)}` : ''}`
          );
        }
      }
    }

    return lineas.join('\n');
  }

  async function copiarTexto(texto, mensajeOk) {
    try {
      await navigator.clipboard.writeText(texto);
      notificar(mensajeOk);
    } catch {
      const area = h('textarea', { style: 'position:fixed;opacity:0' });
      area.value = texto;
      document.body.append(area);
      area.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      area.remove();
      notificar(ok ? mensajeOk : 'No se pudo copiar; usa «Exportar revisión».');
    }
  }

  async function copiarResumen() {
    await copiarTexto(textoResumen(), 'Resumen copiado. Pégalo donde lo necesites.');
  }

  async function copiarMarkdown() {
    await copiarTexto(textoMarkdown(), 'Revisión en Markdown copiada al portapapeles.');
  }

  async function importar(archivo) {
    try {
      const d = JSON.parse(await archivo.text());
      const lista = Array.isArray(d) ? d : d && Array.isArray(d.revisiones) ? d.revisiones : null;
      if (!lista) throw new Error('no parece una revisión exportada');
      let n = 0;
      for (const f of lista) {
        if (!f || typeof f.clave !== 'string') continue;
        const r = {};
        if (f.estado === 'bien' || f.estado === 'mal') r.estado = f.estado;
        if (typeof f.comentario === 'string' && f.comentario.trim()) r.comentario = f.comentario;
        if (!r.estado && !r.comentario) continue;
        r.actualizado = typeof f.actualizado === 'string' && f.actualizado ? f.actualizado : new Date().toISOString();
        const actual = datos.revisiones[f.clave];
        if (actual && actual.actualizado && actual.actualizado > r.actualizado) continue; // gana lo más reciente
        datos.revisiones[f.clave] = r;
        n++;
      }
      almacen.guardar(datos);
      pintarSelectorLotes();
      render();
      notificar(`${n} revisión${n === 1 ? '' : 'es'} importada${n === 1 ? '' : 's'}.`);
    } catch (e) {
      notificar(`No se pudo importar: ${e.message}`);
    }
  }

  // ------------------------------------------------------------- navegación

  function clavesEnOrden() {
    return [...document.querySelectorAll('.tarjeta')].map((el) => el.dataset.clave);
  }

  function activar(clave, { enfocar = true } = {}) {
    if (estado.activa && estado.activa !== clave) {
      const previa = estado.tarjetas.get(estado.activa);
      if (previa) previa.el.classList.remove('tarjeta--activa');
    }
    estado.activa = clave;
    const t = estado.tarjetas.get(clave);
    if (!t) return;
    t.el.classList.add('tarjeta--activa');
    if (enfocar) {
      t.el.focus({ preventScroll: true });
      t.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function mover(paso) {
    const claves = clavesEnOrden();
    if (!claves.length) return;
    const i = claves.indexOf(estado.activa);
    const j = i < 0 ? (paso > 0 ? 0 : claves.length - 1) : Math.min(claves.length - 1, Math.max(0, i + paso));
    activar(claves[j]);
  }

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const objetivo = e.target;
    const escribiendo =
      objetivo instanceof HTMLTextAreaElement ||
      objetivo instanceof HTMLSelectElement ||
      (objetivo instanceof HTMLInputElement && objetivo.type !== 'range');
    if (escribiendo) {
      if (e.key === 'Escape' && objetivo instanceof HTMLTextAreaElement) {
        const tarjeta = objetivo.closest('.tarjeta');
        if (tarjeta) tarjeta.focus();
      }
      return;
    }
    const tecla = e.key.toLowerCase();
    if (tecla === 'j' || e.key === 'ArrowDown') return e.preventDefault(), mover(1);
    if (tecla === 'k' || e.key === 'ArrowUp') return e.preventDefault(), mover(-1);
    const clave = estado.activa;
    if (!clave || !estado.tarjetas.has(clave)) return;
    if (objetivo instanceof HTMLButtonElement && (e.key === ' ' || e.key === 'Enter')) return; // el botón ya actúa
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      reproducir(clave);
    } else if (tecla === 'r') reproducir(clave, { desdeInicio: true });
    else if (tecla === 'b') fijarEstado(clave, 'bien');
    else if (tecla === 'm') fijarEstado(clave, 'mal');
    else if (tecla === 'u') fijarEstado(clave, 'pendiente');
    else if (tecla === 'c') {
      e.preventDefault();
      estado.tarjetas.get(clave).refs.comentario.focus();
    }
  });

  // ---------------------------------------------------------------- eventos

  $('#sel-lote').addEventListener('change', (e) => {
    estado.lote = e.target.value;
    persistirPreferencias();
    render();
  });
  $('#filtros').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-filtro]');
    if (!b) return;
    estado.filtro = b.dataset.filtro;
    pintarFiltros();
    persistirPreferencias();
    render();
  });
  $('#velocidades').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-velocidad]');
    if (!b) return;
    estado.velocidad = Number(b.dataset.velocidad) || 1;
    aplicarVelocidad();
    persistirPreferencias();
  });
  let temporizadorBusqueda = 0;
  $('#buscar').addEventListener('input', (e) => {
    clearTimeout(temporizadorBusqueda);
    temporizadorBusqueda = setTimeout(() => {
      estado.busqueda = e.target.value.trim();
      render();
    }, 150);
  });
  $('#btn-actualizar').addEventListener('click', () => cargar());
  $('#btn-aplicar-nuevos').addEventListener('click', () => {
    if (estado.manifiestoPendiente) aplicarManifiesto(estado.manifiestoPendiente);
  });
  $('#btn-exportar').addEventListener('click', exportar);
  $('#btn-copiar').addEventListener('click', copiarResumen);
  $('#btn-copiar-md').addEventListener('click', copiarMarkdown);
  $('#in-importar').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) importar(f);
    e.target.value = '';
  });
  $('#in-locales').addEventListener('change', (e) => {
    anadirLocales([...(e.target.files || [])]);
    e.target.value = '';
  });

  // Arrastrar y soltar en cualquier parte de la página.
  let profundidadArrastre = 0;
  const llevaArchivos = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!llevaArchivos(e)) return;
    e.preventDefault();
    profundidadArrastre++;
    $('#soltar').hidden = false;
  });
  window.addEventListener('dragover', (e) => {
    if (llevaArchivos(e)) e.preventDefault();
  });
  window.addEventListener('dragleave', (e) => {
    if (!llevaArchivos(e)) return;
    profundidadArrastre = Math.max(0, profundidadArrastre - 1);
    if (!profundidadArrastre) $('#soltar').hidden = true;
  });
  window.addEventListener('drop', (e) => {
    if (!llevaArchivos(e)) return;
    e.preventDefault();
    profundidadArrastre = 0;
    $('#soltar').hidden = true;
    anadirLocales([...e.dataTransfer.files]);
  });

  // Sincroniza marcas hechas en otra pestaña.
  window.addEventListener('storage', (e) => {
    if (e.key !== CLAVE_ALMACEN) return;
    const nuevos = almacen.leer();
    datos.revisiones = nuevos.revisiones;
    datos.vistos = nuevos.vistos;
    for (const [clave, t] of estado.tarjetas) {
      pintarEstadoTarjeta(clave);
      if (document.activeElement !== t.refs.comentario) {
        t.refs.comentario.value = (revisionDe(clave) || {}).comentario || '';
      }
    }
    pintarContadores();
  });

  document.addEventListener('visibilitychange', revisarCambios);
  setInterval(revisarCambios, INTERVALO_REVISAR_MS);

  // ----------------------------------------------------------------- inicio

  pintarFiltros();
  aplicarVelocidad();
  cargar({ silencioso: true });
})();
