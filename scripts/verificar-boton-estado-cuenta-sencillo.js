// Botón «Estado de cuenta sencillo» en la tarjeta del proveedor de CxP (js/cxp.js + js/estado-cuenta-proveedor.js).
//
// En producción (r262) el botón no aparecía. Solo se dibujaba dentro de la barra de exportación del estado de cuenta, que existe
// únicamente en las pestañas por periodo y con la tarjeta abierta (Ver Detalle). La pestaña por defecto de CxP es «Todos», que no tiene
// esa barra, así que el botón nunca se veía. Ahora va en la fila superior de acciones (Ver/Ocultar Detalle · Registrar Pago),
// en todas las pestañas, con la tarjeta abierta o cerrada, para quien lee CxP. Monta la vista real de CxP con Firestore simulado:
//   - proveedor con tickets pendientes (ALFA) y proveedor sin pendientes (BETA, todo liquidado);
//   - pestaña «Todos» y una pestaña por periodo, con la tarjeta cerrada y abierta;
//   - al presionarlo abre el modal con el proveedor correcto preseleccionado;
//   - sin lectura de CxP no aparece; la barra del estado de cuenta de siempre no cambia.
//
// Uso: node scripts/verificar-boton-estado-cuenta-sencillo.js   (código de salida 1 si algo falla)

const path = require('path');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..');
const SCRIPTS = ['js/config.js', 'js/utils.js', 'js/vista-captura.js', 'js/ordenar-tabla.js', 'js/anticipos-proveedor.js', 'js/cxp.js', 'js/estado-cuenta-proveedor.js'];
const HOY = '2026-12-17';

const abono = (id, monto, fecha) => ({ abonoId: id, monto, fecha, referencia: '', registradoPor: 'u', grupoPagoId: `g${id}` });
const CUENTAS = [
  { id: 'a1', proveedor: 'ALFA', ticket: '101', material: 'PET', kg: 100, precioEfectivo: 10, total: 1000, iva: 0, pagado: 0, saldo: 1000, estado: 'pendiente', fechaTicket: '2026-12-15', fechaRegistro: '2026-12-15T10:00:00.000Z', abonos: [] },
  { id: 'b1', proveedor: 'BETA', ticket: '201', material: 'PET', kg: 50, precioEfectivo: 10, total: 500, iva: 0, pagado: 500, saldo: 0, estado: 'liquidado', fechaTicket: '2026-12-15', fechaRegistro: '2026-12-15T11:00:00.000Z', abonos: [abono('x', 500, '2026-12-16')] }
];

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const igual = (real, esperado, m) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);

async function nuevaPagina(browser, { leeCxp = true } = {}) {
  const page = await browser.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.setContent('<div id="toast-container"></div><div id="main-content"></div>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; }, auth() { return { onAuthStateChanged() {} }; } };
    window.EVE_MODULES = {};
  });
  for (const s of SCRIPTS) await page.addScriptTag({ path: path.join(RAIZ, s) });
  await page.evaluate(({ cs, hoy, leeCxp }) => {
    window.obtenerFechaMexico = () => hoy;
    const consulta = { where() { return consulta; }, orderBy() { return consulta; }, limit() { return consulta; }, get: async () => ({ docs: [] }) };
    window.db = { collection() { return consulta; } };
    window.puedeEscribir = () => leeCxp;
    window.puedeLeer = (m) => (m === 'cxp' ? leeCxp : true);
    window.showError = (m) => { (window.__avisos = window.__avisos || []).push(m); };
    window.showSuccess = () => {};
    window.EVE = {
      currentUser: { username: 'admin1', permisosResueltos: { cxp: leeCxp ? 'escritura' : 'ninguno' } },
      registrosDestaraje: [], registrosVentas: [], registrosPagos: [], registrosMinistraciones: [], proveedores: [], ventas: [], precios: [],
      composiciones: [], recibosPendientes: [], auditorias: [], metaPiezasDia: {}, cuentasPorPagar: cs
    };
    window.EVE_MODULES.cxp.render(document.getElementById('main-content'));
  }, { cs: CUENTAS, hoy: HOY, leeCxp });
  page.errores = errores;
  return page;
}

// Para cada tarjeta de proveedor visible: nombre y si su fila superior (la que tiene Ver/Ocultar Detalle) trae el botón.
const tarjetas = (page) => page.$$eval('button', (bs) => bs
  .filter((b) => /^(Ver|Ocultar) Detalle$/.test(b.textContent))
  .map((b) => {
    const fila = b.parentElement;
    const tarjeta = fila.parentElement;
    const textos = Array.from(fila.querySelectorAll('button')).map((x) => x.textContent);
    return { texto: tarjeta.textContent.slice(0, 80), botones: textos, nBotonesEnTarjeta: tarjeta.querySelectorAll('.ecs-abrir').length };
  }));

const tarjetaDe = async (page, proveedor) => {
  const lista = await tarjetas(page);
  const t = lista.find((x) => x.texto.includes(proveedor));
  afirmar(t, `no está la tarjeta de ${proveedor}: ${JSON.stringify(lista.map((x) => x.texto))}`);
  return t;
};

async function mostrarLiquidados(page) {
  const boton = page.locator('button', { hasText: /Ver liquidados|Mostrar liquidados/ });
  if (await boton.count()) await boton.first().click();
}

caso('pestaña «Todos» (la de producción), tarjeta cerrada: el botón está arriba, junto a Ver Detalle y Registrar Pago, en ALFA (con pendientes)', async (browser) => {
  const page = await nuevaPagina(browser);
  const alfa = await tarjetaDe(page, 'ALFA');
  igual(alfa.botones.slice(0, 3), ['Ver Detalle', 'Estado de cuenta sencillo', 'Registrar Pago'], 'fila superior de ALFA');
  igual(alfa.nBotonesEnTarjeta, 1, 'un solo botón por tarjeta');
  igual(page.errores, [], 'errores de página');
});

caso('pestaña «Todos», tarjeta abierta: sigue habiendo un solo botón, arriba', async (browser) => {
  const page = await nuevaPagina(browser);
  await page.locator('button', { hasText: 'Ver Detalle' }).first().click();
  const alfa = await tarjetaDe(page, 'ALFA');
  igual(alfa.botones.slice(0, 3), ['Ocultar Detalle', 'Estado de cuenta sencillo', 'Registrar Pago'], 'fila superior abierta');
  igual(alfa.nBotonesEnTarjeta, 1, 'un solo botón por tarjeta');
});

caso('proveedor sin pendientes (BETA, todo liquidado): también tiene el botón', async (browser) => {
  const page = await nuevaPagina(browser);
  let lista = await tarjetas(page);
  if (!lista.some((x) => x.texto.includes('BETA'))) { await mostrarLiquidados(page); lista = await tarjetas(page); }
  if (!lista.some((x) => x.texto.includes('BETA'))) {
    // Si «Todos» oculta a quien no debe nada, se busca en la pestaña Esta Semana, donde aparecen los tickets del periodo.
    await page.locator('button', { hasText: /^Esta Semana$/ }).first().click();
  }
  const beta = await tarjetaDe(page, 'BETA');
  afirmar(beta.botones.includes('Estado de cuenta sencillo'), `fila de BETA: ${JSON.stringify(beta.botones)}`);
  igual(beta.nBotonesEnTarjeta, 1, 'un solo botón');
});

caso('pestaña por periodo (Esta Semana), tarjeta abierta: el botón está arriba y la barra del estado de cuenta de siempre sigue igual', async (browser) => {
  const page = await nuevaPagina(browser);
  await page.locator('button', { hasText: /^Esta Semana$/ }).first().click();
  await page.locator('button', { hasText: 'Ver Detalle' }).first().click();
  const alfa = await tarjetaDe(page, 'ALFA');
  igual(alfa.botones.slice(0, 2), ['Ocultar Detalle', 'Estado de cuenta sencillo'], 'fila superior');
  igual(alfa.nBotonesEnTarjeta, 1, 'sin duplicado junto a la barra');
  const barra = await page.$$eval('.destaraje-exportar', (ds) => ds.map((d) => Array.from(d.querySelectorAll('button')).map((b) => b.textContent)));
  afirmar(barra.length >= 1 && !barra.flat().includes('Estado de cuenta sencillo'), `barra de exportación sin el botón: ${JSON.stringify(barra)}`);
});

caso('al presionarlo abre el modal con el proveedor correcto preseleccionado (ALFA y BETA)', async (browser) => {
  const page = await nuevaPagina(browser);
  for (const proveedor of ['ALFA', 'BETA']) {
    let lista = await tarjetas(page);
    if (!lista.some((x) => x.texto.includes(proveedor))) await page.locator('button', { hasText: /^Esta Semana$/ }).first().click();
    await page.evaluate((p) => {
      const b = Array.from(document.querySelectorAll('.ecs-abrir')).find((x) => x.parentElement.parentElement.textContent.includes(p));
      b.click();
    }, proveedor);
    await page.waitForSelector('#ecs-overlay', { state: 'visible' });
    await page.waitForFunction((p) => document.querySelector('#ecs-proveedor').value === p, proveedor);
    igual(await page.$eval('#ecs-proveedor', (s) => s.value), proveedor, `proveedor preseleccionado en el modal de ${proveedor}`);
    await page.click('#ecs-cerrar');
  }
  igual(page.errores, [], 'errores de página');
});

caso('sin lectura de CxP no se dibuja el botón', async (browser) => {
  const page = await nuevaPagina(browser, { leeCxp: false });
  igual(await page.$$eval('.ecs-abrir', (bs) => bs.length), 0, 'botones');
});

(async () => {
  const browser = await chromium.launch();
  let fallas = 0;
  for (const { nombre, fn } of casos) {
    try { await fn(browser); console.log(`OK   ${nombre}`); } catch (e) { fallas += 1; console.log(`FALLA ${nombre}\n      ${e.message}`); }
  }
  await browser.close();
  console.log(`\n${casos.length - fallas}/${casos.length} casos correctos`);
  if (fallas > 0) process.exitCode = 1;
})();
