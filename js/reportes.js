(function () {

function esMaterialPZReporte(material) {
  return window.materialesPZ().includes((material || '').toString().trim().toUpperCase());
}

function sumarPorUnidad(registros) {
  let kg = 0;
  let pz = 0;
  for (const registro of registros) {
    if (esMaterialPZReporte(registro.material)) {
      pz += Number(registro.kg) || 0;
    } else {
      kg += Number(registro.kg) || 0;
    }
  }
  return { kg, pz };
}

function agregarPorMaterial(registros) {
  const mapa = new Map();
  for (const registro of registros) {
    const clave = registro.material || '';
    const actual = mapa.get(clave) || 0;
    mapa.set(clave, actual + (Number(registro.kg) || 0));
  }
  return Array.from(mapa.entries())
    .map(([material, kg]) => ({ material, kg, unidad: esMaterialPZReporte(material) ? 'PZ' : 'KG' }))
    .sort((a, b) => b.kg - a.kg);
}

function agregarPorProveedor(registros) {
  const mapaProveedores = new Map();
  for (const registro of registros) {
    const claveProveedor = registro.proveedor || '';
    const claveMaterial = registro.material || '';
    if (!mapaProveedores.has(claveProveedor)) {
      mapaProveedores.set(claveProveedor, new Map());
    }
    const mapaMateriales = mapaProveedores.get(claveProveedor);
    const actual = mapaMateriales.get(claveMaterial) || 0;
    mapaMateriales.set(claveMaterial, actual + (Number(registro.kg) || 0));
  }
  const resultado = [];
  for (const [proveedor, mapaMateriales] of mapaProveedores.entries()) {
    const materiales = Array.from(mapaMateriales.entries())
      .map(([material, kg]) => ({ material, kg }))
      .sort((a, b) => b.kg - a.kg);
    const totalKg = materiales.reduce((suma, m) => suma + m.kg, 0);
    resultado.push({ proveedor, totalKg, materiales });
  }
  return resultado.sort((a, b) => b.totalKg - a.totalKg);
}

function dentroDeRangoReporte(fecha, desde, hasta) {
  if (desde && fecha < desde) return false;
  if (hasta && fecha > hasta) return false;
  return true;
}

const MESES_ES = [
  'ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO',
  'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'
];

function formatearFechaLarga(fechaISO) {
  const [anio, mes, dia] = fechaISO.split('-').map(Number);
  return `${dia} DE ${MESES_ES[mes - 1]} DE ${anio}`;
}

function formatearPeriodo(desde, hasta) {
  if (!desde && !hasta) return 'TODOS LOS REGISTROS';
  if (desde === hasta) return formatearFechaLarga(desde);
  const [anioD, mesD, diaD] = desde.split('-').map(Number);
  const [anioH, mesH, diaH] = hasta.split('-').map(Number);
  if (anioD === anioH && mesD === mesH) {
    return `${diaD} AL ${diaH} DE ${MESES_ES[mesD - 1]} DE ${anioD}`;
  }
  if (anioD === anioH) {
    return `${diaD} DE ${MESES_ES[mesD - 1]} AL ${diaH} DE ${MESES_ES[mesH - 1]} DE ${anioD}`;
  }
  return `${formatearFechaLarga(desde)} AL ${formatearFechaLarga(hasta)}`;
}

function obtenerRangoYEtiqueta(tabId, filtros) {
  if (tabId === 'hoy') {
    const hoy = window.obtenerFechaMexico();
    return { desde: hoy, hasta: hoy, etiquetaReporte: 'HOY', etiquetaPeriodo: formatearPeriodo(hoy, hoy) };
  }
  if (tabId === 'semana') {
    const { inicio: desde, fin: hasta } = window.obtenerRangoSemana();
    return { desde, hasta, etiquetaReporte: 'SEMANA', etiquetaPeriodo: formatearPeriodo(desde, hasta) };
  }
  if (tabId === 'mes') {
    const desde = window.obtenerInicioMes();
    const hasta = window.obtenerFechaMexico();
    return { desde, hasta, etiquetaReporte: 'MES', etiquetaPeriodo: formatearPeriodo(desde, hasta) };
  }
  if (tabId === 'ultimos30') {
    const desde = window.obtenerInicioUltimos30Dias();
    const hasta = window.obtenerFechaMexico();
    return {
      desde, hasta, etiquetaReporte: 'ULTIMOS_30_DIAS',
      etiquetaPeriodo: `ÚLTIMOS 30 DÍAS: ${window.formatearFecha(desde)} al ${window.formatearFecha(hasta)}`
    };
  }
  const desde = (filtros && filtros.desde) || '';
  const hasta = (filtros && filtros.hasta) || '';
  return {
    desde, hasta, etiquetaReporte: 'TODOS',
    etiquetaPeriodo: formatearPeriodo(desde || null, hasta || null)
  };
}

function aplicaFiltroTicket(registro, ticket) {
  return !ticket || String(registro.ticket || '').toUpperCase().includes(ticket.toUpperCase());
}

function aplicaFiltroMaterial(registro, material) {
  return !material || window.normalizarMaterial(registro.material) === window.normalizarMaterial(material);
}

function aplicaFiltroExacto(registro, campo, valor) {
  return !valor || registro[campo] === valor;
}

// Filtro "Tipo de pago" de Pagos (pestaña Todos): solo abonos a saldo inicial o sin ellos; vacío = todos.
function aplicaFiltroTipoPago(registro, tipo) {
  if (tipo === 'saldo-inicial') return !!registro.abonoSaldoInicial;
  if (tipo === 'sin-saldo-inicial') return !registro.abonoSaldoInicial;
  return true;
}

function obtenerVentasNormalizadas() {
  const legado = (window.registrosDestarajeVentaSinMigrar
    ? window.registrosDestarajeVentaSinMigrar()
    : window.EVE.registrosVentas.filter((r) => r.migrado !== true)
  ).map((r) => ({
    ticket: r.ticket, proveedor: r.proveedor || '', material: r.material, kg: Number(r.kg) || 0,
    fechaEntrada: r.fechaEntrada || '', fechaSalida: r.fechaSalida || ''
  }));
  const nuevas = [];
  (window.EVE.ventas || []).forEach((v) => {
    (v.lineas || []).forEach((l) => {
      nuevas.push({
        ticket: v.folio || '', proveedor: v.cliente || '', material: l.material, kg: Number(l.cantidad) || 0,
        fechaEntrada: v.fecha || '', fechaSalida: v.fecha || ''
      });
    });
  });
  return [...legado, ...nuevas];
}

function obtenerDatosPeriodo(desde, hasta, filtrosAdicionales) {
  const f = filtrosAdicionales || {};
  return {
    destaraje: window.EVE.registrosDestaraje.filter((r) =>
      dentroDeRangoReporte(r.fechaSalida, desde, hasta) &&
      aplicaFiltroTicket(r, f.ticket) && aplicaFiltroMaterial(r, f.material) && aplicaFiltroExacto(r, 'proveedor', f.proveedor) &&
      (!f.busqueda || window.coincideBusquedaBascula(r, f.busqueda))
    ),
    ventas: obtenerVentasNormalizadas().filter((r) =>
      dentroDeRangoReporte(r.fechaSalida, desde, hasta) &&
      aplicaFiltroTicket(r, f.ticket) && aplicaFiltroMaterial(r, f.material) && aplicaFiltroExacto(r, 'proveedor', f.cliente)
    ),
    pagos: window.EVE.registrosPagos.filter((r) =>
      !r.revertido &&
      dentroDeRangoReporte(r.fecha, desde, hasta) &&
      aplicaFiltroTicket(r, f.ticket) && aplicaFiltroMaterial(r, f.material) && aplicaFiltroExacto(r, 'proveedor', f.proveedor) &&
      aplicaFiltroTipoPago(r, f.tipo)
    )
  };
}

function construirDetalleTickets(datos) {
  const filas = [];
  datos.destaraje.forEach((r) => filas.push({
    ticket: r.ticket, proveedor: r.proveedor || '', material: r.material, kg: r.kg,
    fechaEntrada: r.fechaEntrada || '', fechaSalida: r.fechaSalida || ''
  }));
  datos.ventas.forEach((r) => filas.push({
    ticket: r.ticket, proveedor: r.proveedor || '', material: r.material, kg: r.kg,
    fechaEntrada: r.fechaEntrada || '', fechaSalida: r.fechaSalida || ''
  }));
  return filas;
}

// Detalle de tickets de Báscula (TXT, PDF y CSV de Báscula): mismo orden que la tabla en pantalla, cronológico por captura
// (window.ordenarPorCaptura). Solo ordena el DETALLE (copia): el desglose y los totales siguen con `datos.destaraje` tal cual.
function detalleBasculaOrdenado(registros) {
  return window.ordenarPorCaptura(registros);
}

// Detalle de Pagos (TXT, PDF y CSV de Pagos): mismo criterio que Báscula (proveedor A-Z y ticket ascendente) y desempate por la
// fecha del pago. Solo ordena el DETALLE (copia): los totales y el desglose por proveedor siguen con `datos.pagos` tal cual.
function detallePagosOrdenado(pagos) {
  return window.ordenarPorProveedorTicket(pagos, 'proveedor', 'ticket', 'fecha');
}

// Deuda de un pago (total menos pagado). Un abono a saldo inicial no es un ticket: su pagado no es deuda negativa, así que aporta 0.
function deudaDePago(p) {
  if (p.abonoSaldoInicial) return 0;
  return (Number(p.total) || 0) - (Number(p.pagado) || 0);
}

// ── Pagos: un ticket pagado en varios abonos cuenta UNA vez ───────────────────────────────────────────────────────────────────
// Cada abono a una cuenta por pagar genera un registro en `pagos` con los kg y el total COMPLETOS del ticket (cxp.js registrarPagoGeneral,
// pagos.js recibo pendiente). Sumar registro por registro contaba dos veces los kg, el total y la deuda de un ticket pagado en dos partes
// (p. ej. anticipo aplicado y luego liquidación). Aquí los abonos NO revertidos se agrupan por ticket + proveedor + material:
//   - Registros, KG y Total cuentan una vez por grupo. Pagado es la suma del pagado de los abonos que están DENTRO de la vista o periodo
//     mostrado: nunca incluye abonos de otras fechas.
//   - Deuda del ticket = max(0, total - la suma del pagado de TODOS sus abonos no revertidos, aunque estén fuera de la vista).
//   - Si los abonos del grupo traen kg o total distintos se usa el del abono MÁS RECIENTE (fechaRegistro, luego fecha e id), sin sumar
//     los demás; si existe la cuenta por pagar del ticket, su total y sus kg tienen prioridad.
//   - Los registros sin ticket (anticipos, abonos a saldo inicial, cualquier pago sin ticket) se cuentan uno por uno. Los anticipos y los
//     abonos a saldo inicial no son compras: aportan su pagado pero no suman registro ni kg. Conservan su cálculo de deuda de siempre
//     (deudaDePago): el abono a saldo inicial 0 y el anticipo resta su pagado.
// En una vista con un periodo (Hoy, Esta Semana, rangos, filtros) el ticket cuenta una vez si tiene algún abono en ella. Ejemplo: ticket de
// $3,000 con anticipo de $1,000 el 28/10 y liquidación de $2,000 el 04/11. Vista del 04/11: 1 registro, Total $3,000, Pagado $2,000, Deuda
// $0. Vista Todos: Pagado $3,000, Deuda $0. Vista del 28/10: Pagado $1,000, Deuda $0.
function textoClavePago(valor) {
  return String(valor === undefined || valor === null ? '' : valor).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function redondearCentavosPagos(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

// Más reciente primero: fechaRegistro, luego fecha del pago y por último el id.
function compararAbonoReciente(a, b) {
  const clave = (p) => [String(p.fechaRegistro || ''), String(p.fecha || ''), String(p.id || '')];
  const x = clave(a);
  const y = clave(b);
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] < y[i] ? 1 : -1;
  }
  return 0;
}

function buscarCxPDelTicket(ticket, proveedor, material) {
  const cuentas = (window.EVE && window.EVE.cuentasPorPagar) || [];
  return cuentas.find((c) => textoClavePago(c.ticket) === ticket && textoClavePago(c.proveedor) === proveedor
    && (!textoClavePago(c.material) || textoClavePago(c.material) === material)) || null;
}

// `universo` (por omisión window.EVE.registrosPagos) es el conjunto COMPLETO de pagos. `pagos` puede ser solo una parte (Hoy, Esta Semana,
// un rango de fechas, filtros): el ticket entra al conteo si tiene al menos un abono en `pagos`.
//   - `pagado` del grupo: SOLO la suma de sus abonos en `pagos` (la vista), nunca los de otras fechas.
//   - `deuda` del grupo: max(0, total - la suma de TODOS sus abonos no revertidos del universo); así un anticipo de la semana pasada y una
//     liquidación de hoy dan deuda $0 en la vista Hoy, con Pagado = lo pagado hoy.
//   - `kg` y `total`: el abono más reciente del universo, o la cuenta por pagar del ticket si existe.
// Los abonos de `pagos` que no estén en el universo (listas de prueba) se agregan al conjunto completo del ticket.
function agruparPagosPorTicket(pagos, universo) {
  const todos = universo || (window.EVE && window.EVE.registrosPagos) || [];
  const grupos = [];
  const porClave = new Map();
  const claveDe = (p) => [textoClavePago(p.ticket), textoClavePago(p.proveedor), textoClavePago(p.material)].join('|');
  const esCompraConTicket = (p) => !!textoClavePago(p.ticket) && p.origen !== 'anticipo' && !p.abonoSaldoInicial;
  (pagos || []).filter((p) => p && !p.revertido).forEach((p) => {
    if (!esCompraConTicket(p)) {
      const noCompra = p.origen === 'anticipo' || !!p.abonoSaldoInicial;
      const total = Number(p.total) || 0;
      const pagado = Number(p.pagado) || 0;
      grupos.push({
        ticket: p.ticket || '', proveedor: p.proveedor || '', material: p.material || '', abonos: [p], contable: !noCompra,
        kg: Number(p.kg) || 0, total, pagado, deuda: redondearCentavosPagos(deudaDePago(p))
      });
      return;
    }
    const clave = claveDe(p);
    if (!porClave.has(clave)) {
      const grupo = { ticket: p.ticket, proveedor: p.proveedor || '', material: p.material || '', abonos: [], abonosTodos: [], contable: true, kg: 0, total: 0, pagado: 0, deuda: 0 };
      porClave.set(clave, grupo);
      grupos.push(grupo);
    }
    porClave.get(clave).abonos.push(p);
  });
  if (porClave.size > 0) {
    // Los abonos del universo que pertenecen a los tickets mostrados (una sola pasada)
    const completos = new Map(Array.from(porClave.keys()).map((k) => [k, porClave.get(k).abonos.slice()]));
    todos.forEach((p) => {
      if (!p || p.revertido || !esCompraConTicket(p)) return;
      const clave = claveDe(p);
      const lista = completos.get(clave);
      if (!lista) return;
      const yaEsta = lista.some((a) => a === p || (a.id !== undefined && a.id !== '' && a.id === p.id));
      if (!yaEsta) lista.push(p);
    });
    porClave.forEach((grupo, clave) => {
      const [ticket, proveedor, material] = clave.split('|');
      const abonos = completos.get(clave);
      grupo.abonosTodos = abonos;
      const reciente = abonos.slice().sort(compararAbonoReciente)[0];
      const cxp = buscarCxPDelTicket(ticket, proveedor, material);
      grupo.kg = Number(cxp && Number.isFinite(Number(cxp.kg)) ? cxp.kg : reciente.kg) || 0;
      grupo.total = Number(cxp && Number.isFinite(Number(cxp.total)) ? cxp.total : reciente.total) || 0;
      grupo.pagado = redondearCentavosPagos(grupo.abonos.reduce((suma, a) => suma + (Number(a.pagado) || 0), 0));
      grupo.pagadoTicket = redondearCentavosPagos(abonos.reduce((suma, a) => suma + (Number(a.pagado) || 0), 0));
      grupo.deuda = Math.max(0, redondearCentavosPagos(grupo.total - grupo.pagadoTicket));
    });
  }
  return grupos;
}

function calcularResumenPagos(pagos, universo) {
  const grupos = agruparPagosPorTicket(pagos, universo);
  if (grupos.length === 0) return null;
  let totalPagado = 0;
  let totalDeuda = 0;
  let totalKg = 0;
  let totalTickets = 0;
  let registros = 0;
  for (const g of grupos) {
    totalPagado += g.pagado;
    totalDeuda += g.deuda;
    if (g.contable) {
      registros += 1;
      totalKg += g.kg;
      totalTickets += g.total;
    }
  }
  return { totalPagado: redondearCentavosPagos(totalPagado), totalDeuda: redondearCentavosPagos(totalDeuda), totalKg, totalTickets: redondearCentavosPagos(totalTickets), registros };
}

window.agruparPagosPorTicket = agruparPagosPorTicket;

window.agregarPorMaterial = agregarPorMaterial;
window.agregarPorProveedor = agregarPorProveedor;
window.sumarPorUnidad = sumarPorUnidad;
window.formatearFechaLarga = formatearFechaLarga;
window.formatearPeriodo = formatearPeriodo;
window.obtenerRangoYEtiqueta = obtenerRangoYEtiqueta;
window.obtenerDatosPeriodo = obtenerDatosPeriodo;
window.construirDetalleTickets = construirDetalleTickets;
window.calcularResumenPagos = calcularResumenPagos;

function formatearNumeroReporte(n) {
  return Math.round(n).toLocaleString('es-MX');
}

function formatearPrecioPorKg(valor) {
  return Number.isFinite(Number(valor)) ? window.formatearMoneda(valor) : 'N/D';
}

function lineaDesgloseReporte(item) {
  return `  ${item.material}  ${formatearNumeroReporte(item.kg)} ${item.unidad}`;
}

function generarTXT(datos, periodo) {
  const lineas = [];
  lineas.push('BÁSCULA GENERAL');
  lineas.push(`REPORTE: ${periodo.etiquetaReporte}`);
  lineas.push(`PERIODO: ${periodo.etiquetaPeriodo}`);
  lineas.push(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`);
  lineas.push('');
  lineas.push(`TOTAL KG: ${formatearNumeroReporte(sumarPorUnidad(datos.destaraje).kg)}`);
  lineas.push('');

  lineas.push('DESGLOSE POR MATERIAL:');
  agregarPorMaterial(datos.destaraje).forEach((item) => lineas.push(lineaDesgloseReporte(item)));
  lineas.push('');

  lineas.push('DESGLOSE VENTAS:');
  agregarPorMaterial(datos.ventas).forEach((item) => lineas.push(lineaDesgloseReporte(item)));
  lineas.push('');

  lineas.push('DESGLOSE POR PROVEEDOR + MATERIAL:');
  const pagadoPorProveedorTXT = new Map(agregarPagadoPorProveedor(datos.pagos).map((p) => [p.proveedor, p.totalPagado]));
  agregarPorProveedor(datos.destaraje).forEach((p) => {
    const pagado = pagadoPorProveedorTXT.get(p.proveedor) || 0;
    lineas.push(`  ${p.proveedor}: ${formatearNumeroReporte(p.totalKg)} KG  —  Pagado: ${window.formatearMoneda(pagado)}`);
    p.materiales.forEach((m) => lineas.push(`    ${m.material}  ${formatearNumeroReporte(m.kg)} KG`));
  });

  const resumenPagos = calcularResumenPagos(datos.pagos);
  if (resumenPagos) {
    lineas.push('');
    lineas.push('RESUMEN PAGOS:');
    lineas.push(`  TOTAL PAGADO: ${window.formatearMoneda(resumenPagos.totalPagado)}`);
  }

  return lineas.join('\n');
}

window.generarTXT = generarTXT;

function generarPDF(datos, periodo) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const anchoPagina = doc.internal.pageSize.getWidth();
  let y = 20;

  function saltoSiNecesario(alto) {
    if (y + alto > 280) {
      doc.addPage();
      y = 20;
    }
  }

  function lineaSeparadora() {
    doc.setDrawColor(200);
    doc.line(14, y, anchoPagina - 14, y);
    y += 6;
  }

  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('BÁSCULA GENERAL', anchoPagina / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`REPORTE: ${periodo.etiquetaReporte}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`PERIODO: ${periodo.etiquetaPeriodo}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text(`TOTAL KG: ${formatearNumeroReporte(sumarPorUnidad(datos.destaraje).kg)}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  function seccionDesglose(titulo, items) {
    saltoSiNecesario(14 + items.length * 6);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text(titulo, 14, y);
    y += 5;
    lineaSeparadora();
    doc.setFontSize(12);
    doc.setFont('helvetica', 'normal');
    items.forEach((item) => {
      doc.text(`    ${item.material}`, 14, y);
      doc.text(`${formatearNumeroReporte(item.kg)} ${item.unidad}`, anchoPagina - 14, y, { align: 'right' });
      y += 6;
    });
    y += 6;
  }

  seccionDesglose('DESGLOSE POR MATERIAL:', agregarPorMaterial(datos.destaraje));
  seccionDesglose('DESGLOSE VENTAS:', agregarPorMaterial(datos.ventas));

  const porProveedor = agregarPorProveedor(datos.destaraje);
  saltoSiNecesario(14 + porProveedor.reduce((s, p) => s + 6 + p.materiales.length * 6, 0));
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('DESGLOSE POR PROVEEDOR + MATERIAL:', 14, y);
  y += 5;
  lineaSeparadora();
  const pagadoPorProveedorPDF = new Map(agregarPagadoPorProveedor(datos.pagos).map((p) => [p.proveedor, p.totalPagado]));
  porProveedor.forEach((p) => {
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text(`${p.proveedor}: ${formatearNumeroReporte(p.totalKg)} KG`, 18, y);
    doc.text(`Pagado: ${window.formatearMoneda(pagadoPorProveedorPDF.get(p.proveedor) || 0)}`, anchoPagina - 14, y, { align: 'right' });
    y += 6;
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    p.materiales.forEach((m) => {
      doc.text(`${m.material}  ${formatearNumeroReporte(m.kg)} KG`, 22, y);
      y += 6;
    });
  });
  y += 6;

  const resumenPagos = calcularResumenPagos(datos.pagos);
  if (resumenPagos) {
    saltoSiNecesario(20);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text('RESUMEN PAGOS:', 14, y);
    y += 5;
    lineaSeparadora();
    doc.setFontSize(12);
    doc.setFont('helvetica', 'normal');
    doc.text(`TOTAL PAGADO: ${window.formatearMoneda(resumenPagos.totalPagado)}`, 18, y);
    y += 10;
  }

  return doc;
}

window.generarPDF = generarPDF;

function generarTXTDestaraje(datos, periodo) {
  const lineas = [];
  lineas.push('REPORTE BÁSCULA');
  lineas.push(`REPORTE: ${periodo.etiquetaReporte}`);
  lineas.push(`PERIODO: ${periodo.etiquetaPeriodo}`);
  lineas.push(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`);
  lineas.push('');
  lineas.push(`TOTAL KG: ${formatearNumeroReporte(sumarPorUnidad(datos.destaraje).kg)}`);
  lineas.push('');

  lineas.push('DESGLOSE POR MATERIAL:');
  agregarPorMaterial(datos.destaraje).forEach((item) => lineas.push(lineaDesgloseReporte(item)));
  lineas.push('');

  lineas.push('DESGLOSE POR PROVEEDOR + MATERIAL:');
  agregarPorProveedor(datos.destaraje).forEach((p) => {
    lineas.push(`  ${p.proveedor}: ${formatearNumeroReporte(p.totalKg)} KG`);
    p.materiales.forEach((m) => lineas.push(`    ${m.material}  ${formatearNumeroReporte(m.kg)} KG`));
  });
  lineas.push('');

  lineas.push('DETALLE DE TICKETS:');
  lineas.push('  TICKET  PROVEEDOR  MATERIAL  KG  F.ENTRADA  F.SALIDA');
  construirDetalleTickets({ destaraje: detalleBasculaOrdenado(datos.destaraje), ventas: [] }).forEach((r) => {
    lineas.push(`  ${r.ticket}  ${r.proveedor}  ${r.material}  ${formatearNumeroReporte(r.kg)}  ${r.fechaEntrada}  ${r.fechaSalida}`);
  });

  return lineas.join('\n');
}

window.generarTXTDestaraje = generarTXTDestaraje;

function generarPDFDestaraje(datos, periodo) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const anchoPagina = doc.internal.pageSize.getWidth();
  let y = 20;

  function saltoSiNecesario(alto) {
    if (y + alto > 280) {
      doc.addPage();
      y = 20;
    }
  }

  function lineaSeparadora() {
    doc.setDrawColor(200);
    doc.line(14, y, anchoPagina - 14, y);
    y += 6;
  }

  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('REPORTE BÁSCULA', anchoPagina / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`REPORTE: ${periodo.etiquetaReporte}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`PERIODO: ${periodo.etiquetaPeriodo}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text(`TOTAL KG: ${formatearNumeroReporte(sumarPorUnidad(datos.destaraje).kg)}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  function seccionDesglose(titulo, items) {
    saltoSiNecesario(14 + items.length * 6);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text(titulo, 14, y);
    y += 5;
    lineaSeparadora();
    doc.setFontSize(12);
    doc.setFont('helvetica', 'normal');
    items.forEach((item) => {
      doc.text(`    ${item.material}`, 14, y);
      doc.text(`${formatearNumeroReporte(item.kg)} ${item.unidad}`, anchoPagina - 14, y, { align: 'right' });
      y += 6;
    });
    y += 6;
  }

  seccionDesglose('DESGLOSE POR MATERIAL:', agregarPorMaterial(datos.destaraje));

  const porProveedor = agregarPorProveedor(datos.destaraje);
  saltoSiNecesario(14 + porProveedor.reduce((s, p) => s + 6 + p.materiales.length * 6, 0));
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('DESGLOSE POR PROVEEDOR + MATERIAL:', 14, y);
  y += 5;
  lineaSeparadora();
  porProveedor.forEach((p) => {
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text(`${p.proveedor}: ${formatearNumeroReporte(p.totalKg)} KG`, 18, y);
    y += 6;
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    p.materiales.forEach((m) => {
      doc.text(`${m.material}  ${formatearNumeroReporte(m.kg)} KG`, 22, y);
      y += 6;
    });
  });
  y += 6;

  const detalle = construirDetalleTickets({ destaraje: detalleBasculaOrdenado(datos.destaraje), ventas: [] });
  saltoSiNecesario(30);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('DETALLE DE TICKETS:', 14, y);
  y += 6;
  doc.autoTable({
    startY: y,
    head: [['TICKET', 'PROVEEDOR', 'MATERIAL', 'KG', 'F.ENTRADA', 'F.SALIDA']],
    body: detalle.map((r) => [r.ticket, r.proveedor, r.material, formatearNumeroReporte(r.kg), r.fechaEntrada, r.fechaSalida]),
    headStyles: { fillColor: [0, 29, 61] }
  });

  return doc;
}

window.generarPDFDestaraje = generarPDFDestaraje;

function generarTXTPagos(datos, periodo) {
  const lineas = [];
  lineas.push('REPORTE PAGOS');
  lineas.push(`REPORTE: ${periodo.etiquetaReporte}`);
  lineas.push(`PERIODO: ${periodo.etiquetaPeriodo}`);
  lineas.push(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`);
  lineas.push('');

  const resumenPagos = calcularResumenPagos(datos.pagos);
  if (resumenPagos) {
    lineas.push(`TOTAL PAGADO: ${window.formatearMoneda(resumenPagos.totalPagado)}`);
    lineas.push('');
  }

  const porProveedorPagado = agregarPagadoPorProveedor(datos.pagos);
  if (porProveedorPagado.length > 0) {
    lineas.push('DESGLOSE POR PROVEEDOR:');
    porProveedorPagado.forEach((p) => lineas.push(`  ${p.proveedor}: ${window.formatearMoneda(p.totalPagado)}`));
    lineas.push('');
  }

  lineas.push('DETALLE DE PAGOS:');
  lineas.push('  TICKET  PROVEEDOR  MATERIAL  KG  PRECIO/KG  TOTAL  PAGADO  FECHA');
  detallePagosOrdenado(datos.pagos).forEach((p) => {
    lineas.push(`  ${p.ticket}  ${p.proveedor || ''}  ${p.material}  ${formatearNumeroReporte(p.kg)}  ${formatearPrecioPorKg(p.precioPorKg)}  ${window.formatearMoneda(p.total)}  ${window.formatearMoneda(p.pagado)}  ${p.fecha || ''}`);
  });

  return lineas.join('\n');
}

window.generarTXTPagos = generarTXTPagos;

function generarPDFPagos(datos, periodo) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const anchoPagina = doc.internal.pageSize.getWidth();
  let y = 20;

  function saltoSiNecesario(alto) {
    if (y + alto > 280) {
      doc.addPage();
      y = 20;
    }
  }

  function lineaSeparadora() {
    doc.setDrawColor(200);
    doc.line(14, y, anchoPagina - 14, y);
    y += 6;
  }

  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('REPORTE PAGOS', anchoPagina / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`REPORTE: ${periodo.etiquetaReporte}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`PERIODO: ${periodo.etiquetaPeriodo}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  const resumenPagos = calcularResumenPagos(datos.pagos);
  if (resumenPagos) {
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text(`TOTAL PAGADO: ${window.formatearMoneda(resumenPagos.totalPagado)}`, anchoPagina / 2, y, { align: 'center' });
    y += 12;
  }

  const porProveedorPagado = agregarPagadoPorProveedor(datos.pagos);
  if (porProveedorPagado.length > 0) {
    saltoSiNecesario(14 + porProveedorPagado.length * 6);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text('DESGLOSE POR PROVEEDOR:', 14, y);
    y += 5;
    lineaSeparadora();
    doc.setFontSize(12);
    doc.setFont('helvetica', 'normal');
    porProveedorPagado.forEach((p) => {
      doc.text(`    ${p.proveedor}`, 14, y);
      doc.text(window.formatearMoneda(p.totalPagado), anchoPagina - 14, y, { align: 'right' });
      y += 6;
    });
    y += 6;
  }

  saltoSiNecesario(30);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('DETALLE DE PAGOS:', 14, y);
  y += 6;
  doc.autoTable({
    startY: y,
    head: [['TICKET', 'PROVEEDOR', 'MATERIAL', 'KG', 'PRECIO/KG', 'TOTAL', 'PAGADO', 'FECHA']],
    body: detallePagosOrdenado(datos.pagos).map((p) => [
      p.ticket, p.proveedor || '', p.material, formatearNumeroReporte(p.kg),
      formatearPrecioPorKg(p.precioPorKg), window.formatearMoneda(p.total),
      window.formatearMoneda(p.pagado),
      p.fecha || ''
    ]),
    headStyles: { fillColor: [0, 29, 61] }
  });

  return doc;
}

window.generarPDFPagos = generarPDFPagos;

function construirFilasCSV(datos) {
  const filas = [];
  const agregarFila = (modulo, registro, proveedorOCliente) => {
    filas.push({
      modulo,
      ticket: registro.ticket,
      proveedorOCliente,
      material: registro.material,
      kg: registro.kg,
      fechaEntrada: registro.fechaEntrada || '',
      fechaSalida: registro.fechaSalida || '',
      precioPorKg: registro.precioPorKg ?? '',
      total: registro.total ?? '',
      pagado: registro.pagado ?? '',
      fecha: registro.fecha || ''
    });
  };
  datos.destaraje.forEach((r) => agregarFila('BÁSCULA', r, r.proveedor));
  datos.ventas.forEach((r) => agregarFila('VENTA', r, r.proveedor));
  datos.pagos.forEach((r) => agregarFila('PAGO', r, r.proveedor));
  return filas;
}

function exportarReporteTXT(tabId, filtros) {
  const periodo = obtenerRangoYEtiqueta(tabId, filtros);
  const datos = obtenerDatosPeriodo(periodo.desde, periodo.hasta);
  const texto = generarTXT(datos, periodo);
  const blob = new Blob([texto], { type: 'text/plain;charset=utf-8;' });
  window.descargarArchivo(blob, `Reporte_Bascula_${periodo.etiquetaReporte}_${window.obtenerFechaMexico()}.txt`);
}

function exportarReportePDF(tabId, filtros) {
  const periodo = obtenerRangoYEtiqueta(tabId, filtros);
  const datos = obtenerDatosPeriodo(periodo.desde, periodo.hasta);
  const doc = generarPDF(datos, periodo);
  doc.save(`Reporte_Bascula_${periodo.etiquetaReporte}_${window.obtenerFechaMexico()}.pdf`);
}

function exportarReporteCSV(tabId, filtros) {
  const periodo = obtenerRangoYEtiqueta(tabId, filtros);
  const datos = obtenerDatosPeriodo(periodo.desde, periodo.hasta);
  const filas = construirFilasCSV(datos);
  window.exportarCSV(filas, `Reporte_Bascula_${periodo.etiquetaReporte}_${window.obtenerFechaMexico()}.csv`);
}

function exportarReporteDestarajeTXT(tabId, filtros) {
  const periodo = obtenerRangoYEtiqueta(tabId, filtros);
  const datos = obtenerDatosPeriodo(periodo.desde, periodo.hasta, filtros);
  const texto = generarTXTDestaraje(datos, periodo);
  const blob = new Blob([texto], { type: 'text/plain;charset=utf-8;' });
  window.descargarArchivo(blob, `Reporte_Bascula_${periodo.etiquetaReporte}_${window.obtenerFechaMexico()}.txt`);
}

function exportarReporteDestarajePDF(tabId, filtros) {
  const periodo = obtenerRangoYEtiqueta(tabId, filtros);
  const datos = obtenerDatosPeriodo(periodo.desde, periodo.hasta, filtros);
  const doc = generarPDFDestaraje(datos, periodo);
  doc.save(`Reporte_Bascula_${periodo.etiquetaReporte}_${window.obtenerFechaMexico()}.pdf`);
}

function exportarReporteDestarajeCSV(tabId, filtros) {
  const periodo = obtenerRangoYEtiqueta(tabId, filtros);
  const datos = obtenerDatosPeriodo(periodo.desde, periodo.hasta, filtros);
  const filas = construirFilasCSV({ destaraje: detalleBasculaOrdenado(datos.destaraje), ventas: [], pagos: [] });
  window.exportarCSV(filas, `Reporte_Bascula_${periodo.etiquetaReporte}_${window.obtenerFechaMexico()}.csv`);
}

function exportarReportePagosTXT(tabId, filtros) {
  const periodo = obtenerRangoYEtiqueta(tabId, filtros);
  const datos = obtenerDatosPeriodo(periodo.desde, periodo.hasta, filtros);
  const texto = generarTXTPagos(datos, periodo);
  const blob = new Blob([texto], { type: 'text/plain;charset=utf-8;' });
  window.descargarArchivo(blob, `Reporte_Pagos_${periodo.etiquetaReporte}_${window.obtenerFechaMexico()}.txt`);
}

function exportarReportePagosPDF(tabId, filtros) {
  const periodo = obtenerRangoYEtiqueta(tabId, filtros);
  const datos = obtenerDatosPeriodo(periodo.desde, periodo.hasta, filtros);
  const doc = generarPDFPagos(datos, periodo);
  doc.save(`Reporte_Pagos_${periodo.etiquetaReporte}_${window.obtenerFechaMexico()}.pdf`);
}

function exportarReportePagosCSV(tabId, filtros) {
  const periodo = obtenerRangoYEtiqueta(tabId, filtros);
  const datos = obtenerDatosPeriodo(periodo.desde, periodo.hasta, filtros);
  const filas = construirFilasCSV({ destaraje: [], ventas: [], pagos: detallePagosOrdenado(datos.pagos) });
  window.exportarCSV(filas, `Reporte_Pagos_${periodo.etiquetaReporte}_${window.obtenerFechaMexico()}.csv`);
}

window.exportarReporteDestarajeTXT = exportarReporteDestarajeTXT;
window.exportarReporteDestarajePDF = exportarReporteDestarajePDF;
window.exportarReporteDestarajeCSV = exportarReporteDestarajeCSV;
window.exportarReportePagosTXT = exportarReportePagosTXT;
window.exportarReportePagosPDF = exportarReportePagosPDF;
window.exportarReportePagosCSV = exportarReportePagosCSV;

function agregarPorTipoProceso(registros) {
  const mapa = new Map();
  for (const r of registros) {
    if (!mapa.has(r.tipoProceso)) {
      mapa.set(r.tipoProceso, { cantidad: 0, totalOutput: 0, sumaEficiencia: 0, conteoEficiencia: 0 });
    }
    const acumulado = mapa.get(r.tipoProceso);
    acumulado.cantidad += 1;
    acumulado.totalOutput += Number(r.totalOutput) || 0;
    // Los tickets PZ tienen eficiencia:null — se excluyen del promedio
    // en vez de tratarse como 0%, igual que en calcularStats.
    if (r.eficiencia !== null && r.eficiencia !== undefined) {
      acumulado.sumaEficiencia += Number(r.eficiencia);
      acumulado.conteoEficiencia += 1;
    }
  }
  return Array.from(mapa.entries())
    .map(([tipoProceso, acc]) => ({
      tipoProceso,
      cantidad: acc.cantidad,
      totalOutput: acc.totalOutput,
      eficienciaPromedio: acc.conteoEficiencia > 0 ? acc.sumaEficiencia / acc.conteoEficiencia : null
    }))
    .sort((a, b) => b.totalOutput - a.totalOutput);
}

window.agregarPorTipoProceso = agregarPorTipoProceso;

function generarTXTControlProduccion(registros, periodo) {
  const lineas = [];
  lineas.push('CONTROL DE PRODUCCIÓN');
  lineas.push(`REPORTE: ${periodo.etiquetaReporte}`);
  lineas.push(`PERIODO: ${periodo.etiquetaPeriodo}`);
  lineas.push(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`);
  lineas.push('');

  const stats = window.EVE_CONTROL_PRODUCCION.calcularStats(registros);
  lineas.push(`TOTAL PROCESOS: ${stats.totalRegistros}`);
  lineas.push(`TOTAL INPUT: ${formatearNumeroReporte(stats.totalInput)} KG`);
  lineas.push(`TOTAL OUTPUT: ${formatearNumeroReporte(stats.totalOutput)} KG`);
  lineas.push(`TOTAL MERMA: ${formatearNumeroReporte(stats.totalMerma)} KG`);
  lineas.push(`EFICIENCIA PROMEDIO: ${window.EVE_CONTROL_PRODUCCION.formatearEficiencia(stats.eficienciaPromedio)}`);
  lineas.push('');

  lineas.push('DESGLOSE POR TIPO DE PROCESO:');
  agregarPorTipoProceso(registros).forEach((item) => {
    lineas.push(`  ${item.tipoProceso}  ${item.cantidad} procesos  ${formatearNumeroReporte(item.totalOutput)} KG output  eficiencia prom ${window.EVE_CONTROL_PRODUCCION.formatearEficiencia(item.eficienciaPromedio)}`);
  });
  lineas.push('');

  lineas.push('DETALLE DE PROCESOS:');
  lineas.push('  TICKET  PROCESO  OPERADOR  TURNO  INPUT  OUTPUT  EFICIENCIA  MERMA%  FECHA');
  registros.forEach((r) => {
    lineas.push(`  ${r.ticket}  ${r.tipoProceso}  ${r.operador}  ${r.turno}  ${formatearNumeroReporte(r.totalInput)}  ${formatearNumeroReporte(r.totalOutput)}  ${window.EVE_CONTROL_PRODUCCION.formatearEficiencia(r.eficiencia)}  ${r.porcentajeMerma.toFixed(2)}%  ${window.fechaProceso(r)}`);
  });

  return lineas.join('\n');
}

window.generarTXTControlProduccion = generarTXTControlProduccion;

function generarPDFControlProduccion(registros, periodo) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const anchoPagina = doc.internal.pageSize.getWidth();
  let y = 20;

  function saltoSiNecesario(alto) {
    if (y + alto > 280) {
      doc.addPage();
      y = 20;
    }
  }

  function lineaSeparadora() {
    doc.setDrawColor(200);
    doc.line(14, y, anchoPagina - 14, y);
    y += 6;
  }

  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('CONTROL DE PRODUCCIÓN', anchoPagina / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`REPORTE: ${periodo.etiquetaReporte}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`PERIODO: ${periodo.etiquetaPeriodo}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  const stats = window.EVE_CONTROL_PRODUCCION.calcularStats(registros);
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text(`TOTAL INPUT: ${formatearNumeroReporte(stats.totalInput)} KG`, anchoPagina / 2, y, { align: 'center' });
  y += 8;
  doc.text(`TOTAL OUTPUT: ${formatearNumeroReporte(stats.totalOutput)} KG  —  EFICIENCIA PROMEDIO: ${window.EVE_CONTROL_PRODUCCION.formatearEficiencia(stats.eficienciaPromedio)}`, anchoPagina / 2, y, { align: 'center' });
  y += 8;
  doc.text(`TOTAL MERMA: ${formatearNumeroReporte(stats.totalMerma)} KG`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  const porTipo = agregarPorTipoProceso(registros);
  saltoSiNecesario(14 + porTipo.length * 6);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('DESGLOSE POR TIPO DE PROCESO:', 14, y);
  y += 5;
  lineaSeparadora();
  doc.setFontSize(12);
  doc.setFont('helvetica', 'normal');
  porTipo.forEach((item) => {
    doc.text(`    ${item.tipoProceso} (${item.cantidad})`, 14, y);
    doc.text(`${formatearNumeroReporte(item.totalOutput)} KG — ${window.EVE_CONTROL_PRODUCCION.formatearEficiencia(item.eficienciaPromedio)}`, anchoPagina - 14, y, { align: 'right' });
    y += 6;
  });
  y += 6;

  saltoSiNecesario(30);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('DETALLE DE PROCESOS:', 14, y);
  y += 6;
  doc.autoTable({
    startY: y,
    head: [['TICKET', 'PROCESO', 'OPERADOR', 'TURNO', 'INPUT', 'OUTPUT', 'EFICIENCIA', 'MERMA%', 'FECHA']],
    body: registros.map((r) => [
      r.ticket, r.tipoProceso, r.operador, r.turno,
      formatearNumeroReporte(r.totalInput), formatearNumeroReporte(r.totalOutput),
      window.EVE_CONTROL_PRODUCCION.formatearEficiencia(r.eficiencia), `${r.porcentajeMerma.toFixed(2)}%`, window.fechaProceso(r)
    ]),
    headStyles: { fillColor: [0, 29, 61] }
  });

  return doc;
}

window.generarPDFControlProduccion = generarPDFControlProduccion;

function construirFilasCSVControlProduccion(registros) {
  return registros.map((r) => ({
    ticket: r.ticket,
    tipoProceso: r.tipoProceso,
    operador: r.operador,
    turno: r.turno,
    totalInput: r.totalInput,
    totalOutput: r.totalOutput,
    eficiencia: r.eficiencia,
    porcentajeMerma: r.porcentajeMerma,
    mermaKg: (r.outputs || []).filter((o) => o.esMerma).reduce((s, o) => s + (Number(o.kg) || 0), 0),
    fecha: window.fechaProceso(r)
  }));
}

window.construirFilasCSVControlProduccion = construirFilasCSVControlProduccion;

function agregarPagadoPorProveedor(pagos) {
  const mapa = new Map();
  for (const p of pagos) {
    const clave = p.proveedor || '';
    const actual = mapa.get(clave) || 0;
    mapa.set(clave, actual + (Number(p.pagado) || 0));
  }
  return Array.from(mapa.entries())
    .map(([proveedor, totalPagado]) => ({ proveedor, totalPagado }))
    .filter((item) => item.totalPagado > 0)
    .sort((a, b) => b.totalPagado - a.totalPagado);
}

window.agregarPagadoPorProveedor = agregarPagadoPorProveedor;

function topMaterialesTelegram(registros) {
  return agregarPorMaterial(registros)
    .slice(0, 2)
    .map((m) => `${m.material} ${formatearNumeroReporte(m.kg)} ${m.unidad}`)
    .join(', ');
}

function construirMensajeTelegram(periodo) {
  const datos = obtenerDatosPeriodo(periodo.desde, periodo.hasta);
  const datosCP = window.EVE.registrosControlProduccion.filter((r) =>
    dentroDeRangoReporte(window.fechaProceso(r), periodo.desde, periodo.hasta)
  );
  const lineas = [];
  lineas.push('📊 REPORTE');
  lineas.push(`Periodo: ${periodo.etiquetaPeriodo}`);
  lineas.push('');

  lineas.push('BÁSCULA:');
  lineas.push(`• Total: ${formatearNumeroReporte(sumarPorUnidad(datos.destaraje).kg)} kg`);
  lineas.push(`• ${topMaterialesTelegram(datos.destaraje)}`);
  lineas.push('');

  lineas.push('VENTAS:');
  lineas.push(`• Total: ${formatearNumeroReporte(sumarPorUnidad(datos.ventas).kg)} kg`);
  lineas.push(`• ${topMaterialesTelegram(datos.ventas)}`);
  lineas.push('');

  const resumenPagos = calcularResumenPagos(datos.pagos) || { totalPagado: 0, totalDeuda: 0 };
  lineas.push('PAGOS:');
  lineas.push(`• Total Pagado: ${window.formatearMoneda(resumenPagos.totalPagado)}`);
  const porProveedorPagado = agregarPagadoPorProveedor(datos.pagos);
  lineas.push(`• ${porProveedorPagado.map((p) => `${p.proveedor} ${window.formatearMoneda(p.totalPagado)}`).join(', ')}`);
  lineas.push('');

  const statsCP = window.EVE_CONTROL_PRODUCCION.calcularStats(datosCP);
  lineas.push('CONTROL DE PRODUCCIÓN:');
  lineas.push(`• Procesos: ${statsCP.totalRegistros}`);
  lineas.push(`• Material procesado: ${formatearNumeroReporte(statsCP.totalInput)} kg`);
  lineas.push(`• Eficiencia promedio: ${window.EVE_CONTROL_PRODUCCION.formatearEficiencia(statsCP.eficienciaPromedio)}`);
  lineas.push('');

  lineas.push('📄 Ver PDF adjunto');
  return lineas.join('\n');
}

window.construirMensajeTelegram = construirMensajeTelegram;

async function enviarReporteTelegram(periodo) {
  const configDoc = await window.db.collection('config').doc('telegram').get();
  if (!configDoc.exists) {
    throw new Error('Configura el token de Telegram primero (Firestore: config/telegram)');
  }
  const { token, chatId } = configDoc.data();
  if (!token || !chatId) {
    throw new Error('Configura el token de Telegram primero (Firestore: config/telegram)');
  }

  const mensaje = construirMensajeTelegram(periodo);
  const formDataMensaje = new FormData();
  formDataMensaje.append('chat_id', chatId);
  formDataMensaje.append('text', mensaje);
  const respuestaMensaje = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    body: formDataMensaje
  });
  const resultadoMensaje = await respuestaMensaje.json();
  if (!resultadoMensaje.ok) {
    throw new Error(`Telegram rechazó el mensaje: ${resultadoMensaje.description || 'error desconocido'}`);
  }

  const datos = obtenerDatosPeriodo(periodo.desde, periodo.hasta);
  const doc = generarPDF(datos, periodo);
  const pdfBlob = doc.output('blob');
  const formData = new FormData();
  formData.append('chat_id', chatId);
  formData.append('document', pdfBlob, `Reporte_${periodo.etiquetaReporte}_${window.obtenerFechaMexico()}.pdf`);
  const respuestaDocumento = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
    method: 'POST',
    body: formData
  });
  const resultadoDocumento = await respuestaDocumento.json();
  if (!resultadoDocumento.ok) {
    throw new Error(`Telegram rechazó el PDF: ${resultadoDocumento.description || 'error desconocido'}`);
  }
  return resultadoDocumento;
}

window.enviarReporteTelegram = enviarReporteTelegram;

window.construirFilasCSV = construirFilasCSV;
window.exportarReporteTXT = exportarReporteTXT;
window.exportarReportePDF = exportarReportePDF;
window.exportarReporteCSV = exportarReporteCSV;

function agregarCxPPorProveedor(cuentas) {
  const mapa = new Map();
  for (const c of cuentas) {
    const clave = c.proveedor || '';
    if (!mapa.has(clave)) mapa.set(clave, { proveedor: clave, total: 0, pagado: 0, saldo: 0, cantidad: 0 });
    const acc = mapa.get(clave);
    acc.total += Number(c.total) || 0;
    acc.pagado += Number(c.pagado) || 0;
    acc.saldo += Number(c.saldo) || 0;
    acc.cantidad += 1;
  }
  return Array.from(mapa.values()).sort((a, b) => a.proveedor.localeCompare(b.proveedor));
}
window.agregarCxPPorProveedor = agregarCxPPorProveedor;

function aplanarAbonosCxP(cuentas) {
  const filas = [];
  cuentas.forEach((c) => {
    (c.abonos || []).forEach((a) => {
      filas.push({ ticket: c.ticket, proveedor: c.proveedor, material: c.material, monto: a.monto, fecha: a.fecha, referencia: a.referencia, registradoPor: a.registradoPor });
    });
  });
  return filas.sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
}
window.aplanarAbonosCxP = aplanarAbonosCxP;

function calcularTotalesCxP(cuentas) {
  return cuentas.reduce((acc, c) => {
    acc.total += Number(c.total) || 0;
    acc.pagado += Number(c.pagado) || 0;
    acc.saldo += Number(c.saldo) || 0;
    return acc;
  }, { total: 0, pagado: 0, saldo: 0 });
}

// Detalle cronológico de un estado de cuenta: fecha ascendente y, a igual fecha, por ticket/folio (con orden numérico).
function ordenarPorFechaYClave(cuentas, campoFecha, campoClave) {
  return cuentas.slice().sort((a, b) => {
    const fechaA = a[campoFecha] || '';
    const fechaB = b[campoFecha] || '';
    if (fechaA !== fechaB) return fechaA < fechaB ? -1 : 1;
    return String(a[campoClave] ?? '').localeCompare(String(b[campoClave] ?? ''), 'es', { numeric: true });
  });
}
window.ordenarPorFechaYClave = ordenarPorFechaYClave;

function generarTXTEstadoCuenta(proveedor, cuentas, periodo) {
  const lineas = [];
  lineas.push('ESTADO DE CUENTA — CxP');
  lineas.push(`PROVEEDOR: ${proveedor}`);
  lineas.push(`REPORTE: ${periodo.etiquetaReporte}`);
  lineas.push(`PERIODO: ${periodo.etiquetaPeriodo}`);
  lineas.push(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`);
  lineas.push('');

  const totales = calcularTotalesCxP(cuentas);
  lineas.push(`TOTAL ACUMULADO: ${window.formatearMoneda(totales.total)}`);
  lineas.push(`TOTAL PAGADO: ${window.formatearMoneda(totales.pagado)}`);
  lineas.push(`SALDO PENDIENTE: ${window.formatearMoneda(totales.saldo)}`);

  const proveedorRegistro = (window.EVE.proveedores || []).find((p) => p.nombre === proveedor);
  const saldoAFavorTotal = window.EVE_CXP.totalSaldoAFavor(proveedorRegistro && proveedorRegistro.saldoAFavor);
  if (saldoAFavorTotal > 0) {
    lineas.push(`SALDO A FAVOR: ${window.formatearMoneda(saldoAFavorTotal)}`);
  }
  lineas.push('');

  lineas.push('DETALLE DE TICKETS:');
  lineas.push('  TICKET  MATERIAL  KG  PRECIO EFECTIVO  TOTAL  PAGADO  SALDO  ESTADO  FECHA');
  ordenarPorFechaYClave(cuentas, 'fechaTicket', 'ticket').forEach((c) => {
    const esNegociado = c.precioNegociado !== null && c.precioNegociado !== undefined;
    let linea = `  ${c.ticket}  ${c.material}  ${formatearNumeroReporte(c.kg)}  ${window.formatearMonedaPrecio(c.precioEfectivo)}`;
    if (esNegociado) linea += ' (negociado)';
    linea += `  ${window.formatearMoneda(c.total)}  ${window.formatearMoneda(c.pagado)}  ${window.formatearMoneda(c.saldo)}  ${c.estado}  ${c.fechaTicket}`;
    lineas.push(linea);
    if (esNegociado) {
      lineas.push(`    → Precio negociado, distinto al de lista. Motivo: ${c.motivoAjustePrecio || '—'}`);
    }
    if (c.materialAnterior) {
      lineas.push(`    → Material editado (original: ${c.materialAnterior}). Motivo: ${c.motivoAjusteMaterial || '—'}`);
    }
  });

  const abonos = aplanarAbonosCxP(cuentas);
  if (abonos.length > 0) {
    lineas.push('');
    lineas.push('HISTORIAL DE PAGOS:');
    abonos.forEach((a) => lineas.push(`  ${a.fecha}  Ticket ${a.ticket}  ${window.formatearMoneda(a.monto)}  ${a.referencia}  ${a.registradoPor}`));
  }

  return lineas.join('\n');
}
window.generarTXTEstadoCuenta = generarTXTEstadoCuenta;

function generarPDFEstadoCuenta(proveedor, cuentas, periodo) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const anchoPagina = doc.internal.pageSize.getWidth();
  let y = 20;

  function saltoSiNecesario(alto) {
    if (y + alto > 280) {
      doc.addPage();
      y = 20;
    }
  }

  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('ESTADO DE CUENTA — CxP', anchoPagina / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`PROVEEDOR: ${proveedor}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`PERIODO: ${periodo.etiquetaPeriodo}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  const totales = calcularTotalesCxP(cuentas);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(`TOTAL: ${window.formatearMoneda(totales.total)}`, anchoPagina / 2, y, { align: 'center' });
  y += 7;
  doc.text(`PAGADO: ${window.formatearMoneda(totales.pagado)}`, anchoPagina / 2, y, { align: 'center' });
  y += 7;
  doc.text(`SALDO: ${window.formatearMoneda(totales.saldo)}`, anchoPagina / 2, y, { align: 'center' });
  y += 10;

  const proveedorRegistro = (window.EVE.proveedores || []).find((p) => p.nombre === proveedor);
  const saldoAFavorTotalPdf = window.EVE_CXP.totalSaldoAFavor(proveedorRegistro && proveedorRegistro.saldoAFavor);
  if (saldoAFavorTotalPdf > 0) {
    doc.setFontSize(12);
    doc.setFont('helvetica', 'normal');
    doc.text(`SALDO A FAVOR: ${window.formatearMoneda(saldoAFavorTotalPdf)}`, anchoPagina / 2, y, { align: 'center' });
    y += 10;
  }

  saltoSiNecesario(30);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('DETALLE DE TICKETS:', 14, y);
  y += 6;
  doc.autoTable({
    startY: y,
    head: [['TICKET', 'MATERIAL', 'KG', 'PRECIO EFECTIVO', 'TOTAL', 'PAGADO', 'SALDO', 'ESTADO', 'FECHA']],
    body: ordenarPorFechaYClave(cuentas, 'fechaTicket', 'ticket').map((c) => [
      c.ticket,
      c.material + (c.materialAnterior ? ' *' : ''),
      formatearNumeroReporte(c.kg),
      window.formatearMonedaPrecio(c.precioEfectivo) + (c.precioNegociado !== null && c.precioNegociado !== undefined ? ' (negociado)' : ''),
      window.formatearMoneda(c.total), window.formatearMoneda(c.pagado), window.formatearMoneda(c.saldo),
      c.estado, c.fechaTicket
    ]),
    headStyles: { fillColor: [0, 29, 61] }
  });
  y = doc.lastAutoTable.finalY + 10;

  const notasAjustes = cuentas.filter((c) =>
    (c.precioNegociado !== null && c.precioNegociado !== undefined) || c.materialAnterior);
  if (notasAjustes.length > 0) {
    saltoSiNecesario(20);
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text('NOTAS DE AJUSTES:', 14, y);
    y += 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    notasAjustes.forEach((c) => {
      if (c.precioNegociado !== null && c.precioNegociado !== undefined) {
        saltoSiNecesario(6);
        doc.text(`Ticket ${c.ticket}: precio negociado, distinto al de lista. Motivo: ${c.motivoAjustePrecio || '—'}`, 14, y);
        y += 5;
      }
      if (c.materialAnterior) {
        saltoSiNecesario(6);
        doc.text(`Ticket ${c.ticket}: material editado (* en tabla), original ${c.materialAnterior}. Motivo: ${c.motivoAjusteMaterial || '—'}`, 14, y);
        y += 5;
      }
    });
    y += 5;
  }

  const abonos = aplanarAbonosCxP(cuentas);
  if (abonos.length > 0) {
    saltoSiNecesario(30);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text('HISTORIAL DE PAGOS:', 14, y);
    y += 6;
    doc.autoTable({
      startY: y,
      head: [['FECHA', 'TICKET', 'MONTO', 'REFERENCIA', 'REGISTRADO POR']],
      body: abonos.map((a) => [a.fecha, a.ticket, window.formatearMoneda(a.monto), a.referencia, a.registradoPor]),
      headStyles: { fillColor: [0, 29, 61] }
    });
  }

  return doc;
}
window.generarPDFEstadoCuenta = generarPDFEstadoCuenta;

function generarTXTConsolidadoCxP(cuentas, periodo) {
  const lineas = [];
  lineas.push('CONSOLIDADO CxP');
  lineas.push(`REPORTE: ${periodo.etiquetaReporte}`);
  lineas.push(`PERIODO: ${periodo.etiquetaPeriodo}`);
  lineas.push(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`);
  lineas.push('');

  const grupos = agregarCxPPorProveedor(cuentas);
  const totales = calcularTotalesCxP(cuentas);
  lineas.push(`TOTAL ACUMULADO: ${window.formatearMoneda(totales.total)}`);
  lineas.push(`TOTAL PAGADO: ${window.formatearMoneda(totales.pagado)}`);
  lineas.push(`SALDO PENDIENTE: ${window.formatearMoneda(totales.saldo)}`);
  lineas.push('');

  lineas.push('POR PROVEEDOR:');
  lineas.push('  PROVEEDOR  TICKETS  TOTAL  PAGADO  SALDO');
  grupos.forEach((g) => lineas.push(`  ${g.proveedor}  ${g.cantidad}  ${window.formatearMoneda(g.total)}  ${window.formatearMoneda(g.pagado)}  ${window.formatearMoneda(g.saldo)}`));

  return lineas.join('\n');
}
window.generarTXTConsolidadoCxP = generarTXTConsolidadoCxP;

function generarPDFConsolidadoCxP(cuentas, periodo) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const anchoPagina = doc.internal.pageSize.getWidth();
  let y = 20;

  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('CONSOLIDADO CxP', anchoPagina / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`PERIODO: ${periodo.etiquetaPeriodo}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  const grupos = agregarCxPPorProveedor(cuentas);
  const totales = calcularTotalesCxP(cuentas);

  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(`TOTAL ACUMULADO: ${window.formatearMoneda(totales.total)}`, anchoPagina / 2, y, { align: 'center' });
  y += 7;
  doc.text(`TOTAL PAGADO: ${window.formatearMoneda(totales.pagado)}`, anchoPagina / 2, y, { align: 'center' });
  y += 7;
  doc.text(`SALDO PENDIENTE: ${window.formatearMoneda(totales.saldo)}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  doc.autoTable({
    startY: y,
    head: [['PROVEEDOR', 'TICKETS', 'TOTAL', 'PAGADO', 'SALDO']],
    body: grupos.map((g) => [g.proveedor, g.cantidad, window.formatearMoneda(g.total), window.formatearMoneda(g.pagado), window.formatearMoneda(g.saldo)]),
    headStyles: { fillColor: [0, 29, 61] }
  });

  return doc;
}
window.generarPDFConsolidadoCxP = generarPDFConsolidadoCxP;

function generarTXTHistorialPagos(cuentas, periodo) {
  const lineas = [];
  lineas.push('HISTORIAL DE PAGOS — CxP');
  lineas.push(`REPORTE: ${periodo.etiquetaReporte}`);
  lineas.push(`PERIODO: ${periodo.etiquetaPeriodo}`);
  lineas.push(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`);
  lineas.push('');

  const abonos = aplanarAbonosCxP(cuentas);
  const totalPagado = abonos.reduce((s, a) => s + (Number(a.monto) || 0), 0);
  lineas.push(`TOTAL PAGADO EN EL PERIODO: ${window.formatearMoneda(totalPagado)}`);
  lineas.push('');

  lineas.push('DETALLE:');
  lineas.push('  FECHA  TICKET  PROVEEDOR  MATERIAL  MONTO  REFERENCIA  REGISTRADO POR');
  abonos.forEach((a) => lineas.push(`  ${a.fecha}  ${a.ticket}  ${a.proveedor}  ${a.material}  ${window.formatearMoneda(a.monto)}  ${a.referencia}  ${a.registradoPor}`));

  return lineas.join('\n');
}
window.generarTXTHistorialPagos = generarTXTHistorialPagos;

function generarPDFHistorialPagos(cuentas, periodo) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const anchoPagina = doc.internal.pageSize.getWidth();
  let y = 20;

  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('HISTORIAL DE PAGOS — CxP', anchoPagina / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`PERIODO: ${periodo.etiquetaPeriodo}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  const abonos = aplanarAbonosCxP(cuentas);
  const totalPagado = abonos.reduce((s, a) => s + (Number(a.monto) || 0), 0);

  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(`TOTAL PAGADO EN EL PERIODO: ${window.formatearMoneda(totalPagado)}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  doc.autoTable({
    startY: y,
    head: [['FECHA', 'TICKET', 'PROVEEDOR', 'MATERIAL', 'MONTO', 'REFERENCIA', 'REGISTRADO POR']],
    body: abonos.map((a) => [a.fecha, a.ticket, a.proveedor, a.material, window.formatearMoneda(a.monto), a.referencia, a.registradoPor]),
    headStyles: { fillColor: [0, 29, 61] }
  });

  return doc;
}
window.generarPDFHistorialPagos = generarPDFHistorialPagos;

function construirFilasCSVEstadoCuenta(cuentas) {
  return ordenarPorFechaYClave(cuentas, 'fechaTicket', 'ticket').map((c) => ({
    ticket: c.ticket, proveedor: c.proveedor, material: c.material, kg: c.kg,
    precioAplicado: c.precioAplicado, comisionPorKg: c.comisionPorKg, precioEfectivo: c.precioEfectivo,
    precioNegociado: c.precioNegociado !== null && c.precioNegociado !== undefined ? c.precioNegociado : '',
    motivoAjustePrecio: c.motivoAjustePrecio || '',
    materialAnterior: c.materialAnterior || '',
    motivoAjusteMaterial: c.motivoAjusteMaterial || '',
    total: c.total, pagado: c.pagado, saldo: c.saldo, estado: c.estado, fechaTicket: c.fechaTicket
  }));
}
window.construirFilasCSVEstadoCuenta = construirFilasCSVEstadoCuenta;

function construirFilasCSVConsolidadoCxP(cuentas) {
  return agregarCxPPorProveedor(cuentas).map((p) => ({
    proveedor: p.proveedor, cantidadTickets: p.cantidad, total: p.total, pagado: p.pagado, saldo: p.saldo
  }));
}
window.construirFilasCSVConsolidadoCxP = construirFilasCSVConsolidadoCxP;

function construirFilasCSVHistorialPagos(cuentas) {
  return aplanarAbonosCxP(cuentas);
}
window.construirFilasCSVHistorialPagos = construirFilasCSVHistorialPagos;

function construirMensajeCxPTelegram(tipo, proveedor, cuentas, periodo) {
  const lineas = [];
  lineas.push('💰 CxP');
  lineas.push(`Periodo: ${periodo.etiquetaPeriodo}`);
  lineas.push('');

  if (tipo === 'estadoCuenta') {
    const totales = calcularTotalesCxP(cuentas);
    lineas.push(`PROVEEDOR: ${proveedor}`);
    lineas.push(`Total: ${window.formatearMoneda(totales.total)}`);
    lineas.push(`Pagado: ${window.formatearMoneda(totales.pagado)}`);
    lineas.push(`Saldo: ${window.formatearMoneda(totales.saldo)}`);
  } else if (tipo === 'consolidado') {
    lineas.push('CONSOLIDADO POR PROVEEDOR:');
    agregarCxPPorProveedor(cuentas).forEach((p) =>
      lineas.push(`• ${p.proveedor}: Total ${window.formatearMoneda(p.total)} — Saldo ${window.formatearMoneda(p.saldo)}`)
    );
  } else {
    const abonos = aplanarAbonosCxP(cuentas);
    const totalPagado = abonos.reduce((s, a) => s + (Number(a.monto) || 0), 0);
    lineas.push('HISTORIAL DE PAGOS:');
    lineas.push(`Total pagado en el periodo: ${window.formatearMoneda(totalPagado)}`);
    lineas.push(`Cantidad de abonos: ${abonos.length}`);
  }

  lineas.push('');
  lineas.push('📄 Ver PDF adjunto');
  return lineas.join('\n');
}
window.construirMensajeCxPTelegram = construirMensajeCxPTelegram;

// Envía a Telegram el mensaje de texto y enseguida el PDF como documento (lo comparten los reportes de CxP y de CxC).
async function enviarMensajeYPDFTelegram(mensaje, doc, nombreArchivo) {
  const configDoc = await window.db.collection('config').doc('telegram').get();
  if (!configDoc.exists) {
    throw new Error('Configura el token de Telegram primero (Firestore: config/telegram)');
  }
  const { token, chatId } = configDoc.data();
  if (!token || !chatId) {
    throw new Error('Configura el token de Telegram primero (Firestore: config/telegram)');
  }

  const formDataMensaje = new FormData();
  formDataMensaje.append('chat_id', chatId);
  formDataMensaje.append('text', mensaje);
  const respuestaMensaje = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    body: formDataMensaje
  });
  const resultadoMensaje = await respuestaMensaje.json();
  if (!resultadoMensaje.ok) {
    throw new Error(`Telegram rechazó el mensaje: ${resultadoMensaje.description || 'error desconocido'}`);
  }

  const pdfBlob = doc.output('blob');
  const formData = new FormData();
  formData.append('chat_id', chatId);
  formData.append('document', pdfBlob, nombreArchivo);
  const respuestaDocumento = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
    method: 'POST',
    body: formData
  });
  const resultadoDocumento = await respuestaDocumento.json();
  if (!resultadoDocumento.ok) {
    throw new Error(`Telegram rechazó el PDF: ${resultadoDocumento.description || 'error desconocido'}`);
  }
  return resultadoDocumento;
}

async function enviarReporteCxPTelegram(tipo, proveedor, cuentas, periodo) {
  const mensaje = construirMensajeCxPTelegram(tipo, proveedor, cuentas, periodo);
  let doc, nombreArchivo;
  if (tipo === 'estadoCuenta') {
    doc = generarPDFEstadoCuenta(proveedor, cuentas, periodo);
    nombreArchivo = `CxP_EstadoCuenta_${proveedor}_${window.obtenerFechaMexico()}.pdf`;
  } else if (tipo === 'consolidado') {
    doc = generarPDFConsolidadoCxP(cuentas, periodo);
    nombreArchivo = `CxP_Consolidado_${window.obtenerFechaMexico()}.pdf`;
  } else {
    doc = generarPDFHistorialPagos(cuentas, periodo);
    nombreArchivo = `CxP_HistorialPagos_${window.obtenerFechaMexico()}.pdf`;
  }
  return enviarMensajeYPDFTelegram(mensaje, doc, nombreArchivo);
}
window.enviarReporteCxPTelegram = enviarReporteCxPTelegram;

// ── Estado de Cuenta de clientes (CxC) ──────────────────────────────────
// Las cifras salen tal cual de cada partida de CxC (total neto de retención, cobrado y saldo): son las mismas que
// muestra la pantalla de CxC. `abonos` ya no incluye los cobros revertidos (pasan a `abonosRevertidos`).

function aplanarCobrosCxC(cuentas) {
  const filas = [];
  cuentas.forEach((c) => {
    (c.abonos || []).forEach((a) => {
      if (a.revertido) return;
      filas.push({ folio: c.folio, fecha: a.fecha, monto: a.monto, referencia: a.referencia || '', registradoPor: a.registradoPor || '' });
    });
  });
  return ordenarPorFechaYClave(filas, 'fecha', 'folio');
}
window.aplanarCobrosCxC = aplanarCobrosCxC;

// Saldo a favor del cliente para su estado de cuenta: disponible actual y movimientos NO revertidos (anticipo en positivo, aplicación
// en negativo), de clientes/{CLIENTE}.saldoAFavor ya en memoria (se carga junto con CxC). null si el cliente no tiene movimientos:
// entonces la sección no aparece y el reporte queda igual que antes. No depende del periodo: es el saldo vigente.
function saldoAFavorEstadoCuentaCxC(cliente) {
  const clave = window.normalizarCliente(cliente);
  const registro = (window.EVE.clientes || []).find((c) => c.nombre === clave);
  const todos = registro && Array.isArray(registro.saldoAFavor) ? registro.saldoAFavor : [];
  const movimientos = todos.filter((m) => !m.revertido);
  if (movimientos.length === 0) return null;
  return {
    disponible: Math.round(window.EVE_SALDO_CLIENTES.totalSaldoAFavorCliente(todos) * 100) / 100,
    movimientos: ordenarPorFechaYClave(movimientos, 'fecha', 'grupoPagoId').map((m) => ({
      fecha: m.fecha, monto: Number(m.monto) || 0, concepto: m.motivo || (Number(m.monto) < 0 ? 'Aplicación' : 'Anticipo')
    }))
  };
}
window.saldoAFavorEstadoCuentaCxC = saldoAFavorEstadoCuentaCxC;

// Línea informativa (no resta nada del saldo): solo si hay saldo pendiente y saldo a favor a la vez.
function saldoMenosFavorInformativo(enc, favor) {
  return favor && enc.saldo > 0.005 && favor.disponible > 0.005 ? Math.round((enc.saldo - favor.disponible) * 100) / 100 : null;
}

// Si no se pudo leer `clientes` (permiso denegado) el reporte sale sin la sección y lo dice de forma discreta.
const NOTA_SIN_SALDO_FAVOR = 'Nota: no se pudo leer el saldo a favor del cliente; este estado de cuenta no lo incluye.';

function lineasEstadoCuentaCxC(cuentas) {
  return ordenarPorFechaYClave(cuentas, 'fechaVenta', 'folio');
}

function encabezadoEstadoCuentaCxC(cliente, cuentas, periodo) {
  const totales = calcularTotalesCxP(cuentas);
  return {
    cliente,
    periodo: periodo.etiquetaPeriodo,
    fecha: window.obtenerFechaMexico().split('-').reverse().join('-'),
    total: totales.total,
    cobrado: totales.pagado,
    saldo: totales.saldo,
    favor: saldoAFavorEstadoCuentaCxC(cliente)
  };
}

function generarTXTEstadoCuentaCxC(cliente, cuentas, periodo) {
  const enc = encabezadoEstadoCuentaCxC(cliente, cuentas, periodo);
  const lineas = [];
  lineas.push('ESTADO DE CUENTA — CxC');
  lineas.push(`CLIENTE: ${enc.cliente}`);
  lineas.push(`PERIODO: ${enc.periodo}`);
  lineas.push(`FECHA: ${enc.fecha}`);
  lineas.push('');
  lineas.push(`TOTAL: ${window.formatearMoneda(enc.total)}`);
  lineas.push(`COBRADO: ${window.formatearMoneda(enc.cobrado)}`);
  lineas.push(`SALDO: ${window.formatearMoneda(enc.saldo)}`);
  if (enc.favor) {
    lineas.push(`SALDO A FAVOR: ${window.formatearMoneda(enc.favor.disponible)}`);
    const neto = saldoMenosFavorInformativo(enc, enc.favor);
    if (neto !== null) lineas.push(`SALDO PENDIENTE MENOS SALDO A FAVOR (informativo): ${window.formatearMoneda(neto)}`);
  }
  lineas.push('');

  lineas.push('DETALLE DE VENTAS:');
  lineas.push('  FOLIO  FECHA  MATERIAL  CANTIDAD  PRECIO  TOTAL  COBRADO  SALDO  ESTADO');
  lineasEstadoCuentaCxC(cuentas).forEach((c) => {
    lineas.push(`  ${c.folio}  ${window.formatearFecha(c.fechaVenta)}  ${c.material}  ${window.formatearKg(c.cantidad, c.material)}  ${window.formatearMonedaPrecio(c.precioUnitario)}  ${window.formatearMoneda(c.total)}  ${window.formatearMoneda(c.pagado)}  ${window.formatearMoneda(c.saldo)}  ${c.estado}`);
  });

  const cobros = aplanarCobrosCxC(cuentas);
  if (cobros.length > 0) {
    lineas.push('');
    lineas.push('HISTORIAL DE COBROS:');
    lineas.push('  FECHA  FOLIO  MONTO  FORMA DE PAGO / REFERENCIA  REGISTRADO POR');
    cobros.forEach((a) => lineas.push(`  ${window.formatearFecha(a.fecha)}  ${a.folio}  ${window.formatearMoneda(a.monto)}  ${a.referencia}  ${a.registradoPor}`));
  }

  if (enc.favor) {
    lineas.push('');
    lineas.push('MOVIMIENTOS DE SALDO A FAVOR:');
    lineas.push('  FECHA  CONCEPTO  MONTO');
    enc.favor.movimientos.forEach((m) => lineas.push(`  ${window.formatearFecha(m.fecha)}  ${m.concepto}  ${window.formatearMoneda(m.monto)}`));
  } else if (window.EVE.clientesSinAcceso) {
    lineas.push('');
    lineas.push(NOTA_SIN_SALDO_FAVOR);
  }

  return lineas.join('\n');
}
window.generarTXTEstadoCuentaCxC = generarTXTEstadoCuentaCxC;

function generarPDFEstadoCuentaCxC(cliente, cuentas, periodo) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const anchoPagina = doc.internal.pageSize.getWidth();
  const enc = encabezadoEstadoCuentaCxC(cliente, cuentas, periodo);
  let y = 20;

  function saltoSiNecesario(alto) {
    if (y + alto > 280) {
      doc.addPage();
      y = 20;
    }
  }

  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('ESTADO DE CUENTA — CxC', anchoPagina / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`CLIENTE: ${enc.cliente}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`PERIODO: ${enc.periodo}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`FECHA: ${enc.fecha}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(`TOTAL: ${window.formatearMoneda(enc.total)}`, anchoPagina / 2, y, { align: 'center' });
  y += 7;
  doc.text(`COBRADO: ${window.formatearMoneda(enc.cobrado)}`, anchoPagina / 2, y, { align: 'center' });
  y += 7;
  doc.text(`SALDO: ${window.formatearMoneda(enc.saldo)}`, anchoPagina / 2, y, { align: 'center' });
  y += 10;

  if (enc.favor) {
    doc.setFontSize(12);
    doc.setFont('helvetica', 'normal');
    doc.text(`SALDO A FAVOR: ${window.formatearMoneda(enc.favor.disponible)}`, anchoPagina / 2, y, { align: 'center' });
    y += 7;
    const neto = saldoMenosFavorInformativo(enc, enc.favor);
    if (neto !== null) {
      doc.setFontSize(10);
      doc.text(`SALDO PENDIENTE MENOS SALDO A FAVOR (informativo): ${window.formatearMoneda(neto)}`, anchoPagina / 2, y, { align: 'center' });
      y += 7;
    }
    y += 3;
  }

  saltoSiNecesario(30);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('DETALLE DE VENTAS:', 14, y);
  y += 6;
  doc.autoTable({
    startY: y,
    head: [['FOLIO', 'FECHA', 'MATERIAL', 'CANTIDAD', 'PRECIO', 'TOTAL', 'COBRADO', 'SALDO', 'ESTADO']],
    body: lineasEstadoCuentaCxC(cuentas).map((c) => [
      c.folio, window.formatearFecha(c.fechaVenta), c.material, window.formatearKg(c.cantidad, c.material),
      window.formatearMonedaPrecio(c.precioUnitario), window.formatearMoneda(c.total), window.formatearMoneda(c.pagado),
      window.formatearMoneda(c.saldo), c.estado
    ]),
    headStyles: { fillColor: [0, 29, 61] }
  });
  y = doc.lastAutoTable.finalY + 10;

  const cobros = aplanarCobrosCxC(cuentas);
  if (cobros.length > 0) {
    saltoSiNecesario(30);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text('HISTORIAL DE COBROS:', 14, y);
    y += 6;
    doc.autoTable({
      startY: y,
      head: [['FECHA', 'FOLIO', 'MONTO', 'FORMA DE PAGO / REFERENCIA', 'REGISTRADO POR']],
      body: cobros.map((a) => [window.formatearFecha(a.fecha), a.folio, window.formatearMoneda(a.monto), a.referencia, a.registradoPor]),
      headStyles: { fillColor: [0, 29, 61] }
    });
    y = doc.lastAutoTable.finalY + 10;
  }

  if (enc.favor) {
    saltoSiNecesario(30);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text('MOVIMIENTOS DE SALDO A FAVOR:', 14, y);
    y += 6;
    doc.autoTable({
      startY: y,
      head: [['FECHA', 'CONCEPTO', 'MONTO']],
      body: enc.favor.movimientos.map((m) => [window.formatearFecha(m.fecha), m.concepto, window.formatearMoneda(m.monto)]),
      headStyles: { fillColor: [0, 29, 61] }
    });
  } else if (window.EVE.clientesSinAcceso) {
    saltoSiNecesario(10);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'italic');
    doc.text(NOTA_SIN_SALDO_FAVOR, 14, y);
  }

  return doc;
}
window.generarPDFEstadoCuentaCxC = generarPDFEstadoCuentaCxC;

function construirFilasCSVEstadoCuentaCxC(cuentas) {
  return lineasEstadoCuentaCxC(cuentas).map((c) => ({
    folio: c.folio, cliente: c.cliente, fechaVenta: c.fechaVenta, material: c.material, cantidad: c.cantidad,
    unidad: window.formatearKg(c.cantidad, c.material).split(' ').pop(), precioUnitario: c.precioUnitario,
    total: c.total, cobrado: c.pagado, saldo: c.saldo, estado: c.estado
  }));
}
window.construirFilasCSVEstadoCuentaCxC = construirFilasCSVEstadoCuentaCxC;

// Segundo CSV, solo si el cliente tiene movimientos de saldo a favor: uno por movimiento y al final el saldo disponible.
function construirFilasCSVSaldoAFavorCliente(cliente) {
  const favor = saldoAFavorEstadoCuentaCxC(cliente);
  if (!favor) return [];
  const nombre = window.normalizarCliente(cliente);
  return [
    ...favor.movimientos.map((m) => ({ cliente: nombre, fecha: m.fecha, tipo: m.monto < 0 ? 'Aplicación' : 'Anticipo', concepto: m.concepto, monto: m.monto })),
    { cliente: nombre, fecha: '', tipo: 'Saldo a favor disponible', concepto: '', monto: favor.disponible }
  ];
}
window.construirFilasCSVSaldoAFavorCliente = construirFilasCSVSaldoAFavorCliente;

function construirMensajeCxCTelegram(cliente, cuentas, periodo) {
  const enc = encabezadoEstadoCuentaCxC(cliente, cuentas, periodo);
  return [
    '💰 CxC',
    `Periodo: ${enc.periodo}`,
    '',
    `CLIENTE: ${enc.cliente}`,
    `Total: ${window.formatearMoneda(enc.total)}`,
    `Cobrado: ${window.formatearMoneda(enc.cobrado)}`,
    `Saldo: ${window.formatearMoneda(enc.saldo)}`,
    ...(enc.favor ? [`Saldo a favor: ${window.formatearMoneda(enc.favor.disponible)}`] : []),
    '',
    '📄 Ver PDF adjunto'
  ].join('\n');
}
window.construirMensajeCxCTelegram = construirMensajeCxCTelegram;

async function enviarReporteCxCTelegram(cliente, cuentas, periodo) {
  const mensaje = construirMensajeCxCTelegram(cliente, cuentas, periodo);
  const doc = generarPDFEstadoCuentaCxC(cliente, cuentas, periodo);
  return enviarMensajeYPDFTelegram(mensaje, doc, `CxC_EstadoCuenta_${cliente}_${window.obtenerFechaMexico()}.pdf`);
}
window.enviarReporteCxCTelegram = enviarReporteCxCTelegram;

// ── Reportes de Rendimiento ─────────────────────────────────────────────

// Los reportes de rendimiento comparan por nombre normalizado en ambos lados: lo guardado con un
// nombre anterior a un alias (p. ej. 'P.P MOLIDO') sigue empatando con el nombre oficial.
function obtenerEntradasMaterialPeriodo(material, desde, hasta) {
  const clave = window.normalizarMaterial(material);
  return window.EVE.registrosDestaraje.filter((r) =>
    window.normalizarMaterial(r.material) === clave && dentroDeRangoReporte(r.fechaSalida, desde, hasta)
  );
}

// Esperado por subproducto según la composición vigente de CADA entrada (a la fecha de su ticket). Un subproducto
// puede ser merma en una versión de la composición y aprovechable en otra, así que los kg esperados se acumulan
// por separado: aprovechable (esMerma=false en esa composición) y merma (esMerma=true).
//   acumulado     — kg esperados totales por subproducto (aprovechable + merma), como antes.
//   definiciones  — true solo si el subproducto es merma en TODAS las composiciones donde aparece (si en alguna es
//                   aprovechable, false). Antes se quedaba con el esMerma del último componente visto.
//   aprovechable, merma — los kg esperados de cada tipo, por subproducto.
function calcularEsperadoPorEntradas(entradas) {
  const acumulado = new Map();
  const aprovechable = new Map();
  const merma = new Map();
  entradas.forEach((entrada) => {
    const fecha = entrada.fechaSalida || entrada.fechaEntrada;
    const composicion = window.obtenerComposicionVigente(entrada.material, fecha);
    if (!composicion) return;
    (composicion.componentes || []).forEach((c) => {
      const kgEsperado = (Number(entrada.kg) || 0) * (Number(c.porcentaje) || 0) / 100;
      const subproducto = window.normalizarMaterial(c.subproducto);
      acumulado.set(subproducto, (acumulado.get(subproducto) || 0) + kgEsperado);
      const destino = c.esMerma ? merma : aprovechable;
      destino.set(subproducto, (destino.get(subproducto) || 0) + kgEsperado);
    });
  });
  const definiciones = new Map();
  acumulado.forEach((_, subproducto) => {
    definiciones.set(subproducto, merma.has(subproducto) && !(aprovechable.get(subproducto) > 0));
  });
  return { acumulado, definiciones, aprovechable, merma };
}

// Las composiciones describen la SELECCIÓN de cada crudo recibido (requiereSeleccion=true del catálogo) e incluyen al
// propio material como componente. Por eso Por Material compara SOLO contra procesos de SELECCIÓN: sumar también un
// Empacado (que vuelve a sacar el mismo material), una Molienda o un Lavado contaría el mismo kg más de una vez. Los
// molidos, peletizados, pellets, rechazos y MATERIAL VIRGEN no se seleccionan ni tienen composición.
const PROCESO_COMPARATIVO_MATERIAL = 'SELECCION';

function obtenerProcesosDesdeMaterialPeriodo(material, desde, hasta) {
  const clave = window.normalizarMaterial(material);
  return window.EVE.registrosControlProduccion.filter((r) =>
    r.tipoProceso === PROCESO_COMPARATIVO_MATERIAL &&
    (r.inputs || []).some((i) => window.normalizarMaterial(i.material) === clave) &&
    dentroDeRangoReporte(window.fechaProceso(r), desde, hasta)
  );
}

// Devuelve el real de subproductos (outputs no merma, por material), la merma real (outputs esMerma, por nombre de
// merma) y, aparte, las piezas producidas. La merma no entra al aprovechamiento: se reporta por separado. Las piezas
// (materiales PZ, window.materialesPZ()) se miden en piezas, no en kg: no se suman al real en kg ni al
// aprovechamiento y se devuelven en 'piezas'.
function calcularRealPorProcesos(procesos) {
  const acumulado = new Map();
  const mermaReal = new Map();
  const piezas = new Map();
  const materialesPZ = new Set(window.materialesPZ());
  procesos.forEach((r) => {
    (r.outputs || []).forEach((o) => {
      if (!o.material) return;
      const material = window.normalizarMaterial(o.material);
      const cantidad = Number(o.kg) || 0;
      const destino = o.esMerma ? mermaReal : (materialesPZ.has(material) ? piezas : acumulado);
      destino.set(material, (destino.get(material) || 0) + cantidad);
    });
  });
  return { acumulado, mermaReal, piezas };
}

// tipoProceso se conserva en la firma pública para no romper llamadas, pero SIN EFECTO: Por Material compara siempre
// solo contra procesos de SELECCION (ver PROCESO_COMPARATIVO_MATERIAL). Lo usan también el Dashboard (Subproductos:
// Real vs Teórico) y los reportes TXT, PDF y CSV.
function calcularRendimientoMaterial(material, periodo, tipoProceso) {
  const entradas = obtenerEntradasMaterialPeriodo(material, periodo.desde, periodo.hasta);
  const entradaTotalKg = entradas.reduce((s, r) => s + (Number(r.kg) || 0), 0);
  const cantidadTickets = entradas.length;

  const { acumulado: esperadoMap, definiciones, aprovechable, merma: mermaEsperada } = calcularEsperadoPorEntradas(entradas);
  const procesos = obtenerProcesosDesdeMaterialPeriodo(material, periodo.desde, periodo.hasta);
  const { acumulado: realMap, mermaReal, piezas: piezasMap } = calcularRealPorProcesos(procesos);

  const nombres = new Set([...esperadoMap.keys(), ...realMap.keys()]);
  const filas = Array.from(nombres).map((nombre) => {
    // Una fila de merma muestra la merma real capturada con ese nombre; las demás, el real de subproductos.
    const esMermaFila = definiciones.has(nombre) ? definiciones.get(nombre) : false;
    const realKg = (esMermaFila ? mermaReal.get(nombre) : realMap.get(nombre)) || 0;
    // Una fila de merma compara contra la merma esperada; las demás contra el aprovechable esperado (un subproducto
    // que es merma en una versión de la composición y aprovechable en otra: la parte merma va al total de merma).
    const esperadoKg = (esMermaFila ? mermaEsperada.get(nombre) : aprovechable.get(nombre)) || 0;
    const realPct = entradaTotalKg > 0 ? (realKg / entradaTotalKg) * 100 : 0;
    const esperadoPct = entradaTotalKg > 0 ? (esperadoKg / entradaTotalKg) * 100 : 0;
    return {
      subproducto: nombre,
      realKg, realPct, esperadoPct,
      diferencia: realPct - esperadoPct,
      esMerma: definiciones.has(nombre) ? definiciones.get(nombre) : false
    };
  }).sort((a, b) => b.esperadoPct - a.esperadoPct);

  const aprovechamientoReal = filas.filter((f) => !f.esMerma).reduce((s, f) => s + f.realPct, 0);
  const aprovechableEsperadoKg = Array.from(aprovechable.values()).reduce((s, kg) => s + kg, 0);
  const aprovechamientoEsperado = entradaTotalKg > 0 ? (aprovechableEsperadoKg / entradaTotalKg) * 100 : 0;
  // Merma esperada total: la merma de cada composición vigente (no solo las filas marcadas como merma).
  const mermaEsperadaKg = Array.from(mermaEsperada.values()).reduce((s, kg) => s + kg, 0);
  const mermaEsperadaPorcentaje = entradaTotalKg > 0 ? (mermaEsperadaKg / entradaTotalKg) * 100 : 0;

  // Merma real total: toda la merma capturada en los procesos (incluida la que no está en la composición).
  const mermaRealKg = Array.from(mermaReal.values()).reduce((s, kg) => s + kg, 0);
  const mermaRealPct = entradaTotalKg > 0 ? (mermaRealKg / entradaTotalKg) * 100 : 0;

  // Piezas producidas por los mismos procesos: fuera de filas y del aprovechamiento (se miden en piezas).
  const piezas = Array.from(piezasMap, ([nombrePieza, cantidad]) => ({ material: nombrePieza, cantidad }))
    .sort((a, b) => b.cantidad - a.cantidad || a.material.localeCompare(b.material));

  return {
    material, entradaTotalKg, cantidadTickets, filas,
    aprovechamientoReal, aprovechamientoEsperado,
    diferenciaAprovechamiento: aprovechamientoReal - aprovechamientoEsperado,
    mermaRealKg, mermaRealPct,
    mermaEsperadaKg, mermaEsperadaPct: mermaEsperadaPorcentaje,
    piezas
  };
}
window.calcularRendimientoMaterial = calcularRendimientoMaterial;

function obtenerRegistrosControlProduccionPorOperadorPeriodo(periodo, filtros) {
  const f = filtros || {};
  return window.EVE.registrosControlProduccion.filter((r) => {
    if (!dentroDeRangoReporte(window.fechaProceso(r), periodo.desde, periodo.hasta)) return false;
    if (f.operador && r.operador !== f.operador) return false;
    if (f.tipoProceso && r.tipoProceso !== f.tipoProceso) return false;
    return true;
  });
}
window.obtenerRegistrosControlProduccionPorOperadorPeriodo = obtenerRegistrosControlProduccionPorOperadorPeriodo;

function colorEficienciaOperador(eficiencia, metaEficiencia) {
  if (eficiencia === null || eficiencia === undefined) return '⚪';
  return eficiencia >= metaEficiencia ? '🟢' : '🔴';
}
window.colorEficienciaOperador = colorEficienciaOperador;

function calcularRendimientoOperador(registros, metaEficiencia) {
  const PROCESOS_PZ = window.EVE_CONTROL_PRODUCCION.PROCESOS_PZ;
  const porOperador = new Map();
  registros.forEach((r) => {
    if (!porOperador.has(r.operador)) porOperador.set(r.operador, new Map());
    const porProceso = porOperador.get(r.operador);
    if (!porProceso.has(r.tipoProceso)) {
      porProceso.set(r.tipoProceso, { procesos: 0, entrada: 0, salida: 0, piezas: 0 });
    }
    const acc = porProceso.get(r.tipoProceso);
    acc.procesos += 1;
    acc.entrada += Number(r.totalInput) || 0;
    if (PROCESOS_PZ.includes(r.tipoProceso)) {
      // Para procesos de pieza, "salida" usa r.totalOutput (ya kg-only, ver
      // construirRegistroDesdeFormulario) y las piezas se cuentan aparte: no tienen semáforo por
      // operador (el cumplimiento es de la meta diaria por producto, no del operador).
      // Decisión (K21m): en esas filas "salida" son los kg que NO son piezas, es decir el RECHAZO (RECHAZO CAJAS P.E./P.P.,
      // RECHAZO TAMBOS) más cualquier merma; el rechazo nunca se cuenta como pieza: las piezas van solo en "piezas".
      acc.salida += Number(r.totalOutput) || 0;
      acc.piezas += (r.outputs || [])
        .filter((o) => !o.esMerma && window.materialesPZ().includes(window.normalizarMaterial(o.material)))
        .reduce((suma, o) => suma + (Number(o.kg) || 0), 0);
    } else {
      acc.salida += (r.outputs || []).filter((o) => !o.esMerma).reduce((s, o) => s + (Number(o.kg) || 0), 0);
    }
  });

  return Array.from(porOperador.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([operador, procesosMap]) => {
      const filas = Array.from(procesosMap.entries()).map(([tipoProceso, acc]) => {
        const esPZ = PROCESOS_PZ.includes(tipoProceso);
        if (esPZ) {
          return { tipoProceso, procesos: acc.procesos, entrada: acc.entrada, salida: acc.salida, esPZ: true, piezas: acc.piezas, eficiencia: null, semaforo: '' };
        }
        const eficiencia = acc.entrada > 0 ? (acc.salida / acc.entrada) * 100 : 0;
        return {
          tipoProceso, procesos: acc.procesos, entrada: acc.entrada, salida: acc.salida,
          eficiencia, semaforo: colorEficienciaOperador(eficiencia, metaEficiencia)
        };
      }).sort((a, b) => b.entrada - a.entrada);

      const totalProcesos = filas.reduce((s, f) => s + f.procesos, 0);
      const totalEntrada = filas.reduce((s, f) => s + f.entrada, 0);
      const totalSalida = filas.reduce((s, f) => s + f.salida, 0);
      // Si el operador solo tuvo procesos kg-puro, se conserva la razón agregada
      // salida/entrada tal cual (comportamiento sin cambios). Si tuvo algún proceso PZ,
      // esa razón ya no tiene sentido (mezclaría kg con piezas), así que se promedia
      // la eficiencia de las filas de kg (las de pieza traen null y se excluyen). Si no queda
      // ninguna, el total no tiene eficiencia ni semáforo.
      const tieneFilasPZ = filas.some((f) => PROCESOS_PZ.includes(f.tipoProceso));
      let eficienciaTotal;
      if (!tieneFilasPZ) {
        eficienciaTotal = totalEntrada > 0 ? (totalSalida / totalEntrada) * 100 : 0;
      } else {
        const filasConEficiencia = filas.filter((f) => f.eficiencia !== null);
        eficienciaTotal = filasConEficiencia.length > 0
          ? filasConEficiencia.reduce((s, f) => s + f.eficiencia, 0) / filasConEficiencia.length
          : null;
      }

      return {
        operador, filas,
        total: {
          procesos: totalProcesos, entrada: totalEntrada, salida: totalSalida,
          eficiencia: eficienciaTotal, semaforo: eficienciaTotal === null ? '' : colorEficienciaOperador(eficienciaTotal, metaEficiencia)
        }
      };
    });
}
window.calcularRendimientoOperador = calcularRendimientoOperador;

function formatearPorcentajeConSigno(n) {
  return `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;
}

// Merma esperada total (%) según la composición: suma de los componentes de merma.
function mermaEsperadaPct(resultado) {
  if (typeof resultado.mermaEsperadaPct === 'number') return resultado.mermaEsperadaPct;
  return resultado.filas.filter((f) => f.esMerma).reduce((s, f) => s + f.esperadoPct, 0);
}

function generarTXTRendimientoMaterial(resultado, periodo) {
  const lineas = [];
  lineas.push(`RENDIMIENTO — ${resultado.material}`);
  lineas.push(`PERIODO: ${periodo.etiquetaPeriodo}`);
  lineas.push(`PROCESO: ${PROCESO_COMPARATIVO_MATERIAL}`);
  lineas.push(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`);
  lineas.push('');
  lineas.push(`ENTRADA TOTAL: ${formatearNumeroReporte(resultado.entradaTotalKg)} KG (${resultado.cantidadTickets} tickets)`);
  lineas.push('');

  lineas.push('SUBPRODUCTOS OBTENIDOS:');
  resultado.filas.forEach((f) => {
    // Con la merma real en la fila (T3), diferencia > 0 significa más merma que la esperada.
    const marca = f.esMerma && f.diferencia > 0 ? '  ← MERMA' : '';
    lineas.push(`  ${f.subproducto}  ${formatearNumeroReporte(f.realKg)} KG  ${f.realPct.toFixed(1)}%  (esperado ${f.esperadoPct.toFixed(1)}%)  ${formatearPorcentajeConSigno(f.diferencia)}${marca}`);
  });
  lineas.push('');

  lineas.push(`APROVECHAMIENTO REAL: ${resultado.aprovechamientoReal.toFixed(1)}%  (esperado ${resultado.aprovechamientoEsperado.toFixed(1)}%)  DIFERENCIA: ${formatearPorcentajeConSigno(resultado.diferenciaAprovechamiento)}`);
  lineas.push(`MERMA REAL: ${formatearNumeroReporte(resultado.mermaRealKg)} KG  ${resultado.mermaRealPct.toFixed(1)}% de la entrada  (esperada ${mermaEsperadaPct(resultado).toFixed(1)}%)`);

  if ((resultado.piezas || []).length > 0) {
    lineas.push('');
    lineas.push('PIEZAS PRODUCIDAS:');
    resultado.piezas.forEach((p) => lineas.push(`  ${p.material}  ${formatearNumeroReporte(p.cantidad)} PZ`));
  }

  return lineas.join('\n');
}
window.generarTXTRendimientoMaterial = generarTXTRendimientoMaterial;

function generarPDFRendimientoMaterial(resultado, periodo) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const anchoPagina = doc.internal.pageSize.getWidth();
  let y = 20;

  function saltoSiNecesario(alto) {
    if (y + alto > 280) {
      doc.addPage();
      y = 20;
    }
  }

  function lineaSeparadora() {
    doc.setDrawColor(200);
    doc.line(14, y, anchoPagina - 14, y);
    y += 6;
  }

  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text(`RENDIMIENTO — ${resultado.material}`, anchoPagina / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`PERIODO: ${periodo.etiquetaPeriodo}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`PROCESO: ${PROCESO_COMPARATIVO_MATERIAL}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text(`ENTRADA TOTAL: ${formatearNumeroReporte(resultado.entradaTotalKg)} KG (${resultado.cantidadTickets} tickets)`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  saltoSiNecesario(20 + resultado.filas.length * 8);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('SUBPRODUCTOS OBTENIDOS:', 14, y);
  y += 5;
  lineaSeparadora();

  doc.autoTable({
    startY: y,
    head: [['SUBPRODUCTO', 'REAL (KG)', '%REAL', 'ESPERADO (%)', 'DIFERENCIA (%)']],
    body: resultado.filas.map((f) => [
      f.subproducto + (f.esMerma && f.diferencia > 0 ? ' ← MERMA' : ''),
      formatearNumeroReporte(f.realKg),
      `${f.realPct.toFixed(1)}%`,
      `${f.esperadoPct.toFixed(1)}%`,
      formatearPorcentajeConSigno(f.diferencia)
    ]),
    headStyles: { fillColor: [0, 29, 61] }
  });
  y = doc.lastAutoTable.finalY + 12;

  saltoSiNecesario(30);
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text(`APROVECHAMIENTO REAL: ${resultado.aprovechamientoReal.toFixed(1)}%`, anchoPagina / 2, y, { align: 'center' });
  y += 8;
  doc.text(`APROVECHAMIENTO ESPERADO: ${resultado.aprovechamientoEsperado.toFixed(1)}%`, anchoPagina / 2, y, { align: 'center' });
  y += 8;
  doc.text(`DIFERENCIA: ${formatearPorcentajeConSigno(resultado.diferenciaAprovechamiento)}`, anchoPagina / 2, y, { align: 'center' });
  y += 10;
  doc.text(`MERMA REAL: ${formatearNumeroReporte(resultado.mermaRealKg)} KG — ${resultado.mermaRealPct.toFixed(1)}% (esperada ${mermaEsperadaPct(resultado).toFixed(1)}%)`, anchoPagina / 2, y, { align: 'center' });
  y += 10;

  if ((resultado.piezas || []).length > 0) {
    saltoSiNecesario(20 + resultado.piezas.length * 8);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text('PIEZAS PRODUCIDAS:', 14, y);
    y += 5;
    lineaSeparadora();
    doc.autoTable({
      startY: y,
      head: [['PIEZA', 'CANTIDAD (PZ)']],
      body: resultado.piezas.map((p) => [p.material, formatearNumeroReporte(p.cantidad)]),
      headStyles: { fillColor: [0, 29, 61] }
    });
    y = doc.lastAutoTable.finalY + 12;
  }

  return doc;
}
window.generarPDFRendimientoMaterial = generarPDFRendimientoMaterial;

function construirFilasCSVRendimientoMaterial(resultado) {
  const filas = resultado.filas.map((f) => ({
    material: resultado.material,
    proceso: PROCESO_COMPARATIVO_MATERIAL,
    subproducto: f.subproducto,
    realKg: Math.round(f.realKg * 100) / 100,
    realPct: Math.round(f.realPct * 100) / 100,
    esperadoPct: Math.round(f.esperadoPct * 100) / 100,
    diferenciaPct: Math.round(f.diferencia * 100) / 100,
    esMerma: f.esMerma ? 'SI' : 'NO'
  }));
  // Total de merma real (incluye la que no está en la composición).
  const esperada = mermaEsperadaPct(resultado);
  filas.push({
    material: resultado.material,
    proceso: PROCESO_COMPARATIVO_MATERIAL,
    subproducto: 'TOTAL MERMA REAL',
    realKg: Math.round(resultado.mermaRealKg * 100) / 100,
    realPct: Math.round(resultado.mermaRealPct * 100) / 100,
    esperadoPct: Math.round(esperada * 100) / 100,
    diferenciaPct: Math.round((resultado.mermaRealPct - esperada) * 100) / 100,
    esMerma: 'SI'
  });
  // Piezas producidas: solo si las hay. Todas las filas llevan la columna 'piezas' (vacía en las de kg) para que el
  // CSV conserve las mismas columnas en cada fila.
  const piezas = resultado.piezas || [];
  if (piezas.length > 0) {
    filas.forEach((f) => { f.piezas = ''; });
    piezas.forEach((p) => filas.push({
      material: resultado.material,
      proceso: PROCESO_COMPARATIVO_MATERIAL,
      subproducto: `PIEZAS PRODUCIDAS: ${p.material}`,
      realKg: '', realPct: '', esperadoPct: '', diferenciaPct: '',
      esMerma: 'NO',
      piezas: Math.round(p.cantidad * 100) / 100
    }));
  }
  return filas;
}
window.construirFilasCSVRendimientoMaterial = construirFilasCSVRendimientoMaterial;

// Celda "EFICIENCIA" por operador: las filas de pieza muestran piezas (sin semáforo); sin eficiencia, '—'.
function textoEficienciaOperador(f) {
  if (f.esPZ) return `${formatearNumeroReporte(f.piezas)} pz`;
  if (f.eficiencia === null) return '—';
  return `${window.EVE_CONTROL_PRODUCCION.formatearEficiencia(f.eficiencia)} ${f.semaforo}`.trim();
}

function generarTXTRendimientoOperador(resultados, periodo, metaEficiencia) {
  const lineas = [];
  lineas.push('RENDIMIENTO POR OPERADOR');
  lineas.push(`PERIODO: ${periodo.etiquetaPeriodo}`);
  lineas.push(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`);
  lineas.push(`META DE EFICIENCIA: ${metaEficiencia}%`);
  lineas.push('');

  resultados.forEach((op) => {
    lineas.push(`OPERADOR: ${op.operador}`);
    lineas.push('  PROCESO  PROCESOS  ENTRADA  SALIDA  EFICIENCIA');
    op.filas.forEach((f) => {
      const nombreProceso = window.NOMBRE_PROCESO_UI[f.tipoProceso] || f.tipoProceso;
      lineas.push(`  ${nombreProceso}  ${f.procesos}  ${formatearNumeroReporte(f.entrada)} kg  ${formatearNumeroReporte(f.salida)} kg  ${textoEficienciaOperador(f)}`);
    });
    lineas.push(`  TOTAL  ${op.total.procesos}  ${formatearNumeroReporte(op.total.entrada)} kg  ${formatearNumeroReporte(op.total.salida)} kg  ${textoEficienciaOperador(op.total)}`);
    lineas.push('');
  });

  return lineas.join('\n');
}
window.generarTXTRendimientoOperador = generarTXTRendimientoOperador;

function generarPDFRendimientoOperador(resultados, periodo, metaEficiencia) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const anchoPagina = doc.internal.pageSize.getWidth();
  let y = 20;

  function saltoSiNecesario(alto) {
    if (y + alto > 280) {
      doc.addPage();
      y = 20;
    }
  }

  function lineaSeparadora() {
    doc.setDrawColor(200);
    doc.line(14, y, anchoPagina - 14, y);
    y += 6;
  }

  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('RENDIMIENTO POR OPERADOR', anchoPagina / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`PERIODO: ${periodo.etiquetaPeriodo}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`META DE EFICIENCIA: ${metaEficiencia}%`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  resultados.forEach((op) => {
    saltoSiNecesario(20 + (op.filas.length + 1) * 8);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text(`OPERADOR: ${op.operador}`, 14, y);
    y += 5;
    lineaSeparadora();

    const body = op.filas.map((f) => [
      window.NOMBRE_PROCESO_UI[f.tipoProceso] || f.tipoProceso,
      String(f.procesos),
      `${formatearNumeroReporte(f.entrada)} kg`,
      `${formatearNumeroReporte(f.salida)} kg`,
      textoEficienciaOperador(f)
    ]);
    body.push([
      'TOTAL', String(op.total.procesos), `${formatearNumeroReporte(op.total.entrada)} kg`,
      `${formatearNumeroReporte(op.total.salida)} kg`, textoEficienciaOperador(op.total)
    ]);

    doc.autoTable({
      startY: y,
      head: [['PROCESO', 'PROCESOS', 'ENTRADA', 'SALIDA', 'EFICIENCIA']],
      body,
      headStyles: { fillColor: [0, 29, 61] },
      didParseCell: (data) => {
        if (data.section === 'body' && data.row.index === body.length - 1) {
          data.cell.styles.fontStyle = 'bold';
        }
      }
    });
    y = doc.lastAutoTable.finalY + 10;
  });

  return doc;
}
window.generarPDFRendimientoOperador = generarPDFRendimientoOperador;

function construirFilasCSVRendimientoOperador(resultados) {
  const filas = [];
  resultados.forEach((op) => {
    op.filas.forEach((f) => filas.push({
      operador: op.operador,
      proceso: window.NOMBRE_PROCESO_UI[f.tipoProceso] || f.tipoProceso,
      procesos: f.procesos,
      entradaKg: Math.round(f.entrada * 100) / 100,
      salidaKg: Math.round(f.salida * 100) / 100,
      eficiencia: f.eficiencia === null ? null : Math.round(f.eficiencia * 100) / 100,
      piezas: f.esPZ ? f.piezas : ''
    }));
    filas.push({
      operador: op.operador,
      proceso: 'TOTAL',
      procesos: op.total.procesos,
      entradaKg: Math.round(op.total.entrada * 100) / 100,
      salidaKg: Math.round(op.total.salida * 100) / 100,
      eficiencia: op.total.eficiencia === null ? null : Math.round(op.total.eficiencia * 100) / 100,
      piezas: ''
    });
  });
  return filas;
}
window.construirFilasCSVRendimientoOperador = construirFilasCSVRendimientoOperador;

function obtenerRegistrosPorTipoProcesoPeriodo(tipoProceso, periodo) {
  return window.EVE.registrosControlProduccion.filter((r) =>
    r.tipoProceso === tipoProceso &&
    dentroDeRangoReporte(window.fechaProceso(r), periodo.desde, periodo.hasta)
  );
}
window.obtenerRegistrosPorTipoProcesoPeriodo = obtenerRegistrosPorTipoProcesoPeriodo;

function calcularSalidaPorMaterialProceso(registros) {
  const mapa = new Map();
  registros.forEach((r) => {
    (r.outputs || []).filter((o) => !o.esMerma).forEach((o) => {
      // Clave = nombre normalizado: 'P.P MOLIDO' (guardado antes del alias) y 'P.P. MOLIDO' suman en una sola fila.
      const material = window.normalizarMaterial(o.material);
      if (!material) return;
      mapa.set(material, (mapa.get(material) || 0) + (Number(o.kg) || 0));
    });
  });
  return Array.from(mapa.entries())
    .map(([material, kg]) => ({ material, kg }))
    .sort((a, b) => b.kg - a.kg);
}

// Merma del proceso por tipo (BASURA, LODOS, PIEDRAS…): kg y % de la entrada. Solo outputs marcados como merma.
function calcularMermaPorTipoProceso(registros, totalInput) {
  const mapa = new Map();
  registros.forEach((r) => {
    (r.outputs || []).filter((o) => o.esMerma).forEach((o) => {
      const tipo = window.normalizarMaterial(o.material);
      if (!tipo) return;
      mapa.set(tipo, (mapa.get(tipo) || 0) + (Number(o.kg) || 0));
    });
  });
  return Array.from(mapa.entries())
    .map(([tipo, kg]) => ({ tipo, kg, pctEntrada: totalInput > 0 ? (kg / totalInput) * 100 : null }))
    .sort((a, b) => b.kg - a.kg);
}

// % de la entrada que representa una salida en kg; null si es una pieza (las piezas no son kg) o no hay entrada.
function porcentajeDeEntradaMaterial(kg, material, totalInput) {
  if (window.materialesPZ().includes(window.normalizarMaterial(material)) || !(totalInput > 0)) return null;
  return (kg / totalInput) * 100;
}

// Texto de un porcentaje del reporte; '—' si no aplica (proceso de pieza o sin entrada).
function textoPorcentajeReporte(pct) {
  return pct === null || pct === undefined ? '—' : `${pct.toFixed(2)}%`;
}

function calcularSeccionRendimientoProceso(tipoProceso, periodo) {
  const registros = obtenerRegistrosPorTipoProcesoPeriodo(tipoProceso, periodo);
  const stats = window.EVE_CONTROL_PRODUCCION.calcularStats(registros);
  // Usa r.totalOutput (ya kg-only para procesos PZ, ver construirRegistroDesdeFormulario)
  // en vez de recalcular sumando outputs crudos, para no repetir el bug de mezclar kg y piezas.
  const totalOutput = registros.reduce((s, r) => s + (Number(r.totalOutput) || 0), 0);
  const desglosePorMaterial = calcularSalidaPorMaterialProceso(registros);
  // % de merma y rendimiento (salidas no merma / entrada) del proceso. Con la merma calculada por diferencia (captura
  // simple) totalOutput = totalInput, así que el % de merma es la métrica que muestra la pérdida; null en los procesos de
  // pieza (su entrada es kg de pellet y su salida principal son piezas: no hay balance en kg) o sin entrada.
  const esPieza = window.EVE_CONTROL_PRODUCCION.PROCESOS_PZ.includes(tipoProceso);
  const aplicaBalance = !esPieza && stats.totalInput > 0;
  const kgNoMerma = desglosePorMaterial.reduce((s, m) => s + m.kg, 0);
  const porcentajeMerma = aplicaBalance ? (stats.totalMerma / stats.totalInput) * 100 : null;
  const rendimiento = aplicaBalance ? (kgNoMerma / stats.totalInput) * 100 : null;
  const desgloseMerma = calcularMermaPorTipoProceso(registros, stats.totalInput);

  const cumplimientoDiario = window.EVE_CONTROL_PRODUCCION.PROCESOS_PZ.includes(tipoProceso)
    ? window.EVE_CONTROL_PRODUCCION.calcularCumplimientoDiarioPZ(registros, window.EVE.metaPiezasDia)
    : [];

  return {
    tipoProceso,
    totalProcesos: stats.totalRegistros,
    totalInput: stats.totalInput,
    totalOutput,
    totalMerma: stats.totalMerma,
    porcentajeMerma,
    rendimiento,
    desgloseMerma,
    eficienciaPromedio: stats.eficienciaPromedio,
    desglosePorMaterial,
    cumplimientoDiario,
    resumenCumplimiento: resumirCumplimientoPorProducto(cumplimientoDiario)
  };
}

// Resumen del periodo por producto: promedio del cumplimiento de los días con producción
// (null si el producto no tiene meta).
function resumirCumplimientoPorProducto(cumplimientoDiario) {
  const porProducto = new Map();
  cumplimientoDiario.forEach((item) => {
    if (!porProducto.has(item.producto)) porProducto.set(item.producto, []);
    porProducto.get(item.producto).push(item);
  });
  return Array.from(porProducto.entries()).map(([producto, dias]) => ({
    producto,
    dias: dias.length,
    piezas: dias.reduce((s, d) => s + d.piezas, 0),
    promedio: dias[0].cumplimiento === null ? null : dias.reduce((s, d) => s + d.cumplimiento, 0) / dias.length
  }));
}

function textoCumplimientoPeriodo(r) {
  return r.promedio === null
    ? `${r.producto}: ${formatearNumeroReporte(r.piezas)} pz en ${r.dias} días — ${window.EVE_CONTROL_PRODUCCION.formatearEficiencia(null)}`
    : `${r.producto}: ${formatearNumeroReporte(r.piezas)} pz en ${r.dias} días — promedio ${r.promedio.toFixed(1)}%`;
}

// tipoProceso vacío/falsy => modo "Todos los procesos": reutiliza agregarPorTipoProceso
// (misma agrupación que "Desglose por Tipo de Proceso" en Control de Producción) para
// enumerar los tipos presentes en el período, y arma una sección por cada uno.
function calcularRendimientoPorProceso(tipoProceso, periodo) {
  if (tipoProceso) {
    return { secciones: [calcularSeccionRendimientoProceso(tipoProceso, periodo)] };
  }
  const registrosPeriodo = window.EVE.registrosControlProduccion.filter((r) =>
    dentroDeRangoReporte(window.fechaProceso(r), periodo.desde, periodo.hasta)
  );
  const tiposPresentes = agregarPorTipoProceso(registrosPeriodo).map((item) => item.tipoProceso);
  return { secciones: tiposPresentes.map((tp) => calcularSeccionRendimientoProceso(tp, periodo)) };
}
window.calcularRendimientoPorProceso = calcularRendimientoPorProceso;

// Columnas META y % de una fila de cumplimiento diario.
function filaMetaTexto(d) {
  return d.cumplimiento === null
    ? window.EVE_CONTROL_PRODUCCION.formatearEficiencia(null)
    : `${formatearNumeroReporte(d.meta)}  ${d.cumplimiento.toFixed(1)}%`;
}

function generarTXTRendimientoPorProceso(resultado, periodo) {
  const esTodos = resultado.secciones.length !== 1;
  const tituloProceso = esTodos
    ? 'TODOS LOS PROCESOS'
    : (window.NOMBRE_PROCESO_UI[resultado.secciones[0].tipoProceso] || resultado.secciones[0].tipoProceso);

  const lineas = [];
  lineas.push(`RENDIMIENTO POR PROCESO — ${tituloProceso}`);
  lineas.push(`PERIODO: ${periodo.etiquetaPeriodo}`);
  lineas.push(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`);
  lineas.push('');

  if (resultado.secciones.length === 0) {
    lineas.push('Sin procesos registrados en el período.');
    return lineas.join('\n');
  }

  // La merma por diferencia hace que TOTAL OUTPUT sea igual a TOTAL INPUT en los procesos de kg: la pérdida se lee en % MERMA.
  lineas.push('NOTA: TOTAL OUTPUT incluye la merma; con la merma calculada por diferencia coincide con TOTAL INPUT. La pérdida se mide en % MERMA.');
  lineas.push('');

  resultado.secciones.forEach((seccion) => {
    const nombreProceso = window.NOMBRE_PROCESO_UI[seccion.tipoProceso] || seccion.tipoProceso;
    if (esTodos) {
      lineas.push(`── ${nombreProceso} ──`);
    }
    lineas.push(`TOTAL PROCESOS: ${seccion.totalProcesos}`);
    lineas.push(`TOTAL INPUT: ${formatearNumeroReporte(seccion.totalInput)} KG`);
    lineas.push(`TOTAL OUTPUT: ${formatearNumeroReporte(seccion.totalOutput)} KG`);
    lineas.push(`TOTAL MERMA: ${formatearNumeroReporte(seccion.totalMerma)} KG`);
    lineas.push(`% MERMA: ${textoPorcentajeReporte(seccion.porcentajeMerma)}`);
    lineas.push(`RENDIMIENTO (NO MERMA / ENTRADA): ${textoPorcentajeReporte(seccion.rendimiento)}`);
    lineas.push(`EFICIENCIA PROMEDIO: ${window.EVE_CONTROL_PRODUCCION.formatearEficiencia(seccion.eficienciaPromedio)}`);
    lineas.push('');

    lineas.push('DESGLOSE POR MATERIAL DE SALIDA:');
    seccion.desglosePorMaterial.forEach((m) => {
      const pct = porcentajeDeEntradaMaterial(m.kg, m.material, seccion.totalInput);
      lineas.push(`  ${m.material}  ${formatearNumeroReporte(m.kg)} KG${pct === null ? '' : `  (${textoPorcentajeReporte(pct)} de la entrada)`}`);
    });
    if (seccion.desgloseMerma.length > 0) {
      lineas.push('MERMA POR TIPO:');
      seccion.desgloseMerma.forEach((m) => {
        lineas.push(`  ${m.tipo}  ${formatearNumeroReporte(m.kg)} KG${m.pctEntrada === null ? '' : `  (${textoPorcentajeReporte(m.pctEntrada)} de la entrada)`}`);
      });
    }
    lineas.push('');

    if (seccion.cumplimientoDiario.length > 0) {
      lineas.push('CUMPLIMIENTO DIARIO DE PIEZAS:');
      lineas.push('  FECHA  PRODUCTO  PIEZAS  META  %');
      seccion.cumplimientoDiario.forEach((d) => {
        lineas.push(`  ${window.formatearFecha(d.fecha)}  ${d.producto}  ${formatearNumeroReporte(d.piezas)}  ${filaMetaTexto(d)}`);
      });
      lineas.push('RESUMEN DEL PERIODO:');
      seccion.resumenCumplimiento.forEach((r) => lineas.push(`  ${textoCumplimientoPeriodo(r)}`));
      lineas.push('');
    }
  });

  return lineas.join('\n');
}
window.generarTXTRendimientoPorProceso = generarTXTRendimientoPorProceso;

function generarPDFRendimientoPorProceso(resultado, periodo) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const anchoPagina = doc.internal.pageSize.getWidth();
  let y = 20;

  function saltoSiNecesario(alto) {
    if (y + alto > 280) {
      doc.addPage();
      y = 20;
    }
  }

  function lineaSeparadora() {
    doc.setDrawColor(200);
    doc.line(14, y, anchoPagina - 14, y);
    y += 6;
  }

  const esTodos = resultado.secciones.length !== 1;
  const tituloProceso = esTodos
    ? 'TODOS LOS PROCESOS'
    : (window.NOMBRE_PROCESO_UI[resultado.secciones[0].tipoProceso] || resultado.secciones[0].tipoProceso);

  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text(`RENDIMIENTO POR PROCESO — ${tituloProceso}`, anchoPagina / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`PERIODO: ${periodo.etiquetaPeriodo}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`FECHA: ${window.obtenerFechaMexico().split('-').reverse().join('-')}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  if (resultado.secciones.length === 0) {
    doc.setFontSize(12);
    doc.setFont('helvetica', 'normal');
    doc.text('Sin procesos registrados en el período.', anchoPagina / 2, y, { align: 'center' });
    return doc;
  }

  resultado.secciones.forEach((seccion) => {
    const nombreProceso = window.NOMBRE_PROCESO_UI[seccion.tipoProceso] || seccion.tipoProceso;
    saltoSiNecesario(40 + seccion.desglosePorMaterial.length * 8);

    if (esTodos) {
      doc.setFontSize(14);
      doc.setFont('helvetica', 'bold');
      doc.text(nombreProceso, 14, y);
      y += 5;
      lineaSeparadora();
    }

    doc.setFontSize(esTodos ? 12 : 16);
    doc.setFont('helvetica', 'bold');
    doc.text(`TOTAL PROCESOS: ${seccion.totalProcesos}`, anchoPagina / 2, y, { align: 'center' });
    y += esTodos ? 7 : 8;
    doc.text(`TOTAL INPUT: ${formatearNumeroReporte(seccion.totalInput)} KG  —  TOTAL OUTPUT: ${formatearNumeroReporte(seccion.totalOutput)} KG`, anchoPagina / 2, y, { align: 'center' });
    y += esTodos ? 7 : 8;
    doc.text(`TOTAL MERMA: ${formatearNumeroReporte(seccion.totalMerma)} KG  —  EFICIENCIA PROMEDIO: ${window.EVE_CONTROL_PRODUCCION.formatearEficiencia(seccion.eficienciaPromedio)}`, anchoPagina / 2, y, { align: 'center' });
    y += esTodos ? 7 : 8;
    doc.text(`% MERMA: ${textoPorcentajeReporte(seccion.porcentajeMerma)}  —  RENDIMIENTO (NO MERMA / ENTRADA): ${textoPorcentajeReporte(seccion.rendimiento)}`, anchoPagina / 2, y, { align: 'center' });
    y += esTodos ? 8 : 12;

    if (!esTodos) {
      saltoSiNecesario(20 + seccion.desglosePorMaterial.length * 8);
      doc.setFontSize(14);
      doc.setFont('helvetica', 'bold');
      doc.text('DESGLOSE POR MATERIAL DE SALIDA:', 14, y);
      y += 5;
      lineaSeparadora();
    }

    doc.autoTable({
      startY: y,
      head: [['MATERIAL', 'KG', '% DE LA ENTRADA']],
      body: seccion.desglosePorMaterial.map((m) => [m.material, formatearNumeroReporte(m.kg), textoPorcentajeReporte(porcentajeDeEntradaMaterial(m.kg, m.material, seccion.totalInput))]),
      headStyles: { fillColor: [0, 29, 61] }
    });
    y = doc.lastAutoTable.finalY + 10;

    if (seccion.desgloseMerma.length > 0) {
      saltoSiNecesario(20 + seccion.desgloseMerma.length * 8);
      doc.setFontSize(12);
      doc.setFont('helvetica', 'bold');
      doc.text('MERMA POR TIPO:', 14, y);
      y += 4;
      doc.autoTable({
        startY: y,
        head: [['TIPO DE MERMA', 'KG', '% DE LA ENTRADA']],
        body: seccion.desgloseMerma.map((m) => [m.tipo, formatearNumeroReporte(m.kg), textoPorcentajeReporte(m.pctEntrada)]),
        headStyles: { fillColor: [0, 29, 61] }
      });
      y = doc.lastAutoTable.finalY + 10;
    }

    if (seccion.cumplimientoDiario.length > 0) {
      saltoSiNecesario(30 + seccion.cumplimientoDiario.length * 8);
      doc.setFontSize(14);
      doc.setFont('helvetica', 'bold');
      doc.text('CUMPLIMIENTO DIARIO DE PIEZAS:', 14, y);
      y += 5;
      lineaSeparadora();
      doc.autoTable({
        startY: y,
        head: [['FECHA', 'PRODUCTO', 'PIEZAS', 'META', '%']],
        body: seccion.cumplimientoDiario.map((d) => [
          window.formatearFecha(d.fecha), d.producto, formatearNumeroReporte(d.piezas),
          d.meta === null ? window.EVE_CONTROL_PRODUCCION.formatearEficiencia(null) : formatearNumeroReporte(d.meta),
          d.cumplimiento === null ? '—' : `${d.cumplimiento.toFixed(1)}%`
        ]),
        headStyles: { fillColor: [0, 29, 61] }
      });
      y = doc.lastAutoTable.finalY + 8;
      doc.setFontSize(11);
      doc.setFont('helvetica', 'normal');
      seccion.resumenCumplimiento.forEach((r) => {
        saltoSiNecesario(8);
        doc.text(`Resumen del periodo — ${textoCumplimientoPeriodo(r)}`, 14, y);
        y += 6;
      });
      y += 4;
    }
  });

  return doc;
}
window.generarPDFRendimientoPorProceso = generarPDFRendimientoPorProceso;

function construirFilasCSVRendimientoPorProceso(resultado) {
  const filas = [];
  resultado.secciones.forEach((seccion) => {
    // Las columnas nuevas (concepto, pctEntrada) van al final: las existentes conservan su orden. concepto: SALIDA, MERMA,
    // RESUMEN o CUMPLIMIENTO; pctEntrada es el % de la entrada (vacío si no aplica).
    const redondeo = (v) => (v === null || v === undefined ? '' : Math.round(v * 100) / 100);
    seccion.desglosePorMaterial.forEach((m) => {
      filas.push({
        tipoProceso: seccion.tipoProceso,
        material: m.material,
        kg: Math.round(m.kg * 100) / 100,
        fecha: '', piezas: '', metaPiezas: '', cumplimientoPct: '',
        concepto: 'SALIDA', pctEntrada: redondeo(porcentajeDeEntradaMaterial(m.kg, m.material, seccion.totalInput))
      });
    });
    seccion.desgloseMerma.forEach((m) => {
      filas.push({
        tipoProceso: seccion.tipoProceso, material: m.tipo, kg: Math.round(m.kg * 100) / 100,
        fecha: '', piezas: '', metaPiezas: '', cumplimientoPct: '', concepto: 'MERMA', pctEntrada: redondeo(m.pctEntrada)
      });
    });
    filas.push({
      tipoProceso: seccion.tipoProceso, material: '% MERMA DEL PROCESO', kg: Math.round(seccion.totalMerma * 100) / 100,
      fecha: '', piezas: '', metaPiezas: '', cumplimientoPct: '', concepto: 'RESUMEN', pctEntrada: redondeo(seccion.porcentajeMerma)
    });
    filas.push({
      tipoProceso: seccion.tipoProceso, material: 'RENDIMIENTO (NO MERMA / ENTRADA)', kg: '',
      fecha: '', piezas: '', metaPiezas: '', cumplimientoPct: '', concepto: 'RESUMEN', pctEntrada: redondeo(seccion.rendimiento)
    });
    // Filas de cumplimiento (procesos de pieza): una por día/producto y una de promedio del periodo.
    seccion.cumplimientoDiario.forEach((d) => {
      filas.push({
        tipoProceso: seccion.tipoProceso, material: d.producto, kg: '',
        fecha: d.fecha, piezas: d.piezas, metaPiezas: d.meta === null ? '' : d.meta,
        cumplimientoPct: d.cumplimiento === null ? '' : Math.round(d.cumplimiento * 100) / 100,
        concepto: 'CUMPLIMIENTO', pctEntrada: ''
      });
    });
    seccion.resumenCumplimiento.forEach((r) => {
      filas.push({
        tipoProceso: seccion.tipoProceso, material: r.producto, kg: '',
        fecha: 'PROMEDIO PERIODO', piezas: r.piezas, metaPiezas: '',
        cumplimientoPct: r.promedio === null ? '' : Math.round(r.promedio * 100) / 100,
        concepto: 'CUMPLIMIENTO', pctEntrada: ''
      });
    });
  });
  return filas;
}
window.construirFilasCSVRendimientoPorProceso = construirFilasCSVRendimientoPorProceso;

function construirMensajeRendimientoTelegram(periodo, materialResultado, operadorResultados, metaEficiencia, procesoResultado) {
  const lineas = [];
  lineas.push(`📊 RENDIMIENTO — ${periodo.etiquetaPeriodo}`);
  lineas.push('');

  if (materialResultado) {
    lineas.push(`${materialResultado.material}:`);
    lineas.push(`• Aprovechamiento: ${materialResultado.aprovechamientoReal.toFixed(1)}% (esperado ${materialResultado.aprovechamientoEsperado.toFixed(1)}%)`);
    lineas.push(`• Diferencia: ${formatearPorcentajeConSigno(materialResultado.diferenciaAprovechamiento)} vs esperado`);
    lineas.push('');
  }

  if (procesoResultado && procesoResultado.secciones.length > 0) {
    procesoResultado.secciones.forEach((seccion) => {
      const nombreProceso = window.NOMBRE_PROCESO_UI[seccion.tipoProceso] || seccion.tipoProceso;
      lineas.push(`${nombreProceso}:`);
      lineas.push(`• Procesos: ${seccion.totalProcesos}`);
      lineas.push(`• Input: ${formatearNumeroReporte(seccion.totalInput)} kg  —  Output: ${formatearNumeroReporte(seccion.totalOutput)} kg`);
      const pctMerma = seccion.porcentajeMerma === null || seccion.porcentajeMerma === undefined ? '' : ` (${seccion.porcentajeMerma.toFixed(2)}%)`;
      lineas.push(`• Merma: ${formatearNumeroReporte(seccion.totalMerma)} kg${pctMerma}  —  Eficiencia promedio: ${window.EVE_CONTROL_PRODUCCION.formatearEficiencia(seccion.eficienciaPromedio)}`);
      seccion.resumenCumplimiento.forEach((r) => lineas.push(`• Piezas ${textoCumplimientoPeriodo(r)}`));
    });
    lineas.push('');
  }

  if (operadorResultados && operadorResultados.length > 0) {
    lineas.push('OPERADORES:');
    operadorResultados.forEach((op) => {
      const ef = op.total.eficiencia;
      const extra = (ef !== null && ef < metaEficiencia) ? ` (meta: ${metaEficiencia}%)` : '';
      lineas.push(`• ${op.operador}: ${ef === null ? '—' : `${window.EVE_CONTROL_PRODUCCION.formatearEficiencia(ef)} ${op.total.semaforo}`}${extra}`);
    });
    lineas.push('');
  }

  lineas.push('📄 Ver PDF adjunto para detalle completo');
  return lineas.join('\n');
}
window.construirMensajeRendimientoTelegram = construirMensajeRendimientoTelegram;

async function enviarReporteRendimientoTelegram(tipo, periodo, materialResultado, operadorResultados, metaEficiencia, procesoResultado) {
  const configDoc = await window.db.collection('config').doc('telegram').get();
  if (!configDoc.exists) {
    throw new Error('Configura el token de Telegram primero (Firestore: config/telegram)');
  }
  const { token, chatId } = configDoc.data();
  if (!token || !chatId) {
    throw new Error('Configura el token de Telegram primero (Firestore: config/telegram)');
  }

  const mensaje = construirMensajeRendimientoTelegram(periodo, materialResultado, operadorResultados, metaEficiencia, procesoResultado);
  const formDataMensaje = new FormData();
  formDataMensaje.append('chat_id', chatId);
  formDataMensaje.append('text', mensaje);
  const respuestaMensaje = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    body: formDataMensaje
  });
  const resultadoMensaje = await respuestaMensaje.json();
  if (!resultadoMensaje.ok) {
    throw new Error(`Telegram rechazó el mensaje: ${resultadoMensaje.description || 'error desconocido'}`);
  }

  let doc, nombreArchivo;
  if (tipo === 'porMaterial') {
    doc = generarPDFRendimientoMaterial(materialResultado, periodo);
    nombreArchivo = `Rendimiento_${materialResultado.material}_${window.obtenerFechaMexico()}.pdf`;
  } else if (tipo === 'porProceso') {
    doc = generarPDFRendimientoPorProceso(procesoResultado, periodo);
    const nombreProcesoArchivo = procesoResultado.secciones.length === 1 ? procesoResultado.secciones[0].tipoProceso : 'TodosLosProcesos';
    nombreArchivo = `Rendimiento_${nombreProcesoArchivo}_${window.obtenerFechaMexico()}.pdf`;
  } else {
    doc = generarPDFRendimientoOperador(operadorResultados, periodo, metaEficiencia);
    nombreArchivo = `Rendimiento_Operadores_${window.obtenerFechaMexico()}.pdf`;
  }
  const pdfBlob = doc.output('blob');
  const formData = new FormData();
  formData.append('chat_id', chatId);
  formData.append('document', pdfBlob, nombreArchivo);
  const respuestaDocumento = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
    method: 'POST',
    body: formData
  });
  const resultadoDocumento = await respuestaDocumento.json();
  if (!resultadoDocumento.ok) {
    throw new Error(`Telegram rechazó el PDF: ${resultadoDocumento.description || 'error desconocido'}`);
  }
  return resultadoDocumento;
}
window.enviarReporteRendimientoTelegram = enviarReporteRendimientoTelegram;

// ── Entradas de material (sobre cuentas_por_pagar; solo lectura) ─────────────
// Costo = montoMaterial + montoComision (sin IVA). Solo aparecen tickets con cuenta por pagar generada.
const AVISO_ENTRADAS_MATERIAL = 'AVISO: solo aparecen tickets con cuenta por pagar generada.';

function redondearCentavosEntradas(n) {
  return Math.round(n * 100) / 100;
}

function formatearKgEntradas(n) {
  return (Number(n) || 0).toLocaleString('es-MX', { maximumFractionDigits: 2 });
}

// Filtra por fechaTicket dentro de desde/hasta (inclusive; desde = hasta es un solo día), proveedor y material.
// Orden: fecha descendente, luego proveedor y ticket. No modifica `cuentas`.
function filtrarEntradasMaterial(cuentas, filtros) {
  const f = filtros || {};
  const materialBuscado = f.material ? window.normalizarMaterial(f.material) : '';
  return (cuentas || [])
    .filter((c) => !window.esCuentaSaldoInicial(c))
    .filter((c) => dentroDeRangoReporte(c.fechaTicket, f.desde, f.hasta))
    .filter((c) => !f.proveedor || c.proveedor === f.proveedor)
    .filter((c) => !materialBuscado || window.normalizarMaterial(c.material) === materialBuscado)
    .map((c) => ({
      ticket: c.ticket,
      proveedor: c.proveedor,
      fechaTicket: c.fechaTicket,
      material: window.normalizarMaterial(c.material),
      kg: Number(c.kg) || 0,
      costo: redondearCentavosEntradas((Number(c.montoMaterial) || 0) + (Number(c.montoComision) || 0))
    }))
    .sort((a, b) => {
      if (a.fechaTicket !== b.fechaTicket) return a.fechaTicket < b.fechaTicket ? 1 : -1;
      return String(a.proveedor).localeCompare(String(b.proveedor), 'es', { sensitivity: 'base' })
        || String(a.ticket).localeCompare(String(b.ticket), 'es', { numeric: true });
    });
}
window.filtrarEntradasMaterial = filtrarEntradasMaterial;

function agruparEntradasMaterial(filas, campo) {
  const mapa = new Map();
  filas.forEach((fila) => {
    const clave = fila[campo] || '';
    const actual = mapa.get(clave) || { nombre: clave, kg: 0, costo: 0 };
    actual.kg += fila.kg;
    actual.costo += fila.costo;
    mapa.set(clave, actual);
  });
  return Array.from(mapa.values())
    .map((g) => ({ nombre: g.nombre, kg: g.kg, costo: redondearCentavosEntradas(g.costo) }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
}

function resumirEntradasMaterial(filas) {
  return {
    totalKg: filas.reduce((s, f) => s + f.kg, 0),
    totalCosto: redondearCentavosEntradas(filas.reduce((s, f) => s + f.costo, 0)),
    porMaterial: agruparEntradasMaterial(filas, 'material'),
    porProveedor: agruparEntradasMaterial(filas, 'proveedor')
  };
}
window.resumirEntradasMaterial = resumirEntradasMaterial;

function generarTXTEntradasMaterial(filas, periodo) {
  const resumen = resumirEntradasMaterial(filas);
  const lineas = [];
  lineas.push('ENTRADAS DE MATERIAL');
  lineas.push(`PERIODO: ${periodo.etiquetaPeriodo}`);
  lineas.push(`FECHA DE EMISIÓN: ${window.formatearFecha(window.obtenerFechaMexico())}`);
  lineas.push(AVISO_ENTRADAS_MATERIAL);
  lineas.push('');
  lineas.push(`TOTAL KG: ${formatearKgEntradas(resumen.totalKg)}`);
  lineas.push(`TOTAL COSTO: ${window.formatearMoneda(resumen.totalCosto)}`);
  lineas.push('');
  lineas.push('DETALLE:');
  lineas.push('  TICKET  PROVEEDOR  FECHA  MATERIAL  KG  COSTO');
  if (filas.length === 0) lineas.push('  Sin entradas en el periodo.');
  filas.forEach((f) => lineas.push(`  ${f.ticket}  ${f.proveedor}  ${window.formatearFecha(f.fechaTicket)}  ${f.material}  ${formatearKgEntradas(f.kg)}  ${window.formatearMoneda(f.costo)}`));
  lineas.push('');
  lineas.push('RESUMEN POR MATERIAL:');
  resumen.porMaterial.forEach((m) => lineas.push(`  ${m.nombre}  ${formatearKgEntradas(m.kg)} KG  ${window.formatearMoneda(m.costo)}`));
  lineas.push('');
  lineas.push('RESUMEN POR PROVEEDOR:');
  resumen.porProveedor.forEach((p) => lineas.push(`  ${p.nombre}  ${formatearKgEntradas(p.kg)} KG  ${window.formatearMoneda(p.costo)}`));
  return lineas.join('\n');
}
window.generarTXTEntradasMaterial = generarTXTEntradasMaterial;

function generarPDFEntradasMaterial(filas, periodo) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const anchoPagina = doc.internal.pageSize.getWidth();
  const resumen = resumirEntradasMaterial(filas);
  let y = 20;

  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('ENTRADAS DE MATERIAL', anchoPagina / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`PERIODO: ${periodo.etiquetaPeriodo}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`FECHA DE EMISIÓN: ${window.formatearFecha(window.obtenerFechaMexico())}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.setFontSize(9);
  doc.text(AVISO_ENTRADAS_MATERIAL, anchoPagina / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(`TOTAL KG: ${formatearKgEntradas(resumen.totalKg)}`, anchoPagina / 2, y, { align: 'center' });
  y += 7;
  doc.text(`TOTAL COSTO: ${window.formatearMoneda(resumen.totalCosto)}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  doc.autoTable({
    startY: y,
    head: [['TICKET', 'PROVEEDOR', 'FECHA', 'MATERIAL', 'KG', 'COSTO']],
    body: filas.map((f) => [f.ticket, f.proveedor, window.formatearFecha(f.fechaTicket), f.material, formatearKgEntradas(f.kg), window.formatearMoneda(f.costo)]),
    headStyles: { fillColor: [0, 29, 61] }
  });
  [['RESUMEN POR MATERIAL', 'MATERIAL', resumen.porMaterial], ['RESUMEN POR PROVEEDOR', 'PROVEEDOR', resumen.porProveedor]].forEach(([titulo, columna, grupos]) => {
    const inicio = doc.lastAutoTable.finalY + 10;
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text(titulo, 14, inicio);
    doc.autoTable({
      startY: inicio + 3,
      head: [[columna, 'KG', 'COSTO']],
      body: grupos.map((g) => [g.nombre, formatearKgEntradas(g.kg), window.formatearMoneda(g.costo)]),
      headStyles: { fillColor: [0, 29, 61] }
    });
  });
  return doc;
}
window.generarPDFEntradasMaterial = generarPDFEntradasMaterial;

function construirFilasCSVEntradasMaterial(filas) {
  return filas.map((f) => ({
    ticket: f.ticket, proveedor: f.proveedor, fechaTicket: f.fechaTicket, material: f.material, kg: f.kg, costo: f.costo
  }));
}
window.construirFilasCSVEntradasMaterial = construirFilasCSVEntradasMaterial;


// ── Reporte de Ventas (compartido: módulo Ventas y Finanzas > Reportes > Ventas) ──
// Selección: ventas con fecha dentro de desde/hasta (inclusive; vacío = sin tope) y filtros opcionales de cliente, material (por
// contenido), folio y monto, en el mismo orden que la tabla de Ventas (fecha descendente y, en empate, folio descendente). No modifica window.EVE.ventas.
function obtenerVentasReporte(desde, hasta, filtros) {
  const f = filtros || {};
  const cliente = (f.cliente || '').toLowerCase();
  const material = (f.material || '').toLowerCase();
  const folio = (f.folio || '').toUpperCase();
  const montoDesde = f.montoDesde !== '' && f.montoDesde !== undefined && f.montoDesde !== null ? Number(f.montoDesde) : null;
  const montoHasta = f.montoHasta !== '' && f.montoHasta !== undefined && f.montoHasta !== null ? Number(f.montoHasta) : null;
  return (window.EVE.ventas || [])
    .filter((v) => {
      if (cliente && !String(v.cliente).toLowerCase().includes(cliente)) return false;
      if (material && !(v.lineas || []).some((l) => String(l.material).toLowerCase().includes(material))) return false;
      if (folio && !String(v.folio || '').toUpperCase().includes(folio)) return false;
      if (!dentroDeRangoReporte(v.fecha, desde, hasta)) return false;
      // Los montos son sin IVA (subtotal de las líneas); una venta sin líneas se compara por su totalVenta guardado.
      const subtotal = window.subtotalVenta(v);
      const monto = subtotal === null ? Number(v.totalVenta) : subtotal;
      if (montoDesde !== null && monto < montoDesde) return false;
      if (montoHasta !== null && monto > montoHasta) return false;
      return true;
    })
    .sort(window.compararVentasRecientes);
}
window.obtenerVentasReporte = obtenerVentasReporte;

// Reporte de Ventas (TXT, PDF y CSV): una fila por línea de material con el desglose de CxC (construirDocsCxCDesdeVenta), subtotal por
// folio, resumen por producto y resumen por cliente. KG y PZ se totalizan por separado, nunca se suman entre sí.
// Todos los importes son sin IVA (subtotales). Una venta sin líneas no se suma: sale aparte en `sinLineas` con su totalVenta.
function redondearCentavosVentas(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function compararAlfabeticoVentas(a, b) {
  return String(a).localeCompare(String(b), 'es', { sensitivity: 'base' });
}

function textoCantidadPorUnidad(kg, pz) {
  const partes = [];
  if (kg) partes.push(`${kg.toLocaleString('es-MX')} KG`);
  if (pz) partes.push(`${pz.toLocaleString('es-MX')} PZ`);
  return partes.length > 0 ? partes.join(' / ') : '0 KG';
}

function construirReporteVentas(ventas) {
  const todas = ventas || [];
  const sinLineas = todas.filter((v) => window.subtotalVenta(v) === null)
    .map((v) => ({ folio: v.folio, cliente: v.cliente, fecha: v.fecha, totalVenta: redondearCentavosVentas(v.totalVenta) }));
  const grupos = todas.filter((v) => window.subtotalVenta(v) !== null).map((v) => ({
    folio: v.folio,
    cliente: v.cliente,
    fecha: v.fecha,
    subtotal: redondearCentavosVentas(window.subtotalVenta(v)),
    lineas: window.EVE_CXC.construirDocsCxCDesdeVenta(v, v.id, '').map((c) => ({
      material: c.material,
      cantidad: c.cantidad,
      unidad: c.unidad === 'PZ' ? 'PZ' : 'KG',
      precioUnitario: c.precioUnitario,
      total: window.subtotalLineaVenta(v.lineas[c.lineaIndex], v, c.lineaIndex)
    }))
  }));
  const porProducto = new Map();
  const porCliente = new Map();
  let totalKg = 0;
  let totalPz = 0;
  grupos.forEach((g) => {
    const cliente = porCliente.get(g.cliente) || { cliente: g.cliente, folios: new Set(), kg: 0, pz: 0, total: 0 };
    cliente.folios.add(g.folio);
    g.lineas.forEach((l) => {
      const producto = porProducto.get(l.material) || { producto: l.material, unidad: l.unidad, cantidad: 0, total: 0 };
      producto.cantidad += l.cantidad;
      producto.total += l.total;
      porProducto.set(l.material, producto);
      if (l.unidad === 'PZ') { totalPz += l.cantidad; cliente.pz += l.cantidad; } else { totalKg += l.cantidad; cliente.kg += l.cantidad; }
      cliente.total += l.total;
    });
    porCliente.set(g.cliente, cliente);
  });
  return {
    grupos,
    sinLineas,
    totalVentas: redondearCentavosVentas(grupos.reduce((suma, g) => suma + g.subtotal, 0)),
    totalKg,
    totalPz,
    porProducto: Array.from(porProducto.values())
      .map((p) => ({ ...p, total: redondearCentavosVentas(p.total), precioPromedio: p.cantidad ? window.redondearPrecio(p.total / p.cantidad) : 0 }))
      .sort((a, b) => compararAlfabeticoVentas(a.producto, b.producto)),
    porCliente: Array.from(porCliente.values())
      .map((c) => ({ cliente: c.cliente, numFolios: c.folios.size, kg: c.kg, pz: c.pz, total: redondearCentavosVentas(c.total) }))
      .sort((a, b) => compararAlfabeticoVentas(a.cliente, b.cliente))
  };
}

// El subtotal del folio solo aporta cuando el folio tiene 2 o más líneas; con una sola línea repetiría el total de esa línea.
function folioMuestraSubtotal(grupo) {
  return grupo.lineas.length >= 2;
}

function generarTXTVentas(ventas, periodo) {
  const r = construirReporteVentas(ventas);
  const lineas = [];
  lineas.push('REPORTE DE VENTAS');
  lineas.push(`REPORTE: ${periodo.etiquetaReporte}`);
  lineas.push(`PERIODO: ${periodo.etiquetaPeriodo}`);
  lineas.push(`FECHA DE EMISIÓN: ${window.formatearFecha(window.obtenerFechaMexico())}`);
  lineas.push('');
  lineas.push(`TOTAL VENTAS (SIN IVA): ${window.formatearMoneda(r.totalVentas)}`);
  lineas.push(`TOTAL KG: ${r.totalKg.toLocaleString('es-MX')}`);
  lineas.push(`TOTAL PZ: ${r.totalPz.toLocaleString('es-MX')}`);
  lineas.push('');
  lineas.push('DESGLOSE:');
  lineas.push('  FOLIO  CLIENTE  FECHA  MATERIAL  CANTIDAD  PRECIO UNITARIO  SUBTOTAL');
  if (r.grupos.length === 0) lineas.push('  Sin ventas en el periodo.');
  r.grupos.forEach((g) => {
    g.lineas.forEach((l, i) => {
      const inicio = i === 0 ? `${g.folio}  ${g.cliente}  ${window.formatearFecha(g.fecha)}` : '';
      lineas.push(`  ${inicio}  ${l.material}  ${window.formatearKg(l.cantidad, l.material)}  ${window.formatearMonedaPrecio(l.precioUnitario)}  ${window.formatearMoneda(l.total)}`);
    });
    if (folioMuestraSubtotal(g)) lineas.push(`  SUBTOTAL ${g.folio}: ${window.formatearMoneda(g.subtotal)}`);
  });
  if (r.sinLineas.length > 0) {
    lineas.push('');
    lineas.push('VENTAS SIN LÍNEAS (no incluidas en el total):');
    r.sinLineas.forEach((s) => lineas.push(`  ${s.folio}  ${s.cliente}  ${window.formatearFecha(s.fecha)}  SIN LÍNEAS  TOTALVENTA: ${window.formatearMoneda(s.totalVenta)}`));
  }
  lineas.push('');
  lineas.push('RESUMEN POR PRODUCTO:');
  r.porProducto.forEach((p) => lineas.push(`  ${p.producto}  ${window.formatearKg(p.cantidad, p.producto)}  PRECIO PROMEDIO: ${window.formatearMonedaPrecio(p.precioPromedio)}  ${window.formatearMoneda(p.total)}`));
  lineas.push('');
  lineas.push('RESUMEN POR CLIENTE:');
  r.porCliente.forEach((c) => lineas.push(`  ${c.cliente}  FOLIOS: ${c.numFolios}  ${textoCantidadPorUnidad(c.kg, c.pz)}  ${window.formatearMoneda(c.total)}`));
  return lineas.join('\n');
}

// Títulos de columna centrados (horizontal y vertical); el texto largo baja a un segundo renglón en lugar de desbordar.
const ESTILO_ENCABEZADO_PDF_VENTAS = { fillColor: [0, 29, 61], halign: 'center', valign: 'middle', overflow: 'linebreak' };

function generarPDFVentas(ventas, periodo) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const anchoPagina = doc.internal.pageSize.getWidth();
  const r = construirReporteVentas(ventas);
  let y = 20;
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text('REPORTE DE VENTAS', anchoPagina / 2, y, { align: 'center' });
  y += 10;
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`REPORTE: ${periodo.etiquetaReporte}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`PERIODO: ${periodo.etiquetaPeriodo}`, anchoPagina / 2, y, { align: 'center' });
  y += 6;
  doc.text(`FECHA DE EMISIÓN: ${window.formatearFecha(window.obtenerFechaMexico())}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(`TOTAL VENTAS (SIN IVA): ${window.formatearMoneda(r.totalVentas)}`, anchoPagina / 2, y, { align: 'center' });
  y += 7;
  doc.text(`TOTAL KG: ${r.totalKg.toLocaleString('es-MX')}`, anchoPagina / 2, y, { align: 'center' });
  y += 7;
  doc.text(`TOTAL PZ: ${r.totalPz.toLocaleString('es-MX')}`, anchoPagina / 2, y, { align: 'center' });
  y += 12;

  const cuerpo = [];
  r.grupos.forEach((g) => {
    g.lineas.forEach((l, i) => cuerpo.push([
      i === 0 ? g.folio : '', i === 0 ? g.cliente : '', i === 0 ? window.formatearFecha(g.fecha) : '',
      l.material, window.formatearKg(l.cantidad, l.material), window.formatearMonedaPrecio(l.precioUnitario), window.formatearMoneda(l.total)
    ]));
    if (folioMuestraSubtotal(g)) {
      cuerpo.push([
        { content: `SUBTOTAL ${g.folio}`, colSpan: 6, styles: { halign: 'right', fontStyle: 'bold', fillColor: [230, 230, 230] } },
        { content: window.formatearMoneda(g.subtotal), styles: { halign: 'right', fontStyle: 'bold', fillColor: [230, 230, 230] } }
      ]);
    }
  });
  // autoTable repite el encabezado en cada página (showHead: 'everyPage' por omisión) y pagina solo.
  doc.autoTable({
    startY: y,
    head: [['FOLIO', 'CLIENTE', 'FECHA', 'MATERIAL', 'CANTIDAD', 'PRECIO UNITARIO', 'SUBTOTAL']],
    body: cuerpo,
    styles: { overflow: 'linebreak' },
    headStyles: { ...ESTILO_ENCABEZADO_PDF_VENTAS },
    columnStyles: {
      0: { cellWidth: 26 }, 1: { cellWidth: 30 }, 2: { cellWidth: 22 }, 3: { cellWidth: 26 },
      4: { cellWidth: 26, halign: 'right' }, 5: { cellWidth: 24, halign: 'right' }, 6: { cellWidth: 28, halign: 'right' }
    }
  });
  if (r.sinLineas.length > 0) {
    const inicioSin = doc.lastAutoTable.finalY + 10;
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text('VENTAS SIN LÍNEAS (no incluidas en el total)', 14, inicioSin);
    doc.autoTable({
      startY: inicioSin + 3,
      head: [['FOLIO', 'CLIENTE', 'FECHA', 'MARCA', 'TOTALVENTA']],
      body: r.sinLineas.map((s) => [s.folio, s.cliente, window.formatearFecha(s.fecha), 'SIN LÍNEAS', window.formatearMoneda(s.totalVenta)]),
      styles: { overflow: 'linebreak' },
      headStyles: { ...ESTILO_ENCABEZADO_PDF_VENTAS },
      columnStyles: { 4: { halign: 'right' } }
    });
  }
  [
    ['RESUMEN POR PRODUCTO', ['PRODUCTO', 'CANTIDAD', 'PRECIO PROMEDIO', 'SUBTOTAL'], [62, 40, 40, 40],
      r.porProducto.map((p) => [p.producto, window.formatearKg(p.cantidad, p.producto), window.formatearMonedaPrecio(p.precioPromedio), window.formatearMoneda(p.total)])],
    ['RESUMEN POR CLIENTE', ['CLIENTE', 'NÚM. DE FOLIOS', 'CANTIDAD', 'SUBTOTAL'], [62, 30, 50, 40],
      r.porCliente.map((c) => [c.cliente, String(c.numFolios), textoCantidadPorUnidad(c.kg, c.pz), window.formatearMoneda(c.total)])]
  ].forEach(([titulo, encabezado, anchos, filas]) => {
    const inicio = doc.lastAutoTable.finalY + 10;
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text(titulo, 14, inicio);
    doc.autoTable({
      startY: inicio + 3,
      head: [encabezado],
      body: filas,
      styles: { overflow: 'linebreak' },
      headStyles: { ...ESTILO_ENCABEZADO_PDF_VENTAS },
      columnStyles: {
        0: { cellWidth: anchos[0] }, 1: { cellWidth: anchos[1], halign: 'right' },
        2: { cellWidth: anchos[2], halign: 'right' }, 3: { cellWidth: anchos[3], halign: 'right' }
      }
    });
  });
  return doc;
}

// CSV con las mismas secciones del reporte; la columna "seccion" las distingue (TOTALES, DESGLOSE, SUBTOTAL, SIN LINEAS, PRODUCTO, CLIENTE). Importes sin IVA.
function construirFilasCSVVentas(ventas) {
  const r = construirReporteVentas(ventas);
  const vacia = { seccion: '', folio: '', cliente: '', fecha: '', material: '', cantidad: '', unidad: '', precioUnitario: '', precioPromedio: '', total: '', folios: '', kg: '', pz: '' };
  const filas = [{ ...vacia, seccion: 'TOTALES', total: r.totalVentas, kg: r.totalKg, pz: r.totalPz }];
  r.grupos.forEach((g) => {
    g.lineas.forEach((l, i) => filas.push({
      ...vacia, seccion: 'DESGLOSE', folio: i === 0 ? g.folio : '', cliente: i === 0 ? g.cliente : '', fecha: i === 0 ? g.fecha : '',
      material: l.material, cantidad: l.cantidad, unidad: l.unidad, precioUnitario: l.precioUnitario, total: l.total
    }));
    if (folioMuestraSubtotal(g)) filas.push({ ...vacia, seccion: 'SUBTOTAL', folio: g.folio, total: g.subtotal });
  });
  r.sinLineas.forEach((s) => filas.push({ ...vacia, seccion: 'SIN LINEAS', folio: s.folio, cliente: s.cliente, fecha: s.fecha, material: 'SIN LINEAS', total: s.totalVenta }));
  r.porProducto.forEach((p) => filas.push({ ...vacia, seccion: 'PRODUCTO', material: p.producto, cantidad: p.cantidad, unidad: p.unidad, precioPromedio: window.redondearPrecio(p.precioPromedio), total: p.total }));
  r.porCliente.forEach((c) => filas.push({ ...vacia, seccion: 'CLIENTE', cliente: c.cliente, folios: c.numFolios, kg: c.kg, pz: c.pz, total: c.total }));
  return filas;
}

window.construirReporteVentas = construirReporteVentas;
window.generarTXTVentas = generarTXTVentas;
window.generarPDFVentas = generarPDFVentas;
window.construirFilasCSVVentas = construirFilasCSVVentas;

})();
