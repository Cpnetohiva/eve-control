// PDF del recibo de pago con el formato de anticipos (js/cxp.js generarPDFRecibo + js/anticipos-proveedor.js).
//
// Recibos FINALES con fecha >= 01/12/2026: primero DINERO ENTREGADO HOY, luego Pago tickets (N tickets) y Quedó de anticipo, el bloque
// ANTICIPO DEL PROVEEDOR (Traía antes de este pago, + Anticipo de hoy, = Anticipo pendiente por surtir), después la tabla de tickets y
// la firma. Los recibos anteriores y el recibo pendiente (preliminar) conservan el formato anterior (TOTAL / Total entregado).
// jsPDF se sustituye por un Proxy que registra, en orden, los textos y la tabla.
//
// Uso: node scripts/verificar-recibo-pago-pdf-anticipo.js   (código de salida 1 si algún caso falla)

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..');
const ARCHIVOS = ['js/config.js', 'js/utils.js', 'js/anticipos-proveedor.js', 'js/cxp.js'];

function crearContexto() {
  const sandbox = {
    console, Intl, Date, Map, Set, Math, Number, String, Array, Object, JSON, Promise, RegExp, Error, setTimeout, clearTimeout,
    document: { addEventListener() {}, getElementById() { return null; } },
    firebase: { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; } }
  };
  sandbox.window = sandbox;
  sandbox.window.EVE = { registrosDestaraje: [], cuentasPorPagar: [], auditorias: [], registrosPagos: [] };
  sandbox.window.EVE_MODULES = {};
  vm.createContext(sandbox);
  for (const archivo of ARCHIVOS) vm.runInContext(fs.readFileSync(path.join(RAIZ, archivo), 'utf8'), sandbox, { filename: archivo });
  const eventos = [];
  const doc = new Proxy({}, {
    get: (_, nombre) => {
      if (nombre === 'internal') return { pageSize: { getWidth: () => 210 } };
      if (nombre === 'text') return (t) => { eventos.push(String(t)); };
      if (nombre === 'autoTable') return () => { eventos.push('[TABLA]'); };
      if (nombre === 'addImage') return () => { eventos.push('[IMAGEN]'); };
      if (nombre === 'lastAutoTable') return { finalY: 100 };
      return () => {};
    }
  });
  sandbox.window.jspdf = { jsPDF: function () { return doc; } };
  return { w: sandbox.window, eventos };
}

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };

const MOVIMIENTOS_JUANA = [
  { monto: 77046, fecha: '2026-12-01', motivo: 'Anticipo en recibo', grupoPagoId: 'g-0112', revertido: false },
  { monto: -40000, fecha: '2026-12-03', motivo: 'Aplicado automáticamente a CxP del ticket 5001', grupoPagoId: 'a2', revertido: false },
  { monto: -30000, fecha: '2026-12-05', motivo: 'Aplicado manualmente a CxP del ticket 5002', grupoPagoId: 'a3', revertido: false },
  { monto: 31681, fecha: '2026-12-09', motivo: 'Anticipo en recibo', grupoPagoId: 'g-0912', revertido: false }
];
const RECIBO_0912 = {
  proveedor: 'JUANA', grupoPagoId: 'g-0912', fecha: '2026-12-09', formaPago: 'efectivo', firmaBase64: 'data:image/png;base64,AAAA',
  tickets: [
    { ticket: '5101', material: 'PET', kg: 554.6, precio: 15, monto: 8319, saldo: 0 },
    { ticket: '5102', material: 'PET', kg: 666.67, precio: 15, monto: 10000, saldo: 0 }
  ],
  totalPago: 18319, anticipo: 31681, timestamp: '2026-12-09T22:00:00.000Z'
};
const RECIBO_0112 = {
  proveedor: 'JUANA', grupoPagoId: 'g-0112', fecha: '2026-12-01', formaPago: 'transferencia', referenciaTransferencia: 'SPEI-1',
  tickets: [{ ticket: '4101', material: 'PET', kg: 1000, precio: 22.954, monto: 22954, saldo: 0 }],
  totalPago: 22954, anticipo: 77046, timestamp: '2026-12-01T22:00:00.000Z'
};

// Comprueba que `esperados` aparecen en `eventos` en ese orden (no necesariamente contiguos).
function enOrden(eventos, esperados, mensaje) {
  let desde = 0;
  for (const e of esperados) {
    const i = eventos.indexOf(e, desde);
    afirmar(i !== -1, `${mensaje}: falta "${e}" (después de la posición ${desde}) en ${JSON.stringify(eventos)}`);
    desde = i + 1;
  }
}

caso('Recibo 09/12/2026 de JUANA: DINERO ENTREGADO HOY 50,000.00, desglose, anticipo antes/hoy/pendiente, tabla y firma, en ese orden', () => {
  const { w, eventos } = crearContexto();
  w.EVE.proveedores = [{ nombre: 'JUANA', saldoAFavor: MOVIMIENTOS_JUANA }];
  w.EVE_CXP.generarPDFRecibo(RECIBO_0912, true);
  enOrden(eventos, [
    'RECIBO DE PAGO', 'Proveedor: JUANA',
    'DINERO ENTREGADO HOY', '$50,000.00',
    'Pago tickets (2 tickets)', '$18,319.00',
    'Quedó de anticipo', '$31,681.00',
    'ANTICIPO DEL PROVEEDOR',
    'Traía antes de este pago', '$7,046.00',
    '+ Anticipo de hoy', '$31,681.00',
    '= Anticipo pendiente por surtir', '$38,727.00',
    '[TABLA]', 'Firma:', '[IMAGEN]'
  ], 'orden del recibo');
  afirmar(!eventos.some((t) => t.startsWith('TOTAL:')), 'el formato nuevo no repite el TOTAL anterior');
});

caso('Recibo 01/12/2026 de JUANA (transferencia): 100,000.00 = 22,954.00 + 77,046.00; traía 0.00 y queda 77,046.00', () => {
  const { w, eventos } = crearContexto();
  w.EVE.proveedores = [{ nombre: 'JUANA', saldoAFavor: MOVIMIENTOS_JUANA }];
  w.EVE_CXP.generarPDFRecibo(RECIBO_0112, true);
  enOrden(eventos, ['DINERO ENTREGADO HOY', '$100,000.00', 'Pago tickets (1 ticket)', '$22,954.00', 'Quedó de anticipo', '$77,046.00',
    'Traía antes de este pago', '$0.00', '+ Anticipo de hoy', '$77,046.00', '= Anticipo pendiente por surtir', '$77,046.00',
    '[TABLA]', 'Referencia de transferencia: SPEI-1'], 'orden');
});

caso('Recibo final anterior al 01/12/2026: conserva el formato actual (TOTAL / Anticipo / Total entregado)', () => {
  const { w, eventos } = crearContexto();
  w.EVE.proveedores = [{ nombre: 'JUANA', saldoAFavor: [] }];
  w.EVE_CXP.generarPDFRecibo({ ...RECIBO_0912, fecha: '2026-11-30', timestamp: '2026-11-30T22:00:00.000Z' }, true);
  enOrden(eventos, ['[TABLA]', 'TOTAL: $18,319.00', 'Anticipo / saldo a favor: $31,681.00', 'Total entregado: $50,000.00', 'Firma:'], 'formato anterior');
  afirmar(!eventos.includes('DINERO ENTREGADO HOY'), 'no debe usar el formato nuevo');
});

caso('Recibo pendiente (preliminar) de diciembre: conserva el formato actual', () => {
  const { w, eventos } = crearContexto();
  w.EVE.proveedores = [];
  const pendiente = { proveedor: 'JUANA', fecha: '2026-12-09', formaPago: 'efectivo', totalPago: 18319,
    tickets: [{ ticket: '5101', material: 'PET', kg: 1, precio: 1, saldo: 8319, montoAsignado: 8319 }] };
  w.EVE_CXP.generarPDFRecibo(pendiente);
  afirmar(eventos.includes('RECIBO PENDIENTE DE PAGO') && eventos.includes('TOTAL: $18,319.00'), 'formato anterior');
  afirmar(!eventos.includes('DINERO ENTREGADO HOY'), 'el preliminar no usa el formato nuevo');
});

caso('Sin acceso al saldo a favor (rol sin CxP): no inventa el anticipo que traía', () => {
  const { w, eventos } = crearContexto();
  delete w.EVE.proveedores;
  w.EVE_CXP.generarPDFRecibo(RECIBO_0912, true);
  enOrden(eventos, ['DINERO ENTREGADO HOY', '$50,000.00', 'ANTICIPO DEL PROVEEDOR', 'Anticipo de hoy', '$31,681.00'], 'bloques');
  afirmar(eventos.some((t) => t.startsWith('Saldo de anticipo no disponible')), 'aviso de saldo no disponible');
  afirmar(!eventos.includes('Traía antes de este pago'), 'no muestra un "traía antes" inventado');
});

let fallos = 0;
for (const { nombre, fn } of casos) {
  try { fn(); console.log(`OK   ${nombre}`); } catch (e) { fallos += 1; console.log(`FALLA ${nombre}\n     ${e.message}`); }
}
console.log(fallos ? `\n${fallos} de ${casos.length} fallaron` : `\nTodas las pruebas pasaron (${casos.length})`);
process.exit(fallos ? 1 : 0);
