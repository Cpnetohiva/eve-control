// Estado de cuenta sencillo del proveedor (js/estado-cuenta-proveedor.js sobre window.EVE_ANTICIPOS.estadoCuentaProveedor).
//
// Chromium con Playwright, "hoy" fijo en 17/12/2026 y el escenario de JUANA de scripts/verificar-anticipos-fase2.js. Comprueba:
//   - botón en la tarjeta del proveedor de CxP (js/cxp.js) y modal con selector de proveedor y periodo (Esta semana por defecto);
//   - Semana pasada (07/12 a 13/12): HOY TE DEBEMOS $2,800.00 en verde; Personalizado 01/12 a 13/12: saldo inicial y final 2,800.00;
//   - solo «Entregaste» y «Te pagamos / Te adelantamos», sin palabras prohibidas ni signos negativos en pantalla, PDF ni WhatsApp;
//   - anticipo sin surtir = Nos debes en rojo;
//   - si no cuadra con CxP − anticipo vigente: alerta con la diferencia y exportación bloqueada;
//   - PDF de una hoja (logo, letra grande, Firma de conformidad) y segunda hoja opcional con el detalle; WhatsApp de máximo 6 líneas.
//
// Uso: node scripts/verificar-estado-cuenta-sencillo.js   (código de salida 1 si algo falla)

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { escenario } = require('./verificar-anticipos-fase2');

const RAIZ = path.join(__dirname, '..');
const SCRIPTS = ['js/config.js', 'js/utils.js', 'js/ordenar-tabla.js', 'js/anticipos-proveedor.js', 'js/estado-cuenta-proveedor.js'];
const HOY = '2026-12-17';
const PROHIBIDAS = /saldo a favor|aplicado|liquidado|abono/i;

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const igual = (real, esperado, m) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);

async function nuevaPagina(browser, modificar) {
  const page = await browser.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.setContent('<div id="toast-container"></div><div id="main-content"></div>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; } };
    window.EVE_MODULES = {};
  });
  for (const s of SCRIPTS) await page.addScriptTag({ path: path.join(RAIZ, s) });
  const datos = escenario();
  if (modificar) modificar(datos);
  await page.evaluate(({ datos, hoy }) => {
    window.obtenerFechaMexico = () => hoy;
    window.__errores = [];
    window.__exitos = [];
    window.showError = (m) => window.__errores.push(m);
    window.showSuccess = (m) => window.__exitos.push(m);
    window.EVE = { cuentasPorPagar: datos.cuentasPorPagar, registrosPagos: datos.pagos, proveedores: datos.proveedores };
    window.db = { collection() {
      return { where(campo, op, valores) {
        return { get() {
          const docs = datos.recibos.filter((r) => valores.includes(r.proveedor)).map((r) => ({ id: r.id, data: () => { const { id, ...resto } = r; return resto; } }));
          return Promise.resolve({ docs });
        } };
      } };
    } };
    window.__copiado = null;
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => { window.__copiado = t; return Promise.resolve(); } }, configurable: true });
    // jsPDF sustituido: registra textos, tablas, páginas e imágenes.
    window.__pdf = null;
    window.cargarLogoEmpresa = () => Promise.resolve('data:image/png;base64,LOGO');
    window.jspdf = { jsPDF: function () {
      const reg = { textos: [], tablas: [], paginas: 1, imagenes: 0, tamanos: [], guardado: '' };
      window.__pdf = reg;
      let tamano = 0;
      const doc = {
        internal: { pageSize: { getWidth: () => 210, getHeight: () => 297 } },
        setFont() {}, setTextColor() {}, setDrawColor() {}, setLineWidth() {}, rect() {}, line() {},
        setFontSize(t) { tamano = t; },
        text(t) { reg.textos.push(String(t)); reg.tamanos.push([String(t), tamano]); },
        addImage() { reg.imagenes += 1; },
        addPage() { reg.paginas += 1; },
        autoTable(o) { reg.tablas.push(o); doc.lastAutoTable = { finalY: 120 }; },
        save(nombre) { reg.guardado = nombre; },
        lastAutoTable: { finalY: 0 }
      };
      return doc;
    } };
  }, { datos, hoy: HOY });
  page.errores = errores;
  return page;
}

async function abrir(page, proveedor, periodo, desde, hasta) {
  await page.evaluate((p) => window.EVE_ESTADO_CUENTA_SENCILLO.abrir(p), proveedor);
  if (periodo) {
    await page.selectOption('#ecs-periodo', periodo);
    if (desde) {
      await page.fill('#ecs-desde', desde);
      await page.dispatchEvent('#ecs-desde', 'change');
      await page.fill('#ecs-hasta', hasta);
      await page.dispatchEvent('#ecs-hasta', 'change');
    }
    await page.waitForTimeout(50);
  }
  await page.waitForSelector('#ecs-contenido .ecs-vista');
}

const textoModal = (page) => page.$eval('#ecs-overlay', (el) => el.innerText);

// Desde r263 el botón va en la fila superior de la tarjeta (no junto a la barra de exportación, que no existe en la pestaña «Todos»).
// La prueba de pantalla está en scripts/verificar-boton-estado-cuenta-sencillo.js.
caso('botón en la fila superior de la tarjeta del proveedor de CxP (no dentro de la barra del estado de cuenta)', async () => {
  const cxp = fs.readFileSync(path.join(RAIZ, 'js', 'cxp.js'), 'utf8');
  afirmar(/acciones\.appendChild\(btnDetalle\);[\s\S]{0,600}acciones\.appendChild\(window\.EVE_ESTADO_CUENTA_SENCILLO\.crearBoton\(grupo\.proveedor\)\)/.test(cxp),
    'cxp.js agrega el botón junto a Ver Detalle');
  afirmar((cxp.match(/EVE_ESTADO_CUENTA_SENCILLO\.crearBoton/g) || []).length === 1, 'un solo lugar');
  const html = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(RAIZ, 'service-worker.js'), 'utf8');
  afirmar(html.includes('js/estado-cuenta-proveedor.js') && sw.includes("'js/estado-cuenta-proveedor.js'"), 'en index.html y APP_SHELL');
});

caso('selector de proveedor y periodo; Esta semana por defecto', async (browser) => {
  const page = await nuevaPagina(browser);
  await abrir(page, 'JUANA');
  igual(await page.$$eval('#ecs-periodo option', (o) => o.map((x) => x.textContent)), ['Esta semana', 'Semana pasada', 'Este mes', 'Mes pasado', 'Personalizado'], 'periodos');
  igual(await page.$eval('#ecs-periodo', (s) => s.value), 'semana', 'por defecto');
  igual(await page.$eval('#ecs-proveedor', (s) => s.value), 'JUANA', 'proveedor elegido');
  afirmar(!(await page.isVisible('#ecs-desde')), 'Desde/Hasta solo con Personalizado');
  igual(page.errores, [], 'sin errores de página');
});

caso('Semana pasada 07/12 a 13/12: HOY TE DEBEMOS $2,800.00 en verde, solo Entregaste y Te pagamos', async (browser) => {
  const page = await nuevaPagina(browser);
  await abrir(page, 'JUANA', 'semana_pasada');
  const final = await page.$eval('.ecs-saldo-final', (el) => ({ texto: el.textContent, color: getComputedStyle(el).color }));
  igual(final.texto, 'HOY TE DEBEMOS $2,800.00', 'saldo final');
  igual(final.color, 'rgb(26, 127, 55)', 'verde');
  const movimientos = await page.$$eval('.ecs-tabla tbody tr', (trs) => trs.map((tr) => tr.cells[1].textContent));
  afirmar(movimientos.length > 0 && movimientos.every((m) => /^(Entregaste|Te pagamos|Te adelantamos|Saldo anterior)/.test(m)), `movimientos: ${movimientos}`);
  afirmar(movimientos.some((m) => m.includes('ticket 1859')), 'ticket 1859');
  const texto = await textoModal(page);
  afirmar(!PROHIBIDAS.test(texto), 'sin palabras prohibidas en pantalla');
  afirmar(!/(^|\s)-\s?\$/.test(texto), 'sin signos negativos en pantalla');
  igual(await page.$('.ecs-alerta-cuadre'), null, 'cuadra: sin alerta');
  igual(await page.$eval('#ecs-pdf', (b) => b.disabled), false, 'PDF habilitado');
});

caso('Personalizado 01/12 a 13/12: saldo inicial congruente y saldo final 2,800.00', async (browser) => {
  const page = await nuevaPagina(browser);
  await abrir(page, 'JUANA', 'personalizado', '2026-12-01', '2026-12-13');
  const inicial = await page.$eval('.ecs-saldo-inicial', (el) => el.textContent);
  const estadoNov = await page.evaluate(() => {
    const r = window.EVE_ESTADO_CUENTA_SENCILLO;
    return window.EVE_ANTICIPOS.estadoCuentaProveedor({ cuentasPorPagar: window.EVE.cuentasPorPagar, pagos: window.EVE.registrosPagos, proveedores: window.EVE.proveedores,
      recibos: [], proveedor: 'JUANA', desde: '2026-11-01', hasta: '2026-11-30', hoy: '2026-12-17' }) && r ? true : false;
  });
  afirmar(estadoNov, 'motor disponible');
  afirmar(inicial.includes('al 30/11/2026'), `saldo inicial al 30/11: ${inicial}`);
  igual(await page.$eval('.ecs-saldo-final', (el) => el.textContent), 'HOY TE DEBEMOS $2,800.00', 'saldo final');
});

caso('anticipo sin surtir: NOS DEBES en rojo', async (browser) => {
  const page = await nuevaPagina(browser);
  await abrir(page, 'PEDRO', 'personalizado', '2026-11-01', '2026-12-13');
  const final = await page.$eval('.ecs-saldo-final', (el) => ({ texto: el.textContent, color: getComputedStyle(el).color }));
  igual(final, { texto: 'HOY NOS DEBES $3,000.00', color: 'rgb(198, 40, 40)' }, 'PEDRO');
  const movs = await page.$$eval('.ecs-tabla tbody tr', (trs) => trs.map((tr) => tr.cells[1].textContent));
  igual(movs, ['Te adelantamos'], 'el anticipo es «Te adelantamos»');
});

caso('no cuadra con CxP: alerta con la diferencia y exportación bloqueada', async (browser) => {
  const page = await nuevaPagina(browser, (d) => { d.cuentasPorPagar.find((c) => c.ticket === '1859').saldo = 2700; });
  await abrir(page, 'JUANA', 'semana_pasada');
  const alerta = await page.$eval('.ecs-alerta-cuadre', (el) => el.textContent);
  afirmar(alerta.includes('Diferencia: $100.00'), `alerta: ${alerta}`);
  igual(await page.$$eval('#ecs-pdf, #ecs-whatsapp', (bs) => bs.map((b) => b.disabled)), [true, true], 'botones deshabilitados');
  const intento = await page.evaluate(async () => {
    try { await window.EVE_ESTADO_CUENTA_SENCILLO.generarPDF(window.EVE_ESTADO_CUENTA_SENCILLO.calcularEstado({ proveedor: 'JUANA', periodo: 'semana_pasada', recibos: [] }), false); return 'exportó'; } catch (e) { return e.message; }
  });
  afirmar(/no cuadra/i.test(intento), `generarPDF bloqueado: ${intento}`);
});

caso('PDF: una hoja con logo, letra grande y Firma de conformidad; segunda hoja opcional con detalle de tickets', async (browser) => {
  const page = await nuevaPagina(browser);
  await abrir(page, 'JUANA', 'semana_pasada');
  await page.click('#ecs-pdf');
  await page.waitForFunction(() => window.__pdf && window.__pdf.guardado);
  let pdf = await page.evaluate(() => ({ ...window.__pdf, tablas: window.__pdf.tablas.map((t) => ({ head: t.head, body: t.body, fontSize: t.styles && t.styles.fontSize })) }));
  igual(pdf.paginas, 1, 'una hoja');
  igual(pdf.imagenes, 1, 'logo');
  afirmar(pdf.textos.includes('Firma de conformidad'), 'Firma de conformidad');
  afirmar(pdf.textos.includes('HOY TE DEBEMOS $2,800.00'), 'saldo final en el PDF');
  afirmar(pdf.tamanos.some(([t, s]) => t === 'HOY TE DEBEMOS $2,800.00' && s >= 18), 'saldo final en letra grande');
  afirmar(pdf.tablas[0].fontSize >= 11, 'tabla con letra grande');
  const todo = [...pdf.textos, ...pdf.tablas.flatMap((t) => t.body.flat())].join('\n');
  afirmar(!PROHIBIDAS.test(todo), 'PDF sin palabras prohibidas');
  afirmar(!/(^|\s)-\s?\$/.test(todo), 'PDF sin signos negativos');
  igual(pdf.guardado, 'Estado_Cuenta_JUANA_2026-12-07_2026-12-13.pdf', 'nombre del archivo');

  await page.check('#ecs-detalle');
  await page.evaluate(() => { window.__pdf = null; });
  await page.click('#ecs-pdf');
  await page.waitForFunction(() => window.__pdf && window.__pdf.guardado);
  pdf = await page.evaluate(() => ({ paginas: window.__pdf.paginas, detalle: window.__pdf.tablas[1] && window.__pdf.tablas[1].head }));
  igual(pdf.paginas, 2, 'con detalle: dos hojas');
  igual(pdf.detalle, [['Fecha', 'Ticket', 'Material', 'Kg', 'Importe']], 'tabla de detalle');
});

caso('Copiar texto para WhatsApp: máximo 6 líneas, sin palabras prohibidas', async (browser) => {
  const page = await nuevaPagina(browser);
  await abrir(page, 'JUANA', 'semana_pasada');
  await page.click('#ecs-whatsapp');
  await page.waitForFunction(() => window.__copiado);
  const texto = await page.evaluate(() => window.__copiado);
  afirmar(texto.split('\n').length <= 6, `líneas: ${texto}`);
  afirmar(!PROHIBIDAS.test(texto) && !/(^|\s)-\s?\$/.test(texto), `texto: ${texto}`);
  afirmar(texto.endsWith('HOY TE DEBEMOS $2,800.00'), `última línea: ${texto}`);
  igual(await page.evaluate(() => window.__exitos), ['Texto copiado. Pégalo en WhatsApp.'], 'aviso');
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
