// Verifica «Ajustar ticket con pago aplicado» (js/ajustar-ticket.js, solo Admin) y el fix de revertir UNA aplicación de un pago en
// efectivo (EVE_CXP.revertirAbono), con datos simulados del caso NOYOLA (semana 14-20/12/2026):
//   saldo inicial 11,974 (pagado aparte) · pago del 17/12 de 40,000 = tickets 1834 (1,210 kg P.E. a 7.80 = 9,438), 1861 (6,960),
//   1867 (5,220), 1876 (6,000) + 12,382 de anticipo. Con el P.E. a 8.50 (10,285) lo correcto es NOS DEBES 11,535.
// Casos:
//  1. Revertir la aplicación del 1834 (fix): el monto regresa al saldo a favor, el anticipo y los pagos NO se revierten, el renglón
//     «Te pagamos» sigue en 40,000; tras repreciar a 8.50 el Estado de cuenta da NOS DEBES 11,535 y cuadra con CxP.
//  2. NOYOLA completo con Ajustar ticket (subir precio): 1834 a 8.50 → saldo pendiente 847, sin tocar saldo a favor; NOS DEBES 11,535.
//  3. Bajar precio por debajo de lo aplicado: el excedente pasa a saldo a favor (ajuste-ticket con el grupoPagoId del pago); el recibo
//     recalcula Pago tickets / Quedó de anticipo y su Dinero entregado no cambia; cuadra con CxP y «¿Dónde está el dinero?».
//  4. Bajar kg por debajo de lo aplicado con dos pagos: recorta primero la aplicación más reciente; Báscula y Pagos reciben el kg nuevo.
//  5. Cambiar material: CxP, Báscula y Pagos con el material nuevo; bitácora historialAjustes con antes/después y motivo.
//  6. Usuario no Admin: el botón no aparece (CxP y Compras > Pagos) y la escritura se rechaza sin tocar la base.
//  7. Motivo obligatorio y precio con un decimal; una cuenta sin pagos no ofrece Ajustar ticket (sigue la edición normal).
// Corre con: node scripts/verificar-ajustar-ticket.js
const path = require('path');
const { chromium } = require('playwright');

const RAIZ = path.resolve(__dirname, '..');
const BASE = ['js/config.js', 'js/utils.js', 'js/vista-captura.js', 'js/permisos.js', 'js/ordenar-tabla.js', 'js/reportes.js', 'js/voz.js',
  'js/anticipos-proveedor.js', 'js/cxp.js', 'js/revertir-operacion.js', 'js/ajustar-ticket.js', 'js/pagos.js'];
const ADMIN = { pagos: 'escritura', cxp: 'escritura', destaraje: 'escritura', admin: 'escritura' };
const NO_ADMIN = { pagos: 'escritura', cxp: 'escritura', destaraje: 'escritura', admin: 'lectura' };
const G0 = 'g-noyola-1501';
const G = 'g-noyola-1712';

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
function igual(obtenido, esperado, que) {
  const a = JSON.stringify(obtenido);
  const b = JSON.stringify(esperado);
  if (a !== b) throw new Error(`${que}: esperado ${b}, obtenido ${a}`);
}
function afirmar(cond, que) { if (!cond) throw new Error(que); }

// ── Escenario NOYOLA ──
const abono = (id, monto, fecha, grupoPagoId, fechaRegistro) => ({ abonoId: id, monto, fecha, grupoPagoId, referencia: 'Recibo', registradoPor: 'Neto',
  fechaRegistro: fechaRegistro || `${fecha}T18:00:00.000Z` });
function cuenta(id, ticket, kg, precioAplicado, abonos, extra) {
  const total = Math.round(kg * (precioAplicado + 0.1) * 100) / 100;
  const pagado = abonos.reduce((s, a) => s + a.monto, 0);
  return { id, proveedor: 'NOYOLA', ticket, material: 'P.E.', kg, precioAplicado, precioBase: precioAplicado, comisionPorKg: 0.1,
    precioEfectivo: Math.round((precioAplicado + 0.1) * 100) / 100, montoMaterial: Math.round(kg * precioAplicado * 100) / 100,
    montoComision: Math.round(kg * 0.1 * 100) / 100, total, iva: 0, pagado, saldo: Math.round((total - pagado) * 100) / 100,
    estado: pagado >= total ? 'liquidado' : (pagado > 0 ? 'parcial' : 'pendiente'), fechaTicket: '2026-12-15', abonos, abonosRevertidos: [],
    precioNegociado: null, motivoAjustePrecio: null, aprobacion: { tipo: 'foto' }, ...extra };
}
const pago = (id, ticket, pagado, fecha, grupoPagoId, extra) => ({ id, proveedor: 'NOYOLA', ticket, pagado, fecha, grupoPagoId,
  origen: ticket ? 'recibo_pendiente' : 'anticipo', material: ticket ? 'P.E.' : '', kg: 0, total: 0, fechaRegistro: `${fecha}T18:00:00.000Z`, ...extra });
const bascula = (id, ticket, kg, material) => ({ id, ticket, proveedor: 'NOYOLA', material: material || 'P.E.', kg, fechaEntrada: '2026-12-15' });

function escenarioNoyola() {
  const tickets = [['c1834', '1834', 1210, 7.7], ['c1861', '1861', 1200, 5.7], ['c1867', '1867', 900, 5.7], ['c1876', '1876', 1000, 5.9]];
  const cuentas = tickets.map(([id, t, kg, p]) => {
    const total = Math.round(kg * (p + 0.1) * 100) / 100;
    return cuenta(id, t, kg, p, [abono(`ab-${t}`, total, '2026-12-17', G)]);
  });
  cuentas.unshift({ id: 'cSI', proveedor: 'NOYOLA', ticket: 'SI-NOYOLA', material: '', kg: 0, total: 11974, iva: 0, pagado: 11974, saldo: 0,
    estado: 'liquidado', fechaTicket: '2026-12-01', tipo: 'saldo_inicial', aprobacion: { tipo: 'saldo_inicial' },
    abonos: [abono('ab-si', 11974, '2026-12-15', G0)], abonosRevertidos: [] });
  return {
    cuentas_por_pagar: cuentas,
    pagos: [
      pago('p-si', 'SI-NOYOLA', 11974, '2026-12-15', G0, { abonoSaldoInicial: true }),
      ...cuentas.slice(1).map((c) => pago(`p-${c.ticket}`, c.ticket, c.total, '2026-12-17', G, { kg: c.kg })),
      pago('p-ant', '', 12382, '2026-12-17', G)
    ],
    proveedores: [{ id: 'NOYOLA', nombre: 'NOYOLA', saldoAFavor: [{ monto: 12382, fecha: '2026-12-17', motivo: 'Anticipo en recibo', grupoPagoId: G, revertido: false }] }],
    recibos_pago: [{ id: 'r1712', proveedor: 'NOYOLA', grupoPagoId: G, fecha: '2026-12-17', totalPago: 27618, anticipo: 12382, dineroEntregado: 40000,
      tickets: cuentas.slice(1).map((c) => ({ ticket: c.ticket, monto: c.total })), formaPago: 'efectivo', timestamp: '2026-12-17T18:00:00.000Z' }],
    destaraje: tickets.map(([id, t, kg]) => bascula(`b${t}`, t, kg))
  };
}

// ── Página con base simulada: transacciones todo o nada sobre colecciones en memoria ──
async function pagina(browser, escenario, permisos) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="toast-container"></div><div id="main-content"></div></body></html>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; }, auth() { return { onAuthStateChanged() {} }; } };
    window.EVE_MODULES = {};
  });
  for (const s of BASE) await page.addScriptTag({ path: path.join(RAIZ, s) });
  await page.evaluate(([esc, permisos]) => {
    const copia = (x) => JSON.parse(JSON.stringify(x));
    const tablas = {};
    ['cuentas_por_pagar', 'pagos', 'proveedores', 'recibos_pago', 'historial_cambios', 'destaraje'].forEach((c) => {
      tablas[c] = {};
      (esc[c] || []).forEach((d) => { tablas[c][d.id] = copia(d); });
    });
    window.__tablas = tablas;
    window.__transacciones = 0;
    window.__mensajes = [];
    window.__exitos = [];
    window.EVE = {
      currentUser: { id: 'uid-neto', username: 'neto', nombre: 'Neto', permisosResueltos: permisos },
      cuentasPorPagar: copia(esc.cuentas_por_pagar || []), registrosPagos: copia(esc.pagos || []), proveedores: copia(esc.proveedores || []),
      registrosDestaraje: copia(esc.destaraje || []), registrosDestarajeRaw: copia(esc.destaraje || []),
      precios: [], ventas: [], cobros: [], cuentasPorCobrar: [], clientes: [], registrosVentas: [], registrosMinistraciones: [],
      composiciones: [], recibosPendientes: [], auditorias: [], metaPiezasDia: {}, comisionPorKg: 0.1, fechaCorteAuditoria: '2026-07-01'
    };
    window.obtenerFechaMexico = () => '2026-12-18';
    window.ENFRIAMIENTO_DOBLE_REGISTRO_MS = 50;
    window.showError = (m) => window.__mensajes.push(m);
    window.showSuccess = (m) => window.__exitos.push(m);
    window.EVE_HISTORIAL = { registrar: async () => {} };
    let n = 0;
    const docRef = (c, id) => ({
      id, __c: c,
      get: async () => ({ id, exists: !!tablas[c][id], data: () => copia(tablas[c][id]) }),
      update: async (d) => { Object.assign(tablas[c][id], copia(d)); },
      set: async (d, op) => { tablas[c][id] = op && op.merge ? { ...(tablas[c][id] || {}), ...copia(d) } : copia(d); }
    });
    const consulta = (c, filtro) => ({
      where: (campo, op, valor) => consulta(c, (d) => (!filtro || filtro(d)) && d[campo] === valor),
      orderBy: () => consulta(c, filtro),
      limit: () => consulta(c, filtro),
      get: async () => {
        const docs = Object.entries(tablas[c] || {}).filter(([, d]) => !filtro || filtro(d)).map(([id, d]) => ({ id, data: () => copia(d) }));
        return { docs, empty: docs.length === 0, size: docs.length, forEach: (f) => docs.forEach(f) };
      }
    });
    window.db = {
      collection: (c) => {
        if (!tablas[c]) tablas[c] = {};
        return { doc: (id) => docRef(c, id || `auto${++n}`), add: async (d) => { const id = `auto${++n}`; tablas[c][id] = copia(d); return { id }; }, ...consulta(c) };
      },
      runTransaction: async (fn) => {
        const pendientes = [];
        const tx = {
          get: async (ref) => ({ id: ref.id, exists: !!tablas[ref.__c][ref.id], data: () => copia(tablas[ref.__c][ref.id]) }),
          update: (ref, d) => { pendientes.push(() => Object.assign(tablas[ref.__c][ref.id], copia(d))); },
          set: (ref, d) => { pendientes.push(() => { tablas[ref.__c][ref.id] = copia(d); }); }
        };
        const r = await fn(tx);
        pendientes.forEach((aplicar) => aplicar());
        window.__transacciones += 1;
        return r;
      }
    };
    // Las escrituras directas (actualizarDato) también van a la base simulada.
    window.actualizarDato = async (c, id, d) => { Object.assign(tablas[c][id], copia(d)); };
    window.guardarDato = async (c, d) => { const id = `auto${++n}`; tablas[c][id] = copia(d); return id; };
  }, [escenario, permisos || ADMIN]);
  page.errores = errores;
  return page;
}

const tablas = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__tablas)));

// Estado de cuenta sencillo (todo el historial y la semana 14-20/12) y «¿Dónde está el dinero?» con lo que quedó en la base.
const estado = (page) => page.evaluate(() => {
  const t = window.__tablas;
  const lista = (c) => Object.entries(t[c]).map(([id, d]) => ({ id, ...d }));
  const datos = { cuentasPorPagar: lista('cuentas_por_pagar'), recibos: lista('recibos_pago'), pagos: lista('pagos'), proveedores: lista('proveedores'), proveedor: 'NOYOLA', hoy: '2026-12-18' };
  const e = window.EVE_ANTICIPOS.estadoCuentaProveedor({ ...datos, desde: '', hasta: '' });
  const semana = window.EVE_ANTICIPOS.estadoCuentaProveedor({ ...datos, desde: '2026-12-14', hasta: '2026-12-20' });
  const pagos1712 = e.movimientos.filter((m) => m.tipo === 'pago' && m.fecha === '2026-12-17');
  const donde = window.EVE_ANTICIPOS.dondeEstaElDinero({ recibos: datos.recibos, pagos: datos.pagos, proveedores: datos.proveedores, desde: '2026-12-14', hasta: '2026-12-20', hoy: '2026-12-18' });
  return {
    saldoFinal: e.saldoFinal, cuadra: e.cuadre.cuadra, diferencia: e.cuadre.diferencia, saldoCxP: e.cuadre.saldoCxP, anticipo: e.cuadre.anticipoVigente,
    exportable: e.exportable,
    te1712: pagos1712.map((m) => [m.etiqueta, m.importe, m.pagoTickets, m.quedoAnticipo]),
    semana: { saldoInicial: semana.saldoInicial, entregado: semana.totales.importeEntregado, pagado: semana.totales.dineroRecibido, saldoFinal: semana.saldoFinal },
    dondeCuadra: donde.cuadra
  };
});

const ajustar = (page, cuentaId, entrada) => page.evaluate(([id, e]) => window.EVE_AJUSTAR_TICKET.ajustarTicket(id, e).then((p) => ({
  ok: true, excedente: p.excedente, saldoPendiente: p.saldoPendiente, recortes: p.recortes
}), (err) => ({ ok: false, error: err.message })), [cuentaId, entrada]);

caso('Revertir la aplicación del ticket 1834 (fix): el monto regresa al saldo a favor; anticipo y pagos siguen; NOS DEBES 11,535 tras repreciar', async (browser) => {
  const page = await pagina(browser, escenarioNoyola());
  const antes = await estado(page);
  igual([antes.cuadra, antes.saldoFinal, antes.te1712], [true, -12382, [['Te pagamos', 40000, 27618, 12382]]], 'antes: cuadra, NOS DEBES 12,382 y Te pagamos 40,000');
  await page.evaluate(() => window.EVE_CXP.revertirAbono('c1834', 'ab-1834', 'Cambiar precio del P.E.', 'Neto'));
  let t = await tablas(page);
  igual([t.cuentas_por_pagar.c1834.pagado, t.cuentas_por_pagar.c1834.saldo, t.cuentas_por_pagar.c1834.abonosRevertidos.length], [0, 9438, 1], 'ticket 1834 sin el abono');
  igual(Object.values(t.pagos).map((p) => !!p.revertido), [false, false, false, false, false, false], 'ningún documento de pagos se revierte (el dinero sí salió)');
  const movs = t.proveedores.NOYOLA.saldoAFavor;
  igual(movs.map((m) => [m.monto, !!m.revertido, m.grupoPagoId, m.tipo || '']), [[12382, false, G, ''], [9438, false, G, 'reversion-aplicacion']], 'el anticipo sigue y el abono regresa al saldo a favor');
  const medio = await estado(page);
  igual([medio.cuadra, medio.saldoFinal, medio.anticipo, medio.te1712], [true, -12382, 21820, [['Te pagamos', 40000, 18180, 21820]]], 'tras revertir: Te pagamos sigue en 40,000');
  // Neto ya puede cambiar el precio con la edición normal (sin abonos): 8.40 + 0.10 de comisión = 8.50.
  await page.evaluate(() => window.EVE_CXP.ajustarPrecioCxP('c1834', 8.4, 'P.E. a 8.50', 'Neto'));
  t = await tablas(page);
  igual(t.cuentas_por_pagar.c1834.total, 10285, 'ticket 1834 a 10,285');
  const fin = await estado(page);
  igual([fin.cuadra, fin.saldoFinal, fin.saldoCxP, fin.anticipo, fin.dondeCuadra], [true, -11535, 10285, 21820, true], 'NOS DEBES 11,535 y cuadra con CxP');
  igual(fin.semana, { saldoInicial: 11974, entregado: 28465, pagado: 51974, saldoFinal: -11535 }, 'semana 14-20/12: 11,974 + 28,465 − 51,974');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('NOYOLA completo con Ajustar ticket (subir precio): 1834 a 8.50 deja 847 pendientes, sin tocar saldo a favor; NOS DEBES 11,535', async (browser) => {
  const page = await pagina(browser, escenarioNoyola());
  const r = await ajustar(page, 'c1834', { kg: 1210, material: 'P.E.', precioKg: 8.5, motivo: 'Precio acordado del P.E.' });
  igual([r.ok, r.excedente, r.saldoPendiente], [true, 0, 847], `ajuste ${r.error || ''}`);
  const t = await tablas(page);
  const c = t.cuentas_por_pagar.c1834;
  igual([c.total, c.pagado, c.saldo, c.estado, c.precioEfectivo, c.precioNegociado, c.abonos.length], [10285, 9438, 847, 'parcial', 8.5, 8.4, 1], 'cuenta 1834');
  igual(t.proveedores.NOYOLA.saldoAFavor.length, 1, 'no se aplicó saldo a favor automáticamente');
  igual([c.historialAjustes.length, c.historialAjustes[0].uid, c.historialAjustes[0].nombre, c.historialAjustes[0].motivo,
    c.historialAjustes[0].antes, c.historialAjustes[0].despues],
  [1, 'uid-neto', 'Neto', 'Precio acordado del P.E.', { kg: 1210, material: 'P.E.', precio: 7.8, total: 9438 }, { kg: 1210, material: 'P.E.', precio: 8.5, total: 10285 }], 'bitácora');
  igual(t.destaraje.b1834.kg, 1210, 'Báscula sin cambio (solo precio)');
  igual(Object.values(t.pagos).map((p) => p.pagado), [11974, 9438, 6960, 5220, 6000, 12382], 'montos de pagos intactos');
  const e = await estado(page);
  igual([e.cuadra, e.saldoFinal, e.te1712, e.exportable], [true, -11535, [['Te pagamos', 40000, 27618, 12382]], true], 'NOS DEBES 11,535; Te pagamos = dinero entregado');
  igual(await page.evaluate(() => window.__transacciones), 1, 'una sola transacción');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Bajar precio por debajo de lo aplicado: el excedente pasa a saldo a favor con el grupoPagoId del pago; el recibo recalcula su desglose', async (browser) => {
  const page = await pagina(browser, escenarioNoyola());
  const r = await ajustar(page, 'c1861', { kg: 1200, material: 'P.E.', precioKg: 4.8, motivo: 'Material húmedo' });
  igual([r.ok, r.excedente, r.saldoPendiente], [true, 1200, 0], `ajuste ${r.error || ''}`);
  const t = await tablas(page);
  const c = t.cuentas_por_pagar.c1861;
  igual([c.total, c.pagado, c.saldo, c.estado, c.abonos.map((a) => [a.monto, a.montoAntesAjuste])], [5760, 5760, 0, 'liquidado', [[5760, 6960]]], 'abono recortado');
  const mov = t.proveedores.NOYOLA.saldoAFavor[1];
  igual([mov.monto, mov.tipo, mov.grupoPagoId, mov.fecha, mov.ticket], [1200, 'ajuste-ticket', G, '2026-12-17', '1861'], 'movimiento de saldo a favor');
  igual([t.recibos_pago.r1712.dineroEntregado, t.recibos_pago.r1712.totalPago], [40000, 27618], 'el recibo guardado no se toca');
  const e = await estado(page);
  igual([e.cuadra, e.saldoFinal, e.anticipo, e.te1712, e.dondeCuadra], [true, -13582, 13582, [['Te pagamos', 40000, 26418, 13582]], true], 'desglose recalculado y cuadre');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Bajar kg por debajo de lo aplicado con dos pagos: recorta primero la aplicación más reciente; Báscula y Pagos con el kg nuevo', async (browser) => {
  const esc = escenarioNoyola();
  // El 1876 se pagó en dos partes: 4,000 el 15/12 (G1) y 2,000 el 17/12 (G).
  const c1876 = esc.cuentas_por_pagar.find((c) => c.id === 'c1876');
  c1876.abonos = [abono('ab-1876a', 4000, '2026-12-15', 'G1'), abono('ab-1876b', 2000, '2026-12-17', G)];
  esc.pagos.find((p) => p.id === 'p-1876').pagado = 2000;
  esc.pagos.push(pago('p-1876a', '1876', 4000, '2026-12-15', 'G1', { kg: 1000 }));
  esc.recibos_pago[0].tickets.find((x) => x.ticket === '1876').monto = 2000;
  esc.recibos_pago[0].totalPago = 23618;
  esc.recibos_pago[0].anticipo = 16382;
  esc.proveedores[0].saldoAFavor[0].monto = 16382;
  esc.pagos.find((p) => p.id === 'p-ant').pagado = 16382;
  const page = await pagina(browser, esc);
  igual((await estado(page)).cuadra, true, 'antes cuadra');
  const r = await ajustar(page, 'c1876', { kg: 300, material: 'P.E.', precioKg: 6, motivo: 'Peso mal capturado' });
  igual([r.ok, r.excedente, r.recortes.map((x) => [x.abonoId, x.monto, x.completo])], [true, 4200, [['ab-1876b', 2000, true], ['ab-1876a', 2200, false]]], `recortes ${r.error || ''}`);
  const t = await tablas(page);
  const c = t.cuentas_por_pagar.c1876;
  igual([c.total, c.pagado, c.saldo, c.kg, c.kgAnterior, c.abonos.map((a) => [a.abonoId, a.monto]), c.abonosRevertidos.map((a) => [a.abonoId, a.ajusteTicket])],
    [1800, 1800, 0, 300, 1000, [['ab-1876a', 1800]], [['ab-1876b', true]]], 'cuenta recortada');
  igual(t.proveedores.NOYOLA.saldoAFavor.slice(1).map((m) => [m.monto, m.grupoPagoId, m.tipo]), [[2000, G, 'ajuste-ticket'], [2200, 'G1', 'ajuste-ticket']], 'excedente por pago');
  igual([t.destaraje.b1876.kg, t.pagos['p-1876'].kg, t.pagos['p-1876a'].kg], [300, 300, 300], 'kg en Báscula y en Pagos');
  igual([t.pagos['p-1876'].pagado, t.pagos['p-1876a'].pagado], [2000, 4000], 'el dinero de los pagos no cambia');
  const e = await estado(page);
  igual([e.cuadra, e.dondeCuadra], [true, true], 'cuadra con CxP y ¿Dónde está el dinero?');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Cambiar material: CxP, Báscula y Pagos con el material nuevo; bitácora con antes, después y motivo', async (browser) => {
  const page = await pagina(browser, escenarioNoyola());
  const r = await ajustar(page, 'c1867', { kg: 900, material: 'pead soplo', precioKg: 5.8, motivo: 'Era PEAD soplo' });
  igual(r.ok, true, `ajuste ${r.error || ''}`);
  const t = await tablas(page);
  const c = t.cuentas_por_pagar.c1867;
  igual([c.material, c.materialAnterior, c.total, c.pagado, c.saldo], ['PEAD SOPLO', 'P.E.', 5220, 5220, 0], 'cuenta 1867');
  igual([t.destaraje.b1867.material, t.pagos['p-1867'].material], ['PEAD SOPLO', 'PEAD SOPLO'], 'Báscula y Pagos');
  igual([c.historialAjustes[0].antes.material, c.historialAjustes[0].despues.material, c.historialAjustes[0].motivo], ['P.E.', 'PEAD SOPLO', 'Era PEAD soplo'], 'bitácora');
  const hist = Object.values(t.historial_cambios);
  igual([hist.length, hist[0].accion, hist[0].registroId], [1, 'ajuste_ticket', 'c1867'], 'historial_cambios');
  igual(await page.evaluate(() => window.EVE.registrosDestaraje.find((r) => r.id === 'b1867').material), 'PEAD SOPLO', 'memoria de Báscula');
  igual((await estado(page)).cuadra, true, 'cuadra');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Usuario no Admin: sin botón en CxP ni en Compras > Pagos y la escritura se rechaza sin tocar la base', async (browser) => {
  const esc = escenarioNoyola();
  // El 1861 queda parcial para que se liste en CxP sin «Ver liquidados».
  const c1861 = esc.cuentas_por_pagar.find((c) => c.id === 'c1861');
  c1861.kg = 1500;
  c1861.total = 8700;
  c1861.saldo = 1740;
  c1861.estado = 'parcial';
  esc.destaraje.find((b) => b.id === 'b1861').kg = 1500;
  for (const [permisos, conBoton] of [[ADMIN, true], [NO_ADMIN, false]]) {
    const page = await pagina(browser, esc, permisos);
    await page.evaluate(() => window.EVE_MODULES.cxp.render(document.getElementById('main-content')));
    const tarjeta = page.locator('.card', { has: page.locator('h3, h4, strong', { hasText: /^NOYOLA$/ }) }).first();
    await tarjeta.locator('button', { hasText: 'Ver Detalle' }).click();
    await page.waitForSelector('#cxp-tabla-cuentas-NOYOLA');
    igual(await page.$$eval('#cxp-tabla-cuentas-NOYOLA .btn-ajustar-ticket', (b) => b.length), conBoton ? 1 : 0, `CxP con admin ${permisos.admin}`);
    await page.evaluate(() => { document.getElementById('main-content').innerHTML = ''; window.EVE_MODULES.pagos.render(document.getElementById('main-content')); });
    await page.waitForTimeout(100);
    const tabTodos = page.locator('button', { hasText: /^Todos$/ }).first();
    if (await tabTodos.count()) { await tabTodos.click(); await page.waitForTimeout(100); }
    igual(await page.$$eval('#pagos-tabla .btn-ajustar-ticket', (b) => b.length) > 0, conBoton, `Compras > Pagos con admin ${permisos.admin}`);
    if (!conBoton) {
      const antes = await tablas(page);
      const r = await ajustar(page, 'c1861', { kg: 1500, material: 'P.E.', precioKg: 6.5, motivo: 'x' });
      afirmar(!r.ok && r.error.includes('Admin'), `rechazo: ${JSON.stringify(r)}`);
      igual(await tablas(page), antes, 'la base no cambió');
      igual(await page.evaluate(() => window.EVE_AJUSTAR_TICKET.crearBoton(window.EVE.cuentasPorPagar.find((c) => c.id === 'c1834'))), null, 'crearBoton → null');
    }
    igual(page.errores, [], 'errores de JS');
    await page.close();
  }
});

caso('Motivo obligatorio, precio con un decimal y cuenta sin pagos → edición normal (sin Ajustar ticket)', async (browser) => {
  const esc = escenarioNoyola();
  esc.cuentas_por_pagar.push(cuenta('c1900', '1900', 100, 5, []));
  const page = await pagina(browser, esc);
  const sinMotivo = await ajustar(page, 'c1834', { kg: 1210, material: 'P.E.', precioKg: 8.5, motivo: '  ' });
  const dosDecimales = await ajustar(page, 'c1834', { kg: 1210, material: 'P.E.', precioKg: 8.55, motivo: 'x' });
  const sinPagos = await ajustar(page, 'c1900', { kg: 100, material: 'P.E.', precioKg: 6, motivo: 'x' });
  afirmar(!sinMotivo.ok && sinMotivo.error.includes('motivo'), `motivo: ${JSON.stringify(sinMotivo)}`);
  afirmar(!dosDecimales.ok && dosDecimales.error.includes('decimal'), `decimal: ${JSON.stringify(dosDecimales)}`);
  afirmar(!sinPagos.ok && sinPagos.error.includes('edición normal'), `sin pagos: ${JSON.stringify(sinPagos)}`);
  igual(await page.evaluate(() => window.EVE_AJUSTAR_TICKET.crearBoton(window.EVE.cuentasPorPagar.find((c) => c.id === 'c1900'))), null, 'sin botón en cuenta sin pagos');
  igual(await page.evaluate(() => window.__transacciones), 0, 'nada escrito');
  // Modal: total nuevo y efecto en vivo; sin motivo no guarda.
  await page.evaluate(() => window.EVE_AJUSTAR_TICKET.abrir('c1834'));
  await page.fill('#aj-tk-precio', '8.5');
  igual(await page.$eval('#aj-tk-total', (n) => n.textContent), 'Nuevo total: $10,285.00', 'nuevo total en el modal');
  afirmar((await page.$eval('#aj-tk-efecto', (n) => n.textContent)).includes('$847.00'), 'efecto: saldo pendiente 847');
  await page.click('#aj-tk-confirmar');
  await page.waitForTimeout(80);
  igual(await page.evaluate(() => window.__transacciones), 0, 'sin motivo no guarda');
  await page.fill('#aj-tk-motivo', 'Precio acordado');
  await page.click('#aj-tk-confirmar');
  await page.waitForTimeout(150);
  igual([await page.evaluate(() => window.__transacciones), (await tablas(page)).cuentas_por_pagar.c1834.total], [1, 10285], 'guardado desde el modal');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

// ── Anticipo de un pago: solo se revierte con la operación completa (CxP > Historial de saldo a favor) ──
const tablaSaldo = (page) => page.evaluate(() => {
  const prov = window.EVE.proveedores.find((p) => p.nombre === 'NOYOLA');
  const nodo = window.EVE_CXP.crearTablaSaldoAFavor('NOYOLA', prov.saldoAFavor);
  document.getElementById('main-content').innerHTML = '';
  document.getElementById('main-content').appendChild(nodo);
});
const revertirMov = (page, grupo) => page.evaluate((g) => window.EVE_CXP.revertirMovimientoSaldoAFavorSiExiste('NOYOLA', g, 'x', 'Neto')
  .then(() => null, (e) => e.message), grupo);

caso('Anticipo de un pago (con grupoPagoId y pagos): sin botón Revertir, con el aviso; la función rechaza sin escribir; Revertir operación sí lo quita', async (browser) => {
  const page = await pagina(browser, escenarioNoyola());
  await tablaSaldo(page);
  igual(await page.$$eval('#main-content button', (b) => b.length), 0, 'sin botón Revertir');
  igual(await page.$eval('.cxp-anticipo-de-operacion', (n) => n.textContent), 'Para quitarlo, revierte el pago completo desde Recibos de pago o CxP > Pagos por día.', 'aviso');
  const antes = await tablas(page);
  igual(await revertirMov(page, G), 'Para quitarlo, revierte el pago completo desde Recibos de pago o CxP > Pagos por día.', 'la función rechaza');
  igual(await tablas(page), antes, 'la base no cambió');
  // La única vía: revertir la operación completa (no pasa por el candado).
  await page.evaluate((g) => window.EVE_REVERTIR_OPERACION.revertirOperacion(g, 'Pago capturado mal'), G);
  const t = await tablas(page);
  igual([t.proveedores.NOYOLA.saldoAFavor[0].revertido, t.pagos['p-ant'].revertido, t.recibos_pago.r1712.revertido], [true, true, true], 'la operación completa quita el anticipo');
  igual((await estado(page)).cuadra, true, 'cuadra');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Anticipo con grupoPagoId sin pagos pero con recibo en recibos_pago: al intentar revertir se rechaza sin escribir y el botón se cambia por el aviso', async (browser) => {
  const esc = escenarioNoyola();
  esc.pagos = esc.pagos.filter((p) => p.grupoPagoId !== G);
  const page = await pagina(browser, esc);
  const antes = await tablas(page);
  afirmar((await revertirMov(page, G) || '').includes('revierte el pago completo'), 'la función rechaza');
  igual(await tablas(page), antes, 'la base no cambió');
  await page.evaluate(() => { window.prompt = () => 'x'; });
  await tablaSaldo(page);
  await page.click('#main-content button');
  await page.waitForSelector('.cxp-anticipo-de-operacion');
  igual(await page.$$eval('#main-content button', (b) => b.length), 0, 'el botón se cambia por el aviso');
  igual(await tablas(page), antes, 'la base sigue sin cambios');
  await page.close();
});

caso('Anticipo antiguo sin grupoPagoId: se revierte si no se ha consumido y se bloquea si ya se consumió', async (browser) => {
  const esc = escenarioNoyola();
  esc.proveedores[0].saldoAFavor.push({ monto: 500, fecha: '2026-11-20', motivo: 'Anticipo capturado a mano', revertido: false });
  const page = await pagina(browser, esc);
  await page.evaluate(() => { window.prompt = () => 'Capturado dos veces'; });
  await tablaSaldo(page);
  igual(await page.$$eval('.btn-revertir-anticipo-antiguo', (b) => b.length), 1, 'botón Revertir en el anticipo antiguo');
  await page.click('.btn-revertir-anticipo-antiguo');
  await page.waitForTimeout(100);
  const mov = (await tablas(page)).proveedores.NOYOLA.saldoAFavor[1];
  igual([mov.revertido, mov.revertidoMotivo, mov.revertidoPor], [true, 'Capturado dos veces', 'neto'], 'anticipo antiguo revertido');
  await page.close();

  // Consumido: un uso posterior deja el saldo a favor por debajo de su monto.
  const esc2 = escenarioNoyola();
  esc2.proveedores[0].saldoAFavor = [
    { monto: 500, fecha: '2026-11-20', motivo: 'Anticipo capturado a mano', revertido: false },
    { monto: -400, fecha: '2026-11-25', motivo: 'Aplicado a CxP del ticket 1700', grupoPagoId: 'gUso', revertido: false }
  ];
  esc2.pagos = esc2.pagos.filter((p) => p.origen !== 'anticipo');
  const page2 = await pagina(browser, esc2);
  const antes = await tablas(page2);
  const error = await page2.evaluate(() => {
    const prov = window.EVE.proveedores.find((p) => p.nombre === 'NOYOLA');
    return window.EVE_CXP.revertirAnticipoSinGrupo('NOYOLA', prov.saldoAFavor[0], 'x', 'Neto').then(() => null, (e) => e.message);
  });
  afirmar(error && error.includes('ya fue aplicado'), `rechazo por consumido: ${error}`);
  igual(await tablas(page2), antes, 'la base no cambió');
  igual(page2.errores, [], 'errores de JS');
  await page2.close();
});

caso('Uso de anticipo (movimiento negativo): se sigue revirtiendo y regresa al saldo a favor', async (browser) => {
  const esc = escenarioNoyola();
  // El 1861 se pagó con 2,000 de saldo a favor (uso de anticipo, sin documento en pagos) + el resto del pago del 17/12.
  const c1861 = esc.cuentas_por_pagar.find((c) => c.id === 'c1861');
  c1861.abonos = [abono('ab-1861-uso', 2000, '2026-12-18', 'gUso'), abono('ab-1861', 4960, '2026-12-17', G)];
  esc.proveedores[0].saldoAFavor.push({ monto: -2000, fecha: '2026-12-18', motivo: 'Aplicado manualmente a CxP del ticket 1861', grupoPagoId: 'gUso', revertido: false });
  const page = await pagina(browser, esc);
  await page.evaluate(() => window.EVE_CXP.revertirAbono('c1861', 'ab-1861-uso', 'Se aplicó de más', 'Neto'));
  const t = await tablas(page);
  igual(t.proveedores.NOYOLA.saldoAFavor.map((m) => [m.monto, !!m.revertido]), [[12382, false], [-2000, true]], 'el uso se revierte');
  igual([t.cuentas_por_pagar.c1861.pagado, t.cuentas_por_pagar.c1861.saldo], [4960, 2000], 'la cuenta recupera su saldo');
  igual(Object.values(t.pagos).every((p) => !p.revertido), true, 'ningún pago revertido');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

// ── Precio en Pagos, tabla del recibo y botones viejos (2026-12-18, segunda parte) ──

// NOYOLA ya reparado (tools/diag/reparar_noyola.js): el 1834 a 8.50 (10,285) liquidado con el pago del 17/12; 847 tomados del anticipo
// (movimiento ajuste-ticket −847 del grupo). El documento de pagos del 1834 sigue con pagado 9,438.
function escenarioReparado() {
  const esc = escenarioNoyola();
  const c = esc.cuentas_por_pagar.find((x) => x.id === 'c1834');
  Object.assign(c, { precioNegociado: 8.4, precioEfectivo: 8.5, montoMaterial: 10164, total: 10285, pagado: 10285, saldo: 0, estado: 'liquidado',
    abonos: [abono('ab-1834', 10285, '2026-12-17', G)] });
  esc.proveedores[0].saldoAFavor.push({ monto: -847, fecha: '2026-12-17', motivo: 'Ajuste del ticket 1834', grupoPagoId: G, tipo: 'ajuste-ticket', ticket: '1834', revertido: false });
  return esc;
}

// PDF falso: guarda el cuerpo de la tabla y los textos.
const pdfDelRecibo = (page, reciboId) => page.evaluate((id) => {
  const capturado = { cuerpo: [], textos: [] };
  window.jspdf = { jsPDF: function () {
    return { internal: { pageSize: { getWidth: () => 210 } }, setFontSize() {}, setFont() {}, setTextColor() {}, setDrawColor() {}, setLineWidth() {}, rect() {}, line() {},
      addImage() {}, save() {}, text: (t) => capturado.textos.push(String(t)),
      autoTable(op) { capturado.cuerpo = op.body.map((f) => f.map((c) => (c && typeof c === 'object' ? c.content : c))); this.lastAutoTable = { finalY: 100 }; } };
  } };
  const recibo = { ...window.__tablas.recibos_pago[id], id, firmaBase64: 'data:image/png;base64,x' };
  window.EVE_CXP.generarPDFRecibo(recibo, true);
  return capturado;
}, reciboId);

const tablaRecibo = (page) => page.evaluate(() => {
  const t = window.__tablas;
  const lista = (c) => Object.entries(t[c]).map(([id, d]) => ({ id, ...d }));
  const r = window.EVE_ANTICIPOS.tablaTicketsRecibo({ id: 'r1712', ...t.recibos_pago.r1712 }, { proveedores: lista('proveedores'), pagos: lista('pagos'), cuentas: lista('cuentas_por_pagar') });
  return { ajustes: r.ajustes.map((a) => a.texto), suma: r.suma, pagoTickets: r.pagoTickets, cuadra: r.cuadra };
});

caso('Ajustar ticket propaga precioPorKg y total a Pagos sin tocar pagado; Total Pagado no cambia', async (browser) => {
  const page = await pagina(browser, escenarioNoyola());
  const totalPagado = (t) => Object.values(t.pagos).filter((p) => !p.revertido).reduce((s, p) => s + p.pagado, 0);
  const antes = totalPagado(await tablas(page));
  const r = await ajustar(page, 'c1834', { kg: 1210, material: 'P.E.', precioKg: 8.5, motivo: 'Precio acordado del P.E.' });
  igual(r.ok, true, `ajuste ${r.error || ''}`);
  const t = await tablas(page);
  const p = t.pagos['p-1834'];
  igual([p.precioPorKg, p.total, p.pagado, p.kg, p.material], [8.5, 10285, 9438, 1210, 'P.E.'], 'pagos del 1834: precio y total nuevos, pagado intacto');
  igual(totalPagado(t), antes, 'Total Pagado sin cambio');
  igual(await page.evaluate(() => window.EVE.registrosPagos.find((x) => x.id === 'p-1834').precioPorKg), 8.5, 'memoria de Pagos');
  igual(Object.values(t.historial_cambios)[0].valorNuevo.pagosActualizados, ['p-1834'], 'historial con el pago actualizado');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Compras > Pagos: el 1834 reparado muestra «+ $847.00 anticipo» junto al pagado y el Total Pagado no lo suma', async (browser) => {
  const esc = escenarioReparado();
  Object.assign(esc.pagos.find((x) => x.id === 'p-1834'), { precioPorKg: 8.5, total: 10285 });
  const page = await pagina(browser, esc);
  igual(await page.evaluate(() => window.EVE_AJUSTAR_TICKET.parteAnticipoDelPago(window.EVE.registrosPagos.find((x) => x.id === 'p-1834'))), 847, 'parte de anticipo');
  igual(await page.evaluate(() => window.EVE.registrosPagos.filter((x) => x.ticket === '1861').map((x) => window.EVE_AJUSTAR_TICKET.parteAnticipoDelPago(x))), [0], 'otro ticket sin parte de anticipo');
  await page.evaluate(() => window.EVE_MODULES.pagos.render(document.getElementById('main-content')));
  await page.waitForTimeout(100);
  const tabTodos = page.locator('button', { hasText: /^Todos$/ }).first();
  if (await tabTodos.count()) { await tabTodos.click(); await page.waitForTimeout(100); }
  const textos = await page.$$eval('#pagos-tabla .pagos-parte-anticipo', (n) => n.map((x) => x.textContent));
  igual(textos, ['+ $847.00 anticipo'], 'texto junto al pagado');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Recibo del 17/12 (NOYOLA reparado): la tabla conserva 9,438 del 1834 y agrega «Ajuste ticket 1834 (P.E. a 8.50): +847.00, tomado del anticipo»; suma = Pago tickets', async (browser) => {
  const page = await pagina(browser, escenarioReparado());
  const tr = await tablaRecibo(page);
  igual(tr, { ajustes: ['Ajuste ticket 1834 (P.E. a 8.50): +847.00, tomado del anticipo'], suma: 28465, pagoTickets: 28465, cuadra: true }, 'tabla del recibo');
  const pdf = await pdfDelRecibo(page, 'r1712');
  igual(pdf.cuerpo.map((f) => [f[0], f.length === 4 ? f[1] : f[4]]), [['1834', '$9,438.00'], ['1861', '$6,960.00'], ['1867', '$5,220.00'], ['1876', '$6,000.00'],
    ['Ajuste ticket 1834 (P.E. a 8.50): +847.00, tomado del anticipo', '$847.00'], ['Suma de la tabla', '$28,465.00']], 'tabla del PDF');
  afirmar(pdf.textos.includes('$28,465.00') && pdf.textos.includes('$11,535.00'), 'encabezado: Pago tickets 28,465 y Quedó de anticipo 11,535');
  afirmar(!pdf.textos.some((x) => x.startsWith('Aviso')), 'sin aviso cuando cuadra');
  igual((await estado(page)).saldoFinal, -11535, 'NOS DEBES 11,535');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Recibo que no cuadra: el PDF muestra el aviso con la diferencia en vez de ocultarla', async (browser) => {
  const esc = escenarioReparado();
  esc.recibos_pago[0].tickets[0].monto = 9000;
  const page = await pagina(browser, esc);
  const tr = await tablaRecibo(page);
  igual([tr.cuadra, tr.suma, tr.pagoTickets], [false, 28027, 28465], 'no cuadra');
  const pdf = await pdfDelRecibo(page, 'r1712');
  afirmar(pdf.textos.some((x) => x.startsWith('Aviso: la tabla de tickets suma $28,027.00 y Pago tickets es $28,465.00')), `aviso: ${pdf.textos.filter((x) => x.startsWith('Aviso'))}`);
  await page.close();
});

caso('Bajar precio: Pagos con precio y total nuevos; el recibo agrega «Ajuste ticket 1861 (P.E. a 4.80): −1,200.00, regresado al anticipo» y cuadra', async (browser) => {
  const page = await pagina(browser, escenarioNoyola());
  const r = await ajustar(page, 'c1861', { kg: 1200, material: 'P.E.', precioKg: 4.8, motivo: 'Material húmedo' });
  igual(r.ok, true, `ajuste ${r.error || ''}`);
  const t = await tablas(page);
  igual([t.pagos['p-1861'].precioPorKg, t.pagos['p-1861'].total, t.pagos['p-1861'].pagado], [4.8, 5760, 6960], 'pagos del 1861');
  const mov = t.proveedores.NOYOLA.saldoAFavor[1];
  igual([mov.material, mov.precioKg], ['P.E.', 4.8], 'el movimiento guarda material y precio');
  igual(await tablaRecibo(page), { ajustes: ['Ajuste ticket 1861 (P.E. a 4.80): −1,200.00, regresado al anticipo'], suma: 26418, pagoTickets: 26418, cuadra: true }, 'tabla del recibo');
  const pdf = await pdfDelRecibo(page, 'r1712');
  igual(pdf.cuerpo[4][1], '-$1,200.00', 'monto negativo en el PDF (renglón con colSpan)');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

// Lista de CxP de NOYOLA con el 1861 parcial (con abonos) y el 1900 sin abonos.
function escenarioBotones() {
  const esc = escenarioNoyola();
  const c1861 = esc.cuentas_por_pagar.find((c) => c.id === 'c1861');
  Object.assign(c1861, { kg: 1500, total: 8700, saldo: 1740, estado: 'parcial' });
  esc.destaraje.find((b) => b.id === 'b1861').kg = 1500;
  esc.cuentas_por_pagar.push(cuenta('c1900', '1900', 100, 5, []));
  esc.destaraje.push(bascula('b1900', '1900', 100));
  return esc;
}
const abrirCxP = async (page) => {
  await page.evaluate(() => window.EVE_MODULES.cxp.render(document.getElementById('main-content')));
  const tarjeta = page.locator('.card', { has: page.locator('h3, h4, strong', { hasText: /^NOYOLA$/ }) }).first();
  await tarjeta.locator('button', { hasText: 'Ver Detalle' }).click();
  await page.waitForSelector('#cxp-tabla-cuentas-NOYOLA');
};
const botonDeFila = (page, ticket, texto) => page.locator('#cxp-tabla-cuentas-NOYOLA tr', { hasText: ticket }).first().locator('button', { hasText: texto });

caso('Botones viejos con abonos: Editar kg / Editar material / Ajustar precio no escriben; Admin abre Ajustar ticket, no Admin ve el aviso; funciones con candado', async (browser) => {
  for (const [permisos, esAdmin] of [[ADMIN, true], [NO_ADMIN, false]]) {
    const page = await pagina(browser, escenarioBotones(), permisos);
    await page.evaluate(() => { window.prompt = () => { window.__prompts = (window.__prompts || 0) + 1; return null; }; });
    await abrirCxP(page);
    const antes = await tablas(page);
    const textos = esAdmin ? ['Editar kg', 'Editar material'] : ['Editar kg', 'Editar material', 'Ajustar precio'];
    for (const texto of textos) {
      const boton = botonDeFila(page, '1861', texto);
      igual(await boton.count(), 1, `botón ${texto} en el 1861`);
      igual(await boton.isDisabled(), false, `${texto} activo (abre o avisa)`);
      await page.evaluate(() => { window.__mensajes = []; const o = document.getElementById('aj-tk-overlay'); if (o) o.remove(); });
      await boton.click();
      await page.waitForTimeout(50);
      if (esAdmin) igual(await page.$$eval('#aj-tk-overlay', (n) => n.length), 1, `${texto} abre Ajustar ticket`);
      else igual(await page.evaluate(() => window.__mensajes), ['Este ticket ya tiene pagos; solo un Admin puede ajustarlo con Ajustar ticket.'], `${texto} avisa`);
    }
    igual(await page.evaluate(() => window.__prompts || 0), 0, 'no se pidió ningún dato de la edición vieja');
    // Candado en las funciones, no solo en la interfaz.
    const errores = await page.evaluate(async () => {
      const r = (p) => p.then(() => 'sin error', (e) => e.message);
      return [
        await r(window.EVE_CXP.ajustarPrecioCxP('c1861', 6.5, 'x', 'Neto')),
        await r(window.EVE_CXP.editarMaterialCxP('c1861', 'PEAD SOPLO', 'x', 'Neto')),
        await r(window.EVE_CXP.corregirKgCxP('c1861', 1400, 'x', 'Neto'))
      ];
    });
    igual(errores, Array(3).fill('Este ticket ya tiene pagos; solo un Admin puede ajustarlo con Ajustar ticket.'), 'las funciones rechazan');
    igual(await tablas(page), antes, 'la base no cambió');
    igual(page.errores, [], 'errores de JS');
    await page.close();
  }
});

caso('Sin abonos todo sigue igual: Editar material y Ajustar precio del 1900 escriben con la edición normal', async (browser) => {
  const page = await pagina(browser, escenarioBotones());
  await page.evaluate(() => { window.obtenerPrecioVigente = () => ({ precio: 6, precioBase: 6 }); });
  await abrirCxP(page);
  await page.evaluate(() => { const r = ['6.4', 'Precio acordado']; window.prompt = () => r.shift(); });
  await botonDeFila(page, '1900', 'Ajustar precio').click();
  await page.waitForTimeout(100);
  let c = (await tablas(page)).cuentas_por_pagar.c1900;
  igual([c.precioNegociado, c.total], [6.4, 650], 'precio ajustado con la edición normal');
  await abrirCxP(page);
  await page.evaluate(() => { const r = ['PEAD SOPLO', 'Era PEAD']; window.prompt = () => r.shift(); });
  await botonDeFila(page, '1900', 'Editar material').click();
  await page.waitForTimeout(100);
  c = (await tablas(page)).cuentas_por_pagar.c1900;
  igual(c.material, 'PEAD SOPLO', 'material cambiado con la edición normal');
  igual(await page.$$eval('#aj-tk-overlay', (n) => n.length), 0, 'no se abrió Ajustar ticket');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Compras > Pagos «Editar»: cambiar precio de un ticket con abonos no guarda (Admin → Ajustar ticket; no Admin → aviso); cambiar solo la fecha sí', async (browser) => {
  for (const [permisos, esAdmin] of [[ADMIN, true], [NO_ADMIN, false]]) {
    const page = await pagina(browser, escenarioNoyola(), permisos);
    const cuenta = await page.evaluate(() => {
      const reg = window.EVE.registrosPagos.find((x) => x.id === 'p-1834');
      const c = window.EVE_AJUSTAR_TICKET.cuentaQueBloqueaEdicion(reg, { ...reg, precioPorKg: 8.5 });
      const sinCambio = window.EVE_AJUSTAR_TICKET.cuentaQueBloqueaEdicion(reg, { ...reg, fecha: '2026-12-18' });
      return [c && c.id, sinCambio];
    });
    igual(cuenta, ['c1834', null], 'bloquea solo si cambia kg, material o precio');
    await page.evaluate(() => window.EVE_MODULES.pagos.render(document.getElementById('main-content')));
    await page.waitForTimeout(100);
    const tabTodos = page.locator('button', { hasText: /^Todos$/ }).first();
    if (await tabTodos.count()) { await tabTodos.click(); await page.waitForTimeout(100); }
    const antes = await tablas(page);
    await page.locator('#pagos-tabla tr', { hasText: '1834' }).first().locator('button', { hasText: /^Editar$/ }).click();
    await page.fill('#pge-precio', '8.5');
    await page.fill('#pge-motivo', 'precio');
    await page.fill('#pge-nota', 'Ticket liquidado en CxP');
    await page.evaluate(() => { window.__mensajes = []; document.getElementById('pge-precio').form.requestSubmit(); });
    await page.waitForTimeout(100);
    igual(await tablas(page), antes, 'la base no cambió');
    if (esAdmin) igual(await page.$$eval('#aj-tk-overlay', (n) => n.length), 1, 'abre Ajustar ticket');
    else igual(await page.evaluate(() => window.__mensajes), ['Este ticket ya tiene pagos; solo un Admin puede ajustarlo con Ajustar ticket.'], 'aviso');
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
