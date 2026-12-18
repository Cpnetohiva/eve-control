// Formas de pago «Transferencia empresa» y «Transferencia terceros» (decisión del 18/12/2026): Bancos = solo dinero que entra o sale de la
// cuenta de la empresa. Una transferencia a o desde la cuenta de un tercero (socio) es efectivo para la empresa.
// Casos:
//  - TAREA 1: catálogo EVE_ANTICIPOS.FORMAS_PAGO y regla clasificarCaja con todas las variantes («terceros» primero, «Transferencia
//    empresa», «Transferencia» a secas = dato viejo, SPEI, vacío, sin campo); texto legible de los valores viejos.
//  - TAREA 2: los selectores de CxC, CxP, Pagos, Gastos y movimientos manuales del Flujo usan el catálogo; al editar, un valor viejo se
//    conserva como opción «(anterior)»; PDF del recibo, lista de Recibos de pago y Vista para captura con el texto nuevo y el viejo legible.
//  - TAREA 3: recibo pendiente generado como «Transferencia empresa» y pagado como «Efectivo» cae en efectivo (pagos.formaPago y el
//    recibo final guardan la forma elegida al pagar); pagado como «Transferencia terceros» pide referencia y cae en efectivo.
//  - TAREA 4: traspaso entre cajas: no cambia entradas, salidas, neto ni acumulado del Flujo; en ¿Dónde está el dinero? solo mueve el
//    importe entre efectivo y bancos (inicio o periodo según su fecha) y se lista como informativo en Otros movimientos.
//  - TAREA 5: migración (tools/diag/migrar_formas_pago_2026-12.js): grupos a/b/c, fecha de corte, revertidos fuera, total de «Dinero al
//    inicio» sin cambio e idempotencia.
// Uso: node scripts/verificar-formas-pago-empresa-terceros.js   (código de salida 1 si algo falla)
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..');
const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const igual = (real, esperado, m) => { if (JSON.stringify(real) !== JSON.stringify(esperado)) throw new Error(`${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`); };
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const CATALOGO = ['Efectivo', 'Transferencia empresa', 'Transferencia terceros', 'Cheque', 'Depósito', 'Otro'];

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
const tres = (b) => [b.total, b.efectivo, b.bancos];

// ── TAREA 1 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

caso('Catálogo: Efectivo, Transferencia empresa, Transferencia terceros, Cheque, Depósito, Otro (Efectivo primero)', () => {
  igual(motor().EVE_ANTICIPOS.FORMAS_PAGO, CATALOGO, 'EVE_ANTICIPOS.FORMAS_PAGO');
});

caso('clasificarCaja: terceros → efectivo (primero); empresa, «Transferencia» viejo y SPEI → bancos; lo demás, vacío o sin campo → efectivo', () => {
  const c = (r) => motor().EVE_ANTICIPOS.clasificarCaja(r);
  const bancos = ['Transferencia empresa', 'TRANSFERENCIA EMPRESA', '  transferencia empresa  ', 'Transferéncia Empresa', 'Transferencia empresa BBVA',
    'Transferencia', 'transferencia', 'TRANSFERENCIA', 'transferéncia', 'SPEI', 'pago spei 123', 'Spei'];
  igual(bancos.map((f) => c({ formaPago: f })), bancos.map(() => 'bancos'), 'bancos');
  const efectivo = ['Transferencia terceros', 'transferencia TERCEROS', 'Transferencia a terceros', 'Transferéncia térceros', 'SPEI terceros',
    'Transferencia empresa terceros', 'Efectivo', 'efectivo', 'Cheque', 'cheque', 'Depósito', 'Otro', '', '   ', 'transf', 'Transf. BBVA', 'transferencia bancaria'];
  igual(efectivo.map((f) => c({ formaPago: f })), efectivo.map(() => 'efectivo'), 'efectivo');
  igual([c({}), c(null), c(undefined), c({ formaPago: null })], ['efectivo', 'efectivo', 'efectivo', 'efectivo'], 'sin campo');
  igual([c({ referencia: 'Transferencia empresa' }), c({ referencia: 'Transferencia terceros' }), c({ referencia: 'Transferencia' }), c({ referencia: 'Efectivo' })],
    ['bancos', 'efectivo', 'bancos', 'efectivo'], 'cobros de CxC (campo referencia)');
  igual(c({ formaPago: 'Transferencia terceros', referencia: 'Transferencia empresa' }), 'efectivo', 'formaPago tiene prioridad sobre referencia');
});

caso('Texto legible: catálogo tal cual, valores viejos en minúsculas con etiqueta, vacío = Efectivo (o el valor por defecto)', () => {
  const A = motor().EVE_ANTICIPOS;
  igual(['transferencia', 'Transferencia', 'efectivo', 'cheque', 'transferencia empresa', 'TRANSFERENCIA TERCEROS', 'deposito', '', 'SPEI 123', undefined].map((v) => A.etiquetaFormaPago(v)),
    ['Transferencia', 'Transferencia', 'Efectivo', 'Cheque', 'Transferencia empresa', 'Transferencia terceros', 'Depósito', 'Efectivo', 'SPEI 123', 'Efectivo'], 'etiquetas');
  igual([A.etiquetaFormaPago('', '—'), A.etiquetaFormaPago('', 'Sin forma de pago')], ['—', 'Sin forma de pago'], 'valor por defecto');
  igual(['Transferencia empresa', 'Transferencia terceros', 'transferencia', 'SPEI', 'Efectivo', 'Cheque', ''].map((v) => A.esFormaTransferencia(v)),
    [true, true, true, true, false, false, false], 'transferencia (para pedir referencia en lugar de firma)');
});

caso('Cobros agrupados y línea del Flujo: «Transferencia terceros» se muestra como tal y cae en efectivo; «Transferencia empresa» en bancos', () => {
  const w = motor();
  const cobro = (id, referencia, pagado) => ({ id, cliente: 'ACME', pagado, iva: 0, fecha: '2026-12-21', referencia, grupoPagoId: 'g1', origen: 'cxc_cobro_general', fechaRegistro: `2026-12-21T10:00:0${id}Z` });
  const movs = w.EVE_FLUJO.construirMovimientosFlujo({ cobros: [cobro('1', 'Transferencia terceros', 300), cobro('2', 'Transferencia empresa', 700)] });
  const r = w.EVE_ANTICIPOS.calcularDondeEstaElDinero('2026-12-21', '2026-12-27', { movimientosFlujo: w.EVE_FLUJO.agruparMovimientosFlujoPorRecibo(movs) });
  igual(tres(r.cobrado), [1000, 300, 700], 'reparto por caja');
  igual(r.cobrado.detalle.map((d) => d.formaPago), ['Transferencia terceros + Transferencia empresa'], 'texto de la forma en el detalle');
  igual(w.EVE_COBROS_AGRUPADOS.formaPagoCobro({ referencia: 'transferencia terceros' }), 'Transferencia terceros', 'forma del cobro agrupado');
  igual(w.EVE_COBROS_AGRUPADOS.formaPagoCobro({}), 'Sin forma de pago', 'cobro sin forma');
});

// ── TAREA 4 (motor) ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const TRASPASO = 'Traspaso entre cajas';
function datosTraspaso(conTraspasos) {
  const manuales = [
    { id: 'm0', tipo: 'Saldo inicial', importe: 100000, fecha: '2026-09-01', formaPago: 'Transferencia empresa' },
    { id: 'm1', tipo: 'Otra salida', importe: 2000, fecha: '2026-12-16', formaPago: 'Efectivo' }
  ];
  if (conTraspasos) {
    manuales.push({ id: 't1', tipo: TRASPASO, direccion: 'Bancos a Efectivo', importe: 30000, fecha: '2026-12-12', concepto: 'Retiro para nómina', formaPago: '' });
    manuales.push({ id: 't2', tipo: TRASPASO, direccion: 'Efectivo a Bancos', importe: 5000, fecha: '2026-12-16', concepto: 'Depósito', formaPago: '' });
  }
  return {
    cobros: [{ id: 'c1', cliente: 'ENVASES PLASTICOS', pagado: 20000, iva: 0, fecha: '2026-12-10', referencia: 'Transferencia empresa', grupoPagoId: 'gc', origen: 'cxc_cobro_general', fechaRegistro: '2026-12-10T10:00:00Z' }],
    pagos: [], gastos: [], movimientosManuales: manuales
  };
}

caso('Traspaso: se guarda con dirección y sin forma de pago; sin dirección válida no se guarda', () => {
  const w = motor();
  const construir = w.EVE_FLUJO.construirMovimientoManualDesdeFormulario;
  const base = { fecha: '2026-12-12', tipo: TRASPASO, importe: '30000', concepto: 'Retiro', formaPago: 'Transferencia empresa' };
  const r = construir({ ...base, direccion: 'Bancos a Efectivo' });
  igual([r.tipo, r.direccion, r.importe, r.formaPago], [TRASPASO, 'Bancos a Efectivo', 30000, ''], 'documento');
  let error = '';
  try { construir({ ...base, direccion: '' }); } catch (e) { error = e.message; }
  afirmar(error.includes('dirección del traspaso'), `sin dirección: ${error}`);
  igual(w.EVE_FLUJO.TIPOS_MANUAL.some((t) => t.valor === TRASPASO), true, 'tipo en el catálogo de movimientos manuales');
});

caso('Traspaso: entradas, salidas, neto, saldo de cada movimiento y acumulado del Flujo NO cambian', () => {
  const w = motor();
  const F = w.EVE_FLUJO;
  const sin = F.construirMovimientosFlujo(datosTraspaso(false));
  const con = F.construirMovimientosFlujo(datosTraspaso(true));
  igual(F.calcularTotalesFlujo(con), F.calcularTotalesFlujo(sin), 'totales del Flujo');
  ['2026-12-11', '2026-12-13', '2026-12-16', '2026-12-31'].forEach((f) => igual(F.calcularAcumuladoAlCierre(con, f), F.calcularAcumuladoAlCierre(sin, f), `acumulado al ${f}`));
  const traspasos = con.filter((m) => m.esTraspaso);
  igual(traspasos.map((m) => [m.tipo, m.rubro, m.entrada, m.salida, m.direccionTraspaso, m.importeTraspaso]),
    [['Traspaso', 'traspaso', 0, 0, 'Bancos a Efectivo', 30000], ['Traspaso', 'traspaso', 0, 0, 'Efectivo a Bancos', 5000]], 'movimientos de traspaso');
  afirmar(traspasos[0].concepto.startsWith('Traspaso entre cajas: Bancos a Efectivo') && traspasos[0].concepto.includes('Retiro para nómina'), `concepto: ${traspasos[0].concepto}`);
  igual(con.filter((m) => !m.esTraspaso).map((m) => m.saldo), sin.map((m) => m.saldo), 'saldo corrido de los demás movimientos');
  igual(F.filtrarMovimientosFlujo(con, 'todos', { tipo: 'Entrada' }).some((m) => m.esTraspaso), false, 'el filtro Entrada no muestra traspasos');
});

caso('Traspaso en ¿Dónde está el dinero?: mueve el importe entre efectivo y bancos (inicio o periodo); el total y el disponible no cambian', () => {
  const w = motor();
  const calc = (d) => {
    const movs = w.EVE_FLUJO.construirMovimientosFlujo(d);
    const r = w.EVE_ANTICIPOS.calcularDondeEstaElDinero('2026-12-14', '2026-12-20', { movimientosFlujo: movs });
    r.cuadra = w.EVE_ANTICIPOS.compararDisponibleConFlujo(r.disponible.total, w.EVE_FLUJO.calcularAcumuladoAlCierre(movs, '2026-12-20'), '2026-12-20').cuadra;
    return r;
  };
  const sin = calc(datosTraspaso(false));
  const con = calc(datosTraspaso(true));
  igual(tres(sin.inicio), [120000, 0, 120000], 'inicio sin traspasos (todo en bancos)');
  igual(tres(con.inicio), [120000, 30000, 90000], 'inicio con el traspaso del 12/12: 30,000 de bancos a efectivo');
  igual(tres(con.otros), [-2000, -7000, 5000], 'periodo: salida 2,000 en efectivo + traspaso 5,000 de efectivo a bancos');
  igual([con.disponible.total, con.resultadoPeriodo.total, con.cuadra], [sin.disponible.total, sin.resultadoPeriodo.total, true], 'total disponible y resultado sin cambio; cuadra con el Flujo');
  igual(tres(con.disponible), [118000, 23000, 95000], 'disponible por caja');
  const info = con.otros.detalle.filter((o) => o.informativo);
  igual(info.map((o) => [o.tipo, o.importe, o.formaPago, o.caja]), [['Traspaso entre cajas (informativo)', 5000, 'Efectivo a Bancos', 'traspaso']], 'detalle informativo');
  const soloTraspaso = calc({ ...datosTraspaso(true), movimientosManuales: datosTraspaso(true).movimientosManuales.filter((m) => m.id !== 'm1') });
  igual([soloTraspaso.otros.total, w.EVE_ANTICIPOS.hayOtrosMovimientos(soloTraspaso)], [0, true], 'con solo el traspaso el renglón Otros sigue visible');
  igual(w.EVE_ANTICIPOS.hayOtrosMovimientos(calc({ ...datosTraspaso(false), movimientosManuales: [datosTraspaso(false).movimientosManuales[0]] })), false, 'sin otros movimientos no hay renglón');
});

// ── TAREA 5 (migración, sin Firestore) ─────────────────────────────────────────────────────────────────────────────────────

caso('Migración: grupos a/b/c, corte 18/12, revertidos fuera, «Dinero al inicio» con el mismo total e idempotente', () => {
  const m = require(path.join(RAIZ, 'tools', 'diag', 'migrar_formas_pago_2026-12.js'));
  const cobro = (id, cliente, referencia, pagado, fecha, extra) => ({ id, cliente, referencia, pagado, iva: 0, fecha, grupoPagoId: `g${id}`, origen: 'cxc_cobro_general', fechaRegistro: `${fecha}T10:00:00Z`, ...extra });
  const crudos = {
    cobros: [
      cobro('c1', 'ENVASES PLASTICOS', 'Transferencia', 1000, '2026-11-03'),
      cobro('c2', ' Envases Plásticos ', 'transferencia', 500, '2026-11-04'),
      cobro('c3', 'SHERGON', 'Transferencia', 2000, '2026-11-05'),
      cobro('c4', 'SHERGON', 'Cheque', 300, '2026-11-06'),
      cobro('c5', 'SHERGON', 'Transferencia', 400, '2026-12-18'),
      cobro('c6', 'SHERGON', 'Transferencia', 600, '2026-11-07', { revertido: true }),
      cobro('c7', 'SHERGON', 'Transferencia terceros', 700, '2026-11-08')
    ],
    pagos: [
      { id: 'p1', proveedor: 'GERMAN', ticket: '1119', pagado: 1500, iva: 0, fecha: '2026-11-04', origen: 'recibo_pendiente', grupoPagoId: 'gp1' },
      { id: 'p2', proveedor: 'GERMAN', ticket: '', pagado: 200, fecha: '2026-11-04', origen: 'anticipo', grupoPagoId: 'gp1' },
      { id: 'p3', proveedor: 'GERMAN', ticket: '1120', pagado: 100, iva: 0, fecha: '2026-11-04', origen: 'recibo_pendiente', grupoPagoId: 'gp1', formaPago: 'Efectivo' },
      { id: 'p4', proveedor: 'PEDRO', ticket: '9', pagado: 800, iva: 0, fecha: '2026-11-05', origen: 'recibo_pendiente', grupoPagoId: 'gp2' },
      { id: 'p5', proveedor: 'PEDRO', ticket: '10', pagado: 900, iva: 0, fecha: '2026-11-05', origen: 'cxp_pago_general', grupoPagoId: 'gp3', revertido: true }
    ],
    recibos_pago: [
      { id: 'r1', proveedor: 'GERMAN', grupoPagoId: 'gp1', formaPago: 'transferencia', fecha: '2026-11-04' },
      { id: 'r2', proveedor: 'PEDRO', grupoPagoId: 'gp2', formaPago: 'efectivo', fecha: '2026-11-05' },
      { id: 'r3', proveedor: 'PEDRO', grupoPagoId: 'gp3', formaPago: 'transferencia', fecha: '2026-11-05' }
    ],
    gastos: [], flujo_movimientos: [{ id: 'm0', tipo: 'Saldo inicial', importe: 10000, fecha: '2026-09-01' }], cuentas_por_cobrar: [], ventas: [], proveedores: []
  };
  const r = m.analizar(crudos);
  igual(r.cambios.map((x) => [x.grupo, x.coleccion, x.id, x.despues]), [
    ['a', 'cobros', 'c1', 'Transferencia empresa'], ['a', 'cobros', 'c2', 'Transferencia empresa'], ['b', 'cobros', 'c3', 'Transferencia terceros'],
    ['c', 'pagos', 'p1', 'Transferencia terceros'], ['c', 'pagos', 'p2', 'Transferencia terceros']
  ], 'documentos que cambian');
  igual(r.cambios.find((x) => x.id === 'c2').cambios, { referencia: 'Transferencia empresa', referenciaAnterior: 'transferencia' }, 'cobro: valor anterior en referenciaAnterior');
  igual(r.cambios.find((x) => x.id === 'p2').cambios, { formaPago: 'Transferencia terceros', formaPagoAnterior: 'transferencia' }, 'pago (anticipo): valor anterior en formaPagoAnterior');
  igual(r.cambios.every((x) => x.coleccion !== 'recibos_pago'), true, 'recibos_pago no se toca');
  // Antes: 10,000 + 1,000 + 500 + 2,000 + 400 (c5, del 18/12: fuera del inicio al 13/12 igual) ... el total al 13/12 no cambia; bancos sí.
  igual(r.despues.total, r.antes.total, 'total de Dinero al inicio sin cambio');
  igual([r.antes.bancos, r.despues.bancos], [1800, 1500], 'bancos: solo queda lo de ENVASES PLASTICOS');
  const segunda = m.analizar(m.aplicarEnMemoria(crudos, r.cambios));
  igual(segunda.cambios.length, 0, 'segunda corrida sin cambios (idempotente)');
  const texto = m.informe(r, 'SIMULACIÓN').texto;
  afirmar(texto.includes('a) cobros de ENVASES PLASTICOS → Transferencia empresa: 2') && texto.includes('c) pagos con recibo «transferencia» → Transferencia terceros: 2'), `informe: ${texto}`);
});

// ── Pantallas (Chromium) ────────────────────────────────────────────────────────────────────────────────────────────────────

async function pagina(browser, scripts, preparar) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.errores = [];
  page.on('pageerror', (e) => page.errores.push(e.message));
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="toast-container"></div><div id="main-content"></div></body></html>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; }, auth() { return { onAuthStateChanged() {} }; } };
    window.EVE_MODULES = {};
  });
  for (const s of scripts) await page.addScriptTag({ path: path.join(RAIZ, s) });
  if (preparar) await page.evaluate(preparar);
  return page;
}
const BASE = ['js/config.js', 'js/utils.js', 'js/vista-captura.js', 'js/permisos.js', 'js/ordenar-tabla.js', 'js/reportes.js', 'js/voz.js', 'js/anticipos-proveedor.js', 'js/cxp.js'];
const opciones = (page, id) => page.$$eval(`#${id} option`, (o) => o.filter((x) => !x.disabled).map((x) => x.value));

caso('Selectores con el catálogo: CxC (cobro y anticipo), CxP (generar recibo y pago), Pagos (manual y recibo pendiente), Gastos (alta y edición), Flujo (alta y edición)', async (browser) => {
  const fuente = (f) => fs.readFileSync(path.join(RAIZ, 'js', f), 'utf8');
  // Ningún módulo arma su propia lista de formas de pago.
  ['cxc.js', 'cxp.js', 'pagos.js', 'gastos.js', 'flujo.js'].forEach((f) => afirmar(!/<option value="Transferencia">|value="transferencia"|'Transferencia', 'Cheque'/.test(fuente(f)), `${f} sin lista propia`));
  const ids = { 'cxc.js': ['cxc-modal-referencia', 'cxc-anticipo-referencia'], 'cxp.js': ['cxp-forma-pago', 'cxp-modal-referencia'], 'pagos.js': ['pg-forma-pago', 'rp-referencia'],
    'gastos.js': ['ga-forma-pago', 'gae-forma-pago'], 'flujo.js': ['${prefijo}-forma-pago'] };
  Object.entries(ids).forEach(([f, lista]) => lista.forEach((id) => afirmar(fuente(f).includes(id), `${f}: ${id}`)));
  const page = await pagina(browser, [...BASE, 'js/pagos.js', 'js/gastos.js', 'js/cobros-agrupados.js', 'js/flujo.js'], () => {
    window.EVE = { currentUser: { username: 'prueba', permisosResueltos: { pagos: 'escritura', gastos: 'escritura', flujo: 'escritura', cxc: 'escritura', cxp: 'escritura' } },
      registrosPagos: [], registrosMinistraciones: [], cuentasPorPagar: [], proveedores: [], precios: [], registrosDestaraje: [], ventas: [], cuentasPorCobrar: [], cobros: [], gastos: [], flujoMovimientos: [] };
    window.obtenerFechaMexico = () => '2026-12-18';
    window.db = { collection: () => ({ where() { return this; }, orderBy() { return this; }, limit() { return this; }, get: async () => ({ docs: [], empty: true, size: 0, forEach() {} }) }) };
  });
  const enModulo = async (nombre) => page.evaluate((n) => { const c = document.getElementById('main-content'); c.innerHTML = ''; window.EVE_MODULES[n].render(c); }, nombre);
  await enModulo('pagos');
  igual(await opciones(page, 'pg-forma-pago'), CATALOGO, 'pg-forma-pago');
  igual(await opciones(page, 'rp-referencia'), CATALOGO, 'rp-referencia');
  await enModulo('gastos');
  igual([await opciones(page, 'ga-forma-pago'), await opciones(page, 'gae-forma-pago')], [CATALOGO, CATALOGO], 'Gastos');
  igual(await page.$eval('#ga-forma-pago', (s) => s.value), 'Efectivo', 'Efectivo por defecto');
  await enModulo('flujo');
  igual([await opciones(page, 'fl-forma-pago'), await opciones(page, 'fle-forma-pago')], [CATALOGO, CATALOGO], 'Flujo');
  // Edición de un valor viejo: se conserva como opción «(anterior)» y no se acumula entre ediciones.
  const anterior = await page.evaluate(() => {
    const s = document.getElementById('fle-forma-pago');
    window.EVE_ANTICIPOS.elegirFormaPagoEnSelector(s, 'Transferencia');
    const a = [s.value, s.options[s.selectedIndex].textContent];
    window.EVE_ANTICIPOS.elegirFormaPagoEnSelector(s, 'transferencia terceros');
    const b = [s.value, Array.from(s.options).filter((o) => o.dataset.anterior).length];
    window.EVE_ANTICIPOS.elegirFormaPagoEnSelector(s, '');
    return [a, b, s.value];
  });
  igual(anterior, [['Transferencia', 'Transferencia (anterior)'], ['Transferencia terceros', 0], 'Efectivo'], 'valor viejo al editar');
  // CxC y CxP: los modales se arman con el catálogo (mismo HTML que inserta el módulo).
  const html = await page.evaluate(() => window.EVE_ANTICIPOS.opcionesFormaPagoHTML());
  igual(html.match(/value="([^"]+)"/g).map((x) => x.slice(7, -1)), CATALOGO, 'opciones de CxC y CxP');
  ['cxc.js', 'cxp.js'].forEach((f) => igual((fuente(f).match(/opcionesFormaPagoHTML\(\)/g) || []).length, 2, `${f}: dos selectores con el catálogo`));
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('CxP: forma del recibo = opción elegida; el comprobante pide referencia para cualquier transferencia; PDF, desglose por día y Recibos de pago legibles', async (browser) => {
  const page = await pagina(browser, [...BASE, 'js/recibos-pago.js'], () => { window.EVE = { currentUser: { username: 'prueba' }, cuentasPorPagar: [], registrosPagos: [] }; });
  const r = await page.evaluate(() => {
    const textos = [];
    // jsPDF simulado: guarda los textos; cualquier otro método no hace nada.
    window.jspdf = { jsPDF: function () {
      const base = { internal: { pageSize: { getWidth: () => 210, getHeight: () => 297 } }, lastAutoTable: { finalY: 100 },
        text: (t) => { textos.push(Array.isArray(t) ? t.join(' ') : String(t)); }, splitTextToSize: (t) => [t], getTextWidth: () => 10, output: () => '' };
      return new Proxy(base, { get: (t, k) => (k in t ? t[k] : () => {}) });
    } };
    const C = window.EVE_CXP;
    const pdf = (formaPago, firma) => { textos.length = 0; C.generarPDFRecibo({ proveedor: 'P', fecha: '2026-12-18', tickets: [], totalPago: 1, formaPago, referenciaTransferencia: 'R1', ...(firma ? { firmaBase64: 'data:image/png;base64,' } : {}) }, true); return textos.filter((t) => t.startsWith('Forma de pago') || t.startsWith('Referencia')); };
    return {
      pdfTerceros: pdf('Transferencia terceros'), pdfViejo: pdf('transferencia'), pdfCheque: pdf('Cheque', true),
      dia: C.desglosarFormasPagoDiaCxP({ grupos: [{ grupoPagoId: 'a', monto: 100 }, { grupoPagoId: 'b', monto: 50 }, { grupoPagoId: 'c', monto: 25 }] },
        new Map([['a', 'Transferencia terceros'], ['b', 'transferencia'], ['c', 'Transferencia terceros']]))
    };
  });
  igual(r.pdfTerceros, ['Forma de pago: Transferencia terceros', 'Referencia de transferencia: R1'], 'PDF de transferencia de terceros (referencia, sin firma)');
  igual(r.pdfViejo, ['Forma de pago: Transferencia', 'Referencia de transferencia: R1'], 'PDF de un recibo viejo');
  igual(r.pdfCheque, ['Forma de pago: Cheque'], 'PDF firmado con cheque');
  igual(r.dia, 'Transferencia terceros $125.00 · Transferencia $50.00', 'desglose por día de CxP con el texto nuevo y el viejo');
  const fuente = fs.readFileSync(path.join(RAIZ, 'js', 'cxp.js'), 'utf8');
  afirmar(/function formaPagoDesdeReferenciaCxP\(referencia\) \{\s*return window\.EVE_FORMAS_PAGO\.etiquetaFormaPago\(referencia\);/.test(fuente), 'formaPagoDesdeReferenciaCxP usa el texto del catálogo');
  afirmar(/const esTransferencia = window\.EVE_FORMAS_PAGO\.esFormaTransferencia\(formaPago\);/.test(fuente), 'el comprobante pide referencia para cualquier transferencia');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

// Recibo pendiente en Pagos (handler real) con Firestore simulado.
const RECIBO = (formaPago) => ({ id: 'rp1', proveedor: 'JOSE ENRIQUE', estado: 'pendiente_pago', formaPago, montoTotal: 1500, fechaGeneracion: '2026-12-18T10:00:00.000Z',
  tickets: [{ ticket: '1800', material: 'PET', cuentaId: 'c1800', montoAsignado: 1000 }, { ticket: '1801', material: 'PET', cuentaId: 'c1801', montoAsignado: 500 }] });
const CUENTAS = () => [
  { id: 'c1800', proveedor: 'JOSE ENRIQUE', ticket: '1800', material: 'PET', kg: 100, precioEfectivo: 10, total: 1000, iva: 0, pagado: 0, saldo: 1000, estado: 'pendiente', abonos: [], fechaTicket: '2026-12-10' },
  { id: 'c1801', proveedor: 'JOSE ENRIQUE', ticket: '1801', material: 'PET', kg: 50, precioEfectivo: 10, total: 500, iva: 0, pagado: 0, saldo: 500, estado: 'pendiente', abonos: [], fechaTicket: '2026-12-11' }
];
async function paginaReciboPendiente(browser, recibo) {
  return pagina(browser, [...BASE, 'js/pagos.js', 'js/cobros-agrupados.js', 'js/flujo.js'], undefined).then(async (page) => {
    await page.evaluate(([recibo, cuentas]) => {
      window.EVE = { currentUser: { username: 'prueba', permisosResueltos: { pagos: 'escritura', cxp: 'escritura' } }, registrosPagos: [], registrosMinistraciones: [], cuentasPorPagar: cuentas,
        proveedores: [], precios: [], registrosDestaraje: [], ventas: [], cuentasPorCobrar: [], cobros: [], gastos: [] };
      window.obtenerFechaMexico = () => '2026-12-18';
      window.confirm = () => true;
      window.__escrituras = [];
      let n = 0;
      window.guardarDato = async (coleccion, datos) => { window.__escrituras.push({ coleccion, datos }); return `id${++n}`; };
      window.actualizarDato = async () => {};
      const tablas = { recibos_pendientes: [recibo], cuentas_por_pagar: cuentas };
      const consulta = (c) => ({ where: () => consulta(c), orderBy: () => consulta(c), limit: () => consulta(c),
        get: async () => { const docs = (tablas[c] || []).map((d) => ({ id: d.id, data: () => JSON.parse(JSON.stringify(d)) })); return { docs, empty: !docs.length, size: docs.length, forEach: (f) => docs.forEach(f) }; } });
      window.db = { collection: (c) => ({ ...consulta(c), doc: (id) => ({ id, get: async () => { const d = (tablas[c] || []).find((x) => x.id === id); return { exists: !!d, id, data: () => (d ? JSON.parse(JSON.stringify(d)) : undefined) }; }, set: async () => {}, update: async () => {} }), add: async () => ({ id: 'x' }) }),
        runTransaction: async (fn) => fn({ get: async () => ({ exists: false, data: () => undefined }), set() {}, update() {} }) };
      window.EVE_CXP.generarPDFRecibo = () => {};
      window.EVE_MODULES.pagos.render(document.getElementById('main-content'));
    }, [recibo, CUENTAS()]);
    await page.waitForSelector('#rp-lista button.btn-primary');
    await page.click('#rp-lista button.btn-primary');
    return page;
  });
}
const cajasDe = (page) => page.evaluate(() => {
  const pagos = window.__escrituras.filter((e) => e.coleccion === 'pagos').map((e) => e.datos);
  const recibos = window.__escrituras.filter((e) => e.coleccion === 'recibos_pago').map((e) => e.datos);
  const movs = window.EVE_FLUJO.construirMovimientosFlujo({ pagos, recibosPago: recibos });
  return { formasPagos: pagos.map((p) => p.formaPago), formasRecibo: recibos.map((r) => r.formaPago), cajas: movs.map((m) => window.EVE_ANTICIPOS.clasificarCaja(m)) };
});

caso('Recibo pendiente generado como «Transferencia empresa» y pagado como «Efectivo»: se firma y cae en efectivo', async (browser) => {
  const page = await paginaReciboPendiente(browser, RECIBO('Transferencia empresa'));
  igual(await page.$eval('#rp-referencia', (s) => s.value), 'Transferencia empresa', 'la forma del recibo solo precarga el selector');
  igual(await page.$eval('#rp-transferencia-campos', (d) => d.style.display), '', 'precargado como transferencia: pide referencia');
  await page.selectOption('#rp-referencia', 'Efectivo');
  igual([await page.$eval('#rp-transferencia-campos', (d) => d.style.display), await page.$eval('#rp-confirmar', (b) => b.textContent)], ['none', 'Confirmar pago y firmar'], 'al elegir Efectivo pide firma');
  await page.click('#rp-confirmar');
  await page.waitForSelector('#rp-firma-modal-overlay.open');
  await page.evaluate(() => {
    const c = document.querySelector('#rp-firma-pad-contenedor canvas');
    const ctx = c.getContext('2d'); ctx.fillRect(5, 5, 40, 20);
    c.dispatchEvent(new MouseEvent('mousedown', { clientX: c.getBoundingClientRect().left + 5, clientY: c.getBoundingClientRect().top + 5, bubbles: true }));
    c.dispatchEvent(new MouseEvent('mousemove', { clientX: c.getBoundingClientRect().left + 40, clientY: c.getBoundingClientRect().top + 20, bubbles: true }));
    c.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.click('#rp-firma-guardar');
  await page.waitForFunction(() => window.__escrituras.some((e) => e.coleccion === 'recibos_pago'));
  igual(await cajasDe(page), { formasPagos: ['Efectivo', 'Efectivo'], formasRecibo: ['Efectivo'], cajas: ['efectivo', 'efectivo'] }, 'pagos, recibo final y caja');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Recibo pendiente «Efectivo» pagado como «Transferencia terceros»: pide referencia, guarda esa forma y cae en efectivo; como «Transferencia empresa», en bancos', async (browser) => {
  for (const [forma, caja] of [['Transferencia terceros', 'efectivo'], ['Transferencia empresa', 'bancos']]) {
    const page = await paginaReciboPendiente(browser, RECIBO('Efectivo'));
    igual(await page.$eval('#rp-transferencia-campos', (d) => d.style.display), 'none', 'precargado como Efectivo');
    await page.selectOption('#rp-referencia', forma);
    igual(await page.$eval('#rp-confirmar', (b) => b.textContent), 'Confirmar pago', `${forma}: sin firma`);
    await page.fill('#rp-referencia-transferencia', 'REF-123');
    await page.click('#rp-confirmar');
    await page.waitForFunction(() => window.__escrituras.some((e) => e.coleccion === 'recibos_pago'));
    const r = await cajasDe(page);
    igual(r, { formasPagos: [forma, forma], formasRecibo: [forma], cajas: [caja, caja] }, `${forma}: pagos, recibo final y caja`);
    igual(page.errores, [], 'errores de JS');
    await page.close();
  }
  // Recibo viejo (formaPago 'transferencia' en minúsculas): se precarga como «Transferencia (anterior)».
  const page = await paginaReciboPendiente(browser, RECIBO('transferencia'));
  igual(await page.$eval('#rp-referencia', (s) => [s.value, s.options[s.selectedIndex].textContent]), ['transferencia', 'Transferencia (anterior)'], 'recibo pendiente viejo');
  await page.close();
});

caso('Flujo (pantalla): Traspaso entre cajas pide dirección en lugar de forma de pago, se guarda, se ve marcado y no cambia los totales', async (browser) => {
  const page = await pagina(browser, ['js/config.js', 'js/utils.js', 'js/permisos.js', 'js/vista-captura.js', 'js/ordenar-tabla.js', 'js/reportes.js', 'js/anticipos-proveedor.js', 'js/cobros-agrupados.js', 'js/flujo.js'], () => {
    window.obtenerFechaMexico = () => '2026-12-17';
    window.puedeEscribir = () => true;
    window.puedeLeer = () => true;
    window.showSuccess = () => {};
    window.showError = (m) => { window.__error = m; };
    window.protegerContraDobleRegistro = async (clave, accion) => accion();
    window.__guardados = [];
    window.guardarDato = async (col, doc) => { window.__guardados.push(doc); return 'nuevo1'; };
    window.EVE = { currentUser: { username: 'prueba' }, cobros: [], registrosPagos: [], gastos: [], cuentasPorCobrar: [], ventas: [],
      flujoMovimientos: [{ id: 'v1', fecha: '2026-12-15', tipo: 'Otra entrada', importe: 50, concepto: 'entrada' }] };
    window.EVE_MODULES.flujo.render(document.getElementById('main-content'));
  });
  const stats = () => page.$$eval('#flujo-stats span', (s) => s.map((x) => x.textContent));
  const antes = await stats();
  const r = await page.evaluate(async () => {
    const visible = (id) => document.getElementById(id).style.display !== 'none';
    const inicial = [visible('fl-forma-pago'), visible('fl-direccion')];
    const tipo = document.getElementById('fl-tipo');
    tipo.value = 'Traspaso entre cajas';
    tipo.dispatchEvent(new Event('change'));
    const traspaso = [visible('fl-forma-pago'), visible('fl-direccion')];
    document.getElementById('fl-importe').value = '30000';
    document.getElementById('fl-direccion').value = 'Bancos a Efectivo';
    document.getElementById('fl-concepto').value = 'Retiro';
    document.getElementById('flujo-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await new Promise((res) => setTimeout(res, 50));
    const fila = document.querySelector('#flujo-tabla tr.flujo-fila-traspaso');
    return { inicial, traspaso, despuesGuardar: [visible('fl-forma-pago'), visible('fl-direccion')], doc: window.__guardados[0], error: window.__error || '',
      fila: fila ? Array.from(fila.cells).slice(1, 8).map((c) => c.textContent) : null };
  });
  igual(r.error, '', 'sin errores al guardar');
  igual([r.inicial, r.traspaso, r.despuesGuardar], [[true, false], [false, true], [true, false]], 'forma de pago / dirección visibles');
  igual([r.doc.tipo, r.doc.direccion, r.doc.importe, r.doc.formaPago], ['Traspaso entre cajas', 'Bancos a Efectivo', 30000, ''], 'documento guardado');
  afirmar(r.fila && r.fila[0].startsWith('Traspaso entre cajas: Bancos a Efectivo') && r.fila[0].includes('30,000.00'), `fila: ${JSON.stringify(r.fila)}`);
  igual(r.fila.slice(3), ['Traspaso', '', '', '$50.00'], 'rubro Traspaso, sin entrada ni salida, saldo igual');
  igual(await stats(), antes, 'Entradas, Salidas, Neto y Acumulado sin cambio');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('¿Dónde está el dinero? (pantalla): con solo un traspaso en el periodo aparece Otros movimientos (total 0) con su detalle informativo', async (browser) => {
  const page = await pagina(browser, ['js/config.js', 'js/utils.js', 'js/vista-captura.js', 'js/ordenar-tabla.js', 'js/anticipos-proveedor.js', 'js/cobros-agrupados.js', 'js/flujo.js', 'js/donde-esta-dinero.js'], () => {
    window.obtenerFechaMexico = () => '2026-12-17';
    window.showError = (m) => { throw new Error(m); };
    window.EVE = { registrosPagos: [], proveedores: [], cobros: [], gastos: [], cuentasPorCobrar: [], ventas: [],
      flujoMovimientos: [{ id: 'm0', tipo: 'Saldo inicial', importe: 1000, fecha: '2026-09-01', formaPago: 'Transferencia empresa' },
        { id: 't1', tipo: 'Traspaso entre cajas', direccion: 'Bancos a Efectivo', importe: 400, fecha: '2026-12-16', concepto: 'Retiro' }] };
    window.db = { collection: () => ({ get: () => Promise.resolve({ docs: [] }) }) };
    window.EVE_MODULES.dondeDinero.render(document.getElementById('main-content'));
  });
  await page.waitForSelector('.ded-vista');
  const titulos = await page.$$eval('.ded-renglon-titulo', (e) => e.map((x) => x.textContent));
  afirmar(titulos.includes('Otros movimientos'), `renglones: ${titulos}`);
  igual(await page.$$eval('.ded-cajas span', (e) => e.map((x) => x.textContent)), ['Efectivo: $400.00', 'Bancos: $600.00'], 'disponible por caja');
  await page.click('.ded-renglon-otros .ded-ver-detalle');
  igual(await page.$$eval('.ded-tabla-otros tbody tr', (f) => f.map((tr) => [tr.cells[1].textContent, tr.cells[4].textContent])), [['Traspaso entre cajas (informativo)', '$400.00']], 'detalle informativo');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Dashboard Ejecutivo: el renglón Otros usa EVE_ANTICIPOS.hayOtrosMovimientos (un traspaso no se oculta)', () => {
  const ruta = path.join(RAIZ, '..', 'dashboard-ejecutivo', 'index.html');
  if (!fs.existsSync(ruta)) throw new Error(`no existe ${ruta}`);
  const html = fs.readFileSync(ruta, 'utf8');
  afirmar(html.includes('window.EVE_ANTICIPOS.hayOtrosMovimientos(v)'), 'dashboard con hayOtrosMovimientos');
  afirmar(html.includes("v.otros.detalle.map(o=>[fd(o.fecha),o.tipo,o.concepto,o.formaPago||''"), 'el detalle de Otros muestra tipo y forma (dirección del traspaso)');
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
