// Listado de Cobros agrupado (js/cobros.js + js/cobros-agrupados.js): un renglón por cobro (Fecha, Cliente, Dinero recibido, Folios,
// Forma de pago, Ver detalle), detalle con folios y Quedó a favor del cliente, usos de saldo a favor en gris sin sumar, fila de totales,
// Revertir cobro completo, exportación agrupada con opción de desglose y Vista para captura que respeta los detalles abiertos.
// Monta los módulos reales en Chromium (Playwright) con un Firestore simulado.
//
// Uso: node scripts/verificar-cobros-listado-agrupado.js   (código de salida 1 si algo falla)

const path = require('path');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..');
const SCRIPTS = ['js/config.js', 'js/utils.js', 'js/ordenar-tabla.js', 'js/vista-captura.js', 'js/reportes.js', 'js/cxp.js', 'js/saldo-clientes.js', 'js/cxc.js', 'js/cobros-agrupados.js', 'js/cobros.js'];
const HOY = '2026-12-11';
const MSG_CONSUMIDO = 'Este anticipo ya fue aplicado a otra cuenta';

const abono = (id, monto, grupo, fecha, extra) => ({ abonoId: id, monto, fecha, referencia: 'Cheque', registradoPor: 'u', fechaRegistro: `${fecha}T17:00:00.000Z`, grupoPagoId: grupo, ...extra });
const cuenta = (id, cliente, folio, total, abonos, material) => {
  const pagado = abonos.reduce((s, a) => s + a.monto, 0);
  return { id, ventaId: 'v' + id, cliente, folio, material: material || 'PEAD', cantidad: 1000, unidad: 'KG', total, pagado, saldo: total - pagado,
    estado: pagado >= total ? 'liquidado' : (pagado > 0 ? 'parcial' : 'pendiente'), fechaVenta: '2026-11-20', abonos, abonosRevertidos: [] };
};
const cobro = (id, c, monto, grupo, fecha, forma, seg, extra) => ({ id, cxcId: c.id, ventaId: c.ventaId, folio: c.folio, cliente: c.cliente, material: c.material, cantidad: c.cantidad, unidad: 'KG',
  pagado: monto, fecha, referencia: forma, referenciaDeposito: '', origen: 'cxc_cobro_general', revertido: false, grupoPagoId: grupo, fechaRegistro: `${fecha}T17:00:${String(seg).padStart(2, '0')}.000Z`, ...extra });

function escenarioDiciembre() {
  const h93 = cuenta('h93', 'HUEVO SAN JUAN', 'V-2026-093', 92778, [abono('a93', 92778, 'g-huevo', '2026-12-10')]);
  const h87 = cuenta('h87', 'HUEVO SAN JUAN', 'V-2026-087', 303222, [abono('a87', 303222, 'g-huevo', '2026-12-10')]);
  const mp = cuenta('mp1', 'MP RECYCLING', 'V-2026-091', 50000, [abono('amp', 50000, 'g-mp', '2026-12-10', { referencia: 'Transferencia' })], 'PET');
  const e92 = cuenta('e92', 'ENVASES PLASTICOS', 'V-2026-092', 65940, [abono('a92', 65940, 'g-env', HOY, { referencia: 'Transferencia' })]);
  const e90 = cuenta('e90', 'ENVASES PLASTICOS', 'V-2026-090', 67620, [abono('a90', 67620, 'g-env', HOY, { referencia: 'Transferencia' })]);
  const acme = cuenta('ac1', 'ACME', 'V-2026-095', 1000, [abono('aac', 1000, 'g-acme', HOY, { referencia: 'Efectivo' })], 'PET');
  // Uso de saldo a favor de ACME en otra venta: sin dinero nuevo (no tiene documento en cobros).
  const acme2 = cuenta('ac2', 'ACME', 'V-2026-096', 300, [abono('aus', 300, 'g-uso', HOY, { referencia: 'Saldo a favor aplicado', fechaRegistro: `${HOY}T18:00:00.000Z` })], 'PET');
  return {
    cuentas: [h93, h87, mp, e92, e90, acme, acme2],
    cobros: [
      cobro('k93', h93, 92778, 'g-huevo', '2026-12-10', 'Cheque', 0),
      cobro('kmp', mp, 50000, 'g-mp', '2026-12-10', 'Transferencia', 1),
      cobro('k87', h87, 303222, 'g-huevo', '2026-12-10', 'Cheque', 2),
      cobro('k92', e92, 65940, 'g-env', HOY, 'Transferencia', 0),
      cobro('k90', e90, 67620, 'g-env', HOY, 'Transferencia', 0),
      cobro('kac', acme, 1000, 'g-acme', HOY, 'Efectivo', 5),
      { id: 'kan', cxcId: '', folio: 'V-2026-095', cliente: 'ACME', material: '', cantidad: 0, pagado: 500, fecha: HOY, referencia: 'Efectivo', origen: 'anticipo', revertido: false, grupoPagoId: 'g-acme', fechaRegistro: `${HOY}T17:00:05.000Z` }
    ],
    clientes: [{ id: 'ACME', nombre: 'ACME', saldoAFavor: [{ monto: 500, fecha: HOY, grupoPagoId: 'g-acme', motivo: 'Sobrante de cobro folio V-2026-095', revertido: false }, { monto: -300, fecha: HOY, grupoPagoId: 'g-uso', motivo: 'Aplicado', revertido: false }] }]
  };
}

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const igual = (real, esperado, m) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);

async function nuevaPagina(browser, { cuentas, cobros, clientes = [], escritura = true }) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('pageerror: ' + e.message));
  await page.setContent('<div id="toast-container"></div><div id="main-content"></div>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; }, auth() { return { onAuthStateChanged() {} }; } };
    window.EVE_MODULES = {};
  });
  for (const s of SCRIPTS) await page.addScriptTag({ path: path.join(RAIZ, s) });
  await page.evaluate(({ cs, co, cl, escritura, hoy }) => {
    window.mensajes = { error: [], exito: [] };
    window.prompts = [];
    window.confirms = [];
    window.respuestaPrompt = 'error de captura';
    window.respuestaConfirm = true;
    const copia = (o) => JSON.parse(JSON.stringify(o));
    const guardado = { cuentas_por_cobrar: new Map(), clientes: new Map(), cobros: new Map() };
    cs.forEach((c) => guardado.cuentas_por_cobrar.set(c.id, copia(c)));
    cl.forEach((c) => guardado.clientes.set(c.nombre, copia(c)));
    co.forEach((c) => guardado.cobros.set(c.id, copia(c)));
    window.guardado = guardado;
    const snap = (r) => ({ exists: guardado[r.col].has(r.id), id: r.id, data: () => copia(guardado[r.col].get(r.id)) });
    window.db = {
      collection: (col) => ({ doc: (id) => ({ col, id, get: async function () { return snap(this); } }) }),
      runTransaction: async (fn) => {
        const escrituras = [];
        const tx = {
          get: async (r) => snap(r),
          set: (r, d, op) => escrituras.push(() => guardado[r.col].set(r.id, op && op.merge ? { ...(guardado[r.col].get(r.id) || {}), ...copia(d) } : copia(d))),
          update: (r, d) => escrituras.push(() => guardado[r.col].set(r.id, { ...guardado[r.col].get(r.id), ...copia(d) }))
        };
        const resultado = await fn(tx);
        escrituras.forEach((e) => e());
        return resultado;
      }
    };
    window.actualizarDato = async (col, id, cambios) => { guardado[col].set(id, { ...guardado[col].get(id), ...copia(cambios) }); };
    window.eliminarDato = async (col, id) => { guardado[col].delete(id); };
    window.puedeEscribir = () => escritura;
    window.puedeLeer = () => true;
    window.showError = (m) => window.mensajes.error.push(m);
    window.showSuccess = (m) => window.mensajes.exito.push(m);
    window.EVE_HISTORIAL = { registrar: async () => {} };
    window.obtenerFechaMexico = () => hoy;
    window.prompt = (t) => { window.prompts.push(t); return window.respuestaPrompt; };
    window.confirm = (t) => { window.confirms.push(t); return window.respuestaConfirm; };
    window.csvExportados = [];
    window.exportarCSV = (filas, nombre) => window.csvExportados.push({ filas: copia(filas), nombre });
    window.EVE = { currentUser: { username: 'prueba' }, cuentasPorCobrar: copia(cs), clientes: copia(cl), cobros: copia(co), ventas: [], registrosVentas: [], proveedores: [] };
    window.EVE_MODULES.cobros.render(document.getElementById('main-content'));
  }, { cs: cuentas, co: cobros, cl: clientes, escritura, hoy: HOY });
  return page;
}

const pestana = (page, nombre) => page.locator('#main-content .destaraje-subtabs button', { hasText: nombre }).click();
const renglones = (page) => page.$$eval('#cobros-tabla tr.cobro-fila-grupo, #cobros-tabla tr.cobro-fila-uso', (rs) => rs.map((r) => [...r.cells].slice(0, 5).map((c) => c.textContent.trim())));
const filaCobro = (page, cliente) => page.locator('#cobros-tabla tr.cobro-fila-grupo', { hasText: cliente });
const detalleVisible = (page, cliente) => page.$$eval('#cobros-tabla tr.cobro-fila-detalle', (rs, cl) => {
  const clave = [...document.querySelectorAll('#cobros-tabla tr.cobro-fila-grupo')].find((r) => r.textContent.includes(cl)).dataset.clave;
  return rs.filter((r) => r.dataset.clave === clave && r.style.display !== 'none').map((r) => [...r.cells].slice(1, 5).map((c) => c.textContent.trim()));
}, cliente);

caso('Todos: HUEVO SAN JUAN 10/12/2026 cheque = 396,000.00 en UN renglón con 2 folios (MP RECYCLING aparte) y ENVASES PLASTICOS 133,560.00', async (browser) => {
  const page = await nuevaPagina(browser, escenarioDiciembre());
  await pestana(page, 'Todos');
  const filas = await renglones(page);
  igual(filas.filter((f) => f[1] === 'HUEVO SAN JUAN'), [['10/12/2026', 'HUEVO SAN JUAN', '$396,000.00', '2 folios', 'Cheque']], 'HUEVO SAN JUAN');
  igual(filas.filter((f) => f[1] === 'MP RECYCLING'), [['10/12/2026', 'MP RECYCLING', '$50,000.00', '1 folio', 'Transferencia']], 'MP RECYCLING aparte');
  igual(filas.filter((f) => f[1] === 'ENVASES PLASTICOS'), [['11/12/2026', 'ENVASES PLASTICOS', '$133,560.00', '2 folios', 'Transferencia']], 'ENVASES PLASTICOS');
  await filaCobro(page, 'ENVASES PLASTICOS').locator('.cobro-btn-detalle').click();
  igual(await detalleVisible(page, 'ENVASES PLASTICOS'), [['Folio', 'Material', 'Kg', 'Importe aplicado'], ['V-2026-090', 'PEAD', '1,000 KG', '$67,620.00'], ['V-2026-092', 'PEAD', '1,000 KG', '$65,940.00'], ['', '', '', '']], 'detalle de ENVASES');
  await page.close();
});

caso('sobrante: el detalle muestra «Quedó a favor del cliente» y Dinero recibido = Pago folios + Quedó a favor', async (browser) => {
  const page = await nuevaPagina(browser, escenarioDiciembre());
  const acme = (await renglones(page)).find((f) => f[1] === 'ACME' && f[4] === 'Efectivo');
  igual(acme, ['11/12/2026', 'ACME', '$1,500.00', '1 folio + a favor', 'Efectivo'], 'renglón de ACME');
  await filaCobro(page, 'ACME').locator('.cobro-btn-detalle').click();
  const detalle = await detalleVisible(page, 'ACME');
  igual(detalle.slice(1, 3), [['V-2026-095', 'PET', '1,000 KG', '$1,000.00'], ['Quedó a favor del cliente', '', '', '$500.00']], 'detalle con sobrante');
  await page.close();
});

caso('uso de saldo a favor: renglón gris con su etiqueta, no suma a Dinero recibido ni a los totales', async (browser) => {
  const page = await nuevaPagina(browser, escenarioDiciembre());
  const uso = (await renglones(page)).find((f) => f[4].startsWith('Uso de saldo'));
  igual(uso, ['11/12/2026', 'ACME', '$300.00 (no suma)', '1 folio', 'Uso de saldo a favor (sin dinero nuevo)'], 'renglón del uso');
  const gris = await page.$eval('#cobros-tabla tr.cobro-fila-uso', (r) => r.style.color);
  afirmar(gris === 'rgb(107, 114, 128)', 'en gris: ' + gris);
  const total = await page.$eval('#cobros-totales tr.cobros-fila-total', (r) => [...r.cells].map((c) => c.textContent.trim()));
  igual(total.slice(0, 4), ['Total del periodo (2 cobros)', '', '$135,060.00', '3 folios'], 'Hoy: 133,560 + 1,500 (sin los 300 del uso)');
  const stats = await page.textContent('#cobros-stats');
  afirmar(stats.includes('Dinero recibido: $135,060.00') && stats.includes('Uso de saldo a favor (sin dinero nuevo): $300.00'), 'stats: ' + stats);
  await page.close();
});

caso('Revertir cobro completo: confirma, pide motivo y revierte todos los folios del grupo (y nada más)', async (browser) => {
  const page = await nuevaPagina(browser, escenarioDiciembre());
  await pestana(page, 'Todos');
  await filaCobro(page, 'HUEVO SAN JUAN').locator('.cobro-btn-detalle').click();
  await page.locator('#cobros-tabla tr.cobro-detalle-acciones', { has: page.locator('.cobro-btn-revertir-completo') }).filter({ visible: true }).locator('button').click();
  await page.waitForFunction(() => window.mensajes.exito.length > 0 || window.mensajes.error.length > 0);
  igual(await page.evaluate(() => window.mensajes), { error: [], exito: ['Cobro completo revertido (2 folios)'] }, 'mensaje');
  afirmar((await page.evaluate(() => window.confirms[0])).includes('$396,000.00'), 'la confirmación dice el monto');
  const r = await page.evaluate(() => ({
    k93: window.guardado.cobros.get('k93').revertido, k87: window.guardado.cobros.get('k87').revertido, kmp: window.guardado.cobros.get('kmp').revertido,
    s93: window.guardado.cuentas_por_cobrar.get('h93').saldo, s87: window.guardado.cuentas_por_cobrar.get('h87').saldo, smp: window.guardado.cuentas_por_cobrar.get('mp1').saldo
  }));
  igual(r, { k93: true, k87: true, kmp: false, s93: 92778, s87: 303222, smp: 0 }, 'ambos folios revertidos, MP intacto');
  igual((await renglones(page)).filter((f) => f[1] === 'HUEVO SAN JUAN'), [], 'el cobro revertido se oculta');
  await page.close();
});

caso('Revertir cobro completo con sobrante: revierte folio, sobrante y saldo a favor; cancelar la confirmación no cambia nada', async (browser) => {
  const d = escenarioDiciembre();
  d.clientes[0].saldoAFavor = d.clientes[0].saldoAFavor.slice(0, 1); // el sobrante sin usar (con el uso de 300 quedaría consumido)
  const page = await nuevaPagina(browser, d);
  await filaCobro(page, 'ACME').locator('.cobro-btn-detalle').click();
  const boton = page.locator('#cobros-tabla tr.cobro-detalle-acciones').filter({ visible: true }).locator('button');
  await page.evaluate(() => { window.respuestaConfirm = false; });
  await boton.click();
  igual(await page.evaluate(() => [window.prompts.length, window.guardado.cobros.get('kac').revertido]), [0, false], 'cancelado: sin motivo ni cambios');
  await page.evaluate(() => { window.respuestaConfirm = true; });
  await boton.click();
  await page.waitForFunction(() => window.mensajes.exito.length > 0 || window.mensajes.error.length > 0);
  const r = await page.evaluate(() => ({ kac: window.guardado.cobros.get('kac').revertido, kan: window.guardado.cobros.get('kan').revertido, mov: window.guardado.clientes.get('ACME').saldoAFavor[0].revertido, err: window.mensajes.error }));
  igual(r, { kac: true, kan: true, mov: true, err: [] }, 'revertido completo');
  await page.close();
});

caso('Revertir cobro completo bloqueado si el sobrante ya se aplicó: mensaje y ningún cambio', async (browser) => {
  const d = escenarioDiciembre();
  d.clientes[0].saldoAFavor = [{ monto: 500, fecha: HOY, grupoPagoId: 'g-acme', motivo: 'Sobrante', revertido: false }, { monto: -500, fecha: HOY, grupoPagoId: 'g-uso', motivo: 'Aplicado', revertido: false }];
  const page = await nuevaPagina(browser, d);
  await filaCobro(page, 'ACME').locator('.cobro-btn-detalle').click();
  await page.locator('#cobros-tabla tr.cobro-detalle-acciones').filter({ visible: true }).locator('button').click();
  await page.waitForFunction(() => window.mensajes.error.length > 0);
  afirmar((await page.evaluate(() => window.mensajes.error[0])).includes(MSG_CONSUMIDO), 'mensaje de bloqueo');
  igual(await page.evaluate(() => [window.guardado.cobros.get('kac').revertido, window.guardado.cobros.get('kan').revertido, window.guardado.cuentas_por_cobrar.get('ac1').abonos.length]), [false, false, 1], 'sin cambios');
  await page.close();
});

caso('revertir por folio dentro del detalle sigue funcionando (solo ese folio)', async (browser) => {
  const page = await nuevaPagina(browser, escenarioDiciembre());
  await pestana(page, 'Todos');
  await filaCobro(page, 'HUEVO SAN JUAN').locator('.cobro-btn-detalle').click();
  await page.locator('#cobros-tabla tr.cobro-detalle-folio', { hasText: 'V-2026-093' }).locator('button').click();
  await page.waitForFunction(() => window.mensajes.exito.length > 0);
  igual(await page.evaluate(() => [window.guardado.cobros.get('k93').revertido, window.guardado.cobros.get('k87').revertido]), [true, false], 'solo V-2026-093');
  igual((await renglones(page)).filter((f) => f[1] === 'HUEVO SAN JUAN').map((f) => [f[2], f[3]]), [['$303,222.00', '1 folio']], 'el cobro queda con el folio vigente');
  await page.close();
});

caso('exportación CSV agrupada por defecto y con desglose al marcar la opción', async (browser) => {
  const page = await nuevaPagina(browser, escenarioDiciembre());
  await pestana(page, 'Todos');
  await page.locator('.destaraje-exportar button', { hasText: 'Exportar CSV' }).click();
  await page.check('#cobros-incluir-desglose');
  await page.locator('.destaraje-exportar button', { hasText: 'Exportar CSV' }).click();
  const [agrupado, desglose] = await page.evaluate(() => window.csvExportados.map((e) => e.filas));
  const huevo = agrupado.filter((f) => f.Cliente === 'HUEVO SAN JUAN');
  igual(huevo.map((f) => [f.Tipo, f['Dinero recibido'], f.Folios, f['Forma de pago']]), [['Cobro', 396000, 2, 'Cheque']], 'agrupado: un renglón');
  igual(desglose.filter((f) => f.Cliente === 'HUEVO SAN JUAN').map((f) => [f.Tipo, f.Folio, f['Importe aplicado']]), [['Cobro', '', ''], ['desglose', 'V-2026-087', 303222], ['desglose', 'V-2026-093', 92778]], 'con desglose');
  const total = agrupado.find((f) => f.Cliente === 'TOTAL DEL PERIODO');
  igual(total['Dinero recibido'], 396000 + 50000 + 133560 + 1500, 'total del periodo (sin el uso)');
  await page.close();
});

caso('Vista para captura: líneas agrupadas y, si el detalle está abierto, sus folios', async (browser) => {
  const page = await nuevaPagina(browser, escenarioDiciembre());
  await pestana(page, 'Todos');
  await page.fill('#cbf-desde', '2026-12-01');
  await filaCobro(page, 'HUEVO SAN JUAN').locator('.cobro-btn-detalle').click();
  await page.click('#btn-vista-captura-cobros');
  const filas = await page.$$eval('#vista-captura-overlay .captura-cuerpo tbody tr', (rs) => rs.map((r) => [...r.cells].map((c) => c.textContent.trim())));
  const i = filas.findIndex((f) => f[1] === 'HUEVO SAN JUAN');
  igual(filas[i], ['10/12/2026', 'HUEVO SAN JUAN', '$396,000.00', '2 folios', 'Cheque'], 'renglón agrupado');
  igual(filas.slice(i + 1, i + 3).map((f) => [f[1], f[2]]), [['↳ V-2026-087 · PEAD · 1,000 KG', '$303,222.00'], ['↳ V-2026-093 · PEAD · 1,000 KG', '$92,778.00']], 'detalle abierto');
  afirmar(!filas.some((f) => f[1].startsWith('↳ V-2026-092')), 'los detalles cerrados no se muestran');
  afirmar(await page.$$eval('#vista-captura-overlay button', (b) => b.every((x) => x.classList.contains('captura-cerrar'))), 'sin botones de acción');
  await page.close();
});

caso('revertidos ocultos y filtro de cliente en Todos', async (browser) => {
  const d = escenarioDiciembre();
  d.cobros.find((c) => c.id === 'kmp').revertido = true;
  const page = await nuevaPagina(browser, d);
  await pestana(page, 'Todos');
  afirmar(!(await renglones(page)).some((f) => f[1] === 'MP RECYCLING'), 'MP revertido no aparece');
  await page.fill('#cbf-cliente', 'huevo');
  igual((await renglones(page)).map((f) => f[1]), ['HUEVO SAN JUAN'], 'filtro de cliente');
  await page.fill('#cbf-cliente', '');
  await page.fill('#cbf-folio', '087');
  igual((await renglones(page)).map((f) => [f[1], f[2]]), [['HUEVO SAN JUAN', '$396,000.00']], 'filtro por folio: sale el cobro completo');
  await page.close();
});

function escenarioPartidas() {
  const partida = (id, cliente, folio, monto, material) => cuenta(id, cliente, folio, monto, [], material);
  const ventas = [
    [partida('p1', 'HUEVO SAN JUAN', 'V-2026-081', 55392, 'PEAD'), 'g-h02', '2026-12-02', 'Cheque'],
    [partida('p2', 'HUEVO SAN JUAN', 'V-2026-083', 360600, 'PEAD'), 'g-h02', '2026-12-02', 'Cheque'],
    [partida('p3', 'HUEVO SAN JUAN', 'V-2026-087', 68928, 'PEAD'), 'g-h02', '2026-12-02', 'Cheque'],
    [partida('p4', 'HUEVO SAN JUAN', 'V-2026-083', 10080, 'PP'), 'g-h02', '2026-12-02', 'Cheque'],
    [partida('q1', 'MP RECYCLING', 'V-2026-094', 34215.10, 'PET'), 'g-mp10', '2026-12-10', 'Efectivo'],
    [partida('q2', 'MP RECYCLING', 'V-2026-094', 87346.56, 'PEAD'), 'g-mp10', '2026-12-10', 'Efectivo'],
    [partida('r1', 'RAFIA Y EMPAQUES', 'V-2026-071', 5103, 'RAFIA'), 'g-raf', HOY, 'Transferencia'],
    [partida('r2', 'RAFIA Y EMPAQUES', 'V-2026-071', 4347, 'PP'), 'g-raf', HOY, 'Transferencia']
  ];
  return {
    cuentas: ventas.map(([c]) => c),
    cobros: ventas.map(([c, g, fecha, forma]) => cobro('k' + c.id, c, c.total, g, fecha, forma, 0))
  };
}

caso('folios distintos (datos reales): HUEVO SAN JUAN 02/12 «3 folios» 495,000.00, MP RECYCLING 10/12 y RAFIA Y EMPAQUES 11/12 «1 folio»; detalle por partida ordenado por folio; CSV y Vista para captura', async (browser) => {
  const page = await nuevaPagina(browser, escenarioPartidas());
  await pestana(page, 'Todos');
  const filas = await renglones(page);
  igual(filas, [
    ['11/12/2026', 'RAFIA Y EMPAQUES', '$9,450.00', '1 folio', 'Transferencia'],
    ['10/12/2026', 'MP RECYCLING', '$121,561.66', '1 folio', 'Efectivo'],
    ['02/12/2026', 'HUEVO SAN JUAN', '$495,000.00', '3 folios', 'Cheque']
  ], 'renglones');
  await filaCobro(page, 'HUEVO SAN JUAN').locator('.cobro-btn-detalle').click();
  igual((await detalleVisible(page, 'HUEVO SAN JUAN')).slice(1, 5), [
    ['V-2026-081', 'PEAD', '1,000 KG', '$55,392.00'], ['V-2026-083', 'PEAD', '1,000 KG', '$360,600.00'],
    ['V-2026-083', 'PP', '1,000 KG', '$10,080.00'], ['V-2026-087', 'PEAD', '1,000 KG', '$68,928.00']
  ], 'detalle: una partida por renglón, las del mismo folio juntas');
  await page.click('#cobros-exportar-csv, button:has-text("CSV")');
  const csv = await page.evaluate(() => window.csvExportados.slice(-1)[0].filas);
  igual(csv.filter((f) => f.Tipo === 'Cobro').map((f) => [f.Cliente, f.Folios]), [['RAFIA Y EMPAQUES', 1], ['MP RECYCLING', 1], ['HUEVO SAN JUAN', 3]], 'CSV: folios distintos');
  await page.click('#btn-vista-captura-cobros');
  const vista = await page.$$eval('#vista-captura-overlay .captura-cuerpo tbody tr', (rs) => rs.map((r) => [...r.cells].map((c) => c.textContent.trim())));
  igual(vista.filter((f) => !f[1].startsWith('↳')).map((f) => [f[1], f[3]]), [['HUEVO SAN JUAN', '3 folios'], ['MP RECYCLING', '1 folio'], ['RAFIA Y EMPAQUES', '1 folio']], 'Vista para captura: folios distintos');
  igual(vista.filter((f) => f[1].startsWith('↳')).length, 4, 'Vista para captura: las 4 partidas del detalle abierto');
  await page.close();
});

(async () => {
  const browser = await chromium.launch();
  let fallidos = 0;
  for (const c of casos) {
    try { await c.fn(browser); console.log('ok   ' + c.nombre); } catch (e) { fallidos++; console.error('FALLA ' + c.nombre + ': ' + e.message); }
  }
  await browser.close();
  console.log(`\n${casos.length - fallidos}/${casos.length} casos correctos`);
  process.exit(fallidos ? 1 : 0);
})();
