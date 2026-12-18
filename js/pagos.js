(function () {

// Un abono a saldo inicial es un pago a cuenta de lo que ya se debía antes de usar el sistema: no tiene ticket ni material, no se
// vincula a ninguna CxP ni genera saldo a favor. Se identifica por abonoSaldoInicial en true (estos textos son solo de presentación).
const TICKET_SALDO_INICIAL = 'SALDO INICIAL';
const MATERIAL_SALDO_INICIAL = 'ABONO A SALDO INICIAL';

function comprimirImagenComprobante(file) {
  const MAX_W = 800;
  const CALIDAD = 0.7;
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const ratio = Math.min(1, MAX_W / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * ratio);
        canvas.height = Math.round(img.height * ratio);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', CALIDAD));
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

function calcularStats(registros) {
  let totalKg = 0;
  let totalRegistros = 0;
  // Un ticket pagado en varios abonos cuenta una vez (ver agruparPagosPorTicket en js/reportes.js). Un anticipo o un abono a saldo inicial
  // no es un ticket: no cuenta como registro ni suma kg (el pagado sí entra en calcularControlFlujo).
  for (const grupo of window.agruparPagosPorTicket(registros)) {
    if (!grupo.contable) continue;
    totalRegistros += 1;
    totalKg += grupo.kg;
  }
  return { totalRegistros, totalKg };
}

function filtrarPorHoy(registros, hoy) {
  return registros.filter((r) => r.fecha === hoy);
}

function filtrarPorSemana(registros, inicioSemana) {
  const finSemana = window.obtenerRangoSemana(inicioSemana).fin;
  return registros.filter((r) => r.fecha >= inicioSemana && r.fecha <= finSemana);
}

function filtrarPorMes(registros, inicioMes) {
  return registros.filter((r) => r.fecha >= inicioMes);
}

function dentroDeRangoFecha(fecha, desde, hasta) {
  if (desde && fecha < desde) return false;
  if (hasta && fecha > hasta) return false;
  return true;
}

function aplicarFiltrosTodos(registros, filtros) {
  const ticket = (filtros.ticket || '').toLowerCase();
  const proveedor = (filtros.proveedor || '').toLowerCase();
  // Si se teclea un alias ('J.ENRIQUE') también se acepta su nombre canónico, que es el que traen los registros.
  const proveedorCanonico = window.normalizarProveedor(filtros.proveedor).toLowerCase();
  const material = (filtros.material || '').toLowerCase();
  const tipo = filtros.tipo || '';
  return registros.filter((r) => {
    if (tipo === 'saldo-inicial' && !r.abonoSaldoInicial) return false;
    if (tipo === 'sin-saldo-inicial' && r.abonoSaldoInicial) return false;
    if (ticket && !String(r.ticket).toLowerCase().includes(ticket)) return false;
    if (proveedor && !String(r.proveedor).toLowerCase().includes(proveedor) && !String(r.proveedor).toLowerCase().includes(proveedorCanonico)) return false;
    if (material && !String(r.material).toLowerCase().includes(material)) return false;
    if (!dentroDeRangoFecha(r.fecha, filtros.desde, filtros.hasta)) return false;
    return true;
  });
}

function obtenerTicketsPendientes(proveedor) {
  if (!proveedor) return [];
  // El proveedor viene tecleado en el formulario ('J.ENRIQUE'); las CxP en memoria ya traen el nombre canónico.
  const canonico = window.normalizarProveedor(proveedor);
  return (window.EVE.cuentasPorPagar || []).filter((c) => c.proveedor === canonico && !window.esLiquidadoCxP(c.saldo));
}

function requiereNotaPorTicketSinCxp(ticket, pendientes) {
  if (!ticket) return false;
  return !pendientes.some((c) => String(c.ticket) === String(ticket));
}

function valoresUnicos(arraysDeRegistros, campo, semillas) {
  // Los proveedores se deduplican por nombre canónico (J.ENRIQUE y JOSE ENRIQUE son una sola opción).
  const formatear = campo === 'proveedor' ? window.normalizarProveedor : (valor) => String(valor).toUpperCase();
  const set = new Set((semillas || []).map((semilla) => (campo === 'proveedor' ? formatear(semilla) : semilla)));
  for (const registros of arraysDeRegistros) {
    for (const registro of registros) {
      const valor = registro[campo];
      if (valor) set.add(formatear(valor));
    }
  }
  return Array.from(set).sort();
}

// Materiales del datalist de Pagos: el catálogo más los guardados en pagos, deduplicados por nombre normalizado
// (un pago guardado como 'P.P MOLIDO' y el oficial 'P.P. MOLIDO' son una sola opción).
function materialesParaDatalistPagos(registrosPagos, materialesCatalogo) {
  const nombres = valoresUnicos([(registrosPagos || []).filter((p) => !p.abonoSaldoInicial)], 'material', materialesCatalogo).map((m) => window.normalizarMaterial(m));
  return Array.from(new Set(nombres)).sort();
}

function construirRegistroDesdeFormulario(datos) {
  if (datos.abonoSaldoInicial) {
    if (!datos.proveedor || !datos.fecha) {
      throw new Error('Proveedor y fecha son obligatorios');
    }
    const montoAbono = Number(datos.pagado);
    if (!Number.isFinite(montoAbono) || montoAbono <= 0) {
      throw new Error('Pagado debe ser un número mayor a 0');
    }
    return {
      ticket: TICKET_SALDO_INICIAL,
      proveedor: window.normalizarProveedor(datos.proveedor),
      material: MATERIAL_SALDO_INICIAL,
      kg: 0,
      precioPorKg: 0,
      total: 0,
      pagado: montoAbono,
      fecha: datos.fecha,
      abonoSaldoInicial: true
    };
  }
  if (!datos.ticket || !datos.proveedor || !datos.material || !datos.fecha) {
    throw new Error('Todos los campos son obligatorios');
  }
  const kg = Number(datos.kg);
  if (!Number.isFinite(kg) || kg <= 0) {
    throw new Error('Kg debe ser un número mayor a 0');
  }
  const precioPorKg = Number(datos.precioPorKg);
  if (!Number.isFinite(precioPorKg) || precioPorKg <= 0) {
    throw new Error('Precio/Kg debe ser un número mayor a 0');
  }
  if (window.precioExcedeDecimales(precioPorKg)) {
    throw new Error(`${window.MENSAJE_PRECIO_DECIMALES} (Precio/Kg: ${datos.precioPorKg})`);
  }
  const pagado = Number(datos.pagado);
  if (!Number.isFinite(pagado) || pagado < 0) {
    throw new Error('Pagado debe ser un número mayor o igual a 0');
  }
  return {
    ticket: datos.ticket,
    proveedor: window.normalizarProveedor(datos.proveedor),
    material: window.normalizarMaterial(datos.material),
    kg,
    precioPorKg: window.redondearPrecio(precioPorKg),
    total: window.calcularImporte(kg, precioPorKg),
    pagado,
    fecha: datos.fecha
  };
}

function construirMinistracionDesdeFormulario(datos) {
  if (!datos.fecha) {
    throw new Error('La fecha es obligatoria');
  }
  const monto = Number(datos.monto);
  if (!Number.isFinite(monto) || monto <= 0) {
    throw new Error('Monto debe ser un número mayor a 0');
  }
  return {
    monto,
    fecha: datos.fecha,
    semana: window.obtenerSemanaISO(datos.fecha)
  };
}

function calcularControlFlujo(pagosSemana, ministracionesSemana) {
  const pagosVigentes = pagosSemana.filter((p) => !p.revertido);
  let totalMinistrado = 0;
  for (const m of ministracionesSemana) {
    totalMinistrado += Number(m.monto) || 0;
  }
  let totalPagado = 0;
  for (const p of pagosVigentes) {
    totalPagado += Number(p.pagado) || 0;
  }
  const saldoDisponible = totalMinistrado - totalPagado;
  const porcentajeEjecutado = totalMinistrado > 0 ? (totalPagado / totalMinistrado) * 100 : 0;
  return { totalMinistrado, totalPagado, saldoDisponible, porcentajeEjecutado };
}

window.EVE_PAGOS = {
  calcularStats,
  filtrarPorHoy,
  filtrarPorSemana,
  filtrarPorMes,
  aplicarFiltrosTodos,
  valoresUnicos,
  materialesParaDatalistPagos,
  obtenerTicketsPendientes,
  resolverCuentasDelRecibo,
  cuentaCoincideConRenglon,
  revalidarYObtenerCuentasFrescas,
  requiereNotaPorTicketSinCxp,
  construirRegistroDesdeFormulario,
  TICKET_SALDO_INICIAL,
  MATERIAL_SALDO_INICIAL,
  construirMinistracionDesdeFormulario,
  calcularControlFlujo
};

let editandoId = null;

function llenarDatalist(id, valores) {
  const datalist = document.getElementById(id);
  if (!datalist) return;
  datalist.innerHTML = '';
  valores.forEach((valor) => {
    const opcion = document.createElement('option');
    opcion.value = valor;
    datalist.appendChild(opcion);
  });
}

function actualizarDatalists() {
  const proveedores = valoresUnicos([window.EVE.registrosPagos, window.EVE.registrosDestaraje], 'proveedor', window.PROVEEDORES_COMUNES);
  const materiales = materialesParaDatalistPagos(window.EVE.registrosPagos, window.MATERIALES_COMUNES);
  llenarDatalist('dl-pagos-proveedores', proveedores);
  llenarDatalist('dl-pagos-materiales', materiales);
}

function actualizarRequeridoNota() {
  if (document.getElementById('pg-saldo-inicial').checked) {
    document.getElementById('pg-nota').required = false;
    return;
  }
  const proveedor = document.getElementById('pg-proveedor').value.trim().toUpperCase();
  const ticket = document.getElementById('pg-ticket').value.trim();
  const pendientes = obtenerTicketsPendientes(proveedor);
  document.getElementById('pg-nota').required = requiereNotaPorTicketSinCxp(ticket, pendientes);
}

let recibosPendientesCache = [];
let reciboPendienteSeleccionado = null;
let contextoFirmaPendiente = null;
let padFirmaPendienteActual = null;
let reciboPendienteEnCurso = false;
let firmaPendienteEnCurso = false;

async function cargarRecibosPendientes() {
  try {
    const snapshot = await window.db.collection('recibos_pendientes').where('estado', '==', 'pendiente_pago').get();
    recibosPendientesCache = window.unificarProveedorEnRegistros(snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })));
  } catch (error) {
    recibosPendientesCache = [];
  }
  renderizarListaRecibosPendientes();
}

function renderizarListaRecibosPendientes() {
  const tbody = document.getElementById('rp-lista');
  const tabla = document.getElementById('rp-tabla');
  const vacio = document.getElementById('rp-vacio');
  if (!tbody) return;
  tbody.innerHTML = '';
  if (recibosPendientesCache.length === 0) {
    tabla.style.display = 'none';
    vacio.style.display = '';
    return;
  }
  vacio.style.display = 'none';
  tabla.style.display = '';
  recibosPendientesCache.forEach((recibo) => {
    const fila = document.createElement('tr');
    [recibo.proveedor, window.formatearMoneda(recibo.montoTotal), window.formatearFecha((recibo.fechaGeneracion || '').slice(0, 10))].forEach((valor) => {
      const celda = document.createElement('td');
      celda.textContent = valor;
      fila.appendChild(celda);
    });
    const celdaAccion = document.createElement('td');
    const boton = document.createElement('button');
    boton.className = 'btn-primary';
    boton.textContent = 'Ejecutar Pago';
    boton.addEventListener('click', () => abrirModalReciboPendiente(recibo));
    celdaAccion.appendChild(boton);
    if (window.puedeEscribir('admin')) {
      const btnEliminar = document.createElement('button');
      btnEliminar.className = 'btn-secondary';
      btnEliminar.textContent = 'Eliminar';
      btnEliminar.addEventListener('click', () => eliminarReciboPendiente(recibo));
      celdaAccion.appendChild(btnEliminar);
    }
    fila.appendChild(celdaAccion);
    tbody.appendChild(fila);
  });
}

async function eliminarReciboPendiente(recibo) {
  const confirmado = window.confirm(`¿Eliminar el recibo pendiente de ${recibo.proveedor} por ${window.formatearMoneda(recibo.montoTotal)}? Esta acción no se puede deshacer. No afecta las cuentas por pagar ni los saldos de los tickets.`);
  if (!confirmado) return;
  try {
    await window.eliminarDato('recibos_pendientes', recibo.id);
    const indice = recibosPendientesCache.findIndex((r) => r.id === recibo.id);
    if (indice !== -1) recibosPendientesCache.splice(indice, 1);
    renderizarListaRecibosPendientes();
    window.showSuccess('Recibo pendiente eliminado');
  } catch (error) {
    window.showError(error.message);
  }
}

function crearPanelRecibosPendientes() {
  const div = document.createElement('div');
  div.className = 'card';
  div.id = 'rp-panel';
  div.innerHTML = `
    <h4>Recibos Pendientes</h4>
    <table class="tabla-destaraje" id="rp-tabla" style="display:none">
      <thead><tr><th data-tipo="texto">Proveedor</th><th data-tipo="moneda">Monto</th><th data-tipo="fecha">Fecha generación</th><th></th></tr></thead>
      <tbody id="rp-lista"></tbody>
    </table>
    <p id="rp-vacio">Sin recibos pendientes de pago</p>
  `;
  window.activarOrdenamiento(div.querySelector('#rp-tabla'));
  return div;
}

// Pagar más que el recibo escribe en proveedores (saldo a favor), que las reglas piden con escritura en cxp; sin ese permiso
// el anticipo fallaría después de haber abonado los tickets.
function puedeEditarMontoRecibo() {
  return window.puedeEscribir('admin') && window.puedeEscribir('cxp');
}

function abrirModalReciboPendiente(recibo) {
  reciboPendienteSeleccionado = recibo;
  document.getElementById('rp-modal-proveedor').textContent = recibo.proveedor;
  const tbody = document.getElementById('rp-modal-tickets');
  tbody.innerHTML = '';
  recibo.tickets.forEach((t) => {
    const fila = document.createElement('tr');
    const montoAsignado = t.montoAsignado !== undefined ? t.montoAsignado : t.monto;
    [t.ticket, t.material, window.formatearKg(t.kg, t.material), window.formatearMoneda(montoAsignado)].forEach((valor) => {
      const celda = document.createElement('td');
      celda.textContent = valor;
      fila.appendChild(celda);
    });
    tbody.appendChild(fila);
  });
  const inputMonto = document.getElementById('rp-monto');
  inputMonto.value = recibo.montoTotal;
  // Solo Admin con escritura en CxP puede pagar más que el recibo; el excedente se registra como anticipo (saldo a favor).
  const puedeEditarMonto = puedeEditarMontoRecibo();
  inputMonto.readOnly = !puedeEditarMonto;
  inputMonto.title = puedeEditarMonto
    ? 'Puedes pagar más que el recibo; el excedente queda como saldo a favor del proveedor'
    : 'El monto por ticket ya fue definido al generar el recibo en CxP';
  document.getElementById('rp-fecha').value = window.obtenerFechaMexico();
  // La forma elegida al generar el recibo en CxP solo precarga el selector: la que cuenta es la que se elige aquí al pagar.
  window.EVE_FORMAS_PAGO.elegirFormaPagoEnSelector(document.getElementById('rp-referencia'), recibo.formaPago);
  document.getElementById('rp-referencia-transferencia').value = '';
  document.getElementById('rp-comprobante-transferencia').value = '';
  actualizarCamposFormaReciboPendiente();
  document.getElementById('rp-modal-overlay').classList.add('open');
}

// Transferencia (empresa, terceros o el dato viejo): pide referencia y comprobante en lugar de firma.
function actualizarCamposFormaReciboPendiente() {
  const esTransferencia = window.EVE_FORMAS_PAGO.esFormaTransferencia(document.getElementById('rp-referencia').value);
  document.getElementById('rp-transferencia-campos').style.display = esTransferencia ? '' : 'none';
  document.getElementById('rp-confirmar').textContent = esTransferencia ? 'Confirmar pago' : 'Confirmar pago y firmar';
}

function cerrarModalReciboPendiente() {
  document.getElementById('rp-modal-overlay').classList.remove('open');
  reciboPendienteSeleccionado = null;
}

function crearModalReciboPendiente() {
  const overlay = document.createElement('div');
  overlay.id = 'rp-modal-overlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal">
      <h3>Ejecutar pago — Recibo pendiente</h3>
      <p id="rp-modal-proveedor"></p>
      <table class="tabla-destaraje">
        <thead><tr><th>Ticket</th><th>Material</th><th>Kg</th><th>Monto</th></tr></thead>
        <tbody id="rp-modal-tickets"></tbody>
      </table>
      <div class="form-grid" style="margin-top:0.75rem">
        <input type="number" id="rp-monto" placeholder="Monto a pagar" step="0.01" min="0.01">
        <input type="date" id="rp-fecha">
        <select id="rp-referencia" title="Forma de pago">${window.EVE_FORMAS_PAGO.opcionesFormaPagoHTML()}</select>
      </div>
      <div id="rp-transferencia-campos" style="display:none;margin-top:0.75rem">
        <input type="text" id="rp-referencia-transferencia" placeholder="Referencia / folio de la transferencia">
        <label class="filtro-campo" style="margin-top:0.5rem">
          <span>Comprobante (opcional)</span>
          <input type="file" id="rp-comprobante-transferencia" accept="image/*">
        </label>
      </div>
      <button type="button" id="rp-confirmar" class="btn-primary">Confirmar pago y firmar</button>
      <button type="button" id="rp-cancelar" class="btn-secondary">Cancelar</button>
    </div>
  `;
  overlay.querySelector('#rp-confirmar').addEventListener('click', manejarConfirmarReciboPendiente);
  overlay.querySelector('#rp-cancelar').addEventListener('click', () => cerrarModalReciboPendiente());
  overlay.querySelector('#rp-referencia').addEventListener('change', actualizarCamposFormaReciboPendiente);
  return overlay;
}

// Una cuenta por pagar es la del renglón de un recibo solo si coincide en proveedor, ticket y material. Un mismo ticket
// puede tener varias cuentas (una por material y proveedor), así que el ticket solo nunca basta.
function cuentaCoincideConRenglon(cuenta, proveedorRecibo, renglon) {
  return window.normalizarProveedor(cuenta.proveedor) === window.normalizarProveedor(proveedorRecibo)
    && String(cuenta.ticket) === String(renglon.ticket)
    && window.normalizarMaterial(cuenta.material) === window.normalizarMaterial(renglon.material);
}

// Resuelve, para cada renglón del recibo, la cuenta por pagar que se va a abonar. Devuelve { cuentas } (una por renglón,
// en el mismo orden) o { error } con el motivo; no escribe nada.
// - Renglón con cuentaId (recibos nuevos): esa cuenta, que debe coincidir en proveedor, ticket y material.
// - Sin cuentaId (recibos viejos): las cuentas del mismo proveedor + ticket + material; si hay más de una, solo se
//   desempata cuando exactamente una tiene saldo pendiente; si sigue ambiguo, error.
// - Dos renglones del recibo nunca resuelven a la misma cuenta.
function resolverCuentasDelRecibo(cuentas, recibo) {
  const usadas = new Set();
  const resueltas = [];
  for (const t of recibo.tickets) {
    let cuenta = null;
    if (t.cuentaId) {
      cuenta = cuentas.find((c) => c.id === t.cuentaId) || null;
      if (!cuenta) return { error: `El ticket ${t.ticket} (${t.material}) ya no existe en Cuentas por Pagar. No se ejecutó el pago.` };
      if (!cuentaCoincideConRenglon(cuenta, recibo.proveedor, t)) {
        return { error: `La cuenta del ticket ${t.ticket} (${t.material}) ya no coincide con el recibo en proveedor, ticket o material. No se ejecutó el pago — genera un recibo nuevo desde CxP.` };
      }
      if (usadas.has(cuenta.id)) return { error: `El recibo repite la misma cuenta del ticket ${t.ticket} (${t.material}). No se ejecutó el pago.` };
    } else {
      const candidatos = cuentas.filter((c) => !usadas.has(c.id) && cuentaCoincideConRenglon(c, recibo.proveedor, t));
      if (candidatos.length === 0) return { error: `El ticket ${t.ticket} (${t.material}) ya no existe en Cuentas por Pagar. No se ejecutó el pago.` };
      cuenta = candidatos[0];
      if (candidatos.length > 1) {
        const conSaldo = candidatos.filter((c) => !window.esLiquidadoCxP(c.saldo));
        if (conSaldo.length !== 1) {
          return { error: `El ticket ${t.ticket} (${t.material}) coincide con ${candidatos.length} cuentas de ${recibo.proveedor} y no se puede saber cuál pagar. No se ejecutó el pago — genera un recibo nuevo desde CxP.` };
        }
        cuenta = conSaldo[0];
      }
    }
    usadas.add(cuenta.id);
    resueltas.push(cuenta);
  }
  return { cuentas: resueltas };
}

async function revalidarYObtenerCuentasFrescas(recibo) {
  const resolucion = resolverCuentasDelRecibo(window.EVE.cuentasPorPagar, recibo);
  if (resolucion.error) throw new Error(resolucion.error);
  const cuentasFrescas = [];
  for (let i = 0; i < recibo.tickets.length; i++) {
    const t = recibo.tickets[i];
    const cxp = resolucion.cuentas[i];
    const docFresco = await window.db.collection('cuentas_por_pagar').doc(cxp.id).get();
    if (!docFresco.exists) {
      throw new Error(`El ticket ${t.ticket} ya no existe en Cuentas por Pagar. No se ejecutó el pago.`);
    }
    const datosFrescos = docFresco.data();
    if (!cuentaCoincideConRenglon({ ...cxp, ...datosFrescos }, recibo.proveedor, t)) {
      throw new Error(`La cuenta del ticket ${t.ticket} (${t.material}) cambió de proveedor, ticket o material desde que se generó el recibo. No se ejecutó el pago — genera un recibo nuevo desde CxP.`);
    }
    // Basta con que la cuenta siga cubriendo el monto asignado: otro recibo pendiente de la misma cuenta pudo pagarse antes y bajar su saldo
    // sin dejar a este sin cobertura. Si ya no alcanza no se aplica ningún abono de todo el recibo (esto corre antes de escribir nada).
    const montoAsignado = Number(t.montoAsignado !== undefined ? t.montoAsignado : t.monto !== undefined ? t.monto : t.saldo);
    if (!(Number(datosFrescos.saldo) >= montoAsignado - 0.01)) {
      throw new Error(`El ticket ${t.ticket} (${t.material}) cambió de saldo desde que se generó el recibo: el recibo le asigna ${window.formatearMoneda(montoAsignado)} y la cuenta tiene ${window.formatearMoneda(datosFrescos.saldo)}. No se aplicó ningún abono y el recibo sigue pendiente — genera un recibo nuevo desde CxP.`);
    }
    Object.assign(cxp, datosFrescos);
    // El doc fresco trae el proveedor tal como está guardado (p. ej. 'J.ENRIQUE'); en memoria y en el pago va el canónico.
    cxp.proveedor = window.normalizarProveedor(cxp.proveedor);
    cuentasFrescas.push(cxp);
  }
  return cuentasFrescas;
}

async function manejarConfirmarReciboPendiente() {
  if (!reciboPendienteSeleccionado || reciboPendienteEnCurso) return;
  const fecha = document.getElementById('rp-fecha').value;
  if (!fecha) {
    window.showError('La fecha es obligatoria');
    return;
  }
  // La forma que cuenta: se guarda en pagos.formaPago de cada documento y en el recibo final (EVE_FORMAS_PAGO.clasificarCaja).
  const referencia = document.getElementById('rp-referencia').value;
  const formaPago = referencia;
  const registradoPor = (window.EVE.currentUser && window.EVE.currentUser.username) || 'Admin';
  const esTransferencia = window.EVE_FORMAS_PAGO.esFormaTransferencia(formaPago);
  let referenciaTransferencia = '';
  let archivoComprobante = null;
  if (esTransferencia) {
    referenciaTransferencia = document.getElementById('rp-referencia-transferencia').value.trim();
    if (!referenciaTransferencia) {
      window.showError('La referencia de la transferencia es obligatoria');
      return;
    }
    const inputComprobante = document.getElementById('rp-comprobante-transferencia');
    archivoComprobante = inputComprobante.files && inputComprobante.files[0] ? inputComprobante.files[0] : null;
  }
  const boton = document.getElementById('rp-confirmar');
  // Dinero de la operación: el monto capturado (Admin con excedente) o el total del recibo.
  const montoOperacion = puedeEditarMontoRecibo() ? Number(document.getElementById('rp-monto').value) : reciboPendienteSeleccionado.montoTotal;
  await window.protegerContraDobleRegistro('pagos-recibo', async () => {
    // Mismo proveedor y mismo importe en el último minuto: no se ejecuta (doble clic o doble captura).
    if (window.bloquearPagoRepetido('proveedor', reciboPendienteSeleccionado.proveedor, montoOperacion)) return false;
    reciboPendienteEnCurso = true;
    const restaurarBoton = window.marcarBotonGuardando(boton);
    try {
      const recibo = reciboPendienteSeleccionado;
      const cuentasFrescas = await revalidarYObtenerCuentasFrescas(recibo);
      // cuentasFrescas[i] es la cuenta del renglón i (nunca se empareja por ticket). Antes de escribir CUALQUIER abono se
      // verifica todo el recibo: así un renglón inválido no deja el pago a medias.
      const montosAsignados = recibo.tickets.map((t, i) => {
        const cxp = cuentasFrescas[i];
        const montoAsignado = Number(t.montoAsignado !== undefined ? t.montoAsignado : t.monto);
        if (!cxp || !cuentaCoincideConRenglon(cxp, recibo.proveedor, t)) {
          throw new Error(`La cuenta del ticket ${t.ticket} (${t.material}) no coincide con el recibo en proveedor, ticket y material. No se ejecutó el pago.`);
        }
        if (!Number.isFinite(montoAsignado) || montoAsignado <= 0 || montoAsignado > cxp.saldo + 0.01) {
          throw new Error(`Monto asignado inválido para el ticket ${t.ticket}. No se ejecutó el pago.`);
        }
        return montoAsignado;
      });
      // El excedente solo existe para Admin con escritura en CxP; para los demás el monto sigue siendo el del recibo. Los topes por ticket de
      // arriba no cambian: el excedente nunca se reparte a los tickets, va como saldo a favor.
      const sumaAsignada = window.redondearCentavos(montosAsignados.reduce((suma, m) => suma + m, 0));
      let excedente = 0;
      if (puedeEditarMontoRecibo()) {
        const montoPagado = Number(document.getElementById('rp-monto').value);
        if (!Number.isFinite(montoPagado) || montoPagado < recibo.montoTotal - 0.005) {
          throw new Error(`El monto a pagar debe ser un número mayor o igual al total del recibo (${window.formatearMoneda(recibo.montoTotal)}). No se ejecutó el pago.`);
        }
        excedente = window.redondearCentavos(montoPagado - sumaAsignada);
      }
      const grupoPagoId = window.EVE_CXP.generarGrupoPagoId();
      const ticketsPDF = [];
      let totalAplicado = 0;
      for (const [i, t] of recibo.tickets.entries()) {
        const cxp = cuentasFrescas[i];
        const montoAsignado = montosAsignados[i];
        const abono = {
          monto: montoAsignado, fecha, referencia, registradoPor,
          fechaRegistro: new Date().toISOString(), abonoId: window.EVE_CXP.generarAbonoId(), grupoPagoId
        };
        const cambios = window.EVE_CXP.aplicarAbono(cxp, abono);
        await window.actualizarDato('cuentas_por_pagar', cxp.id, cambios);
        const registroPago = {
          ticket: cxp.ticket,
          proveedor: cxp.proveedor,
          material: cxp.material,
          kg: cxp.kg,
          precioPorKg: cxp.precioEfectivo,
          pagado: montoAsignado,
          total: cxp.total,
          iva: window.calcularIvaProrrateado(montoAsignado, cxp.total, cxp.iva),
          fecha,
          origen: 'recibo_pendiente',
          grupoPagoId,
          formaPago
        };
        const idPago = await window.guardarDato('pagos', registroPago);
        insertarRegistroEnMemoria({ id: idPago, ...registroPago, fechaRegistro: new Date().toISOString() });
        Object.assign(cxp, cambios);
        window.EVE_CXP.deseleccionarProveedor(cxp.proveedor);
        ticketsPDF.push({ ticket: cxp.ticket, material: cxp.material, kg: cxp.kg, precio: cxp.precioEfectivo, monto: montoAsignado, saldo: cambios.saldo });
        totalAplicado += montoAsignado;
      }
      // Solo lo que realmente quedó como saldo a favor; es lo que se imprime como anticipo en el recibo.
      let anticipoRegistrado = 0;
      if (excedente > 0.01) {
        // Los abonos a los tickets ya están escritos; si el anticipo falla no se revierten, se avisa para registrarlo a mano.
        const proveedorAnticipo = window.normalizarProveedor(recibo.proveedor);
        let saldoGuardado = false;
        try {
          await window.EVE_CXP.guardarSaldoAFavor(proveedorAnticipo, {
            monto: excedente, fecha, motivo: 'Anticipo en recibo', grupoPagoId
          });
          saldoGuardado = true;
          anticipoRegistrado = excedente;
        } catch (errorSaldo) {
          window.showError(`Los tickets se pagaron, pero el anticipo de ${window.formatearMoneda(excedente)} NO se registró como saldo a favor: ${errorSaldo.message}. Regístralo manualmente.`);
        }
        if (saldoGuardado) {
          try {
            const registroAnticipo = {
              ticket: '',
              proveedor: proveedorAnticipo,
              material: '',
              kg: 0,
              precioPorKg: 0,
              total: 0,
              pagado: excedente,
              nota: 'Anticipo - saldo a favor',
              fecha,
              origen: 'anticipo',
              revertido: false,
              grupoPagoId,
              formaPago
            };
            const idAnticipo = await window.guardarDato('pagos', registroAnticipo);
            insertarRegistroEnMemoria({ id: idAnticipo, ...registroAnticipo, fechaRegistro: new Date().toISOString() });
          } catch (errorPago) {
            window.showError(`El anticipo de ${window.formatearMoneda(excedente)} quedó como saldo a favor, pero no se pudo registrar en Pagos: ${errorPago.message}`);
          }
        }
      }
      window.registrarPagoReciente('proveedor', recibo.proveedor, window.redondearCentavos(totalAplicado + anticipoRegistrado));
      const indiceCache = recibosPendientesCache.findIndex((r) => r.id === recibo.id);
      if (indiceCache !== -1) recibosPendientesCache.splice(indiceCache, 1);
      renderizarListaRecibosPendientes();
      cerrarModalReciboPendiente();

      if (esTransferencia) {
        const reciboFinal = {
          proveedor: recibo.proveedor,
          grupoPagoId,
          tickets: ticketsPDF,
          totalPago: totalAplicado,
          anticipo: anticipoRegistrado,
          dineroEntregado: dineroEntregadoRecibo(totalAplicado, anticipoRegistrado),
          fecha,
          formaPago,
          referenciaTransferencia,
          registradoPor,
          timestamp: new Date().toISOString()
        };
        if (archivoComprobante) {
          reciboFinal.comprobanteBase64 = await comprimirImagenComprobante(archivoComprobante);
        }
        await window.guardarDato('recibos_pago', reciboFinal);
        window.marcarReciboDePagoGuardado(grupoPagoId);
        await window.actualizarDato('recibos_pendientes', recibo.id, { estado: 'completado' });
        window.EVE_CXP.generarPDFRecibo(reciboFinal, true);
        window.showSuccess('Recibo generado y guardado');
      } else {
        contextoFirmaPendiente = {
          reciboPendienteId: recibo.id,
          proveedor: recibo.proveedor,
          tickets: ticketsPDF,
          totalPago: totalAplicado,
          anticipo: anticipoRegistrado,
          fecha,
          grupoPagoId,
          registradoPor,
          formaPago
        };
        abrirModalFirmaPendiente();
      }
    } catch (error) {
      window.showError(error.message);
      return false;
    } finally {
      reciboPendienteEnCurso = false;
      restaurarBoton();
    }
  });
}

function crearModalFirmaPendiente() {
  const overlay = document.createElement('div');
  overlay.id = 'rp-firma-modal-overlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal">
      <h3>Firma del recibo</h3>
      <p>El pago ya fue ejecutado. Captura la firma para generar el recibo final.</p>
      <div id="rp-firma-pad-contenedor"></div>
      <button type="button" id="rp-firma-guardar" class="btn-primary">Guardar firma y generar recibo</button>
    </div>
  `;
  overlay.querySelector('#rp-firma-guardar').addEventListener('click', manejarGuardarFirmaPendiente);
  return overlay;
}

function abrirModalFirmaPendiente() {
  const contenedor = document.getElementById('rp-firma-pad-contenedor');
  contenedor.innerHTML = '';
  padFirmaPendienteActual = window.EVE_CXP.crearPadFirma();
  contenedor.appendChild(padFirmaPendienteActual.elemento);
  document.getElementById('rp-firma-modal-overlay').classList.add('open');
}

function cerrarModalFirmaPendiente() {
  document.getElementById('rp-firma-modal-overlay').classList.remove('open');
  padFirmaPendienteActual = null;
}

async function manejarGuardarFirmaPendiente() {
  if (!contextoFirmaPendiente || !padFirmaPendienteActual || firmaPendienteEnCurso) return;
  if (padFirmaPendienteActual.estaVacio()) {
    window.showError('La firma es obligatoria');
    return;
  }
  const boton = document.getElementById('rp-firma-guardar');
  await window.protegerContraDobleRegistro('pagos-recibo-firma', async () => {
    // El recibo de este pago ya se guardó (segundo clic o reintento): no se escribe otro.
    if (window.reciboDePagoYaGuardado(contextoFirmaPendiente.grupoPagoId)) {
      contextoFirmaPendiente = null;
      cerrarModalFirmaPendiente();
      window.showError('El recibo de este pago ya se guardó; no se duplicó');
      return false;
    }
    firmaPendienteEnCurso = true;
    const restaurarBoton = window.marcarBotonGuardando(boton);
    try {
      const recibo = {
        proveedor: contextoFirmaPendiente.proveedor,
        grupoPagoId: contextoFirmaPendiente.grupoPagoId,
        tickets: contextoFirmaPendiente.tickets,
        totalPago: contextoFirmaPendiente.totalPago,
        anticipo: contextoFirmaPendiente.anticipo,
        dineroEntregado: dineroEntregadoRecibo(contextoFirmaPendiente.totalPago, contextoFirmaPendiente.anticipo),
        fecha: contextoFirmaPendiente.fecha,
        formaPago: contextoFirmaPendiente.formaPago || 'Efectivo',
        firmaBase64: padFirmaPendienteActual.obtenerBase64(),
        registradoPor: contextoFirmaPendiente.registradoPor,
        timestamp: new Date().toISOString()
      };
      await window.guardarDato('recibos_pago', recibo);
      window.marcarReciboDePagoGuardado(recibo.grupoPagoId);
      await window.actualizarDato('recibos_pendientes', contextoFirmaPendiente.reciboPendienteId, { estado: 'completado' });
      window.EVE_CXP.generarPDFRecibo(recibo, true);
      contextoFirmaPendiente = null;
      cerrarModalFirmaPendiente();
      window.showSuccess('Recibo generado y guardado');
    } catch (error) {
      window.showError(error.message);
      return false;
    } finally {
      firmaPendienteEnCurso = false;
      restaurarBoton();
    }
  });
}

// Dinero entregado del recibo (Pago tickets + Quedó de anticipo) en centavos enteros. Se guarda en recibos_pago desde la Fase 2; los
// recibos anteriores no lo traen y el motor (EVE_ANTICIPOS) lo deriva igual.
function dineroEntregadoRecibo(totalPago, anticipo) {
  return (Math.round((Number(totalPago) || 0) * 100) + Math.round((Number(anticipo) || 0) * 100)) / 100;
}

function insertarRegistroEnMemoria(registro) {
  window.EVE.registrosPagos.push(registro);
}

function reemplazarRegistroEnMemoria(id, datos, camposAEliminar) {
  const lista = window.EVE.registrosPagos;
  const indice = lista.findIndex((r) => r.id === id);
  if (indice !== -1) {
    const actualizado = { ...lista[indice], ...datos };
    if (camposAEliminar) {
      camposAEliminar.forEach((campo) => delete actualizado[campo]);
    }
    lista[indice] = actualizado;
  }
}

function eliminarRegistroEnMemoria(id) {
  const lista = window.EVE.registrosPagos;
  const indice = lista.findIndex((r) => r.id === id);
  if (indice !== -1) {
    lista.splice(indice, 1);
  }
}

function actualizarTotalFormulario() {
  const kg = Number(document.getElementById('pg-kg').value) || 0;
  const precio = Number(document.getElementById('pg-precio').value) || 0;
  document.getElementById('pg-total').value = window.formatearMoneda(window.calcularImporte(kg, precio));
}

async function manejarEnvioFormulario(evento) {
  evento.preventDefault();
  const datos = {
    ticket: document.getElementById('pg-ticket').value.trim(),
    proveedor: document.getElementById('pg-proveedor').value.trim().toUpperCase(),
    material: document.getElementById('pg-material').value.trim().toUpperCase(),
    kg: document.getElementById('pg-kg').value,
    precioPorKg: document.getElementById('pg-precio').value,
    pagado: document.getElementById('pg-pagado').value,
    fecha: document.getElementById('pg-fecha').value,
    abonoSaldoInicial: document.getElementById('pg-saldo-inicial').checked,
    formaPago: document.getElementById('pg-forma-pago').value
  };
  const nota = document.getElementById('pg-nota').value.trim();
  const pendientes = obtenerTicketsPendientes(datos.proveedor);
  if (!datos.abonoSaldoInicial && requiereNotaPorTicketSinCxp(datos.ticket, pendientes) && !nota) {
    window.showError('Este ticket no está en Cuentas por Pagar — agrega una nota explicando el motivo');
    return;
  }
  const botonGuardar = (evento && evento.submitter) || document.querySelector('#pagos-form button[type="submit"]');
  await window.protegerContraDobleRegistro('pagos', async () => {
    // Mismo proveedor y mismo importe en el último minuto: no se guarda (doble clic o doble captura).
    if (window.bloquearPagoRepetido('proveedor', datos.proveedor, datos.pagado)) return false;
    const restaurarBoton = window.marcarBotonGuardando(botonGuardar);
    try {
      const registro = construirRegistroDesdeFormulario(datos);
      if (nota) registro.nota = nota;
      // Forma de pago del pago manual (no tiene recibo de pago): ¿Dónde está el dinero? la usa para separar efectivo y bancos.
      registro.formaPago = String(datos.formaPago || '').trim() || 'Efectivo';
      const cxpVinculada = window.EVE_CXP && !registro.abonoSaldoInicial
        ? window.EVE.cuentasPorPagar.find((c) => String(c.ticket) === String(registro.ticket))
        : null;
      registro.iva = cxpVinculada ? window.calcularIvaProrrateado(registro.pagado, cxpVinculada.total, cxpVinculada.iva) : 0;
      // Aviso (no bloqueo) de posible duplicado: 4 o más campos iguales, o mismo ticket + proveedor + material.
      const revision = await window.revisarPosibleDuplicado('pagos', registro);
      if (!revision.continuar) return false;
      if (revision.confirmado) registro.duplicadoConfirmado = true;
      const id = await window.guardarDato('pagos', registro);
      insertarRegistroEnMemoria({ id, ...registro, fechaRegistro: new Date().toISOString() });
      window.registrarPagoReciente('proveedor', registro.proveedor, registro.pagado);

      if (cxpVinculada) {
        const usuario = (window.EVE.currentUser && window.EVE.currentUser.username) || 'Admin';
        window.EVE_CXP.actualizarAbonoCxP(cxpVinculada.id, {
          monto: registro.pagado,
          fecha: registro.fecha,
          referencia: 'Registrado desde Pagos',
          registradoPor: usuario,
          fechaRegistro: new Date().toISOString()
        }).catch((error) => console.error('No se pudo actualizar la CxP vinculada', error));
      }

      if (registro.abonoSaldoInicial && window.EVE_CXP && window.EVE_CXP.aplicarAbonoASaldosIniciales) {
        await window.EVE_CXP.aplicarAbonoASaldosIniciales(registro.proveedor, registro.pagado, registro.fecha)
          .catch((error) => console.error('No se pudo descontar el saldo inicial', error));
      }

      document.getElementById('pagos-form').reset();
      document.getElementById('pg-fecha').value = window.obtenerFechaMexico();
      document.getElementById('pg-total').value = '';
      document.getElementById('pg-nota').value = '';
      actualizarModoSaldoInicial();
      actualizarDatalists();
      actualizarRequeridoNota();
      renderizarVista();
      window.showSuccess('Pago guardado');
    } catch (error) {
      window.showError(error.message);
      return false;
    } finally {
      restaurarBoton();
    }
  });
}

function aplicarResultadoVoz(texto) {
  let datos;
  try {
    datos = window.parsePagos(texto);
  } catch (error) {
    window.showError(error.message);
    return;
  }
  document.getElementById('pg-ticket').value = datos.ticket;
  document.getElementById('pg-proveedor').value = datos.proveedor;
  document.getElementById('pg-material').value = datos.material;
  document.getElementById('pg-kg').value = datos.kg;
  document.getElementById('pg-precio').value = datos.precioPorKg;
  document.getElementById('pg-pagado').value = datos.pagado;
  actualizarTotalFormulario();
  actualizarRequeridoNota();
  window.showSuccess('Datos reconocidos, revisa y guarda');
}

// Con "Abono a saldo inicial" marcado se ocultan (y dejan de ser obligatorios) ticket, material, kg, precio y total.
function actualizarModoSaldoInicial() {
  const marcado = document.getElementById('pg-saldo-inicial').checked;
  ['pg-ticket', 'pg-material', 'pg-kg', 'pg-precio'].forEach((id) => {
    const campo = document.getElementById(id);
    campo.style.display = marcado ? 'none' : '';
    campo.required = !marcado;
  });
  document.getElementById('pg-total').style.display = marcado ? 'none' : '';
  actualizarRequeridoNota();
}

function crearFormulario() {
  const form = document.createElement('form');
  form.id = 'pagos-form';
  form.className = 'card destaraje-form';
  form.innerHTML = `
    <div class="form-grid">
      <input type="text" id="pg-ticket" placeholder="Ticket" required>
      <input type="text" id="pg-proveedor" placeholder="Proveedor" list="dl-pagos-proveedores" required>
      <input type="text" id="pg-material" placeholder="Material" list="dl-pagos-materiales" required>
      <input type="number" id="pg-kg" placeholder="Kg" step="0.01" required>
      <input type="number" id="pg-precio" placeholder="Precio/Kg" step="0.0001" min="0" required>
      <input type="number" id="pg-pagado" placeholder="Pagado" step="0.01" required>
      <input type="date" id="pg-fecha" required>
      <select id="pg-forma-pago" title="Forma de pago" required>${window.EVE_FORMAS_PAGO.opcionesFormaPagoHTML()}</select>
      <input type="text" id="pg-total" placeholder="Total" disabled>
      <input type="text" id="pg-nota" placeholder="Nota (requerida si el ticket no está en CxP)">
      <label><input type="checkbox" id="pg-saldo-inicial"> Abono a saldo inicial</label>
    </div>
    <datalist id="dl-pagos-proveedores"></datalist>
    <datalist id="dl-pagos-materiales"></datalist>
    <button type="submit" class="btn-primary">Guardar</button>
  `;
  form.querySelector('#pg-fecha').value = window.obtenerFechaMexico();
  form.querySelector('#pg-kg').addEventListener('input', actualizarTotalFormulario);
  form.querySelector('#pg-precio').addEventListener('input', actualizarTotalFormulario);
  form.querySelector('#pg-proveedor').addEventListener('input', () => {
    actualizarRequeridoNota();
  });
  form.querySelector('#pg-ticket').addEventListener('input', actualizarRequeridoNota);
  form.querySelector('#pg-saldo-inicial').addEventListener('change', actualizarModoSaldoInicial);
  form.addEventListener('submit', manejarEnvioFormulario);
  form.appendChild(window.crearBotonVoz(aplicarResultadoVoz));
  return form;
}


function actualizarTotalEdicion() {
  const kg = Number(document.getElementById('pge-kg').value) || 0;
  const precio = Number(document.getElementById('pge-precio').value) || 0;
  document.getElementById('pge-total').value = window.formatearMoneda(window.calcularImporte(kg, precio));
}

// El pago que se edita conserva su tipo: un abono a saldo inicial sigue siéndolo (sin ticket, material, kg ni precio).
function editandoAbonoSaldoInicial() {
  const registro = window.EVE.registrosPagos.find((r) => r.id === editandoId);
  return !!(registro && registro.abonoSaldoInicial);
}

function actualizarRequeridoNotaEdicion() {
  if (editandoAbonoSaldoInicial()) {
    document.getElementById('pge-nota').required = false;
    return;
  }
  const proveedor = document.getElementById('pge-proveedor').value.trim().toUpperCase();
  const ticket = document.getElementById('pge-ticket').value.trim();
  const pendientes = obtenerTicketsPendientes(proveedor);
  document.getElementById('pge-nota').required = requiereNotaPorTicketSinCxp(ticket, pendientes);
}

async function manejarEnvioEdicion(evento) {
  evento.preventDefault();
  const datos = {
    ticket: document.getElementById('pge-ticket').value.trim(),
    proveedor: document.getElementById('pge-proveedor').value.trim().toUpperCase(),
    material: document.getElementById('pge-material').value.trim().toUpperCase(),
    kg: document.getElementById('pge-kg').value,
    precioPorKg: document.getElementById('pge-precio').value,
    pagado: document.getElementById('pge-pagado').value,
    fecha: document.getElementById('pge-fecha').value,
    abonoSaldoInicial: editandoAbonoSaldoInicial()
  };
  const anterior = window.EVE.registrosPagos.find((r) => r.id === editandoId);
  const motivo = document.getElementById('pge-motivo').value.trim();
  const nota = document.getElementById('pge-nota').value.trim();
  const pendientes = obtenerTicketsPendientes(datos.proveedor);
  if (!datos.abonoSaldoInicial && requiereNotaPorTicketSinCxp(datos.ticket, pendientes) && !nota) {
    window.showError('Este ticket no está en Cuentas por Pagar — agrega una nota explicando el motivo');
    return;
  }
  if (anterior && pagoTieneVinculoActivo(anterior.grupoPagoId)) {
    if (Number(datos.pagado) !== Number(anterior.pagado)) {
      window.showError('Este pago está vinculado a una cuenta por pagar o a un saldo a favor activo. Para corregir el monto, revierte el abono desde CxP y vuelve a registrar el pago con el monto correcto — no lo edites directamente aquí.');
      return;
    }
    if (datos.ticket !== anterior.ticket) {
      window.showError('Este pago está vinculado a una cuenta específica por CxP. Cambiar el ticket rompería la trazabilidad entre el pago y esa cuenta — revierte el abono desde CxP y vuelve a capturar el pago con el ticket correcto.');
      return;
    }
  }
  // Ticket con abonos vigentes en CxP: kg, material y precio no se editan aquí (Admin → Ajustar ticket; los demás → aviso).
  const cuentaConPagos = anterior && window.EVE_AJUSTAR_TICKET ? window.EVE_AJUSTAR_TICKET.cuentaQueBloqueaEdicion(anterior, datos) : null;
  if (cuentaConPagos) {
    cerrarModalEdicion();
    window.EVE_AJUSTAR_TICKET.abrirOAvisar(cuentaConPagos, { alTerminar: () => renderizarVista() });
    return;
  }
  try {
    const registro = construirRegistroDesdeFormulario(datos);
    if (nota) registro.nota = nota;
    const registroParaGuardar = { ...registro };
    if (!nota) {
      registroParaGuardar.nota = firebase.firestore.FieldValue.delete();
    }
    await window.actualizarDato('pagos', editandoId, registroParaGuardar);
    window.EVE_HISTORIAL.registrar({
      coleccion: 'pagos',
      registroId: editandoId,
      accion: 'edicion',
      valorAnterior: anterior ? { ticket: anterior.ticket, proveedor: anterior.proveedor, material: anterior.material, kg: anterior.kg, precioPorKg: anterior.precioPorKg, total: anterior.total, pagado: anterior.pagado, fecha: anterior.fecha } : null,
      valorNuevo: registro,
      motivo
    });
    document.getElementById('pge-motivo').value = '';
    reemplazarRegistroEnMemoria(editandoId, registro, nota ? null : ['nota']);
    cerrarModalEdicion();
    actualizarDatalists();
    renderizarVista();
    window.showSuccess('Pago actualizado');
  } catch (error) {
    window.showError(error.message);
  }
}

function crearModalEdicion() {
  const overlay = document.createElement('div');
  overlay.id = 'pagos-modal-overlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal">
      <h3>Editar pago</h3>
      <form id="pagos-edit-form">
        <input type="text" id="pge-ticket" placeholder="Ticket" required>
        <input type="text" id="pge-proveedor" placeholder="Proveedor" list="dl-pagos-proveedores" required>
        <input type="text" id="pge-material" placeholder="Material" list="dl-pagos-materiales" required>
        <input type="number" id="pge-kg" placeholder="Kg" step="0.01" required>
        <input type="number" id="pge-precio" placeholder="Precio/Kg" step="0.0001" min="0" required>
        <input type="number" id="pge-pagado" placeholder="Pagado" step="0.01" required>
        <input type="date" id="pge-fecha" required>
        <input type="text" id="pge-total" placeholder="Total" disabled>
        <input type="text" id="pge-nota" placeholder="Nota (requerida si el ticket no está en CxP)">
        <textarea id="pge-motivo" placeholder="Motivo del cambio (opcional)" rows="2" style="width:100%;padding:0.5rem;border:1px solid #ccc;border-radius:6px;font-family:inherit;font-size:0.9rem;resize:vertical"></textarea>
        <button type="submit" class="btn-primary">Guardar cambios</button>
        <button type="button" id="pge-cancelar" class="btn-secondary">Cancelar</button>
      </form>
    </div>
  `;
  overlay.querySelector('#pge-kg').addEventListener('input', actualizarTotalEdicion);
  overlay.querySelector('#pge-precio').addEventListener('input', actualizarTotalEdicion);
  overlay.querySelector('#pge-proveedor').addEventListener('input', actualizarRequeridoNotaEdicion);
  overlay.querySelector('#pge-ticket').addEventListener('input', actualizarRequeridoNotaEdicion);
  overlay.querySelector('#pagos-edit-form').addEventListener('submit', manejarEnvioEdicion);
  overlay.querySelector('#pge-cancelar').addEventListener('click', () => cerrarModalEdicion());
  return overlay;
}

function abrirModalEdicion(registro) {
  editandoId = registro.id;
  document.getElementById('pge-ticket').value = registro.ticket;
  document.getElementById('pge-proveedor').value = registro.proveedor;
  document.getElementById('pge-material').value = registro.material;
  document.getElementById('pge-kg').value = registro.kg;
  document.getElementById('pge-precio').value = registro.precioPorKg;
  document.getElementById('pge-pagado').value = registro.pagado;
  document.getElementById('pge-fecha').value = registro.fecha;
  document.getElementById('pge-nota').value = registro.nota || '';
  const esAbono = !!registro.abonoSaldoInicial;
  ['pge-ticket', 'pge-material', 'pge-kg', 'pge-precio'].forEach((id) => {
    const campo = document.getElementById(id);
    campo.style.display = esAbono ? 'none' : '';
    campo.required = !esAbono;
  });
  document.getElementById('pge-total').style.display = esAbono ? 'none' : '';
  actualizarTotalEdicion();
  actualizarRequeridoNotaEdicion();
  document.getElementById('pagos-modal-overlay').classList.add('open');
}

function cerrarModalEdicion() {
  document.getElementById('pagos-modal-overlay').classList.remove('open');
  editandoId = null;
}

function pagoTieneVinculoActivo(grupoPagoId) {
  if (!grupoPagoId) return false;
  const abonoVinculado = window.EVE.cuentasPorPagar.some((c) =>
    (c.abonos || []).some((a) => a.grupoPagoId === grupoPagoId)
  );
  if (abonoVinculado) return true;
  return window.EVE.proveedores.some((p) =>
    (p.saldoAFavor || []).some((m) => m.grupoPagoId === grupoPagoId && !m.revertido)
  );
}

async function confirmarEliminar(id) {
  const registro = window.EVE.registrosPagos.find((r) => r.id === id);
  if (registro && pagoTieneVinculoActivo(registro.grupoPagoId)) {
    window.showError('Este pago está vinculado a una cuenta por pagar o a un saldo a favor activo. Usa "Revertir" desde CxP en vez de "Eliminar" desde Pagos, para no dejar el otro lado huérfano sin trazabilidad.');
    return;
  }
  const motivo = window.prompt('¿Motivo de la eliminación? (opcional)');
  if (motivo === null) return;
  try {
    await window.eliminarDato('pagos', id);
    window.EVE_HISTORIAL.registrar({
      coleccion: 'pagos',
      registroId: id,
      accion: 'eliminacion',
      valorAnterior: registro ? { ticket: registro.ticket, proveedor: registro.proveedor, material: registro.material, kg: registro.kg, precioPorKg: registro.precioPorKg, total: registro.total, pagado: registro.pagado, fecha: registro.fecha } : null,
      valorNuevo: null,
      motivo
    });
    eliminarRegistroEnMemoria(id);
    actualizarDatalists();
    renderizarVista();
    window.showSuccess('Pago eliminado');
  } catch (error) {
    window.showError(error.message);
  }
}

Object.assign(window.EVE_PAGOS, {
  crearFormulario,
  crearModalEdicion,
  abrirModalEdicion,
  actualizarDatalists,
  confirmarEliminar
});

let tabActiva = 'hoy';
let filtros = { ticket: '', desde: '', hasta: '', proveedor: '', material: '', tipo: '' };

function crearTabsInternas() {
  const nav = document.createElement('div');
  nav.className = 'tabs destaraje-subtabs';
  const definiciones = [
    { id: 'hoy', nombre: 'Hoy' },
    { id: 'semana', nombre: 'Esta Semana' },
    { id: 'mes', nombre: 'Este Mes' },
    { id: 'ultimos30', nombre: 'Últimos 30 días' },
    { id: 'todos', nombre: 'Todos' }
  ];
  definiciones.forEach((def, indice) => {
    const boton = document.createElement('button');
    boton.className = 'tab' + (indice === 0 ? ' active' : '');
    boton.textContent = def.nombre;
    boton.dataset.tab = def.id;
    boton.addEventListener('click', () => {
      tabActiva = def.id;
      nav.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b === boton));
      renderizarVista();
    });
    nav.appendChild(boton);
  });
  return nav;
}

function crearBarraFiltros() {
  const div = document.createElement('div');
  div.id = 'pagos-filtros';
  div.className = 'card destaraje-filtros';
  div.style.display = 'none';
  const campos = [
    { id: 'pgf-ticket', etiqueta: 'Ticket', placeholder: 'Ticket', tipo: 'text' },
    { id: 'pgf-desde', etiqueta: 'Desde', placeholder: '', tipo: 'date' },
    { id: 'pgf-hasta', etiqueta: 'Hasta', placeholder: '', tipo: 'date' },
    { id: 'pgf-proveedor', etiqueta: 'Proveedor', placeholder: 'Proveedor', tipo: 'text' },
    { id: 'pgf-material', etiqueta: 'Material', placeholder: 'Material', tipo: 'text' }
  ];
  const actualizarFiltros = () => {
    filtros = {
      ticket: document.getElementById('pgf-ticket').value,
      desde: document.getElementById('pgf-desde').value,
      hasta: document.getElementById('pgf-hasta').value,
      proveedor: document.getElementById('pgf-proveedor').value,
      material: document.getElementById('pgf-material').value,
      tipo: document.getElementById('pgf-tipo').value
    };
    renderizarVista();
  };
  campos.forEach((campo) => {
    const contenedor = document.createElement('label');
    contenedor.className = 'filtro-campo';
    const etiqueta = document.createElement('span');
    etiqueta.textContent = campo.etiqueta;
    contenedor.appendChild(etiqueta);
    const input = document.createElement('input');
    input.type = campo.tipo;
    input.id = campo.id;
    input.placeholder = campo.placeholder;
    input.addEventListener('input', actualizarFiltros);
    contenedor.appendChild(input);
    div.appendChild(contenedor);
  });
  const contenedorTipo = document.createElement('label');
  contenedorTipo.className = 'filtro-campo';
  const etiquetaTipo = document.createElement('span');
  etiquetaTipo.textContent = 'Tipo de pago';
  contenedorTipo.appendChild(etiquetaTipo);
  const selectTipo = document.createElement('select');
  selectTipo.id = 'pgf-tipo';
  [['', 'Todos'], ['saldo-inicial', 'Solo abonos a saldo inicial'], ['sin-saldo-inicial', 'Sin abonos a saldo inicial']].forEach(([valor, texto]) => {
    const opcion = document.createElement('option');
    opcion.value = valor;
    opcion.textContent = texto;
    selectTipo.appendChild(opcion);
  });
  selectTipo.addEventListener('change', actualizarFiltros);
  contenedorTipo.appendChild(selectTipo);
  div.appendChild(contenedorTipo);
  return div;
}

function crearTabla() {
  const wrapper = document.createElement('div');
  wrapper.className = 'card destaraje-tabla-wrapper';
  const tabla = document.createElement('table');
  tabla.className = 'tabla-destaraje';
  tabla.innerHTML = `
    <thead>
      <tr><th data-tipo="ticket">Ticket</th><th data-tipo="texto">Proveedor</th><th data-tipo="texto">Material</th><th data-tipo="numero">Kg</th><th data-tipo="moneda">Precio/Kg</th><th data-tipo="moneda">Total</th><th data-tipo="moneda">Pagado</th><th data-tipo="fecha">Fecha</th><th></th></tr>
    </thead>
    <tbody id="pagos-tabla"></tbody>
  `;
  window.activarOrdenamiento(tabla);
  wrapper.appendChild(tabla);
  return wrapper;
}

function crearChip(texto, clase) {
  const span = document.createElement('span');
  span.className = 'chip ' + clase;
  span.textContent = texto;
  return span;
}

function construirFilaTabla(registro) {
  const fila = document.createElement('tr');
  const valores = [
    registro.ticket, registro.proveedor, registro.material,
    window.formatearKg(registro.kg, registro.material),
    window.formatearMonedaPrecio(registro.precioPorKg),
    window.formatearMoneda(registro.total),
    window.formatearMoneda(registro.pagado),
    registro.fecha
  ];
  valores.forEach((valor, indice) => {
    const celda = document.createElement('td');
    celda.textContent = valor;
    if (registro.revertido) celda.style.textDecoration = 'line-through';
    // El proveedor es la segunda columna: ahí va la etiqueta del abono a saldo inicial.
    if (indice === 1 && registro.abonoSaldoInicial) {
      celda.appendChild(document.createTextNode(' '));
      celda.appendChild(crearChip('Abono a saldo inicial', 'chip-ok'));
    }
    // Pagado (séptima columna): si parte del ticket se cubrió con anticipo en este mismo pago (Ajustar ticket subió el total), se
    // muestra al lado («+ $847.00 anticipo»). No se suma al Total Pagado ni al Flujo: pagado sigue siendo el efectivo.
    if (indice === 6 && !registro.revertido && window.EVE_AJUSTAR_TICKET) {
      const parteAnticipo = window.EVE_AJUSTAR_TICKET.parteAnticipoDelPago(registro);
      if (parteAnticipo > 0) {
        const extra = document.createElement('span');
        extra.className = 'pagos-parte-anticipo';
        extra.style.cssText = 'display:block;font-size:0.8rem;color:var(--gris-texto,#555)';
        extra.textContent = `+ ${window.formatearMoneda(parteAnticipo)} anticipo`;
        celda.appendChild(extra);
      }
    }
    fila.appendChild(celda);
  });
  const celdaAcciones = document.createElement('td');
  if (registro.revertido) {
    const chip = crearChip('↩️ Revertido', 'chip-error');
    chip.title = registro.revertidoMotivo
      ? `Motivo: ${registro.revertidoMotivo} (${window.formatearFecha(registro.fechaReversion)})`
      : 'Este pago fue revertido y no cuenta en los totales';
    celdaAcciones.appendChild(chip);
  } else if (window.puedeEscribir('pagos')) {
    const botonEditar = document.createElement('button');
    botonEditar.textContent = 'Editar';
    botonEditar.className = 'btn-secondary';
    botonEditar.addEventListener('click', () => abrirModalEdicion(registro));
    const botonEliminar = document.createElement('button');
    botonEliminar.textContent = 'Eliminar';
    botonEliminar.className = 'btn-secondary';
    botonEliminar.addEventListener('click', () => confirmarEliminar(registro.id));
    celdaAcciones.appendChild(botonEditar);
    celdaAcciones.appendChild(botonEliminar);
  }
  // Ticket con pagos aplicados en CxP: un Admin puede ajustar kg, material y precio sin tocar el pago (js/ajustar-ticket.js).
  if (!registro.revertido && registro.ticket && window.EVE_AJUSTAR_TICKET) {
    const cuenta = window.EVE_AJUSTAR_TICKET.cuentaDeRegistroPago(registro);
    const botonAjuste = window.EVE_AJUSTAR_TICKET.crearBoton(cuenta, { alTerminar: () => renderizarVista() });
    if (botonAjuste) celdaAcciones.appendChild(botonAjuste);
  }
  fila.appendChild(celdaAcciones);
  return fila;
}

function llenarTabla(registros) {
  const tbody = document.getElementById('pagos-tabla');
  tbody.innerHTML = '';
  if (registros.length === 0) {
    const fila = document.createElement('tr');
    const celda = document.createElement('td');
    celda.colSpan = 9;
    celda.textContent = 'Sin registros';
    fila.appendChild(celda);
    tbody.appendChild(fila);
    return;
  }
  registros.forEach((registro) => tbody.appendChild(construirFilaTabla(registro)));
}

function obtenerRegistrosParaTab() {
  let registros = window.EVE.registrosPagos.filter((r) => !r.revertido); // los revertidos no se listan (siguen en Firestore)
  if (tabActiva === 'hoy') {
    registros = filtrarPorHoy(registros, window.obtenerFechaMexico());
  } else if (tabActiva === 'semana') {
    registros = filtrarPorSemana(registros, window.obtenerInicioSemana());
  } else if (tabActiva === 'mes') {
    registros = filtrarPorMes(registros, window.obtenerInicioMes());
  } else if (tabActiva === 'ultimos30') {
    registros = registros.filter((r) => window.dentroDeUltimos30Dias(r.fecha));
  } else {
    registros = aplicarFiltrosTodos(registros, filtros);
  }
  return registros;
}

function renderizarStats(registros) {
  const registrosVigentes = registros.filter((r) => !r.revertido);
  const stats = calcularStats(registrosVigentes);
  const resumen = window.calcularResumenPagos(registrosVigentes) || { totalPagado: 0 };
  const contenedor = document.getElementById('pagos-stats');
  contenedor.innerHTML = '';
  const partes = [
    `Registros: ${stats.totalRegistros}`,
    `Total KG: ${stats.totalKg.toLocaleString('es-MX')}`,
    `Total Pagado: ${window.formatearMoneda(resumen.totalPagado)}`
  ];
  partes.forEach((texto) => {
    const span = document.createElement('span');
    span.textContent = texto;
    contenedor.appendChild(span);
  });
}

function construirItemMinistracion(ministracion) {
  const li = document.createElement('li');
  const texto = document.createElement('span');
  texto.textContent = `${window.formatearFecha(ministracion.fecha)} - ${window.formatearMoneda(ministracion.monto)}`;
  li.appendChild(texto);
  if (window.puedeEscribir('pagos')) {
    const botonEliminar = document.createElement('button');
    botonEliminar.textContent = '🗑️';
    botonEliminar.className = 'btn-secondary';
    botonEliminar.addEventListener('click', () => confirmarEliminarMinistracion(ministracion.id));
    li.appendChild(botonEliminar);
  }
  return li;
}

function llenarListaMinistraciones(ministraciones) {
  const lista = document.getElementById('lista-ministraciones');
  lista.innerHTML = '';
  if (ministraciones.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'Sin ministraciones esta semana';
    lista.appendChild(li);
    return;
  }
  ministraciones.forEach((m) => lista.appendChild(construirItemMinistracion(m)));
}

function renderizarControlFlujo() {
  const contenedor = document.getElementById('control-flujo');
  contenedor.style.display = tabActiva === 'semana' ? '' : 'none';
  if (tabActiva !== 'semana') return;
  const inicioSemana = window.obtenerInicioSemana();
  const pagosSemana = filtrarPorSemana(window.EVE.registrosPagos, inicioSemana);
  if (!window.MINISTRACIONES_ACTIVAS) {
    document.getElementById('cf-pagado').textContent = window.formatearMoneda(calcularControlFlujo(pagosSemana, []).totalPagado);
    return;
  }
  const ministracionesSemana = filtrarPorSemana(window.EVE.registrosMinistraciones, inicioSemana);
  const flujo = calcularControlFlujo(pagosSemana, ministracionesSemana);
  document.getElementById('cf-ministrado').textContent = `Total Ministrado: ${window.formatearMoneda(flujo.totalMinistrado)}`;
  document.getElementById('cf-pagado').textContent = `Total Pagado: ${window.formatearMoneda(flujo.totalPagado)}`;
  document.getElementById('cf-saldo').textContent = `Saldo Disponible: ${window.formatearMoneda(flujo.saldoDisponible)}`;
  document.getElementById('cf-ejecutado').textContent = `% Ejecutado: ${flujo.porcentajeEjecutado.toFixed(0)}%`;
  llenarListaMinistraciones(ministracionesSemana);
}

function renderizarVista() {
  document.getElementById('pagos-filtros').style.display = tabActiva === 'todos' ? '' : 'none';
  renderizarControlFlujo();
  const registros = obtenerRegistrosParaTab();
  renderizarStats(registros);
  llenarTabla(registros);
  actualizarVisibilidadBotonCapturaPagos();
}

// ===== Vista para captura (Hoy / Esta Semana) =====
// Reusa obtenerRegistrosParaTab() (mismos registros en memoria que ya usa el
// tab activo, sin otra consulta) y arma la config para el componente
// compartido window.VistaCaptura (ver js/vista-captura.js).
//
// Nota: registrosPagos (colección 'pagos') no guarda una "forma de pago" por
// registro — ese dato vive únicamente en la colección aparte 'recibos_pago'
// (un recibo por grupoPagoId, no por ticket, y los pagos manuales ni
// siquiera tienen grupoPagoId). Cruzarlo implicaría otra consulta y
// prorratear montos, así que la tabla y el resumen de esta vista muestran
// Fecha/Proveedor/Ticket/Monto y el total pagado por proveedor, sin
// desglose por forma de pago.

const COLUMNAS_CAPTURA_PAGOS = [
  { clave: 'fecha', etiqueta: 'Fecha', ancho: '20%', truncar: true, formato: (valor) => window.formatearFecha(valor) },
  {
    clave: 'proveedor', etiqueta: 'Proveedor', ancho: '38%', truncar: false,
    formato: (valor, fila) => (fila && fila.abonoSaldoInicial ? `${valor} (Abono a saldo inicial)` : valor)
  },
  { clave: 'ticket', etiqueta: 'Ticket', ancho: '14%', truncar: true },
  { clave: 'formaPago', etiqueta: 'Forma de pago', ancho: '14%', truncar: true, formato: (valor) => window.EVE_FORMAS_PAGO.etiquetaFormaPago(valor, '—') },
  {
    clave: 'pagado', etiqueta: 'Monto', ancho: '14%', alineacion: 'right', truncar: true,
    formato: (valor) => window.formatearMoneda(valor)
  }
];

// Pestañas sin etiqueta propia (Este Mes, Últimos 30 días y Todos sin fechas): la del componente común.
function construirEtiquetaPeriodoCapturaPagos(tabId) {
  if (tabId !== 'hoy' && tabId !== 'semana' && !hayFiltroFechaActivoPagos()) return window.VistaCaptura.etiquetaPeriodo(tabId, filtros);
  const { desde, hasta } = window.obtenerRangoYEtiqueta(tabId, filtros);
  if (tabId === 'todos') {
    return construirEtiquetaDiaORango(desde, hasta);
  }
  const nombreTab = tabId === 'semana' ? 'Esta Semana' : 'Hoy';
  const rango = desde === hasta ? window.formatearFecha(desde) : `${window.formatearFecha(desde)} al ${window.formatearFecha(hasta)}`;
  return `${nombreTab} · ${rango}`;
}

// 'Día dd/mm/aaaa' si es una sola fecha (desde === hasta, o solo una de las
// dos viene llena), 'Del dd/mm/aaaa al dd/mm/aaaa' si es un rango real.
function construirEtiquetaDiaORango(desde, hasta) {
  if (desde && hasta && desde !== hasta) {
    return `Del ${window.formatearFecha(desde)} al ${window.formatearFecha(hasta)}`;
  }
  const fecha = desde || hasta;
  return `Día ${window.formatearFecha(fecha)}`;
}

// Filtro por FECHA activo en 'Todos' (desde y/o hasta), a diferencia de
// filtrar solo por ticket, proveedor o material.
function hayFiltroFechaActivoPagos() {
  return Boolean(filtros.desde || filtros.hasta);
}

function construirResumenProveedorCapturaPagos(registros) {
  const mapa = new Map();
  registros.forEach((registro) => {
    mapa.set(registro.proveedor, (mapa.get(registro.proveedor) || 0) + (Number(registro.pagado) || 0));
  });
  return Array.from(mapa.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([proveedor, total]) => ({ label: proveedor, valor: window.formatearMoneda(total) }));
}

function abrirVistaCapturaPagos() {
  const registros = obtenerRegistrosParaTab().filter((registro) => !registro.revertido);
  const hayRegistros = registros.length > 0;
  const totalPagado = registros.reduce((suma, r) => suma + (Number(r.pagado) || 0), 0);

  window.VistaCaptura.abrir({
    titulo: 'Pagos',
    periodo: construirEtiquetaPeriodoCapturaPagos(tabActiva),
    kpis: hayRegistros ? [
      { label: 'Registros', valor: calcularStats(registros).totalRegistros.toLocaleString('es-MX') },
      { label: 'Total pagado', valor: window.formatearMoneda(totalPagado) }
    ] : undefined,
    resumenTitulo: 'Total pagado por proveedor',
    resumenFilas: hayRegistros ? construirResumenProveedorCapturaPagos(registros) : undefined,
    resumenEtiquetaLabel: 'Proveedor',
    resumenEtiquetaValor: 'Total',
    columnas: COLUMNAS_CAPTURA_PAGOS,
    // Detalle plano (sin agrupar por día) ordenado por proveedor y ticket; los KPIs y el total por proveedor usan `registros` sin tocar.
    filas: hayRegistros ? window.ordenarPorProveedorTicket(registros, 'proveedor', 'ticket', 'fecha') : undefined,
    vacioMensaje: 'Sin pagos en este periodo'
  });
}

// Visible en todas las pestañas (sin registros, la vista muestra su mensaje de vacío).
function actualizarVisibilidadBotonCapturaPagos() {
  const boton = document.getElementById('btn-vista-captura-pagos');
  if (boton) boton.style.display = '';
}

function crearBotonesExportar() {
  const div = document.createElement('div');
  div.className = 'destaraje-exportar';
  const acciones = [
    { texto: 'TXT', fn: () => window.exportarReportePagosTXT(tabActiva, filtros) },
    { texto: 'PDF', fn: () => window.exportarReportePagosPDF(tabActiva, filtros) },
    { texto: 'CSV', fn: () => window.exportarReportePagosCSV(tabActiva, filtros) }
  ];
  acciones.forEach((accion) => {
    const boton = document.createElement('button');
    boton.textContent = accion.texto;
    boton.className = 'btn-secondary';
    boton.addEventListener('click', accion.fn);
    div.appendChild(boton);
  });
  const botonCaptura = window.VistaCaptura.crearBoton({ id: 'btn-vista-captura-pagos' });
  botonCaptura.addEventListener('click', abrirVistaCapturaPagos);
  div.appendChild(botonCaptura);
  return div;
}

function crearControlFlujo() {
  const div = document.createElement('div');
  div.id = 'control-flujo';
  div.className = 'card control-flujo';
  if (!window.MINISTRACIONES_ACTIVAS) {
    div.innerHTML = `
      <h4>Pagado esta semana</h4>
      <div class="control-flujo-cifras"><span id="cf-pagado"></span></div>
    `;
    return div;
  }
  div.innerHTML = `
    <h4>Control de Flujo Semanal</h4>
    <div class="control-flujo-cifras">
      <span id="cf-ministrado"></span>
      <span id="cf-pagado"></span>
      <span id="cf-saldo"></span>
      <span id="cf-ejecutado"></span>
    </div>
    <h5>Detalle ministraciones:</h5>
    <ul id="lista-ministraciones" class="lista-ministraciones"></ul>
    ${window.puedeEscribir('pagos') ? '<button type="button" id="btn-registrar-ministracion" class="btn-primary">💵 Registrar Ministración</button>' : ''}
  `;
  if (window.puedeEscribir('pagos')) {
    div.querySelector('#btn-registrar-ministracion').addEventListener('click', abrirModalMinistracion);
  }
  return div;
}

function crearModalMinistracion() {
  const overlay = document.createElement('div');
  overlay.id = 'ministracion-modal-overlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal">
      <h3>Registrar Ministración</h3>
      <form id="ministracion-form">
        <input type="number" id="mn-monto" placeholder="Monto" step="0.01" required>
        <input type="date" id="mn-fecha" required>
        <button type="submit" class="btn-primary">Guardar</button>
        <button type="button" id="mn-cancelar" class="btn-secondary">Cancelar</button>
      </form>
    </div>
  `;
  overlay.querySelector('#ministracion-form').addEventListener('submit', manejarEnvioMinistracion);
  overlay.querySelector('#mn-cancelar').addEventListener('click', () => cerrarModalMinistracion());
  return overlay;
}

function abrirModalMinistracion() {
  document.getElementById('mn-monto').value = '';
  document.getElementById('mn-fecha').value = window.obtenerFechaMexico();
  document.getElementById('ministracion-modal-overlay').classList.add('open');
}

function cerrarModalMinistracion() {
  document.getElementById('ministracion-modal-overlay').classList.remove('open');
}

async function manejarEnvioMinistracion(evento) {
  evento.preventDefault();
  const datos = {
    monto: document.getElementById('mn-monto').value,
    fecha: document.getElementById('mn-fecha').value
  };
  await window.protegerContraDobleRegistro('ministraciones', async () => {
    try {
      const ministracion = construirMinistracionDesdeFormulario(datos);
      const id = await window.guardarDato('ministraciones', ministracion);
      window.EVE.registrosMinistraciones.push({ id, ...ministracion, fechaRegistro: new Date().toISOString() });
      cerrarModalMinistracion();
      renderizarControlFlujo();
      window.showSuccess('Ministración registrada');
    } catch (error) {
      window.showError(error.message);
      return false;
    }
  });
}

async function confirmarEliminarMinistracion(id) {
  if (!confirm('¿Eliminar esta ministración?')) return;
  try {
    await window.eliminarDato('ministraciones', id);
    const lista = window.EVE.registrosMinistraciones;
    const indice = lista.findIndex((r) => r.id === id);
    if (indice !== -1) lista.splice(indice, 1);
    renderizarControlFlujo();
    window.showSuccess('Ministración eliminada');
  } catch (error) {
    window.showError(error.message);
  }
}

function renderPagos(container) {
  tabActiva = 'hoy';
  filtros = { ticket: '', desde: '', hasta: '', proveedor: '', material: '', tipo: '' };
  editandoId = null;
  recibosPendientesCache = [];
  reciboPendienteSeleccionado = null;
  contextoFirmaPendiente = null;
  padFirmaPendienteActual = null;

  if (window.puedeEscribir('pagos')) {
    container.appendChild(crearFormulario());
    container.appendChild(crearPanelRecibosPendientes());
  }
  container.appendChild(crearTabsInternas());
  container.appendChild(crearBarraFiltros());
  container.appendChild(crearControlFlujo());
  const stats = document.createElement('div');
  stats.id = 'pagos-stats';
  stats.className = 'card destaraje-stats';
  container.appendChild(stats);
  container.appendChild(crearBotonesExportar());
  container.appendChild(crearTabla());
  container.appendChild(crearModalEdicion());
  if (window.MINISTRACIONES_ACTIVAS) container.appendChild(crearModalMinistracion());
  if (window.puedeEscribir('pagos')) {
    container.appendChild(crearModalReciboPendiente());
    container.appendChild(crearModalFirmaPendiente());
  }

  actualizarDatalists();
  if (window.puedeEscribir('pagos')) {
    cargarRecibosPendientes();
  }
  renderizarVista();
}

Object.assign(window.EVE_PAGOS, {
  confirmarEliminarMinistracion,
  dineroEntregadoRecibo,
  comprimirImagenComprobante
});

window.EVE_MODULES.pagos = { render: renderPagos };

})();
