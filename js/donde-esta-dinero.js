(function () {

// Finanzas › ¿Dónde está el dinero? Reporte del dinero que está en manos de los proveedores como anticipo.
//   Anticipos al inicio + Dinero entregado a proveedores − Pago tickets − Uso de anticipo = Anticipos al final.
// Todas las cifras salen de window.EVE_ANTICIPOS.dondeEstaElDinero (el mismo motor que usa el Dashboard Ejecutivo de socios); aquí solo
// se pinta, se compara con el Flujo de efectivo (window.EVE_FLUJO, sin IVA) y se exporta a PDF.
// Fuentes: recibos_pago (una lectura al abrir), pagos y proveedores (ya en window.EVE).

const A = () => window.EVE_ANTICIPOS;
const moneda = (v) => window.formatearMoneda(v);
const fecha = (f) => (f ? window.formatearFecha(f) : '—');
const centavos = (v) => Math.round((Number(v) || 0) * 100);

let filtros = { periodo: 'semana', desde: '', hasta: '' };
let recibosCargados = null;
let reporteActual = null;

async function cargarRecibos() {
  const snapshot = await window.db.collection('recibos_pago').get();
  return window.unificarProveedorEnRegistros(snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })));
}

// Salidas a proveedores del Flujo de efectivo (pagos de tickets sin IVA + anticipos) en el periodo, total y por proveedor, con el
// mismo construirMovimientosFlujo que la pantalla de Flujo. Los «Anticipo a proveedor» capturados a mano en Flujo van aparte.
function salidasProveedoresFlujo(desde, hasta) {
  const eve = window.EVE || {};
  const movimientos = window.EVE_FLUJO.construirMovimientosFlujo({
    pagos: eve.registrosPagos || [], movimientosManuales: eve.flujoMovimientos || [], cobros: [], gastos: []
  });
  const enRango = (m) => (!desde || m.fecha >= desde) && (!hasta || m.fecha <= hasta);
  const porProveedor = new Map();
  let totalC = 0;
  let manualesC = 0;
  movimientos.filter(enRango).forEach((m) => {
    if (m.origen === 'pago' || m.origen === 'anticipo') {
      totalC += centavos(m.salida);
      const n = window.normalizarProveedor(m.contraparte);
      porProveedor.set(n, (porProveedor.get(n) || 0) + centavos(m.salida));
    } else if (m.origen === 'manual' && m.tipoManual === 'Anticipo a proveedor') {
      manualesC += centavos(m.salida);
    }
  });
  return { total: totalC / 100, manuales: manualesC / 100, porProveedor };
}

function calcularReporte(recibos, filtrosReporte, hoy) {
  const eve = window.EVE || {};
  const fechaHoy = hoy || window.obtenerFechaMexico();
  const rango = A().rangoPeriodo(filtrosReporte.periodo, fechaHoy, filtrosReporte.desde, filtrosReporte.hasta);
  const reporte = A().dondeEstaElDinero({
    recibos, pagos: eve.registrosPagos || [], proveedores: eve.proveedores || [], desde: rango.desde, hasta: rango.hasta, hoy: fechaHoy
  });
  const flujo = salidasProveedoresFlujo(rango.desde, rango.hasta);
  const pagos = eve.registrosPagos || [];
  reporte.flujo = A().compararConFlujo(reporte.dineroEntregado, flujo.total, A().ivaPagosPeriodo(pagos, rango.desde, rango.hasta));
  reporte.flujo.anticiposManuales = flujo.manuales;
  // Proveedores cuyo Dinero entregado no coincide con sus salidas en Flujo (+ IVA): cualquier centavo es un error real.
  const nombres = new Set([...reporte.porProveedor.map((p) => p.proveedor), ...flujo.porProveedor.keys()]);
  reporte.flujo.diferenciasPorProveedor = Array.from(nombres).map((n) => {
    const entregado = (reporte.porProveedor.find((p) => p.proveedor === n) || { dineroEntregado: 0 }).dineroEntregado;
    const comparacion = A().compararConFlujo(entregado, (flujo.porProveedor.get(n) || 0) / 100, A().ivaPagosPeriodo(pagos, rango.desde, rango.hasta, n));
    return { proveedor: n, ...comparacion };
  }).filter((c) => !c.cuadra).sort((a, b) => a.proveedor.localeCompare(b.proveedor));
  return reporte;
}

function fuentesFaltantes() {
  const eve = window.EVE || {};
  const faltan = [];
  if (!Array.isArray(eve.registrosPagos)) faltan.push('pagos');
  if (!Array.isArray(eve.proveedores)) faltan.push('proveedores (saldo de anticipos)');
  return faltan;
}

// ── Pantalla ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

function lineasBloque(r) {
  const lineas = [
    [`Anticipos al inicio${r.desde ? ` (al ${fecha(sumarDia(r.desde, -1))})` : ''}`, r.anticiposInicio, ''],
    ['+ Dinero entregado a proveedores', r.dineroEntregado, ''],
    ['− Pago tickets', r.pagoTickets, ''],
    ['− Uso de anticipo (sin dinero nuevo)', r.usoAnticipo, '']
  ];
  if (centavos(r.otrosAnticipos) !== 0) lineas.push(['+ Anticipos registrados sin recibo', r.otrosAnticipos, '']);
  lineas.push([`= Anticipos al final${r.hasta ? ` (al ${fecha(r.hasta)})` : ''} · dinero en manos de proveedores`, r.anticiposFinal, 'total']);
  return lineas;
}

function sumarDia(fechaISO, dias) {
  const f = new Date(`${fechaISO}T12:00:00Z`);
  f.setUTCDate(f.getUTCDate() + dias);
  return f.toISOString().slice(0, 10);
}

function textoComprobacionFlujo(f) {
  const base = `Salidas a proveedores en Flujo (sin IVA) ${moneda(f.salidasFlujo)} + IVA de esos pagos ${moneda(f.ivaPagos)} = ${moneda(f.flujoConIva)}`;
  return f.cuadra ? `${base} = Dinero entregado ${moneda(f.dineroEntregado)}. Cuadra.`
    : `${base}, pero Dinero entregado es ${moneda(f.dineroEntregado)}. Diferencia: ${moneda(f.diferencia)}.`;
}

function construirVista(r) {
  const cont = document.createElement('div');
  cont.className = 'ded-vista';

  const bloque = document.createElement('table');
  bloque.className = 'tabla-destaraje ded-bloque';
  bloque.style.cssText = 'max-width:640px;font-size:1.05rem';
  const cuerpo = document.createElement('tbody');
  lineasBloque(r).forEach(([etiqueta, monto, clase]) => {
    const fila = document.createElement('tr');
    if (clase) { fila.className = 'ded-total'; fila.style.fontWeight = '700'; fila.style.borderTop = '2px solid var(--azul-marino)'; }
    const c1 = document.createElement('td');
    c1.textContent = etiqueta;
    const c2 = document.createElement('td');
    c2.textContent = moneda(monto);
    c2.style.textAlign = 'right';
    fila.appendChild(c1);
    fila.appendChild(c2);
    cuerpo.appendChild(fila);
  });
  bloque.appendChild(cuerpo);
  cont.appendChild(bloque);

  if (!r.cuadra) {
    const alerta = document.createElement('p');
    alerta.className = 'ded-alerta-identidad';
    alerta.style.cssText = 'color:#c62828;font-weight:700';
    alerta.textContent = `Las cuentas no cierran: la suma da ${moneda(r.anticiposFinal - r.diferencia)} y el saldo de anticipos es ${moneda(r.anticiposFinal)}. Diferencia: ${moneda(r.diferencia)}.`;
    cont.appendChild(alerta);
  }

  const comprobacion = document.createElement('div');
  comprobacion.className = 'ded-comprobacion-flujo';
  comprobacion.style.cssText = `margin:1rem 0;padding:0.75rem;border-radius:8px;border:2px solid ${r.flujo.cuadra ? '#1a7f37' : '#c62828'};color:${r.flujo.cuadra ? '#1a7f37' : '#c62828'};font-weight:600`;
  comprobacion.textContent = `Comprobación con Flujo de efectivo: ${textoComprobacionFlujo(r.flujo)}`;
  cont.appendChild(comprobacion);
  if (r.flujo.diferenciasPorProveedor.length > 0) {
    const lista = document.createElement('ul');
    lista.className = 'ded-diferencias';
    r.flujo.diferenciasPorProveedor.forEach((d) => {
      const li = document.createElement('li');
      li.textContent = `${d.proveedor}: Dinero entregado ${moneda(d.dineroEntregado)} · Flujo + IVA ${moneda(d.flujoConIva)} · diferencia ${moneda(d.diferencia)}`;
      lista.appendChild(li);
    });
    cont.appendChild(lista);
  }
  if (centavos(r.flujo.anticiposManuales) !== 0) {
    const nota = document.createElement('p');
    nota.style.color = 'var(--gris-oscuro)';
    nota.textContent = `Aparte, en Flujo hay ${moneda(r.flujo.anticiposManuales)} capturados a mano como «Anticipo a proveedor»: no tienen recibo ni anticipo registrado en CxP.`;
    cont.appendChild(nota);
  }

  const titulo = document.createElement('h4');
  titulo.textContent = `Anticipos vivos por proveedor (al ${fecha(r.corte)})`;
  cont.appendChild(titulo);
  const tabla = document.createElement('table');
  tabla.className = 'tabla-destaraje ded-vivos';
  tabla.innerHTML = '<thead><tr><th data-tipo="texto">Proveedor</th><th data-tipo="moneda">Anticipo pendiente</th><th data-tipo="fecha">Anticipo más antiguo sin surtir</th><th data-tipo="numero">Días</th></tr></thead>';
  const tbody = document.createElement('tbody');
  if (r.vivos.length === 0) {
    const fila = document.createElement('tr');
    fila.innerHTML = '<td colspan="4">Ningún proveedor tiene anticipo pendiente</td>';
    tbody.appendChild(fila);
  }
  r.vivos.forEach((v) => {
    const fila = document.createElement('tr');
    [v.proveedor, moneda(v.pendiente), fecha(v.fechaMasAntigua), v.dias === null ? '—' : String(v.dias)].forEach((valor) => {
      const celda = document.createElement('td');
      celda.textContent = valor;
      fila.appendChild(celda);
    });
    tbody.appendChild(fila);
  });
  tabla.appendChild(tbody);
  const pie = document.createElement('tfoot');
  const filaPie = document.createElement('tr');
  filaPie.style.fontWeight = '700';
  ['Total', moneda(r.totalVivos), '', ''].forEach((valor) => { const c = document.createElement('td'); c.textContent = valor; filaPie.appendChild(c); });
  pie.appendChild(filaPie);
  tabla.appendChild(pie);
  cont.appendChild(tabla);
  return cont;
}

// ── PDF ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

async function generarPDF(r) {
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF();
  const ancho = pdf.internal.pageSize.getWidth();
  const marca = (window.EVE_CXP && window.EVE_CXP.COLOR_MARCA_PDF) || [0, 29, 61];
  let logo = null;
  try { logo = window.cargarLogoEmpresa ? await window.cargarLogoEmpresa() : null; } catch (e) { logo = null; }
  if (logo) { const m = window.medidasLogoEmpresa(40, 20); pdf.addImage(logo, 'PNG', 14, 10, m.ancho, m.alto); }
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(17);
  pdf.text('¿DÓNDE ESTÁ EL DINERO?', ancho - 14, 18, { align: 'right' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(11);
  pdf.text(`Del ${fecha(r.desde)} al ${fecha(r.hasta)}`, ancho - 14, 25, { align: 'right' });
  pdf.autoTable({
    startY: 34,
    body: lineasBloque(r).map(([etiqueta, monto]) => [etiqueta, moneda(monto)]),
    styles: { fontSize: 12 },
    columnStyles: { 1: { halign: 'right' } },
    didParseCell: (d) => { if (d.row.index === lineasBloque(r).length - 1) d.cell.styles.fontStyle = 'bold'; },
    theme: 'plain'
  });
  let y = pdf.lastAutoTable.finalY + 8;
  pdf.setFontSize(10);
  const lineasFlujo = pdf.splitTextToSize(`Comprobación con Flujo de efectivo: ${textoComprobacionFlujo(r.flujo)}`, ancho - 28);
  pdf.text(lineasFlujo, 14, y);
  y += lineasFlujo.length * 5 + 2;
  if (!r.cuadra) {
    pdf.text(`Las cuentas no cierran. Diferencia: ${moneda(r.diferencia)}.`, 14, y);
    y += 6;
  }
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.text(`Anticipos vivos por proveedor (al ${fecha(r.corte)})`, 14, y + 4);
  pdf.autoTable({
    startY: y + 7,
    head: [['Proveedor', 'Anticipo pendiente', 'Anticipo más antiguo sin surtir', 'Días']],
    body: r.vivos.map((v) => [v.proveedor, moneda(v.pendiente), fecha(v.fechaMasAntigua), v.dias === null ? '—' : String(v.dias)]),
    foot: [['Total', moneda(r.totalVivos), '', '']],
    headStyles: { fillColor: marca },
    footStyles: { fillColor: [240, 240, 240], textColor: [0, 0, 0], fontStyle: 'bold' },
    columnStyles: { 1: { halign: 'right' }, 3: { halign: 'right' } }
  });
  pdf.save(`Donde_esta_el_dinero_${r.desde}_${r.hasta}.pdf`);
  return pdf;
}

// ── Módulo ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

async function refrescar() {
  const contenido = document.getElementById('ded-contenido');
  if (!contenido) return;
  document.querySelectorAll('.ded-personalizado').forEach((el) => { el.style.display = filtros.periodo === 'personalizado' ? '' : 'none'; });
  const faltan = fuentesFaltantes();
  const aviso = document.getElementById('ded-aviso');
  aviso.style.display = faltan.length ? '' : 'none';
  aviso.textContent = faltan.length ? `Tu usuario no puede leer: ${faltan.join(', ')}. Las cifras saldrían incompletas.` : '';
  try {
    if (!recibosCargados) recibosCargados = await cargarRecibos();
  } catch (error) {
    contenido.textContent = `No se pudieron leer los recibos de pago: ${error.message}`;
    return;
  }
  reporteActual = calcularReporte(recibosCargados, filtros);
  contenido.innerHTML = '';
  contenido.appendChild(construirVista(reporteActual));
  window.activarOrdenamiento(contenido.querySelector('.ded-vivos'));
}

function render(container) {
  filtros = { periodo: 'semana', desde: '', hasta: '' };
  recibosCargados = null;
  const tarjeta = document.createElement('div');
  tarjeta.className = 'card';
  tarjeta.innerHTML = `
    <h3>¿Dónde está el dinero?</h3>
    <p style="color:var(--gris-oscuro);margin-top:0">Dinero entregado a proveedores que todavía no se convierte en material.</p>
    <div class="filtros-bar" style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:flex-end">
      <label class="filtro-campo"><span>Periodo</span><select id="ded-periodo"></select></label>
      <label class="filtro-campo ded-personalizado"><span>Desde</span><input type="date" id="ded-desde"></label>
      <label class="filtro-campo ded-personalizado"><span>Hasta</span><input type="date" id="ded-hasta"></label>
      <button type="button" id="ded-pdf" class="btn-secondary">Exportar PDF</button>
    </div>
    <p id="ded-aviso" style="display:none;color:#c62828;font-weight:600"></p>
    <div id="ded-contenido" style="margin-top:0.75rem">Cargando…</div>`;
  const select = tarjeta.querySelector('#ded-periodo');
  A().PERIODOS.forEach((p) => { const o = document.createElement('option'); o.value = p.valor; o.textContent = p.etiqueta; select.appendChild(o); });
  select.value = filtros.periodo;
  select.addEventListener('change', () => { filtros.periodo = select.value; refrescar(); });
  tarjeta.querySelector('#ded-desde').addEventListener('change', (e) => { filtros.desde = e.target.value; refrescar(); });
  tarjeta.querySelector('#ded-hasta').addEventListener('change', (e) => { filtros.hasta = e.target.value; refrescar(); });
  tarjeta.querySelector('#ded-pdf').addEventListener('click', () => {
    if (!reporteActual) return;
    generarPDF(reporteActual).catch((e) => window.showError(e.message));
  });
  container.appendChild(tarjeta);
  refrescar().catch((e) => window.showError(e.message));
}

window.EVE_MODULES.dondeDinero = { render };
window.EVE_DONDE_DINERO = { calcularReporte, salidasProveedoresFlujo, construirVista, generarPDF, textoComprobacionFlujo };

})();
