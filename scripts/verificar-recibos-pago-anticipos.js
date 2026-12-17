// Listado de Recibos de Pago con Dinero entregado / Pago tickets / Quedó de anticipo (js/recibos-pago.js sobre js/anticipos-proveedor.js).
//
// Chromium con Playwright y "hoy" fijo en 13/12/2026 (domingo). Comprueba: columnas Fecha, Proveedor, Dinero entregado, Pago tickets,
// Quedó de anticipo, Tipo; selector de periodo (Esta semana por defecto, Semana pasada, Este mes, Mes pasado, Personalizado) con la
// semana de lunes a domingo; usos de anticipo en gris con la etiqueta "Uso de anticipo (sin dinero nuevo)" que no suman a Dinero
// entregado; fila de totales del periodo; filtro por proveedor.
//
// Uso: node scripts/verificar-recibos-pago-anticipos.js   (código de salida 1 si algo falla)

const path = require('path');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..');
const SCRIPTS = ['js/config.js', 'js/utils.js', 'js/vista-captura.js', 'js/ordenar-tabla.js', 'js/anticipos-proveedor.js', 'js/recibos-pago.js'];
const HOY = '2026-12-13';

const RECIBOS = [
  { id: 'r-nov', proveedor: 'JUANA', grupoPagoId: 'g-nov', fecha: '2026-11-20', timestamp: '2026-11-20T18:00:00.000Z', formaPago: 'efectivo',
    tickets: [{ ticket: '3001', monto: 1000 }], totalPago: 1000, anticipo: 5000 },
  { id: 'r-0112', proveedor: 'JUANA', grupoPagoId: 'g-0112', fecha: '2026-12-01', timestamp: '2026-12-01T17:00:00.000Z', formaPago: 'efectivo',
    tickets: [{ ticket: '4101', monto: 12954 }, { ticket: '4102', monto: 10000 }], totalPago: 22954, anticipo: 77046 },
  { id: 'r-0912', proveedor: 'JUANA', grupoPagoId: 'g-0912', fecha: '2026-12-09', timestamp: '2026-12-09T16:00:00.000Z', formaPago: 'transferencia',
    tickets: [{ ticket: '5101', monto: 8319 }, { ticket: '5102', monto: 10000 }], totalPago: 18319, anticipo: 31681 },
  { id: 'r-pedro', proveedor: 'PEDRO', grupoPagoId: 'g-pedro', fecha: '2026-12-10', timestamp: '2026-12-10T15:00:00.000Z', formaPago: 'efectivo',
    tickets: [{ ticket: '9001', monto: 700 }], totalPago: 700, anticipo: 0 }
];
const PROVEEDORES = [
  { nombre: 'JUANA', saldoAFavor: [
    { monto: 5000, fecha: '2026-11-20', motivo: 'Anticipo en recibo', grupoPagoId: 'g-nov', revertido: false },
    { monto: -5000, fecha: '2026-11-25', motivo: 'Aplicado automáticamente a CxP del ticket 4001', grupoPagoId: 'a1', revertido: false },
    { monto: 77046, fecha: '2026-12-01', motivo: 'Anticipo en recibo', grupoPagoId: 'g-0112', revertido: false },
    { monto: -40000, fecha: '2026-12-03', motivo: 'Aplicado automáticamente a CxP del ticket 5001', grupoPagoId: 'a2', revertido: false },
    { monto: -30000, fecha: '2026-12-05', motivo: 'Aplicado manualmente a CxP del ticket 5002', grupoPagoId: 'a3', revertido: false },
    { monto: 31681, fecha: '2026-12-09', motivo: 'Anticipo en recibo', grupoPagoId: 'g-0912', revertido: false },
    { monto: -10000, fecha: '2026-12-11', motivo: 'Aplicado automáticamente a CxP del ticket 5201', grupoPagoId: 'a4', revertido: false }
  ] }
];

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const igual = (real, esperado, m) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);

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
  await page.evaluate(({ recibos, proveedores, hoy }) => {
    window.obtenerFechaMexico = () => hoy;
    window.showError = (m) => { throw new Error(m); };
    window.EVE = { proveedores, registrosPagos: [] };
    window.db = { collection() {
      return { orderBy() { return { get() { return Promise.resolve({ docs: recibos.map((r) => ({ id: r.id, data: () => { const { id, ...resto } = r; return resto; } })) }); } }; } };
    } };
    const cont = document.getElementById('main-content');
    window.EVE_MODULES.recibosPago.render(cont);
  }, { recibos: RECIBOS, proveedores: PROVEEDORES, hoy: HOY });
  await page.waitForSelector('#rpg-totales tr');
  page.errores = errores;
  return page;
}

const filas = (page) => page.$$eval('#rpg-tabla tr', (trs) => trs.map((tr) => ({
  clase: tr.className, gris: tr.style.color !== '', celdas: Array.from(tr.cells).slice(1, 7).map((c) => c.textContent.trim())
})));
const totales = (page) => page.$$eval('#rpg-totales tr td', (tds) => tds.map((td) => td.textContent.trim()).filter(Boolean));
async function periodo(page, valor, desde, hasta) {
  await page.selectOption('#rpg-periodo', valor);
  if (desde !== undefined) {
    await page.fill('#rpg-filtro-desde', desde);
    await page.dispatchEvent('#rpg-filtro-desde', 'change');
    await page.fill('#rpg-filtro-hasta', hasta);
    await page.dispatchEvent('#rpg-filtro-hasta', 'change');
  }
}

caso('columnas Fecha, Proveedor, Dinero entregado, Pago tickets, Quedó de anticipo, Tipo', async (browser) => {
  const page = await nuevaPagina(browser);
  const encabezados = await page.$$eval('table.tabla-destaraje thead th', (ths) => ths.map((th) => th.textContent.trim()).filter(Boolean));
  igual(encabezados, ['Fecha', 'Proveedor', 'Dinero entregado', 'Pago tickets', 'Quedó de anticipo', 'Tipo'], 'encabezados');
  igual(await page.$$eval('#rpg-periodo option', (o) => o.map((x) => x.textContent)), ['Esta semana', 'Semana pasada', 'Este mes', 'Mes pasado', 'Personalizado'], 'periodos');
  igual(await page.$eval('#rpg-periodo', (s) => s.value), 'semana', 'Esta semana por defecto');
  afirmar(!(await page.isVisible('#rpg-filtro-desde')), 'Desde/Hasta solo con Personalizado');
});

caso('Esta semana (lunes 07/12 a domingo 13/12): recibo de JUANA 50,000.00 = 18,319.00 + 31,681.00 y uso de anticipo en gris que no suma', async (browser) => {
  const page = await nuevaPagina(browser);
  igual(await filas(page), [
    { clase: 'rpg-fila-uso', gris: true, celdas: ['11/12/2026', 'JUANA', '—', '$10,000.00', '—', 'Uso de anticipo (sin dinero nuevo) · ticket 5201'] },
    { clase: 'rpg-fila-recibo', gris: false, celdas: ['10/12/2026', 'PEDRO', '$700.00', '$700.00', '$0.00', 'Pago de tickets'] },
    { clase: 'rpg-fila-recibo', gris: false, celdas: ['09/12/2026', 'JUANA', '$50,000.00', '$18,319.00', '$31,681.00', 'Pago + anticipo'] }
  ], 'filas');
  igual(await totales(page), ['Totales del periodo', '$50,700.00', '$19,019.00', '$31,681.00', 'Uso de anticipo (sin dinero nuevo): $10,000.00'], 'totales');
  afirmar(page.errores.length === 0, `errores: ${page.errores.join(' | ')}`);
});

caso('Semana pasada (30/11 a 06/12): recibo 01/12 de 100,000.00 = 22,954.00 + 77,046.00 y dos usos de anticipo', async (browser) => {
  const page = await nuevaPagina(browser);
  await periodo(page, 'semana_pasada');
  igual((await filas(page)).map((f) => [f.clase, f.celdas[0], f.celdas[2], f.celdas[3], f.celdas[4]]), [
    ['rpg-fila-uso', '05/12/2026', '—', '$30,000.00', '—'],
    ['rpg-fila-uso', '03/12/2026', '—', '$40,000.00', '—'],
    ['rpg-fila-recibo', '01/12/2026', '$100,000.00', '$22,954.00', '$77,046.00']
  ], 'filas');
  igual((await totales(page)).slice(1, 4), ['$100,000.00', '$22,954.00', '$77,046.00'], 'totales');
});

caso('Este mes, Mes pasado y Personalizado; filtro por proveedor', async (browser) => {
  const page = await nuevaPagina(browser);
  await periodo(page, 'mes');
  igual((await totales(page)).slice(1, 4), ['$150,700.00', '$41,973.00', '$108,727.00'], 'este mes');
  await page.selectOption('#rpg-filtro-proveedor', 'JUANA');
  igual((await totales(page)).slice(1, 5), ['$150,000.00', '$41,273.00', '$108,727.00', 'Uso de anticipo (sin dinero nuevo): $80,000.00'], 'este mes JUANA');
  await periodo(page, 'mes_pasado');
  igual((await filas(page)).map((f) => [f.clase, f.celdas[0]]), [['rpg-fila-uso', '25/11/2026'], ['rpg-fila-recibo', '20/11/2026']], 'mes pasado');
  igual((await totales(page))[1], '$6,000.00', 'mes pasado: 1,000 + 5,000');
  await periodo(page, 'personalizado', '2026-12-09', '2026-12-09');
  afirmar(await page.isVisible('#rpg-filtro-desde'), 'Desde visible en Personalizado');
  igual((await filas(page)).map((f) => f.celdas.slice(0, 5)), [['09/12/2026', 'JUANA', '$50,000.00', '$18,319.00', '$31,681.00']], 'personalizado');
});

caso('la selección suma Dinero entregado (no solo el pago de tickets)', async (browser) => {
  const page = await nuevaPagina(browser);
  await page.check('#rpg-tabla tr[data-id="r-0912"] input.rpg-check');
  afirmar((await page.textContent('#rpg-barra-seleccion')).includes('$50,000.00'), 'total de la selección');
  igual(await page.$$eval('#rpg-tabla tr.rpg-fila-uso input', (i) => i.length), 0, 'los usos de anticipo no se seleccionan');
});

(async () => {
  const browser = await chromium.launch();
  let fallos = 0;
  for (const { nombre, fn } of casos) {
    try { await fn(browser); console.log(`OK   ${nombre}`); } catch (e) { fallos += 1; console.log(`FALLA ${nombre}\n     ${e.message.split('\n')[0]}`); }
  }
  await browser.close();
  console.log(fallos ? `\n${fallos} de ${casos.length} fallaron` : `\nTodas las pruebas pasaron (${casos.length})`);
  process.exit(fallos ? 1 : 0);
})();
