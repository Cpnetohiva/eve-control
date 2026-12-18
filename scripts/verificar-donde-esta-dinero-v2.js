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
  const enRango = movimientos.filter((m) => m.fecha >= desde && m.fecha <= hasta);
  r.flujo = w.EVE_ANTICIPOS.compararDisponibleConFlujo(r.disponible.total, w.EVE_FLUJO.calcularTotalesFlujo(enRango).neto);
  return r;
}
const tres = (b) => [b.total, b.efectivo, b.bancos];

caso('clasificarCaja: solo transferencia (transf, SPEI, mayúsculas, acentos) es bancos; lo demás o sin campo, efectivo', () => {
  const w = motor();
  const c = (r) => w.EVE_ANTICIPOS.clasificarCaja(r);
  igual(['Transferencia', 'TRANSFERENCIA', 'transf', 'Transf. BBVA', 'SPEI', 'pago spei', 'transferéncia'].map((f) => c({ formaPago: f })), Array(7).fill('bancos'), 'variantes de transferencia');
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
  igual([r.flujo.cuadra, r.flujo.netoFlujo], [true, 10000], 'coincide con el neto del Flujo');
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
  igual(tres(r.disponible), [20600, 6600, 14000], 'disponible: efectivo 60,000 − 51,300 − 4,100 + 2,000; bancos 50,000 − 20,000 − 16,000');
  igual([r.flujo.cuadra, r.flujo.diferencia], [true, 0], 'igual al neto del Flujo');
});

caso('Forma de pago en la captura: Gastos (alta, edición, Vista para captura) y Pagos (manual, Vista para captura); Efectivo por defecto', async (browser) => {
  const fuente = (f) => fs.readFileSync(path.join(RAIZ, 'js', f), 'utf8');
  const gastos = fuente('gastos.js');
  const pagos = fuente('pagos.js');
  afirmar(gastos.includes('id="ga-forma-pago"') && gastos.includes('id="gae-forma-pago"'), 'selectores de Gastos (alta y edición)');
  afirmar(pagos.includes('id="pg-forma-pago"'), 'selector del pago manual');
  afirmar(/COLUMNAS_CAPTURA_GASTOS = \[[\s\S]*?clave: 'formaPago', etiqueta: 'Forma de pago'[\s\S]*?\];/.test(gastos), 'columna en la Vista para captura de Gastos');
  afirmar(/COLUMNAS_CAPTURA_PAGOS = \[[\s\S]*?clave: 'formaPago', etiqueta: 'Forma de pago'[\s\S]*?\];/.test(pagos), 'columna en la Vista para captura de Pagos');
  igual(motor().EVE_ANTICIPOS.FORMAS_PAGO, ['Efectivo', 'Transferencia', 'Cheque', 'Depósito', 'Otro'], 'opciones');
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
  igual(await page.$$eval('.ded-renglon-titulo', (e) => e.map((x) => x.textContent)), ['Se cobró', 'Se pagó material', 'Se pagaron gastos', 'Dinero disponible'], 'renglones (sin Otros movimientos en cero)');
  igual(await page.$$eval('.ded-renglon-monto', (e) => e.map((x) => x.textContent)), ['$100,000.00', '$70,000.00', '$20,000.00', '$10,000.00'], 'montos');
  igual(await page.$$eval('.ded-cajas span', (e) => e.map((x) => x.textContent)), ['Efectivo: -$54,000.00', 'Bancos: $64,000.00'], 'efectivo y bancos');
  igual(await page.$eval('.ded-nota-negativo', (e) => e.textContent), 'Posible retiro o depósito entre caja y banco no registrado.', 'nota de negativo');
  afirmar((await page.$eval('.ded-comprobacion-neto', (e) => e.textContent)).includes('Coincide con el neto del Flujo'), 'comprobación con el neto del Flujo');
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
  afirmar(txt.includes('= Dinero disponible: $10,000.00  (efectivo -$54,000.00 · bancos $64,000.00)') && txt.includes('Posible retiro'), `TXT: ${txt.slice(0, 300)}`);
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
