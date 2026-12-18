// ===== Cobros agrupados: motor de "un cobro = un renglón" (espejo de los recibos de pago de proveedores) =====
// Funciones puras (sin DOM ni Firestore): las usan Cobros, Flujo de efectivo, las pruebas en vm y tools/diag.
//
// Un COBRO es el dinero que entregó el cliente en una sola operación de CxC > Registrar pago. Hoy cada operación guarda un
// documento en `cobros` por partida de CxC tocada (origen 'cxc_cobro_factura' o 'cxc_cobro_general') y, si sobró, un documento
// origen 'anticipo' (el sobrante que quedó a favor del cliente). Todos comparten `grupoPagoId` (desde el 22/09/2026).
//
// Agrupación (A1):
//  - con grupoPagoId: clave = grupoPagoId (mismo cliente y fecha por construcción);
//  - histórico sin grupoPagoId: mismo cliente + misma fecha + misma forma de pago + registrados con diferencia máxima de
//    VENTANA_HISTORICO_SEG segundos entre sí (cadena ordenada por fechaRegistro). Sin fechaRegistro, el cobro queda solo.
//    No se modifica ningún documento: la clave se calcula al vuelo ('hist_' + id del primer cobro del grupo).
//
// Cifras por cobro (A2), en centavos enteros: Dinero recibido = Pago folios + Quedó a favor del cliente.
// Los usos de saldo a favor (abonos de CxC con referencia 'Saldo a favor aplicado…') NO son dinero nuevo: no crean documentos
// en `cobros`, van en una lista aparte (`usos`) y nunca suman a Dinero recibido.
(function () {

const VENTANA_HISTORICO_SEG = 120;
const PREFIJO_USO_SALDO = 'Saldo a favor aplicado';
const ETIQUETA_USO = 'Uso de saldo a favor (sin dinero nuevo)';

const aCentavos = (valor) => Math.round((Number(valor) || 0) * 100);
const aPesos = (centavos) => centavos / 100;
const texto = (valor) => (valor == null ? '' : String(valor)).trim();

function normalizarClienteCobro(nombre) {
  return typeof window.normalizarCliente === 'function' ? window.normalizarCliente(nombre) : texto(nombre).toUpperCase();
}

// Opción del catálogo (EVE_ANTICIPOS.FORMAS_PAGO), 'Transferencia' (dato viejo) o texto libre. `referencia` guarda la forma de pago
// elegida en el modal de CxC.
function formaPagoCobro(cobro) {
  const valor = cobro && (cobro.formaPago || cobro.referencia);
  // Sin js/config.js cargado (pruebas del motor aisladas) se usa el texto guardado tal cual.
  if (!window.EVE_FORMAS_PAGO) return texto(valor) || 'Sin forma de pago';
  return window.EVE_FORMAS_PAGO.etiquetaFormaPago(valor, 'Sin forma de pago');
}

function msRegistro(registro) {
  const t = Date.parse(texto(registro && registro.fechaRegistro));
  return Number.isFinite(t) ? t : null;
}

// A1. Devuelve { claves: Map(idCobro -> clave), gruposHistoricos: n } para TODOS los cobros recibidos (revertidos incluidos:
// así un grupo conserva su clave aunque se revierta una parte). gruposHistoricos = grupos de 2+ cobros sin grupoPagoId
// formados por la regla de los 120 segundos.
function asignarClavesCobros(cobros) {
  const claves = new Map();
  const sinGrupo = [];
  (cobros || []).forEach((c, indice) => {
    const id = c.id || `idx_${indice}`;
    if (texto(c.grupoPagoId)) claves.set(id, texto(c.grupoPagoId));
    else sinGrupo.push({ c, id, ms: msRegistro(c) });
  });
  const cubetas = new Map();
  sinGrupo.forEach((item) => {
    if (item.ms === null) {
      claves.set(item.id, `hist_${item.id}`);
      return;
    }
    const cubeta = `${normalizarClienteCobro(item.c.cliente)}|${item.c.fecha}|${formaPagoCobro(item.c)}`;
    if (!cubetas.has(cubeta)) cubetas.set(cubeta, []);
    cubetas.get(cubeta).push(item);
  });
  let gruposHistoricos = 0;
  cubetas.forEach((items) => {
    items.sort((a, b) => a.ms - b.ms);
    let actual = [];
    const cerrar = () => {
      if (actual.length === 0) return;
      const clave = `hist_${actual[0].id}`;
      actual.forEach((it) => claves.set(it.id, clave));
      if (actual.length > 1) gruposHistoricos += 1;
      actual = [];
    };
    items.forEach((item) => {
      if (actual.length > 0 && item.ms - actual[actual.length - 1].ms > VENTANA_HISTORICO_SEG * 1000) cerrar();
      actual.push(item);
    });
    cerrar();
  });
  return { claves, gruposHistoricos };
}

// Una venta con varios materiales deja varias partidas (un documento de cobro por partida) con el mismo folio:
// el conteo «N folios» es de folios distintos, no de partidas.
function contarFoliosDistintos(folios) {
  return new Set((folios || []).map((f) => texto(f.folio))).size;
}

// Partidas ordenadas por folio (las del mismo folio quedan juntas); dentro del folio se conserva el orden de registro.
function ordenarPartidasPorFolio(folios) {
  return (folios || []).map((f, i) => ({ f, i }))
    .sort((a, b) => texto(a.f.folio).localeCompare(texto(b.f.folio), 'es', { numeric: true }) || a.i - b.i)
    .map((x) => x.f);
}

function claveDeCobro(cobro, claves, indice) {
  const id = cobro.id || `idx_${indice}`;
  return claves.get(id) || texto(cobro.grupoPagoId) || `hist_${id}`;
}

// A2. Un objeto por cobro (dinero nuevo), del más reciente al más antiguo:
// { clave, grupoPagoId, historico, fecha, fechaRegistro, cliente, formaPago, referencia, dineroRecibido, pagoFolios,
//   quedoAFavor, folios: [{ cobroId, cxcId, folio, material, kg, unidad, importe }], anticipoIds: [], cobroIds: [] }
// opciones.incluirRevertidos (false por defecto): los cobros revertidos no cuentan.
function construirCobrosAgrupados(cobros, opciones) {
  const op = opciones || {};
  const lista = cobros || [];
  const { claves } = asignarClavesCobros(lista);
  const grupos = new Map();
  lista.forEach((c, indice) => {
    if (c.revertido && !op.incluirRevertidos) return;
    const clave = claveDeCobro(c, claves, indice);
    if (!grupos.has(clave)) {
      grupos.set(clave, {
        clave, grupoPagoId: texto(c.grupoPagoId), historico: !texto(c.grupoPagoId), fecha: c.fecha, fechaRegistro: texto(c.fechaRegistro),
        cliente: texto(c.cliente), formaPago: formaPagoCobro(c), referencia: texto(c.referenciaDeposito),
        centRecibido: 0, centFolios: 0, centAFavor: 0, folios: [], anticipoIds: [], cobroIds: []
      });
    }
    const g = grupos.get(clave);
    const cent = aCentavos(c.pagado);
    g.centRecibido += cent;
    g.cobroIds.push(c.id);
    if (!g.referencia && texto(c.referenciaDeposito)) g.referencia = texto(c.referenciaDeposito);
    if (texto(c.fechaRegistro) > g.fechaRegistro) g.fechaRegistro = texto(c.fechaRegistro);
    if (c.origen === 'anticipo') {
      g.centAFavor += cent;
      g.anticipoIds.push(c.id);
    } else {
      g.centFolios += cent;
      g.folios.push({
        cobroId: c.id, cxcId: texto(c.cxcId), folio: texto(c.folio), material: texto(c.material),
        kg: Number(c.cantidad) || 0, unidad: texto(c.unidad), importe: aPesos(cent), centavos: cent
      });
    }
  });
  return Array.from(grupos.values())
    .map((g) => {
      const { centRecibido, centFolios, centAFavor, ...resto } = g;
      resto.folios = ordenarPartidasPorFolio(resto.folios);
      return { ...resto, numFolios: contarFoliosDistintos(resto.folios), dineroRecibido: aPesos(centRecibido), pagoFolios: aPesos(centFolios), quedoAFavor: aPesos(centAFavor), centavos: { recibido: centRecibido, folios: centFolios, aFavor: centAFavor } };
    })
    .sort((a, b) => (a.fecha !== b.fecha ? (a.fecha < b.fecha ? 1 : -1) : (a.fechaRegistro < b.fechaRegistro ? 1 : a.fechaRegistro > b.fechaRegistro ? -1 : 0)));
}

function esAbonoUsoSaldo(abono) {
  return texto(abono && abono.referencia).startsWith(PREFIJO_USO_SALDO);
}

// Usos de saldo a favor (sin dinero nuevo), leídos de los abonos vigentes de CxC. Se agrupan por cliente + fecha + registro
// dentro de la misma ventana de 120 s (una aplicación manual de varios folios sale en un solo renglón).
// [{ clave, fecha, fechaRegistro, cliente, monto, folios: [{ cxcId, folio, material, kg, unidad, importe, grupoPagoId, abonoId }] }]
function construirUsosSaldoAFavor(cuentasPorCobrar) {
  const items = [];
  (cuentasPorCobrar || []).forEach((cuenta) => {
    (cuenta.abonos || []).forEach((abono) => {
      if (!esAbonoUsoSaldo(abono)) return;
      items.push({ cuenta, abono, ms: msRegistro(abono), cliente: normalizarClienteCobro(cuenta.cliente) });
    });
  });
  const cubetas = new Map();
  items.forEach((it) => {
    const k = `${it.cliente}|${it.abono.fecha}`;
    if (!cubetas.has(k)) cubetas.set(k, []);
    cubetas.get(k).push(it);
  });
  const usos = [];
  cubetas.forEach((lista) => {
    lista.sort((a, b) => (a.ms || 0) - (b.ms || 0));
    let actual = [];
    const cerrar = () => {
      if (actual.length === 0) return;
      const cent = actual.reduce((s, it) => s + aCentavos(it.abono.monto), 0);
      usos.push({
        clave: `uso_${texto(actual[0].abono.abonoId) || texto(actual[0].abono.grupoPagoId) || actual[0].cuenta.id}`,
        fecha: actual[0].abono.fecha, fechaRegistro: texto(actual[actual.length - 1].abono.fechaRegistro),
        cliente: texto(actual[0].cuenta.cliente), monto: aPesos(cent), centavos: cent, etiqueta: ETIQUETA_USO,
        folios: ordenarPartidasPorFolio(actual.map((it) => ({
          cxcId: it.cuenta.id, folio: texto(it.cuenta.folio), material: texto(it.cuenta.material), kg: Number(it.cuenta.cantidad) || 0,
          unidad: texto(it.cuenta.unidad), importe: aPesos(aCentavos(it.abono.monto)), grupoPagoId: texto(it.abono.grupoPagoId), abonoId: texto(it.abono.abonoId)
        })))
      });
      usos[usos.length - 1].numFolios = contarFoliosDistintos(usos[usos.length - 1].folios);
      actual = [];
    };
    lista.forEach((it) => {
      const ultimo = actual[actual.length - 1];
      if (ultimo && (it.ms === null || ultimo.ms === null || it.ms - ultimo.ms > VENTANA_HISTORICO_SEG * 1000)) cerrar();
      actual.push(it);
    });
    cerrar();
  });
  return usos.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0));
}

// Totales del periodo (solo dinero nuevo; los usos van aparte). Identidad verificada en centavos.
function totalesCobros(grupos, usos) {
  const t = (grupos || []).reduce((acc, g) => {
    acc.recibido += g.centavos.recibido;
    acc.folios += g.centavos.folios;
    acc.aFavor += g.centavos.aFavor;
    acc.numFolios += contarFoliosDistintos(g.folios);
    return acc;
  }, { recibido: 0, folios: 0, aFavor: 0, numFolios: 0 });
  const usosCent = (usos || []).reduce((s, u) => s + u.centavos, 0);
  return {
    cobros: (grupos || []).length, folios: t.numFolios,
    dineroRecibido: aPesos(t.recibido), pagoFolios: aPesos(t.folios), quedoAFavor: aPesos(t.aFavor),
    usoSaldoAFavor: aPesos(usosCent), cuadra: t.folios + t.aFavor === t.recibido
  };
}

// Mapa idCobro -> clave para Flujo de efectivo (mismo criterio que el listado).
function mapaClavesCobros(cobros) {
  const { claves } = asignarClavesCobros(cobros);
  return claves;
}

window.EVE_COBROS_AGRUPADOS = {
  VENTANA_HISTORICO_SEG,
  ETIQUETA_USO,
  formaPagoCobro,
  asignarClavesCobros,
  mapaClavesCobros,
  construirCobrosAgrupados,
  construirUsosSaldoAFavor,
  esAbonoUsoSaldo,
  totalesCobros,
  contarFoliosDistintos,
  ordenarPartidasPorFolio
};

})();
