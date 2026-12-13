(function () {

// Motor común de anticipos a proveedores (Fase 1). ÚNICA fuente de estos cálculos: PDF del recibo de pago, listado de Recibos de
// Pago y (Fase 2) estados de cuenta. No lee ni escribe Firestore: recibe los datos ya cargados.
//
// Vocabulario (palabras exactas de la interfaz):
//   - Dinero entregado  = lo que salió de caja en el recibo = Pago tickets + Quedó de anticipo.
//   - Pago tickets      = lo aplicado a tickets ya recibidos (recibo.totalPago, suma de recibo.tickets[].monto).
//   - Quedó de anticipo = el excedente que pasó a saldo a favor (recibo.anticipo).
//   - Uso de anticipo (sin dinero nuevo) = aplicación de saldo a favor a un ticket (movimiento NEGATIVO en
//     proveedores/{nombre}.saldoAFavor). Nunca suma a Dinero entregado.
//
// Fuentes:
//   - recibos:    colección recibos_pago { proveedor, grupoPagoId, tickets, totalPago, anticipo, fecha, formaPago, timestamp }.
//   - pagos:      colección pagos. Sirve para (a) marcar revertido un recibo cuyos pagos están todos revertidos y (b) incluir los
//                 pagos agrupados por grupoPagoId que no tienen recibo guardado (pago general de CxP), que también son dinero entregado.
//   - proveedores: documentos con saldoAFavor[] { monto (+ anticipo, − aplicación), fecha, motivo, grupoPagoId, revertido }.
//                  El saldo de anticipo es la suma de los movimientos NO revertidos: el mismo criterio que totalSaldoAFavor en CxP.
//
// Orden de los movimientos de anticipo: por fecha y, dentro del día, por posición en el arreglo (se agregan en orden de registro).
// Un recibo sin movimiento propio (sin anticipo) se ubica antes del primer movimiento del mismo día que pertenezca a un recibo
// registrado después (por timestamp); sin esa información, al cierre del día.
//
// Todo se suma en centavos enteros.

const FECHA_FORMATO_NUEVO = '2026-12-01';

const centavos = (valor) => Math.round((Number(valor) || 0) * 100);
const pesos = (c) => c / 100;

function normalizarNombre(nombre) {
  const texto = nombre === undefined || nombre === null ? '' : String(nombre);
  return typeof window.normalizarProveedor === 'function' ? window.normalizarProveedor(texto) : texto.trim().toUpperCase();
}

// AAAA-MM-DD. Acepta ISO con hora, dd/mm/aaaa y Timestamp de Firestore; lo demás queda en '' (anterior a cualquier fecha).
function normalizarFecha(valor) {
  if (!valor) return '';
  if (typeof valor === 'object' && typeof valor.toDate === 'function') return valor.toDate().toISOString().slice(0, 10);
  const texto = String(valor).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(texto)) return texto.slice(0, 10);
  const dmy = texto.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  return '';
}

function ticketDeMotivo(motivo) {
  const m = String(motivo || '').match(/ticket\s+(\S+)/i);
  return m ? m[1] : '';
}

function enRango(fecha, desde, hasta) {
  if (desde && fecha < desde) return false;
  if (hasta && fecha > hasta) return false;
  return true;
}

// Recibos de recibos_pago + pagos agrupados sin recibo guardado. Cada uno: { id, origen, proveedor, fecha, timestamp, grupoPagoId,
// pagoTicketsC, quedoAnticipoC, numTickets, formaPago, revertido, recibo (el documento original si existe) }.
function construirRecibosBase(recibos, pagos) {
  const pagosPorGrupo = new Map();
  (pagos || []).forEach((p) => {
    if (!p || !p.grupoPagoId) return;
    const lista = pagosPorGrupo.get(p.grupoPagoId) || [];
    lista.push(p);
    pagosPorGrupo.set(p.grupoPagoId, lista);
  });
  const gruposConRecibo = new Set();
  const base = [];
  (recibos || []).forEach((r, i) => {
    if (!r) return;
    if (r.grupoPagoId) gruposConRecibo.add(r.grupoPagoId);
    const tickets = Array.isArray(r.tickets) ? r.tickets : [];
    const sumaTickets = tickets.reduce((s, t) => s + centavos(t.monto !== undefined ? t.monto : t.montoAsignado), 0);
    const pagoTicketsC = r.totalPago !== undefined && r.totalPago !== null ? centavos(r.totalPago) : sumaTickets;
    const pagosGrupo = r.grupoPagoId ? (pagosPorGrupo.get(r.grupoPagoId) || []) : [];
    base.push({
      id: r.id || `recibo_${i}`,
      origen: 'recibo',
      proveedor: normalizarNombre(r.proveedor),
      fecha: normalizarFecha(r.fecha),
      timestamp: String(r.timestamp || ''),
      grupoPagoId: r.grupoPagoId || '',
      pagoTicketsC,
      quedoAnticipoC: Math.max(0, centavos(r.anticipo)),
      numTickets: tickets.length,
      formaPago: r.formaPago || '',
      revertido: pagosGrupo.length > 0 && pagosGrupo.every((p) => p.revertido),
      diferenciaTicketsC: pagoTicketsC - sumaTickets,
      recibo: r
    });
  });
  pagosPorGrupo.forEach((lista, grupoPagoId) => {
    if (gruposConRecibo.has(grupoPagoId)) return;
    const activos = lista.filter((p) => !p.revertido);
    if (activos.length === 0) return;
    const anticipos = activos.filter((p) => p.origen === 'anticipo');
    const deTickets = activos.filter((p) => p.origen !== 'anticipo');
    base.push({
      id: `grupo_${grupoPagoId}`,
      origen: 'pago_sin_recibo',
      proveedor: normalizarNombre(activos[0].proveedor),
      fecha: normalizarFecha(activos[0].fecha),
      timestamp: activos.map((p) => String(p.fechaRegistro || '')).sort().pop() || '',
      grupoPagoId,
      pagoTicketsC: deTickets.reduce((s, p) => s + centavos(p.pagado), 0),
      quedoAnticipoC: anticipos.reduce((s, p) => s + centavos(p.pagado), 0),
      numTickets: new Set(deTickets.map((p) => String(p.ticket))).size,
      formaPago: '',
      revertido: false,
      diferenciaTicketsC: 0,
      recibo: null
    });
  });
  return base;
}

// Movimientos de saldo a favor de un proveedor, no revertidos, con fecha normalizada e índice de registro.
function movimientosActivos(proveedorDoc) {
  const lista = proveedorDoc && Array.isArray(proveedorDoc.saldoAFavor) ? proveedorDoc.saldoAFavor : [];
  return lista
    .map((m, indice) => ({ ...m, indice, fechaN: normalizarFecha(m && m.fecha), montoC: centavos(m && m.monto) }))
    .filter((m) => m && !m.revertido && m.montoC !== 0)
    .sort((a, b) => (a.fechaN === b.fechaN ? a.indice - b.indice : (a.fechaN < b.fechaN ? -1 : 1)));
}

function calcularProveedor(nombre, recibosBase, movimientos, desde, hasta) {
  // Saldo acumulado ANTES de cada posición de la línea de tiempo ordenada.
  const saldoAntes = [];
  let acumulado = 0;
  movimientos.forEach((m, i) => { saldoAntes[i] = acumulado; acumulado += m.montoC; });
  const saldoTotal = acumulado;
  const saldoHasta = (fechaLimite, incluyeIgual) => movimientos.reduce((s, m) => (
    (incluyeIgual ? m.fechaN <= fechaLimite : m.fechaN < fechaLimite) ? s + m.montoC : s), 0);

  const posicionPorGrupo = new Map();
  movimientos.forEach((m, i) => {
    if (m.grupoPagoId && m.montoC > 0 && !posicionPorGrupo.has(m.grupoPagoId)) posicionPorGrupo.set(m.grupoPagoId, i);
  });
  const timestampPorGrupo = new Map(recibosBase.filter((r) => r.grupoPagoId).map((r) => [r.grupoPagoId, r.timestamp]));

  const recibos = recibosBase
    .filter((r) => r.proveedor === nombre)
    .map((r) => {
      let antesC;
      let anticipoMovC = 0;
      const pos = r.grupoPagoId ? posicionPorGrupo.get(r.grupoPagoId) : undefined;
      if (pos !== undefined) {
        antesC = saldoAntes[pos];
        anticipoMovC = movimientos[pos].montoC;
      } else {
        // Sin movimiento propio: antes del primer movimiento del mismo día de un recibo registrado después; si no, al cierre del día.
        const siguiente = movimientos.findIndex((m) => m.fechaN === r.fecha && m.grupoPagoId && m.montoC > 0
          && r.timestamp && timestampPorGrupo.has(m.grupoPagoId) && timestampPorGrupo.get(m.grupoPagoId) > r.timestamp);
        antesC = siguiente !== -1 ? saldoAntes[siguiente] : saldoHasta(r.fecha, true);
      }
      return {
        id: r.id,
        origen: r.origen,
        proveedor: nombre,
        fecha: r.fecha,
        timestamp: r.timestamp,
        grupoPagoId: r.grupoPagoId,
        formaPago: r.formaPago,
        numTickets: r.numTickets,
        revertido: r.revertido,
        dineroEntregado: pesos(r.pagoTicketsC + r.quedoAnticipoC),
        pagoTickets: pesos(r.pagoTicketsC),
        quedoAnticipo: pesos(r.quedoAnticipoC),
        anticipoAntes: pesos(antesC),
        anticipoDespues: pesos(antesC + anticipoMovC),
        // El anticipo del recibo y su movimiento en saldo a favor deben ser iguales; si no, se marca para revisión.
        anticipoRegistrado: pesos(anticipoMovC),
        cuadraAnticipo: r.revertido || anticipoMovC === r.quedoAnticipoC,
        diferenciaTickets: pesos(r.diferenciaTicketsC),
        recibo: r.recibo
      };
    })
    .filter((r) => enRango(r.fecha, desde, hasta))
    .sort((a, b) => (a.fecha === b.fecha ? (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0) : (a.fecha < b.fecha ? -1 : 1)));

  const aplicaciones = [];
  const otrosMovimientos = [];
  movimientos.forEach((m, i) => {
    if (!enRango(m.fechaN, desde, hasta)) return;
    const base = {
      proveedor: nombre, fecha: m.fechaN, monto: pesos(Math.abs(m.montoC)), motivo: m.motivo || '', grupoPagoId: m.grupoPagoId || '',
      anticipoAntes: pesos(saldoAntes[i]), anticipoDespues: pesos(saldoAntes[i] + m.montoC)
    };
    if (m.montoC < 0) aplicaciones.push({ ...base, ticket: ticketDeMotivo(m.motivo) });
    else if (!(m.grupoPagoId && posicionPorGrupo.get(m.grupoPagoId) === i && timestampPorGrupo.has(m.grupoPagoId))) {
      otrosMovimientos.push(base); // anticipo positivo sin recibo ni pago agrupado (p. ej. capturado a mano o importado)
    }
  });

  const inicioC = desde ? saldoHasta(desde, false) : 0;
  const finalC = hasta ? saldoHasta(hasta, true) : saldoTotal;
  const vigentes = recibos.filter((r) => !r.revertido);
  const suma = (lista, campo) => pesos(lista.reduce((s, x) => s + centavos(x[campo]), 0));
  return {
    proveedor: nombre,
    anticipoInicio: pesos(inicioC),
    recibos,
    aplicaciones,
    otrosMovimientos,
    anticipoFinal: pesos(finalC),
    // Saldo con TODOS los movimientos activos (lo que muestra CxP como saldo a favor disponible).
    anticipoVigente: pesos(saldoTotal),
    totales: {
      dineroEntregado: suma(vigentes, 'dineroEntregado'),
      pagoTickets: suma(vigentes, 'pagoTickets'),
      quedoAnticipo: suma(vigentes, 'quedoAnticipo'),
      usoAnticipo: suma(aplicaciones, 'monto')
    }
  };
}

// datos: { recibos, pagos, proveedores, proveedor ('' o ausente = todos), desde, hasta } (fechas AAAA-MM-DD, vacías = sin límite).
// Devuelve { desde, hasta, porProveedor: [...], recibos, aplicaciones, otrosMovimientos, anticipoInicio, anticipoFinal, totales }.
// anticipoInicio usa todo el historial hasta el día anterior a `desde`; anticipoFinal, todo hasta `hasta` inclusive.
function calcularAnticiposProveedor(datos) {
  const d = datos || {};
  const desde = normalizarFecha(d.desde);
  const hasta = normalizarFecha(d.hasta);
  const filtro = d.proveedor ? normalizarNombre(d.proveedor) : '';
  const recibosBase = construirRecibosBase(d.recibos, d.pagos);

  const movimientosPorProveedor = new Map();
  (d.proveedores || []).forEach((p) => {
    if (!p) return;
    const nombre = normalizarNombre(p.nombre || p.id);
    const previos = movimientosPorProveedor.get(nombre) || [];
    movimientosPorProveedor.set(nombre, previos.concat(Array.isArray(p.saldoAFavor) ? p.saldoAFavor : []));
  });
  const nombres = new Set([...movimientosPorProveedor.keys(), ...recibosBase.map((r) => r.proveedor)]);
  const porProveedor = Array.from(nombres)
    .filter((n) => n && (!filtro || n === filtro))
    .sort((a, b) => a.localeCompare(b))
    .map((n) => calcularProveedor(n, recibosBase, movimientosActivos({ saldoAFavor: movimientosPorProveedor.get(n) || [] }), desde, hasta))
    .filter((p) => filtro || p.recibos.length > 0 || p.aplicaciones.length > 0 || p.otrosMovimientos.length > 0 || p.anticipoInicio !== 0 || p.anticipoFinal !== 0);

  const ordenar = (lista) => lista.sort((a, b) => (a.fecha === b.fecha ? String(a.timestamp || '').localeCompare(String(b.timestamp || '')) : (a.fecha < b.fecha ? -1 : 1)));
  const sumaC = (lista, campo) => lista.reduce((s, x) => s + centavos(x[campo]), 0);
  const totalesC = (campo) => pesos(porProveedor.reduce((s, p) => s + centavos(p.totales[campo]), 0));
  return {
    desde,
    hasta,
    porProveedor,
    recibos: ordenar(porProveedor.flatMap((p) => p.recibos)),
    aplicaciones: ordenar(porProveedor.flatMap((p) => p.aplicaciones)),
    otrosMovimientos: ordenar(porProveedor.flatMap((p) => p.otrosMovimientos)),
    anticipoInicio: pesos(sumaC(porProveedor, 'anticipoInicio')),
    anticipoFinal: pesos(sumaC(porProveedor, 'anticipoFinal')),
    totales: {
      dineroEntregado: totalesC('dineroEntregado'),
      pagoTickets: totalesC('pagoTickets'),
      quedoAnticipo: totalesC('quedoAnticipo'),
      usoAnticipo: totalesC('usoAnticipo')
    }
  };
}

// Desglose de UN recibo dentro del historial de su proveedor (lo usa el PDF). recibo: documento de recibos_pago (o el que se acaba
// de guardar). Devuelve la fila del motor { dineroEntregado, pagoTickets, quedoAnticipo, anticipoAntes, anticipoDespues, ... }.
function desgloseRecibo(recibo, datos) {
  const d = datos || {};
  const propio = { ...recibo, id: recibo.id || '__recibo__' };
  const otros = (d.recibos || []).filter((r) => r && r !== recibo && !(recibo.id && r.id === recibo.id)
    && !(recibo.grupoPagoId && r.grupoPagoId === recibo.grupoPagoId));
  const fecha = normalizarFecha(recibo.fecha);
  const resultado = calcularAnticiposProveedor({
    recibos: [...otros, propio], pagos: d.pagos, proveedores: d.proveedores, proveedor: recibo.proveedor, desde: fecha, hasta: fecha
  });
  return resultado.recibos.find((r) => r.id === propio.id) || null;
}

function usaFormatoNuevo(recibo) {
  return normalizarFecha(recibo && recibo.fecha) >= FECHA_FORMATO_NUEVO;
}

window.EVE_ANTICIPOS = {
  FECHA_FORMATO_NUEVO,
  calcularAnticiposProveedor,
  desgloseRecibo,
  usaFormatoNuevo,
  normalizarFecha
};

})();
