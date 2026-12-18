// ¿Dónde está el dinero? v2: EVE_ANTICIPOS.clasificarCaja y calcularDondeEstaElDinero (funciones puras), sobre los movimientos reales del
// Flujo (EVE_FLUJO.construirMovimientosFlujo), y la pantalla (cuatro renglones, Ver detalle, efectivo / bancos, nota de negativo,
// comprobación con el neto del Flujo y TXT).
// Casos:
//  - clasificarCaja: solo transferencia (transf, SPEI, mayúsculas y acentos) es bancos; lo demás, vacío o sin campo, efectivo.
//  - caso de referencia: cobro 100,000 (60,000 efectivo + 40,000 transferencia), material 70,000 (50,000 + 20,000), gastos 20,000 (4,000 +
//    16,000): disponible 10,000 = 6,000 efectivo + 4,000 bancos; igual al neto del Flujo.
//  - sin campo de forma de pago: cuenta como efectivo.
//  - efectivo negativo: nota «Posible retiro o depósito…».
//  - revertidos fuera, sin IVA, saldo inicial fuera, otros movimientos manuales y Uso de anticipo informativo que no suma.
//  - pantalla y TXT.
// v3 (dinero al inicio y forma de pago heredada):
//  - caso real semana 14 a 20/12: acumulado previo 988,899.64 + cobrado 945,000 − material 217,268 − gastos 481,600 + otros 607,691
//    = disponible 1,842,722.64; resultado del periodo 853,823.00; coincide con el acumulado del Flujo al 20/12/2026.
//  - desde antes del arranque del Flujo: inicio 0.
//  - cobro agrupado con forma Transferencia: la línea «Cobro - CLIENTE» hereda la forma y cae en bancos; un grupo con formas distintas
//    se reparte por caja según cada cobro.
//  - movimiento manual con forma Transferencia: se guarda en formaPago (Efectivo por defecto), cae en bancos; selector en alta y edición,
//    historial y Vista para captura del Flujo.
// Uso: node scripts/verificar-donde-esta-dinero-v2.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..');
const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const igual = (real, esperado, m) => { if (JSON.stringify(real) !== JSON.stringify(esperado)) throw new Error(`${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`); };
const afirmar = (c, m) => { if (!c) throw new Error(m); };

function motor() {
  const sb = {
    console: { log() {}, warn() {}, error() {} }, Intl, Date, Map, Set, Math, Number, String, Array, Object, JSON, Promise, RegExp, Error, setTimeout,
    navigator: { onLine: true }, document: { addEventListener() {}, getElementById: () => null, createElement: () => ({}) },
    firebase: { initializeApp() {}, firestore: () => ({ enablePersistence: () => Promise.resolve() }) }
  };
  sb.window = sb;
  sb.EVE_MODULES = {};
  sb.EVE = {};
  vm.createContext(sb);
  for (const f of ['config.js', 'utils.js', 'anticipos-proveedor.js', 'cobros-agrupados.js', 'flujo.js']) vm.runInContext(fs.readFileSync(path.join(RAIZ, 'js', f), 'utf8'), sb, { filename: f });
  return sb.window;
}

const D = '2026-12-15';
// Escenario de referencia de la tarea.
function referencia() {
  return {
    cobros: [
      { id: 'c1', cliente: 'ACME', pagado: 60000, iva: 0, fecha: D, referencia: 'Efectivo', grupoPagoId: 'gc1', origen: 'cxc_cobro_general', fechaRegistro: `${D}T10:00:00Z` },
      { id: 'c2', cliente: 'ACME', pagado: 40000, iva: 0, fecha: D, referencia: 'Transferencia', grupoPagoId: 'gc2', origen: 'cxc_cobro_general', fechaRegistro: `${D}T11:00:00Z` }
    ],
    pagos: [
      { id: 'p1', proveedor: 'PEDRO', ticket: '1', pagado: 50000, iva: 0, fecha: D, origen: 'recibo_pendiente', grupoPagoId: 'gp1' },
      { id: 'p2', proveedor: 'PEDRO', ticket: '2', pagado: 20000, iva: 0, fecha: D, origen: 'recibo_pendiente', grupoPagoId: 'gp2' }
    ],
    recibosPago: [
      { id: 'r1', proveedor: 'PEDRO', grupoPagoId: 'gp1', formaPago: 'efectivo', fecha: D },
      { id: 'r2', proveedor: 'PEDRO', grupoPagoId: 'gp2', formaPago: 'transferencia', fecha: D }
    ],
    gastos: [
      { id: 'g1', concepto: 'Diésel', beneficiario: 'GASOLINERA', montoBase: 4000, iva: 0, fecha: D, formaPago: 'Efectivo' },
      { id: 'g2', concepto: 'Renta', beneficiario: 'ARRENDADOR', montoBase: 16000, iva: 0, fecha: D, formaPago: 'Transferencia' }
    ],
    movimientosManuales: []
  };
}
function calcular(w, datos, desde, hasta) {
  const movimientos = w.EVE_FLUJO.construirMovimientosFlujo(datos);
  const r = w.EVE_ANTICIPOS.calcularDondeEstaElDinero(desde, hasta, { movimientosFlujo: movimientos, recibos: datos.recibosPago, pagos: datos.pagos, proveedores: datos.proveedores });
  r.flujo = w.EVE_ANTICIPOS.compararDisponibleConFlujo(r.disponible.total, w.EVE_FLUJO.calcularAcumuladoAlCierre(movimientos, hasta), hasta);
  return r;
}
const tres = (b) => [b.total, b.efectivo, b.bancos];

caso('clasificarCaja: solo transferencia (transf, SPEI, mayúsculas, acentos) es bancos; lo demás o sin campo, efectivo', () => {
  const w = motor();
  const c = (r) => w.EVE_ANTICIPOS.clasificarCaja(r);
  igual(['Transferencia', 'TRANSFERENCIA', 'Transferencia empresa', 'SPEI', 'pago spei', 'transferéncia'].map((f) => c({ formaPago: f })), Array(6).fill('bancos'), 'variantes de transferencia');
  igual(['transf', 'Transf. BBVA', 'Transferencia terceros'].map((f) => c({ formaPago: f })), Array(3).fill('efectivo'), 'desde el 18/12/2026: transf a secas y terceros son efectivo');
  igual(['Efectivo', 'Cheque', 'Depósito', 'Otro', '', '   '].map((f) => c({ formaPago: f })), Array(6).fill('efectivo'), 'otros valores');
  igual([c({}), c(null), c(undefined), c({ referencia: 'Transferencia' }), c({ referencia: 'Efectivo' })], ['efectivo', 'efectivo', 'efectivo', 'bancos', 'efectivo'], 'sin campo y referencia de CxC');
});

caso('Referencia: cobro 100,000 (60/40), material 70,000 (50/20), gastos 20,000 (4/16) → disponible 10,000 = 6,000 efectivo + 4,000 bancos', () => {
  const r = calcular(motor(), referencia(), '2026-12-14', '2026-12-20');
  igual(tres(r.cobrado), [100000, 60000, 40000], 'cobrado');
  igual(tres(r.material), [70000, 50000, 20000], 'material');
  igual(tres(r.gastos), [20000, 4000, 16000], 'gastos');
  igual(tres(r.otros), [0, 0, 0], 'otros');
  igual([r.disponible.total, r.disponible.efectivo, r.disponible.bancos, r.disponible.hayNegativo], [10000, 6000, 4000, false], 'disponible');
  igual(tres(r.inicio), [0, 0, 0], 'sin movimientos antes del periodo: inicio 0');
  igual(tres(r.resultadoPeriodo), [10000, 6000, 4000], 'resultado del periodo');
  igual([r.flujo.cuadra, r.flujo.acumuladoFlujo], [true, 10000], 'coincide con el acumulado del Flujo al cierre');
  igual(r.cobrado.detalle.map((c) => [c.fecha, c.cliente, c.importe]), [[D, 'ACME', 60000], [D, 'ACME', 40000]], 'detalle de cobros por grupoPagoId');
  igual(r.material.detalle.map((p) => [p.proveedor, p.pagoTickets, p.quedoAnticipo, p.dineroEntregado]), [['PEDRO', 70000, 0, 70000]], 'detalle por proveedor');
  igual(r.gastos.detalle.map((g) => [g.concepto, g.beneficiario, g.importe]), [['Diésel', 'GASOLINERA', 4000], ['Renta', 'ARRENDADOR', 16000]], 'detalle de gastos');
});

caso('Sin campo de forma de pago: cobros, pagos sin recibo y gastos viejos cuentan como efectivo', () => {
  const d = referencia();
  d.cobros.forEach((c) => { delete c.referencia; });
  d.recibosPago = [];
  d.gastos.forEach((g) => { delete g.formaPago; });
  const r = calcular(motor(), d, '2026-12-14', '2026-12-20');
  igual([tres(r.cobrado), tres(r.material), tres(r.gastos), tres(r.disponible)], [[100000, 100000, 0], [70000, 70000, 0], [20000, 20000, 0], [10000, 10000, 0]], 'todo en efectivo');
});

caso('Efectivo negativo: el disponible marca hayNegativo (la pantalla muestra la nota)', () => {
  const d = referencia();
  d.cobros[0].referencia = 'Transferencia'; // todo el cobro entra al banco
  const r = calcular(motor(), d, '2026-12-14', '2026-12-20');
  igual([r.disponible.total, r.disponible.efectivo, r.disponible.bancos, r.disponible.hayNegativo], [10000, -54000, 64000, true], 'efectivo negativo');
});

caso('Revertidos fuera, sin IVA, con anticipo, uso de anticipo informativo, otros manuales y sin saldo inicial; cuadra con el Flujo', () => {
  const d = referencia();
  d.cobros.push({ id: 'c3', cliente: 'ACME', pagado: 999, fecha: D, referencia: 'Efectivo', revertido: true });
  d.cobros.push({ id: 'c4', cliente: 'BETA', pagado: 11600, iva: 1600, fecha: D, referencia: 'SPEI', grupoPagoId: 'gc4', origen: 'cxc_cobro_general' });
  d.pagos.push({ id: 'p3', proveedor: 'PEDRO', ticket: '3', pagado: 500, fecha: D, origen: 'recibo_pendiente', grupoPagoId: 'gp3', revertido: true });
  d.pagos.push({ id: 'p4', proveedor: 'LUIS', ticket: '4', pagado: 1160, iva: 160, fecha: D, origen: 'recibo_pendiente', grupoPagoId: 'gp4' });
  d.pagos.push({ id: 'p5', proveedor: 'LUIS', ticket: '', pagado: 300, fecha: D, origen: 'anticipo', grupoPagoId: 'gp4' });
  d.recibosPago.push({ id: 'r4', proveedor: 'LUIS', grupoPagoId: 'gp4', formaPago: 'efectivo', fecha: D, totalPago: 1160, anticipo: 300, tickets: [{ ticket: '4', monto: 1160 }] });
  d.proveedores = [{ id: 'LUIS', nombre: 'LUIS', saldoAFavor: [{ monto: 300, fecha: D, grupoPagoId: 'gp4' }, { monto: -200, fecha: D, grupoPagoId: 'gx', motivo: 'Aplicado' }] }];
  d.gastos.push({ id: 'g3', concepto: 'Papelería', montoBase: 100, iva: 16, fecha: D, formaPago: 'Cheque' });
  d.movimientosManuales = [
    { id: 'm0', tipo: 'Saldo inicial', importe: 50000, fecha: D },
    { id: 'm1', tipo: 'Aportación o préstamo', importe: 2500, fecha: D, concepto: 'Socio' },
    { id: 'm2', tipo: 'Otra salida', importe: 500, fecha: D, concepto: 'Ajuste' }
  ];
  const r = calcular(motor(), d, '2026-12-14', '2026-12-20');
  igual(tres(r.cobrado), [110000, 60000, 50000], 'cobrado sin IVA y sin el revertido');
  igual(tres(r.material), [71300, 51300, 20000], 'material: tickets sin IVA + anticipo; sin el revertido');
  const luis = r.material.detalle.find((p) => p.proveedor === 'LUIS');
  igual([luis.pagoTickets, luis.quedoAnticipo, luis.dineroEntregado, luis.usoAnticipo], [1000, 300, 1300, 200], 'LUIS: Dinero entregado = tickets + anticipo; uso informativo');
  igual(r.material.usoAnticipo, 200, 'Uso de anticipo total (no suma)');
  igual(tres(r.gastos), [20100, 4100, 16000], 'gastos sin IVA; cheque = efectivo');
  igual(tres(r.otros), [2000, 2000, 0], 'otros manuales sin el saldo inicial');
  igual(tres(r.inicio), [50000, 50000, 0], 'el saldo inicial capturado dentro del periodo va al dinero al inicio');
  igual(tres(r.resultadoPeriodo), [20600, 6600, 14000], 'resultado: efectivo 60,000 − 51,300 − 4,100 + 2,000; bancos 50,000 − 20,000 − 16,000');
  igual(tres(r.disponible), [70600, 56600, 14000], 'disponible = inicio + resultado');
  igual([r.flujo.cuadra, r.flujo.diferencia], [true, 0], 'igual al acumulado del Flujo al cierre');
});

caso('Forma de pago en la captura: Gastos (alta, edición, Vista para captura) y Pagos (manual, Vista para captura); Efectivo por defecto', async (browser) => {
  const fuente = (f) => fs.readFileSync(path.join(RAIZ, 'js', f), 'utf8');
  const gastos = fuente('gastos.js');
  const pagos = fuente('pagos.js');
  afirmar(gastos.includes('id="ga-forma-pago"') && gastos.includes('id="gae-forma-pago"'), 'selectores de Gastos (alta y edición)');
  afirmar(pagos.includes('id="pg-forma-pago"'), 'selector del pago manual');
  afirmar(/COLUMNAS_CAPTURA_GASTOS = \[[\s\S]*?clave: 'formaPago', etiqueta: 'Forma de pago'[\s\S]*?\];/.test(gastos), 'columna en la Vista para captura de Gastos');
  afirmar(/COLUMNAS_CAPTURA_PAGOS = \[[\s\S]*?clave: 'formaPago', etiqueta: 'Forma de pago'[\s\S]*?\];/.test(pagos), 'columna en la Vista para captura de Pagos');
  igual(motor().EVE_ANTICIPOS.FORMAS_PAGO, ['Efectivo', 'Transferencia empresa', 'Transferencia terceros', 'Cheque', 'Depósito', 'Otro'], 'opciones');
  const page = await browser.newPage();
  await page.setContent('<div id="toast-container"></div><div id="main-content"></div>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; } };
    window.EVE_MODULES = {};
  });
  for (const s of ['js/config.js', 'js/utils.js', 'js/anticipos-proveedor.js', 'js/gastos.js']) await page.addScriptTag({ path: path.join(RAIZ, s) });
  const r = await page.evaluate(() => {
    const base = { fecha: '2026-12-15', montoBase: 100, iva: 0, tipoGasto: 'operacion', concepto: 'x' };
    const g = window.EVE_GASTOS.construirGastoDesdeFormulario;
    return [g(base).formaPago, g({ ...base, formaPago: '' }).formaPago, g({ ...base, formaPago: 'Transferencia' }).formaPago];
  });
  igual(r, ['Efectivo', 'Efectivo', 'Transferencia'], 'el gasto guarda formaPago (Efectivo por defecto)');
  await page.close();
});

// ── v3: dinero al inicio del periodo y forma de pago heredada ─────────────────────────────────────────────────────────────
// Caso real de la semana 14 a 20/12/2026. Antes del periodo: saldo inicial 500,000 (01/09, efectivo), cobro 600,000 por transferencia
// (02/12) y gasto 111,100.36 en efectivo (05/12) → acumulado del Flujo al 13/12 = 988,899.64 (388,899.64 efectivo + 600,000 bancos).
// En el periodo: HUEVO SAN JUAN cobro agrupado 945,000 (dos folios, mismo grupoPagoId, Transferencia), material 217,268 (efectivo),
// gastos 481,600 (efectivo) y aportación manual 607,691 (Transferencia).
function casoReal() {
  return {
    cobros: [
      { id: 'a1', cliente: 'CLIENTE PREVIO', pagado: 600000, iva: 0, fecha: '2026-12-02', referencia: 'Transferencia', grupoPagoId: 'ga1', origen: 'cxc_cobro_general', fechaRegistro: '2026-12-02T10:00:00Z' },
      { id: 'h1', cliente: 'HUEVO SAN JUAN', folio: 'V-2026-101', pagado: 545000, iva: 0, fecha: '2026-12-15', referencia: 'Transferencia', grupoPagoId: 'gh', origen: 'cxc_cobro_general', fechaRegistro: '2026-12-15T10:00:00Z' },
      { id: 'h2', cliente: 'HUEVO SAN JUAN', folio: 'V-2026-102', pagado: 400000, iva: 0, fecha: '2026-12-15', referencia: 'Transferencia', grupoPagoId: 'gh', origen: 'cxc_cobro_general', fechaRegistro: '2026-12-15T10:00:01Z' }
    ],
    pagos: [{ id: 'p1', proveedor: 'PEDRO', ticket: '1', pagado: 217268, iva: 0, fecha: '2026-12-16', origen: 'recibo_pendiente', grupoPagoId: 'gp1' }],
    recibosPago: [{ id: 'r1', proveedor: 'PEDRO', grupoPagoId: 'gp1', formaPago: 'efectivo', fecha: '2026-12-16' }],
    gastos: [
      { id: 'g0', concepto: 'Nómina noviembre', montoBase: 111100.36, iva: 0, fecha: '2026-12-05', formaPago: 'Efectivo' },
      { id: 'g1', concepto: 'Nómina', montoBase: 481600, iva: 0, fecha: '2026-12-18', formaPago: 'Efectivo' }
    ],
    movimientosManuales: [
      { id: 'm0', tipo: 'Saldo inicial', importe: 500000, fecha: '2026-09-01' },
      { id: 'm1', tipo: 'Aportación o préstamo', importe: 607691, fecha: '2026-12-17', concepto: 'Aportación socio', formaPago: 'Transferencia' }
    ]
  };
}

caso('Caso real 14 a 20/12: inicio 988,899.64 + 945,000 − 217,268 − 481,600 + 607,691 = disponible 1,842,722.64; resultado 853,823.00; cuadra', () => {
  const w = motor();
  const r = calcular(w, casoReal(), '2026-12-14', '2026-12-20');
  igual(r.fechaInicio, '2026-12-13', 'el inicio es al día anterior');
  igual(tres(r.inicio), [988899.64, 388899.64, 600000], 'inicio = acumulado del Flujo al 13/12, por caja');
  igual(tres(r.cobrado), [945000, 0, 945000], 'cobro agrupado de HUEVO SAN JUAN por transferencia: bancos');
  igual(tres(r.material), [217268, 217268, 0], 'material');
  igual(tres(r.gastos), [481600, 481600, 0], 'gastos');
  igual(tres(r.otros), [607691, 0, 607691], 'aportación manual por transferencia: bancos');
  igual(r.resultadoPeriodo.total, 853823, 'resultado del periodo');
  igual(tres(r.disponible), [1842722.64, -309968.36, 2152691], 'disponible = inicio + resultado, por caja');
  const movs = w.EVE_FLUJO.construirMovimientosFlujo(casoReal());
  igual(w.EVE_FLUJO.calcularAcumuladoAlCierre(movs, '2026-12-13'), 988899.64, 'el inicio es el acumulado que muestra el Flujo al 13/12');
  igual([r.flujo.cuadra, r.flujo.acumuladoFlujo, r.flujo.diferencia, r.flujo.fechaCierre], [true, 1842722.64, 0, '2026-12-20'], 'coincide con el acumulado del Flujo al cierre');
  igual(r.cobrado.detalle.map((c) => [c.cliente, c.importe, c.formaPago]), [['HUEVO SAN JUAN', 945000, 'Transferencia']], 'detalle del cobro agrupado');
});

caso('Desde antes del arranque del Flujo (01/09/2026): inicio 0; el saldo inicial del 01/09 cae dentro del periodo y va al inicio', () => {
  const w = motor();
  const antes = calcular(w, casoReal(), '2026-08-01', '2026-08-31');
  igual([tres(antes.inicio), tres(antes.disponible), antes.flujo.cuadra], [[0, 0, 0], [0, 0, 0], true], 'periodo anterior al Flujo');
  const r = calcular(w, casoReal(), '2026-08-25', '2026-12-13');
  igual(tres(r.inicio), [500000, 500000, 0], 'sin acumulado previo; solo el saldo inicial capturado en el periodo');
  igual([r.disponible.total, r.flujo.cuadra], [988899.64, true], 'cuadra con el acumulado al 13/12');
});

caso('Cobro agrupado: la línea «Cobro - CLIENTE» hereda la forma (Transferencia → bancos); con formas distintas se reparte por cobro', () => {
  const w = motor();
  const d = casoReal();
  const agrupadas = w.EVE_FLUJO.agruparMovimientosFlujoPorRecibo(w.EVE_FLUJO.construirMovimientosFlujo(d));
  const linea = agrupadas.find((m) => m.origen === 'cobro_agrupado');
  igual([linea.concepto, linea.entrada, linea.formaPago, w.EVE_ANTICIPOS.clasificarCaja(linea)], ['Cobro - HUEVO SAN JUAN', 945000, 'Transferencia', 'bancos'], 'línea agrupada con su forma');
  // Con las líneas agrupadas del Flujo, el cálculo da lo mismo que con los movimientos sueltos.
  const r = w.EVE_ANTICIPOS.calcularDondeEstaElDinero('2026-12-14', '2026-12-20', { movimientosFlujo: agrupadas });
  igual([tres(r.cobrado), tres(r.inicio), r.disponible.total], [[945000, 0, 945000], [988899.64, 388899.64, 600000], 1842722.64], 'mismo resultado desde líneas agrupadas');
  // Formas distintas en un mismo grupo.
  d.cobros[2].referencia = 'Efectivo';
  const mixtas = w.EVE_FLUJO.agruparMovimientosFlujoPorRecibo(w.EVE_FLUJO.construirMovimientosFlujo(d));
  const mixta = mixtas.find((m) => m.origen === 'cobro_agrupado');
  igual(mixta.formaPago, 'Transferencia + Efectivo', 'forma de la línea con formas distintas');
  const rm = w.EVE_ANTICIPOS.calcularDondeEstaElDinero('2026-12-14', '2026-12-20', { movimientosFlujo: mixtas });
  igual(tres(rm.cobrado), [945000, 400000, 545000], 'el importe se separa por caja según cada cobro');
});

caso('Movimiento manual con forma Transferencia: se guarda en formaPago (Efectivo por defecto) y cae en bancos', () => {
  const w = motor();
  const base = { fecha: '2026-12-17', tipo: 'Aportación o préstamo', importe: '607691', concepto: 'Socio' };
  const construir = w.EVE_FLUJO.construirMovimientoManualDesdeFormulario;
  igual([construir(base).formaPago, construir({ ...base, formaPago: '' }).formaPago, construir({ ...base, formaPago: 'Transferencia' }).formaPago],
    ['Efectivo', 'Efectivo', 'Transferencia'], 'formaPago guardado');
  const r = calcular(w, { cobros: [], pagos: [], gastos: [], movimientosManuales: [{ id: 'x', ...construir({ ...base, formaPago: 'Transferencia' }) }] }, '2026-12-14', '2026-12-20');
  igual([tres(r.otros), r.otros.detalle[0].formaPago], [[607691, 0, 607691], 'Transferencia'], 'aportación en bancos');
  const viejo = calcular(w, { cobros: [], pagos: [], gastos: [], movimientosManuales: [{ id: 'y', ...base, importe: 100 }] }, '2026-12-14', '2026-12-20');
  igual(tres(viejo.otros), [100, 100, 0], 'registro viejo sin el campo: efectivo (no se migra)');
});

caso('Flujo: selector Forma de pago en alta y edición (Efectivo por defecto), historial y Vista para captura', async (browser) => {
  const fuente = fs.readFileSync(path.join(RAIZ, 'js', 'flujo.js'), 'utf8');
  afirmar(/COLUMNAS_CAPTURA_FLUJO = \[[\s\S]*?clave: 'formaPago', etiqueta: 'Forma de pago'[\s\S]*?\];/.test(fuente), 'columna en la Vista para captura del Flujo');
  afirmar((fuente.match(/formaPago: (anterior|registro)\.formaPago/g) || []).length === 2, 'historial de edición y eliminación con formaPago');
  const page = await browser.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.setContent('<div id="toast-container"></div><div id="main-content"></div>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; } };
    window.EVE_MODULES = {};
  });
  for (const s of ['js/config.js', 'js/utils.js', 'js/permisos.js', 'js/vista-captura.js', 'js/ordenar-tabla.js', 'js/reportes.js', 'js/anticipos-proveedor.js', 'js/cobros-agrupados.js', 'js/flujo.js']) {
    await page.addScriptTag({ path: path.join(RAIZ, s) });
  }
  const r = await page.evaluate(async () => {
    window.obtenerFechaMexico = () => '2026-12-17';
    window.puedeEscribir = () => true;
    window.puedeLeer = () => true;
    window.showSuccess = () => {};
    window.showError = (m) => { window.__error = m; };
    window.protegerContraDobleRegistro = async (clave, accion) => accion();
    window.__guardados = [];
    window.__actualizados = [];
    window.__historial = [];
    window.guardarDato = async (col, doc) => { window.__guardados.push(doc); return 'nuevo1'; };
    window.actualizarDato = async (col, id, doc) => { window.__actualizados.push(doc); };
    window.EVE_HISTORIAL = { registrar: (h) => window.__historial.push(h) };
    window.EVE = { currentUser: { username: 'prueba' }, cobros: [], registrosPagos: [], gastos: [], cuentasPorCobrar: [], ventas: [],
      flujoMovimientos: [{ id: 'v1', fecha: '2026-12-17', tipo: 'Otra entrada', importe: 50, concepto: 'viejo' }] };
    const modulo = window.EVE_MODULES.flujo;
    if (!modulo) return { error: 'sin módulo flujo' };
    modulo.render(document.getElementById('main-content'));
    const opciones = Array.from(document.querySelectorAll('#fl-forma-pago option')).map((o) => o.value);
    const porDefecto = document.getElementById('fl-forma-pago').value;
    document.getElementById('fl-tipo').value = 'Aportación o préstamo';
    document.getElementById('fl-importe').value = '607691';
    document.getElementById('fl-forma-pago').value = 'Transferencia empresa';
    document.getElementById('flujo-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await new Promise((res) => setTimeout(res, 50));
    const boton = Array.from(document.querySelectorAll('#flujo-tabla button')).find((b) => b.textContent === 'Editar');
    return { opciones, porDefecto, guardado: window.__guardados[0] && window.__guardados[0].formaPago, hayEditar: !!boton, error: window.__error || '' };
  });
  igual(r.error || '', '', 'sin errores al guardar');
  igual(r.opciones, ['Efectivo', 'Transferencia empresa', 'Transferencia terceros', 'Cheque', 'Depósito', 'Otro'], 'mismas opciones que Gastos');
  igual([r.porDefecto, r.guardado], ['Efectivo', 'Transferencia empresa'], 'Efectivo por defecto y se guarda la forma elegida');
  const edicion = await page.evaluate(async () => {
    const registro = window.EVE.flujoMovimientos.find((m) => m.id === 'v1');
    // Edición de un registro viejo sin el campo: el selector muestra Efectivo; se cambia a Transferencia.
    const btn = Array.from(document.querySelectorAll('#flujo-tabla button')).find((b) => b.textContent === 'Editar');
    if (btn) btn.click();
    const mostrado = document.getElementById('fle-forma-pago') ? document.getElementById('fle-forma-pago').value : null;
    document.getElementById('fle-forma-pago').value = 'Transferencia empresa';
    document.getElementById('flujo-edit-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await new Promise((res) => setTimeout(res, 50));
    const h = window.__historial[0] || {};
    return { mostrado, actualizado: window.__actualizados[0] && window.__actualizados[0].formaPago, antes: h.valorAnterior && h.valorAnterior.formaPago, despues: h.valorNuevo && h.valorNuevo.formaPago, registro: !!registro };
  });
  igual([edicion.mostrado, edicion.actualizado, edicion.antes, edicion.despues], ['Efectivo', 'Transferencia empresa', '', 'Transferencia empresa'], 'edición: selector, guardado e historial');
  igual(errores, [], 'errores de JS');
  await page.close();
});

caso('Fuera del periodo no cuenta', () => {
  const r = calcular(motor(), referencia(), '2026-12-07', '2026-12-13');
  igual([r.cobrado.total, r.material.total, r.gastos.total, r.disponible.total], [0, 0, 0, 0], 'semana sin movimientos');
});

caso('Pantalla: cuatro renglones con Ver detalle, efectivo y bancos, nota de negativo, comprobación con Flujo y TXT', async (browser) => {
  const page = await browser.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.setContent('<div id="toast-container"></div><div id="main-content"></div>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; } };
    window.EVE_MODULES = {};
  });
  for (const s of ['js/config.js', 'js/utils.js', 'js/vista-captura.js', 'js/ordenar-tabla.js', 'js/anticipos-proveedor.js', 'js/cobros-agrupados.js', 'js/flujo.js', 'js/donde-esta-dinero.js']) {
    await page.addScriptTag({ path: path.join(RAIZ, s) });
  }
  const d = referencia();
  d.cobros[0].referencia = 'Transferencia';
  await page.evaluate((d) => {
    window.obtenerFechaMexico = () => '2026-12-17';
    window.showError = (m) => { throw new Error(m); };
    window.__txt = null;
    window.descargarArchivo = (blob, nombre) => { window.__txt = nombre; };
    window.EVE = { registrosPagos: d.pagos, proveedores: [], cobros: d.cobros, gastos: d.gastos, flujoMovimientos: [], cuentasPorCobrar: [], ventas: [] };
    window.db = { collection: () => ({ get: () => Promise.resolve({ docs: d.recibosPago.map((r) => ({ id: r.id, data: () => r })) }) }) };
    window.EVE_MODULES.dondeDinero.render(document.getElementById('main-content'));
  }, d);
  await page.waitForSelector('.ded-vista');
  igual(await page.$$eval('.ded-renglon-titulo', (e) => e.map((x) => x.textContent)), ['Dinero al inicio del periodo', 'Se cobró', 'Se pagó material', 'Se pagaron gastos', 'Dinero disponible al 20/12/2026'], 'renglones (sin Otros movimientos en cero)');
  igual(await page.$$eval('.ded-renglon-signo', (e) => e.map((x) => x.textContent)), ['+', '−', '−', '='], 'signos');
  igual(await page.$eval('.ded-renglon-inicio', (e) => e.textContent.includes('al 13/12/2026')), true, 'fecha del día anterior en el inicio');
  igual(await page.$$eval('.ded-renglon-monto', (e) => e.map((x) => x.textContent)), ['$0.00', '$100,000.00', '$70,000.00', '$20,000.00', '$10,000.00'], 'montos');
  igual(await page.$eval('.ded-resultado-periodo', (e) => e.textContent), 'Resultado del periodo: $10,000.00', 'resultado del periodo en texto chico');
  igual(await page.$$eval('.ded-cajas span', (e) => e.map((x) => x.textContent)), ['Efectivo: -$54,000.00', 'Bancos: $64,000.00'], 'efectivo y bancos');
  igual(await page.$eval('.ded-nota-negativo', (e) => e.textContent), 'Posible retiro o depósito entre caja y banco no registrado.', 'nota de negativo');
  afirmar((await page.$eval('.ded-comprobacion-neto', (e) => e.textContent)).includes('Coincide con el acumulado del Flujo de efectivo al 20/12/2026'), 'comprobación con el acumulado del Flujo');
  await page.click('.ded-renglon-inicio .ded-ver-detalle');
  igual(await page.$$eval('.ded-tabla-inicio tbody tr', (f) => f.map((tr) => tr.cells[0].textContent)), ['Efectivo', 'Bancos'], 'Ver detalle del inicio: efectivo y bancos');
  await page.click('.ded-renglon-disponible .ded-ver-detalle');
  igual(await page.$eval('.ded-tabla-disponible tbody tr', (tr) => tr.cells[0].textContent), 'Dinero al inicio del periodo', 'la tabla del disponible incluye el inicio');
  igual(await page.$eval('#ded-periodo', (s) => s.value), 'semana', 'Esta semana por defecto');
  igual(await page.$eval('.ded-detalle-gastos', (e) => e.style.display), 'none', 'detalle cerrado');
  await page.click('.ded-renglon-gastos .ded-ver-detalle');
  igual(await page.$$eval('.ded-tabla-gastos tbody tr', (f) => f.map((tr) => tr.cells[1].textContent)), ['Diésel', 'Renta'], 'detalle de gastos al abrir');
  igual(await page.$eval('.ded-renglon-gastos .ded-ver-detalle', (b) => b.textContent), 'Ocultar detalle', 'botón');
  afirmar((await page.$eval('.ded-detalle-material', (e) => e.textContent)).includes('Uso de anticipo (sin dinero nuevo)'), 'vocabulario en material');
  afirmar(await page.$('.ded-detalle-material .ded-vivos'), 'anticipos vivos dentro del detalle de material');
  const txt = await page.evaluate(() => window.EVE_DONDE_DINERO.generarTXT(window.EVE_DONDE_DINERO.calcularReporte(
    [{ id: 'r1', proveedor: 'PEDRO', grupoPagoId: 'gp1', formaPago: 'efectivo', fecha: '2026-12-15' }, { id: 'r2', proveedor: 'PEDRO', grupoPagoId: 'gp2', formaPago: 'transferencia', fecha: '2026-12-15' }],
    { periodo: 'semana', desde: '', hasta: '' }, '2026-12-17')));
  afirmar(txt.includes('Dinero al inicio del periodo (al 13/12/2026): $0.00') && txt.includes('= Dinero disponible al 20/12/2026: $10,000.00  (efectivo -$54,000.00 · bancos $64,000.00)')
    && txt.includes('Resultado del periodo: $10,000.00') && txt.includes('Posible retiro') && txt.includes('acumulado del Flujo de efectivo al 20/12/2026'), `TXT: ${txt.slice(0, 400)}`);
  igual(errores, [], 'errores de JS');
  await page.close();
});

(async () => {
  let fallos = 0;
  let browser = null;
  for (const { nombre, fn } of casos) {
    try {
      if (fn.length > 0 && !browser) browser = await chromium.launch();
      await fn(browser);
      console.log(`OK   ${nombre}`);
    } catch (e) { fallos += 1; console.log(`FALLA ${nombre}\n     ${e.message.split('\n')[0]}`); }
  }
  if (browser) await browser.close();
  console.log(`\n${casos.length - fallos}/${casos.length} casos correctos`);
  process.exit(fallos ? 1 : 0);
})();
