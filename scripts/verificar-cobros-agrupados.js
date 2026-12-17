// Motor de cobros agrupados (js/cobros-agrupados.js): un cobro = un renglón con Dinero recibido = Pago folios + Quedó a favor del
// cliente (centavos enteros); agrupación por grupoPagoId y, en históricos sin él, por cliente + fecha + forma de pago + 120 s; usos de
// saldo a favor aparte, sin sumar. Corre en vm con el código real de config.js y utils.js.
//
// Uso: node scripts/verificar-cobros-agrupados.js   (código de salida 1 si algo falla)

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..');
const leer = (ruta) => fs.readFileSync(path.join(RAIZ, ruta), 'utf8');

function crearContexto() {
  const window = { EVE_MODULES: {} };
  window.window = window;
  window.EVE = {};
  const ctx = vm.createContext({
    window, console: { log() {}, warn() {}, error() {} }, Intl, Date, Map, Set, Math, Number, String, Array, Object, JSON, Promise, RegExp, Error, setTimeout,
    firebase: { initializeApp() {}, firestore: () => ({ enablePersistence: () => ({ catch() {} }) }) },
    document: { getElementById: () => null, createElement: () => ({}) }
  });
  for (const f of ['config.js', 'utils.js', 'cobros-agrupados.js']) vm.runInContext(leer(`js/${f}`), ctx, { filename: f });
  return window;
}

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const igual = (real, esperado, m) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);

const cobro = (id, extra) => ({ id, cxcId: 'cx' + id, folio: '', cliente: '', material: 'PET', cantidad: 1000, unidad: 'KG', pagado: 0, fecha: '2026-12-10', referencia: 'Efectivo', referenciaDeposito: '', origen: 'cxc_cobro_general', revertido: false, ...extra });

// Diciembre real: HUEVO SAN JUAN 10/12 cheque (2 folios) con MP RECYCLING registrado en medio; ENVASES PLASTICOS 11/12 transferencia.
const DICIEMBRE = [
  cobro('h1', { cliente: 'HUEVO SAN JUAN', folio: 'V-2026-093', pagado: 92778, referencia: 'Cheque', grupoPagoId: 'g-huevo', fechaRegistro: '2026-12-10T17:00:00.000Z', material: 'PEAD' }),
  cobro('m1', { cliente: 'MP RECYCLING', folio: 'V-2026-091', pagado: 50000, referencia: 'Transferencia', grupoPagoId: 'g-mp', fechaRegistro: '2026-12-10T17:00:01.000Z' }),
  cobro('h2', { cliente: 'HUEVO SAN JUAN', folio: 'V-2026-087', pagado: 303222, referencia: 'Cheque', grupoPagoId: 'g-huevo', fechaRegistro: '2026-12-10T17:00:02.000Z', material: 'PEAD' }),
  cobro('e1', { cliente: 'ENVASES PLASTICOS', folio: 'V-2026-092', pagado: 65940, referencia: 'Transferencia', referenciaDeposito: 'SPEI 123', grupoPagoId: 'g-env', fecha: '2026-12-11', fechaRegistro: '2026-12-11T15:00:00.000Z' }),
  cobro('e2', { cliente: 'ENVASES PLASTICOS', folio: 'V-2026-090', pagado: 67620, referencia: 'Transferencia', referenciaDeposito: 'SPEI 123', grupoPagoId: 'g-env', fecha: '2026-12-11', fechaRegistro: '2026-12-11T15:00:00.000Z' })
];

caso('históricos sin grupoPagoId: mismo cliente + fecha + forma + ≤120 s se agrupan; se cuenta cuántos grupos se formaron', () => {
  const w = crearContexto();
  const h = (id, seg, extra) => cobro(id, { cliente: 'VIEJO', folio: 'F' + id, pagado: 100, fechaRegistro: new Date(Date.UTC(2026, 9, 1, 12, 0, seg)).toISOString(), fecha: '2026-10-01', ...extra });
  const datos = [
    h('1', 0), h('2', 90), h('3', 200), // cadena: 0→90→200 (cada salto ≤120 s) = un grupo de 3
    h('4', 400), // 200 s después del anterior: solo
    h('5', 410, { referencia: 'Transferencia' }), // otra forma de pago: solo
    h('6', 0, { cliente: 'OTRO' }), h('7', 30, { cliente: 'OTRO' }), // otro grupo de 2
    cobro('8', { cliente: 'VIEJO', folio: 'F8', pagado: 100, fecha: '2026-10-01' }) // sin fechaRegistro: solo
  ];
  const A = w.EVE_COBROS_AGRUPADOS;
  igual(A.asignarClavesCobros(datos).gruposHistoricos, 2, 'grupos históricos formados');
  const { claves } = A.asignarClavesCobros(datos);
  const grupo = (ids) => new Set(ids.map((id) => claves.get(id))).size;
  igual([grupo(['1', '2', '3']), grupo(['3', '4']), grupo(['4', '5']), grupo(['6', '7']), grupo(['8', '1'])], [1, 2, 2, 1, 2], 'claves por grupo');
  igual(claves.get('1'), 'hist_1', 'clave del grupo = primer cobro');
  igual(datos.every((d) => d.grupoPagoId === undefined), true, 'no modifica los documentos');
});

caso('forma de pago normalizada desde referencia', () => {
  const w = crearContexto();
  const f = w.EVE_COBROS_AGRUPADOS.formaPagoCobro;
  igual([f({ referencia: 'Efectivo' }), f({ referencia: 'transferencia' }), f({ referencia: 'Cheque' }), f({ referencia: '' })], ['Efectivo', 'Transferencia', 'Cheque', 'Sin forma de pago'], 'formas');
});

let fallos = 0;
for (const { nombre, fn } of casos) {
  try {
    fn();
    console.log(`OK   ${nombre}`);
  } catch (error) {
    fallos += 1;
    console.log(`FALLA ${nombre}\n     ${error.message}`);
  }
}
console.log(`\n${casos.length - fallos}/${casos.length} casos correctos`);
process.exit(fallos > 0 ? 1 : 0);
