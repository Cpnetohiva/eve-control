(function () {

// ── Filtros / stats ──────────────────────────────────────────────────────

function calcularStats(registros) {
  const vigentes = registros.filter((r) => !r.revertido);
  const totalCobrado = vigentes.reduce((suma, r) => suma + (Number(r.pagado) || 0), 0);
  return { totalRegistros: registros.length, totalCobrado };
}

function filtrarPorHoy(registros, hoy) {
  return registros.filter((r) => r.fecha === hoy);
}

function filtrarPorSemana(registros, inicioSemana) {
  const finSemana = window.obtenerRangoSemana(inicioSemana).fin;
  return registros.filter((r) => r.fecha >= inicioSemana && r.fecha <= finSemana);
}

function filtrarPorMes(registros, inicioMes) {
  return registros.filter((r) => r.fecha >= inicioMes);
}

function dentroDeRangoFecha(fecha, desde, hasta) {
  if (desde && fecha < desde) return false;
  if (hasta && fecha > hasta) return false;
  return true;
}

function aplicarFiltrosTodos(registros, filtros) {
  const folio = (filtros.folio || '').toLowerCase();
  const cliente = (filtros.cliente || '').toLowerCase();
  const material = (filtros.material || '').toLowerCase();
  return registros.filter((r) => {
    if (folio && !String(r.folio).toLowerCase().includes(folio)) return false;
    if (cliente && !String(r.cliente).toLowerCase().includes(cliente)) return false;
    if (material && !String(r.material).toLowerCase().includes(material)) return false;
    if (!dentroDeRangoFecha(r.fecha, filtros.desde, filtros.hasta)) return false;
    return true;
  });
}

function cobroTieneVinculoActivo(grupoPagoId) {
  if (!grupoPagoId) return false;
  const abonoVinculado = window.EVE.cuentasPorCobrar.some((c) =>
    (c.abonos || []).some((a) => a.grupoPagoId === grupoPagoId)
  );
  if (abonoVinculado) return true;
  return (window.EVE.clientes || []).some((c) =>
    (c.saldoAFavor || []).some((m) => m.grupoPagoId === grupoPagoId && !m.revertido)
  );
}

window.EVE_COBROS = {
  calcularStats,
  filtrarPorHoy,
  filtrarPorSemana,
  filtrarPorMes,
  aplicarFiltrosTodos,
  cobroTieneVinculoActivo
};

// ── UI ───────────────────────────────────────────────────────────────────
// Un renglón por COBRO (EVE_COBROS_AGRUPADOS, js/cobros-agrupados.js): Fecha, Cliente, Dinero recibido, Folios, Forma de pago y
// Ver detalle (folios afectados, Quedó a favor del cliente, revertir por folio y Revertir cobro completo). Los usos de saldo a favor
// salen en gris, sin sumar. Los cobros revertidos no se listan.

let tabActiva = 'hoy';
let filtros = { folio: '', desde: '', hasta: '', cliente: '', material: '' };
// Cobros con el detalle abierto (clave del grupo); sobreviven al re-render y la Vista para captura los respeta.
const detallesAbiertos = new Set();
let incluirDesgloseExportacion = false;

const motor = () => window.EVE_COBROS_AGRUPADOS;
const usuarioCobros = () => (window.EVE.currentUser && window.EVE.currentUser.username) || 'Admin';
const textoFolios = (n) => `${n} folio${n === 1 ? '' : 's'}`;

function crearTabsInternas() {
  const nav = document.createElement('div');
  nav.className = 'tabs destaraje-subtabs';
  const definiciones = [
    { id: 'hoy', nombre: 'Hoy' },
    { id: 'semana', nombre: 'Esta Semana' },
    { id: 'mes', nombre: 'Este Mes' },
    { id: 'ultimos30', nombre: 'Últimos 30 días' },
    { id: 'todos', nombre: 'Todos' }
  ];
  definiciones.forEach((def, indice) => {
    const boton = document.createElement('button');
    boton.className = 'tab' + (indice === 0 ? ' active' : '');
    boton.textContent = def.nombre;
    boton.dataset.tab = def.id;
    boton.addEventListener('click', () => {
      tabActiva = def.id;
      nav.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b === boton));
      renderizarVista();
    });
    nav.appendChild(boton);
  });
  return nav;
}

function crearBarraFiltros() {
  const div = document.createElement('div');
  div.id = 'cobros-filtros';
  div.className = 'card destaraje-filtros';
  div.style.display = 'none';
  const campos = [
    { id: 'cbf-folio', etiqueta: 'Folio', placeholder: 'Folio', tipo: 'text' },
    { id: 'cbf-desde', etiqueta: 'Desde', placeholder: '', tipo: 'date' },
    { id: 'cbf-hasta', etiqueta: 'Hasta', placeholder: '', tipo: 'date' },
    { id: 'cbf-cliente', etiqueta: 'Cliente', placeholder: 'Cliente', tipo: 'text' },
    { id: 'cbf-material', etiqueta: 'Material', placeholder: 'Material', tipo: 'text' }
  ];
  campos.forEach((campo) => {
    const contenedor = document.createElement('label');
    contenedor.className = 'filtro-campo';
    const etiqueta = document.createElement('span');
    etiqueta.textContent = campo.etiqueta;
    contenedor.appendChild(etiqueta);
    const input = document.createElement('input');
    input.type = campo.tipo;
    input.id = campo.id;
    input.placeholder = campo.placeholder;
    if (campo.id === 'cbf-cliente') input.setAttribute('list', 'cbf-clientes');
    input.addEventListener('input', () => {
      filtros = {
        folio: document.getElementById('cbf-folio').value,
        desde: document.getElementById('cbf-desde').value,
        hasta: document.getElementById('cbf-hasta').value,
        cliente: document.getElementById('cbf-cliente').value,
        material: document.getElementById('cbf-material').value
      };
      renderizarVista();
    });
    contenedor.appendChild(input);
    if (campo.id === 'cbf-cliente') {
      const sugerencias = document.createElement('datalist');
      sugerencias.id = 'cbf-clientes';
      contenedor.appendChild(sugerencias);
    }
    div.appendChild(contenedor);
  });
  return div;
}

function crearTabla() {
  const wrapper = document.createElement('div');
  wrapper.className = 'card destaraje-tabla-wrapper';
  const tabla = document.createElement('table');
  tabla.className = 'tabla-destaraje';
  tabla.innerHTML = `
    <thead>
      <tr><th data-tipo="fecha">Fecha</th><th data-tipo="texto">Cliente</th><th data-tipo="moneda">Dinero recibido</th><th data-tipo="texto">Folios</th><th data-tipo="texto">Forma de pago</th><th></th></tr>
    </thead>
    <tbody id="cobros-tabla"></tbody>
    <tfoot id="cobros-totales"></tfoot>
  `;
  window.activarOrdenamiento(tabla);
  wrapper.appendChild(tabla);
  return wrapper;
}

async function confirmarEliminarCobro(id) {
  const registro = window.EVE.cobros.find((r) => r.id === id);
  if (registro && cobroTieneVinculoActivo(registro.grupoPagoId)) {
    window.showError('Este cobro está vinculado a una cuenta por cobrar o a un saldo a favor activo. Usa "Revertir" (desde CxC, o en el anticipo desde esta lista) en vez de "Eliminar", para no dejar el otro lado huérfano sin trazabilidad.');
    return;
  }
  const motivo = window.prompt('¿Motivo de la eliminación? (opcional)');
  if (motivo === null) return;
  try {
    await window.eliminarDato('cobros', id);
    window.EVE_HISTORIAL.registrar({
      coleccion: 'cobros',
      registroId: id,
      accion: 'eliminacion',
      valorAnterior: registro || null,
      valorNuevo: null,
      motivo
    });
    const indice = window.EVE.cobros.findIndex((r) => r.id === id);
    if (indice !== -1) window.EVE.cobros.splice(indice, 1);
    renderizarVista();
    window.showSuccess('Cobro eliminado');
  } catch (error) {
    window.showError(error.message);
  }
}

// Abono de CxC de un cobro (mismo grupoPagoId en la cuenta del cobro). null si el cobro es anterior a la corrección de reversión.
function abonoDeCobro(cobro) {
  const cxc = cobro && (window.EVE.cuentasPorCobrar || []).find((c) => c.id === cobro.cxcId);
  const abono = cxc && cobro.grupoPagoId ? (cxc.abonos || []).find((a) => a.grupoPagoId === cobro.grupoPagoId && a.abonoId) : null;
  return abono ? { cxc, abono } : null;
}

// Revierte un cobro ligado a una CxC desde la lista de Cobros con EXACTAMENTE el flujo del botón Revertir del detalle de abonos de CxC
// (EVE_CXC.revertirAbonoCxC): mismo motivo obligatorio, mismas validaciones, mismo bloqueo si el anticipo del grupo ya se aplicó.
// Lo que esa función hace hoy: mueve el abono de ESTA cuenta a abonos revertidos, revierte el cobro de esta cuenta, y revierte el
// saldo a favor y el cobro anticipo del mismo grupoPagoId. Los cobros del grupo que van a OTRAS cuentas no se tocan.
async function revertirCobroDesdeCobros(id) {
  const cobro = window.EVE.cobros.find((r) => r.id === id);
  const ligado = abonoDeCobro(cobro);
  if (!ligado) {
    window.showError('Este cobro no trae los datos para localizar su abono (es anterior a la corrección de reversión). Revírtelo desde CxC: en Todos busca al cliente o el folio, abre sus abonos y usa Revertir.');
    return;
  }
  const grupo = window.EVE.cobros.filter((r) => r.grupoPagoId === cobro.grupoPagoId && r.id !== id && !r.revertido);
  const anticipo = grupo.find((r) => r.origen === 'anticipo');
  const otros = grupo.filter((r) => r.origen !== 'anticipo').length;
  let aviso = `Se revertirá el abono de ${window.formatearMoneda(cobro.pagado)} de la factura ${cobro.folio} (${cobro.cliente}).`;
  if (anticipo) aviso += `\nTambién se revierte el sobrante de ${window.formatearMoneda(anticipo.pagado)} que quedó como saldo a favor de ${cobro.cliente} en este mismo pago (si ya se aplicó a una venta, se bloquea).`;
  if (otros > 0) aviso += `\nEste pago incluye ${otros} cobro(s) más a otras cuentas: NO se revierten con este; revierte cada uno por separado o usa «Revertir cobro completo».`;
  const motivo = window.prompt(`${aviso}\n\nMotivo de la reversión (obligatorio):`);
  if (motivo === null || !motivo.trim()) return;
  try {
    await window.EVE_CXC.revertirAbonoCxC(ligado.cxc.id, ligado.abono.abonoId, motivo.trim(), usuarioCobros());
    renderizarVista();
    window.showSuccess('Cobro revertido');
  } catch (error) {
    window.showError(error.message);
  }
}

async function revertirAnticipoDesdeCobros(id) {
  const motivo = window.prompt('Motivo de la reversión (obligatorio):');
  if (motivo === null || !motivo.trim()) return;
  try {
    await window.EVE_CXC.revertirAnticipoCobro(id, motivo.trim(), usuarioCobros());
    renderizarVista();
    window.showSuccess('Anticipo revertido');
  } catch (error) {
    window.showError(error.message);
  }
}

// Revierte TODOS los folios de un cobro (y su sobrante) con el mismo flujo de CxC, folio por folio. Antes de escribir nada:
// localiza el abono de cada folio (si falta alguno no se toca ninguno), pide confirmación y motivo, y valida que el sobrante no se
// haya aplicado ya a otra venta.
async function revertirCobroCompleto(clave) {
  const grupo = obtenerGruposDelPeriodo().grupos.find((g) => g.clave === clave);
  if (!grupo) return;
  const cobrosFolio = grupo.folios.map((f) => window.EVE.cobros.find((c) => c.id === f.cobroId)).filter(Boolean);
  const ligados = cobrosFolio.map((c) => ({ cobro: c, ligado: abonoDeCobro(c) }));
  if (ligados.some((l) => !l.ligado)) {
    window.showError('Este cobro tiene folios sin los datos para localizar su abono (registro anterior a la corrección de reversión). Revierte esos folios desde CxC: en Todos busca al cliente o el folio, abre sus abonos y usa Revertir.');
    return;
  }
  let aviso = `Se revertirá el cobro completo de ${grupo.cliente} del ${window.formatearFecha(grupo.fecha)}: ${window.formatearMoneda(grupo.dineroRecibido)} (${textoFolios(grupo.folios.length)}).`;
  if (grupo.quedoAFavor > 0) aviso += `\nIncluye ${window.formatearMoneda(grupo.quedoAFavor)} que quedaron a favor del cliente (si ya se aplicaron a una venta, se bloquea).`;
  if (!window.confirm(`${aviso}\n\n¿Confirmas?`)) return;
  const motivo = window.prompt('Motivo de la reversión del cobro completo (obligatorio):');
  if (motivo === null || !motivo.trim()) return;
  let revertidos = 0;
  try {
    const grupoPagoIds = [...new Set(cobrosFolio.map((c) => c.grupoPagoId).concat(grupo.anticipoIds.map((id) => (window.EVE.cobros.find((c) => c.id === id) || {}).grupoPagoId)).filter(Boolean))];
    for (const g of grupoPagoIds) await window.EVE_SALDO_CLIENTES.validarAnticipoClienteNoConsumido(grupo.cliente, g);
    for (const { ligado } of ligados) {
      await window.EVE_CXC.revertirAbonoCxC(ligado.cxc.id, ligado.abono.abonoId, motivo.trim(), usuarioCobros());
      revertidos += 1;
    }
    for (const id of grupo.anticipoIds) {
      const anticipo = window.EVE.cobros.find((c) => c.id === id);
      if (anticipo && !anticipo.revertido) await window.EVE_CXC.revertirAnticipoCobro(id, motivo.trim(), usuarioCobros());
    }
    detallesAbiertos.delete(clave);
    renderizarVista();
    window.showSuccess(`Cobro completo revertido (${textoFolios(revertidos)})`);
  } catch (error) {
    renderizarVista();
    window.showError(revertidos > 0 ? `Se revirtieron ${textoFolios(revertidos)} de ${ligados.length} y luego falló: ${error.message}` : error.message);
  }
}

function crearBoton(texto, alHacerClic, clase) {
  const boton = document.createElement('button');
  boton.type = 'button';
  boton.className = clase || 'btn-secondary';
  boton.textContent = texto;
  boton.addEventListener('click', alHacerClic);
  return boton;
}

function botonAccionFolio(cobroId) {
  if (!window.puedeEscribir('cxc')) return null;
  const registro = window.EVE.cobros.find((r) => r.id === cobroId);
  if (!registro) return null;
  if (cobroTieneVinculoActivo(registro.grupoPagoId)) {
    // Con vínculo activo no se puede eliminar: se revierte (el anticipo con su flujo; el resto, como en el detalle de abonos de CxC).
    return crearBoton('Revertir', () => (registro.origen === 'anticipo' ? revertirAnticipoDesdeCobros(registro.id) : revertirCobroDesdeCobros(registro.id)));
  }
  return crearBoton('Eliminar', () => confirmarEliminarCobro(registro.id));
}

// Detalle desplegable: filas ligadas a la del cobro (data-fila-ligada: viajan pegadas a ella al ordenar la tabla). Un encabezado
// Folio · Material · Kg · Importe aplicado, un renglón por folio (con su Revertir), Quedó a favor del cliente si hubo sobrante y, al final,
// el botón Revertir cobro completo.
function construirFilasDetalle(item, esUso) {
  const visible = detallesAbiertos.has(item.clave);
  const fila = (clase, celdas, accion) => {
    const tr = document.createElement('tr');
    tr.className = `cobro-fila-detalle ${clase}`;
    tr.dataset.clave = item.clave;
    tr.setAttribute('data-fila-ligada', '1');
    tr.style.cssText = `color:#374151;background:#f6f7f9;font-size:0.9em${visible ? '' : ';display:none'}`;
    ['', ...celdas].forEach((valor, i) => {
      const td = document.createElement('td');
      td.textContent = valor;
      if (i === 3 || i === 4) td.style.textAlign = 'right';
      tr.appendChild(td);
    });
    const acciones = document.createElement('td');
    if (accion) acciones.appendChild(accion);
    tr.appendChild(acciones);
    return tr;
  };
  const filas = [fila('cobro-detalle-encabezado', ['Folio', 'Material', 'Kg', 'Importe aplicado'])];
  filas[0].style.fontWeight = '600';
  item.folios.forEach((f) => filas.push(fila('cobro-detalle-folio', [f.folio, f.material, window.formatearKg(f.kg, f.material), window.formatearMoneda(f.importe)], esUso ? null : botonAccionFolio(f.cobroId))));
  if (!esUso && item.quedoAFavor > 0) {
    filas.push(fila('cobro-detalle-a-favor', ['Quedó a favor del cliente', '', '', window.formatearMoneda(item.quedoAFavor)], item.anticipoIds.length > 0 ? botonAccionFolio(item.anticipoIds[0]) : null));
  }
  if (!esUso && window.puedeEscribir('cxc')) {
    filas.push(fila('cobro-detalle-acciones', ['', '', '', ''], crearBoton('Revertir cobro completo', () => revertirCobroCompleto(item.clave), 'btn-secondary cobro-btn-revertir-completo')));
  }
  return filas;
}

function construirFilaCobro(item, esUso) {
  const fila = document.createElement('tr');
  fila.className = esUso ? 'cobro-fila-uso' : 'cobro-fila-grupo';
  fila.dataset.clave = item.clave;
  if (esUso) fila.style.cssText = 'color:#6b7280;background:#f6f7f9';
  const forma = esUso ? item.etiqueta : item.formaPago;
  const monto = esUso ? `${window.formatearMoneda(item.monto)} (no suma)` : window.formatearMoneda(item.dineroRecibido);
  const folios = textoFolios(item.folios.length) + (!esUso && item.quedoAFavor > 0 ? ' + a favor' : '');
  [window.formatearFecha(item.fecha), item.cliente, monto, folios, forma].forEach((valor) => {
    const td = document.createElement('td');
    td.textContent = valor;
    fila.appendChild(td);
  });
  const acciones = document.createElement('td');
  const abierto = detallesAbiertos.has(item.clave);
  const boton = crearBoton(abierto ? 'Ocultar detalle' : 'Ver detalle', (evento) => {
    const abrir = !detallesAbiertos.has(item.clave);
    if (abrir) detallesAbiertos.add(item.clave); else detallesAbiertos.delete(item.clave);
    fila.parentNode.querySelectorAll('tr.cobro-fila-detalle').forEach((tr) => {
      if (tr.dataset.clave === item.clave) tr.style.display = abrir ? '' : 'none';
    });
    evento.target.textContent = abrir ? 'Ocultar detalle' : 'Ver detalle';
  }, 'btn-secondary cobro-btn-detalle');
  acciones.appendChild(boton);
  fila.appendChild(acciones);
  return fila;
}

// Grupos y usos del periodo, del más reciente al más antiguo (usos intercalados por fecha).
function lineasOrdenadas(grupos, usos) {
  return [...grupos.map((g) => ({ item: g, esUso: false })), ...usos.map((u) => ({ item: u, esUso: true }))]
    .sort((a, b) => (a.item.fecha !== b.item.fecha ? (a.item.fecha < b.item.fecha ? 1 : -1) : (a.item.fechaRegistro < b.item.fechaRegistro ? 1 : a.item.fechaRegistro > b.item.fechaRegistro ? -1 : 0)));
}

function llenarTabla({ grupos, usos, totales }) {
  const tbody = document.getElementById('cobros-tabla');
  const tfoot = document.getElementById('cobros-totales');
  tbody.innerHTML = '';
  tfoot.innerHTML = '';
  if (grupos.length === 0 && usos.length === 0) {
    const fila = document.createElement('tr');
    const celda = document.createElement('td');
    celda.colSpan = 6;
    celda.textContent = 'Sin registros';
    fila.appendChild(celda);
    tbody.appendChild(fila);
    return;
  }
  lineasOrdenadas(grupos, usos).forEach(({ item, esUso }) => {
    tbody.appendChild(construirFilaCobro(item, esUso));
    construirFilasDetalle(item, esUso).forEach((tr) => tbody.appendChild(tr));
  });
  const total = document.createElement('tr');
  total.className = 'cobros-fila-total';
  total.style.fontWeight = '600';
  [`Total del periodo (${totales.cobros} cobro${totales.cobros === 1 ? '' : 's'})`, '', window.formatearMoneda(totales.dineroRecibido), textoFolios(totales.folios),
    totales.quedoAFavor > 0 ? `Quedó a favor: ${window.formatearMoneda(totales.quedoAFavor)}` : '', ''].forEach((valor) => {
    const td = document.createElement('td');
    td.textContent = valor;
    total.appendChild(td);
  });
  tfoot.appendChild(total);
  if (usos.length > 0) {
    const filaUso = document.createElement('tr');
    filaUso.className = 'cobros-fila-total-uso';
    filaUso.style.color = '#6b7280';
    filaUso.innerHTML = `<td colspan="2">${motor().ETIQUETA_USO}</td><td></td><td colspan="3"></td>`;
    filaUso.cells[1].textContent = `${window.formatearMoneda(totales.usoSaldoAFavor)} (no suma)`;
    tfoot.appendChild(filaUso);
  }
}

function enPeriodo(fecha) {
  if (tabActiva === 'hoy') return fecha === window.obtenerFechaMexico();
  if (tabActiva === 'semana') {
    const inicio = window.obtenerInicioSemana();
    return fecha >= inicio && fecha <= window.obtenerRangoSemana(inicio).fin;
  }
  if (tabActiva === 'mes') return fecha >= window.obtenerInicioMes();
  if (tabActiva === 'ultimos30') return window.dentroDeUltimos30Dias(fecha);
  return dentroDeRangoFecha(fecha, filtros.desde, filtros.hasta);
}

// En Todos, un cobro pasa si su cliente coincide y alguno de sus folios coincide con folio y material (el cobro sale completo).
function pasaFiltrosTodos(item) {
  if (tabActiva !== 'todos') return true;
  const folio = (filtros.folio || '').toLowerCase();
  const cliente = (filtros.cliente || '').toLowerCase();
  const material = (filtros.material || '').toLowerCase();
  if (cliente && !String(item.cliente).toLowerCase().includes(cliente)) return false;
  if (!folio && !material) return true;
  return item.folios.some((f) => (!folio || f.folio.toLowerCase().includes(folio)) && (!material || f.material.toLowerCase().includes(material)));
}

function obtenerGruposDelPeriodo() {
  const M = motor();
  const grupos = M.construirCobrosAgrupados(window.EVE.cobros || []).filter((g) => enPeriodo(g.fecha) && pasaFiltrosTodos(g));
  const usos = M.construirUsosSaldoAFavor(window.EVE.cuentasPorCobrar || []).filter((u) => enPeriodo(u.fecha) && pasaFiltrosTodos(u));
  return { grupos, usos, totales: M.totalesCobros(grupos, usos) };
}

// Documentos de `cobros` del periodo (sin revertir), para quien necesite los renglones por folio.
function obtenerRegistrosParaTab() {
  const ids = new Set();
  obtenerGruposDelPeriodo().grupos.forEach((g) => g.cobroIds.forEach((id) => ids.add(id)));
  return (window.EVE.cobros || []).filter((r) => ids.has(r.id));
}

function renderizarStats({ totales }) {
  const contenedor = document.getElementById('cobros-stats');
  contenedor.innerHTML = '';
  const partes = [
    `Cobros: ${totales.cobros}`,
    `Dinero recibido: ${window.formatearMoneda(totales.dineroRecibido)}`,
    `Pago folios: ${window.formatearMoneda(totales.pagoFolios)}`,
    `Quedó a favor del cliente: ${window.formatearMoneda(totales.quedoAFavor)}`
  ];
  if (totales.usoSaldoAFavor > 0) partes.push(`${motor().ETIQUETA_USO}: ${window.formatearMoneda(totales.usoSaldoAFavor)}`);
  partes.forEach((texto) => {
    const span = document.createElement('span');
    span.textContent = texto;
    contenedor.appendChild(span);
  });
}

// Sugerencias del filtro Cliente: los clientes conocidos de CxC más los de los cobros (mismos nombres normalizados).
function llenarSugerenciasClienteCobros() {
  if (window.EVE_CXC) window.EVE_CXC.llenarSugerenciasClientes(document.getElementById('cbf-clientes'), window.EVE.cobros || []);
}

function renderizarVista() {
  llenarSugerenciasClienteCobros();
  document.getElementById('cobros-filtros').style.display = tabActiva === 'todos' ? '' : 'none';
  const datos = obtenerGruposDelPeriodo();
  renderizarStats(datos);
  llenarTabla(datos);
  actualizarVisibilidadBotonCapturaCobros();
}

// ===== Vista para captura =====
// Muestra los cobros agrupados (un renglón por cobro) y, si el detalle está abierto en pantalla, sus folios debajo.

const COLUMNAS_CAPTURA_COBROS = [
  { clave: 'fecha', etiqueta: 'Fecha', ancho: '14%', truncar: true, formato: (valor) => (valor ? window.formatearFecha(valor) : '') },
  { clave: 'cliente', etiqueta: 'Cliente', ancho: '34%', truncar: false },
  { clave: 'monto', etiqueta: 'Dinero recibido', ancho: '18%', alineacion: 'right', truncar: true },
  { clave: 'folios', etiqueta: 'Folios', ancho: '14%', truncar: true },
  { clave: 'forma', etiqueta: 'Forma de pago', ancho: '20%', truncar: false }
];

function filasCapturaCobros(lineas) {
  const filas = [];
  lineas.forEach(({ item, esUso }) => {
    filas.push({
      fecha: item.fecha, cliente: item.cliente,
      monto: esUso ? `${window.formatearMoneda(item.monto)} (no suma)` : window.formatearMoneda(item.dineroRecibido),
      folios: textoFolios(item.folios.length), forma: esUso ? item.etiqueta : item.formaPago
    });
    if (!detallesAbiertos.has(item.clave)) return;
    item.folios.forEach((f) => filas.push({ fecha: '', cliente: `↳ ${f.folio} · ${f.material} · ${window.formatearKg(f.kg, f.material)}`, monto: window.formatearMoneda(f.importe), folios: '', forma: '' }));
    if (!esUso && item.quedoAFavor > 0) filas.push({ fecha: '', cliente: '↳ Quedó a favor del cliente', monto: window.formatearMoneda(item.quedoAFavor), folios: '', forma: '' });
  });
  return filas;
}

function abrirVistaCapturaCobros() {
  const { grupos, usos, totales } = obtenerGruposDelPeriodo();
  const hayRegistros = grupos.length + usos.length > 0;
  const lineas = lineasOrdenadas(grupos, usos).reverse();
  const porCliente = new Map();
  grupos.forEach((g) => porCliente.set(g.cliente, (porCliente.get(g.cliente) || 0) + g.centavos.recibido));
  const kpis = [
    { label: 'Cobros', valor: totales.cobros.toLocaleString('es-MX') },
    { label: 'Dinero recibido', valor: window.formatearMoneda(totales.dineroRecibido) },
    { label: 'Folios', valor: totales.folios.toLocaleString('es-MX') }
  ];
  if (totales.quedoAFavor > 0) kpis.push({ label: 'Quedó a favor del cliente', valor: window.formatearMoneda(totales.quedoAFavor) });
  if (totales.usoSaldoAFavor > 0) kpis.push({ label: `${motor().ETIQUETA_USO}, no suma`, valor: window.formatearMoneda(totales.usoSaldoAFavor) });
  let gruposCaptura;
  if (hayRegistros && tabActiva === 'semana') {
    const porDia = new Map();
    lineas.forEach((l) => {
      if (!porDia.has(l.item.fecha)) porDia.set(l.item.fecha, []);
      porDia.get(l.item.fecha).push(l);
    });
    gruposCaptura = Array.from(porDia.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([fecha, ls]) => ({
      encabezado: window.formatearFecha(fecha),
      subtotal: `Subtotal ${window.formatearMoneda(ls.filter((l) => !l.esUso).reduce((s, l) => s + l.item.centavos.recibido, 0) / 100)}`,
      filas: filasCapturaCobros(ls)
    }));
  }
  window.VistaCaptura.abrir({
    titulo: 'Cobros',
    periodo: etiquetaPeriodoCapturaCobros(),
    kpis: hayRegistros ? kpis : undefined,
    resumenTitulo: 'Dinero recibido por cliente',
    resumenFilas: grupos.length > 0 ? Array.from(porCliente.entries()).sort((a, b) => b[1] - a[1]).map(([cliente, cent]) => ({ label: cliente, valor: window.formatearMoneda(cent / 100) })) : undefined,
    resumenEtiquetaLabel: 'Cliente',
    resumenEtiquetaValor: 'Dinero recibido',
    columnas: COLUMNAS_CAPTURA_COBROS,
    filas: (hayRegistros && !gruposCaptura) ? filasCapturaCobros(lineas) : undefined,
    grupos: gruposCaptura,
    vacioMensaje: 'Sin cobros en este periodo'
  });
}

function etiquetaPeriodoCapturaCobros() {
  const nombres = { hoy: 'Hoy', semana: 'Esta Semana', mes: 'Este Mes', ultimos30: 'Últimos 30 días', todos: 'Todos' };
  // En Todos el rango sale de los filtros (puede venir solo Desde o solo Hasta).
  const { desde, hasta } = tabActiva === 'todos' ? filtros : window.obtenerRangoYEtiqueta(tabActiva, filtros);
  if (!desde && !hasta) return nombres[tabActiva];
  if (tabActiva === 'todos') return desde && hasta && desde !== hasta ? `Del ${window.formatearFecha(desde)} al ${window.formatearFecha(hasta)}` : `Día ${window.formatearFecha(desde || hasta)}`;
  return `${nombres[tabActiva]} · ${desde === hasta ? window.formatearFecha(desde) : `${window.formatearFecha(desde)} al ${window.formatearFecha(hasta)}`}`;
}

function actualizarVisibilidadBotonCapturaCobros() {
  const boton = document.getElementById('btn-vista-captura-cobros');
  if (!boton) return;
  if (tabActiva === 'hoy' || tabActiva === 'semana') {
    boton.style.display = '';
    return;
  }
  if (tabActiva === 'todos') {
    const hayResultados = obtenerRegistrosParaTab().length > 0;
    boton.style.display = (Boolean(filtros.desde || filtros.hasta) && hayResultados) ? '' : 'none';
    return;
  }
  boton.style.display = 'none';
}

// Exportación agrupada por defecto (un renglón por cobro); con la opción marcada, cada cobro va seguido de sus folios.
function construirFilasCSVCobros(datos, conDesglose) {
  const vacio = { 'Fecha': '', 'Cliente': '', 'Tipo': '', 'Dinero recibido': '', 'Pago folios': '', 'Quedó a favor del cliente': '', 'Folios': '', 'Forma de pago': '', 'Referencia': '', 'Folio': '', 'Material': '', 'Kg': '', 'Importe aplicado': '' };
  const filas = [];
  lineasOrdenadas(datos.grupos, datos.usos).forEach(({ item, esUso }) => {
    filas.push({
      ...vacio, 'Fecha': item.fecha, 'Cliente': item.cliente, 'Tipo': esUso ? item.etiqueta : 'Cobro',
      'Dinero recibido': esUso ? 0 : item.dineroRecibido, 'Pago folios': esUso ? item.monto : item.pagoFolios, 'Quedó a favor del cliente': esUso ? 0 : item.quedoAFavor,
      'Folios': item.folios.length, 'Forma de pago': esUso ? '' : item.formaPago, 'Referencia': esUso ? '' : item.referencia
    });
    if (!conDesglose) return;
    item.folios.forEach((f) => filas.push({ ...vacio, 'Fecha': item.fecha, 'Cliente': item.cliente, 'Tipo': 'desglose', 'Folio': f.folio, 'Material': f.material, 'Kg': f.kg, 'Importe aplicado': f.importe }));
    if (!esUso && item.quedoAFavor > 0) filas.push({ ...vacio, 'Fecha': item.fecha, 'Cliente': item.cliente, 'Tipo': 'desglose', 'Folio': 'Quedó a favor del cliente', 'Importe aplicado': item.quedoAFavor });
  });
  if (filas.length > 0) {
    filas.push({ ...vacio, 'Cliente': 'TOTAL DEL PERIODO', 'Dinero recibido': datos.totales.dineroRecibido, 'Pago folios': datos.totales.pagoFolios, 'Quedó a favor del cliente': datos.totales.quedoAFavor, 'Folios': datos.totales.folios });
    if (datos.totales.usoSaldoAFavor > 0) filas.push({ ...vacio, 'Cliente': `${motor().ETIQUETA_USO}, no suma`, 'Pago folios': datos.totales.usoSaldoAFavor });
  }
  return filas;
}

function exportarCobrosCSV() {
  const fecha = window.obtenerFechaMexico();
  window.exportarCSV(construirFilasCSVCobros(obtenerGruposDelPeriodo(), incluirDesgloseExportacion), `cobros_${tabActiva}_${fecha}.csv`);
}

function crearBotonesExportar() {
  const div = document.createElement('div');
  div.className = 'destaraje-exportar';
  div.appendChild(crearBoton('Exportar CSV', () => exportarCobrosCSV()));

  const opcion = document.createElement('label');
  opcion.className = 'cobros-opcion-desglose';
  opcion.style.cssText = 'display:inline-flex;align-items:center;gap:0.35rem;margin-left:0.5rem';
  const check = document.createElement('input');
  check.type = 'checkbox';
  check.id = 'cobros-incluir-desglose';
  check.checked = incluirDesgloseExportacion;
  check.addEventListener('change', () => { incluirDesgloseExportacion = check.checked; });
  opcion.appendChild(check);
  opcion.appendChild(document.createTextNode('Incluir desglose de folios en la exportación'));
  div.appendChild(opcion);

  const botonCaptura = crearBoton('Vista para captura', abrirVistaCapturaCobros);
  botonCaptura.id = 'btn-vista-captura-cobros';
  div.appendChild(botonCaptura);
  return div;
}

function crearStats() {
  const div = document.createElement('div');
  div.id = 'cobros-stats';
  div.className = 'card destaraje-stats';
  return div;
}

function renderCobros(container) {
  tabActiva = 'hoy';
  filtros = { folio: '', desde: '', hasta: '', cliente: '', material: '' };
  detallesAbiertos.clear();
  incluirDesgloseExportacion = false;

  container.appendChild(crearTabsInternas());
  container.appendChild(crearBarraFiltros());
  container.appendChild(crearStats());
  container.appendChild(crearBotonesExportar());
  container.appendChild(crearTabla());

  renderizarVista();
}

Object.assign(window.EVE_COBROS, { construirFilasCSVCobros, obtenerRegistrosParaTab, revertirCobroCompleto });
window.EVE_MODULES.cobros = { render: renderCobros };

})();
