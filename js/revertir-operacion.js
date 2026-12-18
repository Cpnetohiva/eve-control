// Revertir una operación de pago a proveedor COMPLETA (todo su grupoPagoId) con un clic, desde Compras > Recibos de Pago y desde
// CxP > (proveedor) > Pagos por día. Solo para quien tiene escritura en CxP.
//
// Qué revierte, en UNA transacción de Firestore (todo o nada), con lecturas frescas:
//  - cuentas_por_pagar: los abonos del grupo pasan a abonosRevertidos y se recalculan pagado, saldo y estado de cada ticket
//    (EVE_CXP.quitarAbonosCxP, la misma regla que la reversión individual de un abono).
//  - pagos: los documentos vigentes del grupo (tickets y anticipo) quedan revertido: true, como revertirPagosSiExiste.
//  - proveedores.saldoAFavor: los movimientos vigentes del grupo quedan revertido: true. Un movimiento positivo (Quedó de anticipo) se
//    quita; uno negativo (Uso de anticipo) se devuelve al saldo a favor. Igual que revertirMovimientoSaldoAFavorSiExiste.
//  - recibos_pago: el recibo del grupo se marca revertido (no se borra: es historial).
//  - historial_cambios: una entrada con lo revertido.
// Como todo queda con la marca revertido que ya respetan Flujo, el motor EVE_ANTICIPOS (Estado de cuenta sencillo, Recibos de pago,
// ¿Dónde está el dinero?, Dashboard Ejecutivo) y CxP, no hay reglas nuevas que mantener.
//
// Bloqueo: si el anticipo que dejó la operación ya se consumió (total o parcialmente) en pagos posteriores, el saldo a favor quedaría
// negativo; no se escribe nada y el mensaje dice qué pagos posteriores hay que revertir primero.
(function () {

const cent = (n) => Math.round((Number(n) || 0) * 100);
const pesos = (c) => c / 100;
const dinero = (n) => (window.formatearMoneda ? window.formatearMoneda(n) : `$${Number(n).toFixed(2)}`);
const fechaTexto = (f) => (window.formatearFecha ? window.formatearFecha(f) : f);

function usuarioActual() {
  return (window.EVE && window.EVE.currentUser && window.EVE.currentUser.username) || 'Admin';
}

function ticketsDeGrupo(cuentas, grupoPagoId) {
  return (cuentas || []).filter((c) => (c.abonos || []).some((a) => a.grupoPagoId === grupoPagoId)).map((c) => c.ticket);
}

// Plan de la reversión, SIN escrituras. datos: { grupoPagoId, cuentas (las que tienen abonos del grupo; con más cuentas no pasa nada),
// cuentasProveedor (opcional, todas las del proveedor, para el saldo de CxP antes/después), pagos, movimientos (saldoAFavor del
// proveedor), recibos, proveedor, motivo, revertidoPor, fechaReversion }.
function planificarReversionOperacion(datos) {
  const g = datos.grupoPagoId;
  if (!g) return { ok: false, error: 'Esta operación no tiene identificador de pago (grupoPagoId): no se puede revertir completa.' };
  const fechaReversion = datos.fechaReversion || new Date().toISOString();
  const marca = { revertido: true, revertidoMotivo: datos.motivo || null, revertidoPor: datos.revertidoPor || null, fechaReversion };

  const cuentas = (datos.cuentas || []).filter((c) => (c.abonos || []).some((a) => a.grupoPagoId === g));
  const filasCuentas = cuentas.map((c) => {
    const cambios = window.EVE_CXP.quitarAbonosCxP(c, (a) => a.grupoPagoId === g, datos.motivo || null, datos.revertidoPor || null, fechaReversion);
    const montoC = (c.abonos || []).filter((a) => a.grupoPagoId === g).reduce((s, a) => s + cent(a.monto), 0);
    return {
      id: c.id, ticket: c.ticket, material: c.material, proveedor: c.proveedor,
      monto: pesos(montoC), saldoAntes: Number(c.saldo) || 0, saldoDespues: cambios.saldo, estadoDespues: cambios.estado, cambios
    };
  });
  const pagos = (datos.pagos || []).filter((p) => p && p.grupoPagoId === g && !p.revertido);
  const movimientos = Array.isArray(datos.movimientos) ? datos.movimientos : [];
  const movimientosGrupo = movimientos.filter((m) => m && m.grupoPagoId === g && !m.revertido);
  const recibos = (datos.recibos || []).filter((r) => r && r.grupoPagoId === g && r.revertido !== true);

  if (filasCuentas.length === 0 && pagos.length === 0 && movimientosGrupo.length === 0 && recibos.length === 0) {
    return { ok: false, error: 'No queda nada vigente que revertir en esta operación (ya estaba revertida).' };
  }

  const anticipoQuitadoC = movimientosGrupo.reduce((s, m) => s + Math.max(0, cent(m.monto)), 0);
  const anticipoDevueltoC = movimientosGrupo.reduce((s, m) => s + Math.max(0, -cent(m.monto)), 0);
  const saldoFavorAntesC = movimientos.filter((m) => m && !m.revertido).reduce((s, m) => s + cent(m.monto), 0);
  const saldoFavorDespuesC = saldoFavorAntesC - anticipoQuitadoC + anticipoDevueltoC;
  const ticketsC = filasCuentas.reduce((s, f) => s + cent(f.monto), 0);

  const proveedor = datos.proveedor || (cuentas[0] && cuentas[0].proveedor) || (pagos[0] && pagos[0].proveedor) || (recibos[0] && recibos[0].proveedor) || '';
  const fechasAbonos = cuentas.flatMap((c) => (c.abonos || []).filter((a) => a.grupoPagoId === g).map((a) => a.fecha)).filter(Boolean);
  const fecha = (recibos[0] && recibos[0].fecha) || (pagos[0] && pagos[0].fecha) || fechasAbonos[0] || (movimientosGrupo[0] && movimientosGrupo[0].fecha) || '';

  const cuentasProveedor = datos.cuentasProveedor || cuentas;
  const saldoCxPAntesC = cuentasProveedor.reduce((s, c) => s + cent(c.saldo), 0);
  const saldoCxPDespuesC = saldoCxPAntesC + filasCuentas.reduce((s, f) => s + cent(f.saldoDespues) - cent(f.saldoAntes), 0);

  const plan = {
    ok: true,
    grupoPagoId: g,
    proveedor,
    fecha,
    cuentas: filasCuentas,
    pagos: pagos.map((p) => ({ id: p.id, ticket: p.ticket || '', pagado: Number(p.pagado) || 0, origen: p.origen || '' })),
    recibos: recibos.map((r) => r.id),
    totalTickets: pesos(ticketsC),
    anticipoQuitado: pesos(anticipoQuitadoC),
    anticipoDevuelto: pesos(anticipoDevueltoC),
    saldoAFavorAntes: pesos(saldoFavorAntesC),
    saldoAFavorDespues: pesos(saldoFavorDespuesC),
    saldoCxPAntes: pesos(saldoCxPAntesC),
    saldoCxPDespues: pesos(saldoCxPDespuesC),
    hayMovimientos: movimientosGrupo.length > 0,
    movimientosDespues: movimientos.map((m) => (m && m.grupoPagoId === g && !m.revertido ? { ...m, ...marca } : m)),
    marca
  };

  if (anticipoQuitadoC > 0 && saldoFavorDespuesC < 0) {
    // Usos de anticipo posteriores (de otros grupos), del más reciente al más antiguo, hasta cubrir lo que falta.
    const fechaAnticipo = movimientosGrupo.filter((m) => cent(m.monto) > 0).map((m) => String(m.fecha || '')).sort()[0] || '';
    const posteriores = movimientos
      .filter((m) => m && !m.revertido && m.grupoPagoId !== g && cent(m.monto) < 0 && String(m.fecha || '') >= fechaAnticipo)
      .sort((a, b) => (String(a.fecha || '') < String(b.fecha || '') ? 1 : -1));
    const faltaC = -saldoFavorDespuesC;
    const aRevertir = [];
    let cubiertoC = 0;
    for (const m of posteriores) {
      if (cubiertoC >= faltaC) break;
      aRevertir.push(m);
      cubiertoC += -cent(m.monto);
    }
    const lista = aRevertir.map((m) => {
      const tickets = m.grupoPagoId ? ticketsDeGrupo(datos.cuentasProveedor || datos.cuentas, m.grupoPagoId) : [];
      return `${fechaTexto(m.fecha)} · ${dinero(-Number(m.monto))}${tickets.length ? ` · ticket ${tickets.join(', ')}` : ''}${m.motivo ? ` (${m.motivo})` : ''}`;
    });
    plan.ok = false;
    plan.bloqueo = { consumido: pesos(faltaC), posteriores: aRevertir };
    plan.error = `No se puede revertir: el anticipo de ${dinero(pesos(anticipoQuitadoC))} que dejó esta operación ya se usó en pagos posteriores `
      + `(${dinero(pesos(faltaC))} consumidos) y el saldo a favor quedaría negativo. `
      + (lista.length ? `Revierte primero: ${lista.join('; ')}.` : 'Revierte primero los usos de anticipo posteriores.');
  }
  return plan;
}

// Documento de proveedores donde vive el saldo a favor del grupo (el canónico si ningún movimiento en memoria es del grupo).
function proveedorDocDeGrupo(grupoPagoId, proveedor) {
  const conMovimiento = (window.EVE.proveedores || []).find((p) => (p.saldoAFavor || []).some((m) => m && m.grupoPagoId === grupoPagoId));
  if (conMovimiento) return conMovimiento.id || conMovimiento.nombre;
  return proveedor || null;
}

// Plan con lo que hay en memoria (para el modal de confirmación). recibos: los que se conozcan del grupo (opcional).
function planEnMemoria(grupoPagoId, recibos) {
  const eve = window.EVE || {};
  const cuentasTodas = eve.cuentasPorPagar || [];
  const cuentas = cuentasTodas.filter((c) => (c.abonos || []).some((a) => a.grupoPagoId === grupoPagoId));
  const pagos = (eve.registrosPagos || []).filter((p) => p.grupoPagoId === grupoPagoId);
  const proveedor = (cuentas[0] && cuentas[0].proveedor) || (pagos[0] && pagos[0].proveedor) || ((recibos || [])[0] && recibos[0].proveedor) || '';
  const docId = proveedorDocDeGrupo(grupoPagoId, proveedor);
  const registro = (eve.proveedores || []).find((p) => (p.id || p.nombre) === docId || p.nombre === docId);
  return planificarReversionOperacion({
    grupoPagoId,
    cuentas,
    cuentasProveedor: cuentasTodas.filter((c) => c.proveedor === (proveedor || (registro && registro.nombre))),
    pagos,
    movimientos: (registro && registro.saldoAFavor) || [],
    recibos: recibos || [],
    proveedor: proveedor || (registro && registro.nombre) || ''
  });
}

// Ejecuta la reversión (todo o nada). Devuelve el plan aplicado.
async function revertirOperacion(grupoPagoId, motivo) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('Sin conexión. Vuelve a intentarlo cuando tengas internet.');
  if (!window.puedeEscribir('cxp')) throw new Error('No tienes permiso para revertir pagos (se requiere escritura en CxP).');
  const motivoLimpio = String(motivo || '').trim();
  if (!motivoLimpio) throw new Error('El motivo de la reversión es obligatorio.');
  const eve = window.EVE;
  const db = window.db;
  const usuario = usuarioActual();
  const fechaReversion = new Date().toISOString();
  const idsCuentas = (eve.cuentasPorPagar || []).filter((c) => (c.abonos || []).some((a) => a.grupoPagoId === grupoPagoId)).map((c) => c.id);
  const idsPagos = (eve.registrosPagos || []).filter((p) => p.grupoPagoId === grupoPagoId && !p.revertido).map((p) => p.id);
  const snapRecibos = await db.collection('recibos_pago').where('grupoPagoId', '==', grupoPagoId).get();
  const idsRecibos = snapRecibos.docs.map((d) => d.id);
  const enMemoria = planEnMemoria(grupoPagoId, snapRecibos.docs.map((d) => ({ id: d.id, ...d.data() })));
  const docProveedor = proveedorDocDeGrupo(grupoPagoId, enMemoria.proveedor);

  const plan = await db.runTransaction(async (tx) => {
    const refsCuentas = idsCuentas.map((id) => db.collection('cuentas_por_pagar').doc(id));
    const refsPagos = idsPagos.map((id) => db.collection('pagos').doc(id));
    const refsRecibos = idsRecibos.map((id) => db.collection('recibos_pago').doc(id));
    const refProveedor = docProveedor ? db.collection('proveedores').doc(docProveedor) : null;
    const [docsCuentas, docsPagos, docsRecibos, docProv] = await Promise.all([
      Promise.all(refsCuentas.map((r) => tx.get(r))),
      Promise.all(refsPagos.map((r) => tx.get(r))),
      Promise.all(refsRecibos.map((r) => tx.get(r))),
      refProveedor ? tx.get(refProveedor) : Promise.resolve(null)
    ]);
    const leer = (docs) => docs.filter((d) => d.exists).map((d) => ({ id: d.id, ...d.data() }));
    const cuentasFrescas = leer(docsCuentas);
    const p = planificarReversionOperacion({
      grupoPagoId,
      cuentas: cuentasFrescas,
      cuentasProveedor: (eve.cuentasPorPagar || []).filter((c) => c.proveedor === enMemoria.proveedor)
        .map((c) => cuentasFrescas.find((f) => f.id === c.id) || c),
      pagos: leer(docsPagos),
      movimientos: docProv && docProv.exists ? (docProv.data().saldoAFavor || []) : [],
      recibos: leer(docsRecibos),
      proveedor: enMemoria.proveedor,
      motivo: motivoLimpio,
      revertidoPor: usuario,
      fechaReversion
    });
    if (!p.ok) throw new Error(p.error);
    p.cuentas.forEach((fila) => tx.update(db.collection('cuentas_por_pagar').doc(fila.id), fila.cambios));
    p.pagos.forEach((pago) => tx.update(db.collection('pagos').doc(pago.id), p.marca));
    if (p.hayMovimientos) tx.update(refProveedor, { saldoAFavor: p.movimientosDespues, ultimaActualizacion: fechaReversion });
    p.recibos.forEach((id) => tx.update(db.collection('recibos_pago').doc(id), p.marca));
    tx.set(db.collection('historial_cambios').doc(), {
      coleccion: 'operaciones_pago',
      registroId: grupoPagoId,
      accion: 'revertir_operacion',
      valorAnterior: {
        proveedor: p.proveedor, fecha: p.fecha, saldoCxP: p.saldoCxPAntes, saldoAFavor: p.saldoAFavorAntes,
        tickets: p.cuentas.map((c) => ({ ticket: c.ticket, monto: c.monto, saldo: c.saldoAntes }))
      },
      valorNuevo: {
        saldoCxP: p.saldoCxPDespues, saldoAFavor: p.saldoAFavorDespues, anticipoQuitado: p.anticipoQuitado, anticipoDevuelto: p.anticipoDevuelto,
        pagosRevertidos: p.pagos.map((x) => x.id), recibosRevertidos: p.recibos, cuentas: p.cuentas.map((c) => ({ id: c.id, saldo: c.saldoDespues }))
      },
      motivo: motivoLimpio,
      usuario,
      timestamp: fechaReversion
    });
    return p;
  });

  // Memoria, solo después de confirmada la transacción.
  plan.cuentas.forEach((fila) => {
    const c = (eve.cuentasPorPagar || []).find((x) => x.id === fila.id);
    if (c) Object.assign(c, fila.cambios);
  });
  const idsPagosRevertidos = new Set(plan.pagos.map((x) => x.id));
  (eve.registrosPagos || []).forEach((p) => { if (idsPagosRevertidos.has(p.id)) Object.assign(p, plan.marca); });
  if (plan.hayMovimientos) {
    const registro = (eve.proveedores || []).find((p) => (p.id || p.nombre) === docProveedor || p.nombre === docProveedor);
    if (registro) {
      registro.saldoAFavor = plan.movimientosDespues;
      registro.ultimaActualizacion = fechaReversion;
    }
  }
  if (plan.proveedor && window.EVE_CXP && window.EVE_CXP.deseleccionarProveedor) window.EVE_CXP.deseleccionarProveedor(plan.proveedor);
  return plan;
}

// ===== Modal de confirmación =====

function el(tag, texto, estilo) {
  const nodo = document.createElement(tag);
  if (texto !== undefined && texto !== null) nodo.textContent = texto;
  if (estilo) nodo.style.cssText = estilo;
  return nodo;
}

function cerrarModal() {
  const previo = document.getElementById('rev-op-overlay');
  if (previo) previo.remove();
}

function resumenOperacion(plan) {
  const partes = [];
  if (plan.totalTickets > 0) partes.push(`${dinero(plan.totalTickets)} a ${plan.cuentas.length} ticket${plan.cuentas.length === 1 ? '' : 's'}`);
  if (plan.anticipoQuitado > 0) partes.push(`anticipo ${dinero(plan.anticipoQuitado)}`);
  if (plan.anticipoDevuelto > 0) partes.push(`uso de anticipo ${dinero(plan.anticipoDevuelto)}`);
  return partes.join(' + ') || 'sin montos vigentes';
}

function pintarDetalle(caja, plan, grupoPagoId, opciones) {
  caja.innerHTML = '';
  caja.appendChild(el('h3', 'Revertir operación completa'));
  caja.appendChild(el('p', `Proveedor: ${plan.proveedor || '—'} · Fecha: ${plan.fecha ? fechaTexto(plan.fecha) : '—'}`, 'margin:0.25rem 0;font-weight:600'));
  if (!plan.ok) {
    caja.appendChild(el('p', plan.error, 'color:var(--rojo-error,#b42318);font-weight:600'));
    const cerrar = el('button', 'Cerrar');
    cerrar.className = 'btn-secondary';
    cerrar.type = 'button';
    cerrar.addEventListener('click', cerrarModal);
    caja.appendChild(cerrar);
    return;
  }
  if (plan.cuentas.length > 0) {
    const tabla = el('table');
    tabla.className = 'tabla-destaraje';
    tabla.style.fontSize = '0.9rem';
    tabla.innerHTML = '<thead><tr><th>Ticket</th><th>Material</th><th>Se revierte</th><th>Saldo del ticket</th></tr></thead><tbody></tbody>';
    const cuerpo = tabla.querySelector('tbody');
    plan.cuentas.forEach((c) => {
      const tr = el('tr');
      [c.ticket, c.material, dinero(c.monto), `${dinero(c.saldoAntes)} → ${dinero(c.saldoDespues)}`].forEach((v) => tr.appendChild(el('td', v)));
      cuerpo.appendChild(tr);
    });
    caja.appendChild(tabla);
  }
  const lineas = [];
  if (plan.totalTickets > 0) lineas.push(`Pago a tickets que se revierte: ${dinero(plan.totalTickets)}`);
  if (plan.anticipoQuitado > 0) lineas.push(`Anticipo que se quita (Quedó de anticipo): ${dinero(plan.anticipoQuitado)}`);
  if (plan.anticipoDevuelto > 0) lineas.push(`Anticipo que regresa al saldo a favor (Uso de anticipo): ${dinero(plan.anticipoDevuelto)}`);
  lineas.push(`Saldo CxP de ${plan.proveedor}: ${dinero(plan.saldoCxPAntes)} → ${dinero(plan.saldoCxPDespues)}`);
  lineas.push(`Saldo a favor: ${dinero(plan.saldoAFavorAntes)} → ${dinero(plan.saldoAFavorDespues)}`);
  if (plan.recibos.length > 0 || (opciones && opciones.conRecibo)) lineas.push('El recibo de pago queda marcado como revertido (no se borra).');
  const lista = el('ul', null, 'margin:0.5rem 0;padding-left:1.2rem');
  lineas.forEach((l) => lista.appendChild(el('li', l)));
  caja.appendChild(lista);
  const etiqueta = el('label', 'Motivo de la reversión (obligatorio)');
  etiqueta.htmlFor = 'rev-op-motivo';
  caja.appendChild(etiqueta);
  const motivo = el('textarea');
  motivo.id = 'rev-op-motivo';
  motivo.rows = 2;
  motivo.style.width = '100%';
  caja.appendChild(motivo);
  const acciones = el('div', null, 'display:flex;gap:0.5rem;justify-content:flex-end;margin-top:0.75rem');
  const cancelar = el('button', 'Cancelar');
  cancelar.type = 'button';
  cancelar.className = 'btn-secondary';
  cancelar.addEventListener('click', cerrarModal);
  const confirmar = el('button', 'Revertir operación');
  confirmar.type = 'button';
  confirmar.id = 'rev-op-confirmar';
  confirmar.className = 'btn-primary';
  confirmar.addEventListener('click', () => {
    const texto = motivo.value.trim();
    if (!texto) {
      window.showError('El motivo de la reversión es obligatorio');
      return;
    }
    window.protegerContraDobleRegistro(`revertir-operacion-${grupoPagoId}`, async () => {
      const restaurar = window.marcarBotonGuardando(confirmar);
      try {
        const aplicado = await revertirOperacion(grupoPagoId, texto);
        cerrarModal();
        window.showSuccess(`Operación revertida: ${resumenOperacion(aplicado)}`);
        if (opciones && typeof opciones.alTerminar === 'function') opciones.alTerminar(aplicado);
        return true;
      } catch (error) {
        window.showError(error.message);
        return false;
      } finally {
        restaurar();
      }
    });
  });
  acciones.appendChild(cancelar);
  acciones.appendChild(confirmar);
  caja.appendChild(acciones);
}

// grupos: un grupoPagoId o varios (un día de «Pagos por día» con varias operaciones: primero se elige cuál).
// opciones: { recibos (los conocidos del grupo), alTerminar(plan) }.
function abrir(grupos, opciones) {
  if (!window.puedeEscribir('cxp')) {
    window.showError('No tienes permiso para revertir pagos (se requiere escritura en CxP).');
    return;
  }
  const ids = Array.from(new Set((Array.isArray(grupos) ? grupos : [grupos]).filter(Boolean)));
  if (ids.length === 0) {
    window.showError('Esta operación no tiene identificador de pago (grupoPagoId): no se puede revertir completa.');
    return;
  }
  cerrarModal();
  const overlay = el('div');
  overlay.id = 'rev-op-overlay';
  overlay.className = 'modal-overlay open';
  const caja = el('div');
  caja.className = 'modal';
  caja.style.maxWidth = '640px';
  overlay.appendChild(caja);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) cerrarModal(); });
  document.body.appendChild(overlay);
  const recibos = (opciones && opciones.recibos) || [];
  if (ids.length === 1) {
    pintarDetalle(caja, planEnMemoria(ids[0], recibos), ids[0], opciones);
    return;
  }
  caja.appendChild(el('h3', 'Revertir operación'));
  caja.appendChild(el('p', `Este día tiene ${ids.length} operaciones. Elige cuál revertir:`));
  ids.forEach((id) => {
    const plan = planEnMemoria(id, recibos);
    const fila = el('div', null, 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin:0.35rem 0');
    const tickets = plan.cuentas.map((c) => c.ticket).join(', ');
    fila.appendChild(el('span', `${resumenOperacion(plan)}${tickets ? ` · ticket ${tickets}` : ''}${plan.ok ? '' : ' · bloqueada'}`));
    const boton = el('button', 'Elegir');
    boton.type = 'button';
    boton.className = 'btn-secondary';
    boton.addEventListener('click', () => pintarDetalle(caja, planEnMemoria(id, recibos), id, opciones));
    fila.appendChild(boton);
    caja.appendChild(fila);
  });
  const cancelar = el('button', 'Cancelar');
  cancelar.type = 'button';
  cancelar.className = 'btn-secondary';
  cancelar.addEventListener('click', cerrarModal);
  caja.appendChild(cancelar);
}

// Botón «Revertir» para un renglón; null si el usuario no tiene escritura en CxP o no hay grupoPagoId.
function crearBoton(grupos, opciones) {
  const ids = (Array.isArray(grupos) ? grupos : [grupos]).filter(Boolean);
  if (ids.length === 0 || !window.puedeEscribir || !window.puedeEscribir('cxp')) return null;
  const boton = document.createElement('button');
  boton.type = 'button';
  boton.className = 'btn-secondary btn-revertir-operacion';
  boton.textContent = 'Revertir';
  boton.addEventListener('click', (e) => {
    e.stopPropagation();
    abrir(ids, opciones);
  });
  return boton;
}

window.EVE_REVERTIR_OPERACION = { planificarReversionOperacion, planEnMemoria, revertirOperacion, abrir, crearBoton };

})();
