// Pendientes de la Fase 1 cerrados en la Fase 2:
//   (a) el pago general de CxP (y el pago a un ticket desde CxP) genera su documento en recibos_pago con firma o comprobante y su PDF,
//       igual que un pago desde Pagos, y aparece en el listado de Recibos de pago con su Dinero entregado;
//   (b) al ejecutar un pago se guarda dineroEntregado en recibos_pago (Pagos y CxP); los recibos viejos lo siguen derivando;
//   (c) la tarjeta del proveedor en CxP (mini resumen y Pagos por día) usa el motor (EVE_ANTICIPOS.resumenAnticiposProveedor) con el
//       vocabulario único: Quedó de anticipo, Uso de anticipo (sin dinero nuevo), Anticipo pendiente por surtir, Pago tickets;
//   (d) al ordenar la tabla de Flujo por columna, las filas de desglose quedan pegadas a su línea de recibo.
//
// Chromium con Playwright (Firestore, jsPDF y la firma simulados) y vm para Pagos. Uso: node scripts/verificar-fase2-pendientes.js

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..');
const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const igual = (real, esperado, m) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);

async function paginaCxP(browser) {
  const page = await browser.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.setContent('<div id="toast-container"></div><div id="main-content"></div>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; } };
    window.EVE_MODULES = {};
  });
  for (const s of ['js/config.js', 'js/utils.js', 'js/vista-captura.js', 'js/ordenar-tabla.js', 'js/anticipos-proveedor.js', 'js/cxp.js', 'js/recibos-pago.js']) {
    await page.addScriptTag({ path: path.join(RAIZ, s) });
  }
  await page.evaluate(() => {
    window.obtenerFechaMexico = () => '2026-12-17';
    window.__errores = [];
    window.showError = (m) => window.__errores.push(m);
    window.showSuccess = () => {};
    window.protegerContraDobleRegistro = async (clave, accion) => accion();
    window.__docs = { pagos: [], recibos_pago: [], cuentas_por_pagar: {}, proveedores: {} };
    let n = 0;
    window.guardarDato = async (col, doc) => { const id = `id${++n}`; (window.__docs[col] = window.__docs[col] || []).push({ id, ...doc }); return id; };
    window.actualizarDato = async (col, id, cambios) => { window.__docs.cuentas_por_pagar[id] = cambios; };
    window.db = { collection: (nombre) => ({
      doc: (id) => ({ set: async (datos) => { window.__docs.proveedores[id] = datos; } }),
      orderBy: () => ({ get: async () => ({ docs: window.__docs.recibos_pago.map((r) => ({ id: r.id, data: () => { const { id, ...resto } = r; return resto; } })) }) })
    }) };
    window.EVE = {
      currentUser: { username: 'admin1' },
      registrosPagos: [],
      proveedores: [],
      cuentasPorPagar: [
        { id: 'c1', proveedor: 'JUANA', ticket: '1859', material: 'P.E.', kg: 700, precioEfectivo: 4, total: 2800, iva: 0, pagado: 0, saldo: 2800, estado: 'pendiente', abonos: [], fechaTicket: '2026-12-11' },
        { id: 'c2', proveedor: 'JUANA', ticket: '1860', material: 'P.P.', kg: 300, precioEfectivo: 5, total: 1500, iva: 0, pagado: 0, saldo: 1500, estado: 'pendiente', abonos: [], fechaTicket: '2026-12-12' }
      ]
    };
    window.__pdf = null;
    window.jspdf = { jsPDF: function () {
      const reg = { textos: [], guardado: '', imagenes: 0 };
      window.__pdf = reg;
      const doc = {
        internal: { pageSize: { getWidth: () => 210, getHeight: () => 297 } },
        setFont() {}, setFontSize() {}, setDrawColor() {}, setLineWidth() {}, rect() {}, line() {},
        text(t) { reg.textos.push(String(t)); }, addImage() { reg.imagenes += 1; },
        autoTable() { doc.lastAutoTable = { finalY: 120 }; }, save(nombre) { reg.guardado = nombre; }, lastAutoTable: { finalY: 0 }
      };
      return doc;
    } };
  });
  page.errores = errores;
  return page;
}

async function firmar(page) {
  const caja = await page.locator('#cxp-comprobante-overlay canvas').boundingBox();
  await page.mouse.move(caja.x + 20, caja.y + 20);
  await page.mouse.down();
  await page.mouse.move(caja.x + 120, caja.y + 60, { steps: 5 });
  await page.mouse.up();
}

caso('(a)+(b) pago general de CxP simulado: recibo con firma, dineroEntregado, PDF y fila en el listado', async (browser) => {
  const page = await paginaCxP(browser);
  // 5,000.00 a JUANA: 2,800.00 + 1,500.00 a tickets (PEPS) y 700.00 quedan de anticipo.
  await page.evaluate(async () => {
    const r = await window.EVE_CXP.registrarPagoGeneral('JUANA', 5000, '2026-12-17', 'Efectivo', 'admin1');
    window.__resultado = r;
    window.EVE_CXP.abrirModalComprobantePagoCxP(window.EVE_CXP.construirReciboPagoCxP({
      proveedor: 'JUANA', grupoPagoId: r.grupoPagoId, tickets: r.tickets, anticipo: r.sobrante, fecha: '2026-12-17', registradoPor: 'admin1'
    }), 'Efectivo');
  });
  const resumen = await page.textContent('#cxp-comprobante-resumen');
  igual(resumen, 'JUANA · Dinero entregado $5,000.00 = Pago tickets $4,300.00 + Quedó de anticipo $700.00', 'resumen del modal');
  await page.click('#cxp-comprobante-guardar');
  igual(await page.evaluate(() => window.__errores), ['La firma es obligatoria'], 'sin firma no se guarda');
  await firmar(page);
  await page.click('#cxp-comprobante-guardar');
  await page.waitForFunction(() => window.__docs.recibos_pago.length === 1);
  const recibo = await page.evaluate(() => window.__docs.recibos_pago[0]);
  igual([recibo.proveedor, recibo.totalPago, recibo.anticipo, recibo.dineroEntregado, recibo.formaPago, recibo.origen], ['JUANA', 4300, 700, 5000, 'Efectivo', 'cxp_pago_general'], 'documento en recibos_pago');
  igual(recibo.tickets.map((t) => [t.ticket, t.monto, t.saldo]), [['1859', 2800, 0], ['1860', 1500, 0]], 'tickets del recibo');
  afirmar(String(recibo.firmaBase64).startsWith('data:image/png'), 'firma guardada');
  igual(recibo.grupoPagoId, await page.evaluate(() => window.__resultado.grupoPagoId), 'mismo grupoPagoId que los pagos');
  const pdf = await page.evaluate(() => window.__pdf);
  igual(pdf.guardado, 'Recibo_Pago_JUANA_2026-12-17.pdf', 'PDF del recibo');
  afirmar(pdf.textos.includes('DINERO ENTREGADO HOY') && pdf.textos.includes('$5,000.00') && pdf.textos.includes('Quedó de anticipo'), 'PDF con formato nuevo');
  afirmar(pdf.imagenes === 1, 'firma en el PDF');

  // Listado de Recibos de pago (Esta semana, 14/12 a 20/12): una fila del recibo guardado, no del pago sin recibo.
  await page.evaluate(() => { window.EVE_MODULES.recibosPago.render(document.getElementById('main-content')); });
  await page.waitForSelector('#rpg-totales tr');
  const filas = await page.$$eval('#rpg-tabla tr', (trs) => trs.map((tr) => Array.from(tr.cells).slice(1, 7).map((c) => c.textContent.trim())));
  igual(filas, [['17/12/2026', 'JUANA', '$5,000.00', '$4,300.00', '$700.00', 'Pago + anticipo (pago general CxP)']], 'fila del listado');
  igual(page.errores, [], 'errores de página');
});

caso('(a) transferencia: referencia obligatoria, sin firma, formaPago transferencia', async (browser) => {
  const page = await paginaCxP(browser);
  await page.evaluate(async () => {
    const r = await window.EVE_CXP.registrarPagoGeneral('JUANA', 2800, '2026-12-17', 'Transferencia', 'admin1');
    window.EVE_CXP.abrirModalComprobantePagoCxP(window.EVE_CXP.construirReciboPagoCxP({
      proveedor: 'JUANA', grupoPagoId: r.grupoPagoId, tickets: r.tickets, anticipo: r.sobrante, fecha: '2026-12-17', registradoPor: 'admin1'
    }), 'Transferencia');
  });
  igual(await page.$('#cxp-comprobante-overlay canvas'), null, 'sin pad de firma');
  await page.click('#cxp-comprobante-guardar');
  igual(await page.evaluate(() => window.__errores), ['La referencia de la transferencia es obligatoria'], 'referencia obligatoria');
  await page.fill('#cxp-comprobante-referencia', 'SPEI 123');
  await page.click('#cxp-comprobante-guardar');
  await page.waitForFunction(() => window.__docs.recibos_pago.length === 1);
  const recibo = await page.evaluate(() => window.__docs.recibos_pago[0]);
  igual([recibo.formaPago, recibo.referenciaTransferencia, recibo.dineroEntregado, recibo.anticipo], ['Transferencia', 'SPEI 123', 2800, 0], 'recibo de transferencia');
});

caso('(a) manejarEnvioPago abre el recibo en los dos caminos (pago general y pago a un ticket)', async () => {
  const cxp = fs.readFileSync(path.join(RAIZ, 'js', 'cxp.js'), 'utf8');
  const cuerpo = cxp.slice(cxp.indexOf('async function manejarEnvioPago('), cxp.indexOf('// ── Recibo de un pago hecho desde CxP'));
  afirmar((cuerpo.match(/reciboPorFirmar = construirReciboPagoCxP\(/g) || []).length === 2, 'construye el recibo en ambos caminos');
  afirmar(/if \(reciboPorFirmar\) abrirModalComprobantePagoCxP\(reciboPorFirmar, referencia\);/.test(cuerpo), 'abre el modal del recibo');
});

caso('(b) Pagos guarda dineroEntregado en los dos recibos (transferencia y efectivo con firma), en centavos', async () => {
  const fuente = fs.readFileSync(path.join(RAIZ, 'js', 'pagos.js'), 'utf8');
  afirmar(/dineroEntregado: dineroEntregadoRecibo\(totalAplicado, anticipoRegistrado\)/.test(fuente), 'recibo de transferencia');
  afirmar(/dineroEntregado: dineroEntregadoRecibo\(contextoFirmaPendiente\.totalPago, contextoFirmaPendiente\.anticipo\)/.test(fuente), 'recibo con firma');
  const sandbox = {
    console: { log() {}, warn() {}, error() {} }, Intl, Date, Map, Set, Math, Number, String, Array, Object, JSON, Promise, RegExp, Error, setTimeout, clearTimeout,
    document: { getElementById: () => null, createElement: () => ({}), addEventListener() {} },
    firebase: { initializeApp() {}, firestore: () => ({ enablePersistence: () => ({ catch() {} }) }) }
  };
  sandbox.window = sandbox;
  sandbox.EVE_MODULES = {};
  sandbox.EVE = {};
  vm.createContext(sandbox);
  for (const f of ['config.js', 'utils.js', 'pagos.js']) vm.runInContext(fs.readFileSync(path.join(RAIZ, 'js', f), 'utf8'), sandbox, { filename: f });
  const d = sandbox.EVE_PAGOS.dineroEntregadoRecibo;
  igual([d(18319, 31681), d(0.1, 0.2), d(22954.004, 77045.996), d(100, 0)], [50000, 0.3, 100000, 100], 'Pago tickets + Quedó de anticipo');
});

caso('(c) tarjeta del proveedor en CxP: mini resumen y Pagos por día con el motor y el vocabulario único', async (browser) => {
  const page = await paginaCxP(browser);
  const r = await page.evaluate(() => {
    const movs = [
      { fecha: '2026-12-01', monto: 77046, grupoPagoId: 'g1' }, { fecha: '2026-12-02', monto: -4171, grupoPagoId: 'a1' },
      { fecha: '2026-12-04', monto: -1680, grupoPagoId: 'a2', revertido: true }, { fecha: '2026-12-09', monto: 31681, grupoPagoId: 'g2' }
    ];
    const viejo = window.EVE_CXP.resumirSaldoAFavorCxP(movs);
    const motor = window.EVE_ANTICIPOS.resumenAnticiposProveedor({ saldoAFavor: movs });
    window.EVE.proveedores = [{ nombre: 'JUANA', saldoAFavor: movs }];
    const cont = document.createElement('div');
    cont.appendChild(window.EVE_CXP.crearPagosPorDiaCxP ? window.EVE_CXP.crearPagosPorDiaCxP([], 'JUANA') : document.createElement('div'));
    return { viejo, motor };
  });
  igual(r.viejo, { anticipos: 108727, aplicado: 4171, disponible: 104556, filasAnticipo: [{ fecha: '2026-12-01', monto: 77046 }, { fecha: '2026-12-09', monto: 31681 }] }, 'resumirSaldoAFavorCxP = motor');
  igual([r.motor.quedoAnticipo, r.motor.usoAnticipo, r.motor.pendiente], [108727, 4171, 104556], 'motor');
  const cxp = fs.readFileSync(path.join(RAIZ, 'js', 'cxp.js'), 'utf8');
  const cuerpo = cxp.slice(cxp.indexOf('function resumirSaldoAFavorCxP('), cxp.indexOf('function agruparPagosPorDiaCxP('));
  afirmar(cuerpo.includes('window.EVE_ANTICIPOS.resumenAnticiposProveedor') && !/anticipos \+=|aplicado -=/.test(cuerpo), 'sin cálculo paralelo');
  ["'Quedó de anticipo'", "'Uso de anticipo (sin dinero nuevo)'", "'Anticipo pendiente por surtir'", "'Pago tickets'"].forEach((t) => afirmar(cxp.includes(t), `vocabulario ${t}`));
  // Solo la parte que se muestra en la tarjeta (mini resumen y Pagos por día); la referencia guardada del abono ('Saldo a favor aplicado')
  // es un dato que identifica los usos de anticipo en Firestore y no cambia.
  const tarjeta = cxp.slice(cxp.indexOf('function resumirSaldoAFavorCxP('), cxp.indexOf('function crearTablaCuentas('));
  ["'Anticipos recibidos'", "'Saldo aplicado a tickets'", "'Saldo a favor disponible'", "'Anticipo recibido'", "'Pago con recibo'", "'Saldo a favor aplicado'", "'Saldo a favor'"].forEach((t) => afirmar(!tarjeta.includes(t), `ya no se usa ${t}`));
});

caso('(d) Flujo: al ordenar por columna, las filas de desglose quedan pegadas a su línea de recibo', async (browser) => {
  const page = await browser.newPage();
  await page.setContent('<div id="toast-container"></div><div id="main-content"></div>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; } };
    window.EVE_MODULES = {};
  });
  for (const s of ['js/config.js', 'js/utils.js', 'js/permisos.js', 'js/ordenar-tabla.js', 'js/vista-captura.js', 'js/reportes.js', 'js/flujo.js']) await page.addScriptTag({ path: path.join(RAIZ, s) });
  await page.evaluate(() => {
    const pago = (id, prov, ticket, pagado, origen, grupo, hora) => ({ id, proveedor: prov, ticket, pagado, iva: 0, fecha: '2026-12-09', origen, grupoPagoId: grupo, fechaRegistro: `2026-12-09T${hora}:00.000Z` });
    window.EVE = {
      currentUser: { username: 'admin1', permisosResueltos: { flujo: 'lectura', pagos: 'lectura', cxc: 'lectura', gastos: 'lectura' } },
      cobros: [], gastos: [{ fecha: '2026-12-09', concepto: 'Luz', montoBase: 999, fechaRegistro: '2026-12-09T10:00:00.000Z' }],
      flujoMovimientos: [{ id: 'm1', fecha: '2026-12-09', tipo: 'Aportación o préstamo', concepto: 'Aportación', importe: 500000, fechaRegistro: '2026-12-09T09:00:00.000Z' }],
      cuentasPorCobrar: [], ventas: [],
      registrosPagos: [
        pago('p1', 'JUANA', '5101', 8319, 'recibo_pendiente', 'gJ', '11'), pago('p2', 'JUANA', '5102', 10000, 'recibo_pendiente', 'gJ', '11'),
        pago('p3', 'JUANA', '', 31681, 'anticipo', 'gJ', '11'), pago('p4', 'ANA', '6001', 700, 'recibo_pendiente', 'gA', '12'),
        pago('p5', 'ANA', '', 300, 'anticipo', 'gA', '12')
      ]
    };
    window.obtenerFechaMexico = () => '2026-12-09';
    window.obtenerInicioSemana = () => '2026-12-07';
    window.obtenerInicioMes = () => '2026-12-01';
    window.EVE_MODULES.flujo.render(document.getElementById('main-content'));
  });
  await page.click('.flujo-btn-desglose >> nth=0');
  await page.click('.flujo-btn-desglose >> nth=1');
  const estructura = () => page.$$eval('#flujo-tabla tr', (trs) => trs.map((tr) => (tr.className === 'flujo-fila-desglose' ? `  ${tr.cells[2].textContent}` : tr.cells[1].textContent.replace(/Ver desglose|Ocultar desglose/, '').trim())));
  const pegadas = (lista) => {
    let recibo = null;
    return lista.every((f) => {
      if (!f.startsWith('  ')) { recibo = f.includes('(Recibo)') ? f.replace('Pago a proveedor - ', '').replace(' (Recibo)', '') : null; return true; }
      return recibo !== null && f.trim() === recibo;
    });
  };
  for (const indice of [1, 2, 6, 7]) {
    for (let vez = 0; vez < 2; vez += 1) {
      await page.click(`table.tabla-destaraje thead th >> nth=${indice}`);
      const lista = await estructura();
      afirmar(pegadas(lista), `columna ${indice}, clic ${vez + 1}: ${JSON.stringify(lista)}`);
      igual(lista.filter((f) => f.startsWith('  ')).length, 5, 'las 5 filas de desglose siguen en la tabla');
    }
  }
});

(async () => {
  const browser = await chromium.launch();
  let fallas = 0;
  for (const { nombre, fn } of casos) {
    try {
      await fn(browser);
      console.log(`OK   ${nombre}`);
    } catch (error) {
      fallas += 1;
      console.log(`FALLA ${nombre}\n      ${error.message}`);
    }
  }
  await browser.close();
  console.log(`\n${casos.length - fallas}/${casos.length} casos correctos`);
  if (fallas > 0) process.exitCode = 1;
})();
