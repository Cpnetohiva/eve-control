// Pago general de CxP con sobrante (js/cxp.js, registrarPagoGeneral).
//
// El sobrante se guarda como saldo a favor y ahora también como documento en `pagos` (origen 'anticipo', pagado = sobrante, total 0,
// mismo grupoPagoId que el movimiento de saldo a favor, mismo patrón que pagos.js), para que entre al Flujo de efectivo. Cubre:
// con cuentas pendientes, sin cuentas pendientes (todo el monto es sobrante), pago exacto (sin anticipo), fallo de la escritura en
// pagos (aviso claro, el saldo a favor queda), que el saldo a favor APLICADO a una cuenta nueva NO genere documento en pagos, la
// reversión desde la tabla de saldo a favor (anticipo junto con su movimiento, por grupoPagoId) y la reversión de UN abono de un pago
// en efectivo, que regresa su monto al saldo a favor sin revertir anticipo ni pagos (regla desde 2026-12-18, caso NOYOLA). Un caso
// de extremo a extremo comprueba que lo que escribe registrarPagoGeneral es lo que el Flujo de efectivo (js/flujo.js) cuenta.
//
// Uso: node scripts/verificar-pago-general-sobrante.js   (código de salida 1 si algún caso falla)

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..');
const ARCHIVOS = ['js/config.js', 'js/utils.js', 'js/cxp.js', 'js/flujo.js'];
const leer = (ruta) => fs.readFileSync(path.join(RAIZ, ruta), 'utf8');

function crearContexto({ cuentas = [], fallaAnticipo = false } = {}) {
  const sandbox = {
    console, Intl, Date, Map, Set, Math, Number, String, Array, Object, JSON, Promise, RegExp, Error, setTimeout, clearTimeout,
    document: {},
    navigator: { onLine: true },
    firebase: { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; } }
  };
  sandbox.window = sandbox;
  sandbox.window.EVE = { cuentasPorPagar: cuentas.map((c) => ({ ...c })), registrosPagos: [], proveedores: [], currentUser: { username: 'admin1' } };
  sandbox.window.EVE_MODULES = {};
  vm.createContext(sandbox);
  for (const archivo of ARCHIVOS) vm.runInContext(leer(archivo), sandbox, { filename: archivo });
  const w = sandbox.window;
  const guardados = { pagos: [], cuentas_por_pagar: {}, proveedores: {} };
  let contador = 0;
  w.__guardados = guardados;
  w.__errores = [];
  w.obtenerFechaMexico = () => '2026-10-06';
  w.showError = (m) => w.__errores.push(m);
  w.guardarDato = async (coleccion, doc) => {
    if (coleccion === 'pagos' && fallaAnticipo && doc.origen === 'anticipo') throw new Error('permission-denied');
    const id = `id${++contador}`;
    if (coleccion === 'pagos') guardados.pagos.push({ id, ...doc });
    return id;
  };
  w.actualizarDato = async (coleccion, id, cambios) => {
    if (coleccion === 'pagos') {
      const doc = guardados.pagos.find((p) => p.id === id);
      if (doc) Object.assign(doc, cambios);
    } else {
      guardados[coleccion][id] = { ...(guardados[coleccion][id] || {}), ...cambios };
    }
  };
  w.db = {
    collection: (nombre) => ({ doc: (id) => ({ __c: nombre, id, set: async (datos) => { guardados[nombre][id] = { ...(guardados[nombre][id] || {}), ...datos }; } }) }),
    // Transacción simulada (revertir UNA aplicación de un pago en efectivo): lee la cuenta y el proveedor de memoria + lo guardado.
    runTransaction: async (fn) => {
      const pendientes = [];
      const leerDoc = (ref) => {
        if (ref.__c === 'cuentas_por_pagar') { const c = w.EVE.cuentasPorPagar.find((x) => x.id === ref.id); return c ? { ...c, ...(guardados.cuentas_por_pagar[ref.id] || {}) } : null; }
        if (ref.__c === 'proveedores') { const p = guardados.proveedores[ref.id] || w.EVE.proveedores.find((x) => x.nombre === ref.id); return p ? JSON.parse(JSON.stringify(p)) : null; }
        return null;
      };
      const tx = {
        get: async (ref) => { const d = leerDoc(ref); return { id: ref.id, exists: !!d, data: () => d }; },
        update: (ref, d) => pendientes.push(() => { if (guardados[ref.__c]) guardados[ref.__c][ref.id] = { ...(guardados[ref.__c][ref.id] || {}), ...d }; }),
        set: (ref, d) => pendientes.push(() => { if (guardados[ref.__c]) guardados[ref.__c][ref.id] = { ...d }; })
      };
      const r = await fn(tx);
      pendientes.forEach((p) => p());
      return r;
    }
  };
  return w;
}

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (condicion, mensaje) => { if (!condicion) throw new Error(mensaje); };
const igual = (real, esperado, mensaje) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${mensaje}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);
const rechaza = async (promesa, texto, mensaje) => {
  try { await promesa; } catch (error) { afirmar(error.message.includes(texto), `${mensaje}: el error "${error.message}" no contiene "${texto}"`); return; }
  throw new Error(`${mensaje}: debía rechazar con "${texto}"`);
};

const cuenta = (extra) => ({
  id: 'c1', ticket: '1160', proveedor: 'PROV A', material: 'P.P.', kg: 100, fechaTicket: '2026-10-01', precioEfectivo: 10,
  total: 1000, pagado: 0, saldo: 1000, estado: 'pendiente', iva: 0, abonos: [], ...extra
});
const anticipos = (w) => w.__guardados.pagos.filter((p) => p.origen === 'anticipo');

caso('Con cuentas pendientes: el abono y su pago de ticket de siempre, más el anticipo del sobrante con el mismo grupoPagoId', async () => {
  const w = crearContexto({ cuentas: [cuenta()] });
  const r = await w.EVE_CXP.registrarPagoGeneral('PROV A', 1300, '2026-10-06', 'Efectivo', 'admin1');
  igual([r.actualizaciones.length, r.sobrante], [1, 300], 'resultado');
  const grupo = w.EVE.cuentasPorPagar[0].abonos[0].grupoPagoId;
  afirmar(grupo, 'el abono lleva grupoPagoId');
  const [pagoTicket] = w.__guardados.pagos.filter((p) => p.origen === 'cxp_pago_general');
  igual([pagoTicket.ticket, pagoTicket.pagado, pagoTicket.grupoPagoId], ['1160', 1000, grupo], 'pago del ticket intacto');
  const [anticipo] = anticipos(w);
  igual(anticipos(w).length, 1, 'un solo anticipo');
  igual([anticipo.pagado, anticipo.total, anticipo.ticket, anticipo.proveedor, anticipo.fecha, anticipo.revertido, anticipo.origen, anticipo.grupoPagoId],
    [300, 0, '', 'PROV A', '2026-10-06', false, 'anticipo', grupo], 'documento del anticipo');
  const movimiento = w.EVE.proveedores[0].saldoAFavor[0];
  igual([movimiento.monto, movimiento.grupoPagoId, movimiento.revertido], [300, grupo, false], 'movimiento de saldo a favor con el mismo grupo');
  igual(w.EVE.registrosPagos.filter((p) => p.origen === 'anticipo').map((p) => p.pagado), [300], 'también en memoria (Pagos y Flujo lo ven sin recargar)');
  igual(w.__errores, [], 'sin avisos');
});

caso('Proveedor sin cuentas pendientes: todo el monto es sobrante y también crea su anticipo', async () => {
  const w = crearContexto({ cuentas: [cuenta({ saldo: 0, pagado: 1000, estado: 'liquidado' })] });
  const r = await w.EVE_CXP.registrarPagoGeneral('PROV A', 500, '2026-10-06', 'Transferencia', 'admin1');
  igual([r.actualizaciones.length, r.sobrante], [0, 500], 'todo es sobrante');
  igual(w.__guardados.pagos.map((p) => [p.origen, p.pagado]), [['anticipo', 500]], 'solo el anticipo, sin pagos de ticket');
  igual(w.EVE.proveedores[0].saldoAFavor[0].grupoPagoId, anticipos(w)[0].grupoPagoId, 'mismo grupoPagoId');
});

caso('Pago exacto, sin sobrante: no se crea anticipo ni saldo a favor', async () => {
  const w = crearContexto({ cuentas: [cuenta()] });
  await w.EVE_CXP.registrarPagoGeneral('PROV A', 1000, '2026-10-06', 'Efectivo', 'admin1');
  igual(anticipos(w).length, 0, 'sin anticipo');
  igual(w.EVE.proveedores.length, 0, 'sin saldo a favor');
});

caso('Si falla la escritura en pagos: aviso claro, el saldo a favor queda guardado y el pago no se da por fallido', async () => {
  const w = crearContexto({ cuentas: [cuenta()], fallaAnticipo: true });
  const r = await w.EVE_CXP.registrarPagoGeneral('PROV A', 1300, '2026-10-06', 'Efectivo', 'admin1');
  igual(r.sobrante, 300, 'la función termina con su resultado');
  igual(w.__errores.length, 1, 'un aviso');
  ['$300.00', 'saldo a favor', 'Pagos', 'permission-denied', 'Flujo de efectivo'].forEach((f) => afirmar(w.__errores[0].includes(f), `el aviso debe incluir "${f}": ${w.__errores[0]}`));
  igual(w.EVE.proveedores[0].saldoAFavor[0].monto, 300, 'el saldo a favor sí se guardó');
  igual(anticipos(w).length, 0, 'sin anticipo');
  igual(w.__guardados.pagos.filter((p) => p.origen === 'cxp_pago_general').length, 1, 'el pago del ticket sí se guardó');
});

caso('El saldo a favor aplicado automáticamente a una cuenta nueva NO genera documento en pagos', async () => {
  const w = crearContexto();
  w.guardarDato = async () => { throw new Error('no debe escribir en pagos'); };
  const proveedor = { nombre: 'PROV A', saldoAFavor: [{ monto: 300, fecha: '2026-10-06', revertido: false, grupoPagoId: 'pago_x' }] };
  const aplicada = w.EVE_CXP.aplicarSaldoAFavor(proveedor, { ...cuenta() });
  igual([aplicada.aplicado, aplicada.docCxP.pagado, aplicada.docCxP.abonos.length], [300, 300, 1], 'se aplica como abono');
  const fuente = leer('js/cxp.js');
  const generar = fuente.slice(fuente.indexOf('async function generarYGuardarCxP'), fuente.indexOf('async function generarCxPDesdeAuditoria'));
  afirmar(!generar.includes("'pagos'"), 'generarYGuardarCxP no escribe en pagos');
  const aplicar = fuente.slice(fuente.indexOf('function aplicarSaldoAFavor'), fuente.indexOf('// campo: nombre del campo por el que se agrupa'));
  afirmar(!aplicar.includes('guardarDato') && !aplicar.includes("'pagos'"), 'aplicarSaldoAFavor no escribe en pagos');
});

// Regla vigente desde 2026-12-18 (caso NOYOLA): revertir UNA aplicación de un pago en efectivo regresa su monto al saldo a favor; el
// anticipo y los documentos de pagos del grupo NO se revierten (el dinero sí salió). Deshacer el pago completo es «Revertir» de la operación.
caso('Reversión por abono de un pago en efectivo: el monto regresa al saldo a favor; anticipo y pagos siguen vigentes', async () => {
  const w = crearContexto({ cuentas: [cuenta()] });
  await w.EVE_CXP.registrarPagoGeneral('PROV A', 1300, '2026-10-06', 'Efectivo', 'admin1');
  const abono = w.EVE.cuentasPorPagar[0].abonos[0];
  await w.EVE_CXP.revertirAbono('c1', abono.abonoId, 'error de captura', 'admin1');
  igual(w.__guardados.pagos.map((p) => [p.origen, !!p.revertido]), [['cxp_pago_general', false], ['anticipo', false]], 'pagos vigentes');
  igual(w.EVE.proveedores[0].saldoAFavor.map((m) => [m.monto, !!m.revertido, m.grupoPagoId === abono.grupoPagoId, m.tipo || '']),
    [[300, false, true, ''], [1000, false, true, 'reversion-aplicacion']], 'el anticipo sigue y el abono regresa al saldo a favor');
  igual(w.EVE_CXP.totalSaldoAFavor(w.EVE.proveedores[0].saldoAFavor), 1300, 'saldo a favor = todo el pago');
  igual([w.EVE.cuentasPorPagar[0].saldo, w.EVE.cuentasPorPagar[0].abonos.length], [1000, 0], 'la cuenta vuelve a su saldo');
});

caso('Reversión desde la tabla de saldo a favor: el anticipo se marca revertido junto con el movimiento (por grupoPagoId)', async () => {
  const w = crearContexto({ cuentas: [] });
  await w.EVE_CXP.registrarPagoGeneral('PROV A', 500, '2026-10-06', 'Efectivo', 'admin1');
  const movimiento = w.EVE.proveedores[0].saldoAFavor[0];
  // Misma secuencia que el botón Revertir de la tabla (cxp.js, crearTablaSaldoAFavor).
  await w.EVE_CXP.revertirMovimientoSaldoAFavorSiExiste('PROV A', movimiento.grupoPagoId, 'duplicado', 'admin1');
  await w.EVE_CXP.revertirPagosSiExiste(movimiento.grupoPagoId, null, 'duplicado');
  igual(w.EVE.proveedores[0].saldoAFavor[0].revertido, true, 'movimiento revertido');
  igual(anticipos(w).map((p) => [p.revertido, p.revertidoMotivo]), [[true, 'duplicado']], 'anticipo revertido');
  const fuente = leer('js/cxp.js');
  const tabla = fuente.slice(fuente.indexOf('function crearTablaSaldoAFavor'), fuente.indexOf('function crearTablaSaldoAFavor') + 2600);
  afirmar(tabla.includes('revertirMovimientoSaldoAFavorSiExiste(nombreProveedor, m.grupoPagoId') && tabla.includes('revertirPagosSiExiste(m.grupoPagoId'), 'el botón de la tabla usa esas dos funciones con el grupoPagoId del movimiento');
});

caso('Revertir SOLO el saldo a favor (tabla): el anticipo se revierte y el pago del ticket sigue vigente junto con su abono', async () => {
  const w = crearContexto({ cuentas: [cuenta()] });
  await w.EVE_CXP.registrarPagoGeneral('PROV A', 1300, '2026-10-06', 'Efectivo', 'admin1');
  const movimiento = w.EVE.proveedores[0].saldoAFavor[0];
  // Misma secuencia que el botón Revertir de la tabla (cxp.js, crearTablaSaldoAFavor): ticket null.
  await w.EVE_CXP.revertirMovimientoSaldoAFavorSiExiste('PROV A', movimiento.grupoPagoId, 'duplicado', 'admin1');
  await w.EVE_CXP.revertirPagosSiExiste(movimiento.grupoPagoId, null, 'duplicado');
  igual(w.__guardados.pagos.map((p) => [p.origen, !!p.revertido]), [['cxp_pago_general', false], ['anticipo', true]], 'solo el anticipo queda revertido');
  igual([w.EVE.cuentasPorPagar[0].abonos.length, w.EVE.cuentasPorPagar[0].pagado], [1, 1000], 'el abono de CxP sigue activo');
  igual(w.EVE_FLUJO.construirMovimientosFlujo({ pagos: w.EVE.registrosPagos }).map((m) => [m.concepto, m.salida]), [['Pago a proveedor', 1000]], 'en el flujo sigue la salida del ticket y sale el anticipo');
  const fuente = leer('js/cxp.js');
  const tabla = fuente.slice(fuente.indexOf('function crearTablaSaldoAFavor'), fuente.indexOf('function crearTablaSaldoAFavor') + 2800);
  afirmar(tabla.includes('revertirPagosSiExiste(m.grupoPagoId, null,'), 'la tabla pasa ticket null (solo anticipos)');
});

caso('Revertir un abono con ticket (reversión por abono) sigue marcando el pago de ese ticket; null no marca pagos de tickets', async () => {
  const w = crearContexto({ cuentas: [cuenta(), cuenta({ id: 'c2', ticket: '1170' })] });
  await w.EVE_CXP.registrarPagoGeneral('PROV A', 2300, '2026-10-06', 'Efectivo', 'admin1');
  igual(w.__guardados.pagos.map((p) => p.origen), ['cxp_pago_general', 'cxp_pago_general', 'anticipo'], 'dos pagos de ticket y un anticipo');
  const grupo = w.EVE.cuentasPorPagar[0].abonos[0].grupoPagoId;
  await w.EVE_CXP.revertirPagosSiExiste(grupo, '1160', 'solo ese ticket');
  igual(w.__guardados.pagos.map((p) => [p.ticket, p.origen, !!p.revertido]), [['1160', 'cxp_pago_general', true], ['1170', 'cxp_pago_general', false], ['', 'anticipo', true]], 'el ticket indicado y el anticipo');
});

caso('Fila "Aplicado automáticamente" (monto negativo): la tabla no ofrece revertirla y revertir su abono no toca la colección pagos', async () => {
  const w = crearContexto({ cuentas: [cuenta()] });
  await w.EVE_CXP.registrarPagoGeneral('PROV A', 1000, '2026-10-06', 'Efectivo', 'admin1'); // liquida la cuenta c1, sin sobrante
  await w.EVE_CXP.registrarPagoGeneral('PROV A', 300, '2026-10-06', 'Efectivo', 'admin1'); // sobrante puro: anticipo + saldo a favor
  const pagosAntes = JSON.stringify(w.__guardados.pagos);
  // Misma secuencia que generarYGuardarCxP al crear una cuenta nueva del proveedor con saldo a favor.
  const proveedor = w.EVE.proveedores.find((p) => p.nombre === 'PROV A');
  const aplicada = w.EVE_CXP.aplicarSaldoAFavor(proveedor, { ...cuenta({ id: 'c2', ticket: '1170' }), abonos: [] });
  await w.EVE_CXP.guardarSaldoAFavor('PROV A', { monto: -aplicada.aplicado, fecha: '2026-10-06', motivo: 'Aplicado automáticamente a CxP del ticket 1170', grupoPagoId: aplicada.grupoPagoId });
  w.EVE.cuentasPorPagar.push({ id: 'c2', ...aplicada.docCxP });
  igual(w.EVE_CXP.totalSaldoAFavor(w.EVE.proveedores[0].saldoAFavor), 0, 'el saldo a favor quedó consumido');
  const llamadasAPagos = [];
  const actualizar = w.actualizarDato;
  w.actualizarDato = async (coleccion, id, cambios) => { if (coleccion === 'pagos') llamadasAPagos.push(id); return actualizar(coleccion, id, cambios); };
  await w.EVE_CXP.revertirAbono('c2', aplicada.docCxP.abonos[0].abonoId, 'se aplicó a la cuenta equivocada', 'admin1');
  igual(llamadasAPagos, [], 'no se escribió nada en pagos');
  igual(JSON.stringify(w.__guardados.pagos), pagosAntes, 'los documentos de pagos quedaron idénticos (incluido el anticipo)');
  const negativo = w.EVE.proveedores[0].saldoAFavor.find((m) => m.monto < 0);
  igual(negativo.revertido, true, 'el movimiento negativo se revierte con su abono');
  igual(w.EVE_CXP.totalSaldoAFavor(w.EVE.proveedores[0].saldoAFavor), 300, 'el saldo a favor vuelve a estar disponible');
  const fuente = leer('js/cxp.js');
  const tabla = fuente.slice(fuente.indexOf('function crearTablaSaldoAFavor'), fuente.indexOf('function crearTablaSaldoAFavor') + 2800);
  afirmar(/if \(!m\.revertido && m\.monto > 0 && m\.grupoPagoId/.test(tabla), 'el botón Revertir de la tabla solo existe para movimientos positivos');
});

caso('Con el anticipo ya aplicado a otra cuenta, revertir el abono en efectivo no lo toca: el saldo a favor nunca queda negativo', async () => {
  const w = crearContexto({ cuentas: [cuenta()] });
  await w.EVE_CXP.registrarPagoGeneral('PROV A', 1300, '2026-10-06', 'Efectivo', 'admin1');
  await w.EVE_CXP.guardarSaldoAFavor('PROV A', { monto: -300, fecha: '2026-10-07', motivo: 'Aplicado automáticamente a CxP del ticket 1170', grupoPagoId: 'otro' });
  await w.EVE_CXP.revertirAbono('c1', w.EVE.cuentasPorPagar[0].abonos[0].abonoId, 'x', 'admin1');
  igual(anticipos(w).map((p) => !!p.revertido), [false], 'el anticipo sigue vigente');
  igual(w.EVE_CXP.totalSaldoAFavor(w.EVE.proveedores[0].saldoAFavor), 1000, '300 − 300 + 1,000 regresados');
});

caso('Extremo a extremo con el Flujo de efectivo: el pago completo (ticket + sobrante) sale una vez; revertir una aplicación no lo saca', async () => {
  const w = crearContexto({ cuentas: [cuenta()] });
  await w.EVE_CXP.registrarPagoGeneral('PROV A', 1300, '2026-10-06', 'Efectivo', 'admin1');
  const flujo = () => w.EVE_FLUJO.construirMovimientosFlujo({ pagos: w.EVE.registrosPagos });
  igual(flujo().map((m) => [m.concepto, m.salida]), [['Pago a proveedor', 1000], ['Anticipo a proveedor', 300]], 'salidas del flujo');
  igual(w.EVE_FLUJO.calcularTotalesFlujo(flujo()).salidas, 1300, 'todo el dinero que salió de caja');
  await w.EVE_CXP.revertirAbono('c1', w.EVE.cuentasPorPagar[0].abonos[0].abonoId, 'error', 'admin1');
  // Revertir la aplicación no saca dinero del Flujo (sí salió); el pago completo se deshace con «Revertir» de la operación.
  igual(w.EVE_FLUJO.calcularTotalesFlujo(flujo()).salidas, 1300, 'revertir la aplicación deja el flujo igual');
});

(async () => {
  let fallos = 0;
  for (const { nombre, fn } of casos) {
    try { await fn(); console.log(`ok   ${nombre}`); } catch (error) { fallos++; console.log(`FAIL ${nombre}\n     ${error.message}`); }
  }
  console.log(`\n${casos.length - fallos}/${casos.length} casos correctos`);
  process.exit(fallos ? 1 : 0);
})();
