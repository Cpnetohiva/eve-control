// Prevención de pagos y cobros duplicados (doble clic o doble captura) y el caso de JOSE ENRIQUE (pago del 27/10/2026 con su recibo
// guardado dos veces).
//  - Comunes (js/utils.js): marcarBotonGuardando («Guardando...» y restaurar), buscarPagoRepetido / registrarPagoReciente (misma
//    contraparte y mismo importe en < 60 s; un ticket con anticipo aplicado = dos registros de UNA operación, no es duplicado),
//    reciboDePagoYaGuardado / marcarReciboDePagoGuardado (un recibo por grupoPagoId).
//  - Handlers reales en Chromium (Playwright) con un Firestore simulado: Compras > Pagos (formulario y «Confirmar pago y firmar» de un
//    recibo pendiente de CxP, más la firma) y CxC > Registrar pago: el botón queda deshabilitado con «Guardando...» hasta que termina
//    la escritura, se reactiva si falla, y un segundo pago igual en el mismo minuto no se escribe.
//  - Estado de cuenta sencillo (motor real js/anticipos-proveedor.js): con el recibo repetido sale la alerta de descuadre de 58,620.00
//    (saldo inicial «nos debías 58,625.00», cierra en «Te debemos 8,003.00»); sin él cuadra, saldo inicial 5.00 a favor y cierra en
//    «Te debemos 66,623.00».
//
// Uso: node scripts/verificar-pago-repetido.js   (código de salida 1 si algo falla)

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..');
const FECHA = '2026-12-17';
const BASE = ['js/config.js', 'js/utils.js', 'js/vista-captura.js', 'js/permisos.js', 'js/ordenar-tabla.js', 'js/reportes.js', 'js/voz.js', 'js/cxp.js'];
const PERMISOS = { pagos: 'escritura', cxc: 'escritura', cxp: 'escritura', admin: 'lectura' };

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const igual = (real, esperado, m) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);

// ── Estado de cuenta de JOSE ENRIQUE (vm con el motor real) ──────────────────────────────────────────────────────────────────

function motor() {
  const sandbox = {
    console: { log() {}, warn() {}, error() {} }, Intl, Date, Map, Set, Math, Number, String, Array, Object, JSON, Promise, RegExp, Error, setTimeout,
    navigator: { onLine: true }, document: { addEventListener() {}, getElementById: () => null, createElement: () => ({}) },
    firebase: { initializeApp() {}, firestore: () => ({ enablePersistence: () => Promise.resolve() }) }
  };
  sandbox.window = sandbox;
  sandbox.EVE_MODULES = {};
  sandbox.EVE = {};
  vm.createContext(sandbox);
  for (const f of ['config.js', 'utils.js', 'anticipos-proveedor.js']) vm.runInContext(fs.readFileSync(path.join(RAIZ, 'js', f), 'utf8'), sandbox, { filename: f });
  return sandbox.window;
}

// Escenario que reproduce las cifras reportadas: pago del 27/10 de 58,620.00 (58,615.00 al ticket 1800 y 5.00 al ticket 1864, que es de
// esta semana) aplicado UNA vez en CxP, con su recibo guardado DOS veces (mismo grupoPagoId, 3 s después).
const RECIBO = { id: 'r1', proveedor: 'JOSE ENRIQUE', grupoPagoId: 'g-2710', fecha: '2026-10-27', totalPago: 58620, anticipo: 0, dineroEntregado: 58620,
  tickets: [{ ticket: '1800', monto: 58615 }, { ticket: '1864', monto: 5 }], timestamp: '2026-10-27T17:00:20.000Z', formaPago: 'efectivo' };
const JOSE_ENRIQUE = {
  cuentasPorPagar: [
    { id: 'c1800', proveedor: 'JOSE ENRIQUE', ticket: '1800', material: 'PET', kg: 5000, precioEfectivo: 11.723, total: 58615, pagado: 58615, saldo: 0, fechaTicket: '2026-10-25',
      abonos: [{ monto: 58615, fecha: '2026-10-27', grupoPagoId: 'g-2710' }] },
    { id: 'c1864', proveedor: 'JOSE ENRIQUE', ticket: '1864', material: 'PET', kg: 6000, precioEfectivo: 11.1047, total: 66628, pagado: 5, saldo: 66623, fechaTicket: '2026-12-15',
      abonos: [{ monto: 5, fecha: '2026-10-27', grupoPagoId: 'g-2710' }] }
  ],
  pagos: [
    { id: 'p1', proveedor: 'JOSE ENRIQUE', ticket: '1800', pagado: 58615, fecha: '2026-10-27', origen: 'recibo_pendiente', grupoPagoId: 'g-2710', fechaRegistro: '2026-10-27T17:00:00.000Z' },
    { id: 'p2', proveedor: 'JOSE ENRIQUE', ticket: '1864', pagado: 5, fecha: '2026-10-27', origen: 'recibo_pendiente', grupoPagoId: 'g-2710', fechaRegistro: '2026-10-27T17:00:00.000Z' }
  ],
  proveedores: [{ id: 'JOSE ENRIQUE', nombre: 'JOSE ENRIQUE', saldoAFavor: [] }]
};
const estadoJoseEnrique = (recibos) => {
  const w = motor();
  const rango = w.EVE_ANTICIPOS.rangoPeriodo('semana', FECHA);
  return w.EVE_ANTICIPOS.estadoCuentaProveedor({ ...JOSE_ENRIQUE, recibos, proveedor: 'JOSE ENRIQUE', desde: rango.desde, hasta: rango.hasta, hoy: FECHA });
};

caso('Estado de cuenta JOSE ENRIQUE (Esta semana) con el recibo del 27/10 guardado dos veces: alerta de 58,620.00, inicial −58,625.00, cierra en 8,003.00', () => {
  const e = estadoJoseEnrique([RECIBO, { ...RECIBO, id: 'r2', timestamp: '2026-10-27T17:00:23.000Z' }]);
  igual([e.saldoInicial, e.saldoFinal, e.cuadre.saldoCxP, e.cuadre.cuadra, Math.abs(e.cuadre.diferencia)], [-58625, 8003, 66623, false, 58620], 'estado con el duplicado');
});

caso('Estado de cuenta JOSE ENRIQUE sin el duplicado: sin alerta, saldo inicial 5.00 a favor y cierra en «Te debemos 66,623.00» (igual que CxP)', () => {
  const e = estadoJoseEnrique([RECIBO]);
  igual([e.saldoInicial, e.saldoFinal, e.cuadre.saldoCxP, e.cuadre.cuadra, e.cuadre.diferencia], [-5, 66623, 66623, true, 0], 'estado sin el duplicado');
});

// Caso REAL de JOSE ENRIQUE (chat/pago_duplicado_2026-12-18.md): no hubo pago duplicado. El 27/10/2026 a las 13:27 se registró
// g:pago_1793194025266_4q40ss (10.00 al ticket 1380 + anticipo de 58,620.00); ese anticipo se REVIRTIÓ (pago origen anticipo y su
// movimiento de saldo a favor marcados revertido), pero el recibo R56KiY2b4KNFFjQvMZ6O sigue con anticipo 58,620.00 y sin
// dineroEntregado. A las 13:34 se registró la operación válida g:pago_1793194440109_0j52sf (18,486.00 a tickets + 40,144.00 de
// anticipo). El anticipo se consumió después: 40,139.00 al ticket 1500 y 5.00 al ticket 1864 (de esta semana).
const G1 = 'pago_1793194025266_4q40ss';
const G2 = 'pago_1793194440109_0j52sf';
const cxpJE = (id, ticket, total, pagado, fechaTicket) => ({ id, proveedor: 'JOSE ENRIQUE', ticket, material: 'PET', kg: 1000, precioEfectivo: total / 1000, total, pagado, saldo: total - pagado, fechaTicket });
const pagoJE = (id, grupo, ticket, pagado, extra) => ({ id, proveedor: 'JOSE ENRIQUE', ticket, pagado, fecha: '2026-10-27', origen: ticket ? 'recibo_pendiente' : 'anticipo', grupoPagoId: grupo, fechaRegistro: '2026-10-28T13:27:05.000Z', ...extra });
const JE_REAL = {
  cuentasPorPagar: [
    cxpJE('c1380', '1380', 5776, 5776, '2026-10-26'), cxpJE('c1401', '1401', 7752, 7752, '2026-10-26'), cxpJE('c1363', '1363', 3330, 3330, '2026-10-26'),
    cxpJE('c1392', '1392', 1638, 1638, '2026-10-26'), cxpJE('c1500', '1500', 40139, 40139, '2026-11-05'), cxpJE('c1864', '1864', 76144, 5, '2026-12-15')
  ],
  pagos: [
    pagoJE('BgCQ', G1, '1380', 10), pagoJE('NR6r', G1, '', 58620, { revertido: true, revertidoMotivo: 'error de captura' }),
    pagoJE('N15O', G2, '1380', 5766, { fechaRegistro: '2026-10-28T13:34:01.000Z' }), pagoJE('BSoU', G2, '1401', 7752, { fechaRegistro: '2026-10-28T13:34:00.000Z' }),
    pagoJE('JsJ7', G2, '1363', 3330, { fechaRegistro: '2026-10-28T13:34:00.000Z' }), pagoJE('S8BI', G2, '1392', 1638, { fechaRegistro: '2026-10-28T13:34:00.000Z' }),
    pagoJE('ant2', G2, '', 40144, { fechaRegistro: '2026-10-28T13:34:02.000Z' })
  ],
  proveedores: [{ id: 'JOSE ENRIQUE', nombre: 'JOSE ENRIQUE', saldoAFavor: [
    { monto: 58620, fecha: '2026-10-27', motivo: 'Anticipo en recibo', grupoPagoId: G1, revertido: true },
    { monto: 40144, fecha: '2026-10-27', motivo: 'Anticipo en recibo', grupoPagoId: G2 },
    { monto: -40139, fecha: '2026-11-05', motivo: 'Aplicado a ticket 1500' },
    { monto: -5, fecha: '2026-12-15', motivo: 'Aplicado a ticket 1864' }
  ] }],
  recibos: [
    { id: 'R56KiY2b4KNFFjQvMZ6O', proveedor: 'JOSE ENRIQUE', grupoPagoId: G1, fecha: '2026-10-27', totalPago: 10, anticipo: 58620, tickets: [{ ticket: '1380', monto: 10 }], timestamp: '2026-10-28T13:27:11.000Z', formaPago: 'efectivo' },
    { id: 'reciboG2', proveedor: 'JOSE ENRIQUE', grupoPagoId: G2, fecha: '2026-10-27', totalPago: 18486, anticipo: 40144,
      tickets: [{ ticket: '1380', monto: 5766 }, { ticket: '1401', monto: 7752 }, { ticket: '1363', monto: 3330 }, { ticket: '1392', monto: 1638 }], timestamp: '2026-10-28T13:34:10.000Z', formaPago: 'efectivo' }
  ]
};
const estadoJE = (datos) => {
  const w = motor();
  const rango = w.EVE_ANTICIPOS.rangoPeriodo('semana', FECHA);
  return w.EVE_ANTICIPOS.estadoCuentaProveedor({ ...datos, proveedor: 'JOSE ENRIQUE', desde: rango.desde, hasta: rango.hasta, hoy: FECHA });
};

caso('JOSE ENRIQUE real: recibo con anticipo revertido + recibo válido → saldo inicial 5.00 a favor, sin alerta, cierra en «Te debemos 76,139.00» = CxP', () => {
  const e = estadoJE(JE_REAL);
  igual([e.saldoInicial, e.saldoFinal, e.cuadre.saldoCxP, e.cuadre.anticipoVigente, e.cuadre.cuadra, e.cuadre.diferencia], [-5, 76139, 76139, 0, true, 0], 'estado de cuenta');
});

caso('JOSE ENRIQUE real: el recibo R56… cuenta 10.00 (58,620.00 revertidos); su anticipo cuadra; los documentos no se modifican', () => {
  const w = motor();
  const copia = JSON.parse(JSON.stringify(JE_REAL));
  const r = w.EVE_ANTICIPOS.calcularAnticiposProveedor({ recibos: copia.recibos, pagos: copia.pagos, proveedores: copia.proveedores, proveedor: 'JOSE ENRIQUE' });
  const fila = r.recibos.find((x) => x.id === 'R56KiY2b4KNFFjQvMZ6O');
  igual([fila.revertido, fila.dineroEntregado, fila.pagoTickets, fila.quedoAnticipo, fila.dineroRevertido, fila.cuadraAnticipo], [false, 10, 10, 0, 58620, true], 'fila del recibo con anticipo revertido');
  const valida = r.recibos.find((x) => x.id === 'reciboG2');
  igual([valida.dineroEntregado, valida.dineroRevertido, valida.cuadraAnticipo], [58630, 0, true], 'recibo válido');
  igual(r.porProveedor[0].totales.dineroEntregado, 58640, 'dinero entregado total del proveedor');
  igual(copia, JSON.parse(JSON.stringify(JE_REAL)), 'el motor no modifica los datos');
});

caso('Reglas de reversión del motor: anticipo revertido solo en saldoAFavor (sin registro en pagos), ticket revertido y recibo revertido completo', () => {
  const w = motor();
  const calc = (recibos, pagos, saldoAFavor) => w.EVE_ANTICIPOS.calcularAnticiposProveedor({ recibos, pagos, proveedores: [{ nombre: 'P', saldoAFavor }], proveedor: 'P' }).recibos;
  const rec = (id, g, totalPago, anticipo) => ({ id, proveedor: 'P', grupoPagoId: g, fecha: '2026-11-01', totalPago, anticipo, tickets: [{ ticket: '1', monto: totalPago }] });
  // a) anticipo sin pago 'anticipo': se descuenta el movimiento revertido de saldo a favor.
  const a = calc([rec('a', 'ga', 100, 50)], [{ id: 'pa', proveedor: 'P', ticket: '1', pagado: 100, grupoPagoId: 'ga' }], [{ monto: 50, fecha: '2026-11-01', grupoPagoId: 'ga', revertido: true }])[0];
  igual([a.dineroEntregado, a.dineroRevertido], [100, 50], 'anticipo revertido en saldo a favor');
  // b) anticipo con pago 'anticipo' revertido Y movimiento revertido: se descuenta una sola vez.
  const b = calc([rec('b', 'gb', 100, 50)], [{ id: 'pb1', proveedor: 'P', ticket: '1', pagado: 100, grupoPagoId: 'gb' }, { id: 'pb2', proveedor: 'P', ticket: '', origen: 'anticipo', pagado: 50, grupoPagoId: 'gb', revertido: true }],
    [{ monto: 50, fecha: '2026-11-01', grupoPagoId: 'gb', revertido: true }])[0];
  igual([b.dineroEntregado, b.dineroRevertido], [100, 50], 'sin doble descuento');
  // c) un ticket revertido de dos.
  const c = calc([{ ...rec('c', 'gc', 300, 0), tickets: [{ ticket: '1', monto: 100 }, { ticket: '2', monto: 200 }] }],
    [{ id: 'pc1', proveedor: 'P', ticket: '1', pagado: 100, grupoPagoId: 'gc', revertido: true }, { id: 'pc2', proveedor: 'P', ticket: '2', pagado: 200, grupoPagoId: 'gc' }], [])[0];
  igual([c.revertido, c.dineroEntregado, c.pagoTickets, c.dineroRevertido], [false, 200, 200, 100], 'ticket revertido');
  // d) todo revertido: el recibo no cuenta.
  const d = calc([rec('d', 'gd', 100, 0)], [{ id: 'pd', proveedor: 'P', ticket: '1', pagado: 100, grupoPagoId: 'gd', revertido: true }], [])[0];
  igual(d.revertido, true, 'recibo revertido completo');
  // e) dineroEntregado guardado (del recibo original) no se marca como descuadre por la reversión.
  const e = calc([{ ...rec('e', 'ge', 100, 50), dineroEntregado: 150 }], [{ id: 'pe1', proveedor: 'P', ticket: '1', pagado: 100, grupoPagoId: 'ge' }, { id: 'pe2', proveedor: 'P', ticket: '', origen: 'anticipo', pagado: 50, grupoPagoId: 'ge', revertido: true }], [])[0];
  igual([e.dineroEntregado, e.cuadraDineroGuardado], [100, true], 'dinero guardado del original');
});

// ── Funciones comunes (utils.js en Chromium) ─────────────────────────────────────────────────────────────────────────────────

async function paginaUtils(browser) {
  const page = await browser.newPage();
  await page.setContent('<div id="toast-container"></div><button id="b">Guardar</button>');
  await page.evaluate(() => { window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; }, auth() { return { onAuthStateChanged() {} }; } }; });
  for (const s of ['js/config.js', 'js/utils.js']) await page.addScriptTag({ path: path.join(RAIZ, s) });
  return page;
}

caso('marcarBotonGuardando: deshabilita y pone «Guardando...»; al restaurar vuelve el texto y se reactiva', async (browser) => {
  const page = await paginaUtils(browser);
  const r = await page.evaluate(() => {
    const b = document.getElementById('b');
    const restaurar = window.marcarBotonGuardando(b);
    const durante = [b.disabled, b.textContent];
    restaurar();
    return [durante, [b.disabled, b.textContent]];
  });
  igual(r, [[true, 'Guardando...'], [false, 'Guardar']], 'botón');
  await page.close();
});

caso('buscarPagoRepetido: misma contraparte + mismo importe en < 60 s; ticket con anticipo (2 registros del mismo grupo) cuenta como una operación', async (browser) => {
  const page = await paginaUtils(browser);
  const r = await page.evaluate(() => {
    const ahora = Date.parse('2026-12-17T18:00:00.000Z');
    const hace = (s) => new Date(ahora - s * 1000).toISOString();
    window.EVE = {
      registrosPagos: [
        // Un pago de recibo con excedente: ticket 1,000.00 + anticipo 500.00 (dos registros, mismo grupoPagoId).
        { id: 'a', proveedor: 'JOSE ENRIQUE', pagado: 1000, grupoPagoId: 'g1', fechaRegistro: hace(10) },
        { id: 'b', proveedor: 'JOSE ENRIQUE', pagado: 500, origen: 'anticipo', grupoPagoId: 'g1', fechaRegistro: hace(10) },
        { id: 'c', proveedor: 'OTRO', pagado: 700, fechaRegistro: hace(5) },
        { id: 'd', proveedor: 'VIEJO', pagado: 300, fechaRegistro: hace(61) },
        { id: 'e', proveedor: 'REVERTIDO', pagado: 900, fechaRegistro: hace(5), revertido: true }
      ],
      cobros: [{ id: 'k', cliente: 'ACME', pagado: 250, grupoPagoId: 'x', fechaRegistro: hace(20) }]
    };
    const b = (tipo, quien, monto) => { const x = window.buscarPagoRepetido(tipo, quien, monto, ahora); return x ? x.segundos : null; };
    const antes = [
      b('proveedor', 'JOSE ENRIQUE', 1500), b('proveedor', 'JOSE ENRIQUE', 1000), b('proveedor', 'JOSE ENRIQUE', 500),
      b('proveedor', 'OTRO', 700), b('proveedor', 'OTRO', 701), b('proveedor', 'JOSE ENRIQUE', 700),
      b('proveedor', 'VIEJO', 300), b('proveedor', 'REVERTIDO', 900), b('cliente', 'ACME', 250), b('proveedor', 'ACME', 250)
    ];
    window.registrarPagoReciente('proveedor', 'NUEVO', 123.45, ahora - 30000);
    const propios = [b('proveedor', 'NUEVO', 123.45), window.buscarPagoRepetido('proveedor', 'NUEVO', 123.45, ahora + 31000)];
    return { antes, propios };
  });
  igual(r.antes, [10, null, null, 5, null, null, null, null, 20, null], 'búsqueda en registros en memoria');
  igual(r.propios, [30, null], 'pago propio de la sesión: bloquea 60 s y después ya no');
  await page.close();
});

caso('reciboDePagoYaGuardado: un recibo por grupoPagoId', async (browser) => {
  const page = await paginaUtils(browser);
  const r = await page.evaluate(() => {
    const antes = window.reciboDePagoYaGuardado('g1');
    window.marcarReciboDePagoGuardado('g1');
    return [antes, window.reciboDePagoYaGuardado('g1'), window.reciboDePagoYaGuardado('g2'), window.reciboDePagoYaGuardado('')];
  });
  igual(r, [false, true, false, false], 'recibos guardados');
  await page.close();
});

// ── Handlers reales (Pagos y CxC) ────────────────────────────────────────────────────────────────────────────────────────────

// Firestore simulado: lecturas de recibos_pendientes y cuentas_por_pagar; escrituras anotadas en window.__escrituras.
// window.__retener = promesa que detiene la siguiente escritura (para ver el botón mientras guarda); window.__falla = error.
async function paginaModulo(browser, scripts, estado) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="toast-container"></div><div id="main-content"></div></body></html>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; }, auth() { return { onAuthStateChanged() {} }; } };
    window.EVE_MODULES = {};
  });
  for (const s of [...BASE, ...scripts]) await page.addScriptTag({ path: path.join(RAIZ, s) });
  await page.evaluate(([e, fecha, permisos]) => {
    window.EVE = { currentUser: { username: 'prueba', permisosResueltos: permisos }, registrosPagos: [], registrosMinistraciones: [], cuentasPorPagar: [], proveedores: [], precios: [],
      registrosDestaraje: [], ventas: [], registrosVentas: [], cuentasPorCobrar: [], cobros: [], gastos: [], clientes: [], ...e.memoria };
    window.obtenerFechaMexico = () => fecha;
    window.confirm = () => true;
    window.prompt = () => null;
    window.ENFRIAMIENTO_DOBLE_REGISTRO_MS = 50;
    window.__escrituras = [];
    window.__retener = null;
    window.__falla = null;
    window.__mensajes = [];
    const showError = window.showError;
    window.showError = (m) => { window.__mensajes.push(m); if (showError) showError(m); };
    let n = 0;
    const escribir = async (registro) => {
      if (window.__retener) { const p = window.__retener; window.__retener = null; await p; }
      if (window.__falla) { const f = window.__falla; window.__falla = null; throw new Error(f); }
      window.__escrituras.push(registro);
    };
    window.guardarDato = async (coleccion, datos) => { const id = `id${++n}`; await escribir({ coleccion, id, datos }); return id; };
    window.actualizarDato = async (coleccion, id, cambios) => { await escribir({ coleccion, id, cambios, via: 'update' }); };
    const tablas = { recibos_pendientes: e.recibosPendientes || [], cuentas_por_pagar: e.memoria.cuentasPorPagar || [] };
    const consulta = (c) => ({ where: () => consulta(c), orderBy: () => consulta(c), limit: () => consulta(c),
      get: async () => { const docs = (tablas[c] || []).map((d) => ({ id: d.id, data: () => JSON.parse(JSON.stringify(d)) })); return { docs, empty: docs.length === 0, size: docs.length, forEach: (f) => docs.forEach(f) }; } });
    window.db = {
      collection: (c) => ({
        ...consulta(c),
        doc: (id) => ({ id, get: async () => { const d = (tablas[c] || []).find((x) => x.id === id); return { exists: !!d, id, data: () => (d ? JSON.parse(JSON.stringify(d)) : undefined) }; },
          set: async () => {}, update: async () => {} }),
        add: async (datos) => ({ id: `auto${++n}`, datos })
      }),
      runTransaction: async (fn) => fn({ get: async () => ({ exists: false, data: () => undefined }), set() {}, update() {} })
    };
  }, [estado, FECHA, PERMISOS]);
  page.errores = errores;
  return page;
}

const escrituras = (page, coleccion) => page.evaluate((c) => window.__escrituras.filter((e) => e.coleccion === c && e.via !== 'update').length, coleccion);
const mensajes = (page) => page.evaluate(() => window.__mensajes.slice());
const boton = (page, selector) => page.$eval(selector, (b) => [b.disabled, b.textContent.trim()]);

// Compras > Pagos, formulario de alta.
async function llenarPago(page, ticket, pagado) {
  await page.fill('#pg-ticket', ticket);
  await page.fill('#pg-proveedor', 'JOSE ENRIQUE');
  await page.$eval('#pg-material', (s) => { if (s.tagName === 'SELECT') s.value = Array.from(s.options).find((o) => o.value).value; else s.value = 'PET'; });
  await page.fill('#pg-kg', String(100 + Number(ticket.replace(/\D/g, '')) % 50));
  await page.fill('#pg-precio', '10');
  await page.fill('#pg-pagado', String(pagado));
  await page.fill('#pg-fecha', FECHA);
  await page.fill('#pg-nota', 'Pago de prueba');
}
const enviarPago = (page) => page.$eval('#pagos-form', (f) => f.requestSubmit(f.querySelector('button[type="submit"]')));

caso('Compras > Pagos (formulario): «Guardando...» y deshabilitado mientras escribe; vuelve a «Guardar»; mismo proveedor e importe en el minuto: bloqueado', async (browser) => {
  const page = await paginaModulo(browser, ['js/pagos.js'], { memoria: {} });
  await page.evaluate(() => window.EVE_MODULES.pagos.render(document.getElementById('main-content')));
  await llenarPago(page, 'P1', 58620);
  await page.evaluate(() => { window.__soltar = null; window.__retener = new Promise((r) => { window.__soltar = r; }); });
  await enviarPago(page);
  await page.waitForTimeout(50);
  igual(await boton(page, '#pagos-form button[type="submit"]'), [true, 'Guardando...'], 'botón mientras guarda');
  await enviarPago(page); // clic de más mientras guarda
  await page.evaluate(() => window.__soltar());
  await page.waitForTimeout(150);
  igual(await boton(page, '#pagos-form button[type="submit"]'), [false, 'Guardar'], 'botón al terminar');
  igual(await escrituras(page, 'pagos'), 1, 'un solo pago escrito');
  await llenarPago(page, 'P2', 58620);
  await enviarPago(page);
  await page.waitForTimeout(150);
  igual(await escrituras(page, 'pagos'), 1, 'segundo pago igual en el minuto: no se escribe');
  afirmar((await mensajes(page)).some((m) => m.includes('Ya se registró un pago de $58,620.00 al proveedor JOSE ENRIQUE')), 'aviso del pago repetido');
  await llenarPago(page, 'P3', 1200);
  await enviarPago(page);
  await page.waitForTimeout(150);
  igual(await escrituras(page, 'pagos'), 2, 'otro importe sí se guarda');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Compras > Pagos (formulario): si la escritura falla, el botón se reactiva y se puede reintentar el mismo pago', async (browser) => {
  const page = await paginaModulo(browser, ['js/pagos.js'], { memoria: {} });
  await page.evaluate(() => window.EVE_MODULES.pagos.render(document.getElementById('main-content')));
  await llenarPago(page, 'P1', 500);
  await page.evaluate(() => { window.__falla = 'sin conexión'; });
  await enviarPago(page);
  await page.waitForTimeout(150);
  igual(await boton(page, '#pagos-form button[type="submit"]'), [false, 'Guardar'], 'botón tras el fallo');
  igual(await escrituras(page, 'pagos'), 0, 'nada escrito');
  await enviarPago(page);
  await page.waitForTimeout(150);
  igual(await escrituras(page, 'pagos'), 1, 'el reintento se guarda (el fallo no cuenta como pago reciente)');
  await page.close();
});

// Compras > Pagos, recibo pendiente generado en CxP: «Confirmar pago y firmar» y luego la firma.
const RECIBO_PENDIENTE = { id: 'rp1', proveedor: 'JOSE ENRIQUE', estado: 'pendiente_pago', formaPago: 'efectivo', montoTotal: 58620, fechaGeneracion: '2026-12-17T10:00:00.000Z',
  tickets: [{ ticket: '1800', material: 'PET', cuentaId: 'c1800', montoAsignado: 58615 }, { ticket: '1864', material: 'PET', cuentaId: 'c1864', montoAsignado: 5 }] };
const CUENTAS_PENDIENTES = [
  { id: 'c1800', proveedor: 'JOSE ENRIQUE', ticket: '1800', material: 'PET', kg: 5000, precioEfectivo: 11.723, total: 58615, iva: 0, pagado: 0, saldo: 58615, estado: 'pendiente', abonos: [], fechaTicket: '2026-10-25' },
  { id: 'c1864', proveedor: 'JOSE ENRIQUE', ticket: '1864', material: 'PET', kg: 6000, precioEfectivo: 11.1047, total: 66628, iva: 0, pagado: 0, saldo: 66628, estado: 'pendiente', abonos: [], fechaTicket: '2026-12-15' }
];

caso('Compras > Pagos («Confirmar pago y firmar»): «Guardando...» mientras paga; la firma guarda UN recibo aunque se pulse otra vez', async (browser) => {
  const page = await paginaModulo(browser, ['js/pagos.js'], { memoria: { cuentasPorPagar: JSON.parse(JSON.stringify(CUENTAS_PENDIENTES)) }, recibosPendientes: [RECIBO_PENDIENTE] });
  await page.evaluate(() => { window.EVE_CXP.generarPDFRecibo = () => {}; window.EVE_MODULES.pagos.render(document.getElementById('main-content')); });
  await page.waitForSelector('#rp-lista button.btn-primary');
  await page.click('#rp-lista button.btn-primary');
  await page.evaluate(() => { window.__retener = new Promise((r) => { window.__soltar = r; }); });
  await page.click('#rp-confirmar');
  await page.waitForTimeout(50);
  igual(await boton(page, '#rp-confirmar'), [true, 'Guardando...'], 'botón mientras paga');
  await page.evaluate(() => window.__soltar());
  await page.waitForSelector('#rp-firma-modal-overlay.open');
  igual(await escrituras(page, 'pagos'), 2, 'dos registros de pago (uno por ticket) de UNA operación');
  // Firma: trazo en el lienzo y doble clic en guardar.
  const lienzo = await page.$('#firma-pad-canvas');
  const caja = await lienzo.boundingBox();
  await page.mouse.move(caja.x + 20, caja.y + 20);
  await page.mouse.down();
  await page.mouse.move(caja.x + 120, caja.y + 60);
  await page.mouse.up();
  await page.evaluate(() => { window.__retener = new Promise((r) => { window.__soltar = r; }); });
  await page.click('#rp-firma-guardar');
  await page.waitForTimeout(50);
  igual(await boton(page, '#rp-firma-guardar'), [true, 'Guardando...'], 'botón de firma mientras guarda');
  await page.evaluate(() => { document.getElementById('rp-firma-guardar').click(); window.__soltar(); });
  await page.waitForTimeout(200);
  igual(await escrituras(page, 'recibos_pago'), 1, 'un solo recibo en recibos_pago');
  igual(page.errores, [], 'errores de JS');
  await page.close();
});

caso('Compras > Pagos («Confirmar pago»): el mismo proveedor e importe otra vez en el minuto no se paga', async (browser) => {
  const pendientes = [RECIBO_PENDIENTE, { ...RECIBO_PENDIENTE, id: 'rp2' }];
  const page = await paginaModulo(browser, ['js/pagos.js'], { memoria: { cuentasPorPagar: JSON.parse(JSON.stringify(CUENTAS_PENDIENTES)) }, recibosPendientes: pendientes });
  await page.evaluate(() => { window.EVE_CXP.generarPDFRecibo = () => {}; window.EVE_MODULES.pagos.render(document.getElementById('main-content')); });
  await page.waitForSelector('#rp-lista button.btn-primary');
  // Simula que el primer recibo ya se pagó hace 10 s (registro en memoria del mismo minuto).
  await page.evaluate(() => {
    const hace = new Date(Date.now() - 10000).toISOString();
    window.EVE.registrosPagos.push({ id: 'x1', proveedor: 'JOSE ENRIQUE', pagado: 58615, grupoPagoId: 'gx', fechaRegistro: hace }, { id: 'x2', proveedor: 'JOSE ENRIQUE', pagado: 5, grupoPagoId: 'gx', fechaRegistro: hace });
  });
  await page.click('#rp-lista button.btn-primary');
  await page.click('#rp-confirmar');
  await page.waitForTimeout(200);
  igual(await escrituras(page, 'pagos'), 0, 'no se escribió ningún pago');
  afirmar((await mensajes(page)).some((m) => m.includes('Ya se registró un pago de $58,620.00')), 'aviso del pago repetido');
  igual(await boton(page, '#rp-confirmar'), [false, 'Confirmar pago y firmar'], 'el botón queda activo');
  await page.close();
});

// CxC > Registrar pago.
caso('CxC > Registrar pago: «Guardando...» mientras escribe; mismo cliente e importe en el minuto: bloqueado; si falla se reactiva', async (browser) => {
  const cuentas = [{ id: 'cxc1', cliente: 'ACME', ventaId: 'v1', folio: 'V-001', material: 'PET', cantidad: 100, precioUnitario: 100, total: 10000, pagado: 0, saldo: 10000, estado: 'pendiente', abonos: [], fechaVenta: FECHA }];
  const page = await paginaModulo(browser, ['js/saldo-clientes.js', 'js/cxc.js'], { memoria: { cuentasPorCobrar: cuentas } });
  await page.evaluate(() => window.EVE_MODULES.cxc.render(document.getElementById('main-content')));
  const abrir = async () => { if (!(await page.$('#cxc-modal-overlay.open'))) { await page.click('text=Registrar Pago'); await page.waitForSelector('#cxc-modal-overlay.open'); } };
  const pagar = async (monto) => { await abrir(); await page.fill('#cxc-modal-monto', String(monto)); await page.fill('#cxc-modal-fecha', FECHA); await page.$eval('#cxc-modal-form', (f) => f.requestSubmit()); };
  await page.evaluate(() => { window.__retener = new Promise((r) => { window.__soltar = r; }); });
  await pagar(2500);
  await page.waitForTimeout(50);
  igual(await boton(page, '#cxc-modal-guardar'), [true, 'Guardando...'], 'botón mientras guarda');
  await page.evaluate(() => window.__soltar());
  await page.waitForTimeout(150);
  igual(await escrituras(page, 'cobros'), 1, 'un cobro');
  await pagar(2500);
  await page.waitForTimeout(150);
  igual(await escrituras(page, 'cobros'), 1, 'cobro igual en el minuto: no se escribe');
  afirmar((await mensajes(page)).some((m) => m.includes('Ya se registró un cobro de $2,500.00 del cliente ACME')), 'aviso del cobro repetido');
  igual(await boton(page, '#cxc-modal-guardar'), [false, 'Guardar'], 'botón activo tras el bloqueo');
  await page.evaluate(() => { window.__falla = 'sin conexión'; });
  await pagar(3000);
  await page.waitForTimeout(150);
  igual(await boton(page, '#cxc-modal-guardar'), [false, 'Guardar'], 'botón tras el fallo');
  await page.$eval('#cxc-modal-form', (f) => f.requestSubmit());
  await page.waitForTimeout(150);
  igual(await escrituras(page, 'cobros'), 2, 'el reintento tras el fallo se guarda');
  igual(page.errores, [], 'errores de JS');
  await page.close();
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
  console.log(`\n${casos.length - fallos}/${casos.length} casos correctos`);
  process.exit(fallos ? 1 : 0);
})();
