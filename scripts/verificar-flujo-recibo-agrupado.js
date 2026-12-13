// Flujo de efectivo: los movimientos de un mismo recibo (mismo grupoPagoId) van en UNA línea «Pago a proveedor - PROVEEDOR (Recibo)»
// por el dinero entregado, con botón Ver desglose; saldo corrido, totales y montos no cambian; exportaciones agrupadas por defecto y
// con opción de incluir el desglose (js/flujo.js).
//
// Parte 1 (vm): agruparMovimientosFlujoPorRecibo / expandirDesgloseFlujo y TXT/CSV con el recibo de JUANA del 09/12/2026.
// Parte 2 (Chromium con Playwright): tabla con la línea agrupada, botón Ver desglose y exportación TXT con y sin desglose.
//
// Uso: node scripts/verificar-flujo-recibo-agrupado.js   (código de salida 1 si algo falla)

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..');
const leer = (ruta) => fs.readFileSync(path.join(RAIZ, ruta), 'utf8');

const DATOS = {
  cobros: [],
  registrosPagos: [
    { id: 'p0', fecha: '2026-12-08', proveedor: 'PEDRO', ticket: '9000', pagado: 1000, iva: 0, origen: 'cxp_pago_general', grupoPagoId: 'g-pedro', revertido: false, fechaRegistro: '2026-12-08T10:00:00.000Z' },
    { id: 'p1', fecha: '2026-12-09', proveedor: 'JUANA', ticket: '5101', pagado: 8319, iva: 0, origen: 'recibo_pendiente', grupoPagoId: 'g-0912', revertido: false, fechaRegistro: '2026-12-09T16:00:00.000Z' },
    { id: 'p2', fecha: '2026-12-09', proveedor: 'JUANA', ticket: '5102', pagado: 10000, iva: 0, origen: 'recibo_pendiente', grupoPagoId: 'g-0912', revertido: false, fechaRegistro: '2026-12-09T16:00:01.000Z' },
    { id: 'p3', fecha: '2026-12-09', proveedor: 'JUANA', ticket: '', pagado: 31681, iva: 0, origen: 'anticipo', grupoPagoId: 'g-0912', revertido: false, fechaRegistro: '2026-12-09T16:00:02.000Z' },
    { id: 'p4', fecha: '2026-12-09', proveedor: 'JUANA', ticket: '5103', pagado: 50, iva: 0, origen: 'recibo_pendiente', grupoPagoId: 'g-rev', revertido: true, fechaRegistro: '2026-12-09T17:00:00.000Z' }
  ],
  gastos: [
    { id: 'g1', fecha: '2026-12-09', concepto: 'Diésel', beneficiario: 'GASOLINERA', montoBase: 500, iva: 0, fechaRegistro: '2026-12-09T18:00:00.000Z' }
  ],
  flujoMovimientos: [
    { id: 'm1', fecha: '2026-09-01', tipo: 'Saldo inicial', concepto: 'Caja', importe: 200000, fechaRegistro: '2026-09-01T08:00:00.000Z' }
  ]
};

function crearContexto() {
  const window = { EVE_MODULES: {} };
  window.window = window;
  window.EVE = {};
  const ctx = vm.createContext({
    window, console: { log() {}, warn() {}, error() {} }, Intl, Date, Map, Set, Math, Number, String, Array, Object, JSON, Promise, RegExp, Error, setTimeout,
    firebase: { initializeApp() {}, firestore: () => ({ enablePersistence: () => ({ catch() {} }) }) },
    document: { getElementById: () => null, createElement: () => ({}) }
  });
  for (const f of ['config.js', 'utils.js', 'permisos.js', 'flujo.js']) vm.runInContext(leer(`js/${f}`), ctx, { filename: f });
  return window;
}

function movimientosBase(w) {
  return w.EVE_FLUJO.construirMovimientosFlujo({
    cobros: DATOS.cobros, pagos: DATOS.registrosPagos, gastos: DATOS.gastos, movimientosManuales: DATOS.flujoMovimientos
  });
}

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const igual = (real, esperado, m) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);

caso('09/12/2026: una sola línea de 50,000.00 para JUANA y el saldo corrido final del día idéntico', () => {
  const w = crearContexto();
  const movs = movimientosBase(w);
  const lineas = w.EVE_FLUJO.agruparMovimientosFlujoPorRecibo(movs);
  const dia = (lista) => lista.filter((m) => m.fecha === '2026-12-09');
  const juana = dia(lineas).filter((m) => m.contraparte === 'JUANA');
  igual(juana.map((m) => [m.concepto, m.folio, m.salida]), [['Pago a proveedor - JUANA (Recibo)', '2 tickets + anticipo', 50000]], 'línea de JUANA');
  igual(dia(lineas).slice(-1)[0].saldo, dia(movs).slice(-1)[0].saldo, 'saldo corrido final del día');
  igual(dia(lineas).slice(-1)[0].saldo, 148500, 'saldo: 200,000 − 1,000 − 50,000 − 500');
  igual(juana[0].saldo, 149000, 'saldo de la línea = saldo tras el último movimiento del recibo');
  igual(juana[0].detalle.map((d) => [d.concepto, d.folio, d.salida]), [['Pago a proveedor', '5101', 8319], ['Pago a proveedor', '5102', 10000], ['Anticipo a proveedor', '', 31681]], 'desglose');
});

caso('totales y acumulado no cambian; un recibo de un solo movimiento no se agrupa; el revertido no aparece', () => {
  const w = crearContexto();
  const movs = movimientosBase(w);
  const lineas = w.EVE_FLUJO.agruparMovimientosFlujoPorRecibo(movs);
  igual(w.EVE_FLUJO.calcularTotalesFlujo(lineas), w.EVE_FLUJO.calcularTotalesFlujo(movs), 'totales');
  igual(lineas.length, movs.length - 2, '3 movimientos de JUANA en 1 línea');
  afirmar(lineas.some((m) => m.contraparte === 'PEDRO' && m.concepto === 'Pago a proveedor' && m.folio === '9000'), 'PEDRO (1 movimiento) sigue igual');
  afirmar(!lineas.some((m) => m.folio === '5103'), 'el pago revertido no entra al flujo');
});

caso('TXT y CSV: agrupados por defecto; con desglose, las filas del recibo van marcadas y debajo de su línea', () => {
  const w = crearContexto();
  const movs = movimientosBase(w);
  const lineas = w.EVE_FLUJO.agruparMovimientosFlujoPorRecibo(movs);
  const totales = w.EVE_FLUJO.calcularTotalesFlujo(movs);
  const periodo = { etiquetaReporte: 'X', etiquetaPeriodo: 'Y' };
  const txt = w.EVE_FLUJO.generarTXTFlujo(lineas, periodo, totales, 148500);
  afirmar(txt.includes('Pago a proveedor - JUANA (Recibo)') && !txt.includes('↳'), 'TXT agrupado');
  const txtDesglose = w.EVE_FLUJO.generarTXTFlujo(w.EVE_FLUJO.expandirDesgloseFlujo(lineas), periodo, totales, 148500);
  const renglones = txtDesglose.split('\n');
  const i = renglones.findIndex((r) => r.includes('Pago a proveedor - JUANA (Recibo)'));
  afirmar(renglones[i + 1].includes('↳ Pago a proveedor') && renglones[i + 3].includes('↳ Anticipo a proveedor'), `TXT con desglose: ${renglones.slice(i, i + 4).join(' / ')}`);
  const csv = w.EVE_FLUJO.construirFilasCSVFlujo(w.EVE_FLUJO.expandirDesgloseFlujo(lineas), totales, 148500);
  igual(csv.filter((f) => String(f.Origen).startsWith('desglose')).length, 3, 'filas de desglose marcadas en CSV');
  igual(csv.find((f) => f.Concepto === 'TOTAL SALIDAS').Salida, totales.salidas, 'el total de salidas no suma el desglose');
});

// ── Pantalla ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const SCRIPTS = ['js/config.js', 'js/utils.js', 'js/permisos.js', 'js/ordenar-tabla.js', 'js/vista-captura.js', 'js/reportes.js', 'js/flujo.js'];

async function nuevaPagina(browser) {
  const page = await browser.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.setContent('<div id="toast-container"></div><div id="main-content"></div>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; }, auth() { return { onAuthStateChanged() {} }; } };
    window.EVE_MODULES = {};
  });
  for (const s of SCRIPTS) await page.addScriptTag({ path: path.join(RAIZ, s) });
  await page.evaluate((d) => {
    window.EVE = { currentUser: { username: 'admin1', permisosResueltos: { flujo: 'escritura', cxc: 'escritura', pagos: 'escritura', gastos: 'escritura' } }, ...JSON.parse(JSON.stringify(d)) };
    window.obtenerFechaMexico = () => '2026-12-09';
    window.obtenerInicioSemana = () => '2026-12-07';
    window.obtenerInicioMes = () => '2026-12-01';
    window.__descargas = [];
    window.descargarArchivo = (blob, nombre) => { blob.text().then((t) => window.__descargas.push({ nombre, texto: t })); };
    window.EVE_MODULES.flujo.render(document.getElementById('main-content'));
  }, DATOS);
  page.errores = errores;
  return page;
}

const filasTabla = (page) => page.$$eval('#flujo-tabla tr', (trs) => trs.map((tr) => ({
  clase: tr.className, visible: tr.style.display !== 'none', textos: Array.from(tr.cells).slice(0, 8).map((c) => c.textContent.trim())
})));

caso('pantalla (Hoy 09/12): una línea de recibo de 50,000.00 con Ver desglose que expande tickets y anticipo', async (browser) => {
  const page = await nuevaPagina(browser);
  const filas = await filasTabla(page);
  const recibo = filas.filter((f) => f.clase === 'flujo-fila-recibo');
  igual(recibo.length, 1, 'una línea de recibo');
  igual(recibo[0].textos.slice(1, 3).concat(recibo[0].textos.slice(6)), ['Pago a proveedor - JUANA (Recibo)Ver desglose', 'JUANA', '$50,000.00', '$149,000.00'], 'línea');
  igual(filas.filter((f) => f.clase === 'flujo-fila-desglose' && f.visible).length, 0, 'desglose cerrado');
  igual(filas.filter((f) => f.visible).length, 2, 'solo recibo y gasto visibles');
  igual(filas.filter((f) => f.visible).slice(-1)[0].textos[7], '$148,500.00', 'saldo final del día');
  await page.click('.flujo-btn-desglose');
  const abiertas = (await filasTabla(page)).filter((f) => f.clase === 'flujo-fila-desglose' && f.visible);
  igual(abiertas.map((f) => [f.textos[1], f.textos[3], f.textos[6]]), [['↳ Pago a proveedor', '5101', '$8,319.00'], ['↳ Pago a proveedor', '5102', '$10,000.00'], ['↳ Anticipo a proveedor', '', '$31,681.00']], 'desglose abierto');
  afirmar((await page.textContent('.flujo-btn-desglose')) === 'Ocultar desglose', 'el botón cambia de texto');
  afirmar((await page.textContent('#flujo-stats')).includes('Salidas: $50,500.00'), 'KPI de salidas sin cambio');
  afirmar(page.errores.length === 0, `errores: ${page.errores.join(' | ')}`);
});

caso('pantalla: exportar TXT agrupado por defecto y con desglose al marcar la opción', async (browser) => {
  const page = await nuevaPagina(browser);
  afirmar(!(await page.isChecked('#flujo-incluir-desglose')), 'desglose desmarcado por defecto');
  await page.click('text=Exportar TXT');
  await page.check('#flujo-incluir-desglose');
  await page.click('text=Exportar TXT');
  await page.waitForFunction(() => window.__descargas.length === 2);
  const [agrupado, conDesglose] = await page.evaluate(() => window.__descargas.map((d) => d.texto));
  afirmar(agrupado.includes('Pago a proveedor - JUANA (Recibo)') && !agrupado.includes('↳'), 'TXT agrupado');
  afirmar(conDesglose.includes('↳ Anticipo a proveedor') && conDesglose.includes('SALIDAS: $50,500.00'), 'TXT con desglose y mismos totales');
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
  console.log(fallos ? `\n${fallos} de ${casos.length} fallaron` : `\nTodas las pruebas pasaron (${casos.length})`);
  process.exit(fallos ? 1 : 0);
})();
