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

// Movimientos de saldo a favor que NO son dinero nuevo ni uso de anticipo, sino una parte de un pago que deja de estar aplicada a un
// ticket y regresa al saldo a favor (o al revés), con el grupoPagoId del pago:
//   - 'ajuste-ticket':        Ajustar ticket (js/ajustar-ticket.js) bajó el total por debajo de lo aplicado; el excedente pasa a anticipo.
//   - 'reversion-aplicacion': se revirtió UN abono de un pago en efectivo (EVE_CXP.revertirAbono); su monto regresa al saldo a favor.
// En el recibo (o pago agrupado) de su grupo: Pago tickets − monto y Quedó de anticipo + monto. El Dinero entregado no cambia.
const TIPOS_AJUSTE_APLICACION = ['ajuste-ticket', 'reversion-aplicacion'];
function esMovimientoAjuste(m) {
  return !!(m && TIPOS_AJUSTE_APLICACION.includes(m.tipo));
}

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
// incluirPagosSueltos: también los pagos SIN grupoPagoId (pagos manuales antiguos o capturados en Pagos), uno por documento, origen
// 'pago_suelto'. Son dinero entregado igual que un recibo; los reportes de Fase 2 los incluyen para cuadrar con Flujo y con CxP.
// Partes revertidas: el recibo es historial y no se toca, pero su dinero descuenta lo que se revirtió del mismo grupoPagoId:
//  - Pago tickets: los pagos de ticket (origen distinto de 'anticipo') marcados revertido.
//  - Quedó de anticipo: los pagos origen 'anticipo' revertidos; si el grupo no tiene registro de anticipo en pagos, los movimientos
//    positivos de saldoAFavor revertidos (proveedores). Nunca se descuenta dos veces ni por debajo de cero.
// Si todo el recibo quedó revertido (todos sus pagos), no cuenta (revertido: true).
function construirRecibosBase(recibos, pagos, incluirPagosSueltos, proveedores) {
  const saldoRevertidoPorGrupo = new Map();
  const ajustePorGrupo = new Map();
  (proveedores || []).forEach((p) => (p && Array.isArray(p.saldoAFavor) ? p.saldoAFavor : []).forEach((m) => {
    if (!m || !m.grupoPagoId) return;
    if (esMovimientoAjuste(m)) {
      if (!m.revertido) ajustePorGrupo.set(m.grupoPagoId, (ajustePorGrupo.get(m.grupoPagoId) || 0) + centavos(m.monto));
      return;
    }
    if (!m.revertido || centavos(m.monto) <= 0) return;
    saldoRevertidoPorGrupo.set(m.grupoPagoId, (saldoRevertidoPorGrupo.get(m.grupoPagoId) || 0) + centavos(m.monto));
  }));
  const pagosPorGrupo = new Map();
  const sueltos = [];
  (pagos || []).forEach((p) => {
    if (p && !p.grupoPagoId && incluirPagosSueltos && !p.revertido) sueltos.push(p);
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
    // dineroEntregado guardado (desde la Fase 2): debe ser exactamente Pago tickets + Quedó de anticipo; los recibos viejos no lo traen.
    const guardadoC = r.dineroEntregado !== undefined && r.dineroEntregado !== null ? centavos(r.dineroEntregado) : null;
    const anticipoReciboC = Math.max(0, centavos(r.anticipo));
    const anticiposGrupo = pagosGrupo.filter((p) => p.origen === 'anticipo');
    const revertidoTicketsC = Math.min(pagoTicketsC, pagosGrupo
      .filter((p) => p.revertido && p.origen !== 'anticipo').reduce((s, p) => s + centavos(p.pagado), 0));
    const revertidoAnticipoC = Math.min(anticipoReciboC, anticiposGrupo.length > 0
      ? anticiposGrupo.filter((p) => p.revertido).reduce((s, p) => s + centavos(p.pagado), 0)
      : (r.grupoPagoId ? (saldoRevertidoPorGrupo.get(r.grupoPagoId) || 0) : 0));
    const ajusteC = r.grupoPagoId ? (ajustePorGrupo.get(r.grupoPagoId) || 0) : 0;
    base.push({
      id: r.id || `recibo_${i}`,
      origen: 'recibo',
      dineroGuardadoC: guardadoC,
      proveedor: normalizarNombre(r.proveedor),
      fecha: normalizarFecha(r.fecha),
      timestamp: String(r.timestamp || ''),
      grupoPagoId: r.grupoPagoId || '',
      pagoTicketsC: pagoTicketsC - revertidoTicketsC - ajusteC,
      quedoAnticipoC: anticipoReciboC - revertidoAnticipoC + ajusteC,
      ajusteAnticipoC: ajusteC,
      revertidoC: revertidoTicketsC + revertidoAnticipoC,
      dineroOriginalC: pagoTicketsC + anticipoReciboC,
      numTickets: tickets.length,
      formaPago: r.formaPago || '',
      // También cuando el propio recibo quedó marcado revertido (reversión de la operación completa: js/revertir-operacion.js).
      revertido: r.revertido === true || (pagosGrupo.length > 0 && pagosGrupo.every((p) => p.revertido)),
      // Contra la suma de tickets del recibo ORIGINAL (lo revertido no es una diferencia de captura).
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
    const ajusteC = ajustePorGrupo.get(grupoPagoId) || 0;
    base.push({
      id: `grupo_${grupoPagoId}`,
      origen: 'pago_sin_recibo',
      proveedor: normalizarNombre(activos[0].proveedor),
      fecha: normalizarFecha(activos[0].fecha),
      timestamp: activos.map((p) => String(p.fechaRegistro || '')).sort().pop() || '',
      grupoPagoId,
      pagoTicketsC: deTickets.reduce((s, p) => s + centavos(p.pagado), 0) - ajusteC,
      quedoAnticipoC: anticipos.reduce((s, p) => s + centavos(p.pagado), 0) + ajusteC,
      ajusteAnticipoC: ajusteC,
      numTickets: new Set(deTickets.map((p) => String(p.ticket))).size,
      formaPago: '',
      revertido: false,
      diferenciaTicketsC: 0,
      recibo: null
    });
  });
  sueltos.forEach((p, i) => {
    const esAnticipo = p.origen === 'anticipo';
    base.push({
      id: `pago_${p.id || i}`,
      origen: 'pago_suelto',
      proveedor: normalizarNombre(p.proveedor),
      fecha: normalizarFecha(p.fecha),
      timestamp: String(p.fechaRegistro || ''),
      grupoPagoId: '',
      pagoTicketsC: esAnticipo ? 0 : centavos(p.pagado),
      quedoAnticipoC: esAnticipo ? centavos(p.pagado) : 0,
      numTickets: esAnticipo || !p.ticket ? 0 : 1,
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
    if (m.grupoPagoId && m.montoC > 0 && !esMovimientoAjuste(m) && !posicionPorGrupo.has(m.grupoPagoId)) posicionPorGrupo.set(m.grupoPagoId, i);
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
        const siguiente = movimientos.findIndex((m) => m.fechaN === r.fecha && m.grupoPagoId && m.montoC > 0 && !esMovimientoAjuste(m)
          && r.timestamp && timestampPorGrupo.has(m.grupoPagoId) && timestampPorGrupo.get(m.grupoPagoId) > r.timestamp);
        antesC = siguiente !== -1 ? saldoAntes[siguiente] : saldoHasta(r.fecha, true);
      }
      // Ajustes de aplicación del grupo (ajuste-ticket / reversion-aplicacion): forman parte de lo que quedó de anticipo.
      anticipoMovC += r.ajusteAnticipoC || 0;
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
        // Lo revertido del recibo (pagos y anticipo del mismo grupoPagoId); ya está descontado de Dinero entregado.
        dineroRevertido: pesos(r.revertidoC || 0),
        pagoTickets: pesos(r.pagoTicketsC),
        quedoAnticipo: pesos(r.quedoAnticipoC),
        anticipoAntes: pesos(antesC),
        anticipoDespues: pesos(antesC + anticipoMovC),
        // El anticipo del recibo y su movimiento en saldo a favor deben ser iguales; si no, se marca para revisión.
        anticipoRegistrado: pesos(anticipoMovC),
        cuadraAnticipo: r.revertido || r.origen === 'pago_suelto' || anticipoMovC === r.quedoAnticipoC,
        diferenciaTickets: pesos(r.diferenciaTicketsC),
        dineroEntregadoGuardado: r.dineroGuardadoC === null || r.dineroGuardadoC === undefined ? null : pesos(r.dineroGuardadoC),
        // dineroEntregado guardado es el del recibo original (antes de cualquier reversión).
        cuadraDineroGuardado: r.dineroGuardadoC === null || r.dineroGuardadoC === undefined
          || r.dineroGuardadoC === (r.dineroOriginalC !== undefined ? r.dineroOriginalC : r.pagoTicketsC + r.quedoAnticipoC),
        recibo: r.recibo
      };
    })
    .filter((r) => enRango(r.fecha, desde, hasta))
    .sort((a, b) => (a.fecha === b.fecha ? (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0) : (a.fecha < b.fecha ? -1 : 1)));

  const aplicaciones = [];
  const otrosMovimientos = [];
  movimientos.forEach((m, i) => {
    if (!enRango(m.fechaN, desde, hasta)) return;
    // Un ajuste de aplicación cuyo grupo tiene recibo o pago agrupado ya está dentro de ese renglón (Pago tickets / Quedó de anticipo).
    if (esMovimientoAjuste(m) && m.grupoPagoId && timestampPorGrupo.has(m.grupoPagoId)) return;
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
  const recibosBase = construirRecibosBase(d.recibos, d.pagos, !!d.incluirPagosSueltos, d.proveedores);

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

// Tabla de tickets de UN recibo (PDF): conserva el monto asignado histórico de cada ticket y agrega un renglón por cada parte del grupo
// que cambió después: movimientos 'ajuste-ticket' / 'reversion-aplicacion' vigentes (−monto: uno negativo se tomó del anticipo y suma
// al ticket; uno positivo regresó al anticipo y resta) y pagos de ticket del grupo marcados revertido. La suma debe ser igual a Pago
// tickets del encabezado (desgloseRecibo); si no cuadra, cuadra = false y el recibo muestra un aviso (no se oculta la diferencia).
// datos: { proveedores, pagos, recibos, cuentas (CxP, para material y precio vigentes del ticket ajustado) }.
function tablaTicketsRecibo(recibo, datos) {
  const d = datos || {};
  const num = (c) => (Math.abs(c) / 100).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const tickets = (Array.isArray(recibo && recibo.tickets) ? recibo.tickets : []).filter(Boolean).map((tk) => ({
    ticket: tk.ticket, material: tk.material || '', kg: tk.kg, precio: tk.precio,
    montoC: centavos(tk.montoAsignado !== undefined ? tk.montoAsignado : tk.monto), saldo: tk.saldo, original: tk
  }));
  const g = recibo && recibo.grupoPagoId;
  const proveedor = normalizarNombre(recibo && recibo.proveedor);
  const ajustes = [];
  if (g) {
    (d.proveedores || []).filter((p) => p && normalizarNombre(p.nombre || p.id) === proveedor).forEach((p) => {
      (Array.isArray(p.saldoAFavor) ? p.saldoAFavor : []).forEach((m) => {
        if (!m || m.revertido || m.grupoPagoId !== g || !esMovimientoAjuste(m)) return;
        const montoC = -centavos(m.monto);
        if (montoC === 0) return;
        const ticket = String(m.ticket || ticketDeMotivo(m.motivo) || '');
        const cuenta = (d.cuentas || []).find((c) => c && String(c.ticket) === ticket && normalizarNombre(c.proveedor) === proveedor
          && (!m.material || String(c.material || '').toUpperCase() === String(m.material).toUpperCase()));
        const material = m.material || (cuenta && cuenta.material) || '';
        const precioNum = Number(m.precioKg !== undefined ? m.precioKg : (cuenta && cuenta.precioEfectivo));
        const detalle = material ? ` (${material}${Number.isFinite(precioNum) && precioNum > 0 ? ` a ${window.formatearPrecio(precioNum)}` : ''})` : '';
        const nombre = m.tipo === 'reversion-aplicacion' ? 'Reversión de aplicación ticket' : 'Ajuste ticket';
        ajustes.push({
          tipo: m.tipo, ticket, material, precio: Number.isFinite(precioNum) ? precioNum : null, montoC, fecha: normalizarFecha(m.fecha),
          texto: `${nombre} ${ticket}${detalle}: ${montoC > 0 ? '+' : '−'}${num(montoC)}, ${montoC > 0 ? 'tomado del anticipo' : 'regresado al anticipo'}`
        });
      });
    });
    (d.pagos || []).forEach((p) => {
      if (!p || p.grupoPagoId !== g || !p.revertido || p.origen === 'anticipo') return;
      const montoC = -centavos(p.pagado);
      if (montoC === 0) return;
      ajustes.push({ tipo: 'pago-revertido', ticket: String(p.ticket || ''), material: p.material || '', precio: null, montoC, fecha: normalizarFecha(p.fechaReversion),
        texto: `Pago revertido ticket ${p.ticket || ''}: −${num(montoC)}` });
    });
  }
  const sumaC = tickets.reduce((s, x) => s + x.montoC, 0) + ajustes.reduce((s, x) => s + x.montoC, 0);
  const fila = recibo ? desgloseRecibo(recibo, d) : null;
  const pagoTicketsC = fila ? centavos(fila.pagoTickets) : tickets.reduce((s, x) => s + x.montoC, 0);
  return {
    tickets, ajustes, suma: pesos(sumaC), pagoTickets: pesos(pagoTicketsC), cuadra: sumaC === pagoTicketsC, diferencia: pesos(sumaC - pagoTicketsC)
  };
}

function usaFormatoNuevo(recibo) {
  return normalizarFecha(recibo && recibo.fecha) >= FECHA_FORMATO_NUEVO;
}

// ── Fase 2: periodos, estado de cuenta sencillo y «¿Dónde está el dinero?» ────────────────────────────────────────────────────
// Todo lo que sigue usa calcularAnticiposProveedor; no hay otra fórmula de dinero entregado, pago tickets, anticipo ni uso de anticipo.
// Este archivo no depende de utils.js (lo incluye también el Dashboard Ejecutivo de socios), así que el periodo se calcula aquí.

const PERIODOS = [
  { valor: 'semana', etiqueta: 'Esta semana' },
  { valor: 'semana_pasada', etiqueta: 'Semana pasada' },
  { valor: 'mes', etiqueta: 'Este mes' },
  { valor: 'mes_pasado', etiqueta: 'Mes pasado' },
  { valor: 'personalizado', etiqueta: 'Personalizado' }
];

function sumarDias(fechaISO, dias) {
  const f = new Date(`${fechaISO}T12:00:00Z`);
  f.setUTCDate(f.getUTCDate() + dias);
  return f.toISOString().slice(0, 10);
}

function diasEntre(desde, hasta) {
  return Math.round((Date.parse(`${hasta}T12:00:00Z`) - Date.parse(`${desde}T12:00:00Z`)) / 86400000);
}

function hoyMexico() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

// { desde, hasta } (AAAA-MM-DD). Semana de lunes a domingo (igual que obtenerRangoSemana de utils.js). Personalizado: las fechas dadas.
function rangoPeriodo(periodo, hoy, desde, hasta) {
  const fechaHoy = normalizarFecha(hoy) || hoyMexico();
  const lunes = (fecha) => {
    const dia = new Date(`${fecha}T12:00:00Z`).getUTCDay(); // 0 = domingo
    return sumarDias(fecha, -((dia + 6) % 7));
  };
  const mes = (anio, m) => ({
    desde: new Date(Date.UTC(anio, m, 1)).toISOString().slice(0, 10),
    hasta: new Date(Date.UTC(anio, m + 1, 0)).toISOString().slice(0, 10)
  });
  const [anio, numMes] = fechaHoy.split('-').map(Number);
  switch (periodo) {
    case 'semana': { const l = lunes(fechaHoy); return { desde: l, hasta: sumarDias(l, 6) }; }
    case 'semana_pasada': { const l = sumarDias(lunes(fechaHoy), -7); return { desde: l, hasta: sumarDias(l, 6) }; }
    case 'mes': return mes(anio, numMes - 1);
    case 'mes_pasado': return mes(anio, numMes - 2);
    default: return { desde: normalizarFecha(desde), hasta: normalizarFecha(hasta) };
  }
}

function esCuentaSaldoInicial(c) {
  if (typeof window.esCuentaSaldoInicial === 'function') return window.esCuentaSaldoInicial(c);
  return !!(c && (c.tipo === 'saldo_inicial' || (c.aprobacion && c.aprobacion.tipo === 'saldo_inicial')));
}

// Estado de cuenta SENCILLO de un proveedor. Solo dos tipos de movimiento:
//   - entrega: ticket, material, kg y precio por kg, por el importe COMPLETO del ticket (cuentas_por_pagar.total; una cuenta de saldo inicial es «Saldo anterior»);
//   - pago:    «Te pagamos» / «Te adelantamos» por el Dinero entregado de cada recibo del motor (incluye pagos generales y pagos sueltos).
// Los usos de anticipo NO son movimientos (no hay dinero nuevo). Saldo = entregas − dinero entregado: positivo = te debemos, negativo = nos debes.
// datos: { cuentasPorPagar, recibos, pagos, proveedores, proveedor, desde, hasta, hoy }.
// Cuadre: el saldo con TODO el historial debe ser exactamente saldo de CxP del proveedor − su anticipo vigente (en centavos).
function estadoCuentaProveedor(datos) {
  const d = datos || {};
  const nombre = normalizarNombre(d.proveedor);
  const desde = normalizarFecha(d.desde);
  const hasta = normalizarFecha(d.hasta);
  const hoy = normalizarFecha(d.hoy) || hoyMexico();
  const cuentas = (d.cuentasPorPagar || []).filter((c) => c && normalizarNombre(c.proveedor) === nombre);
  const anticipos = calcularAnticiposProveedor({
    recibos: d.recibos, pagos: d.pagos, proveedores: d.proveedores, proveedor: nombre, incluirPagosSueltos: true
  });
  const delProveedor = anticipos.porProveedor[0] || { anticipoVigente: 0 };

  const movimientos = [
    ...cuentas.map((c) => {
      const saldoInicial = esCuentaSaldoInicial(c);
      const kg = saldoInicial ? 0 : (Number(c.kg) || 0);
      const importeC = centavos(c.total);
      // Precio por kg: el del ticket (precioEfectivo de la CxP). Si el ticket no lo tiene guardado se calcula importe ÷ kg y se marca.
      const precioGuardado = Number(c.precioEfectivo);
      const tienePrecio = Number.isFinite(precioGuardado) && precioGuardado > 0;
      return {
        tipo: 'entrega', fecha: normalizarFecha(c.fechaTicket || c.fecha), orden: 0, clave: String(c.ticket || ''),
        etiqueta: saldoInicial ? 'Saldo anterior' : 'Entrega', saldoInicial,
        ticket: c.ticket || '', material: String(c.material || '').trim(), kg,
        precio: saldoInicial ? 0 : (tienePrecio ? precioGuardado : (kg > 0 ? Math.round(importeC / kg) / 100 : 0)),
        precioCalculado: !saldoInicial && !tienePrecio,
        importeC
      };
    }),
    ...anticipos.recibos.filter((r) => !r.revertido && centavos(r.dineroEntregado) !== 0).map((r) => ({
      tipo: 'pago', fecha: r.fecha, orden: 1, clave: String(r.timestamp || ''),
      etiqueta: r.pagoTickets > 0 ? 'Te pagamos' : 'Te adelantamos',
      pagoTickets: r.pagoTickets, quedoAnticipo: r.quedoAnticipo, reciboId: r.id,
      importeC: centavos(r.dineroEntregado)
    }))
  ].sort((a, b) => {
    if (a.fecha !== b.fecha) return a.fecha < b.fecha ? -1 : 1;
    if (a.orden !== b.orden) return a.orden - b.orden;
    return a.clave.localeCompare(b.clave, 'es', { numeric: true });
  });

  let saldoC = 0;
  let saldoInicialC = 0;
  let saldoFinalC = 0;
  let ultimaFecha = '';
  const enPeriodo = [];
  const totales = { kg: 0, importeEntregadoC: 0, dineroRecibidoC: 0, tickets: 0 };
  movimientos.forEach((m) => {
    saldoC += m.tipo === 'entrega' ? m.importeC : -m.importeC;
    if (m.fecha > ultimaFecha) ultimaFecha = m.fecha;
    if (desde && m.fecha < desde) { saldoInicialC = saldoC; saldoFinalC = saldoC; return; }
    if (hasta && m.fecha > hasta) return;
    saldoFinalC = saldoC;
    enPeriodo.push({ ...m, importe: pesos(m.importeC), saldo: pesos(saldoC) });
    if (m.tipo === 'entrega') {
      totales.importeEntregadoC += m.importeC;
      if (!m.saldoInicial) { totales.kg += m.kg; totales.tickets += 1; }
    } else {
      totales.dineroRecibidoC += m.importeC;
    }
  });
  if (!desde) saldoInicialC = 0;

  const saldoCxPC = cuentas.reduce((s, c) => s + centavos(c.saldo), 0);
  const anticipoVigenteC = centavos(delProveedor.anticipoVigente);
  const esperadoC = saldoCxPC - anticipoVigenteC;
  const diferenciaC = saldoC - esperadoC;
  const estado = {
    proveedor: nombre,
    desde,
    hasta,
    saldoInicial: pesos(saldoInicialC),
    movimientos: enPeriodo,
    totales: {
      kg: Math.round(totales.kg * 100) / 100,
      tickets: totales.tickets,
      importeEntregado: pesos(totales.importeEntregadoC),
      dineroRecibido: pesos(totales.dineroRecibidoC)
    },
    saldoFinal: pesos(saldoFinalC),
    // ¿El saldo final es el de hoy? Solo si no hay movimientos después de `hasta`; si los hay, la pantalla dice «Al dd/mm/aaaa».
    esSaldoDeHoy: !hasta || hasta >= hoy || ultimaFecha <= hasta,
    saldoHoy: pesos(saldoC),
    cuadre: {
      saldoCxP: pesos(saldoCxPC),
      anticipoVigente: pesos(anticipoVigenteC),
      esperado: pesos(esperadoC),
      calculado: pesos(saldoC),
      diferencia: pesos(diferenciaC),
      cuadra: diferenciaC === 0
    },
    // Detalle de tickets del periodo (segunda hoja opcional del PDF)
    tickets: enPeriodo.filter((m) => m.tipo === 'entrega')
  };
  estado.recuadro = recuadroEstadoCuenta(estado);
  // Se puede exportar (PDF y WhatsApp) solo si cuadra con CxP y si la aritmética del recuadro da el saldo final al centavo.
  estado.exportable = estado.cuadre.cuadra && estado.recuadro.cuadre.cuadra;
  return estado;
}

// Recuadro final del estado de cuenta sencillo (pantalla, PDF y WhatsApp), en este orden:
//   ENTREGASTE: un renglón por material + precio por kg del periodo (kg, material, precio, importe), de mayor a menor importe;
//               las CxP de saldo inicial van como «Saldo anterior». Después Total entregado (kg) e importe.
//   Saldo inicial: «Más lo que te debíamos» o «Menos lo que nos debías» (no aparece si se empezó a mano).
//   «Menos lo que te pagamos» (aunque sea 0.00).
//   Resultado: HOY / AL dd/mm/aaaa TE DEBEMOS · NOS DEBES · ESTAMOS A MANO.
// Cuadre: saldo inicial + total entregado − te pagamos = saldo final, en centavos. Los tickets sin precio guardado se reportan.
function recuadroEstadoCuenta(estado) {
  const grupos = new Map();
  const ticketsSinPrecio = [];
  let kgC = 0;
  let entregadoC = 0;
  (estado.tickets || []).forEach((t) => {
    const importeC = centavos(t.importe);
    entregadoC += importeC;
    let clave;
    if (t.saldoInicial) {
      clave = 'saldo_anterior';
    } else {
      kgC += Math.round((Number(t.kg) || 0) * 100);
      if (t.precioCalculado) ticketsSinPrecio.push({ ticket: t.ticket, material: t.material, kg: t.kg, importe: pesos(importeC), precio: t.precio });
      clave = `${t.material}|${Math.round((Number(t.precio) || 0) * 10000)}`;
    }
    if (!grupos.has(clave)) {
      grupos.set(clave, { saldoAnterior: !!t.saldoInicial, material: t.saldoInicial ? 'Saldo anterior' : t.material, precio: t.saldoInicial ? 0 : t.precio, kgC: 0, importeC: 0, precioCalculado: false, tickets: 0 });
    }
    const g = grupos.get(clave);
    g.kgC += t.saldoInicial ? 0 : Math.round((Number(t.kg) || 0) * 100);
    g.importeC += importeC;
    g.tickets += 1;
    if (t.precioCalculado) g.precioCalculado = true;
  });
  const entregas = Array.from(grupos.values())
    .sort((a, b) => (b.importeC - a.importeC) || a.material.localeCompare(b.material, 'es') || (a.precio - b.precio))
    .map((g) => ({ saldoAnterior: g.saldoAnterior, material: g.material, precio: g.precio, kg: g.kgC / 100, importe: pesos(g.importeC), tickets: g.tickets, precioCalculado: g.precioCalculado }));
  const inicialC = centavos(estado.saldoInicial);
  const pagadoC = centavos(estado.totales.dineroRecibido);
  const finalC = centavos(estado.saldoFinal);
  const resultadoC = inicialC + entregadoC - pagadoC;
  const final = textoSaldoProveedor(pesos(finalC));
  return {
    entregas,
    totalEntregado: { kg: kgC / 100, importe: pesos(entregadoC) },
    saldoInicial: { clave: inicialC > 0 ? 'te_debiamos' : (inicialC < 0 ? 'nos_debias' : 'a_mano'), monto: pesos(Math.abs(inicialC)) },
    tePagamos: pesos(pagadoC),
    resultado: { clave: final.clave, texto: final.texto, monto: final.monto, esHoy: !!estado.esSaldoDeHoy, fecha: estado.hasta },
    ticketsSinPrecio,
    cuadre: { calculado: pesos(resultadoC), saldoFinal: pesos(finalC), diferencia: pesos(resultadoC - finalC), cuadra: resultadoC === finalC }
  };
}

// Renglones del recuadro ya con texto (los mismos en pantalla, PDF y WhatsApp): [{ tipo, izquierda, derecha, clave }].
// tipo: titulo | entrega | total | saldo_inicial | pagos | resultado. formatoMoneda/formatoKg/formatoFecha los da quien llama.
function lineasRecuadroEstadoCuenta(estado, formatoMoneda, formatoKg, formatoFecha) {
  const moneda = formatoMoneda || ((v) => `${Number(v).toFixed(2)}`);
  const kg = formatoKg || ((v) => `${Number(v).toLocaleString('es-MX')} kg`);
  const fecha = formatoFecha || ((f) => f);
  // Precio por kg con hasta 4 decimales (los importes siguen con formatoMoneda a 2 decimales).
  const precio = (v) => (formatoMoneda && typeof window !== 'undefined' && typeof window.formatearMonedaPrecio === 'function' ? window.formatearMonedaPrecio(v) : moneda(v));
  const r = estado.recuadro || recuadroEstadoCuenta(estado);
  const lineas = [{ tipo: 'titulo', izquierda: 'ENTREGASTE', derecha: '' }];
  r.entregas.forEach((e) => lineas.push({
    tipo: 'entrega',
    izquierda: e.saldoAnterior ? 'Saldo anterior' : `${kg(e.kg)} ${e.material} a ${precio(e.precio)}`,
    derecha: moneda(e.importe)
  }));
  lineas.push({ tipo: 'total', izquierda: `Total entregado (${kg(r.totalEntregado.kg)})`, derecha: moneda(r.totalEntregado.importe) });
  if (r.saldoInicial.clave === 'te_debiamos') lineas.push({ tipo: 'saldo_inicial', izquierda: 'Más lo que te debíamos', derecha: moneda(r.saldoInicial.monto), clave: 'te_debemos' });
  if (r.saldoInicial.clave === 'nos_debias') lineas.push({ tipo: 'saldo_inicial', izquierda: 'Menos lo que nos debías', derecha: moneda(r.saldoInicial.monto), clave: 'nos_debes' });
  lineas.push({ tipo: 'pagos', izquierda: 'Menos lo que te pagamos', derecha: moneda(r.tePagamos) });
  const encabezado = r.resultado.esHoy ? 'HOY' : `AL ${fecha(r.resultado.fecha)}`;
  lineas.push({
    tipo: 'resultado',
    izquierda: r.resultado.clave === 'a_mano' ? `${encabezado} ESTAMOS A MANO` : `${encabezado} ${r.resultado.texto.toUpperCase()} ${moneda(r.resultado.monto)}`,
    derecha: '',
    clave: r.resultado.clave
  });
  return lineas;
}

// Resumen de anticipos de UN proveedor para su tarjeta en CxP (mini resumen y filas de anticipo de «Pagos por día»), con los movimientos
// activos de su saldoAFavor: { quedoAnticipo (suma de anticipos), usoAnticipo (suma de usos), pendiente (anticipo pendiente por surtir),
// anticipos: [{ fecha, monto }] }. Mismo criterio que el resto del motor: centavos enteros y sin movimientos revertidos.
function resumenAnticiposProveedor(proveedorDoc) {
  const movimientos = movimientosActivos(proveedorDoc);
  const quedoC = movimientos.reduce((s, m) => s + (m.montoC > 0 ? m.montoC : 0), 0);
  const usoC = movimientos.reduce((s, m) => s + (m.montoC < 0 ? -m.montoC : 0), 0);
  return {
    quedoAnticipo: pesos(quedoC),
    usoAnticipo: pesos(usoC),
    pendiente: pesos(quedoC - usoC),
    anticipos: movimientos.filter((m) => m.montoC > 0).map((m) => ({ fecha: m.fechaN || String(m.fecha || ''), monto: pesos(m.montoC) }))
  };
}

// Te debemos (saldo > 0), Nos debes (saldo < 0) o Estamos a mano. El monto siempre sin signo.
function textoSaldoProveedor(saldo) {
  const c = centavos(saldo);
  if (c > 0) return { clave: 'te_debemos', texto: 'Te debemos', monto: pesos(c) };
  if (c < 0) return { clave: 'nos_debes', texto: 'Nos debes', monto: pesos(-c) };
  return { clave: 'a_mano', texto: 'Estamos a mano', monto: 0 };
}

// Palabras que el estado de cuenta sencillo nunca usa (ni en pantalla, ni en PDF, ni en WhatsApp).
const PALABRAS_PROHIBIDAS_ESTADO = ['saldo a favor', 'aplicado', 'liquidado', 'abono'];

function contienePalabraProhibida(texto) {
  const t = String(texto || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return PALABRAS_PROHIBIDAS_ESTADO.find((p) => t.includes(p)) || (/(^|[\s$(])-\s?\$?\d/.test(t) ? 'signo negativo' : '') || '';
}

// Texto para WhatsApp: título, periodo y el mismo contenido del recuadro final (ENTREGASTE por material y precio, total entregado, saldo
// inicial, te pagamos y resultado). Sin límite de líneas; sin palabras prohibidas ni signos negativos («Más» y «Menos» sí se usan).
// formatoMoneda(pesos), formatoKg(kg) y formatoFecha(iso) los da quien llama (formatearMoneda de utils.js en EVE Control).
function textoWhatsAppEstadoCuenta(estado, formatoMoneda, formatoKg, formatoFecha) {
  const fecha = formatoFecha || ((f) => f);
  const lineas = lineasRecuadroEstadoCuenta(estado, formatoMoneda, formatoKg, formatoFecha)
    .map((l) => (l.derecha ? `${l.izquierda} .... ${l.derecha}` : l.izquierda));
  return [`Estado de cuenta ${estado.proveedor}`, `Del ${fecha(estado.desde)} al ${fecha(estado.hasta)}`, ...lineas].join('\n');
}

// Anticipo vivo más antiguo (PEPS): los usos de anticipo consumen primero el anticipo más viejo. Devuelve { fecha, pendiente } del
// primer anticipo con remanente al corte (hasta inclusive), o null si no queda anticipo.
function anticipoMasAntiguoSinSurtir(movimientos, hasta) {
  const vivos = [];
  movimientos.filter((m) => !hasta || m.fechaN <= hasta).forEach((m) => {
    if (m.montoC > 0) { vivos.push({ fecha: m.fechaN, restanteC: m.montoC }); return; }
    let porConsumir = -m.montoC;
    while (porConsumir > 0 && vivos.length > 0) {
      const usado = Math.min(porConsumir, vivos[0].restanteC);
      vivos[0].restanteC -= usado;
      porConsumir -= usado;
      if (vivos[0].restanteC === 0) vivos.shift();
    }
  });
  return vivos.length > 0 ? { fecha: vivos[0].fecha, pendiente: pesos(vivos.reduce((s, v) => s + v.restanteC, 0)) } : null;
}

// «¿Dónde está el dinero?» del periodo, para todos los proveedores:
//   Anticipos al inicio + Dinero entregado a proveedores − Pago tickets − Uso de anticipo (+ otros anticipos sin recibo) = Anticipos al final.
// Anticipos vivos por proveedor al final: pendiente, fecha del anticipo más antiguo sin surtir (PEPS) y días transcurridos hasta el corte.
// datos: { recibos, pagos, proveedores, desde, hasta, hoy }. La identidad se comprueba en centavos (diferencia ≠ 0 = error real).
function dondeEstaElDinero(datos) {
  const d = datos || {};
  const desde = normalizarFecha(d.desde);
  const hasta = normalizarFecha(d.hasta);
  const hoy = normalizarFecha(d.hoy) || hoyMexico();
  const corte = hasta && hasta < hoy ? hasta : hoy;
  const r = calcularAnticiposProveedor({ recibos: d.recibos, pagos: d.pagos, proveedores: d.proveedores, desde, hasta, incluirPagosSueltos: true });
  const otrosC = r.otrosMovimientos.reduce((s, m) => s + centavos(m.monto), 0);
  const inicioC = centavos(r.anticipoInicio);
  const finalC = centavos(r.anticipoFinal);
  const entregadoC = centavos(r.totales.dineroEntregado);
  const ticketsC = centavos(r.totales.pagoTickets);
  const usoC = centavos(r.totales.usoAnticipo);
  const calculadoC = inicioC + entregadoC - ticketsC - usoC + otrosC;

  const movimientosPorProveedor = new Map();
  (d.proveedores || []).forEach((p) => {
    if (!p) return;
    const n = normalizarNombre(p.nombre || p.id);
    movimientosPorProveedor.set(n, (movimientosPorProveedor.get(n) || []).concat(Array.isArray(p.saldoAFavor) ? p.saldoAFavor : []));
  });
  const vivos = r.porProveedor
    .filter((p) => centavos(p.anticipoFinal) > 0)
    .map((p) => {
      const masAntiguo = anticipoMasAntiguoSinSurtir(movimientosActivos({ saldoAFavor: movimientosPorProveedor.get(p.proveedor) || [] }), hasta);
      const fecha = masAntiguo ? masAntiguo.fecha : '';
      return { proveedor: p.proveedor, pendiente: p.anticipoFinal, fechaMasAntigua: fecha, dias: fecha ? Math.max(0, diasEntre(fecha, corte)) : null };
    })
    .sort((a, b) => centavos(b.pendiente) - centavos(a.pendiente) || a.proveedor.localeCompare(b.proveedor));

  return {
    desde,
    hasta,
    corte,
    anticiposInicio: pesos(inicioC),
    dineroEntregado: pesos(entregadoC),
    pagoTickets: pesos(ticketsC),
    quedoAnticipo: r.totales.quedoAnticipo,
    usoAnticipo: pesos(usoC),
    otrosAnticipos: pesos(otrosC),
    anticiposFinal: pesos(finalC),
    diferencia: pesos(finalC - calculadoC),
    cuadra: finalC === calculadoC,
    vivos,
    totalVivos: pesos(vivos.reduce((s, v) => s + centavos(v.pendiente), 0)),
    // Dinero entregado por proveedor en el periodo (para compararlo con sus salidas en Flujo)
    porProveedor: r.porProveedor.map((p) => ({ proveedor: p.proveedor, dineroEntregado: p.totales.dineroEntregado, anticipoFinal: p.anticipoFinal })),
    resultado: r
  };
}

// Comparación de Dinero entregado contra las salidas a proveedores del Flujo, que van SIN IVA: Flujo + IVA de esos pagos = Dinero entregado.
// salidasFlujo e ivaPagos en pesos; los da quien llama con su propio Flujo (EVE_FLUJO en EVE Control, R.pagado en el Dashboard Ejecutivo).
function compararConFlujo(dineroEntregado, salidasFlujo, ivaPagos) {
  const flujoConIvaC = centavos(salidasFlujo) + centavos(ivaPagos);
  const diferenciaC = centavos(dineroEntregado) - flujoConIvaC;
  return { dineroEntregado, salidasFlujo, ivaPagos, flujoConIva: pesos(flujoConIvaC), diferencia: pesos(diferenciaC), cuadra: diferenciaC === 0 };
}

// IVA de los pagos de tickets del periodo (no revertidos; el anticipo no lleva IVA), por proveedor si se da `proveedor`.
function ivaPagosPeriodo(pagos, desde, hasta, proveedor) {
  const filtro = proveedor ? normalizarNombre(proveedor) : '';
  return pesos((pagos || []).reduce((s, p) => {
    if (!p || p.revertido || p.origen === 'anticipo') return s;
    const f = normalizarFecha(p.fecha);
    if (!enRango(f, normalizarFecha(desde), normalizarFecha(hasta))) return s;
    if (filtro && normalizarNombre(p.proveedor) !== filtro) return s;
    return s + centavos(p.iva);
  }, 0));
}

// ===== ¿Dónde está el dinero? v2: cobrado, material, gastos, otros y disponible en efectivo y bancos =====
// Catálogo de formas de pago, regla de cajas (efectivo / bancos) y traspasos entre cajas: viven en js/config.js (window.EVE_FORMAS_PAGO),
// que todos los módulos y el Dashboard Ejecutivo cargan primero. Aquí solo se usan y se vuelven a exportar (mismas referencias).
const { FORMAS_PAGO, DIRECCIONES_TRASPASO, DIRECCION_BANCOS_A_EFECTIVO, clasificarCaja, etiquetaFormaPago, esFormaTransferencia, opcionesFormaPagoHTML,
  elegirFormaPagoEnSelector } = window.EVE_FORMAS_PAGO;

// datos: {
//   movimientosFlujo: salida de EVE_FLUJO.construirMovimientosFlujo (la misma fuente del Flujo: cobros sin IVA, pagos de tickets sin IVA y
//     anticipos de proveedor, gastos sin IVA y movimientos manuales; ya sin revertidos y con formaPago). Si llegan líneas agrupadas del
//     Flujo («Cobro - CLIENTE» cobro_agrupado o «Pago a proveedor (Recibo)»), se usan sus movimientos de `detalle`: cada cobro o pago
//     conserva su propia forma de pago, así que un grupo con formas distintas se reparte entre efectivo y bancos.
//   recibos, pagos, proveedores (opcionales): para el Uso de anticipo (sin dinero nuevo) por proveedor, del motor de anticipos.
// }
// Devuelve { desde, hasta, fechaInicio, inicio, cobrado, material, gastos, otros, resultadoPeriodo, disponible }; cada bloque con
// { total, efectivo, bancos } (y detalle donde aplica).
//   inicio = acumulado del Flujo desde FLUJO_FECHA_INICIO hasta el día anterior a `desde` (saldo inicial manual y todos los movimientos),
//     por caja con clasificarCaja. Un «Saldo inicial» capturado dentro del periodo también va aquí (es dinero de arranque, no del periodo).
//     Sin `desde`, o con `desde` en o antes del arranque del Flujo, solo lleva ese saldo inicial (sin él, 0).
//   resultadoPeriodo = cobrado − material − gastos + otros.
//   disponible = inicio + resultadoPeriodo, por separado en efectivo y en bancos. Es el acumulado del Flujo al cierre de `hasta`.
function calcularDondeEstaElDinero(desde, hasta, datos) {
  const d = datos || {};
  const ini = normalizarFecha(desde);
  const fin = normalizarFecha(hasta);
  const enRango = (f) => { const x = normalizarFecha(f); return !!x && (!ini || x >= ini) && (!fin || x <= fin); };
  const bloque = () => ({ efectivoC: 0, bancosC: 0, detalle: [] });
  const sumar = (b, m, c) => { if (clasificarCaja(m) === 'bancos') b.bancosC += c; else b.efectivoC += c; };
  const inicio = bloque();
  const cobrado = bloque();
  const material = bloque();
  const gastos = bloque();
  const otros = bloque();
  const cobros = new Map();
  const proveedores = new Map();
  const etiquetaForma = (m) => etiquetaFormaPago(m.formaPago || m.referencia);
  const esAgrupada = (m) => !!m && (m.origen === 'cobro_agrupado' || m.origen === 'recibo') && Array.isArray(m.detalle);
  const movimientos = [];
  (d.movimientosFlujo || []).forEach((m) => { if (esAgrupada(m)) movimientos.push(...m.detalle); else movimientos.push(m); });

  movimientos.forEach((m, i) => {
    if (!m) return;
    const f = normalizarFecha(m.fecha);
    const entradaC = centavos(m.entrada);
    const salidaC = centavos(m.salida);
    // Traspaso entre cajas (movimiento manual del Flujo, sin entrada ni salida): solo pasa el importe de una caja a la otra. Antes del
    // periodo ajusta el dinero de arranque; en el periodo va a Otros movimientos (efectivo y bancos cambian, el total no) y se lista
    // como informativo.
    if (m.esTraspaso) {
      const importeC = centavos(m.importeTraspaso);
      const haciaEfectivoC = m.direccionTraspaso === DIRECCION_BANCOS_A_EFECTIVO ? importeC : -importeC;
      if (f && ini && f < ini) { inicio.efectivoC += haciaEfectivoC; inicio.bancosC -= haciaEfectivoC; return; }
      if (!enRango(m.fecha)) return;
      otros.efectivoC += haciaEfectivoC;
      otros.bancosC -= haciaEfectivoC;
      otros.detalle.push({ fecha: f, tipo: 'Traspaso entre cajas (informativo)', concepto: m.concepto || '', contraparte: m.contraparte || '', importe: pesos(importeC), caja: 'traspaso', formaPago: m.direccionTraspaso || '', informativo: true });
      return;
    }
    // Antes del periodo: todo suma al dinero de arranque (es el acumulado del Flujo al día anterior). Después de `hasta`: no cuenta.
    if (f && ini && f < ini) { sumar(inicio, m, entradaC - salidaC); return; }
    if (!enRango(m.fecha)) return;
    if (m.rubro === 'saldo_inicial') {
      sumar(inicio, m, entradaC - salidaC);
    } else if (m.origen === 'cobro') {
      sumar(cobrado, m, entradaC);
      const clave = `${m.fecha}|${m.claveCobro || m.grupoPagoId || `suelto_${i}`}`;
      const g = cobros.get(clave) || { fecha: f, cliente: m.contraparte || '', importeC: 0, formas: new Set() };
      g.importeC += entradaC;
      g.formas.add(etiquetaForma(m));
      cobros.set(clave, g);
    } else if (m.origen === 'pago' || m.origen === 'anticipo') {
      sumar(material, m, salidaC);
      const n = normalizarNombre(m.contraparte);
      const p = proveedores.get(n) || { proveedor: n, pagoTicketsC: 0, quedoAnticipoC: 0, efectivoC: 0, bancosC: 0 };
      if (m.origen === 'anticipo') p.quedoAnticipoC += salidaC; else p.pagoTicketsC += salidaC;
      if (clasificarCaja(m) === 'bancos') p.bancosC += salidaC; else p.efectivoC += salidaC;
      proveedores.set(n, p);
    } else if (m.origen === 'gasto') {
      sumar(gastos, m, salidaC);
      gastos.detalle.push({ fecha: f, concepto: m.concepto || '', beneficiario: m.contraparte || '', importe: pesos(salidaC), caja: clasificarCaja(m), formaPago: etiquetaForma(m) });
    } else if (m.origen === 'manual') {
      sumar(otros, m, entradaC - salidaC);
      otros.detalle.push({ fecha: f, tipo: m.tipoManual || '', concepto: m.concepto || '', contraparte: m.contraparte || '', importe: pesos(entradaC - salidaC), caja: clasificarCaja(m), formaPago: etiquetaForma(m) });
    }
  });

  // Uso de anticipo (sin dinero nuevo) por proveedor: informativo, no suma (motor de anticipos, movimientos negativos de saldo a favor).
  const usoPorProveedor = new Map();
  if (d.proveedores) {
    const r = calcularAnticiposProveedor({ recibos: d.recibos || [], pagos: d.pagos || [], proveedores: d.proveedores, desde: ini, hasta: fin });
    r.porProveedor.forEach((p) => { if (centavos(p.totales.usoAnticipo) > 0) usoPorProveedor.set(p.proveedor, centavos(p.totales.usoAnticipo)); });
  }
  usoPorProveedor.forEach((c, n) => { if (!proveedores.has(n)) proveedores.set(n, { proveedor: n, pagoTicketsC: 0, quedoAnticipoC: 0, efectivoC: 0, bancosC: 0 }); });

  const ordenFecha = (a, b) => (a.fecha === b.fecha ? 0 : (a.fecha < b.fecha ? -1 : 1));
  cobrado.detalle = Array.from(cobros.values()).sort(ordenFecha)
    .map((g) => ({ fecha: g.fecha, cliente: g.cliente, importe: pesos(g.importeC), formaPago: Array.from(g.formas).join(' + ') }));
  material.detalle = Array.from(proveedores.values())
    .map((p) => ({
      proveedor: p.proveedor, pagoTickets: pesos(p.pagoTicketsC), quedoAnticipo: pesos(p.quedoAnticipoC),
      dineroEntregado: pesos(p.pagoTicketsC + p.quedoAnticipoC), efectivo: pesos(p.efectivoC), bancos: pesos(p.bancosC),
      usoAnticipo: pesos(usoPorProveedor.get(p.proveedor) || 0)
    }))
    .sort((a, b) => centavos(b.dineroEntregado) - centavos(a.dineroEntregado) || a.proveedor.localeCompare(b.proveedor));
  gastos.detalle.sort(ordenFecha);
  otros.detalle.sort(ordenFecha);

  const cerrar = (b) => ({ total: pesos(b.efectivoC + b.bancosC), efectivo: pesos(b.efectivoC), bancos: pesos(b.bancosC), detalle: b.detalle });
  const resEfC = cobrado.efectivoC - material.efectivoC - gastos.efectivoC + otros.efectivoC;
  const resBaC = cobrado.bancosC - material.bancosC - gastos.bancosC + otros.bancosC;
  const dispEfC = inicio.efectivoC + resEfC;
  const dispBaC = inicio.bancosC + resBaC;
  const usoTotalC = Array.from(usoPorProveedor.values()).reduce((s, c) => s + c, 0);
  return {
    desde: ini,
    hasta: fin,
    // Día al que corresponde el dinero de arranque (el anterior a `desde`); '' si el periodo no tiene inicio.
    fechaInicio: ini ? sumarDias(ini, -1) : '',
    inicio: { total: pesos(inicio.efectivoC + inicio.bancosC), efectivo: pesos(inicio.efectivoC), bancos: pesos(inicio.bancosC) },
    cobrado: cerrar(cobrado),
    material: { ...cerrar(material), usoAnticipo: pesos(usoTotalC) },
    gastos: cerrar(gastos),
    otros: cerrar(otros),
    resultadoPeriodo: { total: pesos(resEfC + resBaC), efectivo: pesos(resEfC), bancos: pesos(resBaC) },
    disponible: { total: pesos(dispEfC + dispBaC), efectivo: pesos(dispEfC), bancos: pesos(dispBaC), hayNegativo: dispEfC < 0 || dispBaC < 0 }
  };
}

// ¿Se muestra el renglón «Otros movimientos»? Sí si mueve dinero en alguna caja (un traspaso deja el total en 0 pero cambia efectivo y
// bancos) o si tiene algo que listar. Lo usan la pantalla de EVE Control y el Dashboard Ejecutivo.
function hayOtrosMovimientos(v2) {
  const o = (v2 && v2.otros) || {};
  return centavos(o.total) !== 0 || centavos(o.efectivo) !== 0 || centavos(o.bancos) !== 0 || (Array.isArray(o.detalle) && o.detalle.length > 0);
}

// Disponible del reporte contra el ACUMULADO del Flujo al cierre del periodo (EVE_FLUJO.calcularAcumuladoAlCierre de la lista completa de
// movimientos, con fechaFinal = hasta). fechaCierre: AAAA-MM-DD del cierre (para el texto). Cualquier centavo de diferencia se muestra.
function compararDisponibleConFlujo(disponibleTotal, acumuladoFlujo, fechaCierre) {
  const diferenciaC = centavos(disponibleTotal) - centavos(acumuladoFlujo);
  return { disponible: pesos(centavos(disponibleTotal)), acumuladoFlujo: pesos(centavos(acumuladoFlujo)), fechaCierre: normalizarFecha(fechaCierre) || '', diferencia: pesos(diferenciaC), cuadra: diferenciaC === 0 };
}

window.EVE_ANTICIPOS = {
  TIPOS_AJUSTE_APLICACION,
  esMovimientoAjuste,
  FORMAS_PAGO,
  DIRECCIONES_TRASPASO,
  clasificarCaja,
  etiquetaFormaPago,
  esFormaTransferencia,
  opcionesFormaPagoHTML,
  elegirFormaPagoEnSelector,
  hayOtrosMovimientos,
  calcularDondeEstaElDinero,
  compararDisponibleConFlujo,
  FECHA_FORMATO_NUEVO,
  PERIODOS,
  PALABRAS_PROHIBIDAS_ESTADO,
  calcularAnticiposProveedor,
  desgloseRecibo,
  tablaTicketsRecibo,
  usaFormatoNuevo,
  normalizarFecha,
  rangoPeriodo,
  estadoCuentaProveedor,
  resumenAnticiposProveedor,
  textoSaldoProveedor,
  textoWhatsAppEstadoCuenta,
  recuadroEstadoCuenta,
  lineasRecuadroEstadoCuenta,
  contienePalabraProhibida,
  dondeEstaElDinero,
  compararConFlujo,
  ivaPagosPeriodo
};

})();
