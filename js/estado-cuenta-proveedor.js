(function () {

// Estado de cuenta SENCILLO del proveedor (CxP, junto al Estado de cuenta proveedor de siempre, que no cambia).
// Todas las cifras salen de window.EVE_ANTICIPOS.estadoCuentaProveedor: aquí solo se pinta, se exporta y se copia.
// Tabla: Fecha · Ticket · Material · Importe · Cómo vamos (los pagos dicen «Te pagamos» / «Te adelantamos» en Material).
// Recuadro final (motor: lineasRecuadroEstadoCuenta): ENTREGASTE por material y precio, Total entregado, Más/Menos el saldo inicial,
// Menos lo que te pagamos y el resultado. «Te debemos» en verde y «Nos debes» en rojo. Nunca: saldo a favor, aplicado, liquidado,
// abono ni signos negativos. Si no cuadra con CxP − anticipo vigente, o si la aritmética del recuadro no da el saldo final al centavo,
// se avisa con la diferencia y no se puede exportar (PDF ni WhatsApp).

const VERDE = '#1a7f37';
const ROJO = '#c62828';
const COLOR_PDF = { te_debemos: [26, 127, 55], nos_debes: [198, 40, 40], a_mano: [0, 29, 61] };

let estadoActual = null;
let recibosProveedorCache = new Map(); // proveedor -> recibos_pago (lectura por proveedor, una vez por apertura del modal)

const A = () => window.EVE_ANTICIPOS;
const moneda = (v) => window.formatearMoneda(v);
const fecha = (f) => (f ? window.formatearFecha(f) : '—');
const kgTexto = (kg) => `${Number(kg || 0).toLocaleString('es-MX', { maximumFractionDigits: 2 })} kg`;

function colorSaldo(clave) {
  return clave === 'te_debemos' ? VERDE : (clave === 'nos_debes' ? ROJO : 'var(--azul-marino)');
}

function textoSaldo(saldo) {
  const s = A().textoSaldoProveedor(saldo);
  return { ...s, linea: s.clave === 'a_mano' ? 'Estamos a mano' : `${s.texto} ${moneda(s.monto)}` };
}

// Celdas Ticket y Material de un renglón de la tabla. Material: nombre del material, «Te pagamos» / «Te adelantamos» o «Saldo anterior».
function celdasMovimiento(m) {
  if (m.tipo === 'pago') return { ticket: '', material: m.etiqueta };
  if (m.saldoInicial) return { ticket: '', material: 'Saldo anterior' };
  return { ticket: String(m.ticket || ''), material: m.material || '' };
}

function descripcionMovimiento(m) {
  const c = celdasMovimiento(m);
  return [c.ticket, c.material].filter(Boolean).join(' ');
}

function lineasRecuadro(estado) {
  return A().lineasRecuadroEstadoCuenta(estado, moneda, kgTexto, fecha);
}

function lineaSaldoFinal(estado) {
  return lineasRecuadro(estado).find((l) => l.tipo === 'resultado').izquierda;
}

function lineaSaldoInicial(estado) {
  const s = A().textoSaldoProveedor(estado.saldoInicial);
  if (s.clave === 'te_debemos') return `Al inicio te debíamos ${moneda(s.monto)}`;
  if (s.clave === 'nos_debes') return `Al inicio nos debías ${moneda(s.monto)}`;
  return 'Al inicio estábamos a mano';
}

function textoWhatsApp(estado) {
  return A().textoWhatsAppEstadoCuenta(estado, moneda, kgTexto, fecha);
}

// Todo el texto que se exporta (pantalla, PDF y WhatsApp) pasa por este filtro antes de salir.
function palabraProhibidaEnExportacion(estado) {
  const textos = [lineaSaldoInicial(estado), textoWhatsApp(estado),
    ...lineasRecuadro(estado).map((l) => `${l.izquierda} ${l.derecha}`),
    ...estado.movimientos.map((m) => `${descripcionMovimiento(m)} ${textoSaldo(m.saldo).linea}`)];
  return textos.map((t) => A().contienePalabraProhibida(t)).find(Boolean) || '';
}

function proveedoresDisponibles() {
  const eve = window.EVE || {};
  const nombres = new Set();
  (eve.cuentasPorPagar || []).forEach((c) => { if (c.proveedor) nombres.add(window.normalizarProveedor(c.proveedor)); });
  (eve.proveedores || []).forEach((p) => { if (p.nombre) nombres.add(window.normalizarProveedor(p.nombre)); });
  return Array.from(nombres).sort((a, b) => a.localeCompare(b));
}

async function cargarRecibosProveedor(proveedor) {
  if (recibosProveedorCache.has(proveedor)) return recibosProveedorCache.get(proveedor);
  const variantes = window.variantesProveedor(proveedor).slice(0, 10);
  const snapshot = await window.db.collection('recibos_pago').where('proveedor', 'in', variantes).get();
  const recibos = window.unificarProveedorEnRegistros(snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })));
  recibosProveedorCache.set(proveedor, recibos);
  return recibos;
}

// datos: { proveedor, periodo, desde, hasta, recibos, hoy } → estado del motor con la misma fuente que CxP (window.EVE).
function calcularEstado(datos) {
  const eve = window.EVE || {};
  const hoy = datos.hoy || window.obtenerFechaMexico();
  const rango = A().rangoPeriodo(datos.periodo, hoy, datos.desde, datos.hasta);
  return A().estadoCuentaProveedor({
    cuentasPorPagar: eve.cuentasPorPagar || [],
    recibos: datos.recibos || [],
    pagos: eve.registrosPagos || [],
    proveedores: eve.proveedores || [],
    proveedor: datos.proveedor,
    desde: rango.desde,
    hasta: rango.hasta,
    hoy
  });
}

// ── Pantalla ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

function construirVista(estado) {
  const cont = document.createElement('div');
  cont.className = 'ecs-vista';

  if (!estado.cuadre.cuadra) {
    const alerta = document.createElement('div');
    alerta.className = 'ecs-alerta-cuadre';
    alerta.style.cssText = `border:2px solid ${ROJO};background:#fdecea;color:${ROJO};padding:0.75rem;border-radius:8px;margin-bottom:0.75rem;font-weight:600`;
    alerta.textContent = `No cuadra: este estado de cuenta da ${textoSaldo(estado.cuadre.calculado).linea}, pero CxP dice ${moneda(estado.cuadre.saldoCxP)} por pagar menos ${moneda(estado.cuadre.anticipoVigente)} de anticipo vigente (${textoSaldo(estado.cuadre.esperado).linea}). Diferencia: ${moneda(Math.abs(estado.cuadre.diferencia))}. No se puede exportar hasta corregirlo.`;
    cont.appendChild(alerta);
  }
  const recuadroDatos = estado.recuadro;
  if (recuadroDatos && !recuadroDatos.cuadre.cuadra) {
    const alerta = document.createElement('div');
    alerta.className = 'ecs-alerta-cuadre ecs-alerta-recuadro';
    alerta.style.cssText = `border:2px solid ${ROJO};background:#fdecea;color:${ROJO};padding:0.75rem;border-radius:8px;margin-bottom:0.75rem;font-weight:600`;
    alerta.textContent = `No cuadra el recuadro: lo entregado y lo pagado dan ${textoSaldo(recuadroDatos.cuadre.calculado).linea}, pero el saldo final es ${textoSaldo(recuadroDatos.cuadre.saldoFinal).linea}. Diferencia: ${moneda(Math.abs(recuadroDatos.cuadre.diferencia))}. No se puede exportar hasta corregirlo.`;
    cont.appendChild(alerta);
  }
  if (recuadroDatos && recuadroDatos.ticketsSinPrecio.length) {
    const aviso = document.createElement('div');
    aviso.className = 'ecs-aviso-sin-precio';
    aviso.style.cssText = 'border:1px solid #e69500;background:#fff6e0;padding:0.6rem;border-radius:8px;margin-bottom:0.75rem';
    aviso.textContent = `Tickets sin precio guardado (se usó importe entre kg): ${recuadroDatos.ticketsSinPrecio.map((x) => `${x.ticket || 'sin número'} ${x.material} ${moneda(x.precio)}/kg`).join(' · ')}`;
    cont.appendChild(aviso);
  }

  const inicio = document.createElement('p');
  inicio.className = 'ecs-saldo-inicial';
  inicio.style.cssText = `font-size:1.1rem;font-weight:600;color:${colorSaldo(A().textoSaldoProveedor(estado.saldoInicial).clave)}`;
  inicio.textContent = `${lineaSaldoInicial(estado)} (al ${fecha(estado.desde ? sumarDia(estado.desde, -1) : '')})`;
  cont.appendChild(inicio);

  const tabla = document.createElement('table');
  tabla.className = 'tabla-destaraje ecs-tabla';
  tabla.style.fontSize = '1.05rem';
  tabla.innerHTML = '<thead><tr><th>Fecha</th><th>Ticket</th><th>Material</th><th>Importe</th><th>Cómo vamos</th></tr></thead>';
  const tbody = document.createElement('tbody');
  if (estado.movimientos.length === 0) {
    const fila = document.createElement('tr');
    fila.innerHTML = '<td colspan="5">Sin movimientos en este periodo</td>';
    tbody.appendChild(fila);
  }
  estado.movimientos.forEach((m) => {
    const fila = document.createElement('tr');
    fila.className = m.tipo === 'pago' ? 'ecs-fila-pago' : 'ecs-fila-entrega';
    const saldo = textoSaldo(m.saldo);
    const celdas = celdasMovimiento(m);
    [fecha(m.fecha), celdas.ticket, celdas.material, moneda(m.importe), saldo.linea].forEach((valor, i) => {
      const celda = document.createElement('td');
      celda.textContent = valor;
      if (i === 3) celda.style.textAlign = 'right';
      if (i === 4) { celda.style.color = colorSaldo(saldo.clave); celda.style.fontWeight = '600'; }
      fila.appendChild(celda);
    });
    tbody.appendChild(fila);
  });
  tabla.appendChild(tbody);
  const envoltura = document.createElement('div');
  envoltura.style.cssText = 'overflow-x:auto;max-width:100%';
  envoltura.appendChild(tabla);
  cont.appendChild(envoltura);

  const final = A().textoSaldoProveedor(estado.saldoFinal);
  const recuadro = document.createElement('div');
  recuadro.className = 'ecs-recuadro-final';
  recuadro.style.cssText = `border:3px solid ${colorSaldo(final.clave)};border-radius:10px;padding:1rem;margin-top:1rem;font-size:1.15rem;line-height:1.7`;
  lineasRecuadro(estado).forEach((l) => {
    if (l.tipo === 'resultado') {
      const grande = document.createElement('div');
      grande.className = 'ecs-saldo-final';
      grande.style.cssText = `font-size:1.8rem;font-weight:800;color:${colorSaldo(final.clave)};margin-top:0.4rem`;
      grande.textContent = l.izquierda;
      recuadro.appendChild(grande);
      return;
    }
    const fila = document.createElement('div');
    fila.className = `ecs-recuadro-${l.tipo}`;
    fila.style.cssText = 'display:flex;justify-content:space-between;gap:1rem';
    if (l.tipo === 'titulo') fila.style.cssText += ';font-weight:800;letter-spacing:0.05em';
    if (l.tipo === 'total') fila.style.cssText += ';font-weight:700;border-top:1px solid #ccc;margin-top:0.2rem';
    if (l.tipo === 'entrega') fila.style.cssText += ';padding-left:0.75rem';
    const izq = document.createElement('span');
    izq.textContent = l.izquierda;
    const der = document.createElement('span');
    der.textContent = l.derecha;
    der.style.whiteSpace = 'nowrap';
    if (l.clave) izq.style.color = colorSaldo(l.clave);
    fila.appendChild(izq);
    fila.appendChild(der);
    recuadro.appendChild(fila);
  });
  cont.appendChild(recuadro);
  return cont;
}

function sumarDia(fechaISO, dias) {
  const f = new Date(`${fechaISO}T12:00:00Z`);
  f.setUTCDate(f.getUTCDate() + dias);
  return f.toISOString().slice(0, 10);
}

// ── PDF: una hoja con logo, letra grande y Firma de conformidad; segunda hoja opcional con el detalle de tickets ─────────────

async function generarPDF(estado, conDetalle) {
  validarExportacion(estado);
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF();
  const ancho = pdf.internal.pageSize.getWidth();
  const alto = pdf.internal.pageSize.getHeight();
  const marca = (window.EVE_CXP && window.EVE_CXP.COLOR_MARCA_PDF) || [0, 29, 61];

  let logo = null;
  try { logo = window.cargarLogoEmpresa ? await window.cargarLogoEmpresa() : null; } catch (e) { logo = null; }
  if (logo) {
    const m = window.medidasLogoEmpresa(48, 24);
    pdf.addImage(logo, 'PNG', 14, 10, m.ancho, m.alto);
  }
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(20);
  pdf.text('ESTADO DE CUENTA', ancho - 14, 18, { align: 'right' });
  pdf.setFontSize(16);
  pdf.text(estado.proveedor, ancho - 14, 27, { align: 'right' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(12);
  pdf.text(`Del ${fecha(estado.desde)} al ${fecha(estado.hasta)}`, ancho - 14, 34, { align: 'right' });

  let y = 44;
  const inicio = A().textoSaldoProveedor(estado.saldoInicial);
  pdf.setFontSize(14);
  pdf.setFont('helvetica', 'bold');
  pdf.setTextColor(...COLOR_PDF[inicio.clave]);
  pdf.text(lineaSaldoInicial(estado), 14, y);
  pdf.setTextColor(0, 0, 0);
  y += 4;

  const filas = estado.movimientos.length;
  const tamano = filas <= 10 ? 13 : (filas <= 18 ? 11 : (filas <= 28 ? 9 : 7));
  pdf.autoTable({
    startY: y,
    head: [['Fecha', 'Ticket', 'Material', 'Importe', 'Cómo vamos']],
    body: estado.movimientos.map((m) => { const c = celdasMovimiento(m); return [fecha(m.fecha), c.ticket, c.material, moneda(m.importe), textoSaldo(m.saldo).linea]; }),
    styles: { fontSize: tamano, cellPadding: tamano >= 11 ? 2.2 : 1.2 },
    headStyles: { fillColor: marca, fontSize: tamano },
    columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right', fontStyle: 'bold' } },
    didParseCell: (dato) => {
      if (dato.section !== 'body' || dato.column.index !== 4) return;
      const m = estado.movimientos[dato.row.index];
      dato.cell.styles.textColor = COLOR_PDF[A().textoSaldoProveedor(m.saldo).clave];
    },
    margin: { left: 14, right: 14 }
  });
  y = pdf.lastAutoTable.finalY + 8;

  const final = A().textoSaldoProveedor(estado.saldoFinal);
  const lineas = lineasRecuadro(estado);
  const renglones = lineas.filter((l) => l.tipo !== 'resultado');
  const paso = renglones.length > 10 ? 5.5 : 7;
  const altoRecuadro = 8 + renglones.length * paso + 16;
  if (y + altoRecuadro + 30 > alto) {
    pdf.addPage();
    y = 20;
  }
  pdf.setDrawColor(...COLOR_PDF[final.clave]);
  pdf.setLineWidth(1);
  pdf.rect(14, y, ancho - 28, altoRecuadro);
  let yLinea = y + 8;
  renglones.forEach((l) => {
    pdf.setFont('helvetica', l.tipo === 'titulo' || l.tipo === 'total' ? 'bold' : 'normal');
    pdf.setFontSize(renglones.length > 10 ? 11 : 13);
    if (l.clave) pdf.setTextColor(...COLOR_PDF[l.clave]);
    pdf.text(l.izquierda, l.tipo === 'entrega' ? 23 : 19, yLinea);
    pdf.setTextColor(0, 0, 0);
    if (l.derecha) pdf.text(l.derecha, ancho - 19, yLinea, { align: 'right' });
    yLinea += paso;
  });
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(20);
  pdf.setTextColor(...COLOR_PDF[final.clave]);
  pdf.text(lineaSaldoFinal(estado), 19, yLinea + 6);
  pdf.setTextColor(0, 0, 0);

  const yFirma = alto - 20;
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.4);
  pdf.line(ancho / 2 - 45, yFirma, ancho / 2 + 45, yFirma);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(12);
  pdf.text('Firma de conformidad', ancho / 2, yFirma + 6, { align: 'center' });
  pdf.setFontSize(10);
  pdf.text(estado.proveedor, ancho / 2, yFirma + 11, { align: 'center' });

  if (conDetalle) {
    pdf.addPage();
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(16);
    pdf.text(`Detalle de tickets · ${estado.proveedor}`, 14, 18);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(11);
    pdf.text(`Del ${fecha(estado.desde)} al ${fecha(estado.hasta)}`, 14, 25);
    pdf.autoTable({
      startY: 30,
      head: [['Fecha', 'Ticket', 'Material', 'Kg', 'Importe']],
      body: estado.tickets.map((t) => [fecha(t.fecha), t.saldoInicial ? 'Saldo anterior' : t.ticket, t.material, t.saldoInicial ? '' : kgTexto(t.kg), moneda(t.importe)]),
      foot: [['', '', 'Total', kgTexto(estado.totales.kg), moneda(estado.totales.importeEntregado)]],
      styles: { fontSize: 11 },
      headStyles: { fillColor: marca },
      footStyles: { fillColor: [240, 240, 240], textColor: [0, 0, 0], fontStyle: 'bold' },
      columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' } }
    });
  }
  pdf.save(`Estado_Cuenta_${estado.proveedor}_${estado.desde}_${estado.hasta}.pdf`);
  return pdf;
}

// PDF y WhatsApp: solo si cuadra con CxP, si el recuadro cuadra al centavo y sin palabras prohibidas.
function validarExportacion(estado) {
  if (!estado.cuadre.cuadra) throw new Error('El estado de cuenta no cuadra con CxP: no se puede exportar.');
  if (estado.recuadro && !estado.recuadro.cuadre.cuadra) throw new Error('El recuadro no cuadra con el saldo final: no se puede exportar.');
  const prohibida = palabraProhibidaEnExportacion(estado);
  if (prohibida) throw new Error(`El texto contiene una palabra no permitida (${prohibida}).`);
}

async function copiarWhatsApp(estado) {
  validarExportacion(estado);
  const texto = textoWhatsApp(estado);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(texto);
  } else {
    const area = document.createElement('textarea');
    area.value = texto;
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  return texto;
}

// ── Modal ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

function crearModal() {
  const overlay = document.createElement('div');
  overlay.id = 'ecs-overlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal" style="width:min(820px,96vw)">
      <h3>Estado de cuenta sencillo</h3>
      <div class="filtros-bar" style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:flex-end">
        <label class="filtro-campo"><span>Proveedor</span><select id="ecs-proveedor"></select></label>
        <label class="filtro-campo"><span>Periodo</span><select id="ecs-periodo"></select></label>
        <label class="filtro-campo ecs-personalizado"><span>Desde</span><input type="date" id="ecs-desde"></label>
        <label class="filtro-campo ecs-personalizado"><span>Hasta</span><input type="date" id="ecs-hasta"></label>
      </div>
      <div id="ecs-contenido" style="margin-top:0.75rem"></div>
      <div class="destaraje-exportar" style="margin-top:0.75rem;display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center">
        <label style="display:flex;gap:0.3rem;align-items:center"><input type="checkbox" id="ecs-detalle"> Agregar hoja con detalle de tickets</label>
        <button type="button" id="ecs-pdf" class="btn-primary">Exportar PDF</button>
        <button type="button" id="ecs-whatsapp" class="btn-secondary">Copiar texto para WhatsApp</button>
        <button type="button" id="ecs-cerrar" class="btn-secondary">Cerrar</button>
      </div>
    </div>`;
  const selectPeriodo = overlay.querySelector('#ecs-periodo');
  A().PERIODOS.forEach((p) => {
    const opcion = document.createElement('option');
    opcion.value = p.valor;
    opcion.textContent = p.etiqueta;
    selectPeriodo.appendChild(opcion);
  });
  ['#ecs-proveedor', '#ecs-periodo', '#ecs-desde', '#ecs-hasta'].forEach((sel) => overlay.querySelector(sel).addEventListener('change', () => { refrescar(); }));
  overlay.querySelector('#ecs-cerrar').addEventListener('click', () => overlay.classList.remove('open'));
  overlay.querySelector('#ecs-pdf').addEventListener('click', async () => {
    try { await generarPDF(estadoActual, overlay.querySelector('#ecs-detalle').checked); } catch (e) { window.showError(e.message); }
  });
  overlay.querySelector('#ecs-whatsapp').addEventListener('click', async () => {
    try { await copiarWhatsApp(estadoActual); window.showSuccess('Texto copiado. Pégalo en WhatsApp.'); } catch (e) { window.showError(e.message); }
  });
  document.body.appendChild(overlay);
  return overlay;
}

async function refrescar() {
  const overlay = document.getElementById('ecs-overlay');
  const proveedor = overlay.querySelector('#ecs-proveedor').value;
  const periodo = overlay.querySelector('#ecs-periodo').value;
  overlay.querySelectorAll('.ecs-personalizado').forEach((el) => { el.style.display = periodo === 'personalizado' ? '' : 'none'; });
  const contenido = overlay.querySelector('#ecs-contenido');
  const botones = [overlay.querySelector('#ecs-pdf'), overlay.querySelector('#ecs-whatsapp')];
  botones.forEach((b) => { b.disabled = true; });
  contenido.textContent = 'Cargando…';
  let recibos;
  try {
    recibos = await cargarRecibosProveedor(proveedor);
  } catch (error) {
    contenido.textContent = `No se pudieron leer los recibos de pago: ${error.message}`;
    estadoActual = null;
    return;
  }
  estadoActual = calcularEstado({ proveedor, periodo, desde: overlay.querySelector('#ecs-desde').value, hasta: overlay.querySelector('#ecs-hasta').value, recibos });
  contenido.innerHTML = '';
  contenido.appendChild(construirVista(estadoActual));
  const exportable = estadoActual.exportable !== false && estadoActual.cuadre.cuadra;
  botones.forEach((b) => {
    b.disabled = !exportable;
    b.title = exportable ? '' : 'No cuadra: no se puede exportar';
  });
}

function abrir(proveedor) {
  recibosProveedorCache = new Map();
  const overlay = document.getElementById('ecs-overlay') || crearModal();
  const select = overlay.querySelector('#ecs-proveedor');
  select.innerHTML = '';
  const nombres = proveedoresDisponibles();
  const elegido = window.normalizarProveedor(proveedor || nombres[0] || '');
  if (elegido && !nombres.includes(elegido)) nombres.unshift(elegido);
  nombres.forEach((n) => {
    const opcion = document.createElement('option');
    opcion.value = n;
    opcion.textContent = n;
    select.appendChild(opcion);
  });
  select.value = elegido;
  overlay.querySelector('#ecs-periodo').value = 'semana';
  overlay.querySelector('#ecs-desde').value = '';
  overlay.querySelector('#ecs-hasta').value = '';
  overlay.classList.add('open');
  return refrescar();
}

function crearBoton(proveedor) {
  const boton = document.createElement('button');
  boton.type = 'button';
  boton.className = 'btn-secondary ecs-abrir';
  boton.textContent = 'Estado de cuenta sencillo';
  boton.addEventListener('click', () => abrir(proveedor).catch((e) => window.showError(e.message)));
  return boton;
}

window.EVE_ESTADO_CUENTA_SENCILLO = {
  abrir, crearBoton, calcularEstado, construirVista, generarPDF, copiarWhatsApp, textoWhatsApp, descripcionMovimiento, celdasMovimiento, lineasRecuadro,
  lineaSaldoFinal, lineaSaldoInicial, palabraProhibidaEnExportacion
};

})();
