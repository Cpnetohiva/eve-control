// Finanzas › ¿Dónde está el dinero? (js/donde-esta-dinero.js sobre window.EVE_ANTICIPOS.dondeEstaElDinero y window.EVE_FLUJO).
//
// Chromium con Playwright, "hoy" fijo en 17/12/2026 y el escenario de JUANA de scripts/verificar-anticipos-fase2.js con los pagos
// espejo de cada recibo (como los escribe Pagos) y un recibo de LUIS con IVA. Comprueba:
//   - pestaña en Finanzas (ORDEN_TABS), en index.html y en APP_SHELL; Esta semana por defecto;
//   - bloque principal de diciembre (01/12 a 13/12): Anticipos al inicio + Dinero entregado − Pago tickets − Uso de anticipo = Anticipos
//     al final, en centavos, y Anticipos al final = suma de saldos a favor de CxP de todos los proveedores;
//   - comprobación con Flujo: salidas a proveedores (sin IVA) + IVA = Dinero entregado; el de JUANA igual a sus salidas en Flujo;
//   - si un pago no está en Flujo, la comprobación sale en rojo con la diferencia y el proveedor;
//   - tabla de anticipos vivos de mayor a menor, con fecha del más antiguo sin surtir y días; exportación a PDF.
//
// Uso: node scripts/verificar-donde-esta-dinero.js   (código de salida 1 si algo falla)

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { escenario } = require('./verificar-anticipos-fase2');

const RAIZ = path.join(__dirname, '..');
const SCRIPTS = ['js/config.js', 'js/utils.js', 'js/vista-captura.js', 'js/ordenar-tabla.js', 'js/anticipos-proveedor.js', 'js/flujo.js', 'js/donde-esta-dinero.js'];
const HOY = '2026-12-17';

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const igual = (real, esperado, m) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);

// Escenario con los pagos espejo de cada recibo (ticket + anticipo con el mismo grupoPagoId) y LUIS con IVA.
function datosCompletos() {
  const e = escenario();
  e.recibos.forEach((r) => {
    e.pagos.push({ id: `p-${r.id}`, proveedor: r.proveedor, ticket: r.tickets[0].ticket, pagado: r.totalPago, iva: 0, fecha: r.fecha, origen: 'recibo_pendiente', grupoPagoId: r.grupoPagoId, fechaRegistro: `${r.fecha}T17:00:00.000Z` });
    if (r.anticipo > 0) e.pagos.push({ id: `pa-${r.id}`, proveedor: r.proveedor, ticket: '', pagado: r.anticipo, fecha: r.fecha, origen: 'anticipo', grupoPagoId: r.grupoPagoId, fechaRegistro: `${r.fecha}T17:00:01.000Z` });
  });
  e.recibos.push({ id: 'r-luis', proveedor: 'LUIS', fecha: '2026-12-10', grupoPagoId: 'g-luis', timestamp: '2026-12-10T17:00:00.000Z', formaPago: 'efectivo', tickets: [{ ticket: '8001', monto: 1160 }], totalPago: 1160, anticipo: 0 });
  e.pagos.push({ id: 'p-luis', proveedor: 'LUIS', ticket: '8001', pagado: 1160, iva: 160, fecha: '2026-12-10', origen: 'recibo_pendiente', grupoPagoId: 'g-luis', fechaRegistro: '2026-12-10T17:00:00.000Z' });
  return e;
}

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
  const datos = datosCompletos();
  if (modificar) modificar(datos);
  await page.evaluate(({ datos, hoy }) => {
    window.obtenerFechaMexico = () => hoy;
    window.__errores = [];
    window.showError = (m) => window.__errores.push(m);
    window.EVE = { registrosPagos: datos.pagos, proveedores: datos.proveedores, flujoMovimientos: [] };
    window.__recibos = datos.recibos;
    window.__lecturas = 0;
    window.db = { collection(nombre) {
      return { get() {
        window.__lecturas += 1;
        if (nombre !== 'recibos_pago') return Promise.reject(new Error(`colección inesperada ${nombre}`));
        return Promise.resolve({ docs: datos.recibos.map((r) => ({ id: r.id, data: () => { const { id, ...resto } = r; return resto; } })) });
      } };
    } };
    window.cargarLogoEmpresa = () => Promise.resolve(null);
    window.__pdf = null;
    window.jspdf = { jsPDF: function () {
      const reg = { textos: [], tablas: [], guardado: '' };
      window.__pdf = reg;
      const doc = {
        internal: { pageSize: { getWidth: () => 210, getHeight: () => 297 } },
        setFont() {}, setFontSize() {}, addImage() {}, splitTextToSize: (t) => [t],
        text(t) { reg.textos.push([].concat(t).join(' ')); },
        autoTable(o) { reg.tablas.push({ head: o.head, body: o.body, foot: o.foot }); doc.lastAutoTable = { finalY: 100 }; },
        save(n) { reg.guardado = n; }, lastAutoTable: { finalY: 0 }
      };
      return doc;
    } };
    window.EVE_MODULES.dondeDinero.render(document.getElementById('main-content'));
  }, { datos, hoy: HOY });
  await page.waitForSelector('.ded-vista');
  page.errores = errores;
  return page;
}

async function periodo(page, valor, desde, hasta) {
  await page.selectOption('#ded-periodo', valor);
  if (desde) {
    await page.fill('#ded-desde', desde);
    await page.dispatchEvent('#ded-desde', 'change');
    await page.fill('#ded-hasta', hasta);
    await page.dispatchEvent('#ded-hasta', 'change');
  }
  await page.waitForTimeout(50);
}

const bloque = (page) => page.$$eval('.ded-bloque tr', (trs) => trs.map((tr) => [tr.cells[0].textContent, tr.cells[1].textContent]));

caso('pestaña ¿Dónde está el dinero? en Finanzas, en index.html y en APP_SHELL', async () => {
  const auth = fs.readFileSync(path.join(RAIZ, 'js', 'auth.js'), 'utf8');
  afirmar(/id: 'dondeDinero', nombre: '¿Dónde está el dinero\?', grupo: 'finanzas'/.test(auth), 'ORDEN_TABS');
  afirmar(fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8').includes('js/donde-esta-dinero.js'), 'index.html');
  afirmar(fs.readFileSync(path.join(RAIZ, 'service-worker.js'), 'utf8').includes("'js/donde-esta-dinero.js'"), 'APP_SHELL');
});

caso('Esta semana por defecto; una sola lectura de recibos_pago', async (browser) => {
  const page = await nuevaPagina(browser);
  igual(await page.$eval('#ded-periodo', (s) => s.value), 'semana', 'periodo por defecto');
  igual(await page.$$eval('#ded-periodo option', (o) => o.map((x) => x.textContent)), ['Esta semana', 'Semana pasada', 'Este mes', 'Mes pasado', 'Personalizado'], 'periodos');
  await periodo(page, 'mes');
  igual(await page.evaluate(() => window.__lecturas), 1, 'lecturas');
  igual(page.errores, [], 'errores de página');
});

caso('Diciembre 01/12 a 13/12: bloque principal en centavos y Anticipos al final = saldos a favor de CxP', async (browser) => {
  const page = await nuevaPagina(browser);
  await periodo(page, 'personalizado', '2026-12-01', '2026-12-13');
  igual(await bloque(page), [
    ['Anticipos al inicio (al 30/11/2026)', '$3,000.00'],
    ['+ Dinero entregado a proveedores', '$160,368.00'],
    ['− Pago tickets', '$51,641.00'],
    ['− Uso de anticipo (sin dinero nuevo)', '$108,727.00'],
    ['= Anticipos al final (al 13/12/2026) · dinero en manos de proveedores', '$3,000.00']
  ], 'bloque');
  igual(await page.$('.ded-alerta-identidad'), null, 'la identidad cierra');
  const saldoCxP = await page.evaluate(() => window.EVE.proveedores.reduce((s, p) => s + Math.round(p.saldoAFavor.filter((m) => !m.revertido).reduce((t, m) => t + m.monto, 0) * 100), 0) / 100);
  igual(saldoCxP, 3000, 'suma de saldos a favor en CxP');
});

caso('comprobación con Flujo: salidas (sin IVA) + IVA = Dinero entregado; JUANA igual a sus salidas en Flujo', async (browser) => {
  const page = await nuevaPagina(browser);
  await periodo(page, 'personalizado', '2026-12-01', '2026-12-13');
  const texto = await page.$eval('.ded-comprobacion-flujo', (el) => el.textContent);
  afirmar(texto.includes('Salidas a proveedores en Flujo (sin IVA) $160,208.00 + IVA de esos pagos $160.00 = $160,368.00 = Dinero entregado $160,368.00. Cuadra.'), texto);
  igual(await page.$('.ded-diferencias'), null, 'sin diferencias por proveedor');
  const juana = await page.evaluate(() => {
    const r = window.EVE_DONDE_DINERO.calcularReporte(window.__recibos, { periodo: 'personalizado', desde: '2026-12-01', hasta: '2026-12-13' });
    const flujo = window.EVE_DONDE_DINERO.salidasProveedoresFlujo('2026-12-01', '2026-12-13');
    return [r.porProveedor.find((p) => p.proveedor === 'JUANA').dineroEntregado, (flujo.porProveedor.get('JUANA') || 0) / 100];
  });
  igual(juana, [159208, 159208], 'Dinero entregado de JUANA = sus salidas en Flujo');
});

caso('un anticipo que no llegó a Pagos: comprobación en rojo con la diferencia y el proveedor', async (browser) => {
  const page = await nuevaPagina(browser, (d) => { d.pagos = d.pagos.filter((p) => p.id !== 'pa-r1209'); });
  await periodo(page, 'personalizado', '2026-12-01', '2026-12-13');
  const comp = await page.$eval('.ded-comprobacion-flujo', (el) => ({ texto: el.textContent, color: getComputedStyle(el).color }));
  afirmar(comp.texto.includes('Diferencia: $31,681.00'), comp.texto);
  igual(comp.color, 'rgb(198, 40, 40)', 'en rojo');
  const lista = await page.$$eval('.ded-diferencias li', (lis) => lis.map((li) => li.textContent));
  igual(lista, ['JUANA: Dinero entregado $159,208.00 · Flujo + IVA $127,527.00 · diferencia $31,681.00'], 'proveedor con diferencia');
});

caso('anticipos vivos de mayor a menor con fecha del más antiguo sin surtir y días; PDF', async (browser) => {
  const page = await nuevaPagina(browser, (d) => {
    d.proveedores.push({ nombre: 'ANA', saldoAFavor: [{ fecha: '2026-11-01', monto: 1000 }, { fecha: '2026-11-10', monto: 4000 }, { fecha: '2026-11-20', monto: -1500 }] });
  });
  await periodo(page, 'personalizado', '2026-12-01', '2026-12-13');
  const filas = await page.$$eval('.ded-vivos tbody tr', (trs) => trs.map((tr) => Array.from(tr.cells).map((c) => c.textContent)));
  igual(filas, [['ANA', '$3,500.00', '10/11/2026', '33'], ['PEDRO', '$3,000.00', '15/11/2026', '28']], 'vivos');
  igual(await page.$$eval('.ded-vivos tfoot td', (tds) => tds.map((t) => t.textContent)), ['Total', '$6,500.00', '', ''], 'total');
  await page.click('#ded-pdf');
  await page.waitForFunction(() => window.__pdf && window.__pdf.guardado);
  const pdf = await page.evaluate(() => window.__pdf);
  igual(pdf.guardado, 'Donde_esta_el_dinero_2026-12-01_2026-12-13.pdf', 'archivo');
  // v2: primero los renglones (efectivo / bancos / total) y sus detalles; la tabla de anticipos vivos va al final, con su encabezado.
  igual(pdf.tablas[0].head, [['', 'Efectivo', 'Bancos', 'Total']], 'tabla principal v2');
  igual(pdf.tablas[0].body.map((f) => f[0]), ['Dinero al inicio del periodo (al 30/11/2026)', '+ Se cobró', '− Se pagó material', '− Se pagaron gastos', '= Dinero disponible al 13/12/2026'], 'renglones v2 en PDF');
  const vivos = pdf.tablas.find((x) => x.head && x.head[0][0] === 'Proveedor' && x.head[0][1] === 'Anticipo pendiente');
  igual(vivos && vivos.body, [['ANA', '$3,500.00', '10/11/2026', '33'], ['PEDRO', '$3,000.00', '15/11/2026', '28']], 'tabla en PDF');
  afirmar(pdf.textos.some((t) => t.includes('Cuadra.')), 'comprobación en el PDF');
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
