// ===== Vista para captura: componente compartido =====
// Overlay de pantalla completa pensado para tomar un screenshot legible desde
// cualquier módulo: título + periodo, bloque de resumen (kpis + detalle
// opcional) arriba, tabla compacta (con o sin agrupación) y pie con sello de
// fecha/hora. Cada módulo solo arma los datos y llama a
// window.VistaCaptura.abrir(config); el diseño (overlay, columnas, paleta,
// responsive) vive únicamente aquí para no duplicarlo por módulo.
//
// config = {
//   titulo,               // texto del <h1>, ej. 'Báscula'
//   periodo,               // texto bajo el título, ej. 'Hoy · 28/09/2026'
//   kpis,                  // opcional: [{ label, valor }] — franja compacta arriba
//   resumenTitulo,          // opcional: encabezado sobre resumenFilas (ej. 'Kg por material')
//   resumenFilas,           // opcional: [{ label, valor }] — tabla de 2 columnas en el bloque resumen
//   resumenEtiquetaLabel,   // opcional: encabezado de la 1a columna de resumenFilas (default 'Concepto')
//   resumenEtiquetaValor,   // opcional: encabezado de la 2a columna de resumenFilas (default 'Valor')
//   resumenSecciones,       // opcional, alternativa a resumenTitulo/resumenFilas cuando se
//                           // necesita más de una tabla label/valor en el bloque resumen:
//                           // [{ titulo, filas: [{label, valor}], etiquetaLabel, etiquetaValor, seleccion }]
//                           // seleccion (opcional, solo pantalla — nunca se imprime): agrega un checkbox por fila,
//                           // una fila de total y el interruptor 'Mostrar solo seleccionados'. Cada fila lleva
//                           // { clave, monto } además de label/valor; seleccion = { marcados: Set de claves
//                           // (compartido con el módulo), alAlternar(clave, marcado), etiquetaTotal, formatoTotal(monto) }.
//                           // El interruptor oculta las filas (y los grupos con la misma `clave`) no marcados y los kpis.
//   columnas,               // [{ clave, etiqueta, alineacion, ancho, truncar, mono, formato(valor, fila) }]
//   filas,                  // [{...}] — filas de la tabla principal, sin agrupar
//   grupos,                 // alternativa a `filas`: [{ encabezado, subtotal, filas, columnas?, clave? }]
//                           // (grupo.columnas, si viene, reemplaza a `columnas` solo en ese bloque)
//   sinTabla,               // opcional: si es true, no arma la tabla y en su lugar muestra `notaSinTabla`
//   notaSinTabla,           // opcional: texto mostrado cuando sinTabla es true
//   vacioMensaje,           // opcional: texto cuando no hay contenido en absoluto
//   tablasExtra             // opcional: [{ titulo, columnas, filas, vacioMensaje }] — tablas
//                           // adicionales de ancho completo debajo de la tabla principal, para
//                           // módulos que necesitan más de una tabla de datos (no label/valor)
//                           // en la misma vista, ej. precios vigentes + ajustes por proveedor.
// }
(function () {
  function generarSelloCaptura() {
    const partes = new Intl.DateTimeFormat('es-MX', {
      timeZone: 'America/Mexico_City',
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
    }).formatToParts(new Date());
    const obtener = (tipo) => partes.find((p) => p.type === tipo).value;
    return `${obtener('day')}/${obtener('month')}/${obtener('year')} ${obtener('hour')}:${obtener('minute')}`;
  }

  function aplicarEstiloColumna(celda, columna) {
    celda.style.textAlign = columna.alineacion || 'left';
    celda.classList.add(columna.truncar === false ? 'captura-col-normal' : 'captura-col-truncar');
    if (columna.mono) celda.classList.add('mono');
  }

  function construirTabla(columnas, filas) {
    const tabla = document.createElement('table');
    tabla.className = 'captura-tabla';

    if (columnas.some((columna) => columna.ancho)) {
      const colgroup = document.createElement('colgroup');
      columnas.forEach((columna) => {
        const col = document.createElement('col');
        if (columna.ancho) col.style.width = columna.ancho;
        colgroup.appendChild(col);
      });
      tabla.appendChild(colgroup);
    }

    const thead = document.createElement('thead');
    const trHead = document.createElement('tr');
    columnas.forEach((columna) => {
      const th = document.createElement('th');
      th.textContent = columna.etiqueta;
      th.style.textAlign = columna.alineacion || 'left';
      trHead.appendChild(th);
    });
    thead.appendChild(trHead);
    tabla.appendChild(thead);

    const tbody = document.createElement('tbody');
    filas.forEach((fila) => {
      const tr = document.createElement('tr');
      columnas.forEach((columna) => {
        const td = document.createElement('td');
        const crudo = fila[columna.clave];
        const valor = columna.formato ? columna.formato(crudo, fila) : crudo;
        td.textContent = valor == null ? '' : valor;
        aplicarEstiloColumna(td, columna);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    tabla.appendChild(tbody);
    return tabla;
  }

  function construirCuerpo(config) {
    const cuerpo = document.createElement('div');
    cuerpo.className = 'captura-cuerpo';

    if (config.sinTabla) {
      const nota = document.createElement('p');
      nota.className = 'captura-vacio';
      nota.textContent = config.notaSinTabla || 'Lista completa disponible en pantalla';
      cuerpo.appendChild(nota);
      return cuerpo;
    }

    const hayGrupos = config.grupos && config.grupos.length > 0;
    const hayFilas = config.filas && config.filas.length > 0;
    if (!hayGrupos && !hayFilas) {
      const vacio = document.createElement('p');
      vacio.className = 'captura-vacio';
      vacio.textContent = config.vacioMensaje || 'Sin registros en este periodo';
      cuerpo.appendChild(vacio);
      return cuerpo;
    }

    if (hayGrupos) {
      config.grupos.forEach((grupo) => {
        const seccion = document.createElement('div');
        seccion.className = 'captura-dia';
        if (grupo.clave !== undefined) seccion.dataset.capturaGrupoClave = grupo.clave;
        const titulo = document.createElement('h3');
        titulo.className = 'captura-dia-titulo';
        titulo.textContent = grupo.subtotal ? `${grupo.encabezado} · ${grupo.subtotal}` : grupo.encabezado;
        seccion.appendChild(titulo);
        seccion.appendChild(construirTabla(grupo.columnas || config.columnas, grupo.filas));
        cuerpo.appendChild(seccion);
      });
    } else {
      cuerpo.appendChild(construirTabla(config.columnas, config.filas));
    }
    return cuerpo;
  }

  function construirResumen(config) {
    // resumenSecciones permite varias tablas label/valor tituladas dentro del
    // mismo bloque (ej. total por proveedor + desglose por forma de pago). Si
    // el módulo solo necesita una, resumenTitulo/resumenFilas siguen
    // funcionando igual (se traducen a una sección única) sin romper a nadie
    // que ya use esa forma corta (ej. Báscula).
    const secciones = config.resumenSecciones && config.resumenSecciones.length > 0
      ? config.resumenSecciones
      : (config.resumenFilas && config.resumenFilas.length > 0
        ? [{
          titulo: config.resumenTitulo,
          filas: config.resumenFilas,
          etiquetaLabel: config.resumenEtiquetaLabel,
          etiquetaValor: config.resumenEtiquetaValor
        }]
        : []);
    const hayKpis = config.kpis && config.kpis.length > 0;
    const haySecciones = secciones.some((seccion) => seccion.filas && seccion.filas.length > 0);
    if (!hayKpis && !haySecciones) return null;

    const contenedor = document.createElement('div');
    contenedor.className = 'captura-resumen';
    const titulo = document.createElement('h2');
    titulo.textContent = 'Resumen';
    contenedor.appendChild(titulo);

    if (hayKpis) {
      const statsDiv = document.createElement('div');
      statsDiv.className = 'captura-resumen-stats';
      config.kpis.forEach((kpi) => {
        const bloque = document.createElement('div');
        bloque.className = 'captura-resumen-stat';
        const valor = document.createElement('span');
        valor.className = 'captura-resumen-stat-valor mono';
        valor.textContent = kpi.valor;
        const etiqueta = document.createElement('span');
        etiqueta.className = 'captura-resumen-stat-etiqueta';
        etiqueta.textContent = kpi.label;
        bloque.appendChild(valor);
        bloque.appendChild(etiqueta);
        statsDiv.appendChild(bloque);
      });
      contenedor.appendChild(statsDiv);
    }

    secciones.forEach((seccion) => {
      if (!seccion.filas || seccion.filas.length === 0) return;
      if (seccion.titulo) {
        const subtitulo = document.createElement('h3');
        subtitulo.className = 'captura-resumen-subtitulo';
        subtitulo.textContent = seccion.titulo;
        contenedor.appendChild(subtitulo);
      }

      if (seccion.seleccion) contenedor.appendChild(construirInterruptorSeleccion());

      const tabla = document.createElement('table');
      tabla.className = 'captura-tabla captura-tabla-resumen';
      const colgroup = document.createElement('colgroup');
      const colLabel = document.createElement('col');
      colLabel.style.width = '60%';
      const colValor = document.createElement('col');
      colValor.style.width = '40%';
      colgroup.appendChild(colLabel);
      colgroup.appendChild(colValor);
      tabla.appendChild(colgroup);
      const etiquetaLabel = seccion.etiquetaLabel || 'Concepto';
      const etiquetaValor = seccion.etiquetaValor || 'Valor';
      tabla.innerHTML += `<thead><tr><th>${etiquetaLabel}</th><th style="text-align:right">${etiquetaValor}</th></tr></thead><tbody></tbody>`;
      const tbody = tabla.querySelector('tbody');
      seccion.filas.forEach((item) => {
        const fila = document.createElement('tr');
        const celdaLabel = document.createElement('td');
        celdaLabel.className = 'captura-col-normal';
        if (seccion.seleccion) {
          fila.dataset.capturaFilaClave = item.clave;
          celdaLabel.appendChild(construirCheckSeleccion(item.clave, seccion.seleccion));
        }
        celdaLabel.appendChild(document.createTextNode(item.label));
        const celdaValor = document.createElement('td');
        celdaValor.className = 'mono';
        celdaValor.style.textAlign = 'right';
        celdaValor.textContent = item.valor;
        fila.appendChild(celdaLabel);
        fila.appendChild(celdaValor);
        tbody.appendChild(fila);
      });
      if (seccion.seleccion) {
        const filaTotal = document.createElement('tr');
        filaTotal.className = 'captura-fila-total-seleccion';
        const etiquetaTotal = document.createElement('td');
        etiquetaTotal.textContent = seccion.seleccion.etiquetaTotal || 'Total seleccionado';
        const valorTotal = document.createElement('td');
        valorTotal.className = 'mono captura-total-seleccion';
        valorTotal.style.textAlign = 'right';
        filaTotal.appendChild(etiquetaTotal);
        filaTotal.appendChild(valorTotal);
        tbody.appendChild(filaTotal);
      }
      contenedor.appendChild(tabla);
    });

    return contenedor;
  }

  function construirCheckSeleccion(clave, seleccion) {
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'captura-no-imprimir captura-check-seleccion';
    check.setAttribute('aria-label', 'Seleccionar');
    check.addEventListener('change', () => {
      seleccion.alAlternar(clave, check.checked);
      sincronizarSeleccion(check.closest('.captura-overlay'));
    });
    return check;
  }

  function construirInterruptorSeleccion() {
    const etiqueta = document.createElement('label');
    etiqueta.className = 'captura-no-imprimir captura-solo-seleccionados';
    const interruptor = document.createElement('input');
    interruptor.type = 'checkbox';
    interruptor.addEventListener('change', () => sincronizarSeleccion(etiqueta.closest('.captura-overlay')));
    etiqueta.appendChild(interruptor);
    etiqueta.appendChild(document.createTextNode(' Mostrar solo seleccionados'));
    return etiqueta;
  }

  // Refleja en el overlay el estado de la selección: checkboxes, filas/bloques ocultos y total seleccionado.
  function sincronizarSeleccion(overlay) {
    const seccion = overlay && overlay.captura && overlay.captura.seccionSeleccion;
    if (!seccion) return;
    const { marcados, formatoTotal } = seccion.seleccion;
    const interruptor = overlay.querySelector('.captura-solo-seleccionados input');
    const soloMarcados = !!(interruptor && interruptor.checked);
    overlay.querySelectorAll('[data-captura-fila-clave]').forEach((fila) => {
      const marcado = marcados.has(fila.dataset.capturaFilaClave);
      fila.querySelector('.captura-check-seleccion').checked = marcado;
      fila.style.display = soloMarcados && !marcado ? 'none' : '';
    });
    overlay.querySelectorAll('[data-captura-grupo-clave]').forEach((bloque) => {
      bloque.style.display = soloMarcados && !marcados.has(bloque.dataset.capturaGrupoClave) ? 'none' : '';
    });
    const stats = overlay.querySelector('.captura-resumen-stats');
    if (stats) stats.style.display = soloMarcados ? 'none' : '';
    const total = seccion.filas
      .filter((item) => marcados.has(item.clave))
      .reduce((suma, item) => suma + Number(item.monto || 0), 0);
    overlay.querySelector('.captura-total-seleccion').textContent = formatoTotal ? formatoTotal(total) : String(total);
  }

  let handlerEscapeCaptura = null;

  function cerrar() {
    const overlay = document.getElementById('vista-captura-overlay');
    if (overlay) overlay.remove();
    if (handlerEscapeCaptura) {
      document.removeEventListener('keydown', handlerEscapeCaptura);
      handlerEscapeCaptura = null;
    }
  }

  function abrir(config) {
    cerrar();

    const overlay = document.createElement('div');
    overlay.id = 'vista-captura-overlay';
    overlay.className = 'captura-overlay';

    const botonCerrar = document.createElement('button');
    botonCerrar.type = 'button';
    botonCerrar.className = 'captura-cerrar';
    botonCerrar.setAttribute('aria-label', 'Cerrar');
    botonCerrar.textContent = '✕';
    botonCerrar.addEventListener('click', cerrar);
    overlay.appendChild(botonCerrar);

    const contenido = document.createElement('div');
    contenido.className = 'captura-contenido';

    const header = document.createElement('header');
    header.className = 'captura-header';
    const titulo = document.createElement('h1');
    titulo.textContent = config.titulo || '';
    header.appendChild(titulo);
    if (config.periodo) {
      const periodo = document.createElement('p');
      periodo.className = 'captura-periodo';
      periodo.textContent = config.periodo;
      header.appendChild(periodo);
    }
    contenido.appendChild(header);

    const hayContenido = config.sinTabla
      || (config.filas && config.filas.length > 0)
      || (config.grupos && config.grupos.length > 0)
      || (config.kpis && config.kpis.length > 0)
      || (config.resumenFilas && config.resumenFilas.length > 0)
      || (config.resumenSecciones && config.resumenSecciones.some((s) => s.filas && s.filas.length > 0));

    if (!hayContenido) {
      contenido.appendChild(construirCuerpo(config));
    } else {
      const resumen = construirResumen(config);
      if (resumen) {
        const layout = document.createElement('div');
        layout.className = 'captura-layout';
        const colResumen = document.createElement('div');
        colResumen.className = 'captura-col-resumen';
        colResumen.appendChild(resumen);
        const colTabla = document.createElement('div');
        colTabla.className = 'captura-col-tickets';
        colTabla.appendChild(construirCuerpo(config));
        layout.appendChild(colResumen);
        layout.appendChild(colTabla);
        contenido.appendChild(layout);
      } else {
        contenido.appendChild(construirCuerpo(config));
      }
    }

    if (config.tablasExtra && config.tablasExtra.length > 0) {
      config.tablasExtra.forEach((seccion) => {
        const bloque = document.createElement('div');
        bloque.className = 'captura-seccion-extra';
        const titulo = document.createElement('h2');
        titulo.textContent = seccion.titulo || '';
        bloque.appendChild(titulo);
        if (seccion.filas && seccion.filas.length > 0) {
          bloque.appendChild(construirTabla(seccion.columnas, seccion.filas));
        } else {
          const vacio = document.createElement('p');
          vacio.className = 'captura-vacio';
          vacio.textContent = seccion.vacioMensaje || 'Sin datos';
          bloque.appendChild(vacio);
        }
        contenido.appendChild(bloque);
      });
    }

    const footer = document.createElement('footer');
    footer.className = 'captura-footer';
    footer.textContent = `Generado el ${generarSelloCaptura()}`;
    contenido.appendChild(footer);

    overlay.appendChild(contenido);
    document.body.appendChild(overlay);

    const seccionSeleccion = (config.resumenSecciones || []).find((seccion) => seccion.seleccion && seccion.filas && seccion.filas.length > 0);
    if (seccionSeleccion) {
      overlay.captura = { seccionSeleccion };
      sincronizarSeleccion(overlay);
    }

    handlerEscapeCaptura = (evento) => {
      if (evento.key === 'Escape') cerrar();
    };
    document.addEventListener('keydown', handlerEscapeCaptura);
  }

  // ===== Piezas comunes para los módulos =====
  // Un solo botón «Vista para captura» con el mismo aspecto en todos los módulos (texto, clase y marca data-vista-captura).
  // Siempre visible: cada módulo decide qué mostrar en la vista según su pestaña o sus filtros (incluido el mensaje de vacío).
  function crearBoton(opciones) {
    const op = typeof opciones === 'function' ? { alAbrir: opciones } : (opciones || {});
    const boton = document.createElement('button');
    boton.type = 'button';
    if (op.id) boton.id = op.id;
    boton.textContent = 'Vista para captura';
    boton.className = 'btn-secondary';
    boton.dataset.vistaCaptura = '1';
    if (op.alAbrir) boton.addEventListener('click', op.alAbrir);
    return boton;
  }

  const NOMBRES_PERIODO = { hoy: 'Hoy', semana: 'Esta Semana', mes: 'Este Mes', ultimos30: 'Últimos 30 días', todos: 'Todos', todas: 'Todas', rango: 'Rango', personalizado: 'Personalizado' };
  const fechaCorta = (iso) => (iso ? window.formatearFecha(iso) : '');

  // Rango de una pestaña de periodo: Hoy, Esta Semana (lunes a domingo), Este Mes (del 1 a hoy) y Últimos 30 días; en Todos, Rango o
  // Personalizado, el de los filtros (puede venir solo Desde o solo Hasta).
  function rangoPeriodo(tabId, filtros) {
    const f = filtros || {};
    const hoy = window.obtenerFechaMexico();
    if (tabId === 'hoy') return { desde: hoy, hasta: hoy };
    if (tabId === 'semana') { const r = window.obtenerRangoSemana(hoy); return { desde: r.inicio, hasta: r.fin }; }
    if (tabId === 'mes') return { desde: window.obtenerInicioMes(), hasta: hoy };
    if (tabId === 'ultimos30') return { desde: window.obtenerInicioUltimos30Dias(), hasta: hoy };
    return { desde: f.desde || '', hasta: f.hasta || '' };
  }

  // Texto de periodo para el encabezado: 'Hoy · 17/12/2026', 'Esta Semana · 14/12/2026 al 20/12/2026', 'Este Mes · …';
  // en Todos/Rango/Personalizado: 'Del a al b', 'Día a', 'Desde a', 'Hasta b' o el nombre de la pestaña si no hay fechas.
  function etiquetaPeriodo(tabId, filtros) {
    const { desde, hasta } = rangoPeriodo(tabId, filtros);
    const nombre = NOMBRES_PERIODO[tabId] || 'Todos';
    if (['hoy', 'semana', 'mes', 'ultimos30'].includes(tabId)) {
      return `${nombre} · ${desde === hasta ? fechaCorta(desde) : `${fechaCorta(desde)} al ${fechaCorta(hasta)}`}`;
    }
    if (desde && hasta) return desde === hasta ? `Día ${fechaCorta(desde)}` : `Del ${fechaCorta(desde)} al ${fechaCorta(hasta)}`;
    if (desde) return `Desde ${fechaCorta(desde)}`;
    if (hasta) return `Hasta ${fechaCorta(hasta)}`;
    return nombre;
  }

  // Vista para captura a partir de la tabla que está en pantalla, para listados que no arman su propia configuración:
  // - quita las columnas de acciones (encabezado vacío o «Acciones», o celdas que solo traen botones/casillas);
  // - en las demás celdas quita botones, casillas y selects, y deja el texto;
  // - solo toma las filas visibles (los detalles desplegables abiertos sí salen; los cerrados no).
  // config: lo mismo que abrir() (titulo, periodo, kpis, resúmenes, vacioMensaje); columnas y filas salen de la tabla.
  function abrirDesdeTabla(tabla, config) {
    const cfg = config || {};
    const encabezados = tabla ? [...tabla.querySelectorAll('thead th')] : [];
    const filasDom = tabla ? [...tabla.querySelectorAll('tbody tr')].filter((tr) => tr.style.display !== 'none' && tr.cells.length > 0) : [];
    const textoCelda = (celda) => {
      if (!celda) return '';
      const copia = celda.cloneNode(true);
      copia.querySelectorAll('button, input, select, textarea, .captura-omitir').forEach((n) => n.remove());
      return copia.textContent.replace(/\s+/g, ' ').trim();
    };
    const soloControles = (i) => filasDom.every((tr) => {
      const celda = tr.cells[i];
      return !celda || textoCelda(celda) === '';
    });
    const columnas = [];
    encabezados.forEach((th, i) => {
      const titulo = textoCelda(th);
      if (!titulo || /^acci[oó]n(es)?$/i.test(titulo) || soloControles(i)) return;
      columnas.push({ clave: `c${i}`, etiqueta: titulo, truncar: false, alineacion: /^(monto|importe|total|saldo|pagado|dinero|entrada|salida|kg|subtotal)/i.test(titulo) ? 'right' : 'left' });
    });
    const filas = filasDom
      .filter((tr) => !(tr.cells.length === 1 && tr.cells[0].colSpan > 1))
      .map((tr) => {
        const fila = {};
        columnas.forEach((c) => { fila[c.clave] = textoCelda(tr.cells[Number(c.clave.slice(1))]); });
        return fila;
      });
    abrir({ ...cfg, columnas, filas: filas.length > 0 ? filas : undefined });
  }

  window.VistaCaptura = { abrir, cerrar, crearBoton, etiquetaPeriodo, rangoPeriodo, abrirDesdeTabla };
})();
