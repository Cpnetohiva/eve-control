// Estado de cuenta sencillo del proveedor (js/estado-cuenta-proveedor.js sobre window.EVE_ANTICIPOS.estadoCuentaProveedor).
//
// Chromium con Playwright, "hoy" fijo en 17/12/2026 y el escenario de JUANA de scripts/verificar-anticipos-fase2.js. Comprueba:
//   - botón en la tarjeta del proveedor de CxP (js/cxp.js) y modal con selector de proveedor y periodo (Esta semana por defecto);
//   - Semana pasada (07/12 a 13/12): HOY TE DEBEMOS $2,800.00 en verde; Personalizado 01/12 a 13/12: saldo inicial y final 2,800.00;
//   - tabla Fecha · Ticket · Material · Importe · Cómo vamos (sin columna Movimiento ni la palabra Entregaste); los pagos dicen
//     «Te pagamos / Te adelantamos» en Material; sin palabras prohibidas ni signos negativos en pantalla, PDF ni WhatsApp;
//   - recuadro final con las cifras REALES de JUANA (semanas 07–13/12 y 14–20/12): ENTREGASTE por material y precio, Total entregado,
//     Más/Menos el saldo inicial, Menos lo que te pagamos y el resultado; dos precios del mismo material = dos renglones; si se
//     empieza a mano no hay renglón de saldo inicial; tickets sin precio se reportan; si el recuadro no cuadra no se exporta;
//   - anticipo sin surtir = Nos debes en rojo;
//   - si no cuadra con CxP − anticipo vigente: alerta con la diferencia y exportación bloqueada;
//   - PDF de una hoja (logo, letra grande, Firma de conformidad) y segunda hoja opcional con el detalle; WhatsApp con el recuadro completo.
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

// Escenario con las cifras reales de JUANA de las semanas 07–13/12 y 14–20/12 (hoy 17/12/2026).
function juanaSemanas() {
  const cxp = (ticket, material, kg, precio, fecha, saldo) => {
    const total = Math.round(kg * precio * 100) / 100;
    return { id: `c${ticket}`, proveedor: 'JUANA', ticket, material, kg, precioEfectivo: precio, total, pagado: Math.round((total - saldo) * 100) / 100, saldo, fechaTicket: fecha };
  };
  const cuentasPorPagar = [
    cxp('1850', 'MIXTO', 3000, 8, '2026-12-08', 0),
    cxp('1851', 'MIXTO', 2680, 8, '2026-12-10', 0),
    cxp('1852', 'PET', 2630, 9.7, '2026-12-09', 0),
    cxp('1853', 'MULTI-COLOR', 1270, 4, '2026-12-09', 0),
    cxp('1854', 'CRISTAL CON ETIQUETA', 420, 11, '2026-12-11', 0),
    cxp('1859', 'P.E.', 400, 7.8, '2026-12-12', 2800),
    cxp('1860', 'MIXTO', 1440, 8, '2026-12-15', 11520),
    cxp('1861', 'PET', 680, 9.7, '2026-12-16', 6596),
    cxp('1862', 'CRISTAL CON ETIQUETA', 510, 11, '2026-12-17', 5610)
  ];
  const recibo = (id, fecha, grupoPagoId, totalPago, anticipo, tickets) => ({ id, proveedor: 'JUANA', fecha, grupoPagoId, timestamp: `${fecha}T17:00:00.000Z`, formaPago: 'efectivo', tickets, totalPago, anticipo });
  const recibos = [
    // 05/12: anticipo de 21,763.00 (al empezar la semana del 07/12 JUANA nos debía ese anticipo sin surtir).
    recibo('rA', '2026-12-05', 'gA', 0, 21763, []),
    recibo('r1', '2026-12-09', 'g1', 50000, 0, [{ ticket: '1852', monto: 25511 }, { ticket: '1851', monto: 21440 }, { ticket: '1853', monto: 3049 }]),
    recibo('r2', '2026-12-12', 'g2', 9208, 0, [{ ticket: '1853', monto: 2031 }, { ticket: '1854', monto: 4620 }, { ticket: '1850', monto: 2237 }, { ticket: '1859', monto: 320 }])
  ];
  const proveedores = [{ nombre: 'JUANA', saldoAFavor: [
    { fecha: '2026-12-05', monto: 21763, grupoPagoId: 'gA', motivo: 'Anticipo en recibo' },
    { fecha: '2026-12-08', monto: -21763, grupoPagoId: 'u1850', motivo: 'Uso de anticipo en el ticket 1850' }
  ] }];
  return { cuentasPorPagar, recibos, pagos: [], proveedores };
}

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const igual = (real, esperado, m) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);

async function nuevaPagina(browser, modificar, fuente) {
  const page = await browser.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.setContent('<div id="toast-container"></div><div id="main-content"></div>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; } };
    window.EVE_MODULES = {};
  });
  for (const s of SCRIPTS) await page.addScriptTag({ path: path.join(RAIZ, s) });
  const datos = (fuente || escenario)();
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

caso('Semana pasada 07/12 a 13/12: HOY TE DEBEMOS $2,800.00 en verde; tabla Fecha · Ticket · Material · Importe · Cómo vamos', async (browser) => {
  const page = await nuevaPagina(browser);
  await abrir(page, 'JUANA', 'semana_pasada');
  const final = await page.$eval('.ecs-saldo-final', (el) => ({ texto: el.textContent, color: getComputedStyle(el).color }));
  igual(final.texto, 'HOY TE DEBEMOS $2,800.00', 'saldo final');
  igual(final.color, 'rgb(26, 127, 55)', 'verde');
  igual(await page.$$eval('.ecs-tabla thead th', (ths) => ths.map((th) => th.textContent)), ['Fecha', 'Ticket', 'Material', 'Importe', 'Cómo vamos'], 'columnas');
  const filas = await page.$$eval('.ecs-tabla tbody tr', (trs) => trs.map((tr) => Array.from(tr.cells).map((c) => c.textContent)));
  afirmar(filas.some((c) => c[1] === '1859' && c[2] === 'P.E.' && c[3] === '$2,800.00'), `renglón del ticket 1859: ${JSON.stringify(filas)}`);
  afirmar(filas.filter((c) => c[2] === 'Te pagamos').every((c) => c[1] === ''), 'los pagos van sin ticket');
  afirmar(!(await textoModal(page)).includes('Entregaste'), 'sin la palabra Entregaste');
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
  const movs = await page.$$eval('.ecs-tabla tbody tr', (trs) => trs.map((tr) => [tr.cells[1].textContent, tr.cells[2].textContent]));
  igual(movs, [['', 'Te adelantamos']], 'el anticipo es «Te adelantamos», sin ticket');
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

caso('Copiar texto para WhatsApp: el recuadro completo, sin límite de líneas ni palabras prohibidas', async (browser) => {
  const page = await nuevaPagina(browser);
  await abrir(page, 'JUANA', 'semana_pasada');
  await page.click('#ecs-whatsapp');
  await page.waitForFunction(() => window.__copiado);
  const texto = await page.evaluate(() => window.__copiado);
  afirmar(texto.split('\n').length > 6 && texto.includes('\nENTREGASTE\n') && texto.includes('Total entregado ('), `recuadro completo: ${texto}`);
  afirmar(!PROHIBIDAS.test(texto) && !/(^|\s)-\s?\$/.test(texto), `texto: ${texto}`);
  afirmar(texto.endsWith('HOY TE DEBEMOS $2,800.00'), `última línea: ${texto}`);
  igual(await page.evaluate(() => window.__exitos), ['Texto copiado. Pégalo en WhatsApp.'], 'aviso');
});

const RECUADRO_SEMANA_07 = [
  ['ENTREGASTE', ''],
  ['5,680 kg MIXTO a $8.00', '$45,440.00'],
  ['2,630 kg PET a $9.70', '$25,511.00'],
  ['1,270 kg MULTI-COLOR a $4.00', '$5,080.00'],
  ['420 kg CRISTAL CON ETIQUETA a $11.00', '$4,620.00'],
  ['400 kg P.E. a $7.80', '$3,120.00'],
  ['Total entregado (10,400 kg)', '$83,771.00'],
  ['Menos lo que nos debías', '$21,763.00'],
  ['Menos lo que te pagamos', '$59,208.00'],
  ['AL 13/12/2026 TE DEBEMOS $2,800.00', '']
];
const RECUADRO_SEMANA_14 = [
  ['ENTREGASTE', ''],
  ['1,440 kg MIXTO a $8.00', '$11,520.00'],
  ['680 kg PET a $9.70', '$6,596.00'],
  ['510 kg CRISTAL CON ETIQUETA a $11.00', '$5,610.00'],
  ['Total entregado (2,630 kg)', '$23,726.00'],
  ['Más lo que te debíamos', '$2,800.00'],
  ['Menos lo que te pagamos', '$0.00'],
  ['HOY TE DEBEMOS $26,526.00', '']
];
const whatsappDe = (proveedor, desde, hasta, recuadro) => [`Estado de cuenta ${proveedor}`, `Del ${desde} al ${hasta}`,
  ...recuadro.map(([i, d]) => (d ? `${i} .... ${d}` : i))].join('\n');
const recuadroEnPantalla = (page) => page.$$eval('.ecs-recuadro-final > div', (ds) => ds.map((d) => (d.classList.contains('ecs-saldo-final')
  ? [d.textContent, ''] : [d.children[0].textContent, d.children[1].textContent])));

async function revisarSemanaJuana(browser, desde, hasta, recuadro) {
  const page = await nuevaPagina(browser, null, juanaSemanas);
  await abrir(page, 'JUANA', 'personalizado', desde, hasta);
  igual(await recuadroEnPantalla(page), recuadro, `recuadro en pantalla ${desde}`);
  igual(await page.$('.ecs-alerta-cuadre'), null, 'cuadra con CxP y el recuadro cuadra');
  igual(await page.$('.ecs-aviso-sin-precio'), null, 'todos los tickets tienen precio');
  const texto = await textoModal(page);
  afirmar(!texto.includes('Entregaste') && !texto.includes('Movimiento'), 'sin Entregaste ni columna Movimiento');
  afirmar(!PROHIBIDAS.test(texto) && !/(^|\s)-\s?\$/.test(texto), 'sin palabras prohibidas ni signos negativos');
  // PDF: los mismos renglones del recuadro
  await page.click('#ecs-pdf');
  await page.waitForFunction(() => window.__pdf && window.__pdf.guardado);
  const pdf = await page.evaluate(() => ({ textos: window.__pdf.textos, head: window.__pdf.tablas[0].head }));
  igual(pdf.head, [['Fecha', 'Ticket', 'Material', 'Importe', 'Cómo vamos']], 'tabla del PDF');
  recuadro.flat().filter(Boolean).forEach((x) => afirmar(pdf.textos.includes(x), `PDF sin «${x}»`));
  afirmar(!pdf.textos.some((x) => x.includes('Entregaste')), 'PDF sin Entregaste');
  // WhatsApp: mismo contenido
  await page.click('#ecs-whatsapp');
  await page.waitForFunction(() => window.__copiado);
  const ws = await page.evaluate(() => window.__copiado);
  igual(ws, whatsappDe('JUANA', desde.split('-').reverse().join('/'), hasta.split('-').reverse().join('/'), recuadro), 'WhatsApp');
  igual(page.errores, [], 'sin errores de página');
  return ws;
}

caso('JUANA real, semana 07/12 a 13/12: ENTREGASTE por material, Total 83,771.00, Menos 21,763.00 y 59,208.00, AL 13/12/2026 TE DEBEMOS 2,800.00', async (browser) => {
  await revisarSemanaJuana(browser, '2026-12-07', '2026-12-13', RECUADRO_SEMANA_07);
});

caso('JUANA real, semana 14/12 a 20/12: Total 23,726.00, Más 2,800.00, Menos 0.00, HOY TE DEBEMOS 26,526.00', async (browser) => {
  await revisarSemanaJuana(browser, '2026-12-14', '2026-12-20', RECUADRO_SEMANA_14);
});

caso('mismo material con dos precios en el periodo: dos renglones, de mayor a menor importe', async (browser) => {
  const page = await nuevaPagina(browser, (d) => {
    d.cuentasPorPagar.push({ id: 'cx', proveedor: 'JUANA', ticket: '1863', material: 'MIXTO', kg: 100, precioEfectivo: 8.5, total: 850, pagado: 0, saldo: 850, fechaTicket: '2026-12-16' });
  }, juanaSemanas);
  await abrir(page, 'JUANA', 'personalizado', '2026-12-14', '2026-12-20');
  const r = await recuadroEnPantalla(page);
  igual(r.slice(0, 6), [['ENTREGASTE', ''], ['1,440 kg MIXTO a $8.00', '$11,520.00'], ['680 kg PET a $9.70', '$6,596.00'],
    ['510 kg CRISTAL CON ETIQUETA a $11.00', '$5,610.00'], ['100 kg MIXTO a $8.50', '$850.00'], ['Total entregado (2,730 kg)', '$24,576.00']], 'renglones');
  igual(r[r.length - 1], ['HOY TE DEBEMOS $27,376.00', ''], 'resultado');
  igual(await page.$('.ecs-alerta-cuadre'), null, 'cuadra');
});

caso('periodo que empieza a mano: sin renglón de saldo inicial', async (browser) => {
  const page = await nuevaPagina(browser, null, juanaSemanas);
  await abrir(page, 'JUANA', 'personalizado', '2026-12-01', '2026-12-13');
  const r = await recuadroEnPantalla(page);
  igual(await page.$eval('.ecs-saldo-inicial', (el) => el.textContent.startsWith('Al inicio estábamos a mano')), true, 'línea superior se mantiene');
  afirmar(!r.some(([i]) => /lo que te debíamos|lo que nos debías/.test(i)), `sin saldo inicial: ${JSON.stringify(r)}`);
  igual(r.slice(-3), [['Total entregado (10,400 kg)', '$83,771.00'], ['Menos lo que te pagamos', '$80,971.00'], ['AL 13/12/2026 TE DEBEMOS $2,800.00', '']], 'cierre');
});

caso('ticket sin precio guardado: precio = importe entre kg y se reporta', async (browser) => {
  const page = await nuevaPagina(browser, (d) => { delete d.cuentasPorPagar.find((c) => c.ticket === '1861').precioEfectivo; }, juanaSemanas);
  await abrir(page, 'JUANA', 'personalizado', '2026-12-14', '2026-12-20');
  const r = await recuadroEnPantalla(page);
  afirmar(r.some(([i, d]) => i === '680 kg PET a $9.70' && d === '$6,596.00'), `renglón calculado: ${JSON.stringify(r)}`);
  const aviso = await page.$eval('.ecs-aviso-sin-precio', (el) => el.textContent);
  afirmar(aviso.includes('1861') && aviso.includes('$9.70/kg'), `aviso: ${aviso}`);
});

caso('si la aritmética del recuadro no da el saldo final, no se exporta', async (browser) => {
  const page = await nuevaPagina(browser, null, juanaSemanas);
  const r = await page.evaluate(async () => {
    const S = window.EVE_ESTADO_CUENTA_SENCILLO;
    const recibos = (await window.db.collection('recibos_pago').where('proveedor', 'in', ['JUANA']).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
    const estado = S.calcularEstado({ proveedor: 'JUANA', periodo: 'personalizado', desde: '2026-12-14', hasta: '2026-12-20', recibos });
    const roto = { ...estado, recuadro: window.EVE_ANTICIPOS.recuadroEstadoCuenta({ ...estado, saldoFinal: estado.saldoFinal + 0.01 }) };
    roto.exportable = false;
    const salida = { cuadre: roto.recuadro.cuadre };
    for (const [nombre, fn] of [['pdf', () => S.generarPDF(roto, false)], ['whatsapp', () => S.copiarWhatsApp(roto)]]) {
      try { await fn(); salida[nombre] = 'exportó'; } catch (e) { salida[nombre] = e.message; }
    }
    const vista = S.construirVista(roto);
    salida.alerta = vista.querySelector('.ecs-alerta-recuadro') ? vista.querySelector('.ecs-alerta-recuadro').textContent : '';
    return salida;
  });
  igual([r.cuadre.cuadra, r.cuadre.diferencia], [false, -0.01], 'diferencia de un centavo');
  afirmar(/recuadro no cuadra/.test(r.pdf) && /recuadro no cuadra/.test(r.whatsapp), `bloqueado: ${r.pdf} / ${r.whatsapp}`);
  afirmar(r.alerta.includes('Diferencia: $0.01'), `alerta: ${r.alerta}`);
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
