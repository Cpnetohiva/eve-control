// Ajustar ticket con pago aplicado (solo Admin): cambia kg, material y precio por kg de una CxP que ya tiene abonos, sin tocar el
// dinero de los pagos. Aparece en CxP (columna «Ajustar precio») y en Compras > Pagos; una cuenta sin abonos sigue la edición normal.
//
// Regla, en UNA transacción con relectura fresca de la cuenta, del saldo a favor del proveedor, de Báscula y de los pagos del ticket:
//  - El monto de los pagos nunca cambia (ni pagos.pagado, ni el dineroEntregado de recibos_pago, ni Flujo).
//  - Nuevo total ≥ aplicado: los abonos se quedan igual y la diferencia queda como saldo pendiente del ticket. NO se aplica saldo a favor
//    automáticamente (para eso está «Aplicar saldo a favor» en CxP).
//  - Nuevo total < aplicado: se recortan las aplicaciones empezando por la más reciente y el excedente pasa a proveedores.saldoAFavor
//    como movimiento tipo 'ajuste-ticket' con el grupoPagoId del pago recortado. El motor EVE_ANTICIPOS lo cuenta dentro de su recibo
//    (Pago tickets − excedente, Quedó de anticipo + excedente), así el Estado de cuenta sencillo sigue cuadrando con CxP.
//  - Bitácora en el propio documento: historialAjustes[] { fecha, uid, nombre, antes, despues, motivo }. Además historial_cambios.
//  - kg y material también viven en Báscula (destaraje). Los pagos del ticket guardan copia de kg, material, precioPorKg y total (el
//    total del ticket, no lo pagado): se actualizan en la misma transacción. pagos.pagado (efectivo real: Total Pagado y Flujo) nunca cambia.
(function () {

const cent = (n) => Math.round((Number(n) || 0) * 100);
const pesos = (c) => c / 100;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const dinero = (n) => (window.formatearMoneda ? window.formatearMoneda(n) : `$${Number(n).toFixed(2)}`);

function esAdmin() {
  return !!(window.puedeEscribir && window.puedeEscribir('admin'));
}

function usuarioAjuste() {
  const u = (window.EVE && window.EVE.currentUser) || {};
  return { uid: u.uid || u.id || null, nombre: u.nombre || u.username || u.email || 'Admin' };
}

function abonosVigentes(cuenta) {
  return ((cuenta && cuenta.abonos) || []).filter((a) => a && !a.revertido);
}

function tienePagosAplicados(cuenta) {
  return abonosVigentes(cuenta).some((a) => cent(a.monto) > 0) || cent(cuenta && cuenta.pagado) > 0;
}

function esSaldoInicial(cuenta) {
  return typeof window.esCuentaSaldoInicial === 'function' ? window.esCuentaSaldoInicial(cuenta)
    : !!(cuenta && (cuenta.tipo === 'saldo_inicial' || (cuenta.aprobacion && cuenta.aprobacion.tipo === 'saldo_inicial')));
}

function precioActual(cuenta) {
  const guardado = Number(cuenta.precioEfectivo);
  if (Number.isFinite(guardado) && guardado > 0) return r2(guardado);
  const kg = Number(cuenta.kg) || 0;
  return kg > 0 ? r2((Number(cuenta.total) || 0) / kg) : 0;
}

function tieneUnDecimal(precio) {
  return Math.abs(precio * 10 - Math.round(precio * 10)) < 1e-6;
}

// Plan del ajuste, SIN escrituras. datos: { cuenta, kg, material, precioKg (precio por kg final, con comisión), motivo, usuario { uid, nombre },
// movimientos (saldoAFavor del proveedor), fechaAjuste (ISO), hoy (AAAA-MM-DD), precioLista (obtenerPrecioVigente del material nuevo, opcional) }.
function planificarAjusteTicket(datos) {
  const d = datos || {};
  const cuenta = d.cuenta;
  const fallo = (error) => ({ ok: false, error });
  if (!cuenta) return fallo('La cuenta ya no existe. Recarga la página.');
  if (esSaldoInicial(cuenta)) return fallo('Una cuenta de saldo inicial no tiene kg, material ni precio que ajustar.');
  if (!tienePagosAplicados(cuenta)) return fallo('Este ticket no tiene pagos aplicados: usa la edición normal (Ajustar precio, Editar material o Editar kg).');
  const motivo = String(d.motivo || '').trim();
  if (!motivo) return fallo('El motivo del ajuste es obligatorio.');
  const kg = Number(d.kg);
  if (!Number.isFinite(kg) || kg <= 0) return fallo('Kg debe ser un número mayor a 0.');
  const material = String(d.material || '').trim().toUpperCase();
  if (!material) return fallo('El material es obligatorio.');
  const precioKg = Number(d.precioKg);
  if (!Number.isFinite(precioKg) || precioKg <= 0) return fallo('El precio por kg debe ser mayor a 0.');
  if (!tieneUnDecimal(precioKg)) return fallo('El precio por kg lleva un solo decimal (por ejemplo 8.5).');

  const comision = Number(cuenta.comisionPorKg) || 0;
  const precioMaterial = r2(precioKg - comision);
  if (precioMaterial <= 0) return fallo(`El precio por kg debe ser mayor que la comisión (${dinero(comision)}).`);
  const montos = window.EVE_CXP.recalcularMontosCxP(kg, precioMaterial, comision, Number(cuenta.iva) || 0);
  const totalC = cent(montos.total);

  const normalizar = (m) => (window.normalizarMaterial ? window.normalizarMaterial(m) : String(m || '').trim().toUpperCase());
  const cambiaMaterial = normalizar(material) !== normalizar(cuenta.material);
  const cambiaKg = Math.abs(kg - (Number(cuenta.kg) || 0)) > 0.0001;
  const antes = { kg: Number(cuenta.kg) || 0, material: cuenta.material || '', precio: precioActual(cuenta), total: r2(cuenta.total) };
  const despues = { kg, material, precio: r2(precioKg), total: pesos(totalC) };
  if (!cambiaMaterial && !cambiaKg && cent(antes.precio) === cent(despues.precio) && cent(antes.total) === totalC) {
    return fallo('No hay cambios: kg, material y precio son los mismos.');
  }

  const fechaAjuste = d.fechaAjuste || new Date().toISOString();
  const hoy = d.hoy || fechaAjuste.slice(0, 10);
  const usuario = d.usuario || { uid: null, nombre: 'Admin' };
  const abonos = (cuenta.abonos || []).map((a) => ({ ...a }));
  const aplicadoAntesC = abonos.filter((a) => !a.revertido).reduce((s, a) => s + cent(a.monto), 0);
  let excedenteC = Math.max(0, aplicadoAntesC - totalC);
  const recortes = [];
  const quitados = [];
  if (excedenteC > 0) {
    // De la aplicación más reciente a la más antigua (fecha de registro, fecha del abono y posición en el arreglo).
    const orden = abonos.map((a, i) => ({ a, i })).filter((x) => !x.a.revertido && cent(x.a.monto) > 0)
      .sort((x, y) => {
        const fx = String(x.a.fechaRegistro || x.a.fecha || '');
        const fy = String(y.a.fechaRegistro || y.a.fecha || '');
        if (fx !== fy) return fx < fy ? 1 : -1;
        return y.i - x.i;
      });
    for (const { a } of orden) {
      if (excedenteC <= 0) break;
      const montoC = cent(a.monto);
      const corteC = Math.min(montoC, excedenteC);
      excedenteC -= corteC;
      recortes.push({ abonoId: a.abonoId || null, grupoPagoId: a.grupoPagoId || null, fecha: a.fecha, monto: pesos(corteC), completo: corteC === montoC });
      if (corteC === montoC) {
        quitados.push(a);
      } else {
        if (a.montoAntesAjuste === undefined) a.montoAntesAjuste = a.monto;
        a.monto = pesos(montoC - corteC);
        a.ajustadoEn = fechaAjuste;
      }
    }
  }
  const abonosDespues = abonos.filter((a) => !quitados.includes(a));
  const abonosRevertidos = [...(cuenta.abonosRevertidos || []), ...quitados.map((a) => ({
    ...a, motivo: `Ajuste de ticket: ${motivo}`, revertidoPor: usuario.nombre, fechaReversion: fechaAjuste, ajusteTicket: true
  }))];
  const aplicadoDespuesC = abonosDespues.filter((a) => !a.revertido).reduce((s, a) => s + cent(a.monto), 0);
  const saldoC = totalC - aplicadoDespuesC;
  const movimientosNuevos = recortes.map((rc) => ({
    revertido: false,
    monto: rc.monto,
    fecha: String(rc.fecha || '').slice(0, 10) || hoy,
    fechaRegistro: fechaAjuste,
    motivo: `Ajuste del ticket ${cuenta.ticket}: excedente de lo aplicado (${motivo})`,
    grupoPagoId: rc.grupoPagoId,
    tipo: 'ajuste-ticket',
    ticket: String(cuenta.ticket),
    material,
    precioKg: r2(precioKg),
    abonoId: rc.abonoId,
    registradoPor: usuario.nombre
  }));

  const precioListaInfo = cambiaMaterial ? d.precioLista : null;
  const precioAplicado = precioListaInfo ? precioListaInfo.precio : Number(cuenta.precioAplicado);
  const entradaHistorial = {
    fecha: fechaAjuste, uid: usuario.uid || null, nombre: usuario.nombre || null, antes, despues, motivo,
    aplicadoAntes: pesos(aplicadoAntesC), aplicadoDespues: pesos(aplicadoDespuesC), excedenteASaldoAFavor: pesos(aplicadoAntesC - aplicadoDespuesC)
  };
  const cambios = {
    kg,
    material,
    ...montos,
    precioEfectivo: r2(precioMaterial + comision),
    precioNegociado: Number.isFinite(precioAplicado) && cent(precioAplicado) === cent(precioMaterial) ? null : precioMaterial,
    motivoAjustePrecio: Number.isFinite(precioAplicado) && cent(precioAplicado) === cent(precioMaterial) ? null : motivo,
    abonos: abonosDespues,
    abonosRevertidos,
    pagado: pesos(aplicadoDespuesC),
    saldo: pesos(saldoC),
    estado: window.EVE_CXP.calcularEstado(pesos(aplicadoDespuesC), pesos(saldoC)),
    historialAjustes: [...(cuenta.historialAjustes || []), entradaHistorial]
  };
  if (precioListaInfo) {
    cambios.precioAplicado = precioListaInfo.precio;
    cambios.precioBase = precioListaInfo.precioBase !== undefined ? precioListaInfo.precioBase : precioListaInfo.precio;
    cambios.ajusteProveedorAplicado = precioListaInfo.ajusteProveedorAplicado || null;
  }
  if (cambiaMaterial) {
    cambios.materialAnterior = cuenta.material;
    cambios.motivoAjusteMaterial = motivo;
  }
  if (cambiaKg) {
    cambios.kgAnterior = Number(cuenta.kg) || 0;
    cambios.motivoAjusteKg = motivo;
  }
  const movimientos = Array.isArray(d.movimientos) ? d.movimientos : [];
  return {
    ok: true,
    cuentaId: cuenta.id,
    ticket: cuenta.ticket,
    proveedor: cuenta.proveedor,
    antes,
    despues,
    cambiaKg,
    cambiaMaterial,
    aplicadoAntes: pesos(aplicadoAntesC),
    aplicadoDespues: pesos(aplicadoDespuesC),
    excedente: pesos(aplicadoAntesC - aplicadoDespuesC),
    saldoPendiente: pesos(saldoC),
    recortes,
    movimientosNuevos,
    movimientosDespues: movimientosNuevos.length ? [...movimientos, ...movimientosNuevos] : movimientos,
    cambios,
    entradaHistorial
  };
}

// Pagos vigentes del ticket que guardan copia del kg y material (Compras > Pagos). Solo informativo: su `pagado` nunca cambia.
function pagosDelTicket(cuenta) {
  const prov = (p) => (window.normalizarProveedor ? window.normalizarProveedor(p) : String(p || '').trim().toUpperCase());
  const mat = (m) => (window.normalizarMaterial ? window.normalizarMaterial(m) : String(m || '').trim().toUpperCase());
  return ((window.EVE && window.EVE.registrosPagos) || []).filter((p) => p && !p.revertido && p.id && p.origen !== 'anticipo'
    && String(p.ticket) === String(cuenta.ticket) && prov(p.proveedor) === prov(cuenta.proveedor)
    && (!p.material || mat(p.material) === mat(cuenta.material)));
}

// Ejecuta el ajuste (todo o nada). entrada: { kg, material, precioKg, motivo }. Devuelve el plan aplicado.
async function ajustarTicket(cuentaId, entrada) {
  if (!esAdmin()) throw new Error('Solo un usuario Admin puede ajustar un ticket con pagos aplicados.');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('Sin conexión. Vuelve a intentarlo cuando tengas internet.');
  const eve = window.EVE;
  const db = window.db;
  const enMemoria = (eve.cuentasPorPagar || []).find((c) => c.id === cuentaId);
  if (!enMemoria) throw new Error('La cuenta ya no existe. Recarga la página.');
  const e = entrada || {};
  const materialNuevo = String(e.material || '').trim().toUpperCase();
  const normalizar = (m) => (window.normalizarMaterial ? window.normalizarMaterial(m) : String(m || '').trim().toUpperCase());
  const cambiaMaterial = normalizar(materialNuevo) !== normalizar(enMemoria.material);
  const cambiaKg = Math.abs(Number(e.kg) - (Number(enMemoria.kg) || 0)) > 0.0001;
  // Báscula: kg y material del ticket viven también en destaraje. Sin registro claro (o sin permiso en Báscula) no se ajusta.
  const filaBascula = cambiaMaterial || cambiaKg ? await window.EVE_CXP.localizarBasculaDeCxP(enMemoria) : null;
  // Copia del ticket en Compras > Pagos: kg, material, precioPorKg y total. Sin permiso de Pagos no se tocan (la cuenta sí se ajusta).
  const pagosCopia = window.puedeEscribir('pagos') ? pagosDelTicket(enMemoria) : [];
  const precioLista = cambiaMaterial && typeof window.obtenerPrecioVigente === 'function'
    ? window.obtenerPrecioVigente(materialNuevo, enMemoria.fechaTicket, enMemoria.proveedor) : null;
  const registroProveedor = (eve.proveedores || []).find((p) => p.nombre === enMemoria.proveedor);
  const docProveedorId = (registroProveedor && registroProveedor.id) || enMemoria.proveedor;
  const usuario = usuarioAjuste();
  const fechaAjuste = new Date().toISOString();
  const hoy = window.obtenerFechaMexico ? window.obtenerFechaMexico() : fechaAjuste.slice(0, 10);

  const refCuenta = db.collection('cuentas_por_pagar').doc(cuentaId);
  const refProveedor = db.collection('proveedores').doc(docProveedorId);
  const refBascula = filaBascula ? db.collection('destaraje').doc(filaBascula.id) : null;
  const refsPagos = pagosCopia.map((p) => db.collection('pagos').doc(p.id));

  const plan = await db.runTransaction(async (tx) => {
    const [docCuenta, docProveedor, docBascula, docsPagos] = await Promise.all([
      tx.get(refCuenta),
      tx.get(refProveedor),
      refBascula ? tx.get(refBascula) : Promise.resolve(null),
      Promise.all(refsPagos.map((r) => tx.get(r)))
    ]);
    if (!docCuenta.exists) throw new Error('La cuenta ya no existe. Recarga la página.');
    const cuenta = { id: docCuenta.id, ...docCuenta.data() };
    const p = planificarAjusteTicket({
      cuenta, kg: e.kg, material: materialNuevo, precioKg: e.precioKg, motivo: e.motivo, usuario,
      movimientos: docProveedor.exists ? (docProveedor.data().saldoAFavor || []) : [], fechaAjuste, hoy, precioLista
    });
    if (!p.ok) throw new Error(p.error);
    const cambiosBascula = {};
    if (refBascula) {
      if (!docBascula || !docBascula.exists) throw new Error('El registro de Báscula del ticket ya no existe. Recarga la página.');
      const b = docBascula.data();
      if (String(b.ticket) !== String(cuenta.ticket)) throw new Error('El registro de Báscula cambió mientras se editaba. Recarga la página.');
      if (p.cambiaKg) cambiosBascula.kg = p.despues.kg;
      if (p.cambiaMaterial) cambiosBascula.material = p.despues.material;
    }
    tx.update(refCuenta, p.cambios);
    if (p.movimientosNuevos.length) {
      if (docProveedor.exists) tx.update(refProveedor, { saldoAFavor: p.movimientosDespues, ultimaActualizacion: fechaAjuste });
      else tx.set(refProveedor, { nombre: cuenta.proveedor, saldoAFavor: p.movimientosDespues, ultimaActualizacion: fechaAjuste });
    }
    if (refBascula && Object.keys(cambiosBascula).length) tx.update(refBascula, cambiosBascula);
    // Nunca pagado: es el efectivo que salió.
    const cambiosPagos = { kg: p.despues.kg, material: p.despues.material, precioPorKg: p.despues.precio, total: p.despues.total };
    const pagosActualizados = [];
    docsPagos.forEach((dp, i) => {
      if (!dp.exists || dp.data().revertido) return;
      const actual = dp.data();
      const difiere = Object.keys(cambiosPagos).some((k) => (typeof cambiosPagos[k] === 'number' ? cent(actual[k]) !== cent(cambiosPagos[k]) : String(actual[k] || '') !== cambiosPagos[k]));
      if (!difiere) return;
      tx.update(refsPagos[i], cambiosPagos);
      pagosActualizados.push(refsPagos[i].id);
    });
    tx.set(db.collection('historial_cambios').doc(), {
      coleccion: 'cuentas_por_pagar',
      registroId: cuenta.id,
      accion: 'ajuste_ticket',
      valorAnterior: { ticket: cuenta.ticket, proveedor: cuenta.proveedor, ...p.antes, pagado: p.aplicadoAntes },
      valorNuevo: { ...p.despues, pagado: p.aplicadoDespues, saldo: p.saldoPendiente, excedenteASaldoAFavor: p.excedente,
        recortes: p.recortes, basculaId: refBascula ? refBascula.id : null, pagosActualizados },
      motivo: p.entradaHistorial.motivo,
      usuario: usuario.nombre,
      timestamp: fechaAjuste
    });
    return { ...p, cambiosBascula, cambiosPagos, pagosActualizados };
  });

  // Memoria, solo después de confirmada la transacción.
  Object.assign(enMemoria, plan.cambios);
  if (plan.movimientosNuevos.length) window.EVE_CXP.actualizarProveedorEnMemoria(enMemoria.proveedor, plan.movimientosDespues);
  if (refBascula && Object.keys(plan.cambiosBascula).length) {
    [eve.registrosDestaraje, eve.registrosDestarajeRaw].forEach((lista) => {
      const registro = (lista || []).find((r) => r.id === refBascula.id);
      if (registro) Object.assign(registro, plan.cambiosBascula);
    });
  }
  const idsPagos = new Set(plan.pagosActualizados);
  (eve.registrosPagos || []).forEach((p) => { if (idsPagos.has(p.id)) Object.assign(p, plan.cambiosPagos); });
  if (window.EVE_CXP.deseleccionarProveedor) window.EVE_CXP.deseleccionarProveedor(enMemoria.proveedor);
  return plan;
}

// ===== Modal =====

function el(tag, texto, estilo) {
  const nodo = document.createElement(tag);
  if (texto !== undefined && texto !== null) nodo.textContent = texto;
  if (estilo) nodo.style.cssText = estilo;
  return nodo;
}

function cerrarModal() {
  const previo = document.getElementById('aj-tk-overlay');
  if (previo) previo.remove();
}

function opcionesMaterial(actual) {
  const lista = typeof window.materialesRecibiblesHistoricos === 'function' ? window.materialesRecibiblesHistoricos() : [];
  return Array.from(new Set([actual, ...lista].filter(Boolean)));
}

function campo(caja, etiqueta, control) {
  const fila = el('div', null, 'margin:0.4rem 0');
  const l = el('label', etiqueta, 'display:block;font-weight:600');
  l.htmlFor = control.id;
  fila.appendChild(l);
  fila.appendChild(control);
  caja.appendChild(fila);
}

function abrir(cuentaId, opciones) {
  if (!esAdmin()) {
    window.showError('Solo un usuario Admin puede ajustar un ticket con pagos aplicados.');
    return;
  }
  const cuenta = ((window.EVE && window.EVE.cuentasPorPagar) || []).find((c) => c.id === cuentaId);
  if (!cuenta) {
    window.showError('La cuenta ya no existe. Recarga la página.');
    return;
  }
  cerrarModal();
  const overlay = el('div');
  overlay.id = 'aj-tk-overlay';
  overlay.className = 'modal-overlay open';
  const caja = el('div');
  caja.className = 'modal';
  caja.style.maxWidth = '560px';
  overlay.appendChild(caja);
  overlay.addEventListener('click', (ev) => { if (ev.target === overlay) cerrarModal(); });
  document.body.appendChild(overlay);

  caja.appendChild(el('h3', `Ajustar ticket ${cuenta.ticket}`));
  caja.appendChild(el('p', `${cuenta.proveedor} · ${cuenta.material} · ${window.formatearKg ? window.formatearKg(cuenta.kg, cuenta.material) : cuenta.kg} · ${dinero(precioActual(cuenta))}/kg · total ${dinero(cuenta.total)}`, 'margin:0.25rem 0'));

  const kg = el('input');
  kg.id = 'aj-tk-kg';
  kg.type = 'number';
  kg.step = '0.01';
  kg.min = '0';
  kg.value = String(Number(cuenta.kg) || 0);
  campo(caja, 'Kg', kg);

  const material = el('select');
  material.id = 'aj-tk-material';
  opcionesMaterial(cuenta.material).forEach((m) => {
    const o = el('option', m);
    o.value = m;
    if (m === cuenta.material) o.selected = true;
    material.appendChild(o);
  });
  campo(caja, 'Material', material);

  const precio = el('input');
  precio.id = 'aj-tk-precio';
  precio.type = 'number';
  precio.step = '0.1';
  precio.min = '0';
  precio.value = String(precioActual(cuenta));
  const comision = Number(cuenta.comisionPorKg) || 0;
  campo(caja, `Precio por kg (un decimal${comision ? `; incluye comisión de ${dinero(comision)}` : ''})`, precio);

  const resumen = el('div', null, 'margin:0.5rem 0;padding:0.5rem;border:1px solid var(--borde,#ddd);border-radius:6px');
  const nuevoTotal = el('div');
  nuevoTotal.id = 'aj-tk-total';
  const aplicado = el('div', `Total aplicado actual: ${dinero(pesos(abonosVigentes(cuenta).reduce((s, a) => s + cent(a.monto), 0)))}`);
  aplicado.id = 'aj-tk-aplicado';
  const efecto = el('div', null, 'font-weight:600');
  efecto.id = 'aj-tk-efecto';
  resumen.appendChild(nuevoTotal);
  resumen.appendChild(aplicado);
  resumen.appendChild(efecto);
  caja.appendChild(resumen);

  const motivo = el('textarea');
  motivo.id = 'aj-tk-motivo';
  motivo.rows = 2;
  motivo.style.width = '100%';
  campo(caja, 'Motivo (obligatorio)', motivo);

  const vistaPrevia = () => {
    const p = planificarAjusteTicket({
      cuenta, kg: kg.value, material: material.value, precioKg: precio.value, motivo: motivo.value.trim() || 'vista previa', usuario: usuarioAjuste()
    });
    if (!p.ok) {
      nuevoTotal.textContent = 'Nuevo total: —';
      efecto.textContent = p.error;
      return p;
    }
    nuevoTotal.textContent = `Nuevo total: ${dinero(p.despues.total)}`;
    if (p.excedente > 0) efecto.textContent = `Se recortan ${dinero(p.excedente)} de lo aplicado y pasan al saldo a favor de ${cuenta.proveedor}.`;
    else if (p.saldoPendiente > 0) efecto.textContent = `El ticket queda con saldo pendiente de ${dinero(p.saldoPendiente)} (usa «Aplicar saldo a favor» si corresponde).`;
    else efecto.textContent = 'El ticket queda liquidado con lo ya aplicado.';
    return p;
  };
  [kg, precio, motivo].forEach((c) => c.addEventListener('input', vistaPrevia));
  material.addEventListener('change', () => {
    const info = typeof window.obtenerPrecioVigente === 'function' ? window.obtenerPrecioVigente(material.value, cuenta.fechaTicket, cuenta.proveedor) : null;
    if (info && Number.isFinite(Number(info.precio))) precio.value = String(Math.round((Number(info.precio) + comision) * 10) / 10);
    vistaPrevia();
  });
  vistaPrevia();

  const acciones = el('div', null, 'display:flex;gap:0.5rem;justify-content:flex-end;margin-top:0.75rem');
  const cancelar = el('button', 'Cancelar');
  cancelar.type = 'button';
  cancelar.className = 'btn-secondary';
  cancelar.addEventListener('click', cerrarModal);
  const confirmar = el('button', 'Guardar ajuste');
  confirmar.type = 'button';
  confirmar.id = 'aj-tk-confirmar';
  confirmar.className = 'btn-primary';
  confirmar.addEventListener('click', () => {
    if (!motivo.value.trim()) {
      window.showError('El motivo del ajuste es obligatorio');
      return;
    }
    const previa = vistaPrevia();
    if (!previa.ok) {
      window.showError(previa.error);
      return;
    }
    window.protegerContraDobleRegistro(`ajustar-ticket-${cuenta.id}`, async () => {
      const restaurar = window.marcarBotonGuardando ? window.marcarBotonGuardando(confirmar) : () => {};
      try {
        const hecho = await ajustarTicket(cuenta.id, { kg: kg.value, material: material.value, precioKg: precio.value, motivo: motivo.value.trim() });
        cerrarModal();
        window.showSuccess(hecho.excedente > 0
          ? `Ticket ${hecho.ticket} ajustado: ${dinero(hecho.excedente)} pasaron al saldo a favor`
          : `Ticket ${hecho.ticket} ajustado: nuevo total ${dinero(hecho.despues.total)}`);
        if (opciones && typeof opciones.alTerminar === 'function') opciones.alTerminar(hecho);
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

// Botón «Ajustar ticket»; null si el usuario no es Admin, si la cuenta no tiene pagos aplicados o si es un saldo inicial.
function crearBoton(cuenta, opciones) {
  if (!cuenta || !esAdmin() || esSaldoInicial(cuenta) || !tienePagosAplicados(cuenta)) return null;
  const boton = document.createElement('button');
  boton.type = 'button';
  boton.className = 'btn-secondary btn-ajustar-ticket';
  boton.textContent = 'Ajustar ticket';
  boton.title = 'Cambia kg, material o precio de un ticket con pagos aplicados sin tocar el dinero de los pagos (solo Admin).';
  boton.addEventListener('click', (ev) => {
    ev.stopPropagation();
    abrir(cuenta.id, opciones);
  });
  return boton;
}

// CxP de un registro de Compras > Pagos (ticket + proveedor; por material si hay más de una). null si no hay una sola clara.
function cuentaDeRegistroPago(registro) {
  if (!registro || !registro.ticket) return null;
  const prov = (p) => (window.normalizarProveedor ? window.normalizarProveedor(p) : String(p || '').trim().toUpperCase());
  const mat = (m) => (window.normalizarMaterial ? window.normalizarMaterial(m) : String(m || '').trim().toUpperCase());
  const delTicket = ((window.EVE && window.EVE.cuentasPorPagar) || []).filter((c) => String(c.ticket) === String(registro.ticket)
    && prov(c.proveedor) === prov(registro.proveedor));
  return (delTicket.length === 1 ? delTicket[0] : delTicket.find((c) => mat(c.material) === mat(registro.material))) || null;
}

// Parte de un ticket que se cubrió con anticipo dentro del mismo pago (grupoPagoId): movimientos 'ajuste-ticket' negativos vigentes del
// ticket en ese grupo (el ticket subió de precio y la diferencia se tomó del anticipo). Solo informativa: no se suma al Total Pagado.
function parteAnticipoDelPago(registro) {
  if (!registro || !registro.grupoPagoId || !registro.ticket || registro.origen === 'anticipo') return 0;
  const prov = (p) => (window.normalizarProveedor ? window.normalizarProveedor(p) : String(p || '').trim().toUpperCase());
  const proveedor = ((window.EVE && window.EVE.proveedores) || []).find((p) => prov(p.nombre) === prov(registro.proveedor));
  const totalC = ((proveedor && proveedor.saldoAFavor) || []).filter((m) => m && !m.revertido && m.tipo === 'ajuste-ticket'
    && m.grupoPagoId === registro.grupoPagoId && String(m.ticket) === String(registro.ticket) && cent(m.monto) < 0)
    .reduce((s, m) => s - cent(m.monto), 0);
  return pesos(totalC);
}

// Edición directa (Compras > Pagos «Editar») que cambia kg, material o precio de un ticket cuya CxP tiene abonos vigentes: no se guarda.
// Devuelve la cuenta que lo bloquea (o null si se puede editar normal).
function cuentaQueBloqueaEdicion(anterior, datos) {
  const cuenta = cuentaDeRegistroPago(anterior);
  if (!cuenta || esSaldoInicial(cuenta) || !tienePagosAplicados(cuenta)) return null;
  const mat = (m) => (window.normalizarMaterial ? window.normalizarMaterial(m) : String(m || '').trim().toUpperCase());
  const cambia = cent(datos.kg) !== cent(anterior.kg) || mat(datos.material) !== mat(anterior.material) || cent(datos.precioPorKg) !== cent(anterior.precioPorKg);
  return cambia ? cuenta : null;
}

const MENSAJE_TICKET_CON_PAGOS = 'Este ticket ya tiene pagos; solo un Admin puede ajustarlo con Ajustar ticket.';

function abrirOAvisar(cuenta, opciones) {
  if (esAdmin()) abrir(cuenta.id, opciones);
  else window.showError(MENSAJE_TICKET_CON_PAGOS);
}

window.EVE_AJUSTAR_TICKET = {
  planificarAjusteTicket, ajustarTicket, abrir, crearBoton, tienePagosAplicados, pagosDelTicket,
  cuentaDeRegistroPago, parteAnticipoDelPago, cuentaQueBloqueaEdicion, abrirOAvisar, MENSAJE_TICKET_CON_PAGOS
};

})();
