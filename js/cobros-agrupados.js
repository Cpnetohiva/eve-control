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

const texto = (valor) => (valor == null ? '' : String(valor)).trim();

function normalizarClienteCobro(nombre) {
  return typeof window.normalizarCliente === 'function' ? window.normalizarCliente(nombre) : texto(nombre).toUpperCase();
}

// 'Efectivo' | 'Transferencia' | 'Cheque' | texto libre. `referencia` guarda la forma de pago elegida en el modal de CxC.
function formaPagoCobro(cobro) {
  const valor = texto(cobro && (cobro.formaPago || cobro.referencia));
  const minus = valor.toLowerCase();
  if (minus.startsWith('efectivo')) return 'Efectivo';
  if (minus.startsWith('transfer')) return 'Transferencia';
  if (minus.startsWith('cheque')) return 'Cheque';
  return valor || 'Sin forma de pago';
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
  mapaClavesCobros
};

})();
