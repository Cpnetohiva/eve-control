// Reglas de la reversión de operación completa (js/revertir-operacion.js) contra el EMULADOR de Firestore con firestore.rules real.
//
// Casos:
//  recibos_pago
//   - escritura en CxP puede marcar un recibo revertido (los 4 campos de la reversión);
//   - no puede cambiar totalPago, tickets ni anticipo (ni junto con la marca);
//   - no puede quitar revertido (ni ponerlo en false, ni volver a editar uno ya revertido);
//   - sin escritura en CxP (solo Pagos, solo lectura de CxP, sin permisos) no puede hacer update; nadie borra.
//  pagos
//   - escritura en CxP (sin Pagos) puede marcar un pago revertido; no puede cambiar pagado ni desmarcar;
//   - escritura en Pagos sigue pudiendo editar como antes.
//  Transacción completa como la de revertirOperacion: cuentas_por_pagar, pagos, proveedores, recibos_pago e historial_cambios con un
//  usuario que solo escribe en CxP; y la misma transacción falla entera para quien solo lee CxP.
//
// Requisitos (no están en el proyecto para no cargar node_modules): firebase-tools (CLI) para el emulador, Java, y los paquetes
// @firebase/rules-unit-testing y firebase en la carpeta EVE_RULES_TESTING_DIR (npm install @firebase/rules-unit-testing firebase).
// Uso (PowerShell):
//   $env:EVE_RULES_TESTING_DIR = "C:\ruta\con\node_modules"
//   firebase emulators:exec --only firestore --project demo-eve "node scripts/verificar-reglas-reversion.js"
// Sin EVE_RULES_TESTING_DIR o sin emulador, avisa «OMITIDA» y sale con código 0 (la batería sin emulador no falla por esto).

const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const dir = process.env.EVE_RULES_TESTING_DIR;
const hostEmulador = process.env.FIRESTORE_EMULATOR_HOST;
if (!dir || !hostEmulador) {
  console.log('OMITIDA: falta EVE_RULES_TESTING_DIR o el emulador (FIRESTORE_EMULATOR_HOST). Ver el encabezado del archivo.');
  process.exit(0);
}
const req = (m) => require(require.resolve(m, { paths: [dir] }));
const { initializeTestEnvironment, assertSucceeds, assertFails } = req('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, runTransaction, collection } = req('firebase/firestore');

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });

const USUARIOS = {
  cxp: { cxp: 'escritura', pagos: 'lectura' },
  cxpSinPagos: { cxp: 'escritura' },
  pagos: { pagos: 'escritura', cxp: 'lectura' },
  cxpLectura: { cxp: 'lectura', pagos: 'lectura' },
  nada: {}
};
const MARCA = { revertido: true, revertidoMotivo: 'Captura equivocada', revertidoPor: 'prueba', fechaReversion: '2026-12-18T12:00:00.000Z' };
const RECIBO = { proveedor: 'FRANCISCO', grupoPagoId: 'g1', fecha: '2026-12-12', totalPago: 1000, anticipo: 0, tickets: [{ ticket: '2001', monto: 1000 }], formaPago: 'efectivo' };
const PAGO = { proveedor: 'FRANCISCO', ticket: '2001', pagado: 1000, fecha: '2026-12-12', grupoPagoId: 'g1', origen: 'recibo_pendiente' };

let env;
const db = (uid) => env.authenticatedContext(uid).firestore();

async function sembrar() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    for (const [uid, permisos] of Object.entries(USUARIOS)) await setDoc(doc(d, 'users', uid), { permisosResueltos: permisos });
    await setDoc(doc(d, 'recibos_pago', 'r1'), RECIBO);
    await setDoc(doc(d, 'recibos_pago', 'rRev'), { ...RECIBO, ...MARCA });
    await setDoc(doc(d, 'pagos', 'p1'), PAGO);
    await setDoc(doc(d, 'pagos', 'pRev'), { ...PAGO, ...MARCA });
    await setDoc(doc(d, 'cuentas_por_pagar', 'c1'), { proveedor: 'FRANCISCO', ticket: '2001', total: 1000, pagado: 1000, saldo: 0, estado: 'liquidado',
      abonos: [{ monto: 1000, grupoPagoId: 'g1', abonoId: 'a1' }], abonosRevertidos: [] });
    await setDoc(doc(d, 'proveedores', 'FRANCISCO'), { nombre: 'FRANCISCO', saldoAFavor: [{ monto: 50, grupoPagoId: 'g1', revertido: false }] });
  });
}

// recibos_pago
caso('CxP escritura marca un recibo revertido (los 4 campos)', () => assertSucceeds(updateDoc(doc(db('cxp'), 'recibos_pago', 'r1'), MARCA)));
caso('CxP escritura marca un recibo revertido solo con revertido + motivo + fecha (subconjunto)', () =>
  assertSucceeds(updateDoc(doc(db('cxp'), 'recibos_pago', 'r1'), { revertido: true, revertidoMotivo: 'x', fechaReversion: 'f' })));
caso('CxP escritura NO cambia totalPago', () => assertFails(updateDoc(doc(db('cxp'), 'recibos_pago', 'r1'), { totalPago: 1 })));
caso('CxP escritura NO cambia tickets', () => assertFails(updateDoc(doc(db('cxp'), 'recibos_pago', 'r1'), { tickets: [] })));
caso('CxP escritura NO cambia anticipo', () => assertFails(updateDoc(doc(db('cxp'), 'recibos_pago', 'r1'), { anticipo: 500 })));
caso('CxP escritura NO cambia totalPago aunque lo mande junto con la marca', () =>
  assertFails(updateDoc(doc(db('cxp'), 'recibos_pago', 'r1'), { ...MARCA, totalPago: 1 })));
caso('CxP escritura NO marca con revertido: false', () => assertFails(updateDoc(doc(db('cxp'), 'recibos_pago', 'r1'), { ...MARCA, revertido: false })));
caso('CxP escritura NO quita revertido de un recibo revertido', () => assertFails(updateDoc(doc(db('cxp'), 'recibos_pago', 'rRev'), { revertido: false })));
caso('CxP escritura NO reescribe el motivo de un recibo ya revertido', () =>
  assertFails(updateDoc(doc(db('cxp'), 'recibos_pago', 'rRev'), { revertidoMotivo: 'otro' })));
caso('Pagos escritura (sin escritura en CxP) NO hace update de recibos_pago', () => assertFails(updateDoc(doc(db('pagos'), 'recibos_pago', 'r1'), MARCA)));
caso('Solo lectura de CxP NO hace update de recibos_pago', () => assertFails(updateDoc(doc(db('cxpLectura'), 'recibos_pago', 'r1'), MARCA)));
caso('Sin permisos NO hace update de recibos_pago', () => assertFails(updateDoc(doc(db('nada'), 'recibos_pago', 'r1'), MARCA)));
caso('Nadie borra un recibo (CxP escritura)', () => assertFails(deleteDoc(doc(db('cxp'), 'recibos_pago', 'r1'))));
caso('CxP escritura sigue pudiendo crear recibos', () => assertSucceeds(setDoc(doc(db('cxp'), 'recibos_pago', 'nuevo'), RECIBO)));

// pagos
caso('CxP escritura SIN Pagos marca un pago revertido', () => assertSucceeds(updateDoc(doc(db('cxpSinPagos'), 'pagos', 'p1'), MARCA)));
caso('CxP escritura SIN Pagos NO cambia pagado', () => assertFails(updateDoc(doc(db('cxpSinPagos'), 'pagos', 'p1'), { ...MARCA, pagado: 1 })));
caso('CxP escritura SIN Pagos NO desmarca un pago revertido', () => assertFails(updateDoc(doc(db('cxpSinPagos'), 'pagos', 'pRev'), { revertido: false })));
caso('CxP escritura SIN Pagos NO crea ni borra pagos', async () => {
  await assertFails(setDoc(doc(db('cxpSinPagos'), 'pagos', 'otro'), PAGO));
  await assertFails(deleteDoc(doc(db('cxpSinPagos'), 'pagos', 'p1')));
});
caso('Pagos escritura sigue editando pagos como antes', () => assertSucceeds(updateDoc(doc(db('pagos'), 'pagos', 'p1'), { pagado: 900 })));

// Transacción como la de revertirOperacion (lecturas frescas de cuenta, pago, proveedor y recibo; luego las escrituras).
async function transaccion(uid) {
  const d = db(uid);
  return runTransaction(d, async (tx) => {
    const refs = { c: doc(d, 'cuentas_por_pagar', 'c1'), p: doc(d, 'pagos', 'p1'), prov: doc(d, 'proveedores', 'FRANCISCO'), r: doc(d, 'recibos_pago', 'r1') };
    const [c, , prov] = await Promise.all([tx.get(refs.c), tx.get(refs.p), tx.get(refs.prov), tx.get(refs.r)]);
    const cuenta = c.data();
    tx.update(refs.c, { abonos: [], abonosRevertidos: [{ ...cuenta.abonos[0], motivo: 'x', revertidoPor: uid, fechaReversion: 'f' }], pagado: 0, saldo: 1000, estado: 'pendiente' });
    tx.update(refs.p, MARCA);
    tx.update(refs.prov, { saldoAFavor: prov.data().saldoAFavor.map((m) => ({ ...m, ...MARCA })), ultimaActualizacion: 'f' });
    tx.update(refs.r, MARCA);
    tx.set(doc(collection(d, 'historial_cambios')), { coleccion: 'operaciones_pago', registroId: 'g1', accion: 'revertir_operacion', motivo: 'x', usuario: uid, timestamp: 'f' });
  });
}
caso('Transacción completa con escritura en CxP (lectura de Pagos): se confirma', async () => {
  await assertSucceeds(transaccion('cxp'));
  await env.withSecurityRulesDisabled(async (ctx) => {
    const r = (await getDoc(doc(ctx.firestore(), 'recibos_pago', 'r1'))).data();
    if (r.revertido !== true || r.totalPago !== 1000) throw new Error('el recibo no quedó como se esperaba');
  });
});
caso('Transacción completa con solo lectura de CxP: falla entera y no escribe nada', async () => {
  await assertFails(transaccion('cxpLectura'));
  await env.withSecurityRulesDisabled(async (ctx) => {
    const c = (await getDoc(doc(ctx.firestore(), 'cuentas_por_pagar', 'c1'))).data();
    if (c.saldo !== 0 || c.abonos.length !== 1) throw new Error('la cuenta cambió');
  });
});

(async () => {
  const [host, port] = hostEmulador.split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-eve',
    firestore: { rules: fs.readFileSync(path.join(RAIZ, 'firestore.rules'), 'utf8'), host, port: Number(port) }
  });
  let fallas = 0;
  for (const { nombre, fn } of casos) {
    await sembrar();
    try { await fn(); console.log(`OK   ${nombre}`); } catch (e) { fallas += 1; console.log(`FALLA ${nombre}\n      ${String(e.message).split('\n')[0]}`); }
  }
  await env.cleanup();
  console.log(`\n${casos.length - fallas}/${casos.length} casos correctos`);
  process.exit(fallas ? 1 : 0);
})();
