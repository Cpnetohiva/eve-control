(function () {

// Finanzas › ¿Dónde está el dinero? (v3). Renglones del periodo, sin IVA y sin revertidos:
//   Dinero al inicio (acumulado del Flujo al día anterior) + Se cobró − Se pagó material − Se pagaron gastos ± Otros movimientos
//   = Dinero disponible al cierre, en efectivo y en bancos. Resultado del periodo = lo mismo sin el dinero al inicio.
// Las cifras salen de window.EVE_ANTICIPOS.calcularDondeEstaElDinero sobre los MISMOS movimientos del Flujo de efectivo
// (EVE_FLUJO.construirMovimientosFlujo: cobros agrupados por grupoPagoId, pagos de CxP / recibos, gastos y flujo_movimientos), así que el
// disponible se compara con el acumulado del Flujo al cierre del periodo (EVE_FLUJO.calcularAcumuladoAlCierre). Bancos = forma de pago transferencia (EVE_ANTICIPOS.clasificarCaja).
// Dentro de «Se pagó material» sigue el reporte de anticipos (dinero en manos de proveedores, EVE_ANTICIPOS.dondeEstaElDinero).
// Fuentes: recibos_pago (una lectura al abrir); pagos, proveedores, cobros, gastos, flujo_movimientos, cuentas por cobrar y ventas (window.EVE).

const A = () => window.EVE_ANTICIPOS;
const moneda = (v) => window.formatearMoneda(v);
const fecha = (f) => (f ? window.formatearFecha(f) : '—');
const centavos = (v) => Math.round((Number(v) || 0) * 100);

let filtros = { periodo: 'semana', desde: '', hasta: '' };
let recibosCargados = null;
let reporteActual = null;

async function cargarRecibos() {
  const snapshot = await window.db.collection('recibos_pago').get();
  return window.unificarProveedorEnRegistros(snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })));
}

// Salidas a proveedores del Flujo de efectivo (pagos de tickets sin IVA + anticipos) en el periodo, total y por proveedor, con el
// mismo construirMovimientosFlujo que la pantalla de Flujo. Los «Anticipo a proveedor» capturados a mano en Flujo van aparte.
function salidasProveedoresFlujo(desde, hasta) {
  const eve = window.EVE || {};
  const movimientos = window.EVE_FLUJO.construirMovimientosFlujo({
    pagos: eve.registrosPagos || [], movimientosManuales: eve.flujoMovimientos || [], cobros: [], gastos: []
  });
  const enRango = (m) => (!desde || m.fecha >= desde) && (!hasta || m.fecha <= hasta);
  const porProveedor = new Map();
  let totalC = 0;
  let manualesC = 0;
  movimientos.filter(enRango).forEach((m) => {
    if (m.origen === 'pago' || m.origen === 'anticipo') {
      totalC += centavos(m.salida);
      const n = window.normalizarProveedor(m.contraparte);
      porProveedor.set(n, (porProveedor.get(n) || 0) + centavos(m.salida));
    } else if (m.origen === 'manual' && m.tipoManual === 'Anticipo a proveedor') {
      manualesC += centavos(m.salida);
    }
  });
  return { total: totalC / 100, manuales: manualesC / 100, porProveedor };
}

function calcularReporte(recibos, filtrosReporte, hoy) {
  const eve = window.EVE || {};
  const fechaHoy = hoy || window.obtenerFechaMexico();
  const rango = A().rangoPeriodo(filtrosReporte.periodo, fechaHoy, filtrosReporte.desde, filtrosReporte.hasta);
  const reporte = A().dondeEstaElDinero({
    recibos, pagos: eve.registrosPagos || [], proveedores: eve.proveedores || [], desde: rango.desde, hasta: rango.hasta, hoy: fechaHoy
  });
  const flujo = salidasProveedoresFlujo(rango.desde, rango.hasta);
  const pagos = eve.registrosPagos || [];
  reporte.flujo = A().compararConFlujo(reporte.dineroEntregado, flujo.total, A().ivaPagosPeriodo(pagos, rango.desde, rango.hasta));
  reporte.flujo.anticiposManuales = flujo.manuales;
  // Proveedores cuyo Dinero entregado no coincide con sus salidas en Flujo (+ IVA): cualquier centavo es un error real.
  const nombres = new Set([...reporte.porProveedor.map((p) => p.proveedor), ...flujo.porProveedor.keys()]);
  reporte.flujo.diferenciasPorProveedor = Array.from(nombres).map((n) => {
    const entregado = (reporte.porProveedor.find((p) => p.proveedor === n) || { dineroEntregado: 0 }).dineroEntregado;
    const comparacion = A().compararConFlujo(entregado, (flujo.porProveedor.get(n) || 0) / 100, A().ivaPagosPeriodo(pagos, rango.desde, rango.hasta, n));
    return { proveedor: n, ...comparacion };
  }).filter((c) => !c.cuadra).sort((a, b) => a.proveedor.localeCompare(b.proveedor));
  reporte.v2 = calcularV2(recibos, rango.desde, rango.hasta);
  return reporte;
}

// Inicio, cobrado, material, gastos, otros, resultado y disponible (efectivo / bancos), más la comparación con el acumulado del Flujo al
// cierre del periodo (la misma función que usa la pantalla de Flujo de efectivo).
function calcularV2(recibos, desde, hasta) {
  const eve = window.EVE || {};
  const movimientos = window.EVE_FLUJO.construirMovimientosFlujo({
    cobros: eve.cobros || [], pagos: eve.registrosPagos || [], gastos: eve.gastos || [], movimientosManuales: eve.flujoMovimientos || [],
    cuentasPorCobrar: eve.cuentasPorCobrar || [], ventas: eve.ventas || [], recibosPago: recibos || []
  });
  const v2 = A().calcularDondeEstaElDinero(desde, hasta, {
    movimientosFlujo: movimientos, recibos: recibos || [], pagos: eve.registrosPagos || [], proveedores: eve.proveedores || []
  });
  v2.flujo = A().compararDisponibleConFlujo(v2.disponible.total, window.EVE_FLUJO.calcularAcumuladoAlCierre(movimientos, hasta), hasta || hoyMexico());
  return v2;
}

function hoyMexico() {
  return window.obtenerFechaMexico ? window.obtenerFechaMexico() : '';
}

function fuentesFaltantes() {
  const eve = window.EVE || {};
  const faltan = [];
  if (!Array.isArray(eve.registrosPagos)) faltan.push('pagos');
  if (!Array.isArray(eve.proveedores)) faltan.push('proveedores (saldo de anticipos)');
  if (!Array.isArray(eve.cobros)) faltan.push('cobros');
  if (!Array.isArray(eve.gastos)) faltan.push('gastos');
  if (!Array.isArray(eve.flujoMovimientos)) faltan.push('movimientos del Flujo');
  return faltan;
}

// ── Pantalla ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

function lineasBloque(r) {
  const lineas = [
    [`Anticipos al inicio${r.desde ? ` (al ${fecha(sumarDia(r.desde, -1))})` : ''}`, r.anticiposInicio, ''],
    ['+ Dinero entregado a proveedores', r.dineroEntregado, ''],
    ['− Pago tickets', r.pagoTickets, ''],
    ['− Uso de anticipo (sin dinero nuevo)', r.usoAnticipo, '']
  ];
  if (centavos(r.otrosAnticipos) !== 0) lineas.push(['+ Anticipos registrados sin recibo', r.otrosAnticipos, '']);
  lineas.push([`= Anticipos al final${r.hasta ? ` (al ${fecha(r.hasta)})` : ''} · dinero en manos de proveedores`, r.anticiposFinal, 'total']);
  return lineas;
}

function sumarDia(fechaISO, dias) {
  const f = new Date(`${fechaISO}T12:00:00Z`);
  f.setUTCDate(f.getUTCDate() + dias);
  return f.toISOString().slice(0, 10);
}

function textoComprobacionFlujo(f) {
  const base = `Salidas a proveedores en Flujo (sin IVA) ${moneda(f.salidasFlujo)} + IVA de esos pagos ${moneda(f.ivaPagos)} = ${moneda(f.flujoConIva)}`;
  return f.cuadra ? `${base} = Dinero entregado ${moneda(f.dineroEntregado)}. Cuadra.`
    : `${base}, pero Dinero entregado es ${moneda(f.dineroEntregado)}. Diferencia: ${moneda(f.diferencia)}.`;
}

function construirBloqueAnticipos(r) {
  const cont = document.createElement('div');
  cont.className = 'ded-anticipos';
  const subtitulo = document.createElement('h4');
  subtitulo.textContent = 'Dinero en manos de proveedores (anticipos)';
  cont.appendChild(subtitulo);

  const bloque = document.createElement('table');
  bloque.className = 'tabla-destaraje ded-bloque';
  bloque.style.cssText = 'max-width:640px;font-size:1.05rem';
  const cuerpo = document.createElement('tbody');
  lineasBloque(r).forEach(([etiqueta, monto, clase]) => {
    const fila = document.createElement('tr');
    if (clase) { fila.className = 'ded-total'; fila.style.fontWeight = '700'; fila.style.borderTop = '2px solid var(--azul-marino)'; }
    const c1 = document.createElement('td');
    c1.textContent = etiqueta;
    const c2 = document.createElement('td');
    c2.textContent = moneda(monto);
    c2.style.textAlign = 'right';
    fila.appendChild(c1);
    fila.appendChild(c2);
    cuerpo.appendChild(fila);
  });
  bloque.appendChild(cuerpo);
  cont.appendChild(bloque);

  if (!r.cuadra) {
    const alerta = document.createElement('p');
    alerta.className = 'ded-alerta-identidad';
    alerta.style.cssText = 'color:#c62828;font-weight:700';
    alerta.textContent = `Las cuentas no cierran: la suma da ${moneda(r.anticiposFinal - r.diferencia)} y el saldo de anticipos es ${moneda(r.anticiposFinal)}. Diferencia: ${moneda(r.diferencia)}.`;
    cont.appendChild(alerta);
  }

  const comprobacion = document.createElement('div');
  comprobacion.className = 'ded-comprobacion-flujo';
  comprobacion.style.cssText = `margin:1rem 0;padding:0.75rem;border-radius:8px;border:2px solid ${r.flujo.cuadra ? '#1a7f37' : '#c62828'};color:${r.flujo.cuadra ? '#1a7f37' : '#c62828'};font-weight:600`;
  comprobacion.textContent = `Comprobación con Flujo de efectivo: ${textoComprobacionFlujo(r.flujo)}`;
  cont.appendChild(comprobacion);
  if (r.flujo.diferenciasPorProveedor.length > 0) {
    const lista = document.createElement('ul');
    lista.className = 'ded-diferencias';
    r.flujo.diferenciasPorProveedor.forEach((d) => {
      const li = document.createElement('li');
      li.textContent = `${d.proveedor}: Dinero entregado ${moneda(d.dineroEntregado)} · Flujo + IVA ${moneda(d.flujoConIva)} · diferencia ${moneda(d.diferencia)}`;
      lista.appendChild(li);
    });
    cont.appendChild(lista);
  }
  if (centavos(r.flujo.anticiposManuales) !== 0) {
    const nota = document.createElement('p');
    nota.style.color = 'var(--gris-oscuro)';
    nota.textContent = `Aparte, en Flujo hay ${moneda(r.flujo.anticiposManuales)} capturados a mano como «Anticipo a proveedor»: no tienen recibo ni anticipo registrado en CxP.`;
    cont.appendChild(nota);
  }

  const titulo = document.createElement('h4');
  titulo.textContent = `Anticipos vivos por proveedor (al ${fecha(r.corte)})`;
  cont.appendChild(titulo);
  const tabla = document.createElement('table');
  tabla.className = 'tabla-destaraje ded-vivos';
  tabla.innerHTML = '<thead><tr><th data-tipo="texto">Proveedor</th><th data-tipo="moneda">Anticipo pendiente</th><th data-tipo="fecha">Anticipo más antiguo sin surtir</th><th data-tipo="numero">Días</th></tr></thead>';
  const tbody = document.createElement('tbody');
  if (r.vivos.length === 0) {
    const fila = document.createElement('tr');
    fila.innerHTML = '<td colspan="4">Ningún proveedor tiene anticipo pendiente</td>';
    tbody.appendChild(fila);
  }
  r.vivos.forEach((v) => {
    const fila = document.createElement('tr');
    [v.proveedor, moneda(v.pendiente), fecha(v.fechaMasAntigua), v.dias === null ? '—' : String(v.dias)].forEach((valor) => {
      const celda = document.createElement('td');
      celda.textContent = valor;
      fila.appendChild(celda);
    });
    tbody.appendChild(fila);
  });
  tabla.appendChild(tbody);
  const pie = document.createElement('tfoot');
  const filaPie = document.createElement('tr');
  filaPie.style.fontWeight = '700';
  ['Total', moneda(r.totalVivos), '', ''].forEach((valor) => { const c = document.createElement('td'); c.textContent = valor; filaPie.appendChild(c); });
  pie.appendChild(filaPie);
  tabla.appendChild(pie);
  cont.appendChild(tabla);
  return cont;
}

// Textos de los renglones grandes (pantalla, PDF y TXT usan los mismos).
const NOTA_NEGATIVO = 'Posible retiro o depósito entre caja y banco no registrado.';
function renglonesPrincipales(v2) {
  const filas = [
    { clave: 'inicio', titulo: 'Dinero al inicio del periodo', sub: v2.fechaInicio ? `al ${fecha(v2.fechaInicio)}` : '', b: v2.inicio, signo: '' },
    { clave: 'cobrado', titulo: 'Se cobró', sub: 'Dinero recibido de clientes', b: v2.cobrado, signo: '+' },
    { clave: 'material', titulo: 'Se pagó material', sub: 'Dinero entregado a proveedores', b: v2.material, signo: '−' },
    { clave: 'gastos', titulo: 'Se pagaron gastos', sub: '', b: v2.gastos, signo: '−' }
  ];
  if (window.EVE_ANTICIPOS.hayOtrosMovimientos(v2)) filas.push({ clave: 'otros', titulo: 'Otros movimientos', sub: 'Movimientos manuales del Flujo (sin saldo inicial; los traspasos entre cajas solo mueven efectivo y bancos)', b: v2.otros, signo: v2.otros.total < 0 ? '−' : '+' });
  filas.push({ clave: 'disponible', titulo: v2.hasta ? `Dinero disponible al ${fecha(v2.hasta)}` : 'Dinero disponible', sub: '', b: v2.disponible, signo: '=' });
  return filas;
}

function textoComprobacionDisponible(f) {
  const al = f.fechaCierre ? ` al ${fecha(f.fechaCierre)}` : '';
  return f.cuadra ? `Coincide con el acumulado del Flujo de efectivo${al} (${moneda(f.acumuladoFlujo)}).`
    : `No coincide con el acumulado del Flujo de efectivo${al} (${moneda(f.acumuladoFlujo)}). Diferencia: ${moneda(f.diferencia)}.`;
}

const etiquetaRenglon = (f) => `${f.signo} ${f.titulo}`.trim();
const textoResultado = (v2) => `Resultado del periodo: ${moneda(v2.resultadoPeriodo.total)}`;

function tablaSimple(clase, encabezados, filas, pie) {
  const tabla = document.createElement('table');
  tabla.className = `tabla-destaraje ${clase}`;
  const thead = document.createElement('thead');
  const trh = document.createElement('tr');
  encabezados.forEach(([texto, tipo]) => { const th = document.createElement('th'); th.textContent = texto; th.dataset.tipo = tipo; trh.appendChild(th); });
  thead.appendChild(trh);
  tabla.appendChild(thead);
  const tbody = document.createElement('tbody');
  if (filas.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = encabezados.length;
    td.textContent = 'Sin movimientos en el periodo';
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
  filas.forEach((valores) => {
    const tr = document.createElement('tr');
    valores.forEach((v) => { const td = document.createElement('td'); td.textContent = v; tr.appendChild(td); });
    tbody.appendChild(tr);
  });
  tabla.appendChild(tbody);
  if (pie) {
    const tfoot = document.createElement('tfoot');
    const tr = document.createElement('tr');
    tr.style.fontWeight = '700';
    pie.forEach((v) => { const td = document.createElement('td'); td.textContent = v; tr.appendChild(td); });
    tfoot.appendChild(tr);
    tabla.appendChild(tfoot);
  }
  return tabla;
}

function construirDetalle(clave, r) {
  const v2 = r.v2;
  const caja = document.createElement('div');
  caja.className = `ded-detalle ded-detalle-${clave}`;
  if (clave === 'inicio') {
    caja.appendChild(tablaSimple('ded-tabla-inicio', [['Caja', 'texto'], ['Importe', 'moneda']],
      [['Efectivo', moneda(v2.inicio.efectivo)], ['Bancos', moneda(v2.inicio.bancos)]], ['Total', moneda(v2.inicio.total)]));
    const nota = document.createElement('p');
    nota.style.cssText = 'color:var(--gris-oscuro);font-size:0.9rem';
    nota.textContent = `Acumulado del Flujo de efectivo desde el ${fecha(window.EVE_FLUJO.FLUJO_FECHA_INICIO)}${v2.fechaInicio ? ` hasta el ${fecha(v2.fechaInicio)}` : ''}, con el saldo inicial y todos los movimientos.`;
    caja.appendChild(nota);
  } else if (clave === 'cobrado') {
    caja.appendChild(tablaSimple('ded-tabla-cobrado', [['Fecha', 'fecha'], ['Cliente', 'texto'], ['Forma de pago', 'texto'], ['Dinero recibido', 'moneda']],
      v2.cobrado.detalle.map((c) => [fecha(c.fecha), c.cliente, c.formaPago, moneda(c.importe)]), ['Total', '', '', moneda(v2.cobrado.total)]));
  } else if (clave === 'material') {
    caja.appendChild(tablaSimple('ded-tabla-material',
      [['Proveedor', 'texto'], ['Pago tickets', 'moneda'], ['Quedó de anticipo', 'moneda'], ['Dinero entregado', 'moneda'], ['Efectivo', 'moneda'], ['Bancos', 'moneda'], ['Uso de anticipo (sin dinero nuevo)', 'moneda']],
      v2.material.detalle.map((p) => [p.proveedor, moneda(p.pagoTickets), moneda(p.quedoAnticipo), moneda(p.dineroEntregado), moneda(p.efectivo), moneda(p.bancos), moneda(p.usoAnticipo)]),
      ['Total', '', '', moneda(v2.material.total), moneda(v2.material.efectivo), moneda(v2.material.bancos), moneda(v2.material.usoAnticipo)]));
    const nota = document.createElement('p');
    nota.style.cssText = 'color:var(--gris-oscuro);font-size:0.9rem';
    nota.textContent = 'Dinero entregado = Pago tickets + Quedó de anticipo. El Uso de anticipo (sin dinero nuevo) es informativo y no suma: ese dinero se contó cuando se entregó el anticipo.';
    caja.appendChild(nota);
    caja.appendChild(construirBloqueAnticipos(r));
  } else if (clave === 'gastos') {
    caja.appendChild(tablaSimple('ded-tabla-gastos', [['Fecha', 'fecha'], ['Concepto', 'texto'], ['Beneficiario', 'texto'], ['Forma de pago', 'texto'], ['Importe', 'moneda']],
      v2.gastos.detalle.map((g) => [fecha(g.fecha), g.concepto, g.beneficiario, g.formaPago, moneda(g.importe)]), ['Total', '', '', '', moneda(v2.gastos.total)]));
  } else if (clave === 'otros') {
    caja.appendChild(tablaSimple('ded-tabla-otros', [['Fecha', 'fecha'], ['Tipo', 'texto'], ['Concepto', 'texto'], ['Contraparte', 'texto'], ['Importe', 'moneda']],
      v2.otros.detalle.map((o) => [fecha(o.fecha), o.tipo, o.concepto, o.contraparte, moneda(o.importe)]), ['Total', '', '', '', moneda(v2.otros.total)]));
  } else if (clave === 'disponible') {
    const lineas = renglonesPrincipales(v2).filter((f) => f.clave !== 'disponible');
    caja.appendChild(tablaSimple('ded-tabla-disponible', [['Concepto', 'texto'], ['Efectivo', 'moneda'], ['Bancos', 'moneda'], ['Total', 'moneda']],
      lineas.map((f) => [etiquetaRenglon(f), moneda(f.b.efectivo), moneda(f.b.bancos), moneda(f.b.total)]),
      [etiquetaRenglon(renglonesPrincipales(v2).find((f) => f.clave === 'disponible')), moneda(v2.disponible.efectivo), moneda(v2.disponible.bancos), moneda(v2.disponible.total)]));
  }
  return caja;
}

const abiertos = new Set();

function construirVista(r) {
  const v2 = r.v2;
  const cont = document.createElement('div');
  cont.className = 'ded-vista';
  renglonesPrincipales(v2).forEach((f) => {
    const renglon = document.createElement('div');
    renglon.className = `ded-renglon ded-renglon-${f.clave}`;
    renglon.style.cssText = `display:flex;flex-wrap:wrap;align-items:center;gap:0.5rem 1rem;padding:0.85rem 0;border-bottom:1px solid #e3e6eb;${f.clave === 'disponible' ? 'border-top:2px solid var(--azul-marino);' : ''}`;
    const textos = document.createElement('div');
    textos.style.cssText = 'flex:1 1 220px';
    if (f.signo) {
      const signo = document.createElement('span');
      signo.className = 'ded-renglon-signo';
      signo.style.cssText = 'font-size:1.15rem;font-weight:700;min-width:1.2rem';
      signo.textContent = f.signo;
      renglon.appendChild(signo);
    }
    const titulo = document.createElement('div');
    titulo.className = 'ded-renglon-titulo';
    titulo.style.cssText = 'font-size:1.15rem;font-weight:700';
    titulo.textContent = f.titulo;
    textos.appendChild(titulo);
    if (f.sub) {
      const sub = document.createElement('div');
      sub.style.cssText = 'color:var(--gris-oscuro);font-size:0.85rem';
      sub.textContent = f.sub;
      textos.appendChild(sub);
    }
    const monto = document.createElement('div');
    monto.className = 'ded-renglon-monto';
    monto.style.cssText = `font-size:1.4rem;font-weight:700;min-width:170px;text-align:right;${f.clave === 'disponible' && f.b.total < 0 ? 'color:#c62828' : ''}`;
    monto.textContent = moneda(f.b.total);
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'btn-secondary ded-ver-detalle';
    boton.textContent = abiertos.has(f.clave) ? 'Ocultar detalle' : 'Ver detalle';
    renglon.appendChild(textos);
    renglon.appendChild(monto);
    renglon.appendChild(boton);
    cont.appendChild(renglon);
    if (f.clave === 'disponible') {
      const cajas = document.createElement('div');
      cajas.className = 'ded-cajas';
      cajas.style.cssText = 'display:flex;gap:1.5rem;flex-wrap:wrap;margin:0.35rem 0 0.25rem;font-size:1.05rem';
      [['Efectivo', f.b.efectivo], ['Bancos', f.b.bancos]].forEach(([etiqueta, valor]) => {
        const s = document.createElement('span');
        s.className = `ded-caja-${etiqueta.toLowerCase()}`;
        s.textContent = `${etiqueta}: ${moneda(valor)}`;
        if (valor < 0) s.style.color = '#c62828';
        cajas.appendChild(s);
      });
      cont.appendChild(cajas);
      const resultado = document.createElement('p');
      resultado.className = 'ded-resultado-periodo';
      resultado.style.cssText = 'margin:0.15rem 0;color:var(--gris-oscuro);font-size:0.85rem';
      resultado.textContent = textoResultado(v2);
      cont.appendChild(resultado);
      if (f.b.hayNegativo) {
        const nota = document.createElement('p');
        nota.className = 'ded-nota-negativo';
        nota.style.cssText = 'margin:0.25rem 0;color:#b26a00;font-weight:600';
        nota.textContent = NOTA_NEGATIVO;
        cont.appendChild(nota);
      }
    }
    const detalle = construirDetalle(f.clave, r);
    detalle.style.display = abiertos.has(f.clave) ? '' : 'none';
    detalle.style.margin = '0.5rem 0 0.75rem';
    cont.appendChild(detalle);
    boton.addEventListener('click', () => {
      const abrir = detalle.style.display === 'none';
      detalle.style.display = abrir ? '' : 'none';
      boton.textContent = abrir ? 'Ocultar detalle' : 'Ver detalle';
      if (abrir) abiertos.add(f.clave); else abiertos.delete(f.clave);
    });
  });
  const comprobacion = document.createElement('div');
  comprobacion.className = 'ded-comprobacion-neto';
  comprobacion.style.cssText = `margin:1rem 0;padding:0.75rem;border-radius:8px;border:2px solid ${v2.flujo.cuadra ? '#1a7f37' : '#c62828'};color:${v2.flujo.cuadra ? '#1a7f37' : '#c62828'};font-weight:600`;
  comprobacion.textContent = `Dinero disponible ${moneda(v2.disponible.total)}: ${textoComprobacionDisponible(v2.flujo)}`;
  cont.appendChild(comprobacion);
  return cont;
}

// TXT con la misma estructura que la pantalla.
function generarTXT(r) {
  const v2 = r.v2;
  const L = ['¿DÓNDE ESTÁ EL DINERO?', `Del ${fecha(r.desde)} al ${fecha(r.hasta)} (sin IVA)`, ''];
  renglonesPrincipales(v2).forEach((f) => {
    L.push(`${etiquetaRenglon(f)}${f.clave === 'inicio' && v2.fechaInicio ? ` (al ${fecha(v2.fechaInicio)})` : ''}: ${moneda(f.b.total)}  (efectivo ${moneda(f.b.efectivo)} · bancos ${moneda(f.b.bancos)})`);
  });
  L.push(textoResultado(v2));
  if (v2.disponible.hayNegativo) L.push(NOTA_NEGATIVO);
  L.push(`Comprobación: ${textoComprobacionDisponible(v2.flujo)}`, '', 'SE COBRÓ');
  v2.cobrado.detalle.forEach((c) => L.push(`  ${fecha(c.fecha)}  ${c.cliente}  ${c.formaPago}  ${moneda(c.importe)}`));
  L.push('', 'SE PAGÓ MATERIAL (Dinero entregado = Pago tickets + Quedó de anticipo)');
  v2.material.detalle.forEach((p) => L.push(`  ${p.proveedor}  Dinero entregado ${moneda(p.dineroEntregado)} (tickets ${moneda(p.pagoTickets)} + anticipo ${moneda(p.quedoAnticipo)})${centavos(p.usoAnticipo) ? ` · Uso de anticipo (sin dinero nuevo) ${moneda(p.usoAnticipo)}` : ''}`));
  L.push('', 'SE PAGARON GASTOS');
  v2.gastos.detalle.forEach((g) => L.push(`  ${fecha(g.fecha)}  ${g.concepto}  ${g.beneficiario}  ${g.formaPago}  ${moneda(g.importe)}`));
  if (window.EVE_ANTICIPOS.hayOtrosMovimientos(v2)) {
    L.push('', 'OTROS MOVIMIENTOS');
    v2.otros.detalle.forEach((o) => L.push(`  ${fecha(o.fecha)}  ${o.tipo}  ${o.concepto}  ${moneda(o.importe)}`));
  }
  const texto = L.join('\n');
  if (window.descargarArchivo) window.descargarArchivo(new Blob([texto], { type: 'text/plain;charset=utf-8' }), `Donde_esta_el_dinero_${r.desde}_${r.hasta}.txt`);
  return texto;
}

// ── PDF ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

async function generarPDF(r) {
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF();
  const ancho = pdf.internal.pageSize.getWidth();
  const marca = (window.EVE_CXP && window.EVE_CXP.COLOR_MARCA_PDF) || [0, 29, 61];
  let logo = null;
  try { logo = window.cargarLogoEmpresa ? await window.cargarLogoEmpresa() : null; } catch (e) { logo = null; }
  if (logo) { const m = window.medidasLogoEmpresa(40, 20); pdf.addImage(logo, 'PNG', 14, 10, m.ancho, m.alto); }
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(17);
  pdf.text('¿DÓNDE ESTÁ EL DINERO?', ancho - 14, 18, { align: 'right' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(11);
  pdf.text(`Del ${fecha(r.desde)} al ${fecha(r.hasta)}`, ancho - 14, 25, { align: 'right' });
  const v2 = r.v2;
  pdf.autoTable({
    startY: 34,
    head: [['', 'Efectivo', 'Bancos', 'Total']],
    body: renglonesPrincipales(v2).map((f) => [`${etiquetaRenglon(f)}${f.clave === 'inicio' && v2.fechaInicio ? ` (al ${fecha(v2.fechaInicio)})` : ''}`, moneda(f.b.efectivo), moneda(f.b.bancos), moneda(f.b.total)]),
    headStyles: { fillColor: marca },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } }
  });
  let yv2 = pdf.lastAutoTable.finalY + 6;
  pdf.setFontSize(10);
  pdf.text(textoResultado(v2), 14, yv2);
  yv2 += 5;
  if (v2.disponible.hayNegativo) { pdf.text(NOTA_NEGATIVO, 14, yv2); yv2 += 5; }
  const lineasNeto = pdf.splitTextToSize(`Comprobación: ${textoComprobacionDisponible(v2.flujo)}`, ancho - 28);
  pdf.text(lineasNeto, 14, yv2);
  yv2 += lineasNeto.length * 5 + 2;
  pdf.autoTable({ startY: yv2, head: [['Se cobró', 'Cliente', 'Forma de pago', 'Dinero recibido']], body: v2.cobrado.detalle.map((c) => [fecha(c.fecha), c.cliente, c.formaPago, moneda(c.importe)]), headStyles: { fillColor: marca }, columnStyles: { 3: { halign: 'right' } } });
  pdf.autoTable({ startY: pdf.lastAutoTable.finalY + 4, head: [['Se pagó material', 'Pago tickets', 'Quedó de anticipo', 'Dinero entregado', 'Uso de anticipo (sin dinero nuevo)']], body: v2.material.detalle.map((p) => [p.proveedor, moneda(p.pagoTickets), moneda(p.quedoAnticipo), moneda(p.dineroEntregado), moneda(p.usoAnticipo)]), headStyles: { fillColor: marca }, columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } } });
  pdf.autoTable({ startY: pdf.lastAutoTable.finalY + 4, head: [['Se pagaron gastos', 'Concepto', 'Beneficiario', 'Forma de pago', 'Importe']], body: v2.gastos.detalle.map((g) => [fecha(g.fecha), g.concepto, g.beneficiario, g.formaPago, moneda(g.importe)]), headStyles: { fillColor: marca }, columnStyles: { 4: { halign: 'right' } } });
  if (window.EVE_ANTICIPOS.hayOtrosMovimientos(v2)) {
    pdf.autoTable({ startY: pdf.lastAutoTable.finalY + 4, head: [['Otros movimientos', 'Tipo', 'Concepto', 'Importe']], body: v2.otros.detalle.map((o) => [fecha(o.fecha), o.tipo, o.concepto, moneda(o.importe)]), headStyles: { fillColor: marca }, columnStyles: { 3: { halign: 'right' } } });
  }
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.text('Dinero en manos de proveedores (anticipos)', 14, pdf.lastAutoTable.finalY + 8);
  pdf.setFont('helvetica', 'normal');
  pdf.autoTable({
    startY: pdf.lastAutoTable.finalY + 11,
    body: lineasBloque(r).map(([etiqueta, monto]) => [etiqueta, moneda(monto)]),
    styles: { fontSize: 12 },
    columnStyles: { 1: { halign: 'right' } },
    didParseCell: (d) => { if (d.row.index === lineasBloque(r).length - 1) d.cell.styles.fontStyle = 'bold'; },
    theme: 'plain'
  });
  let y = pdf.lastAutoTable.finalY + 8;
  pdf.setFontSize(10);
  const lineasFlujo = pdf.splitTextToSize(`Comprobación con Flujo de efectivo: ${textoComprobacionFlujo(r.flujo)}`, ancho - 28);
  pdf.text(lineasFlujo, 14, y);
  y += lineasFlujo.length * 5 + 2;
  if (!r.cuadra) {
    pdf.text(`Las cuentas no cierran. Diferencia: ${moneda(r.diferencia)}.`, 14, y);
    y += 6;
  }
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.text(`Anticipos vivos por proveedor (al ${fecha(r.corte)})`, 14, y + 4);
  pdf.autoTable({
    startY: y + 7,
    head: [['Proveedor', 'Anticipo pendiente', 'Anticipo más antiguo sin surtir', 'Días']],
    body: r.vivos.map((v) => [v.proveedor, moneda(v.pendiente), fecha(v.fechaMasAntigua), v.dias === null ? '—' : String(v.dias)]),
    foot: [['Total', moneda(r.totalVivos), '', '']],
    headStyles: { fillColor: marca },
    footStyles: { fillColor: [240, 240, 240], textColor: [0, 0, 0], fontStyle: 'bold' },
    columnStyles: { 1: { halign: 'right' }, 3: { halign: 'right' } }
  });
  pdf.save(`Donde_esta_el_dinero_${r.desde}_${r.hasta}.pdf`);
  return pdf;
}

// ── Módulo ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

async function refrescar() {
  const contenido = document.getElementById('ded-contenido');
  if (!contenido) return;
  document.querySelectorAll('.ded-personalizado').forEach((el) => { el.style.display = filtros.periodo === 'personalizado' ? '' : 'none'; });
  const faltan = fuentesFaltantes();
  const aviso = document.getElementById('ded-aviso');
  aviso.style.display = faltan.length ? '' : 'none';
  aviso.textContent = faltan.length ? `Tu usuario no puede leer: ${faltan.join(', ')}. Las cifras saldrían incompletas.` : '';
  try {
    if (!recibosCargados) recibosCargados = await cargarRecibos();
  } catch (error) {
    contenido.textContent = `No se pudieron leer los recibos de pago: ${error.message}`;
    return;
  }
  reporteActual = calcularReporte(recibosCargados, filtros);
  contenido.innerHTML = '';
  contenido.appendChild(construirVista(reporteActual));
  contenido.querySelectorAll('.ded-vivos, .ded-tabla-inicio, .ded-tabla-cobrado, .ded-tabla-material, .ded-tabla-gastos, .ded-tabla-otros').forEach((tabla) => window.activarOrdenamiento(tabla));
}

function render(container) {
  filtros = { periodo: 'semana', desde: '', hasta: '' };
  abiertos.clear();
  recibosCargados = null;
  const tarjeta = document.createElement('div');
  tarjeta.className = 'card';
  tarjeta.innerHTML = `
    <h3>¿Dónde está el dinero?</h3>
    <p style="color:var(--gris-oscuro);margin-top:0">El dinero con que se empezó, lo que se cobró, lo que se pagó de material y de gastos, y el dinero disponible al cierre en efectivo y en bancos (sin IVA).</p>
    <div class="filtros-bar" style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:flex-end">
      <label class="filtro-campo"><span>Periodo</span><select id="ded-periodo"></select></label>
      <label class="filtro-campo ded-personalizado"><span>Desde</span><input type="date" id="ded-desde"></label>
      <label class="filtro-campo ded-personalizado"><span>Hasta</span><input type="date" id="ded-hasta"></label>
      <button type="button" id="ded-pdf" class="btn-secondary">Exportar PDF</button>
      <button type="button" id="ded-txt" class="btn-secondary">Exportar TXT</button>
    </div>
    <p id="ded-aviso" style="display:none;color:#c62828;font-weight:600"></p>
    <div id="ded-contenido" style="margin-top:0.75rem">Cargando…</div>`;
  const select = tarjeta.querySelector('#ded-periodo');
  A().PERIODOS.forEach((p) => { const o = document.createElement('option'); o.value = p.valor; o.textContent = p.etiqueta; select.appendChild(o); });
  select.value = filtros.periodo;
  select.addEventListener('change', () => { filtros.periodo = select.value; refrescar(); });
  tarjeta.querySelector('#ded-desde').addEventListener('change', (e) => { filtros.desde = e.target.value; refrescar(); });
  tarjeta.querySelector('#ded-hasta').addEventListener('change', (e) => { filtros.hasta = e.target.value; refrescar(); });
  tarjeta.querySelector('#ded-pdf').addEventListener('click', () => {
    if (!reporteActual) return;
    generarPDF(reporteActual).catch((e) => window.showError(e.message));
  });
  tarjeta.querySelector('#ded-txt').addEventListener('click', () => { if (reporteActual) generarTXT(reporteActual); });
  container.appendChild(tarjeta);
  refrescar().catch((e) => window.showError(e.message));
}

window.EVE_MODULES.dondeDinero = { render };
window.EVE_DONDE_DINERO = { calcularReporte, calcularV2, salidasProveedoresFlujo, construirVista, construirBloqueAnticipos, generarPDF, generarTXT, textoComprobacionFlujo, renglonesPrincipales, textoComprobacionDisponible, NOTA_NEGATIVO };

})();
