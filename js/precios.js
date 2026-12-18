(function () {

// Un registro guardado puede traer un nombre anterior a un alias (p. ej. 'P.P MOLIDO' cuando el
// nombre oficial pasa a ser 'P.P. MOLIDO'). Todas las comparaciones de material se hacen por nombre
// normalizado en ambos lados y NO se reescribe nada de lo guardado: así el historial de un material
// es una sola serie aunque sus documentos hayan sido guardados con nombres distintos.
function nombreNormalizado(material) {
  return window.normalizarMaterial(material);
}

function precioVigentePorMaterial(precios, hoy) {
  const mapa = new Map();
  precios.forEach((p) => {
    if (p.fechaInicio > hoy) return;
    if (p.fechaFin !== null && p.fechaFin < hoy) return;
    const clave = nombreNormalizado(p.material);
    const actual = mapa.get(clave);
    if (!actual || p.fechaInicio > actual.fechaInicio) {
      // Copia con el nombre normalizado para mostrarlo; el documento guardado no se modifica.
      mapa.set(clave, { ...p, material: clave });
    }
  });
  return Array.from(mapa.values()).sort((a, b) => a.material.localeCompare(b.material));
}

function precioVigenteAbiertoPorMaterial(precios, material) {
  const clave = nombreNormalizado(material);
  return precios.find((p) => nombreNormalizado(p.material) === clave && p.fechaFin === null) || null;
}

function materialesConPrecio(precios) {
  const set = new Set();
  precios.forEach((p) => set.add(nombreNormalizado(p.material)));
  return Array.from(set);
}

function encontrarPrecioContenedor(precios, material, fecha) {
  const clave = nombreNormalizado(material);
  return precios.find((p) =>
    nombreNormalizado(p.material) === clave &&
    p.fechaInicio < fecha &&
    (p.fechaFin === null || p.fechaFin >= fecha)
  ) || null;
}

function construirNuevoPrecio(datos, precios) {
  const material = window.normalizarMaterial(datos.material);
  if (!material) {
    throw new Error('El material es obligatorio');
  }
  const precio = Number(datos.precio);
  if (!Number.isFinite(precio) || precio <= 0) {
    throw new Error('El precio debe ser un número mayor a 0');
  }
  if (window.precioExcedeDecimales(precio)) {
    throw new Error(`${window.MENSAJE_PRECIO_DECIMALES} (${datos.precio})`);
  }
  const fechaInicio = datos.fechaInicio;
  if (!fechaInicio) {
    throw new Error('La fecha de vigencia es obligatoria');
  }

  const historial = (precios || []).filter((p) => nombreNormalizado(p.material) === material);

  const coincidenciaExacta = historial.find((p) => p.fechaInicio === fechaInicio);
  if (coincidenciaExacta) {
    throw new Error(`Ya existe un precio para ${material} que inicia exactamente el ${window.formatearFecha(fechaInicio)}. Elimínalo desde el historial si quieres reemplazarlo.`);
  }

  // TODOS los registros del material que contienen la nueva fecha (abiertos o con fechaFin posterior) se cierran un día antes. Antes
  // se cerraba solo el primero que apareciera: un duplicado abierto quedaba vivo y seguía ganando a las fechas posteriores.
  const contenedores = encontrarPreciosContenedores(historial, material, fechaInicio);
  const posteriores = historial.filter((p) => p.fechaInicio > fechaInicio);

  // Si los registros posteriores ya se traslapan entre sí, cerrar los contenedores no deja el historial limpio: se bloquea.
  const traslapesPosteriores = detectarTraslapes(posteriores);
  if (traslapesPosteriores.length > 0) {
    const fechas = traslapesPosteriores[0].registros.map((r) => window.formatearFecha(r.fechaInicio)).join(' y ');
    throw new Error(`${material} ya tiene vigencias traslapadas posteriores al ${window.formatearFecha(fechaInicio)} (inician el ${fechas}). Corrígelas en Admin > Traslapes de precios antes de dar de alta este precio.`);
  }

  const diaAnterior = window.restarUnDia(fechaInicio);
  const cierres = contenedores.map((c) => ({ id: c.id, fechaFin: diaAnterior }));

  // El nuevo hereda el resto del rango de lo que cierra: sin fin si alguno de los contenedores estaba abierto; si no, el fin más lejano.
  let fechaFin = null;
  if (contenedores.length > 0 && contenedores.every((c) => c.fechaFin !== null && c.fechaFin !== undefined)) {
    fechaFin = contenedores.map((c) => c.fechaFin).sort().pop();
  }
  // Nunca invade al siguiente precio que ya existe.
  const siguiente = posteriores.slice().sort((a, b) => (a.fechaInicio < b.fechaInicio ? -1 : 1))[0];
  if (siguiente && (fechaFin === null || fechaFin >= siguiente.fechaInicio)) {
    fechaFin = window.restarUnDia(siguiente.fechaInicio);
  }

  const nuevo = {
    material,
    precio,
    fechaInicio,
    fechaFin,
    notas: (datos.notas || '').toString().trim()
  };
  // `cierre` (el primero) se conserva para quien solo lee uno; `cierres` trae todos.
  return { cierre: cierres[0] || null, cierres, nuevo };
}

function encontrarPreciosContenedores(precios, material, fecha) {
  const clave = nombreNormalizado(material);
  return (precios || []).filter((p) =>
    nombreNormalizado(p.material) === clave &&
    p.fechaInicio < fecha &&
    (p.fechaFin === null || p.fechaFin === undefined || p.fechaFin >= fecha)
  );
}

// ── Traslapes de vigencia ───────────────────────────────────────────────────────────────────────────────────────────────────
// Dos registros del mismo material se traslapan si comparten al menos un día (fechaFin null = abierto). Solo lectura: no escribe nada.
function finDeVigencia(p) {
  return p.fechaFin === null || p.fechaFin === undefined ? '9999-12-31' : p.fechaFin;
}

function vigenciasSeTraslapan(a, b) {
  return a.fechaInicio <= finDeVigencia(b) && b.fechaInicio <= finDeVigencia(a);
}

// Devuelve un grupo por cada conjunto de registros de un mismo material que se traslapan (directa o encadenadamente):
// [{ material, registros (por fechaInicio), duplicadoExacto }]. Un duplicado exacto es el mismo material con la misma fechaInicio.
function detectarTraslapes(precios) {
  const porMaterial = new Map();
  (precios || []).forEach((p) => {
    const clave = nombreNormalizado(p.material);
    if (!porMaterial.has(clave)) porMaterial.set(clave, []);
    porMaterial.get(clave).push(p);
  });
  const grupos = [];
  Array.from(porMaterial.keys()).sort().forEach((material) => {
    const lista = porMaterial.get(material).slice().sort((a, b) => (a.fechaInicio === b.fechaInicio ? String(a.fechaRegistro || '').localeCompare(String(b.fechaRegistro || '')) : (a.fechaInicio < b.fechaInicio ? -1 : 1)));
    const visitado = new Set();
    lista.forEach((semilla, i) => {
      if (visitado.has(i)) return;
      const componente = [];
      const pila = [i];
      visitado.add(i);
      while (pila.length) {
        const actual = pila.pop();
        componente.push(actual);
        lista.forEach((otro, j) => {
          if (!visitado.has(j) && vigenciasSeTraslapan(lista[actual], otro)) { visitado.add(j); pila.push(j); }
        });
      }
      if (componente.length < 2) return;
      const registros = componente.sort((a, b) => a - b).map((k) => lista[k]);
      const duplicadoExacto = registros.some((r, k) => registros.some((o, m) => m !== k && o.fechaInicio === r.fechaInicio));
      grupos.push({ material, registros, duplicadoExacto });
    });
  });
  return grupos;
}

// Acciones que se pueden ofrecer sobre cada registro de un grupo (el detector no las ejecuta):
//  - cerrarA: fechaFin propuesta si algún registro posterior del grupo invade su vigencia (se cierra un día antes del primero).
//  - puedeEliminar: hay otro registro con la misma fechaInicio (duplicado exacto), así que borrar uno no pierde historia.
function accionesDeTraslape(grupo) {
  const acciones = new Map();
  grupo.registros.forEach((r) => {
    const posterioresQueInvaden = grupo.registros.filter((o) => o !== r && o.fechaInicio > r.fechaInicio && vigenciasSeTraslapan(r, o));
    const siguiente = posterioresQueInvaden.map((o) => o.fechaInicio).sort()[0];
    acciones.set(r.id, {
      cerrarA: siguiente ? window.restarUnDia(siguiente) : null,
      puedeEliminar: grupo.registros.some((o) => o !== r && o.fechaInicio === r.fechaInicio)
    });
  });
  return acciones;
}

function historialPorMaterial(precios, material, hoy) {
  const clave = nombreNormalizado(material);
  return precios
    .filter((p) => nombreNormalizado(p.material) === clave)
    .map((p) => {
      const fin = p.fechaFin || hoy;
      const inicio = new Date(`${p.fechaInicio}T00:00:00`);
      const finDate = new Date(`${fin}T00:00:00`);
      const duracionDias = Math.round((finDate - inicio) / 86400000) + 1;
      return { ...p, material: clave, duracionDias };
    })
    .sort((a, b) => (a.fechaInicio < b.fechaInicio ? 1 : -1));
}

// ── Ajustes de precio por Proveedor ─────────────────────────────────────
// Mismo criterio de vigencia y encadenamiento fechaInicio/fechaFin que los
// precios generales (construirNuevoPrecio), pero con clave Material+Proveedor
// en vez de solo Material, y sin version/actualizadoPor.

function ajusteProveedorVigente(ajustes, material, proveedor, fecha) {
  const clave = nombreNormalizado(material);
  return (ajustes || []).find((a) =>
    nombreNormalizado(a.material) === clave &&
    a.proveedor === proveedor &&
    a.fechaInicio <= fecha &&
    (a.fechaFin === null || a.fechaFin >= fecha)
  ) || null;
}

function encontrarAjusteContenedor(ajustes, material, proveedor, fecha) {
  const clave = nombreNormalizado(material);
  return ajustes.find((a) =>
    nombreNormalizado(a.material) === clave &&
    a.proveedor === proveedor &&
    a.fechaInicio < fecha &&
    (a.fechaFin === null || a.fechaFin >= fecha)
  ) || null;
}

function ajustesVigentes(ajustes, hoy) {
  return (ajustes || [])
    .filter((a) => a.fechaInicio <= hoy && (a.fechaFin === null || a.fechaFin >= hoy))
    .map((a) => ({ ...a, material: nombreNormalizado(a.material) }))
    .sort((a, b) => (a.material === b.material ? a.proveedor.localeCompare(b.proveedor) : a.material.localeCompare(b.material)));
}

function construirNuevoAjustePrecio(datos, ajustes) {
  const material = window.normalizarMaterial(datos.material);
  if (!material) {
    throw new Error('El material es obligatorio');
  }
  const proveedor = window.normalizarProveedor(datos.proveedor);
  if (!proveedor) {
    throw new Error('El proveedor es obligatorio');
  }
  const tipoAjuste = datos.tipoAjuste;
  if (tipoAjuste !== 'monto' && tipoAjuste !== 'porcentaje') {
    throw new Error('El tipo de ajuste debe ser "Monto Fijo" o "Porcentaje"');
  }
  const valorAjuste = Number(datos.valorAjuste);
  if (!Number.isFinite(valorAjuste) || valorAjuste === 0) {
    throw new Error('El valor del ajuste debe ser un número distinto de 0');
  }
  const fechaInicio = datos.fechaInicio;
  if (!fechaInicio) {
    throw new Error('La fecha de vigencia es obligatoria');
  }

  const historial = (ajustes || []).filter((a) => nombreNormalizado(a.material) === material && a.proveedor === proveedor);

  const coincidenciaExacta = historial.find((a) => a.fechaInicio === fechaInicio);
  if (coincidenciaExacta) {
    throw new Error(`Ya existe un ajuste de ${material} / ${proveedor} que inicia exactamente el ${window.formatearFecha(fechaInicio)}. Elimínalo desde el historial si quieres reemplazarlo.`);
  }

  const contenedor = encontrarAjusteContenedor(historial, material, proveedor, fechaInicio);

  let cierre = null;
  let fechaFin = null;

  if (contenedor) {
    cierre = { id: contenedor.id, fechaFin: window.restarUnDia(fechaInicio) };
    fechaFin = contenedor.fechaFin;
  } else {
    const siguiente = historial
      .filter((a) => a.fechaInicio > fechaInicio)
      .sort((a, b) => (a.fechaInicio < b.fechaInicio ? -1 : 1))[0];
    fechaFin = siguiente ? window.restarUnDia(siguiente.fechaInicio) : null;
  }

  const nuevo = { material, proveedor, tipoAjuste, valorAjuste, fechaInicio, fechaFin };
  return { cierre, nuevo };
}

window.obtenerAjusteProveedorVigente = function (material, proveedor, fecha) {
  const mat = window.normalizarMaterial(material);
  const prov = window.normalizarProveedor(proveedor);
  return ajusteProveedorVigente(window.EVE.ajustesPrecioProveedor, mat, prov, fecha);
};

// Materiales que se pueden recibir (MATERIALES_COMUNES; los rechazos no están ahí) y hoy no tienen precio
// vigente, en dos grupos: los que no se compran habitualmente (compraHabitual:false en el catálogo, config.js),
// solo informativos, y todos los demás, que alarman (necesarios antes de su primer ticket). Un material nuevo
// del catálogo alarma por omisión.
function materialesSinPrecioVigente(precios, hoy) {
  const conPrecio = new Set(precioVigentePorMaterial(precios || [], hoy).map((p) => nombreNormalizado(p.material)));
  const sinPrecio = window.MATERIALES_COMUNES.filter((m) => !conPrecio.has(nombreNormalizado(m)));
  const noHabitual = (material) => {
    const entrada = window.EVE_CATALOGO.buscar(material);
    return !!entrada && entrada.compraHabitual === false;
  };
  return {
    necesarios: sinPrecio.filter((m) => !noHabitual(m)),
    noHabituales: sinPrecio.filter((m) => noHabitual(m))
  };
}

window.EVE_PRECIOS = {
  materialesSinPrecioVigente,
  precioVigentePorMaterial,
  precioVigenteAbiertoPorMaterial,
  encontrarPrecioContenedor,
  materialesConPrecio,
  construirNuevoPrecio,
  encontrarPreciosContenedores,
  detectarTraslapes,
  accionesDeTraslape,
  historialPorMaterial,
  ajusteProveedorVigente,
  encontrarAjusteContenedor,
  ajustesVigentes,
  construirNuevoAjustePrecio
};

let vistaActiva = 'vigentes';
let materialHistorialSeleccionado = '';

function opcionesMaterialesHtml() {
  return '<option value="">Material</option>' +
    window.MATERIALES_COMUNES.map((m) => `<option value="${m}">${m}</option>`).join('');
}

function mostrarAvisoPrecioAnterior() {
  const material = document.getElementById('pr-material').value.trim().toUpperCase();
  const fecha = document.getElementById('pr-fecha').value;
  const aviso = document.getElementById('pr-aviso');
  if (!material || !fecha) {
    aviso.style.display = 'none';
    aviso.textContent = '';
    return;
  }
  const coincidenciaExacta = window.EVE.precios.find((p) => nombreNormalizado(p.material) === nombreNormalizado(material) && p.fechaInicio === fecha);
  if (coincidenciaExacta) {
    aviso.style.display = '';
    aviso.textContent = `Ya existe un precio de ${material} que inicia exactamente el ${window.formatearFecha(fecha)}. Cambia la fecha o elimínalo desde el historial para reemplazarlo.`;
    return;
  }
  const contenedores = encontrarPreciosContenedores(window.EVE.precios, material, fecha);
  if (contenedores.length > 1) {
    aviso.style.display = '';
    aviso.textContent = `Hay ${contenedores.length} precios de ${material} que cubren esa fecha (probable duplicado): todos quedarán cerrados al ${window.formatearFecha(window.restarUnDia(fecha))}. Revisa Admin > Traslapes de precios.`;
    return;
  }
  const contenedor = contenedores[0];
  if (contenedor) {
    aviso.style.display = '';
    const etiqueta = contenedor.fechaFin === null ? 'vigente' : 'histórico';
    aviso.textContent = `El precio ${etiqueta} de ${material} (${window.formatearMonedaPrecio(contenedor.precio)}, desde ${window.formatearFecha(contenedor.fechaInicio)}) quedará cerrado al ${window.formatearFecha(window.restarUnDia(fecha))}.`;
    return;
  }
  aviso.style.display = 'none';
  aviso.textContent = '';
}

async function manejarEnvioPrecio(evento) {
  evento.preventDefault();
  const datos = {
    material: document.getElementById('pr-material').value,
    precio: document.getElementById('pr-precio').value,
    fechaInicio: document.getElementById('pr-fecha').value,
    notas: document.getElementById('pr-notas').value
  };
  const usuario = (window.EVE.currentUser && window.EVE.currentUser.username) || 'Admin';
  await window.protegerContraDobleRegistro('precios', async () => {
    try {
      const { cierres, nuevo } = construirNuevoPrecio(datos, window.EVE.precios);
      for (const cierre of cierres) {
        await window.actualizarDato('precios', cierre.id, { fechaFin: cierre.fechaFin });
        const registroCerrado = window.EVE.precios.find((p) => p.id === cierre.id);
        if (registroCerrado) registroCerrado.fechaFin = cierre.fechaFin;
      }
      const nuevoConMeta = { ...nuevo, creadoPor: usuario };
      const id = await window.guardarDato('precios', nuevoConMeta);
      window.EVE.precios.push({ id, ...nuevoConMeta, fechaRegistro: new Date().toISOString() });
      cerrarModalPrecio();
      renderizarVistaActiva();
      window.showSuccess('Precio guardado');
      // Con fechaInicio <= hoy puede haber CxP ya creadas con otro precio: se avisa (no escribe nada; repreciar pide confirmación aparte).
      if (window.EVE_ADMIN_REPRECIAR) window.EVE_ADMIN_REPRECIAR.avisarTrasAlta(document.getElementById('precios-aviso-repreciar'), [{ material: nuevo.material, fechaInicio: nuevo.fechaInicio }]);
    } catch (error) {
      window.showError(error.message);
      return false;
    }
  });
}

function crearModalPrecio() {
  const overlay = document.createElement('div');
  overlay.id = 'precios-modal-overlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal">
      <h3>Nuevo / Actualizar Precio</h3>
      <form id="precios-form">
        <select id="pr-material" required>${opcionesMaterialesHtml()}</select>
        <input type="number" id="pr-precio" placeholder="Precio por Kg" step="0.0001" min="0" required>
        <input type="date" id="pr-fecha" required>
        <textarea id="pr-notas" placeholder="Notas (opcional)" rows="2" style="width:100%;padding:0.5rem;border:1px solid #ccc;border-radius:6px;font-family:inherit;font-size:0.9rem;resize:vertical"></textarea>
        <div id="pr-aviso" class="chip chip-warn" style="display:none;margin:0.5rem 0"></div>
        <button type="submit" class="btn-primary">Guardar</button>
        <button type="button" id="pr-cancelar" class="btn-secondary">Cancelar</button>
      </form>
    </div>
  `;
  overlay.querySelector('#pr-material').addEventListener('input', mostrarAvisoPrecioAnterior);
  overlay.querySelector('#pr-fecha').addEventListener('change', mostrarAvisoPrecioAnterior);
  overlay.querySelector('#precios-form').addEventListener('submit', manejarEnvioPrecio);
  overlay.querySelector('#pr-cancelar').addEventListener('click', () => cerrarModalPrecio());
  return overlay;
}

function abrirModalPrecio(materialPrefill) {
  document.getElementById('precios-form').reset();
  document.getElementById('pr-fecha').value = window.obtenerFechaMexico();
  if (materialPrefill) {
    document.getElementById('pr-material').value = materialPrefill;
  }
  mostrarAvisoPrecioAnterior();
  document.getElementById('precios-modal-overlay').classList.add('open');
}

function cerrarModalPrecio() {
  document.getElementById('precios-modal-overlay').classList.remove('open');
}

function escaparHtml(texto) {
  const div = document.createElement('div');
  div.textContent = texto == null ? '' : String(texto);
  return div.innerHTML;
}

function abrirVistaImpresionPrecios() {
  const porMaterial = new Map();
  (window.EVE.precios || []).forEach((p) => {
    const clave = nombreNormalizado(p.material);
    if (!porMaterial.has(clave)) porMaterial.set(clave, []);
    porMaterial.get(clave).push(p);
  });
  const materiales = Array.from(porMaterial.keys()).sort((a, b) => a.localeCompare(b));

  const filasHtml = materiales.map((material) => {
    const entradas = porMaterial.get(material).slice().sort((a, b) => (a.fechaInicio < b.fechaInicio ? -1 : 1));
    return entradas.map((p, idx) => `
      <tr class="${idx === 0 ? 'grupo-inicio' : ''}">
        <td>${idx === 0 ? escaparHtml(material) : ''}</td>
        <td>${escaparHtml(window.formatearMonedaPrecio(p.precio))}</td>
        <td>${escaparHtml(window.formatearFecha(p.fechaInicio))}</td>
        <td>${p.fechaFin ? escaparHtml(window.formatearFecha(p.fechaFin)) : 'Vigente'}</td>
      </tr>
    `).join('');
  }).join('');

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Lista de Precios Vigente</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; padding: 24px; color: #222; }
  h1 { font-size: 1.3rem; margin: 0 0 0.25rem; }
  p.subtitulo { color: #666; margin: 0 0 1.5rem; }
  table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
  th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; }
  th { background: #f0f0f0; }
  tr.grupo-inicio td { border-top: 2px solid #888; }
  @media print {
    @page { size: letter; margin: 1.5cm; }
    body { padding: 0; }
  }
</style>
</head>
<body>
  <h1>Lista de Precios Vigente</h1>
  <p class="subtitulo">Generado el ${escaparHtml(window.formatearFecha(window.obtenerFechaMexico()))}</p>
  <table>
    <thead><tr><th>Material</th><th>Precio</th><th>Fecha Inicio</th><th>Fecha Fin</th></tr></thead>
    <tbody>${filasHtml}</tbody>
  </table>
</body>
</html>`;

  const ventana = window.open('', '_blank');
  if (!ventana) {
    window.showError('El navegador bloqueó la ventana de impresión. Habilita pop-ups para este sitio.');
    return;
  }
  ventana.document.write(html);
  ventana.document.close();
  ventana.focus();
  ventana.print();
}

function construirFilasCSVPrecios() {
  const porMaterial = new Map();
  (window.EVE.precios || []).forEach((p) => {
    const clave = nombreNormalizado(p.material);
    if (!porMaterial.has(clave)) porMaterial.set(clave, { precios: [], ajustes: [] });
    porMaterial.get(clave).precios.push(p);
  });
  (window.EVE.ajustesPrecioProveedor || []).forEach((a) => {
    const clave = nombreNormalizado(a.material);
    if (!porMaterial.has(clave)) porMaterial.set(clave, { precios: [], ajustes: [] });
    porMaterial.get(clave).ajustes.push(a);
  });

  const materiales = Array.from(porMaterial.keys()).sort((a, b) => a.localeCompare(b));
  const filas = [];
  materiales.forEach((material) => {
    const grupo = porMaterial.get(material);
    grupo.precios
      .slice()
      .sort((a, b) => (a.fechaInicio < b.fechaInicio ? -1 : 1))
      .forEach((p) => {
        filas.push({
          'Tipo': 'Precio General',
          'Material': material,
          'Proveedor': '',
          'Precio/Valor': p.precio,
          'Tipo Ajuste': '',
          'Fecha Inicio': p.fechaInicio,
          'Fecha Fin': p.fechaFin ? p.fechaFin : 'Vigente'
        });
      });
    grupo.ajustes
      .slice()
      .sort((a, b) => (a.fechaInicio < b.fechaInicio ? -1 : 1))
      .forEach((a) => {
        filas.push({
          'Tipo': 'Ajuste Proveedor',
          'Material': material,
          'Proveedor': a.proveedor,
          'Precio/Valor': a.valorAjuste,
          'Tipo Ajuste': tipoAjusteEtiqueta(a.tipoAjuste),
          'Fecha Inicio': a.fechaInicio,
          'Fecha Fin': a.fechaFin ? a.fechaFin : 'Vigente'
        });
      });
  });
  return filas;
}

function exportarPreciosCSV() {
  const filas = construirFilasCSVPrecios();
  window.exportarCSV(filas, `lista_precios_completa_${window.obtenerFechaMexico()}.csv`);
}

function crearBarraAcciones() {
  const div = document.createElement('div');
  div.className = 'destaraje-exportar';
  if (window.puedeEscribir('precios')) {
    const btnNuevo = document.createElement('button');
    btnNuevo.textContent = '+ Nuevo Precio';
    btnNuevo.className = 'btn-primary';
    btnNuevo.addEventListener('click', () => abrirModalPrecio());
    const btnNuevoAjuste = document.createElement('button');
    btnNuevoAjuste.textContent = '+ Nuevo Ajuste por Proveedor';
    btnNuevoAjuste.className = 'btn-primary';
    btnNuevoAjuste.addEventListener('click', () => abrirModalAjuste());
    div.appendChild(btnNuevo);
    div.appendChild(btnNuevoAjuste);
  }
  const btnImprimir = document.createElement('button');
  btnImprimir.textContent = 'Imprimir lista de precios';
  btnImprimir.className = 'btn-secondary';
  btnImprimir.addEventListener('click', () => abrirVistaImpresionPrecios());
  div.appendChild(btnImprimir);
  const btnExportarCSV = document.createElement('button');
  btnExportarCSV.textContent = 'Exportar CSV';
  btnExportarCSV.className = 'btn-secondary';
  btnExportarCSV.addEventListener('click', () => exportarPreciosCSV());
  div.appendChild(btnExportarCSV);
  const btnCaptura = window.VistaCaptura.crearBoton();
  btnCaptura.addEventListener('click', () => abrirVistaCapturaPrecios());
  div.appendChild(btnCaptura);
  return div;
}

function crearTabsVista() {
  const nav = document.createElement('div');
  nav.className = 'tabs destaraje-subtabs';
  const definiciones = [
    { id: 'vigentes', nombre: 'Precios Vigentes' },
    { id: 'historial', nombre: 'Historial Completo' },
    { id: 'ajustes', nombre: 'Ajustes por Proveedor' }
  ];
  definiciones.forEach((def, indice) => {
    const boton = document.createElement('button');
    boton.className = 'tab' + (indice === 0 ? ' active' : '');
    boton.textContent = def.nombre;
    boton.addEventListener('click', () => {
      vistaActiva = def.id;
      nav.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b === boton));
      renderizarVistaActiva();
    });
    nav.appendChild(boton);
  });
  return nav;
}

function crearVistaVigentes() {
  const wrapper = document.createElement('div');
  wrapper.className = 'card destaraje-tabla-wrapper';
  wrapper.id = 'precios-vigentes-wrapper';
  return wrapper;
}

// Un botón por material (abre el modal para cargar su precio; solo texto si no se puede escribir).
function crearListaMaterialesSinPrecio(materiales) {
  const lista = document.createElement('div');
  lista.style.display = 'flex';
  lista.style.flexWrap = 'wrap';
  lista.style.gap = '0.4rem';
  materiales.forEach((material) => {
    const elemento = document.createElement(window.puedeEscribir('precios') ? 'button' : 'span');
    elemento.textContent = material;
    if (elemento.tagName === 'BUTTON') {
      elemento.type = 'button';
      elemento.className = 'btn-secondary';
      elemento.title = 'Cargar precio';
      elemento.addEventListener('click', () => abrirModalPrecio(material));
    }
    lista.appendChild(elemento);
  });
  return lista;
}

// Grupo destacado del aviso: título (chip) y la lista de materiales.
function crearGrupoSinPrecio(titulo, materiales, claseChip) {
  const grupo = document.createElement('div');
  grupo.style.marginBottom = '0.75rem';
  const chip = document.createElement('p');
  chip.className = claseChip;
  chip.textContent = titulo;
  grupo.appendChild(chip);
  grupo.appendChild(crearListaMaterialesSinPrecio(materiales));
  return grupo;
}

// Grupo informativo: colapsado, sin alarma.
function crearGrupoSinPrecioColapsado(titulo, materiales) {
  const grupo = document.createElement('details');
  grupo.style.marginBottom = '0.75rem';
  const resumen = document.createElement('summary');
  resumen.textContent = `${titulo} (${materiales.length})`;
  grupo.appendChild(resumen);
  grupo.appendChild(crearListaMaterialesSinPrecio(materiales));
  return grupo;
}

// Aviso "Materiales del catálogo sin precio vigente" (null si todos tienen precio).
function crearAvisoMaterialesSinPrecio() {
  const grupos = materialesSinPrecioVigente(window.EVE.precios, window.obtenerFechaMexico());
  if (grupos.necesarios.length + grupos.noHabituales.length === 0) return null;
  const aviso = document.createElement('div');
  aviso.id = 'precios-sin-precio';
  aviso.style.marginBottom = '1rem';
  const encabezado = document.createElement('h4');
  encabezado.textContent = 'Materiales del catálogo sin precio vigente';
  aviso.appendChild(encabezado);
  if (grupos.necesarios.length > 0) {
    aviso.appendChild(crearGrupoSinPrecio('⚠️ Necesarios antes de su primer ticket', grupos.necesarios, 'chip chip-warn'));
  }
  if (grupos.noHabituales.length > 0) {
    aviso.appendChild(crearGrupoSinPrecioColapsado('Sin precio, no se compran habitualmente', grupos.noHabituales));
  }
  return aviso;
}

function llenarVistaVigentes() {
  const wrapper = document.getElementById('precios-vigentes-wrapper');
  if (!wrapper) return;
  const comisionPorKg = Number(window.EVE.comisionPorKg) || 0;
  const filas = precioVigentePorMaterial(window.EVE.precios, window.obtenerFechaMexico());
  wrapper.innerHTML = '';
  const avisoSinPrecio = crearAvisoMaterialesSinPrecio();
  if (avisoSinPrecio) wrapper.appendChild(avisoSinPrecio);
  const tabla = document.createElement('table');
  tabla.className = 'tabla-destaraje';
  tabla.innerHTML = `
    <thead>
      <tr><th data-tipo="texto">Material</th><th data-tipo="moneda">Precio</th><th data-tipo="moneda">Comisión</th><th data-tipo="moneda">Precio Efectivo</th><th data-tipo="fecha">Vigente desde</th><th>Notas</th><th></th></tr>
    </thead>
    <tbody id="precios-vigentes-tabla"></tbody>
  `;
  wrapper.appendChild(tabla);
  window.activarOrdenamiento(tabla);
  const tbody = tabla.querySelector('#precios-vigentes-tabla');
  if (filas.length === 0) {
    const fila = document.createElement('tr');
    const celda = document.createElement('td');
    celda.colSpan = 7;
    celda.textContent = 'Sin precios registrados';
    fila.appendChild(celda);
    tbody.appendChild(fila);
    return;
  }
  filas.forEach((p) => {
    const fila = document.createElement('tr');
    const valores = [
      p.material,
      window.formatearMonedaPrecio(p.precio),
      window.formatearMoneda(comisionPorKg),
      window.formatearMonedaPrecio(window.redondearPrecio(p.precio + comisionPorKg)),
      window.formatearFecha(p.fechaInicio),
      p.notas || ''
    ];
    valores.forEach((valor) => {
      const celda = document.createElement('td');
      celda.textContent = valor;
      fila.appendChild(celda);
    });
    const celdaAccion = document.createElement('td');
    if (window.puedeEscribir('precios')) {
      const boton = document.createElement('button');
      boton.textContent = 'Actualizar precio';
      boton.className = 'btn-secondary';
      boton.addEventListener('click', () => abrirModalPrecio(p.material));
      celdaAccion.appendChild(boton);
    }
    fila.appendChild(celdaAccion);
    tbody.appendChild(fila);
  });
}

function crearVistaHistorial() {
  const wrapper = document.createElement('div');
  wrapper.id = 'precios-historial-wrapper';
  wrapper.style.display = 'none';

  const selectorCard = document.createElement('div');
  selectorCard.className = 'card';
  selectorCard.innerHTML = `
    <label class="admin-config-campo">
      Material
      <select id="ph-material"></select>
    </label>
  `;
  wrapper.appendChild(selectorCard);

  const tablaWrapper = document.createElement('div');
  tablaWrapper.className = 'card destaraje-tabla-wrapper';
  tablaWrapper.id = 'precios-historial-tabla-wrapper';
  wrapper.appendChild(tablaWrapper);

  selectorCard.querySelector('#ph-material').addEventListener('change', (evento) => {
    materialHistorialSeleccionado = evento.target.value;
    llenarVistaHistorial();
  });

  return wrapper;
}

function llenarSelectorHistorial() {
  const select = document.getElementById('ph-material');
  if (!select) return;
  const materiales = materialesConPrecio(window.EVE.precios).sort();
  select.innerHTML = '<option value="">Selecciona un material…</option>';
  materiales.forEach((m) => {
    const opcion = document.createElement('option');
    opcion.value = m;
    opcion.textContent = m;
    select.appendChild(opcion);
  });
  if (materialHistorialSeleccionado && materiales.includes(materialHistorialSeleccionado)) {
    select.value = materialHistorialSeleccionado;
  }
}

function llenarVistaHistorial() {
  const wrapper = document.getElementById('precios-historial-tabla-wrapper');
  if (!wrapper) return;
  wrapper.innerHTML = '';
  if (!materialHistorialSeleccionado) {
    const mensaje = document.createElement('p');
    mensaje.textContent = 'Selecciona un material para ver su historial de precios';
    wrapper.appendChild(mensaje);
    return;
  }
  const historial = historialPorMaterial(window.EVE.precios, materialHistorialSeleccionado, window.obtenerFechaMexico());
  const tabla = document.createElement('table');
  tabla.className = 'tabla-destaraje';
  tabla.innerHTML = `
    <thead>
      <tr><th data-tipo="moneda">Precio</th><th data-tipo="fecha">Desde</th><th data-tipo="fecha">Hasta</th><th data-tipo="numero">Duración (días)</th><th>Notas</th><th></th></tr>
    </thead>
    <tbody id="precios-historial-tabla"></tbody>
  `;
  wrapper.appendChild(tabla);
  window.activarOrdenamiento(tabla);
  const tbody = tabla.querySelector('#precios-historial-tabla');
  historial.forEach((p) => {
    const fila = document.createElement('tr');
    const valores = [
      window.formatearMonedaPrecio(p.precio),
      window.formatearFecha(p.fechaInicio),
      p.fechaFin ? window.formatearFecha(p.fechaFin) : 'Vigente',
      String(p.duracionDias),
      p.notas || ''
    ];
    valores.forEach((valor) => {
      const celda = document.createElement('td');
      celda.textContent = valor;
      fila.appendChild(celda);
    });
    const celdaAccion = document.createElement('td');
    if (window.puedeEscribir('precios')) {
      const btnEliminar = document.createElement('button');
      btnEliminar.className = 'btn-secondary';
      btnEliminar.textContent = 'Eliminar';
      btnEliminar.addEventListener('click', () => eliminarPrecio(p.id));
      celdaAccion.appendChild(btnEliminar);
    }
    fila.appendChild(celdaAccion);
    tbody.appendChild(fila);
  });
}

function tipoAjusteEtiqueta(tipo) {
  return tipo === 'monto' ? 'Monto Fijo' : 'Porcentaje';
}

function valorAjusteEtiqueta(ajuste) {
  return ajuste.tipoAjuste === 'monto'
    ? window.formatearMoneda(ajuste.valorAjuste)
    : `${ajuste.valorAjuste > 0 ? '+' : ''}${ajuste.valorAjuste}%`;
}

function crearVistaAjustes() {
  const wrapper = document.createElement('div');
  wrapper.className = 'card destaraje-tabla-wrapper';
  wrapper.id = 'precios-ajustes-wrapper';
  wrapper.style.display = 'none';
  return wrapper;
}

function llenarVistaAjustes() {
  const wrapper = document.getElementById('precios-ajustes-wrapper');
  if (!wrapper) return;
  const filas = ajustesVigentes(window.EVE.ajustesPrecioProveedor, window.obtenerFechaMexico());
  wrapper.innerHTML = '';
  const tabla = document.createElement('table');
  tabla.className = 'tabla-destaraje';
  tabla.innerHTML = `
    <thead>
      <tr><th data-tipo="texto">Material</th><th data-tipo="texto">Proveedor</th><th data-tipo="texto">Tipo de Ajuste</th><th data-tipo="texto">Valor</th><th data-tipo="fecha">Vigente desde</th><th></th></tr>
    </thead>
    <tbody id="precios-ajustes-tabla"></tbody>
  `;
  wrapper.appendChild(tabla);
  window.activarOrdenamiento(tabla);
  const tbody = tabla.querySelector('#precios-ajustes-tabla');
  if (filas.length === 0) {
    const fila = document.createElement('tr');
    const celda = document.createElement('td');
    celda.colSpan = 6;
    celda.textContent = 'Sin ajustes por proveedor registrados';
    fila.appendChild(celda);
    tbody.appendChild(fila);
    return;
  }
  filas.forEach((a) => {
    const fila = document.createElement('tr');
    const valores = [a.material, a.proveedor, tipoAjusteEtiqueta(a.tipoAjuste), valorAjusteEtiqueta(a), window.formatearFecha(a.fechaInicio)];
    valores.forEach((valor) => {
      const celda = document.createElement('td');
      celda.textContent = valor;
      fila.appendChild(celda);
    });
    const celdaAccion = document.createElement('td');
    if (window.puedeEscribir('precios')) {
      const boton = document.createElement('button');
      boton.textContent = 'Desactivar';
      boton.className = 'btn-secondary';
      boton.addEventListener('click', () => desactivarAjusteProveedor(a.id));
      celdaAccion.appendChild(boton);
    }
    fila.appendChild(celdaAccion);
    tbody.appendChild(fila);
  });
}

async function desactivarAjusteProveedor(id) {
  const confirmado = window.confirm('¿Desactivar este ajuste? Dejará de aplicarse a partir de hoy. Los CxP ya generados no se ven afectados, porque el ajuste queda copiado en cada CxP al generarse.');
  if (!confirmado) return;
  try {
    const fechaFin = window.restarUnDia(window.obtenerFechaMexico());
    await window.actualizarDato('ajustes_precio_proveedor', id, { fechaFin });
    const registro = window.EVE.ajustesPrecioProveedor.find((a) => a.id === id);
    if (registro) registro.fechaFin = fechaFin;
    llenarVistaAjustes();
    window.showSuccess('Ajuste desactivado');
  } catch (error) {
    window.showError(error.message);
  }
}

async function manejarEnvioAjuste(evento) {
  evento.preventDefault();
  const datos = {
    material: document.getElementById('aj-material').value,
    proveedor: document.getElementById('aj-proveedor').value,
    tipoAjuste: document.getElementById('aj-tipo').value,
    valorAjuste: document.getElementById('aj-valor').value,
    fechaInicio: document.getElementById('aj-fecha').value
  };
  await window.protegerContraDobleRegistro('precios-ajuste', async () => {
    try {
      const { cierre, nuevo } = construirNuevoAjustePrecio(datos, window.EVE.ajustesPrecioProveedor);
      if (cierre) {
        await window.actualizarDato('ajustes_precio_proveedor', cierre.id, { fechaFin: cierre.fechaFin });
        const registroCerrado = window.EVE.ajustesPrecioProveedor.find((a) => a.id === cierre.id);
        if (registroCerrado) registroCerrado.fechaFin = cierre.fechaFin;
      }
      const id = await window.guardarDato('ajustes_precio_proveedor', nuevo);
      window.EVE.ajustesPrecioProveedor.push({ id, ...nuevo, fechaRegistro: new Date().toISOString() });
      cerrarModalAjuste();
      llenarVistaAjustes();
      window.showSuccess('Ajuste guardado');
    } catch (error) {
      window.showError(error.message);
      return false;
    }
  });
}

function crearModalAjuste() {
  const overlay = document.createElement('div');
  overlay.id = 'ajustes-modal-overlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal">
      <h3>Nuevo Ajuste de Precio por Proveedor</h3>
      <form id="ajustes-form">
        <select id="aj-material" required>${opcionesMaterialesHtml()}</select>
        <input type="text" id="aj-proveedor" placeholder="Proveedor" list="ajustes-proveedores-datalist" required>
        <datalist id="ajustes-proveedores-datalist">
          ${window.PROVEEDORES_COMUNES.map((p) => `<option value="${p}">`).join('')}
        </datalist>
        <select id="aj-tipo" required>
          <option value="monto">Monto Fijo</option>
          <option value="porcentaje">Porcentaje</option>
        </select>
        <input type="number" id="aj-valor" placeholder="Valor del ajuste (negativo si es más barato)" step="0.01" required>
        <input type="date" id="aj-fecha" required>
        <button type="submit" class="btn-primary">Guardar</button>
        <button type="button" id="aj-cancelar" class="btn-secondary">Cancelar</button>
      </form>
    </div>
  `;
  overlay.querySelector('#ajustes-form').addEventListener('submit', manejarEnvioAjuste);
  overlay.querySelector('#aj-cancelar').addEventListener('click', () => cerrarModalAjuste());
  return overlay;
}

function abrirModalAjuste() {
  document.getElementById('ajustes-form').reset();
  document.getElementById('aj-fecha').value = window.obtenerFechaMexico();
  document.getElementById('ajustes-modal-overlay').classList.add('open');
}

function cerrarModalAjuste() {
  document.getElementById('ajustes-modal-overlay').classList.remove('open');
}

async function eliminarPrecio(id) {
  const confirmado = window.confirm('¿Eliminar este precio del historial? Los precios ya aplicados a cuentas por pagar existentes no se ven afectados, porque quedan copiados en cada CxP al generarse.');
  if (!confirmado) return;
  try {
    await window.eliminarDato('precios', id);
    window.EVE.precios = window.EVE.precios.filter((p) => p.id !== id);
    llenarSelectorHistorial();
    llenarVistaHistorial();
    window.showSuccess('Precio eliminado');
  } catch (error) {
    window.showError(error.message);
  }
}

// ===== Vista para captura (precios vigentes de hoy) =====

const COLUMNAS_CAPTURA_PRECIOS = [
  { clave: 'material', etiqueta: 'Material', ancho: '45%', truncar: false },
  {
    clave: 'precio', etiqueta: 'Precio vigente por kg', ancho: '30%', alineacion: 'right', truncar: true,
    formato: (valor) => window.formatearMoneda(valor)
  },
  { clave: 'fechaInicio', etiqueta: 'Vigente desde', ancho: '25%', truncar: true, formato: (valor) => window.formatearFecha(valor) }
];

const COLUMNAS_CAPTURA_AJUSTES_PRECIO = [
  { clave: 'material', etiqueta: 'Material', ancho: '28%', truncar: false },
  { clave: 'proveedor', etiqueta: 'Proveedor', ancho: '27%', truncar: false },
  { clave: 'ajuste', etiqueta: 'Ajuste', ancho: '20%', alineacion: 'right', truncar: true, formato: (valor, fila) => valorAjusteEtiqueta(fila) },
  {
    clave: 'precioResultante', etiqueta: 'Precio resultante', ancho: '25%', alineacion: 'right', truncar: true,
    formato: (valor, fila) => {
      const conAjuste = window.obtenerPrecioVigente(fila.material, window.obtenerFechaMexico(), fila.proveedor);
      return conAjuste ? window.formatearMonedaPrecio(conAjuste.precio) : 'N/D';
    }
  }
];

function abrirVistaCapturaPrecios() {
  const hoy = window.obtenerFechaMexico();
  const vigentes = precioVigentePorMaterial(window.EVE.precios, hoy);
  const materialesTotal = materialesConPrecio(window.EVE.precios);
  const sinVigente = materialesTotal.length - vigentes.length;
  const ajustes = ajustesVigentes(window.EVE.ajustesPrecioProveedor, hoy);

  window.VistaCaptura.abrir({
    titulo: 'Precios vigentes',
    periodo: window.formatearFecha(hoy),
    kpis: [
      { label: 'Materiales con precio', valor: vigentes.length.toLocaleString('es-MX') },
      { label: 'Materiales sin precio vigente', valor: sinVigente.toLocaleString('es-MX') }
    ],
    columnas: COLUMNAS_CAPTURA_PRECIOS,
    filas: vigentes.length > 0 ? vigentes : undefined,
    vacioMensaje: 'Sin precios registrados',
    tablasExtra: ajustes.length > 0 ? [{
      titulo: 'Ajustes por proveedor',
      columnas: COLUMNAS_CAPTURA_AJUSTES_PRECIO,
      filas: ajustes
    }] : undefined
  });
}

function renderizarVistaActiva() {
  document.getElementById('precios-vigentes-wrapper').style.display = vistaActiva === 'vigentes' ? '' : 'none';
  document.getElementById('precios-historial-wrapper').style.display = vistaActiva === 'historial' ? '' : 'none';
  document.getElementById('precios-ajustes-wrapper').style.display = vistaActiva === 'ajustes' ? '' : 'none';
  if (vistaActiva === 'vigentes') {
    llenarVistaVigentes();
  } else if (vistaActiva === 'historial') {
    llenarSelectorHistorial();
    llenarVistaHistorial();
  } else {
    llenarVistaAjustes();
  }
}

function renderPrecios(container) {
  vistaActiva = 'vigentes';
  materialHistorialSeleccionado = '';

  container.appendChild(crearBarraAcciones());
  const avisoRepreciar = document.createElement('div');
  avisoRepreciar.id = 'precios-aviso-repreciar';
  container.appendChild(avisoRepreciar);
  container.appendChild(crearTabsVista());
  container.appendChild(crearVistaVigentes());
  container.appendChild(crearVistaHistorial());
  container.appendChild(crearVistaAjustes());
  container.appendChild(crearModalPrecio());
  container.appendChild(crearModalAjuste());

  renderizarVistaActiva();
}

window.EVE_PRECIOS.manejarEnvioPrecio = manejarEnvioPrecio;
window.EVE_MODULES.precios = { render: renderPrecios };

})();
