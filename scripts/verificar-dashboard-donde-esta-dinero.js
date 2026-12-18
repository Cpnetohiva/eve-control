// Dashboard Ejecutivo de socios (../dashboard-ejecutivo/index.html, fuera de git) › Dónde está el dinero: mismas cifras que EVE Control.
//
// Dos páginas de Chromium (Playwright) con los mismos datos crudos de Firestore:
//   - EVE Control: config.js, utils.js, anticipos-proveedor.js, flujo.js y donde-esta-dinero.js, con los datos unificados como en
//     auth.js (alias de proveedor y documentos de proveedor fusionados) → EVE_DONDE_DINERO.calcularReporte;
//   - Dashboard: config.js y anticipos-proveedor.js por <script src> (los mismos archivos) y el bloque «DÓNDE ESTÁ EL DINERO» del
//     HTML real con sus ayudantes (num, fmt$2, esc, $) → dedCalcular y rDondeDinero, con los datos CRUDOS (alias sin unificar y el
//     documento de proveedor duplicado), como los lee el dashboard.
// Comprueba que el bloque principal, la comprobación con Flujo y los anticipos vivos son idénticos en varios periodos, que el dashboard
// incluye el motor (no lo copia), lee recibos_pago y pinta la sección.
// Rutas: el dashboard carga los archivos de EVE Control con un cargador en el <head> (document.write, síncrono). En local (file:) usa
// ../eve-control-v2/js/; publicado (https), https://cpnetohiva.github.io/eve-control/js/. Un caso abre el <head> real con los dos
// protocolos (file: con un HTML temporal junto al dashboard; https con las peticiones interceptadas y servidas desde js/ local).
//
// Uso: node scripts/verificar-dashboard-donde-esta-dinero.js [ruta/index.html]   (código de salida 1 si algo falla)

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { escenario } = require('./verificar-anticipos-fase2');

const RAIZ = path.join(__dirname, '..');
const HTML_RUTA = path.resolve(process.argv[2] || path.join(RAIZ, '..', 'dashboard-ejecutivo', 'index.html'));
const HOY = '2026-12-17';

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const igual = (real, esperado, m) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);

if (!fs.existsSync(HTML_RUTA)) { console.error(`No existe ${HTML_RUTA}`); process.exit(1); }
const html = fs.readFileSync(HTML_RUTA, 'utf8');

const BASE_LOCAL = '../eve-control-v2/js/';
const BASE_PUBLICADA = 'https://cpnetohiva.github.io/eve-control/js/';
// El cargador del <head>: su <script> completo y la lista de archivos en el orden en que los carga.
function cargadorDashboard() {
  const m = html.match(/<script>\s*window\.EVE_JS_BASE=[\s\S]*?<\/script>/);
  if (!m) throw new Error('No se encontró el cargador window.EVE_JS_BASE en el <head> del dashboard');
  const lista = m[0].match(/\[((?:'[^']+',?)+)\]\.forEach/);
  if (!lista) throw new Error('No se encontró la lista de archivos del cargador');
  return { script: m[0], archivos: lista[1].split(',').map((x) => x.replace(/'/g, '')) };
}

function lineaQueEmpieza(prefijo) {
  const linea = html.split('\n').find((l) => l.startsWith(prefijo));
  if (!linea) throw new Error(`No se encontró «${prefijo}» en el dashboard`);
  return linea;
}
function bloqueDondeDinero() {
  const ini = html.indexOf('/* ---------- DÓNDE ESTÁ EL DINERO');
  const fin = html.indexOf('/* ---------- NAV ---------- */');
  if (ini < 0 || fin < ini) throw new Error('No se encontró el bloque DÓNDE ESTÁ EL DINERO en el dashboard');
  return html.slice(ini, fin);
}

// Datos crudos: los del escenario, con pagos espejo de cada recibo, un recibo de LUIS con IVA, un alias (J.ENRIQUE) en recibos y pagos y
// el saldo a favor de JOSE ENRIQUE repartido en dos documentos (uno con el alias) con un movimiento copiado en ambos.
function datosCrudos() {
  const e = escenario();
  e.recibos.forEach((r) => {
    e.pagos.push({ id: `p-${r.id}`, proveedor: r.proveedor, ticket: r.tickets[0].ticket, pagado: r.totalPago, iva: 0, fecha: r.fecha, origen: 'recibo_pendiente', grupoPagoId: r.grupoPagoId, fechaRegistro: `${r.fecha}T17:00:00.000Z` });
    if (r.anticipo > 0) e.pagos.push({ id: `pa-${r.id}`, proveedor: r.proveedor, ticket: '', pagado: r.anticipo, fecha: r.fecha, origen: 'anticipo', grupoPagoId: r.grupoPagoId, fechaRegistro: `${r.fecha}T17:00:01.000Z` });
  });
  e.recibos.push({ id: 'r-luis', proveedor: 'LUIS', fecha: '2026-12-10', grupoPagoId: 'g-luis', timestamp: '2026-12-10T17:00:00.000Z', formaPago: 'efectivo', tickets: [{ ticket: '8001', monto: 1160 }], totalPago: 1160, anticipo: 0 });
  e.pagos.push({ id: 'p-luis', proveedor: 'LUIS', ticket: '8001', pagado: 1160, iva: 160, fecha: '2026-12-10', origen: 'recibo_pendiente', grupoPagoId: 'g-luis', fechaRegistro: '2026-12-10T17:00:00.000Z' });
  e.recibos.push({ id: 'r-je', proveedor: 'J.ENRIQUE', fecha: '2026-12-08', grupoPagoId: 'g-je', timestamp: '2026-12-08T17:00:00.000Z', formaPago: 'efectivo', tickets: [{ ticket: '7001', monto: 2500 }], totalPago: 2500, anticipo: 4000 });
  e.pagos.push({ id: 'p-je', proveedor: 'J.ENRIQUE', ticket: '7001', pagado: 2500, iva: 0, fecha: '2026-12-08', origen: 'recibo_pendiente', grupoPagoId: 'g-je', fechaRegistro: '2026-12-08T17:00:00.000Z' });
  e.pagos.push({ id: 'pa-je', proveedor: 'J.ENRIQUE', ticket: '', pagado: 4000, fecha: '2026-12-08', origen: 'anticipo', grupoPagoId: 'g-je', fechaRegistro: '2026-12-08T17:00:01.000Z' });
  const movJE = { fecha: '2026-12-08', monto: 4000, motivo: 'Anticipo en recibo', grupoPagoId: 'g-je' };
  e.proveedores.push({ id: 'JOSE ENRIQUE', nombre: 'JOSE ENRIQUE', saldoAFavor: [movJE, { fecha: '2026-12-12', monto: -1500, motivo: 'Aplicado automáticamente a CxP del ticket 7002', grupoPagoId: 'a-je' }] });
  e.proveedores.push({ id: 'J.ENRIQUE', nombre: 'J.ENRIQUE', saldoAFavor: [{ ...movJE }] });
  return e;
}

async function paginaEVE(browser, datos) {
  const page = await browser.newPage();
  await page.setContent('<div id="toast-container"></div><div id="main-content"></div>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; } };
    window.EVE_MODULES = {};
  });
  for (const s of ['js/config.js', 'js/utils.js', 'js/ordenar-tabla.js', 'js/anticipos-proveedor.js', 'js/cobros-agrupados.js', 'js/flujo.js', 'js/donde-esta-dinero.js']) {
    await page.addScriptTag({ path: path.join(RAIZ, s) });
  }
  await page.evaluate(({ datos, hoy }) => {
    window.obtenerFechaMexico = () => hoy;
    // Igual que auth.js al cargar: alias unificados y documentos de proveedor fusionados.
    window.unificarProveedorEnRegistros(datos.pagos);
    window.unificarProveedorEnRegistros(datos.recibos);
    window.EVE = { registrosPagos: datos.pagos, proveedores: window.fusionarProveedoresDuplicados(datos.proveedores), flujoMovimientos: datos.flujo || [],
      cobros: datos.cobros || [], gastos: datos.gastos || [], cuentasPorCobrar: [], ventas: [] };
    window.__recibos = datos.recibos;
  }, { datos, hoy: HOY });
  return page;
}

async function paginaDashboard(browser, datos) {
  const page = await browser.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.setContent('<div id="p-dinero"></div>');
  await page.evaluate(() => {
    window.firebase = { apps: [], initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; } };
  });
  // Lo mismo que hace el cargador del <head> en local (file:): window.EVE_MODULES y los archivos de ../eve-control-v2/js/, en su orden.
  // (document.write no sirve después de cargar la página; el cargador real se prueba aparte con los dos protocolos.)
  await page.evaluate((base) => { window.EVE_JS_BASE = base; window.EVE_MODULES = window.EVE_MODULES || {}; }, BASE_LOCAL);
  const rutas = cargadorDashboard().archivos.map((a) => path.resolve(path.dirname(HTML_RUTA), BASE_LOCAL, a));
  for (const ruta of rutas) await page.addScriptTag({ path: ruta });
  const ayudantes = ['const num = ', 'const fmt$2 = ', 'const esc = ', 'const $ = '].map(lineaQueEmpieza).join('\n');
  await page.addScriptTag({ content: `${ayudantes}\nconst HOY = ${JSON.stringify(HOY)};\nlet DB = null;\n${bloqueDondeDinero()}\nwindow.__dash = { dedCalcular, dedV2, rDondeDinero, fijarDB: (d) => { DB = d; }, filtros: (f) => { DED_FILTROS = f; } };` });
  await page.evaluate((d) => window.__dash.fijarDB(d), datos);
  page.errores = errores;
  page.rutas = rutas;
  return page;
}

const PERIODOS = [
  { periodo: 'semana', desde: '', hasta: '' },
  { periodo: 'semana_pasada', desde: '', hasta: '' },
  { periodo: 'mes', desde: '', hasta: '' },
  { periodo: 'mes_pasado', desde: '', hasta: '' },
  { periodo: 'personalizado', desde: '2026-12-01', hasta: '2026-12-13' },
  { periodo: 'personalizado', desde: '2026-10-01', hasta: '2026-12-31' }
];

const resumen = (r) => ({
  desde: r.desde, hasta: r.hasta, anticiposInicio: r.anticiposInicio, dineroEntregado: r.dineroEntregado, pagoTickets: r.pagoTickets,
  usoAnticipo: r.usoAnticipo, otrosAnticipos: r.otrosAnticipos, anticiposFinal: r.anticiposFinal, cuadra: r.cuadra, diferencia: r.diferencia,
  vivos: r.vivos, totalVivos: r.totalVivos,
  flujo: { dineroEntregado: r.flujo.dineroEntregado, salidasFlujo: r.flujo.salidasFlujo, ivaPagos: r.flujo.ivaPagos, diferencia: r.flujo.diferencia, cuadra: r.flujo.cuadra }
});

caso('el dashboard incluye el motor y config.js de EVE Control (no los copia) y lee recibos_pago', async () => {
  const { script, archivos } = cargadorDashboard();
  igual(archivos, ['config.js', 'anticipos-proveedor.js', 'utils.js', 'cobros-agrupados.js', 'flujo.js'], 'archivos del cargador, en orden');
  afirmar(script.includes(`location.protocol==='file:'?'${BASE_LOCAL}':'${BASE_PUBLICADA}'`), 'base: file: → ../eve-control-v2/js/; otro → GitHub Pages');
  afirmar(/window\.EVE_MODULES=window\.EVE_MODULES\|\|\{\}/.test(script) && script.indexOf('EVE_MODULES') < script.indexOf('document.write'), 'stub EVE_MODULES antes de cargar utils.js y flujo.js');
  afirmar(html.indexOf(script) < html.indexOf('</head>'), 'el cargador va en el <head>, antes del script principal');
  afirmar(!/<script src="\.\.\/eve-control-v2\//.test(html), 'ya no quedan <script src> con la ruta relativa fija');
  afirmar(!html.includes("(../eve-control-v2/js/anticipos-proveedor.js)") && !html.includes("(../eve-control-v2/js/flujo.js)"), 'los avisos no muestran la ruta vieja fija');
  archivos.forEach((a) => afirmar(fs.existsSync(path.resolve(path.dirname(HTML_RUTA), BASE_LOCAL, a)), `existe ${BASE_LOCAL}${a}`));
  afirmar(!/function (calcularAnticiposProveedor|dondeEstaElDinero|estadoCuentaProveedor|anticipoMasAntiguoSinSurtir)\b/.test(html), 'el dashboard no copia funciones del motor');
  afirmar(/recibos:'recibos_pago'/.test(html), 'COLS incluye recibos_pago');
  afirmar(html.includes('<button data-p="dinero">') && html.includes('<section class="panel" id="p-dinero"></section>'), 'pestaña y panel');
  afirmar(/try\{ rDondeDinero\(\); \}catch/.test(html), 'renderAll pinta la sección');
});

// HTML mínimo con el cargador real del <head> y, después, un script que hace las veces del principal: anota qué quedó definido.
function htmlCargador() {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<script>window.firebase = { apps: [], initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; } };</script>
${cargadorDashboard().script}
<script>window.__listo = { base: window.EVE_JS_BASE, anticipos: typeof (window.EVE_ANTICIPOS || {}).calcularDondeEstaElDinero,
  flujo: typeof (window.EVE_FLUJO || {}).calcularAcumuladoAlCierre, cobros: typeof window.EVE_COBROS_AGRUPADOS, alias: typeof window.unificarProveedorEnRegistros };</script>
</head><body></body></html>`;
}
const ESPERADO_CARGA = { anticipos: 'function', flujo: 'function', cobros: 'object', alias: 'function' };

caso('cargador del <head>: con file: carga ../eve-control-v2/js/ y con https carga GitHub Pages; EVE_ANTICIPOS y EVE_FLUJO listos antes del script principal', async (browser) => {
  // file: — HTML temporal en la carpeta del dashboard, para que ../eve-control-v2/js/ resuelva igual que index.html.
  const temporal = path.join(path.dirname(HTML_RUTA), `.prueba-cargador-${process.pid}.html`);
  fs.writeFileSync(temporal, htmlCargador());
  try {
    const page = await browser.newPage();
    const errores = [];
    page.on('pageerror', (e) => errores.push(e.message));
    const pedidas = [];
    page.on('request', (r) => pedidas.push(r.url()));
    await page.goto(`file:///${temporal.replace(/\\/g, '/')}`);
    const r = await page.evaluate(() => window.__listo);
    igual({ ...r, base: undefined }, { ...ESPERADO_CARGA, base: undefined }, 'file: motores definidos');
    igual(r.base, BASE_LOCAL, 'file: base local');
    const js = pedidas.filter((u) => u.endsWith('.js')).map((u) => u.split('/').slice(-3).join('/'));
    igual(js, ['eve-control-v2/js/config.js', 'eve-control-v2/js/anticipos-proveedor.js', 'eve-control-v2/js/utils.js', 'eve-control-v2/js/cobros-agrupados.js', 'eve-control-v2/js/flujo.js'], 'file: archivos y orden');
    igual(errores, [], 'file: errores de JS');
    await page.close();
  } finally {
    fs.unlinkSync(temporal);
  }
  // https — la página y los archivos de EVE Control se sirven desde aquí (js/ local), sin red; se registra cada URL pedida.
  const page = await browser.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  const servidas = [];
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url === 'https://cpnetohiva.github.io/dashboard-ejecutivo/') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: htmlCargador() });
    if (url.startsWith(BASE_PUBLICADA)) {
      servidas.push(url.slice(BASE_PUBLICADA.length));
      return route.fulfill({ contentType: 'application/javascript; charset=utf-8', body: fs.readFileSync(path.join(RAIZ, 'js', url.slice(BASE_PUBLICADA.length)), 'utf8') });
    }
    return route.abort();
  });
  await page.goto('https://cpnetohiva.github.io/dashboard-ejecutivo/');
  const r = await page.evaluate(() => window.__listo);
  igual({ ...r, base: undefined }, { ...ESPERADO_CARGA, base: undefined }, 'https: motores definidos');
  igual(r.base, BASE_PUBLICADA, 'https: base de GitHub Pages');
  igual(servidas, ['config.js', 'anticipos-proveedor.js', 'utils.js', 'cobros-agrupados.js', 'flujo.js'], 'https: archivos y orden');
  igual(errores, [], 'https: errores de JS');
  await page.close();
});

caso('cifras idénticas a EVE Control en todos los periodos (con alias y documento de proveedor duplicado)', async (browser) => {
  const eve = await paginaEVE(browser, datosCrudos());
  const dash = await paginaDashboard(browser, datosCrudos());
  for (const f of PERIODOS) {
    const a = await eve.evaluate((filtros) => window.EVE_DONDE_DINERO.calcularReporte(window.__recibos, filtros), f);
    const b = await dash.evaluate((filtros) => window.__dash.dedCalcular(DB, filtros, HOY), f);
    igual(resumen(b), resumen(a), `periodo ${f.periodo} ${f.desde}`);
  }
  igual(dash.errores, [], 'errores en el dashboard');
});

// v2: cobros, gastos y movimientos manuales (con formas de pago) para comparar cobrado, gastos, otros y disponible.
function datosV2() {
  const e = datosCrudos();
  e.cobros = [
    { id: 'c1', cliente: 'ACME', pagado: 60000, iva: 0, fecha: '2026-12-09', referencia: 'Efectivo', grupoPagoId: 'gc1', origen: 'cxc_cobro_general' },
    { id: 'c2', cliente: 'ACME', pagado: 46400, iva: 6400, fecha: '2026-12-10', referencia: 'Transferencia', grupoPagoId: 'gc2', origen: 'cxc_cobro_general' },
    { id: 'c3', cliente: 'BETA', pagado: 500, fecha: '2026-12-10', referencia: 'Efectivo', revertido: true }
  ];
  e.gastos = [{ id: 'g1', concepto: 'Renta', beneficiario: 'X', montoBase: 16000, iva: 0, fecha: '2026-12-11', formaPago: 'Transferencia' }, { id: 'g2', concepto: 'Diésel', montoBase: 4000, fecha: '2026-12-11' }];
  e.flujo = [{ id: 'm0', tipo: 'Saldo inicial', importe: 90000, fecha: '2026-12-01' }, { id: 'm1', tipo: 'Aportación o préstamo', importe: 2500, fecha: '2026-12-12' }];
  e.recibos.forEach((r, i) => { if (i % 2) r.formaPago = 'transferencia'; });
  return e;
}
const resumenV2 = (v) => ({ fechaInicio: v.fechaInicio, inicio: v.inicio, cobrado: v.cobrado, material: v.material, gastos: v.gastos, otros: v.otros, resultadoPeriodo: v.resultadoPeriodo, disponible: v.disponible, flujo: v.flujo });

caso('v2: cobrado, material, gastos, otros y disponible (efectivo / bancos) idénticos a EVE Control en todos los periodos', async (browser) => {
  const eve = await paginaEVE(browser, datosV2());
  const dash = await paginaDashboard(browser, datosV2());
  for (const f of PERIODOS) {
    const a = await eve.evaluate((filtros) => window.EVE_DONDE_DINERO.calcularReporte(window.__recibos, filtros).v2, f);
    const b = await dash.evaluate((filtros) => { const r = window.__dash.dedCalcular(DB, filtros, HOY); return window.__dash.dedV2(DB, { desde: r.desde, hasta: r.hasta }); }, f);
    igual(resumenV2(b), resumenV2(a), `periodo ${f.periodo} ${f.desde}`);
    afirmar(a.flujo.cuadra, `disponible = acumulado del Flujo al cierre (${f.periodo} ${f.desde})`);
  }
  const dic = await dash.evaluate(() => { window.__dash.filtros({ periodo: 'personalizado', desde: '2026-12-01', hasta: '2026-12-13' }); window.__dash.rDondeDinero();
    return { cajas: document.getElementById('ded2Cajas').textContent, neto: document.getElementById('ded2Neto').textContent, resultado: document.getElementById('ded2Resultado').textContent, renglones: Array.from(document.querySelectorAll('#ded2 summary b')).map((b) => b.textContent) }; });
  igual(dic.renglones, ['Dinero al inicio del periodo', 'Se cobró', 'Se pagó material', 'Se pagaron gastos', 'Otros movimientos', 'Dinero disponible al 13/12/2026'], 'renglones en el dashboard (mismo orden que EVE Control)');
  afirmar(dic.neto.includes('coincide con el acumulado del Flujo de efectivo al 13/12/2026'), `comprobación: ${dic.neto}`);
  afirmar(dic.resultado.startsWith('Resultado del periodo: '), `resultado del periodo: ${dic.resultado}`);
  igual(dash.errores, [], 'errores en el dashboard');
});

// Formas de pago del 18/12/2026 y traspaso entre cajas: el dashboard da lo mismo que EVE Control y muestra el traspaso como informativo.
function datosFormasNuevas() {
  const e = datosV2();
  e.cobros[1].referencia = 'Transferencia terceros';
  e.cobros.push({ id: 'c4', cliente: 'ENVASES PLASTICOS', pagado: 7000, iva: 0, fecha: '2026-12-10', referencia: 'Transferencia empresa', grupoPagoId: 'gc4', origen: 'cxc_cobro_general' });
  e.flujo.push({ id: 't1', tipo: 'Traspaso entre cajas', direccion: 'Bancos a Efectivo', importe: 3000, fecha: '2026-12-11', concepto: 'Retiro' });
  return e;
}

caso('formas nuevas y traspaso entre cajas: idénticos a EVE Control; el traspaso se lista como informativo y no cambia el total', async (browser) => {
  const eve = await paginaEVE(browser, datosFormasNuevas());
  const dash = await paginaDashboard(browser, datosFormasNuevas());
  const f = { periodo: 'personalizado', desde: '2026-12-01', hasta: '2026-12-13' };
  const a = await eve.evaluate((filtros) => window.EVE_DONDE_DINERO.calcularReporte(window.__recibos, filtros).v2, f);
  const b = await dash.evaluate((filtros) => { const r = window.__dash.dedCalcular(DB, filtros, HOY); return window.__dash.dedV2(DB, { desde: r.desde, hasta: r.hasta }); }, f);
  igual(resumenV2(b), resumenV2(a), 'mismas cifras');
  afirmar(a.flujo.cuadra, 'cuadra con el acumulado del Flujo');
  const sinTraspaso = await paginaEVE(browser, { ...datosFormasNuevas(), flujo: datosFormasNuevas().flujo.filter((m) => m.id !== 't1') });
  const c = await sinTraspaso.evaluate((filtros) => window.EVE_DONDE_DINERO.calcularReporte(window.__recibos, filtros).v2, f);
  igual([a.disponible.total, a.disponible.efectivo - c.disponible.efectivo, c.disponible.bancos - a.disponible.bancos], [c.disponible.total, 3000, 3000], 'el traspaso solo mueve 3,000 de bancos a efectivo');
  const html = await dash.evaluate(() => { window.__dash.filtros({ periodo: 'personalizado', desde: '2026-12-01', hasta: '2026-12-13' }); window.__dash.rDondeDinero();
    return document.querySelector('.ded2-otros') ? document.querySelector('.ded2-otros').textContent : ''; });
  afirmar(html.includes('Traspaso entre cajas (informativo)') && html.includes('Bancos a Efectivo'), `detalle de Otros en el dashboard: ${html.slice(0, 300)}`);
  const cobrado = await dash.evaluate(() => document.querySelector('.ded2-cobrado').textContent);
  afirmar(cobrado.includes('Transferencia terceros') && cobrado.includes('Transferencia empresa'), 'formas nuevas en el detalle de Se cobró');
  igual(dash.errores, [], 'errores en el dashboard');
});

caso('diciembre 01/12 a 13/12 en el dashboard: cifras de la Tarea 2 y JOSE ENRIQUE unificado', async (browser) => {
  const dash = await paginaDashboard(browser, datosCrudos());
  const r = await dash.evaluate(() => window.__dash.dedCalcular(DB, { periodo: 'personalizado', desde: '2026-12-01', hasta: '2026-12-13' }, HOY));
  igual([r.anticiposInicio, r.dineroEntregado, r.pagoTickets, r.usoAnticipo, r.anticiposFinal, r.cuadra], [3000, 166868, 54141, 110227, 5500, true], 'bloque');
  igual(r.vivos.map((v) => [v.proveedor, v.pendiente]), [['PEDRO', 3000], ['JOSE ENRIQUE', 2500]], 'vivos con el alias unificado y sin duplicar el movimiento copiado');
  igual([r.flujo.cuadra, r.flujo.salidasFlujo, r.flujo.ivaPagos], [true, 166708, 160], 'comprobación con Flujo');
});

caso('la sección se pinta: bloque, comprobación y anticipos vivos; selector Esta semana por defecto', async (browser) => {
  const dash = await paginaDashboard(browser, datosCrudos());
  await dash.evaluate(() => { window.__dash.filtros({ periodo: 'personalizado', desde: '2026-12-01', hasta: '2026-12-13' }); window.__dash.rDondeDinero(); });
  const filas = await dash.$$eval('#dedBloque tr', (trs) => trs.map((tr) => tr.cells[1].textContent));
  igual(filas, ['$3,000.00', '$166,868.00', '$54,141.00', '$110,227.00', '$5,500.00'], 'bloque');
  afirmar((await dash.$eval('#dedFlujo', (p) => p.textContent)).includes('Cuadra.'), 'comprobación');
  igual(await dash.$$eval('#dedVivos tbody tr', (trs) => trs.map((tr) => tr.cells[0].textContent)), ['PEDRO', 'JOSE ENRIQUE'], 'vivos');
  igual(await dash.$$eval('#dedPeriodo option', (o) => o.map((x) => x.textContent)), ['Esta semana', 'Semana pasada', 'Este mes', 'Mes pasado', 'Personalizado'], 'periodos');
  afirmar(/let DED_FILTROS=\{periodo:'semana'/.test(html), 'Esta semana por defecto');
  igual(dash.errores, [], 'errores');
});

caso('sin permiso para leer recibos_pago (u otra fuente): aviso en lugar de cifras incompletas', async (browser) => {
  const dash = await paginaDashboard(browser, datosCrudos());
  await dash.evaluate(() => { window.COL_FALLAS = ['recibos_pago']; window.__dash.rDondeDinero(); });
  const texto = await dash.$eval('#p-dinero', (el) => el.textContent);
  afirmar(texto.includes('necesita leer recibos_pago') && !texto.includes('$'), `aviso: ${texto}`);
  igual(await dash.$('#dedBloque'), null, 'sin bloque de cifras');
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
