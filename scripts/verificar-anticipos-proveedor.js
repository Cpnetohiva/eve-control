// Motor común de anticipos a proveedores (js/anticipos-proveedor.js, window.EVE_ANTICIPOS).
//
// Carga el js/ real en un vm y comprueba, con un escenario que reproduce las cifras de JUANA de diciembre de 2026:
//   - Dinero entregado = Pago tickets + Quedó de anticipo en cada recibo (01/12: 100,000 = 22,954 + 77,046; 09/12: 50,000 = 18,319 + 31,681).
//   - Anticipo que traía antes y pendiente después de cada recibo, con los anticipos acumulándose.
//   - Las aplicaciones de saldo a favor (Uso de anticipo) no suman a Dinero entregado.
//   - Anticipo al inicio del rango (historial hasta el día anterior) y al final del rango; congruente con el saldo de CxP.
//   - Movimientos revertidos fuera, pagos agrupados sin recibo (pago general de CxP), recibos revertidos y fechas dd/mm/aaaa.
//
// Uso: node scripts/verificar-anticipos-proveedor.js   (código de salida 1 si algún caso falla)

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..');
const ARCHIVOS = ['config.js', 'utils.js', 'anticipos-proveedor.js'];

function crearContexto() {
  const window = { EVE_MODULES: {} };
  window.window = window;
  window.EVE = {};
  const ctx = vm.createContext({
    window, console: { log() {}, warn() {}, error() {} }, Intl, Date, Map, Set, Math, Number, String, Array, Object, JSON, Promise, RegExp, Error, setTimeout,
    firebase: { initializeApp() {}, firestore: () => ({ enablePersistence: () => ({ catch() {} }) }) },
    document: { getElementById: () => null, createElement: () => ({}) }
  });
  for (const f of ARCHIVOS) vm.runInContext(fs.readFileSync(path.join(RAIZ, 'js', f), 'utf8'), ctx, { filename: f });
  return window;
}

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const igual = (real, esperado, m) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);

// ── Escenario JUANA ──────────────────────────────────────────────────────────────────────────────────────────────────────
// 20/11 anticipo previo 5,000 (recibo de noviembre) · 25/11 se aplica 5,000 al ticket 4001 · 01/12 recibo 100,000 ·
// 03/12 aplicación 40,000 (ticket 5001) · 05/12 aplicación 30,000 (ticket 5002) · 09/12 recibo 50,000 · 11/12 aplicación 10,000.
function escenarioJuana() {
  const recibos = [
    { id: 'r-nov', proveedor: 'JUANA', grupoPagoId: 'g-nov', fecha: '2026-11-20', timestamp: '2026-11-20T18:00:00.000Z', formaPago: 'efectivo',
      tickets: [{ ticket: '3001', monto: 1000 }], totalPago: 1000, anticipo: 5000 },
    { id: 'r-0112', proveedor: 'JUANA', grupoPagoId: 'g-0112', fecha: '2026-12-01', timestamp: '2026-12-01T17:00:00.000Z', formaPago: 'efectivo',
      tickets: [{ ticket: '4101', monto: 12954 }, { ticket: '4102', monto: 10000 }], totalPago: 22954, anticipo: 77046 },
    { id: 'r-0912', proveedor: 'JUANA', grupoPagoId: 'g-0912', fecha: '2026-12-09', timestamp: '2026-12-09T16:00:00.000Z', formaPago: 'transferencia',
      tickets: [{ ticket: '5101', monto: 8319 }, { ticket: '5102', monto: 10000 }], totalPago: 18319, anticipo: 31681 },
    { id: 'r-otro', proveedor: 'PEDRO', grupoPagoId: 'g-pedro', fecha: '2026-12-09', timestamp: '2026-12-09T15:00:00.000Z', formaPago: 'efectivo',
      tickets: [{ ticket: '9001', monto: 700 }], totalPago: 700, anticipo: 0 }
  ];
  const proveedores = [
    { nombre: 'JUANA', saldoAFavor: [
      { monto: 5000, fecha: '2026-11-20', motivo: 'Anticipo en recibo', grupoPagoId: 'g-nov', revertido: false },
      { monto: -5000, fecha: '2026-11-25', motivo: 'Aplicado automáticamente a CxP del ticket 4001', grupoPagoId: 'a1', revertido: false },
      { monto: 77046, fecha: '2026-12-01', motivo: 'Anticipo en recibo', grupoPagoId: 'g-0112', revertido: false },
      { monto: -40000, fecha: '2026-12-03', motivo: 'Aplicado automáticamente a CxP del ticket 5001', grupoPagoId: 'a2', revertido: false },
      { monto: -999, fecha: '2026-12-04', motivo: 'Aplicado manualmente a CxP del ticket 5009', grupoPagoId: 'a-rev', revertido: true },
      { monto: -30000, fecha: '2026-12-05', motivo: 'Aplicado manualmente a CxP del ticket 5002', grupoPagoId: 'a3', revertido: false },
      { monto: 31681, fecha: '2026-12-09', motivo: 'Anticipo en recibo', grupoPagoId: 'g-0912', revertido: false },
      { monto: -10000, fecha: '2026-12-11', motivo: 'Aplicado automáticamente a CxP del ticket 5201', grupoPagoId: 'a4', revertido: false }
    ] },
    { nombre: 'PEDRO', saldoAFavor: [] }
  ];
  const pagos = [
    { proveedor: 'JUANA', grupoPagoId: 'g-0112', origen: 'recibo_pendiente', ticket: '4101', pagado: 12954, fecha: '2026-12-01' },
    { proveedor: 'JUANA', grupoPagoId: 'g-0112', origen: 'anticipo', ticket: '', pagado: 77046, fecha: '2026-12-01' }
  ];
  return { recibos, proveedores, pagos };
}

const saldoCxP = (movs) => Math.round(movs.filter((m) => !m.revertido).reduce((s, m) => s + Number(m.monto), 0) * 100) / 100;

caso('Recibo 01/12/2026 de JUANA: Dinero entregado 100,000.00 = Pago tickets 22,954.00 + Quedó de anticipo 77,046.00', () => {
  const w = crearContexto();
  const r = w.EVE_ANTICIPOS.calcularAnticiposProveedor({ ...escenarioJuana(), proveedor: 'JUANA', desde: '2026-12-01', hasta: '2026-12-01' });
  igual(r.recibos.length, 1, 'recibos del día');
  const x = r.recibos[0];
  igual([x.dineroEntregado, x.pagoTickets, x.quedoAnticipo], [100000, 22954, 77046], 'tres conceptos');
  igual([x.anticipoAntes, x.anticipoDespues], [0, 77046], 'anticipo antes/después');
  afirmar(x.cuadraAnticipo, 'el anticipo del recibo cuadra con su movimiento');
});

caso('Recibo 09/12/2026 de JUANA: 50,000.00 = 18,319.00 + 31,681.00; traía 7,046.00 y queda 38,727.00 (los anticipos se acumulan)', () => {
  const w = crearContexto();
  const r = w.EVE_ANTICIPOS.calcularAnticiposProveedor({ ...escenarioJuana(), proveedor: 'JUANA', desde: '2026-12-09', hasta: '2026-12-09' });
  const x = r.recibos[0];
  igual([x.dineroEntregado, x.pagoTickets, x.quedoAnticipo], [50000, 18319, 31681], 'tres conceptos');
  igual([x.anticipoAntes, x.anticipoDespues], [7046, 38727], 'anticipo antes/después');
  igual(r.anticipoInicio, 7046, 'anticipo al inicio del día (historial hasta el 08/12)');
});

caso('Semana 07/12–13/12: inicio, recibos, uso de anticipo sin dinero nuevo, final y totales', () => {
  const w = crearContexto();
  const r = w.EVE_ANTICIPOS.calcularAnticiposProveedor({ ...escenarioJuana(), proveedor: 'JUANA', desde: '2026-12-07', hasta: '2026-12-13' });
  igual(r.anticipoInicio, 7046, 'inicio');
  igual(r.recibos.map((x) => x.id), ['r-0912'], 'recibos');
  igual(r.aplicaciones.map((a) => [a.fecha, a.ticket, a.monto, a.anticipoAntes, a.anticipoDespues]), [['2026-12-11', '5201', 10000, 38727, 28727]], 'aplicaciones');
  igual(r.anticipoFinal, 28727, 'final');
  igual(r.totales, { dineroEntregado: 50000, pagoTickets: 18319, quedoAnticipo: 31681, usoAnticipo: 10000 }, 'totales: el uso de anticipo no suma a Dinero entregado');
  igual(r.anticipoInicio + r.totales.quedoAnticipo - r.totales.usoAnticipo, r.anticipoFinal, 'cuadre inicio + anticipo − uso = final');
});

caso('Anticipo de JUANA al final del 13/12/2026 congruente con su saldo a favor en CxP (sin diferencia de centavos)', () => {
  const w = crearContexto();
  const datos = escenarioJuana();
  const r = w.EVE_ANTICIPOS.calcularAnticiposProveedor({ ...datos, proveedor: 'JUANA', desde: '2026-12-01', hasta: '2026-12-13' });
  igual(r.anticipoFinal, saldoCxP(datos.proveedores[0].saldoAFavor), 'final vs CxP');
  igual(r.porProveedor[0].anticipoVigente, 28727, 'anticipo vigente');
  igual(r.anticipoInicio, 0, 'inicio de diciembre (noviembre quedó en cero)');
  igual(r.aplicaciones.map((a) => a.monto), [40000, 30000, 10000], 'el movimiento revertido no cuenta');
});

caso('Todos los proveedores: cada uno con su historial y totales generales', () => {
  const w = crearContexto();
  const r = w.EVE_ANTICIPOS.calcularAnticiposProveedor({ ...escenarioJuana(), desde: '2026-12-09', hasta: '2026-12-09' });
  igual(r.porProveedor.map((p) => p.proveedor), ['JUANA', 'PEDRO'], 'proveedores');
  igual(r.recibos.map((x) => [x.proveedor, x.dineroEntregado]), [['PEDRO', 700], ['JUANA', 50000]], 'recibos ordenados por fecha y hora');
  igual(r.totales.dineroEntregado, 50700, 'total');
  const pedro = r.recibos[0];
  igual([pedro.anticipoAntes, pedro.anticipoDespues, pedro.quedoAnticipo], [0, 0, 0], 'recibo sin anticipo');
});

caso('Pago general de CxP sin recibo guardado: cuenta como dinero entregado con su anticipo', () => {
  const w = crearContexto();
  const r = w.EVE_ANTICIPOS.calcularAnticiposProveedor({
    recibos: [],
    pagos: [
      { proveedor: 'LUIS', grupoPagoId: 'gp', origen: 'cxp_pago_general', ticket: '1', pagado: 300.10, fecha: '2026-12-02', fechaRegistro: '2026-12-02T10:00:00Z' },
      { proveedor: 'LUIS', grupoPagoId: 'gp', origen: 'cxp_pago_general', ticket: '2', pagado: 199.90, fecha: '2026-12-02', fechaRegistro: '2026-12-02T10:00:01Z' },
      { proveedor: 'LUIS', grupoPagoId: 'gp', origen: 'anticipo', ticket: '', pagado: 500, fecha: '2026-12-02', fechaRegistro: '2026-12-02T10:00:02Z' },
      { proveedor: 'LUIS', grupoPagoId: 'gx', origen: 'cxp_pago_general', ticket: '3', pagado: 50, fecha: '2026-12-02', revertido: true }
    ],
    proveedores: [{ nombre: 'LUIS', saldoAFavor: [{ monto: 500, fecha: '2026-12-02', grupoPagoId: 'gp', motivo: 'Sobrante de pago aplicado como saldo a favor' }] }],
    proveedor: 'LUIS', desde: '2026-12-01', hasta: '2026-12-31'
  });
  igual(r.recibos.map((x) => [x.origen, x.numTickets, x.pagoTickets, x.quedoAnticipo, x.dineroEntregado, x.anticipoDespues]),
    [['pago_sin_recibo', 2, 500, 500, 1000, 500]], 'pago general');
  igual(r.otrosMovimientos.length, 0, 'el sobrante no se duplica como otro movimiento');
});

caso('Recibo con todos sus pagos revertidos: se marca revertido y no suma; anticipo capturado sin recibo va a otros movimientos', () => {
  const w = crearContexto();
  const r = w.EVE_ANTICIPOS.calcularAnticiposProveedor({
    recibos: [{ id: 'x', proveedor: 'ANA', grupoPagoId: 'gr', fecha: '2026-12-03', tickets: [{ monto: 100 }], totalPago: 100, anticipo: 0 }],
    pagos: [{ proveedor: 'ANA', grupoPagoId: 'gr', origen: 'recibo_pendiente', pagado: 100, fecha: '2026-12-03', revertido: true }],
    proveedores: [{ nombre: 'ANA', saldoAFavor: [{ monto: 250, fecha: '03/12/2026', motivo: 'Saldo importado' }] }],
    proveedor: 'ana', desde: '2026-12-01', hasta: '2026-12-31'
  });
  afirmar(r.recibos[0].revertido, 'revertido');
  igual(r.totales.dineroEntregado, 0, 'no suma');
  igual(r.otrosMovimientos.map((m) => [m.fecha, m.monto]), [['2026-12-03', 250]], 'fecha dd/mm/aaaa normalizada');
  igual(r.anticipoFinal, 250, 'final');
});

caso('Dos recibos el mismo día: el segundo trae el anticipo que dejó el primero', () => {
  const w = crearContexto();
  const r = w.EVE_ANTICIPOS.calcularAnticiposProveedor({
    recibos: [
      { id: 'b', proveedor: 'EVA', grupoPagoId: 'g2', fecha: '2026-12-10', timestamp: '2026-12-10T20:00:00Z', tickets: [], totalPago: 0, anticipo: 300 },
      { id: 'a', proveedor: 'EVA', grupoPagoId: 'g1', fecha: '2026-12-10', timestamp: '2026-12-10T10:00:00Z', tickets: [], totalPago: 0, anticipo: 200 },
      { id: 'c', proveedor: 'EVA', grupoPagoId: 'g3', fecha: '2026-12-10', timestamp: '2026-12-10T15:00:00Z', tickets: [{ monto: 10 }], totalPago: 10, anticipo: 0 }
    ],
    proveedores: [{ nombre: 'EVA', saldoAFavor: [
      { monto: 200, fecha: '2026-12-10', grupoPagoId: 'g1' }, { monto: 300, fecha: '2026-12-10', grupoPagoId: 'g2' }
    ] }],
    proveedor: 'EVA', desde: '2026-12-10', hasta: '2026-12-10'
  });
  igual(r.recibos.map((x) => [x.id, x.anticipoAntes, x.anticipoDespues]), [['a', 0, 200], ['c', 200, 200], ['b', 200, 500]], 'orden y saldos');
});

caso('desgloseRecibo (para el PDF) y usaFormatoNuevo (desde el 01/12/2026)', () => {
  const w = crearContexto();
  const datos = escenarioJuana();
  const recibo = { ...datos.recibos[2] };
  delete recibo.id; // recién guardado: todavía sin id
  const x = w.EVE_ANTICIPOS.desgloseRecibo(recibo, { proveedores: datos.proveedores, recibos: datos.recibos });
  igual([x.dineroEntregado, x.pagoTickets, x.quedoAnticipo, x.anticipoAntes, x.anticipoDespues, x.numTickets], [50000, 18319, 31681, 7046, 38727, 2], 'desglose');
  afirmar(w.EVE_ANTICIPOS.usaFormatoNuevo({ fecha: '2026-12-01' }), '01/12 usa el formato nuevo');
  afirmar(!w.EVE_ANTICIPOS.usaFormatoNuevo({ fecha: '2026-11-30' }), '30/11 conserva el formato anterior');
});

caso('cableado: index.html y APP_SHELL cargan js/anticipos-proveedor.js', () => {
  const index = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(RAIZ, 'service-worker.js'), 'utf8');
  afirmar(index.includes('<script src="js/anticipos-proveedor.js"></script>'), 'falta en index.html');
  afirmar(sw.includes("'js/anticipos-proveedor.js'"), 'falta en APP_SHELL');
  afirmar(index.indexOf('js/anticipos-proveedor.js') < index.indexOf('js/cxp.js'), 'debe cargarse antes de cxp.js');
});

let fallos = 0;
for (const { nombre, fn } of casos) {
  try { fn(); console.log(`OK   ${nombre}`); } catch (e) { fallos += 1; console.log(`FALLA ${nombre}\n     ${e.message}`); }
}
console.log(fallos ? `\n${fallos} de ${casos.length} fallaron` : `\nTodas las pruebas pasaron (${casos.length})`);
process.exit(fallos ? 1 : 0);
