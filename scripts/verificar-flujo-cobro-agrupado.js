// Flujo de efectivo: las entradas de un mismo COBRO de cliente (folios + sobrante, misma clave que el listado de Cobros) van en UNA
// línea «Cobro - CLIENTE» con Ver desglose, con la misma mecánica que los recibos de pago (agruparMovimientosFlujoPorRecibo, filas
// ligadas al ordenar, exportaciones). Saldo corrido, totales y KPI no cambian. La Vista para captura respeta los desgloses abiertos.
//
// Parte 1 (vm): js/flujo.js + js/cobros-agrupados.js con las cifras de diciembre (HUEVO SAN JUAN, ENVASES PLASTICOS).
// Parte 2 (Chromium con Playwright): tabla, Ver desglose, orden por columna y Vista para captura.
//
// Uso: node scripts/verificar-flujo-cobro-agrupado.js   (código de salida 1 si algo falla)

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..');
const leer = (ruta) => fs.readFileSync(path.join(RAIZ, ruta), 'utf8');

const cobro = (id, cliente, folio, pagado, fecha, forma, hora, grupo, extra) => ({
  id, cxcId: 'cx' + id, ventaId: 'v' + id, folio, cliente, material: 'PEAD', cantidad: 1000, pagado, iva: 0, fecha, referencia: forma,
  origen: 'cxc_cobro_general', revertido: false, grupoPagoId: grupo, fechaRegistro: `${fecha}T${hora}.000Z`, ...extra
});

const DATOS = {
  cobros: [
    cobro('h93', 'HUEVO SAN JUAN', 'V-2026-093', 92778, '2026-12-10', 'Cheque', '17:00:00', 'g-huevo'),
    cobro('mp', 'MP RECYCLING', 'V-2026-091', 50000, '2026-12-10', 'Transferencia', '17:00:01', 'g-mp'),
    cobro('h87', 'HUEVO SAN JUAN', 'V-2026-087', 303222, '2026-12-10', 'Cheque', '17:00:02', 'g-huevo'),
    cobro('e92', 'ENVASES PLASTICOS', 'V-2026-092', 65940, '2026-12-11', 'Transferencia', '15:00:00', 'g-env'),
    cobro('e90', 'ENVASES PLASTICOS', 'V-2026-090', 67620, '2026-12-11', 'Transferencia', '15:00:00', 'g-env'),
    cobro('ac', 'ACME', 'V-2026-095', 1000, '2026-12-11', 'Efectivo', '16:00:00', 'g-acme'),
    { id: 'an', cxcId: '', folio: 'V-2026-095', cliente: 'ACME', material: '', cantidad: 0, pagado: 500, fecha: '2026-12-11', referencia: 'Efectivo', origen: 'anticipo', revertido: false, grupoPagoId: 'g-acme', fechaRegistro: '2026-12-11T16:00:00.000Z' },
    // Histórico sin grupoPagoId: dos folios del mismo cliente, misma forma, registrados a 40 s.
    cobro('o1', 'VIEJO', 'V-2026-010', 100, '2026-12-11', 'Efectivo', '10:00:00', undefined),
    cobro('o2', 'VIEJO', 'V-2026-011', 200, '2026-12-11', 'Efectivo', '10:00:40', undefined)
  ],
  registrosPagos: [],
  gastos: [{ id: 'g1', fecha: '2026-12-10', concepto: 'Diésel', beneficiario: 'GASOLINERA', montoBase: 500, iva: 0, fechaRegistro: '2026-12-10T18:00:00.000Z' }],
  flujoMovimientos: [{ id: 'm1', fecha: '2026-09-01', tipo: 'Saldo inicial', concepto: 'Caja', importe: 200000, fechaRegistro: '2026-09-01T08:00:00.000Z' }]
};

function crearContexto(conMotor = true) {
  const window = { EVE_MODULES: {} };
  window.window = window;
  window.EVE = {};
  const ctx = vm.createContext({
    window, console: { log() {}, warn() {}, error() {} }, Intl, Date, Map, Set, Math, Number, String, Array, Object, JSON, Promise, RegExp, Error, setTimeout,
    firebase: { initializeApp() {}, firestore: () => ({ enablePersistence: () => ({ catch() {} }) }) },
    document: { getElementById: () => null, createElement: () => ({}) }
  });
  const archivos = ['config.js', 'utils.js', 'permisos.js', ...(conMotor ? ['cobros-agrupados.js'] : []), 'flujo.js'];
  for (const f of archivos) vm.runInContext(leer(`js/${f}`), ctx, { filename: f });
  return window;
}

const movimientosBase = (w) => w.EVE_FLUJO.construirMovimientosFlujo({ cobros: DATOS.cobros, pagos: DATOS.registrosPagos, gastos: DATOS.gastos, movimientosManuales: DATOS.flujoMovimientos });

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const igual = (real, esperado, m) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);
const dia = (lista, fecha) => lista.filter((m) => m.fecha === fecha);

caso('10/12/2026: una línea «Cobro - HUEVO SAN JUAN» de 396,000.00 aunque MP RECYCLING quedó en medio; saldo del día idéntico', () => {
  const w = crearContexto();
  const movs = movimientosBase(w);
  const lineas = w.EVE_FLUJO.agruparMovimientosFlujoPorRecibo(movs);
  const huevo = dia(lineas, '2026-12-10').filter((m) => m.contraparte === 'HUEVO SAN JUAN');
  igual(huevo.map((m) => [m.origen, m.concepto, m.folio, m.entrada]), [['cobro_agrupado', 'Cobro - HUEVO SAN JUAN', '2 folios', 396000]], 'línea de HUEVO');
  igual(huevo[0].detalle.map((d) => [d.folio, d.entrada]), [['V-2026-093', 92778], ['V-2026-087', 303222]], 'desglose');
  igual(dia(lineas, '2026-12-10').filter((m) => m.contraparte === 'MP RECYCLING').map((m) => [m.concepto, m.entrada]), [['Cobro', 50000]], 'MP RECYCLING sigue igual');
  igual(dia(lineas, '2026-12-10').slice(-1)[0].saldo, dia(movs, '2026-12-10').slice(-1)[0].saldo, 'saldo al cierre del día: agrupado = sin agrupar');
  igual(huevo[0].saldo, 200000 + 92778 + 50000 + 303222, 'la línea lleva el saldo de su último movimiento');
});

caso('11/12/2026: ENVASES PLASTICOS 133,560.00 (2 folios), ACME con sobrante «1 folio + a favor» e histórico sin grupoPagoId agrupado', () => {
  const w = crearContexto();
  const movs = movimientosBase(w);
  const lineas = dia(w.EVE_FLUJO.agruparMovimientosFlujoPorRecibo(movs), '2026-12-11');
  const de = (c) => lineas.filter((m) => m.contraparte === c).map((m) => [m.concepto, m.folio, m.entrada]);
  igual(de('ENVASES PLASTICOS'), [['Cobro - ENVASES PLASTICOS', '2 folios', 133560]], 'ENVASES');
  igual(de('ACME'), [['Cobro - ACME', '1 folio + a favor', 1500]], 'ACME con sobrante');
  igual(de('VIEJO'), [['Cobro - VIEJO', '2 folios', 300]], 'histórico (≤120 s)');
  igual(lineas.slice(-1)[0].saldo, dia(movs, '2026-12-11').slice(-1)[0].saldo, 'saldo al cierre del día');
});

caso('totales y acumulado no cambian; sin el motor cargado agrupa por grupoPagoId', () => {
  const w = crearContexto();
  const movs = movimientosBase(w);
  const lineas = w.EVE_FLUJO.agruparMovimientosFlujoPorRecibo(movs);
  igual(w.EVE_FLUJO.calcularTotalesFlujo(lineas), w.EVE_FLUJO.calcularTotalesFlujo(movs), 'totales');
  igual(w.EVE_FLUJO.calcularAcumuladoAlCierre(movs, '2026-12-11'), 200000 + 396000 + 50000 - 500 + 133560 + 1500 + 300, 'acumulado al cierre');
  const sin = crearContexto(false);
  const lineasSin = sin.EVE_FLUJO.agruparMovimientosFlujoPorRecibo(movimientosBase(sin));
  afirmar(lineasSin.some((m) => m.concepto === 'Cobro - HUEVO SAN JUAN' && m.entrada === 396000), 'sin motor: HUEVO agrupado por grupoPagoId');
  afirmar(!lineasSin.some((m) => m.concepto === 'Cobro - VIEJO'), 'sin motor: el histórico no se agrupa');
});

caso('exportaciones: agrupadas por defecto; con desglose, filas marcadas y totales sin doble conteo', () => {
  const w = crearContexto();
  const movs = movimientosBase(w);
  const lineas = w.EVE_FLUJO.agruparMovimientosFlujoPorRecibo(movs);
  const totales = w.EVE_FLUJO.calcularTotalesFlujo(movs);
  const periodo = { etiquetaReporte: 'X', etiquetaPeriodo: 'Y' };
  const txt = w.EVE_FLUJO.generarTXTFlujo(lineas, periodo, totales, 0);
  afirmar(txt.includes('Cobro - HUEVO SAN JUAN') && !txt.includes('↳'), 'TXT agrupado');
  const csv = w.EVE_FLUJO.construirFilasCSVFlujo(w.EVE_FLUJO.expandirDesgloseFlujo(lineas), totales, 0);
  const i = csv.findIndex((f) => f.Concepto === 'Cobro - HUEVO SAN JUAN');
  igual(csv.slice(i + 1, i + 3).map((f) => [f.Concepto, f.Folio, f.Origen]), [['↳ Cobro', 'V-2026-093', 'desglose (cobro)'], ['↳ Cobro', 'V-2026-087', 'desglose (cobro)']], 'desglose en CSV');
  igual(csv.find((f) => f.Concepto === 'TOTAL ENTRADAS').Entrada, totales.entradas, 'total de entradas sin el desglose');
});

caso('folios distintos (datos reales): HUEVO SAN JUAN 02/12 «3 folios» 495,000.00; MP RECYCLING 10/12 y RAFIA Y EMPAQUES 11/12 «1 folio»; saldo sin cambio', () => {
  const w = crearContexto();
  const cobros = [
    cobro('p1', 'HUEVO SAN JUAN', 'V-2026-081', 55392, '2026-12-02', 'Cheque', '18:00:00', 'g-h02'),
    cobro('p2', 'HUEVO SAN JUAN', 'V-2026-083', 360600, '2026-12-02', 'Cheque', '18:00:00', 'g-h02'),
    cobro('p3', 'HUEVO SAN JUAN', 'V-2026-087', 68928, '2026-12-02', 'Cheque', '18:00:00', 'g-h02'),
    cobro('p4', 'HUEVO SAN JUAN', 'V-2026-083', 10080, '2026-12-02', 'Cheque', '18:00:00', 'g-h02', { material: 'PP' }),
    cobro('q1', 'MP RECYCLING', 'V-2026-094', 34215.10, '2026-12-10', 'Efectivo', '16:00:00', 'g-mp10'),
    cobro('q2', 'MP RECYCLING', 'V-2026-094', 87346.56, '2026-12-10', 'Efectivo', '16:00:00', 'g-mp10', { material: 'PET' }),
    cobro('r1', 'RAFIA Y EMPAQUES', 'V-2026-071', 5103, '2026-12-11', 'Transferencia', '16:00:00', 'g-raf'),
    cobro('r2', 'RAFIA Y EMPAQUES', 'V-2026-071', 4347, '2026-12-11', 'Transferencia', '16:00:00', 'g-raf', { material: 'PP' })
  ];
  const movs = w.EVE_FLUJO.construirMovimientosFlujo({ cobros, pagos: [], gastos: [], movimientosManuales: DATOS.flujoMovimientos });
  const lineas = w.EVE_FLUJO.agruparMovimientosFlujoPorRecibo(movs);
  igual(lineas.filter((m) => m.origen === 'cobro_agrupado').map((m) => [m.concepto, m.folio, m.entrada, m.detalle.length]), [
    ['Cobro - HUEVO SAN JUAN', '3 folios', 495000, 4], ['Cobro - MP RECYCLING', '1 folio', 121561.66, 2], ['Cobro - RAFIA Y EMPAQUES', '1 folio', 9450, 2]
  ], 'líneas con folios distintos');
  igual(lineas.slice(-1)[0].saldo, movs.slice(-1)[0].saldo, 'saldo final: agrupado = sin agrupar');
  igual(w.EVE_FLUJO.calcularTotalesFlujo(movs).entradas, 626011.66, 'total de entradas sin cambio');
});

// ── Pantalla ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const SCRIPTS = ['js/config.js', 'js/utils.js', 'js/permisos.js', 'js/ordenar-tabla.js', 'js/vista-captura.js', 'js/reportes.js', 'js/cobros-agrupados.js', 'js/flujo.js'];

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
    window.obtenerFechaMexico = () => '2026-12-10';
    window.obtenerInicioSemana = () => '2026-12-07';
    window.obtenerInicioMes = () => '2026-12-01';
    window.EVE_MODULES.flujo.render(document.getElementById('main-content'));
  }, DATOS);
  page.errores = errores;
  return page;
}

const filasTabla = (page) => page.$$eval('#flujo-tabla tr', (trs) => trs.map((tr) => ({
  clase: tr.className, visible: tr.style.display !== 'none', textos: Array.from(tr.cells).slice(0, 8).map((c) => c.textContent.trim())
})));

caso('pantalla (Hoy 10/12): una línea de cobro con Ver desglose; el desglose viaja pegado al ordenar por Entrada', async (browser) => {
  const page = await nuevaPagina(browser);
  const filas = await filasTabla(page);
  const linea = filas.filter((f) => f.clase.includes('flujo-fila-cobro'));
  igual(linea.map((f) => [f.textos[1], f.textos[2], f.textos[3], f.textos[5]]), [['Cobro - HUEVO SAN JUAN' + 'Ver desglose', 'HUEVO SAN JUAN', '2 folios', '$396,000.00']], 'línea');
  igual(filas.filter((f) => f.visible).length, 3, 'visibles: MP, HUEVO y gasto');
  await page.click('.flujo-fila-cobro .flujo-btn-desglose');
  const abiertas = (await filasTabla(page)).filter((f) => f.clase === 'flujo-fila-desglose' && f.visible);
  igual(abiertas.map((f) => [f.textos[1], f.textos[3], f.textos[5]]), [['↳ Cobro', 'V-2026-093', '$92,778.00'], ['↳ Cobro', 'V-2026-087', '$303,222.00']], 'desglose abierto');
  afirmar((await page.textContent('#flujo-stats')).includes('Entradas: $446,000.00'), 'KPI de entradas sin cambio');
  await page.click('#main-content thead th:nth-child(6)');
  const orden = (await filasTabla(page)).map((f) => (f.clase === 'flujo-fila-desglose' ? '↳' : f.textos[2]));
  const i = orden.indexOf('HUEVO SAN JUAN');
  igual(orden.slice(i, i + 3), ['HUEVO SAN JUAN', '↳', '↳'], 'el desglose sigue a su línea tras ordenar');
  afirmar(page.errores.length === 0, `errores: ${page.errores.join(' | ')}`);
});

caso('Vista para captura: muestra la línea agrupada y solo el desglose que esté abierto', async (browser) => {
  const page = await nuevaPagina(browser);
  const capturar = async () => {
    await page.click('#btn-vista-captura-flujo');
    const filas = await page.$$eval('#vista-captura-overlay .captura-cuerpo tbody tr', (rs) => rs.map((r) => r.cells[1].textContent.trim()));
    await page.click('#vista-captura-overlay .captura-cerrar');
    return filas;
  };
  const cerrado = await capturar();
  afirmar(cerrado.includes('Cobro - HUEVO SAN JUAN') && !cerrado.some((c) => c.startsWith('↳')), 'sin desglose: ' + cerrado.join(' | '));
  await page.click('.flujo-fila-cobro .flujo-btn-desglose');
  const abierto = await capturar();
  const i = abierto.indexOf('Cobro - HUEVO SAN JUAN');
  igual(abierto.slice(i, i + 3), ['Cobro - HUEVO SAN JUAN', '↳ Cobro', '↳ Cobro'], 'con el desglose abierto');
  afirmar((await page.$$('#vista-captura-overlay')).length === 0, 'la vista se cierra');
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
