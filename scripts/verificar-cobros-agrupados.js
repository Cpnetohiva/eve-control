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

caso('HUEVO SAN JUAN 10/12/2026 cheque: un solo cobro de 396,000.00 con 2 folios aunque MP RECYCLING quedó en medio', () => {
  const w = crearContexto();
  const grupos = w.EVE_COBROS_AGRUPADOS.construirCobrosAgrupados(DICIEMBRE);
  const huevo = grupos.filter((g) => g.cliente === 'HUEVO SAN JUAN');
  igual(huevo.length, 1, 'un renglón');
  igual([huevo[0].fecha, huevo[0].formaPago, huevo[0].dineroRecibido, huevo[0].pagoFolios, huevo[0].quedoAFavor], ['2026-12-10', 'Cheque', 396000, 396000, 0], 'cifras');
  igual(huevo[0].folios.map((f) => [f.folio, f.material, f.kg, f.importe]), [['V-2026-087', 'PEAD', 1000, 303222], ['V-2026-093', 'PEAD', 1000, 92778]], 'folios ordenados por folio');
  igual(grupos.length, 3, 'tres cobros en total (HUEVO, MP, ENVASES)');
});

caso('ENVASES PLASTICOS 11/12/2026 transferencia: V-2026-092 65,940.00 + V-2026-090 67,620.00 = 133,560.00 con su referencia', () => {
  const w = crearContexto();
  const env = w.EVE_COBROS_AGRUPADOS.construirCobrosAgrupados(DICIEMBRE).find((g) => g.cliente === 'ENVASES PLASTICOS');
  igual([env.dineroRecibido, env.formaPago, env.referencia, env.folios.length], [133560, 'Transferencia', 'SPEI 123', 2], 'cobro');
  igual(env.folios.map((f) => [f.folio, f.importe]), [['V-2026-090', 67620], ['V-2026-092', 65940]], 'folios ordenados por folio');
});

caso('cobro con sobrante: Quedó a favor del cliente y Pago folios + Quedó a favor = Dinero recibido (centavos)', () => {
  const w = crearContexto();
  const datos = [
    cobro('s1', { cliente: 'ACME', folio: 'V-1', pagado: 1000.10, grupoPagoId: 'g-s' }),
    cobro('s2', { cliente: 'ACME', folio: 'V-2', pagado: 2000.20, grupoPagoId: 'g-s' }),
    cobro('s3', { cliente: 'ACME', folio: '', cxcId: '', material: '', cantidad: 0, pagado: 499.70, origen: 'anticipo', grupoPagoId: 'g-s' })
  ];
  const [g] = w.EVE_COBROS_AGRUPADOS.construirCobrosAgrupados(datos);
  igual([g.dineroRecibido, g.pagoFolios, g.quedoAFavor, g.folios.length], [3500, 3000.3, 499.7, 2], 'cifras');
  igual(g.centavos.folios + g.centavos.aFavor, g.centavos.recibido, 'identidad en centavos');
  const t = w.EVE_COBROS_AGRUPADOS.totalesCobros([g], []);
  igual([t.cuadra, t.dineroRecibido], [true, 3500], 'totales cuadran');
});

caso('uso de saldo a favor: va aparte, con su etiqueta, y nunca suma a Dinero recibido', () => {
  const w = crearContexto();
  const cuentas = [
    { id: 'c1', cliente: 'ACME', folio: 'V-9', material: 'PET', cantidad: 500, unidad: 'KG', abonos: [
      { monto: 700, fecha: '2026-12-12', referencia: 'Saldo a favor aplicado', fechaRegistro: '2026-12-12T10:00:00.000Z', grupoPagoId: 'u1', abonoId: 'a1' },
      { monto: 100, fecha: '2026-12-12', referencia: 'Efectivo', fechaRegistro: '2026-12-12T10:00:00.000Z', grupoPagoId: 'g-x', abonoId: 'a2' }
    ] },
    { id: 'c2', cliente: 'ACME', folio: 'V-10', material: 'PET', cantidad: 100, unidad: 'KG', abonos: [
      { monto: 300, fecha: '2026-12-12', referencia: 'Saldo a favor aplicado', fechaRegistro: '2026-12-12T10:00:05.000Z', grupoPagoId: 'u2', abonoId: 'a3' }
    ] }
  ];
  const A = w.EVE_COBROS_AGRUPADOS;
  const usos = A.construirUsosSaldoAFavor(cuentas);
  igual(usos.map((u) => [u.cliente, u.monto, u.etiqueta, u.folios.map((f) => f.folio)]), [['ACME', 1000, 'Uso de saldo a favor (sin dinero nuevo)', ['V-9', 'V-10']]], 'un uso con 2 folios');
  const grupos = A.construirCobrosAgrupados([cobro('x', { cliente: 'ACME', folio: 'V-9', pagado: 100, grupoPagoId: 'g-x', fecha: '2026-12-12' })]);
  const t = A.totalesCobros(grupos, usos);
  igual([t.dineroRecibido, t.usoSaldoAFavor], [100, 1000], 'el uso no suma a Dinero recibido');
});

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
  const grupos = A.construirCobrosAgrupados(datos);
  const porCliente = (c) => grupos.filter((g) => g.cliente === c).map((g) => g.folios.map((f) => f.folio).sort().join('+')).sort();
  igual(porCliente('VIEJO'), ['F1+F2+F3', 'F4', 'F5', 'F8'], 'grupos de VIEJO');
  igual(porCliente('OTRO'), ['F6+F7'], 'grupo de OTRO');
  afirmar(grupos.every((g) => g.historico), 'marcados como históricos');
  igual(datos.every((d) => d.grupoPagoId === undefined), true, 'no modifica los documentos');
});

caso('cobros revertidos no cuentan (por defecto) y el grupo conserva el resto', () => {
  const w = crearContexto();
  const datos = DICIEMBRE.map((c) => (c.id === 'h1' ? { ...c, revertido: true } : c));
  const huevo = w.EVE_COBROS_AGRUPADOS.construirCobrosAgrupados(datos).find((g) => g.cliente === 'HUEVO SAN JUAN');
  igual([huevo.dineroRecibido, huevo.folios.length], [303222, 1], 'sin el revertido');
});

caso('forma de pago normalizada desde referencia', () => {
  const w = crearContexto();
  const f = w.EVE_COBROS_AGRUPADOS.formaPagoCobro;
  igual([f({ referencia: 'Efectivo' }), f({ referencia: 'transferencia' }), f({ referencia: 'Cheque' }), f({ referencia: '' })], ['Efectivo', 'Transferencia', 'Cheque', 'Sin forma de pago'], 'formas');
});

// Datos reales de diciembre (chat/cobros_diciembre_2026-12-17.md): una venta con varios materiales deja varias partidas con el
// mismo folio. «N folios» cuenta folios distintos; el detalle sigue con una partida por renglón, ordenado por folio.
const PARTIDAS_REALES = [
  cobro('p1', { cliente: 'HUEVO SAN JUAN', folio: 'V-2026-081', pagado: 55392, referencia: 'Cheque', grupoPagoId: 'g-h02', fecha: '2026-12-02', fechaRegistro: '2026-12-02T18:00:00.000Z', material: 'PEAD' }),
  cobro('p2', { cliente: 'HUEVO SAN JUAN', folio: 'V-2026-083', pagado: 360600, referencia: 'Cheque', grupoPagoId: 'g-h02', fecha: '2026-12-02', fechaRegistro: '2026-12-02T18:00:00.000Z', material: 'PEAD' }),
  cobro('p3', { cliente: 'HUEVO SAN JUAN', folio: 'V-2026-087', pagado: 68928, referencia: 'Cheque', grupoPagoId: 'g-h02', fecha: '2026-12-02', fechaRegistro: '2026-12-02T18:00:00.000Z', material: 'PEAD' }),
  cobro('p4', { cliente: 'HUEVO SAN JUAN', folio: 'V-2026-083', pagado: 10080, referencia: 'Cheque', grupoPagoId: 'g-h02', fecha: '2026-12-02', fechaRegistro: '2026-12-02T18:00:00.000Z', material: 'PP' }),
  cobro('q1', { cliente: 'MP RECYCLING', folio: 'V-2026-094', pagado: 34215.10, referencia: 'Efectivo', grupoPagoId: 'g-mp10', fecha: '2026-12-10', fechaRegistro: '2026-12-10T16:00:00.000Z', material: 'PET' }),
  cobro('q2', { cliente: 'MP RECYCLING', folio: 'V-2026-094', pagado: 87346.56, referencia: 'Efectivo', grupoPagoId: 'g-mp10', fecha: '2026-12-10', fechaRegistro: '2026-12-10T16:00:00.000Z', material: 'PEAD' }),
  cobro('r1', { cliente: 'RAFIA Y EMPAQUES', folio: 'V-2026-071', pagado: 5103, referencia: 'Transferencia', grupoPagoId: 'g-raf', fecha: '2026-12-11', fechaRegistro: '2026-12-11T16:00:00.000Z', material: 'RAFIA' }),
  cobro('r2', { cliente: 'RAFIA Y EMPAQUES', folio: 'V-2026-071', pagado: 4347, referencia: 'Transferencia', grupoPagoId: 'g-raf', fecha: '2026-12-11', fechaRegistro: '2026-12-11T16:00:00.000Z', material: 'PP' })
];

caso('folios distintos (datos reales): HUEVO SAN JUAN 02/12 = 3 folios y 495,000.00; MP RECYCLING 10/12 = 1 folio y 121,561.66; RAFIA Y EMPAQUES 11/12 = 1 folio y 9,450.00', () => {
  const w = crearContexto();
  const A = w.EVE_COBROS_AGRUPADOS;
  const grupos = A.construirCobrosAgrupados(PARTIDAS_REALES);
  const de = (cliente) => grupos.find((g) => g.cliente === cliente);
  igual([de('HUEVO SAN JUAN').numFolios, de('HUEVO SAN JUAN').folios.length, de('HUEVO SAN JUAN').dineroRecibido], [3, 4, 495000], 'HUEVO SAN JUAN: 3 folios, 4 partidas');
  igual([de('MP RECYCLING').numFolios, de('MP RECYCLING').folios.length, de('MP RECYCLING').dineroRecibido], [1, 2, 121561.66], 'MP RECYCLING: 1 folio, 2 partidas');
  igual([de('RAFIA Y EMPAQUES').numFolios, de('RAFIA Y EMPAQUES').folios.length, de('RAFIA Y EMPAQUES').dineroRecibido], [1, 2, 9450], 'RAFIA Y EMPAQUES: 1 folio, 2 partidas');
  igual(de('HUEVO SAN JUAN').folios.map((f) => [f.folio, f.material, f.importe]), [['V-2026-081', 'PEAD', 55392], ['V-2026-083', 'PEAD', 360600], ['V-2026-083', 'PP', 10080], ['V-2026-087', 'PEAD', 68928]], 'detalle por partida, ordenado por folio');
  const t = A.totalesCobros(grupos, []);
  igual([t.cobros, t.folios, t.dineroRecibido, t.cuadra], [3, 5, 626011.66, true], 'totales: folios distintos por cobro; montos sin cambio');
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
