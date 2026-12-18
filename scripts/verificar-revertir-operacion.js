// Verifica la reversión de una operación de pago a proveedor COMPLETA (js/revertir-operacion.js) y la limpieza visual asociada:
//  - Operación solo de tickets (6 tickets, como FRANCISCO 12/12/2026): abonos fuera, pagado/saldo/estado recalculados, pagos y recibo
//    marcados revertido, historial_cambios, una sola transacción.
//  - Efectivo + uso de anticipo: el anticipo usado regresa al saldo a favor.
//  - Operación que dejó anticipo sin usar: el anticipo se quita.
//  - Anticipo ya consumido por pagos posteriores: bloqueada, con el pago posterior a revertir primero, y sin escribir nada.
//  - Doble clic en «Revertir operación»: una sola transacción.
//  - Tras cada reversión el Estado de cuenta sencillo sigue cuadrando contra CxP.
//  - Recibos de Pago: sin revertidos, sin «Uso de anticipo», columnas de dinero a la izquierda y botón Revertir solo con escritura en CxP.
//  - CxP > Pagos por día: botón Revertir por renglón (y en el anticipo), solo con escritura en CxP.
// Corre con: node scripts/verificar-revertir-operacion.js
const path = require('path');
const { chromium } = require('playwright');

const RAIZ = path.resolve(__dirname, '..');
const FECHA = '2026-12-17';
const BASE = ['js/config.js', 'js/utils.js', 'js/vista-captura.js', 'js/permisos.js', 'js/ordenar-tabla.js', 'js/reportes.js', 'js/voz.js',
  'js/anticipos-proveedor.js', 'js/cxp.js', 'js/revertir-operacion.js', 'js/recibos-pago.js'];
const ESCRITURA = { pagos: 'escritura', cxp: 'escritura', admin: 'lectura' };
const LECTURA = { pagos: 'escritura', cxp: 'lectura', admin: 'lectura' };

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
function igual(obtenido, esperado, que) {
  const a = JSON.stringify(obtenido);
  const b = JSON.stringify(esperado);
  if (a !== b) throw new Error(`${que}: esperado ${b}, obtenido ${a}`);
}
function afirmar(cond, que) { if (!cond) throw new Error(que); }

// ── Escenarios (colecciones de Firestore) ──
const cuenta = (id, proveedor, ticket, total, abonos, fechaTicket) => {
  const pagado = abonos.reduce((s, a) => s + a.monto, 0);
  return { id, proveedor, ticket, material: 'PET', kg: 100, precioEfectivo: total / 100, total, pagado, saldo: total - pagado,
    estado: pagado >= total ? 'liquidado' : (pagado > 0 ? 'parcial' : 'pendiente'), fechaTicket: fechaTicket || '2026-12-10', abonos, abonosRevertidos: [] };
};
const abono = (monto, fecha, grupoPagoId, referencia) => ({ monto, fecha, grupoPagoId, abonoId: `ab-${grupoPagoId}-${monto}-${Math.random().toString(36).slice(2, 7)}`, referencia: referencia || 'Recibo' });
const pago = (id, proveedor, ticket, pagado, fecha, grupoPagoId, extra) => ({ id, proveedor, ticket, pagado, fecha, grupoPagoId, origen: ticket ? 'recibo_pendiente' : 'anticipo', total: 0, kg: 0, ...extra });

// FRANCISCO 12/12/2026: un recibo que pagó 6 tickets completos.
function escenarioFrancisco() {
  const g = 'g-fco-1212';
  const montos = [1200, 3450.5, 980, 2210, 1500, 760.25];
  const cuentas = montos.map((m, i) => cuenta(`cf${i}`, 'FRANCISCO', String(2001 + i), m, [abono(m, '2026-12-12', g)]));
  return {
    g,
    cuentas_por_pagar: cuentas,
    pagos: montos.map((m, i) => pago(`pf${i}`, 'FRANCISCO', String(2001 + i), m, '2026-12-12', g)),
    proveedores: [],
    recibos_pago: [{ id: 'rf', proveedor: 'FRANCISCO', grupoPagoId: g, fecha: '2026-12-12', totalPago: montos.reduce((s, m) => s + m, 0), anticipo: 0,
      tickets: cuentas.map((c) => ({ ticket: c.ticket, monto: c.total })), formaPago: 'efectivo', timestamp: '2026-12-12T18:00:00.000Z' }]
  };
}

// Proveedor con un anticipo previo (gA, 1,000) y luego una operación gB: 500 en efectivo + 1,000 de uso de anticipo al ticket 3001.
function escenarioEfectivoMasAnticipo() {
  return {
    g: 'gB',
    cuentas_por_pagar: [cuenta('c3001', 'LUPITA', '3001', 1500, [abono(500, '2026-12-14', 'gB'), abono(1000, '2026-12-14', 'gB', 'Saldo a favor aplicado')])],
    pagos: [pago('pa', 'LUPITA', '', 1000, '2026-12-01', 'gA'), pago('pb', 'LUPITA', '3001', 500, '2026-12-14', 'gB')],
    proveedores: [{ id: 'LUPITA', nombre: 'LUPITA', saldoAFavor: [
      { monto: 1000, fecha: '2026-12-01', motivo: 'Anticipo en recibo', grupoPagoId: 'gA', revertido: false },
      { monto: -1000, fecha: '2026-12-14', motivo: 'Aplicado a CxP del ticket 3001', grupoPagoId: 'gB', revertido: false }
    ] }],
    recibos_pago: [
      { id: 'ra', proveedor: 'LUPITA', grupoPagoId: 'gA', fecha: '2026-12-01', totalPago: 0, anticipo: 1000, tickets: [], formaPago: 'efectivo' },
      { id: 'rb', proveedor: 'LUPITA', grupoPagoId: 'gB', fecha: '2026-12-14', totalPago: 500, anticipo: 0, tickets: [{ ticket: '3001', monto: 500 }], formaPago: 'efectivo' }
    ]
  };
}

// Operación gC: 300 al ticket 4001 + 700 de anticipo que nadie ha usado. extraUso: un uso posterior (gE) de 500 al ticket 4002.
function escenarioAnticipo(extraUso) {
  const cuentas = [cuenta('c4001', 'ROSA', '4001', 300, [abono(300, '2026-12-08', 'gC')])];
  const movimientos = [{ monto: 700, fecha: '2026-12-08', motivo: 'Anticipo en recibo', grupoPagoId: 'gC', revertido: false }];
  if (extraUso) {
    cuentas.push(cuenta('c4002', 'ROSA', '4002', 800, [abono(500, '2026-12-11', 'gE', 'Saldo a favor aplicado')], '2026-12-11'));
    movimientos.push({ monto: -500, fecha: '2026-12-11', motivo: 'Aplicado automáticamente a CxP del ticket 4002', grupoPagoId: 'gE', revertido: false });
  }
  return {
    g: 'gC',
    cuentas_por_pagar: cuentas,
    pagos: [pago('pc1', 'ROSA', '4001', 300, '2026-12-08', 'gC'), pago('pc2', 'ROSA', '', 700, '2026-12-08', 'gC')],
    proveedores: [{ id: 'ROSA', nombre: 'ROSA', saldoAFavor: movimientos }],
    recibos_pago: [{ id: 'rc', proveedor: 'ROSA', grupoPagoId: 'gC', fecha: '2026-12-08', totalPago: 300, anticipo: 700, tickets: [{ ticket: '4001', monto: 300 }], formaPago: 'efectivo' }]
  };
}

// ── Página con base simulada: transacciones todo o nada sobre colecciones en memoria ──
async function pagina(browser, escenario, permisos) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="toast-container"></div><div id="main-content"></div></body></html>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; }, auth() { return { onAuthStateChanged() {} }; } };
    window.EVE_MODULES = {};
  });
  for (const s of BASE) await page.addScriptTag({ path: path.join(RAIZ, s) });
  await page.evaluate(([esc, fecha, permisos]) => {
    const copia = (x) => JSON.parse(JSON.stringify(x));
    const tablas = {};
    ['cuentas_por_pagar', 'pagos', 'proveedores', 'recibos_pago', 'historial_cambios'].forEach((c) => {
      tablas[c] = {};
      (esc[c] || []).forEach((d) => { tablas[c][d.id] = copia(d); });
    });
    window.__tablas = tablas;
    window.__transacciones = 0;
    window.__retener = null;
    window.__mensajes = [];
    window.__exitos = [];
    window.EVE = {
      currentUser: { username: 'prueba', permisosResueltos: permisos },
      cuentasPorPagar: copia(esc.cuentas_por_pagar || []), registrosPagos: copia(esc.pagos || []), proveedores: copia(esc.proveedores || []),
      registrosDestaraje: [], precios: [], ventas: [], cobros: [], cuentasPorCobrar: [], clientes: []
    };
    window.obtenerFechaMexico = () => fecha;
    window.ENFRIAMIENTO_DOBLE_REGISTRO_MS = 50;
    window.showError = (m) => window.__mensajes.push(m);
    window.showSuccess = (m) => window.__exitos.push(m);
    let n = 0;
    const docRef = (c, id) => ({
      id, __c: c,
      get: async () => ({ id, exists: !!tablas[c][id], data: () => copia(tablas[c][id]) }),
      update: async (d) => { Object.assign(tablas[c][id], copia(d)); },
      set: async (d) => { tablas[c][id] = copia(d); }
    });
    const consulta = (c, filtro) => ({
      where: (campo, op, valor) => consulta(c, (d) => (!filtro || filtro(d)) && d[campo] === valor),
      orderBy: () => consulta(c, filtro),
      get: async () => {
        const docs = Object.entries(tablas[c]).filter(([, d]) => !filtro || filtro(d)).map(([id, d]) => ({ id, data: () => copia(d) }));
        return { docs, empty: docs.length === 0, size: docs.length, forEach: (f) => docs.forEach(f) };
      }
    });
    window.db = {
      collection: (c) => ({ doc: (id) => docRef(c, id || `auto${++n}`), add: async (d) => { const id = `auto${++n}`; tablas[c][id] = copia(d); return { id }; }, ...consulta(c) }),
      runTransaction: async (fn) => {
        const pendientes = [];
        const tx = {
          get: async (ref) => ({ id: ref.id, exists: !!tablas[ref.__c][ref.id], data: () => copia(tablas[ref.__c][ref.id]) }),
          update: (ref, d) => { pendientes.push(() => Object.assign(tablas[ref.__c][ref.id], copia(d))); },
          set: (ref, d) => { pendientes.push(() => { tablas[ref.__c][ref.id] = copia(d); }); }
        };
        const r = await fn(tx);
        if (window.__retener) { const p = window.__retener; window.__retener = null; await p; }
        pendientes.forEach((aplicar) => aplicar());
        window.__transacciones += 1;
        return r;
      }
    };
  }, [escenario, FECHA, permisos || ESCRITURA]);
  page.errores = errores;
  return page;
}

const tablas = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__tablas)));

// Estado de cuenta sencillo con lo que quedó en la base (todo el historial).
const estado = (page, proveedor) => page.evaluate((prov) => {
  const t = window.__tablas;
  const lista = (c) => Object.entries(t[c]).map(([id, d]) => ({ id, ...d }));
  const e = window.EVE_ANTICIPOS.estadoCuentaProveedor({
    cuentasPorPagar: lista('cuentas_por_pagar'), recibos: lista('recibos_pago'), pagos: lista('pagos'), proveedores: lista('proveedores'),
    proveedor: prov, desde: '', hasta: '', hoy: '2026-12-17'
  });
  return { saldoFinal: e.saldoFinal, cuadra: e.cuadre.cuadra, diferencia: e.cuadre.diferencia, saldoCxP: e.cuadre.saldoCxP, anticipo: e.cuadre.anticipoVigente };
}, proveedor);

// Abre el modal, captura el motivo y confirma.
async function revertirDesdeModal(page, grupo) {
  await page.evaluate((g) => window.EVE_REVERTIR_OPERACION.abrir([g]), grupo);
  await page.fill('#rev-op-motivo', 'Captura equivocada');
  await page.click('#rev-op-confirmar');
  await page.waitForTimeout(120);
}

caso('Solo tickets (FRANCISCO 12/12/2026, 6 tickets): una transacción revierte abonos, pagos y recibo; CxP recalculada; Estado de cuenta cuadra', async (browser) => {
  const esc = escenarioFrancisco();
  const page = await pagina(browser, esc);
  const antes = await estado(page, 'FRANCISCO');
  igual([antes.cuadra, antes.saldoCxP], [true, 0], 'antes: cuadra y CxP en 0');
  // Vista previa del modal.
  await page.evaluate((g) => window.EVE_REVERTIR_OPERACION.abrir([g]), esc.g);
  const textoModal = await page.$eval('#rev-op-overlay', (o) => o.textContent);
  afirmar(textoModal.includes('FRANCISCO') && textoModal.includes('12/12/2026'), 'el modal muestra proveedor y fecha');
  igual(await page.$$eval('#rev-op-overlay tbody tr', (f) => f.length), 6, 'el modal lista los 6 tickets');
  afirmar(textoModal.includes('$10,100.75'), 'el modal muestra el total de tickets y el saldo CxP resultante');
  await page.fill('#rev-op-motivo', 'Recibo capturado dos veces');
  await page.click('#rev-op-confirmar');
  await page.waitForTimeout(120);
  const t = await tablas(page);
  igual(Object.values(t.cuentas_por_pagar).map((c) => [c.pagado, c.saldo, c.estado, c.abonos.length, c.abonosRevertidos.length]),
    esc.cuentas_por_pagar.map((c) => [0, c.total, 'pendiente', 0, 1]), 'cuentas recalculadas');
  afirmar(Object.values(t.pagos).every((p) => p.revertido === true && p.revertidoMotivo === 'Recibo capturado dos veces' && p.revertidoPor === 'prueba'), 'los 6 pagos revertidos');
  igual([t.recibos_pago.rf.revertido, Object.keys(t.recibos_pago).length], [true, 1], 'el recibo queda marcado revertido, no se borra');
  const hist = Object.values(t.historial_cambios);
  igual([hist.length, hist[0].accion, hist[0].registroId, hist[0].motivo], [1, 'revertir_operacion', esc.g, 'Recibo capturado dos veces'], 'historial_cambios');
  igual(await page.evaluate(() => window.__transacciones), 1, 'una sola transacción');
  igual(await page.evaluate(() => [window.EVE.cuentasPorPagar[0].saldo, window.EVE.registrosPagos[0].revertido]), [1200, true], 'memoria actualizada');
  const despues = await estado(page, 'FRANCISCO');
  igual([despues.cuadra, despues.saldoCxP, despues.saldoFinal], [true, 10100.75, 10100.75], 'Estado de cuenta cuadra tras revertir');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Efectivo + uso de anticipo: el anticipo usado regresa al saldo a favor; Estado de cuenta cuadra', async (browser) => {
  const esc = escenarioEfectivoMasAnticipo();
  const page = await pagina(browser, esc);
  igual((await estado(page, 'LUPITA')).cuadra, true, 'antes cuadra');
  await revertirDesdeModal(page, 'gB');
  const t = await tablas(page);
  igual([t.cuentas_por_pagar.c3001.pagado, t.cuentas_por_pagar.c3001.saldo, t.cuentas_por_pagar.c3001.abonos.length], [0, 1500, 0], 'ticket 3001 sin abonos');
  const movs = t.proveedores.LUPITA.saldoAFavor;
  igual(movs.map((m) => [m.grupoPagoId, !!m.revertido]), [['gA', false], ['gB', true]], 'el uso de anticipo se revierte; el anticipo original sigue');
  igual(movs.filter((m) => !m.revertido).reduce((s, m) => s + m.monto, 0), 1000, 'saldo a favor de vuelta en 1,000');
  igual([t.pagos.pb.revertido, !!t.pagos.pa.revertido, t.recibos_pago.rb.revertido, !!t.recibos_pago.ra.revertido], [true, false, true, false], 'solo la operación gB');
  const e = await estado(page, 'LUPITA');
  igual([e.cuadra, e.saldoCxP, e.anticipo], [true, 1500, 1000], 'Estado de cuenta cuadra (CxP 1,500 − anticipo 1,000)');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Operación que dejó anticipo sin usar: el anticipo se quita; Estado de cuenta cuadra', async (browser) => {
  const page = await pagina(browser, escenarioAnticipo(false));
  await page.evaluate(() => window.EVE_REVERTIR_OPERACION.abrir(['gC']));
  const texto = await page.$eval('#rev-op-overlay', (o) => o.textContent);
  afirmar(texto.includes('Anticipo que se quita') && texto.includes('$700.00'), 'el modal muestra el anticipo que se quita');
  afirmar(texto.includes('Saldo a favor: $700.00 → $0.00'), 'el modal muestra el saldo a favor resultante');
  await page.fill('#rev-op-motivo', 'Error');
  await page.click('#rev-op-confirmar');
  await page.waitForTimeout(120);
  const t = await tablas(page);
  igual([t.proveedores.ROSA.saldoAFavor[0].revertido, t.pagos.pc1.revertido, t.pagos.pc2.revertido, t.cuentas_por_pagar.c4001.saldo], [true, true, true, 300], 'anticipo, pagos y ticket');
  const e = await estado(page, 'ROSA');
  igual([e.cuadra, e.saldoCxP, e.anticipo], [true, 300, 0], 'Estado de cuenta cuadra');
  await page.close();
});

caso('Anticipo ya consumido por un pago posterior: bloqueada, dice qué revertir primero y no escribe nada', async (browser) => {
  const esc = escenarioAnticipo(true);
  const page = await pagina(browser, esc);
  const antes = await tablas(page);
  await page.evaluate(() => window.EVE_REVERTIR_OPERACION.abrir(['gC']));
  const texto = await page.$eval('#rev-op-overlay', (o) => o.textContent);
  afirmar(texto.includes('No se puede revertir') && texto.includes('ticket 4002') && texto.includes('11/12/2026'), `mensaje con el pago posterior: ${texto}`);
  igual(await page.$('#rev-op-confirmar'), null, 'sin botón de confirmar');
  // Aunque se llame directo, la transacción relee y rechaza.
  const error = await page.evaluate(() => window.EVE_REVERTIR_OPERACION.revertirOperacion('gC', 'x').then(() => null, (e) => e.message));
  afirmar(error && error.includes('Revierte primero'), `rechazo en la transacción: ${error}`);
  igual(await tablas(page), antes, 'la base no cambió');
  igual(await page.evaluate(() => window.__transacciones), 0, 'ninguna transacción aplicada');
  // Revertido primero el uso posterior (gE), ya se puede.
  await revertirDesdeModal(page, 'gE');
  await revertirDesdeModal(page, 'gC');
  const t = await tablas(page);
  igual(t.proveedores.ROSA.saldoAFavor.map((m) => m.revertido), [true, true], 'ambos movimientos revertidos');
  igual((await estado(page, 'ROSA')).cuadra, true, 'Estado de cuenta cuadra');
  await page.close();
});

caso('Doble clic en «Revertir operación»: una sola transacción y una sola entrada de historial', async (browser) => {
  const esc = escenarioFrancisco();
  const page = await pagina(browser, esc);
  await page.evaluate((g) => window.EVE_REVERTIR_OPERACION.abrir([g]), esc.g);
  await page.fill('#rev-op-motivo', 'Doble clic');
  await page.evaluate(() => { window.__retener = new Promise((r) => { window.__soltar = r; }); });
  await page.click('#rev-op-confirmar');
  igual(await page.$eval('#rev-op-confirmar', (b) => [b.disabled, b.textContent.trim()]), [true, 'Guardando...'], 'botón en «Guardando...»');
  await page.$eval('#rev-op-confirmar', (b) => { b.disabled = false; b.click(); b.click(); });
  await page.evaluate(() => window.__soltar());
  await page.waitForTimeout(150);
  igual(await page.evaluate(() => window.__transacciones), 1, 'una transacción');
  igual(Object.keys((await tablas(page)).historial_cambios).length, 1, 'una entrada de historial');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Recibos de Pago: sin revertidos ni «Uso de anticipo», dinero alineado a la izquierda y Revertir solo con escritura en CxP', async (browser) => {
  const esc = escenarioEfectivoMasAnticipo();
  // Un recibo de GERMAN del 16/12/2026 ya revertido (antes salía tachado).
  esc.recibos_pago.push({ id: 'rg', proveedor: 'GERMAN', grupoPagoId: 'gG', fecha: '2026-12-16', totalPago: 900, anticipo: 0, tickets: [{ ticket: '5001', monto: 900 }], formaPago: 'efectivo', revertido: true });
  esc.pagos.push(pago('pg', 'GERMAN', '5001', 900, '2026-12-16', 'gG', { revertido: true }));
  for (const [permisos, conBoton] of [[ESCRITURA, true], [LECTURA, false]]) {
    const page = await pagina(browser, esc, permisos);
    await page.evaluate(() => window.EVE_MODULES.recibosPago.render(document.getElementById('main-content')));
    await page.selectOption('#rpg-periodo', 'personalizado');
    await page.waitForTimeout(150);
    const filas = await page.$$eval('#rpg-tabla tr', (trs) => trs.map((tr) => tr.textContent));
    igual(filas.length, 2, `solo los 2 recibos vigentes (${filas.join(' | ')})`);
    afirmar(!filas.some((f) => f.includes('GERMAN')), 'el recibo revertido de GERMAN no aparece');
    afirmar(!filas.some((f) => f.includes('Uso de anticipo')), 'sin renglones de Uso de anticipo');
    const pie = await page.$eval('#rpg-totales', (p) => p.textContent);
    afirmar(!pie.includes('Uso de anticipo'), 'sin total de Uso de anticipo');
    igual(await page.$$eval('#rpg-tabla tr:first-child td', (tds) => [3, 4, 5].map((i) => tds[i].style.textAlign)), ['left', 'left', 'left'], 'cifras a la izquierda');
    igual(await page.$$eval('thead th', (ths) => [3, 4, 5].map((i) => ths[i].style.textAlign)), ['left', 'left', 'left'], 'títulos a la izquierda');
    igual(await page.$$eval('#rpg-tabla .btn-revertir-operacion', (b) => b.length), conBoton ? 2 : 0, `botones Revertir con ${permisos.cxp}`);
    igual(page.errores, [], 'errores de JS');
    await page.close();
  }
});

caso('CxP > Pagos por día: Revertir en cada renglón (y en el anticipo) solo con escritura en CxP; revierte la operación elegida', async (browser) => {
  for (const [permisos, conBoton] of [[ESCRITURA, true], [LECTURA, false]]) {
    const page = await pagina(browser, escenarioAnticipo(false), permisos);
    await page.evaluate(() => {
      const nodo = window.EVE_CXP.crearPagosPorDiaCxP(window.EVE.cuentasPorPagar.filter((c) => c.proveedor === 'ROSA'), 'ROSA');
      document.getElementById('main-content').appendChild(nodo);
      nodo.querySelector('details').open = true;
    });
    igual(await page.$$eval('.cxp-pagos-por-dia .btn-revertir-operacion', (b) => b.length), conBoton ? 2 : 0, `botones (día + anticipo) con ${permisos.cxp}`);
    if (conBoton) {
      await page.click('.cxp-pagos-por-dia .btn-revertir-operacion');
      await page.fill('#rev-op-motivo', 'Desde Pagos por día');
      await page.click('#rev-op-confirmar');
      await page.waitForTimeout(120);
      igual((await tablas(page)).cuentas_por_pagar.c4001.saldo, 300, 'operación revertida desde Pagos por día');
    }
    igual(page.errores, [], 'errores de JS');
    await page.close();
  }
});

(async () => {
  let fallos = 0;
  const browser = await chromium.launch();
  for (const { nombre, fn } of casos) {
    try {
      await fn(browser);
      console.log(`OK ${nombre}`);
    } catch (e) {
      fallos += 1;
      console.log(`FALLA ${nombre}\n     ${e.message.split('\n')[0]}`);
    }
  }
  await browser.close();
  console.log(`\n${casos.length - fallos}/${casos.length} casos correctos`);
  process.exit(fallos ? 1 : 0);
})();
