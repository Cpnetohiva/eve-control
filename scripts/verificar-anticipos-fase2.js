// Fase 2 del motor de anticipos (js/anticipos-proveedor.js): estado de cuenta sencillo, «¿Dónde está el dinero?», periodos, pagos sueltos,
// comparación con Flujo y texto para WhatsApp.
//
// El escenario usa los 46 movimientos REALES de saldo a favor de JUANA (chat/anticipos_JUANA_2026-12-17.md) con recibos sintéticos que
// reproducen las cifras reales conocidas de diciembre:
//   - 01/12 a 13/12: Dinero entregado 159,208.00 = Pago tickets 50,481.00 + Quedó de anticipo 108,727.00; Uso de anticipo 108,727.00;
//     anticipo al inicio 0.00 y al final 0.00.
//   - Estado de cuenta 07/12 a 13/12: HOY TE DEBEMOS 2,800.00 (ticket 1859 pendiente, anticipo vigente 0.00).
//   - Estado de cuenta 01/12 a 13/12: saldo inicial = saldo final al 30/11/2026 y saldo final 2,800.00.
//
// Uso: node scripts/verificar-anticipos-fase2.js   (código de salida 1 si algún caso falla)

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..');

function crearContexto() {
  const window = { EVE_MODULES: {} };
  window.window = window;
  window.EVE = {};
  const ctx = vm.createContext({
    window, console: { log() {}, warn() {}, error() {} }, Intl, Date, Map, Set, Math, Number, String, Array, Object, JSON, Promise, RegExp, Error, setTimeout,
    firebase: { initializeApp() {}, firestore: () => ({ enablePersistence: () => ({ catch() {} }) }) },
    document: { getElementById: () => null, createElement: () => ({}) }
  });
  for (const f of ['config.js', 'utils.js', 'anticipos-proveedor.js']) vm.runInContext(fs.readFileSync(path.join(RAIZ, 'js', f), 'utf8'), ctx, { filename: f });
  return window;
}

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const igual = (real, esperado, m) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);

// Movimientos reales de saldo a favor de JUANA: [fecha, monto, revertido, grupoPagoId]
const MOVS_JUANA = [
  ['2026-10-09', 357, 0, 'pago_1791576430606_ag70pv'], ['2026-10-09', -357, 0, 'pago_1791588317101_qq4fwv'],
  ['2026-10-21', 32718, 0, 'pago_1792696309805_prt94f'], ['2026-10-22', -6935, 0, 'a3'], ['2026-10-23', -4680, 0, 'a4'],
  ['2026-10-23', -5795, 0, 'a5'], ['2026-10-23', -2574, 0, 'a6'], ['2026-10-23', -6745, 0, 'a7'], ['2026-10-23', -5989, 0, 'a8'],
  ['2026-10-27', 29889, 0, 'pago_1793194383700_0aed7q'], ['2026-10-28', -6460, 0, 'a10'], ['2026-10-29', -5890, 0, 'a11'],
  ['2026-10-29', -6006, 0, 'a12'], ['2026-10-29', -2448, 0, 'a13'], ['2026-10-29', -4680, 0, 'a14'], ['2026-10-30', -4405, 0, 'a15'],
  ['2026-11-20', 2201, 0, 'pago_1795272229958_99l6ws'], ['2026-11-21', -2201, 0, 'a17'],
  ['2026-11-25', 2769, 0, 'pago_1795631995478_2tn833'], ['2026-11-25', -2769, 0, 'a19'],
  ['2026-12-01', 77046, 0, 'pago_1796179819002_kjazkg'], ['2026-12-02', -4171, 0, 'a21'], ['2026-12-02', -6499, 0, 'a22'],
  ['2026-12-02', -3520, 0, 'a23'], ['2026-12-03', -6160, 0, 'a24'], ['2026-12-04', -1680, 1, 'a25'], ['2026-12-04', -1680, 0, 'a26'],
  ['2026-12-04', -5917, 0, 'a27'], ['2026-12-04', -3520, 0, 'a28'], ['2026-12-04', -3300, 0, 'a29'], ['2026-12-04', -5600, 0, 'a30'],
  ['2026-12-05', -5626, 0, 'a31'], ['2026-12-05', -5440, 0, 'a32'], ['2026-12-05', -3850, 0, 'a33'], ['2026-12-07', -5600, 0, 'a34'],
  ['2026-12-08', -5335, 0, 'a35'], ['2026-12-08', -6400, 0, 'a36'], ['2026-12-08', -4428, 0, 'a37'],
  ['2026-12-09', 31681, 0, 'pago_1796922848937_5m3nt3'], ['2026-12-10', -3040, 0, 'a39'], ['2026-12-10', -7120, 0, 'a40'],
  ['2026-12-10', -4620, 0, 'a41'], ['2026-12-11', -5200, 0, 'a42'], ['2026-12-11', -6305, 0, 'a43'], ['2026-12-11', -3977, 0, 'a44'],
  ['2026-12-11', -1419, 0, 'a45']
];

// Recibos de JUANA: [id, fecha, grupoPagoId, pagoTickets, anticipo]. Los de octubre y noviembre con pago de tickets sintético.
const RECIBOS_JUANA = [
  ['r1009', '2026-10-09', 'pago_1791576430606_ag70pv', 4643, 357],
  ['r1021', '2026-10-21', 'pago_1792696309805_prt94f', 7282, 32718],
  ['r1027', '2026-10-27', 'pago_1793194383700_0aed7q', 111, 29889],
  ['r1120', '2026-11-20', 'pago_1795272229958_99l6ws', 7799, 2201],
  ['r1125', '2026-11-25', 'pago_1795631995478_2tn833', 2231, 2769],
  ['r1201', '2026-12-01', 'pago_1796179819002_kjazkg', 22954, 77046],
  ['r1209', '2026-12-09', 'pago_1796922848937_5m3nt3', 18319, 31681]
];

function escenario() {
  const recibos = RECIBOS_JUANA.map(([id, fecha, grupoPagoId, pago, anticipo]) => ({
    id, proveedor: 'JUANA', fecha, grupoPagoId, timestamp: `${fecha}T17:00:00.000Z`, formaPago: 'efectivo',
    tickets: [{ ticket: `T${id}`, monto: pago }], totalPago: pago, anticipo
  }));
  // Pago general de CxP del 05/12 sin recibo guardado: 9,208.00 a tickets (completa el Pago tickets real de 50,481.00).
  const pagos = [
    { id: 'p-pg1', proveedor: 'JUANA', ticket: '1770', pagado: 5000, iva: 0, fecha: '2026-12-05', origen: 'cxp_pago_general', grupoPagoId: 'g-pg', fechaRegistro: '2026-12-05T18:00:00.000Z' },
    { id: 'p-pg2', proveedor: 'JUANA', ticket: '1771', pagado: 4208, iva: 0, fecha: '2026-12-05', origen: 'cxp_pago_general', grupoPagoId: 'g-pg', fechaRegistro: '2026-12-05T18:00:01.000Z' },
    // PEDRO: anticipo de 3,000.00 el 15/11 que nunca se ha surtido.
    { id: 'p-pedro', proveedor: 'PEDRO', ticket: '', pagado: 3000, fecha: '2026-11-15', origen: 'anticipo', grupoPagoId: 'g-pedro', fechaRegistro: '2026-11-15T18:00:00.000Z' }
  ];
  const proveedores = [
    { nombre: 'JUANA', saldoAFavor: MOVS_JUANA.map(([fecha, monto, revertido, grupoPagoId]) => ({
      fecha, monto, revertido: !!revertido, grupoPagoId,
      motivo: monto > 0 ? 'Anticipo en recibo' : `Aplicado automáticamente a CxP del ticket ${grupoPagoId}`
    })) },
    { nombre: 'PEDRO', saldoAFavor: [{ fecha: '2026-11-15', monto: 3000, motivo: 'Sobrante de pago aplicado como saldo a favor', grupoPagoId: 'g-pedro' }] }
  ];
  // CxP de JUANA: un ticket pagado por cada Dinero entregado (saldo 0) y el ticket 1859 pendiente (2,800.00), así
  // entregas − dinero entregado = 2,800.00 = saldo CxP 2,800.00 − anticipo vigente 0.00.
  const dineroPorFecha = [
    ...RECIBOS_JUANA.map(([, fecha, , pago, anticipo]) => [fecha, pago + anticipo]),
    ['2026-12-05', 9208]
  ];
  const cuentasPorPagar = dineroPorFecha.map(([fecha, total], i) => ({
    id: `c${i}`, proveedor: 'JUANA', ticket: String(1700 + i), material: 'P.E.', kg: 1000 + i, total, pagado: total, saldo: 0, fechaTicket: fecha
  }));
  cuentasPorPagar.push({ id: 'c1859', proveedor: 'JUANA', ticket: '1859', material: 'P.E.', kg: 700, total: 2800, pagado: 0, saldo: 2800, fechaTicket: '2026-12-11' });
  return { recibos, pagos, proveedores, cuentasPorPagar };
}

caso('Diciembre 01/12 a 13/12: Dinero entregado 159,208.00 = 50,481.00 + 108,727.00; uso 108,727.00; anticipo 0.00 → 0.00', (w) => {
  const e = escenario();
  const r = w.EVE_ANTICIPOS.calcularAnticiposProveedor({ ...e, proveedor: 'JUANA', desde: '2026-12-01', hasta: '2026-12-13' });
  const p = r.porProveedor[0];
  igual(p.totales, { dineroEntregado: 159208, pagoTickets: 50481, quedoAnticipo: 108727, usoAnticipo: 108727 }, 'totales');
  igual([p.anticipoInicio, p.anticipoFinal, p.anticipoVigente], [0, 0, 0], 'anticipo inicio, final y vigente');
});

caso('Estado de cuenta 07/12 a 13/12: HOY TE DEBEMOS 2,800.00 y cuadra con CxP', (w) => {
  const A = w.EVE_ANTICIPOS;
  const estado = A.estadoCuentaProveedor({ ...escenario(), proveedor: 'JUANA', desde: '2026-12-07', hasta: '2026-12-13', hoy: '2026-12-17' });
  igual(estado.saldoFinal, 2800, 'saldo final');
  igual(estado.esSaldoDeHoy, true, 'es el saldo de hoy');
  igual(A.textoSaldoProveedor(estado.saldoFinal), { clave: 'te_debemos', texto: 'Te debemos', monto: 2800 }, 'texto del saldo');
  igual(estado.cuadre, { saldoCxP: 2800, anticipoVigente: 0, esperado: 2800, calculado: 2800, diferencia: 0, cuadra: true }, 'cuadre');
  afirmar(estado.movimientos.some((m) => m.tipo === 'entrega' && m.ticket === '1859' && m.importe === 2800), 'el ticket 1859 aparece como entrega');
  igual(estado.movimientos.filter((m) => m.tipo === 'pago').map((m) => [m.fecha, m.etiqueta, m.importe]), [['2026-12-09', 'Te pagamos', 50000]], 'pagos de la semana');
  igual(estado.totales.dineroRecibido, 50000, 'dinero recibido');
});

caso('Estado de cuenta 01/12 a 13/12: saldo inicial = saldo final al 30/11/2026; saldo final 2,800.00', (w) => {
  const A = w.EVE_ANTICIPOS;
  const e = escenario();
  const dic = A.estadoCuentaProveedor({ ...e, proveedor: 'JUANA', desde: '2026-12-01', hasta: '2026-12-13', hoy: '2026-12-17' });
  const nov = A.estadoCuentaProveedor({ ...e, proveedor: 'JUANA', desde: '2026-11-01', hasta: '2026-11-30', hoy: '2026-12-17' });
  igual(dic.saldoInicial, nov.saldoFinal, 'saldo inicial de diciembre = saldo final de noviembre');
  igual(dic.saldoFinal, 2800, 'saldo final');
  // Saldo corrido: cada renglón = anterior ± su importe, en centavos.
  let saldo = Math.round(dic.saldoInicial * 100);
  dic.movimientos.forEach((m) => { saldo += (m.tipo === 'entrega' ? 1 : -1) * Math.round(m.importe * 100); igual(Math.round(m.saldo * 100), saldo, `saldo corrido ${m.fecha}`); });
  igual(dic.totales.dineroRecibido, 159208, 'Te pagamos del periodo = Dinero entregado del motor');
});

caso('Usos de anticipo no son movimientos del estado de cuenta', (w) => {
  const estado = w.EVE_ANTICIPOS.estadoCuentaProveedor({ ...escenario(), proveedor: 'JUANA', desde: '2026-12-01', hasta: '2026-12-13', hoy: '2026-12-17' });
  afirmar(estado.movimientos.every((m) => m.tipo === 'entrega' || m.tipo === 'pago'), 'solo entregas y pagos');
  igual(estado.movimientos.filter((m) => m.tipo === 'pago').length, 3, 'tres pagos en diciembre (01/12, 05/12 y 09/12)');
});

caso('Anticipo sin surtir = NOS DEBES y cuadra; una CxP alterada no cuadra y da la diferencia', (w) => {
  const A = w.EVE_ANTICIPOS;
  const e = escenario();
  const pedro = A.estadoCuentaProveedor({ ...e, proveedor: 'PEDRO', desde: '2026-12-07', hasta: '2026-12-13', hoy: '2026-12-17' });
  igual(A.textoSaldoProveedor(pedro.saldoFinal), { clave: 'nos_debes', texto: 'Nos debes', monto: 3000 }, 'PEDRO nos debe');
  igual(pedro.cuadre.cuadra, true, 'cuadre de PEDRO (saldo CxP 0 − anticipo 3,000)');
  e.cuentasPorPagar.find((c) => c.ticket === '1859').saldo = 2799.99;
  const juana = A.estadoCuentaProveedor({ ...e, proveedor: 'JUANA', desde: '2026-12-07', hasta: '2026-12-13', hoy: '2026-12-17' });
  igual([juana.cuadre.cuadra, juana.cuadre.diferencia], [false, 0.01], 'un centavo de diferencia es un error');
});

caso('Periodo con movimientos posteriores: el saldo dice «Al ...» en lugar de HOY', (w) => {
  const e = escenario();
  const estado = w.EVE_ANTICIPOS.estadoCuentaProveedor({ ...e, proveedor: 'JUANA', desde: '2026-12-01', hasta: '2026-12-06', hoy: '2026-12-17' });
  igual(estado.esSaldoDeHoy, false, 'hay movimientos después del 06/12');
  const texto = w.EVE_ANTICIPOS.textoWhatsAppEstadoCuenta(estado, null, null, (f) => f);
  afirmar(texto.split('\n').pop().startsWith('AL 2026-12-06'), `última línea: ${texto.split('\n').pop()}`);
});

caso('WhatsApp: recuadro completo (sin límite de líneas), sin palabras prohibidas; «Más» y «Menos» permitidos', (w) => {
  const A = w.EVE_ANTICIPOS;
  const e = escenario();
  const formatos = [w.formatearMoneda, (kg) => `${Number(kg).toLocaleString('es-MX')} kg`, w.formatearFecha];
  const textos = [
    A.textoWhatsAppEstadoCuenta(A.estadoCuentaProveedor({ ...e, proveedor: 'JUANA', desde: '2026-12-07', hasta: '2026-12-13', hoy: '2026-12-17' }), ...formatos),
    A.textoWhatsAppEstadoCuenta(A.estadoCuentaProveedor({ ...e, proveedor: 'PEDRO', desde: '2026-11-01', hasta: '2026-11-30', hoy: '2026-12-17' }), ...formatos),
    A.textoWhatsAppEstadoCuenta(A.estadoCuentaProveedor({ ...e, proveedor: 'PEDRO', desde: '2026-12-01', hasta: '2026-12-13', hoy: '2026-12-17' }), ...formatos)
  ];
  textos.forEach((t) => {
    afirmar(t.includes('\nENTREGASTE\n') && /\nMenos lo que te pagamos \.\.\.\. /.test(t), `recuadro completo: ${t}`);
    igual(A.contienePalabraProhibida(t), '', `palabra prohibida en: ${t}`);
  });
  afirmar(textos[0].includes('HOY TE DEBEMOS $2,800.00'), `JUANA: ${textos[0]}`);
  afirmar(textos[2].includes('NOS DEBES $3,000.00'), `PEDRO: ${textos[2]}`);
  igual(A.contienePalabraProhibida('Saldo a favor aplicado'), 'saldo a favor', 'detecta palabras prohibidas');
  igual(A.contienePalabraProhibida('Total -$5.00'), 'signo negativo', 'detecta signos negativos');
  igual(A.contienePalabraProhibida('Menos lo que nos debías .... $21,763.00\nMás lo que te debíamos .... $2,800.00'), '', 'Más y Menos permitidos');
});

caso('¿Dónde está el dinero? diciembre: identidad en centavos, anticipos vivos y anticipo final = saldo a favor de CxP', (w) => {
  const A = w.EVE_ANTICIPOS;
  const e = escenario();
  const r = A.dondeEstaElDinero({ ...e, desde: '2026-12-01', hasta: '2026-12-13', hoy: '2026-12-17' });
  igual([r.anticiposInicio, r.dineroEntregado, r.pagoTickets, r.usoAnticipo, r.anticiposFinal], [3000, 159208, 50481, 108727, 3000], 'bloque principal');
  igual([r.cuadra, r.diferencia], [true, 0], 'inicio + entregado − tickets − uso = final');
  igual(r.vivos, [{ proveedor: 'PEDRO', pendiente: 3000, fechaMasAntigua: '2026-11-15', dias: 28 }], 'anticipos vivos');
  const saldoCxP = e.proveedores.reduce((s, p) => s + p.saldoAFavor.filter((m) => !m.revertido).reduce((t, m) => t + Math.round(m.monto * 100), 0), 0) / 100;
  igual(r.anticiposFinal, saldoCxP, 'anticipos al final = suma de saldos a favor de CxP');
  igual(r.porProveedor.find((p) => p.proveedor === 'JUANA').dineroEntregado, 159208, 'Dinero entregado de JUANA');
});

caso('Anticipo vivo más antiguo por PEPS y orden de mayor a menor', (w) => {
  const e = { recibos: [], pagos: [], proveedores: [
    { nombre: 'ANA', saldoAFavor: [{ fecha: '2026-11-01', monto: 1000 }, { fecha: '2026-11-10', monto: 4000 }, { fecha: '2026-11-20', monto: -1500 }] },
    { nombre: 'BETO', saldoAFavor: [{ fecha: '2026-12-01', monto: 9000 }] }
  ] };
  const r = w.EVE_ANTICIPOS.dondeEstaElDinero({ ...e, desde: '2026-12-01', hasta: '2026-12-31', hoy: '2026-12-17' });
  igual(r.vivos.map((v) => [v.proveedor, v.pendiente, v.fechaMasAntigua, v.dias]), [['BETO', 9000, '2026-12-01', 16], ['ANA', 3500, '2026-11-10', 37]], 'vivos');
  igual(r.otrosAnticipos, 9000, 'anticipo sin recibo del periodo');
  igual(r.cuadra, true, 'identidad con otros anticipos');
});

caso('Comparación con Flujo (sin IVA) + IVA de los pagos = Dinero entregado', (w) => {
  const A = w.EVE_ANTICIPOS;
  const pagos = [
    { proveedor: 'ANA', pagado: 1160, iva: 160, fecha: '2026-12-02', grupoPagoId: 'g1' },
    { proveedor: 'ANA', pagado: 500, fecha: '2026-12-02', origen: 'anticipo', grupoPagoId: 'g1' },
    { proveedor: 'ANA', pagado: 999, iva: 9, fecha: '2026-12-03', revertido: true }
  ];
  igual(A.ivaPagosPeriodo(pagos, '2026-12-01', '2026-12-31'), 160, 'IVA del periodo');
  igual(A.compararConFlujo(1660, 1500, 160), { dineroEntregado: 1660, salidasFlujo: 1500, ivaPagos: 160, flujoConIva: 1660, diferencia: 0, cuadra: true }, 'cuadra');
  igual(A.compararConFlujo(1660, 1499.99, 160).diferencia, 0.01, 'un centavo de diferencia');
});

caso('Pagos sueltos (sin grupoPagoId) solo con incluirPagosSueltos; el listado de la Fase 1 no cambia', (w) => {
  const A = w.EVE_ANTICIPOS;
  const pagos = [{ id: 'x', proveedor: 'ANA', ticket: '1', pagado: 700, fecha: '2026-12-02' }];
  igual(A.calcularAnticiposProveedor({ recibos: [], pagos, proveedores: [] }).recibos.length, 0, 'sin la opción');
  const r = A.calcularAnticiposProveedor({ recibos: [], pagos, proveedores: [], incluirPagosSueltos: true });
  igual(r.recibos.map((x) => [x.origen, x.dineroEntregado, x.pagoTickets]), [['pago_suelto', 700, 700]], 'con la opción');
});

caso('dineroEntregado guardado en recibos_pago: se compara con Pago tickets + Quedó de anticipo', (w) => {
  const A = w.EVE_ANTICIPOS;
  const base = { proveedor: 'ANA', fecha: '2026-12-02', tickets: [{ monto: 100 }], totalPago: 100, anticipo: 50 };
  const ok = A.calcularAnticiposProveedor({ recibos: [{ ...base, id: 'a', grupoPagoId: 'g', dineroEntregado: 150 }] }).recibos[0];
  igual([ok.dineroEntregado, ok.dineroEntregadoGuardado, ok.cuadraDineroGuardado], [150, 150, true], 'guardado igual');
  const mal = A.calcularAnticiposProveedor({ recibos: [{ ...base, id: 'b', grupoPagoId: 'h', dineroEntregado: 149.99 }] }).recibos[0];
  igual(mal.cuadraDineroGuardado, false, 'guardado distinto');
  const viejo = A.calcularAnticiposProveedor({ recibos: [{ ...base, id: 'c', grupoPagoId: 'i' }] }).recibos[0];
  igual([viejo.dineroEntregado, viejo.dineroEntregadoGuardado, viejo.cuadraDineroGuardado], [150, null, true], 'recibo viejo: se deriva');
});

caso('Periodos: semana de lunes a domingo, semana pasada, meses y personalizado', (w) => {
  const A = w.EVE_ANTICIPOS;
  igual(A.rangoPeriodo('semana', '2026-12-13'), { desde: '2026-12-07', hasta: '2026-12-13' }, 'domingo 13/12');
  igual(A.rangoPeriodo('semana', '2026-12-14'), { desde: '2026-12-14', hasta: '2026-12-20' }, 'lunes 14/12');
  igual(A.rangoPeriodo('semana_pasada', '2026-12-17'), { desde: '2026-12-07', hasta: '2026-12-13' }, 'semana pasada');
  igual(A.rangoPeriodo('mes', '2026-12-17'), { desde: '2026-12-01', hasta: '2026-12-31' }, 'este mes');
  igual(A.rangoPeriodo('mes_pasado', '2026-01-05'), { desde: '2025-12-01', hasta: '2025-12-31' }, 'mes pasado en enero');
  igual(A.rangoPeriodo('personalizado', '2026-12-17', '01/12/2026', '2026-12-13'), { desde: '2026-12-01', hasta: '2026-12-13' }, 'personalizado');
  // Igual que obtenerRangoSemana de utils.js
  ['2026-12-07', '2026-12-10', '2026-12-13', '2027-01-01'].forEach((f) => {
    const u = w.obtenerRangoSemana(f);
    igual(A.rangoPeriodo('semana', f), { desde: u.inicio, hasta: u.fin }, `semana de ${f} igual a utils.js`);
  });
});

// Otras pruebas reutilizan el escenario (scripts/verificar-estado-cuenta-sencillo.js, verificar-donde-esta-dinero.js).
module.exports = { escenario };
if (require.main === module) {
let fallas = 0;
for (const { nombre, fn } of casos) {
  try {
    fn(crearContexto());
    console.log(`OK   ${nombre}`);
  } catch (error) {
    fallas += 1;
    console.log(`FALLA ${nombre}\n      ${error.message}`);
  }
}
console.log(`\n${casos.length - fallas}/${casos.length} casos correctos`);
if (fallas > 0) process.exitCode = 1;
}
