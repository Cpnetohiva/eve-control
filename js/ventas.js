(function () {

// El campo "Fecha esperada de cobro" (vt-fecha-cobro / ve-fecha-cobro) está oculto pero sigue en el DOM y se lee igual al guardar:
// una venta nueva con el campo vacío guarda fechaEsperadaCobro = fecha, y el modal de edición lo precarga con el valor ya guardado
// para que se conserve. Para volver a mostrarlo basta poner esta constante en true.
const MOSTRAR_FECHA_COBRO = false;
const ATRIBUTOS_FECHA_COBRO = MOSTRAR_FECHA_COBRO ? '' : 'style="display:none" aria-hidden="true" tabindex="-1"';

// Productos que se pueden vender = todo material con existencias en el catálogo (config.js), por
// window.productosVenta(): se lee al usarse, no se captura al cargar este archivo (el catálogo puede cambiar).
// Los nombres anteriores (p. ej. POLIETILENO, MULTICOLOR) siguen entrando por MATERIALES_ALIAS en el importador.

// La unidad (KG o PZ) sale del catálogo (se consulta al usarse, incluidos los archivados); un nombre fuera de
// catálogo se trata como KG.
function unidadParaProducto(material) {
  const mat = window.normalizarMaterial(material);
  const entrada = window.CATALOGO_MATERIALES.find((m) => m.nombre === mat);
  return (entrada && entrada.unidad) || 'KG';
}

// ── Alta de un producto que no está en el catálogo, desde una línea de venta ──
// Nunca se crea solo: guardar la venta sigue fallando con "no está en el catálogo" (construirLineasDesdeFormulario). El
// usuario con permiso para editar el catálogo ve el aviso con el botón, revisa el nombre normalizado y la sugerencia, y
// confirma; recién entonces se llama a window.EVE_CATALOGO.agregarMaterialAlCatalogo (js/config.js).
const BANDERAS_ALTA_PRODUCTO_VENTA = { seVende: true, seObtieneEnProduccion: true, recibible: false };

// Estado del aviso de una línea (función pura, sin DOM): visible solo si el texto no es un material del catálogo.
// puedeAgregar: el botón 'Agregar al catálogo' solo se ofrece con permiso de escritura sobre el catálogo.
function estadoAvisoProducto(valor) {
  const nombre = window.normalizarMaterial(valor);
  if (!nombre || window.materialesConStockHistoricos().includes(nombre)) return { visible: false };
  const puedeAgregar = !!(window.EVE_CATALOGO && window.EVE_CATALOGO.puedeEditarCatalogo());
  return { visible: true, nombre, mensaje: `'${nombre}' no está en el catálogo.`, puedeAgregar };
}

// Qué muestra la confirmación para un nombre (función pura): el nombre normalizado, si se puede crear, la sugerencia de un
// producto parecido y el texto del botón de confirmar. Un duplicado, un alias o un archivado NO se pueden crear: solo usar el existente.
function resumenAltaProducto(valor) {
  const evaluacion = window.EVE_CATALOGO.evaluarAltaMaterial(valor);
  const existente = evaluacion.existente || evaluacion.sugerencia || null;
  const mensajes = {
    vacio: 'Escribe el nombre del producto.',
    largo: 'El nombre es demasiado largo.',
    alias: `'${evaluacion.nombre}' ya es otro nombre de ${existente}.`,
    duplicado: `'${evaluacion.nombre}' ya existe en el catálogo.`,
    archivado: `'${evaluacion.nombre}' ya existe pero está archivado.`,
    parecido: `Se parece a ${existente}. ¿Es el mismo producto?`,
    ok: ''
  };
  return {
    nombre: evaluacion.nombre,
    estado: evaluacion.estado,
    puedeCrear: evaluacion.estado === 'ok' || evaluacion.estado === 'parecido',
    sugerencia: evaluacion.estado === 'parecido' ? evaluacion.sugerencia : null,
    usarExistente: ['alias', 'duplicado', 'archivado'].includes(evaluacion.estado) ? existente : null,
    mensaje: mensajes[evaluacion.estado],
    textoConfirmar: evaluacion.estado === 'parecido' ? 'Crear de todos modos' : 'Agregar al catálogo'
  };
}

// banderas: { seVende, seObtieneEnProduccion, recibible } (por omisión se vende=true, se obtiene en producción=true, se
// recibe en báscula=false). confirmaParecido: el usuario vio la sugerencia y confirmó que es un producto distinto.
function agregarProductoDesdeVenta(nombre, banderas, confirmaParecido) {
  return window.EVE_CATALOGO.agregarMaterialAlCatalogo(nombre, {
    ...BANDERAS_ALTA_PRODUCTO_VENTA,
    ...(banderas || {}),
    ignorarParecidos: confirmaParecido === true,
    origen: 'Ventas'
  });
}

// Importe de la partida a centavos (precio con hasta 4 decimales). Lo usan el total en vivo y el guardado: lo que se ve es lo que se guarda.
function calcularSubtotal(cantidad, precioUnitario) {
  return window.calcularImporte(cantidad, precioUnitario);
}

// Total = suma de los importes de cada partida (ya a centavos), redondeada a centavos.
function calcularTotalVenta(lineas) {
  return window.redondearImporte((lineas || []).reduce((suma, l) => suma + (Number(l.totalLinea) || 0), 0));
}

// Toda línea nueva se guarda sin IVA (ivaTrasladado 0, sin retención, totalLinea = subtotal). La única excepción es una
// línea de una venta existente que ya traía IVA capturado: llega marcada con ivaConservado y se respeta tal cual (no se
// recalcula ni se borra); la pantalla de edición solo lo muestra como lectura.
function construirLineasDesdeFormulario(lineasFormulario) {
  if (!lineasFormulario || lineasFormulario.length === 0) {
    throw new Error('Debe agregar al menos un producto');
  }
  return lineasFormulario.map((l) => {
    const material = window.normalizarMaterial(l.material);
    if (!material) {
      throw new Error('Selecciona un material en todas las líneas');
    }
    if (!window.materialesConStockHistoricos().includes(material)) {
      throw new Error(`Material '${material}' no está en el catálogo`);
    }
    const cantidad = Number(l.cantidad);
    if (!Number.isFinite(cantidad) || cantidad <= 0) {
      throw new Error(`Cantidad inválida para ${material}`);
    }
    const precioUnitario = Number(l.precioUnitario);
    if (!Number.isFinite(precioUnitario) || precioUnitario < 0) {
      throw new Error(`Precio inválido para ${material}`);
    }
    if (window.precioExcedeDecimales(precioUnitario)) {
      throw new Error(`${window.MENSAJE_PRECIO_DECIMALES} (${material}: ${l.precioUnitario})`);
    }
    const unidad = unidadParaProducto(material);
    const subtotal = calcularSubtotal(cantidad, precioUnitario);
    let ivaTrasladado = 0;
    let retencionIVA = false;
    let ivaRetenido = 0;
    if (l.ivaConservado === true) {
      ivaTrasladado = Number(l.ivaTrasladado) || 0;
      retencionIVA = !!l.retencionIVA;
      ivaRetenido = Number(l.ivaRetenido) || 0;
    }
    const totalLinea = window.redondearImporte(subtotal + ivaTrasladado - ivaRetenido);
    return { material, cantidad, unidad, precioUnitario: window.redondearPrecio(precioUnitario), subtotal, ivaTrasladado, retencionIVA, ivaRetenido, totalLinea };
  });
}

function construirVentaDesdeFormulario(datos) {
  if (!datos.cliente || !datos.cliente.toString().trim()) {
    throw new Error('El cliente es obligatorio');
  }
  if (!datos.fecha) {
    throw new Error('La fecha es obligatoria');
  }
  // Una venta nueva nunca es fiscal; solo la edición de una venta que ya lo era conserva su esFiscal.
  const esFiscal = datos.esFiscal === true;
  const lineas = construirLineasDesdeFormulario(datos.lineas);
  const fechaEsperadaCobro = (datos.fechaEsperadaCobro || datos.fecha).toString().trim();
  const venta = {
    cliente: datos.cliente.toString().trim().toUpperCase(),
    fecha: datos.fecha,
    esFiscal,
    fechaEsperadaCobro,
    lineas,
    totalVenta: calcularTotalVenta(lineas),
    observaciones: (datos.observaciones || '').toString().trim()
  };
  const ticketsOrigen = (datos.ticketsOrigen || '')
    .toString()
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  if (ticketsOrigen.length > 0) {
    venta.ticketsOrigen = ticketsOrigen;
  }
  return venta;
}

function formatearFolioVenta(anio, numero) {
  return `V-${anio}-${String(numero).padStart(3, '0')}`;
}

function maxNumeroFolioVentas(ventas, anio) {
  const prefijo = `V-${anio}-`;
  let maxN = 0;
  (ventas || []).forEach((v) => {
    if (v.folio && String(v.folio).startsWith(prefijo)) {
      const n = parseInt(String(v.folio).slice(prefijo.length), 10);
      if (Number.isFinite(n) && n > maxN) maxN = n;
    }
  });
  return maxN;
}

// Folio LOCAL (máximo + 1 sobre la lista en memoria). Ya no asigna folios definitivos al guardar: solo sirve para la vista previa
// del formulario y como folio PROVISIONAL de una venta capturada sin conexión (ver guardarVentaNueva).
function generarFolio(ventas, fecha) {
  const anio = (fecha || window.obtenerFechaMexico()).split('-')[0];
  return formatearFolioVenta(anio, maxNumeroFolioVentas(ventas, anio) + 1);
}

// ── Folio de venta: cálculo local verificado en Firestore ────────────────────────────────────────────────────────────────────
// Ruta ÚNICA hoy: máximo + 1 entre las ventas en memoria y las que hay en Firestore (así una lista desactualizada no repite un
// folio), saltando cualquier folio que ya exista, y verificación en Firestore de que el folio esté libre justo antes de guardar
// (si ya existe se rechaza con aviso). No hay contador transaccional porque contadores/V-AAAA necesita desplegar reglas
// (firestore.rules); ese código sigue más abajo, desactivado. Limitación: dos capturas que ocurren en el MISMO instante aún
// pueden elegir el mismo folio, porque no hay transacción que las serialice; la verificación previa atrapa el resto.
const INTENTOS_FOLIO_VENTA = 25;

async function folioVentaExisteEnFirestore(folio) {
  const snapshot = await window.db.collection('ventas').where('folio', '==', folio).get();
  return snapshot.size > 0;
}

async function maxNumeroFolioVentasEnFirestore(anio) {
  const snapshot = await window.db.collection('ventas')
    .where('folio', '>=', `V-${anio}-`).where('folio', '<=', `V-${anio}-\uf8ff`).get();
  return maxNumeroFolioVentas(snapshot.docs.map((d) => d.data()), anio);
}

async function asignarFolioVenta(fecha) {
  const anio = (fecha || window.obtenerFechaMexico()).split('-')[0];
  let numero = Math.max(maxNumeroFolioVentas(window.EVE.ventas, anio), await maxNumeroFolioVentasEnFirestore(anio)) + 1;
  for (let intento = 0; intento < INTENTOS_FOLIO_VENTA; intento++, numero++) {
    const folio = formatearFolioVenta(anio, numero);
    if (!(await folioVentaExisteEnFirestore(folio))) return folio;
  }
  throw new Error('No se pudo asignar un folio de venta libre. Intenta de nuevo.');
}

// Rechaza (con aviso) un folio que ya existe en la colección de ventas o en la lista en memoria. Se llama justo antes de guardar.
async function verificarFolioDisponible(folio) {
  const enMemoria = (window.EVE.ventas || []).some((v) => v.folio === folio);
  if (enMemoria || await folioVentaExisteEnFirestore(folio)) {
    const error = new Error(`El folio ${folio} ya existe en Ventas. La venta no se guardó: vuelve a intentarlo para recibir un folio nuevo.`);
    error.code = 'folio-duplicado';
    throw error;
  }
}

// Guarda una venta NUEVA con su folio. Con conexión: folio local verificado en Firestore y comprobación de que esté libre antes
// de escribir. Sin conexión: se conserva la cola offline con un folio local marcado como PROVISIONAL (folioProvisional); al
// sincronizar, resolverFolioAlSincronizar le da uno definitivo si ya existe. Devuelve el id (o el id local sin conexión).
async function guardarVentaNueva(venta) {
  if (!navigator.onLine) {
    if (!venta.folio) venta.folio = generarFolio(window.EVE.ventas, venta.fecha);
    venta.folioProvisional = true;
  } else {
    if (!venta.folio) venta.folio = await asignarFolioVenta(venta.fecha);
    await verificarFolioDisponible(venta.folio);
  }
  return window.guardarDato('ventas', venta);
}

// Lo llama la sincronización de la cola offline (js/offline.js) antes de subir cada operación. `mapaFolios` (folio provisional ->
// definitivo) vale solo durante esa sincronización. Una venta provisional conserva su folio si está libre; si ya existe, recibe
// uno definitivo. Las cuentas por cobrar encoladas de esa venta (ventaId local 'offline_...') siguen el cambio de folio. Nunca
// modifica documentos que ya están en Firestore.
async function resolverFolioAlSincronizar(coleccion, datos, mapaFolios) {
  if (coleccion === 'ventas' && datos && datos.folioProvisional) {
    const { folioProvisional, ...resto } = datos;
    if (await folioVentaExisteEnFirestore(resto.folio)) {
      const definitivo = await asignarFolioVenta(resto.fecha);
      mapaFolios[resto.folio] = definitivo;
      resto.folio = definitivo;
    }
    return resto;
  }
  if (coleccion === 'cuentas_por_cobrar' && datos && datos.folio && mapaFolios[datos.folio] && String(datos.ventaId || '').startsWith('offline_')) {
    return { ...datos, folio: mapaFolios[datos.folio] };
  }
  return datos;
}

// ── DESACTIVADO: contador transaccional contadores/V-AAAA ────────────────────────────────────────────────────────────────────
// NO se llama desde ninguna parte. Para reactivarlo hay que desplegar antes las reglas de firestore.rules (bloque V-.* de
// contadores); después basta con que asignarFolioVenta llame a asignarFolioConContadorDesactivado(fecha) y, al sincronizar un
// provisional libre, a subirContadorFolioVentasAlMenos(folio). Toma el folio dentro de una transacción de Firestore (si dos
// capturas coinciden, una reintenta y recibe el siguiente número); el contador arranca en el máximo folio existente.
function refContadorFolioVentas(anio) {
  return window.db.collection(window.COLECCIONES.CONTADORES).doc(`V-${anio}`);
}

async function asignarFolioConContadorDesactivado(fecha) {
  const anio = (fecha || window.obtenerFechaMexico()).split('-')[0];
  for (let intento = 0; intento < INTENTOS_FOLIO_VENTA; intento++) {
    const conocido = maxNumeroFolioVentas(window.EVE.ventas, anio);
    const numero = await window.db.runTransaction(async (tx) => {
      const ref = refContadorFolioVentas(anio);
      const documento = await tx.get(ref);
      const ultimo = documento.exists ? Number(documento.data().ultimo) || 0 : await maxNumeroFolioVentasEnFirestore(anio);
      const siguiente = Math.max(ultimo, conocido) + 1;
      tx.set(ref, { ultimo: siguiente, prefijo: 'V', anio: Number(anio) });
      return siguiente;
    });
    const folio = formatearFolioVenta(anio, numero);
    if (!(await folioVentaExisteEnFirestore(folio))) return folio;
  }
  throw new Error('No se pudo asignar un folio de venta libre. Intenta de nuevo.');
}

async function subirContadorFolioVentasAlMenos(folio) {
  const coincidencia = /^V-(\d{4})-(\d+)$/.exec(String(folio || ''));
  if (!coincidencia) return;
  const numero = Number(coincidencia[2]);
  await window.db.runTransaction(async (tx) => {
    const ref = refContadorFolioVentas(coincidencia[1]);
    const documento = await tx.get(ref);
    const ultimo = documento.exists ? Number(documento.data().ultimo) || 0 : 0;
    if (ultimo < numero) tx.set(ref, { ultimo: numero, prefijo: 'V', anio: Number(coincidencia[1]) });
  });
}

window.EVE_FOLIOS_VENTAS = {
  formatearFolioVenta,
  maxNumeroFolioVentas,
  asignarFolioVenta,
  verificarFolioDisponible,
  guardarVentaNueva,
  resolverFolioAlSincronizar
};

function filtrarPorHoyVentas(ventas, hoy) {
  return ventas.filter((v) => v.fecha === hoy);
}

function filtrarPorSemanaVentas(ventas, inicioSemana) {
  const finSemana = window.obtenerRangoSemana(inicioSemana).fin;
  return ventas.filter((v) => v.fecha >= inicioSemana && v.fecha <= finSemana);
}

function filtrarPorMesVentas(ventas, inicioMes) {
  return ventas.filter((v) => v.fecha >= inicioMes);
}

function ventaContieneMaterial(venta, material) {
  const buscado = material.toLowerCase();
  return (venta.lineas || []).some((l) => l.material.toLowerCase().includes(buscado));
}

function dentroDeRangoFechaVenta(fecha, desde, hasta) {
  if (desde && fecha < desde) return false;
  if (hasta && fecha > hasta) return false;
  return true;
}

// Monto sin IVA con el que se comparan los filtros de monto; una venta sin líneas no tiene subtotal y se compara por su totalVenta guardado.
function montoSinIvaParaFiltro(venta) {
  const subtotal = window.subtotalVenta(venta);
  return subtotal === null ? Number(venta.totalVenta) : subtotal;
}

// Suma de subtotales (sin IVA) de las ventas; las ventas sin líneas no se suman: se devuelven aparte.
function resumirMontosSinIva(ventas) {
  const resumen = { total: 0, sinLineas: [] };
  ventas.forEach((v) => {
    const subtotal = window.subtotalVenta(v);
    if (subtotal === null) resumen.sinLineas.push(v);
    else resumen.total += subtotal;
  });
  return resumen;
}

function aplicarFiltrosVentas(ventas, filtros) {
  const cliente = (filtros.cliente || '').toLowerCase();
  const material = (filtros.material || '').toLowerCase();
  const montoDesde = filtros.montoDesde !== '' && filtros.montoDesde !== undefined ? Number(filtros.montoDesde) : null;
  const montoHasta = filtros.montoHasta !== '' && filtros.montoHasta !== undefined ? Number(filtros.montoHasta) : null;
  return ventas.filter((v) => {
    if (cliente && !String(v.cliente).toLowerCase().includes(cliente)) return false;
    if (material && !ventaContieneMaterial(v, material)) return false;
    if (!dentroDeRangoFechaVenta(v.fecha, filtros.desde, filtros.hasta)) return false;
    if (montoDesde !== null && montoSinIvaParaFiltro(v) < montoDesde) return false;
    if (montoHasta !== null && montoSinIvaParaFiltro(v) > montoHasta) return false;
    return true;
  });
}

function agregarPorMaterialVentas(ventas) {
  const mapa = new Map();
  ventas.forEach((v) => {
    (v.lineas || []).forEach((l) => {
      const actual = mapa.get(l.material) || { cantidad: 0, unidad: l.unidad };
      actual.cantidad += Number(l.cantidad) || 0;
      mapa.set(l.material, actual);
    });
  });
  return Array.from(mapa.entries())
    .map(([material, info]) => ({ material, cantidad: info.cantidad, unidad: info.unidad }))
    .sort((a, b) => b.cantidad - a.cantidad);
}

function registrosDestarajeVentaSinMigrar() {
  return (window.EVE.registrosVentas || []).filter((r) => r.migrado !== true);
}

function construirVentaDesdeRegistroLegado(registro) {
  const material = (registro.material || '').toString().trim().toUpperCase();
  const linea = {
    material,
    cantidad: Number(registro.kg) || 0,
    unidad: unidadParaProducto(material),
    precioUnitario: 0,
    subtotal: 0
  };
  const venta = {
    cliente: (registro.proveedor || '').toString().trim().toUpperCase(),
    fecha: registro.fechaSalida || registro.fechaEntrada || window.obtenerFechaMexico(),
    lineas: [linea],
    totalVenta: 0,
    observaciones: 'Migrado desde Báscula (ticket V). Verificar precio.',
    registradoPor: 'Migración'
  };
  if (registro.ticketOrigen) {
    venta.ticketsOrigen = [registro.ticketOrigen];
  }
  return venta;
}

window.estadoAvisoProducto = estadoAvisoProducto;
window.resumenAltaProducto = resumenAltaProducto;
window.agregarProductoDesdeVenta = agregarProductoDesdeVenta;
window.unidadParaProducto = unidadParaProducto;
window.verificarStockSuficienteVenta = verificarStockSuficienteVenta;
window.calcularSubtotal = calcularSubtotal;
window.calcularTotalVenta = calcularTotalVenta;
window.construirLineasDesdeFormulario = construirLineasDesdeFormulario;
window.construirVentaDesdeFormulario = construirVentaDesdeFormulario;
window.generarFolio = generarFolio;
window.filtrarPorHoyVentas = filtrarPorHoyVentas;
window.filtrarPorSemanaVentas = filtrarPorSemanaVentas;
window.filtrarPorMesVentas = filtrarPorMesVentas;
window.aplicarFiltrosVentas = aplicarFiltrosVentas;
window.agregarPorMaterialVentas = agregarPorMaterialVentas;
window.registrosDestarajeVentaSinMigrar = registrosDestarajeVentaSinMigrar;
window.construirVentaDesdeRegistroLegado = construirVentaDesdeRegistroLegado;

// ── Migración de registros legados (Destaraje ticket "V") ───────────────────

async function migrarRegistroDestarajeAVenta(registro) {
  const venta = construirVentaDesdeRegistroLegado(registro);
  const id = await guardarVentaNueva(venta);
  window.EVE.ventas.push({ id, ...venta, fechaRegistro: new Date().toISOString() });
  await window.actualizarDato('destaraje', registro.id, { migrado: true });
  registro.migrado = true;
}

async function migrarRegistrosDestaraje() {
  if (!navigator.onLine) {
    throw new Error('Necesitas conexión a internet para migrar los registros');
  }
  const pendientes = registrosDestarajeVentaSinMigrar();
  let migrados = 0;
  for (const registro of pendientes) {
    await migrarRegistroDestarajeAVenta(registro);
    migrados++;
  }
  return migrados;
}

// ── UI ────────────────────────────────────────────────────────────────────

let editandoId = null;
let gestorLineasFormulario = null;
let gestorLineasEdicion = null;
let tabActiva = 'hoy';
let filtros = { cliente: '', material: '', desde: '', hasta: '', montoDesde: '', montoHasta: '' };

function puedeVerPreciosActual() {
  return window.tienePermisoExtra('ventas_precios');
}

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

function actualizarDatalistsVentas() {
  const clientes = new Set();
  (window.EVE.ventas || []).forEach((v) => { if (v.cliente) clientes.add(v.cliente); });
  (window.EVE.registrosVentas || []).forEach((r) => { if (r.proveedor) clientes.add(String(r.proveedor).toUpperCase()); });
  llenarDatalist('dl-ventas-clientes', Array.from(clientes).sort());

  llenarDatalist('dl-productos-venta', window.productosVenta().slice().sort());
}

function leerLineaDesdeFila(fila) {
  return {
    material: fila.querySelector('.vl-material').value,
    cantidad: fila.querySelector('.vl-cantidad').value,
    precioUnitario: fila.querySelector('.vl-precio').value,
    // IVA de una línea existente: viene de la precarga (solo lectura), nunca de un campo editable.
    ...(fila.dataset.ivaConservado === '1' ? {
      ivaConservado: true,
      ivaTrasladado: Number(fila.dataset.ivaTrasladado) || 0,
      retencionIVA: fila.dataset.retencionIva === '1',
      ivaRetenido: Number(fila.dataset.ivaRetenido) || 0
    } : {})
  };
}

function leerLineasDesdeContenedor(contenedor) {
  return Array.from(contenedor.querySelectorAll('.venta-linea')).map(leerLineaDesdeFila);
}

// Confirmación explícita del alta: nombre normalizado, sugerencia de un producto parecido si existe y las tres banderas
// (por omisión se vende, se obtiene en producción, no se recibe en báscula). alAgregar(material) deja el producto elegido.
function abrirModalAltaProducto(valorActual, alAgregar) {
  const resumen = resumenAltaProducto(valorActual);
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay open';
  const modal = document.createElement('div');
  modal.className = 'modal';
  overlay.appendChild(modal);
  const cerrar = () => overlay.remove();

  const titulo = document.createElement('h3');
  titulo.textContent = 'Agregar producto al catálogo';
  modal.appendChild(titulo);

  const nombre = document.createElement('p');
  nombre.appendChild(document.createTextNode('Nombre: '));
  const negrita = document.createElement('strong');
  negrita.textContent = resumen.nombre || '—';
  nombre.appendChild(negrita);
  modal.appendChild(nombre);

  if (resumen.mensaje) {
    const aviso = document.createElement('p');
    aviso.className = 'chip chip-warn';
    aviso.textContent = resumen.mensaje;
    modal.appendChild(aviso);
  }

  const usar = (existente) => {
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'btn-primary';
    boton.textContent = `Usar ${existente}`;
    boton.addEventListener('click', () => { cerrar(); alAgregar(existente); });
    modal.appendChild(boton);
  };
  if (resumen.usarExistente) usar(resumen.usarExistente);
  if (resumen.sugerencia) usar(resumen.sugerencia);

  const casillas = {};
  if (resumen.puedeCrear) {
    [['seVende', 'Se vende'], ['seObtieneEnProduccion', 'Se obtiene en producción'], ['recibible', 'Se recibe en báscula']].forEach(([clave, texto]) => {
      const etiqueta = document.createElement('label');
      etiqueta.style.display = 'block';
      const casilla = document.createElement('input');
      casilla.type = 'checkbox';
      casilla.checked = BANDERAS_ALTA_PRODUCTO_VENTA[clave];
      casillas[clave] = casilla;
      etiqueta.appendChild(casilla);
      etiqueta.appendChild(document.createTextNode(` ${texto}`));
      modal.appendChild(etiqueta);
    });
    const confirmar = document.createElement('button');
    confirmar.type = 'button';
    confirmar.className = resumen.estado === 'parecido' ? 'btn-secondary' : 'btn-primary';
    confirmar.textContent = resumen.textoConfirmar;
    confirmar.addEventListener('click', async () => {
      confirmar.disabled = true;
      const banderas = {};
      Object.keys(casillas).forEach((clave) => { banderas[clave] = casillas[clave].checked; });
      const resultado = await agregarProductoDesdeVenta(resumen.nombre, banderas, resumen.estado === 'parecido');
      if (!resultado.ok) {
        window.showError(resultado.mensaje);
        confirmar.disabled = false;
        return;
      }
      cerrar();
      actualizarDatalistsVentas();
      window.showSuccess(`'${resultado.material}' agregado al catálogo`);
      alAgregar(resultado.material);
    });
    modal.appendChild(confirmar);
  }

  const cancelar = document.createElement('button');
  cancelar.type = 'button';
  cancelar.className = 'btn-secondary';
  cancelar.textContent = 'Cancelar';
  cancelar.addEventListener('click', cerrar);
  modal.appendChild(cancelar);
  document.body.appendChild(overlay);
}

function crearFilaLinea(puedeVerPrecios, onCambio, obtenerFechaActual, precarga) {
  const fila = document.createElement('div');
  fila.className = 'venta-linea';

  const inputMaterial = document.createElement('input');
  inputMaterial.type = 'text';
  inputMaterial.className = 'vl-material';
  inputMaterial.placeholder = 'Material';
  inputMaterial.setAttribute('list', 'dl-productos-venta');
  inputMaterial.required = true;
  if (precarga && precarga.material) inputMaterial.value = precarga.material;
  function validarMaterialLinea() {
    const valor = window.normalizarMaterial(inputMaterial.value);
    inputMaterial.setCustomValidity(!valor || window.materialesConStockHistoricos().includes(valor) ? '' : `'${valor}' no está en el catálogo`);
  }
  inputMaterial.addEventListener('input', validarMaterialLinea);
  validarMaterialLinea();

  // Aviso "no está en el catálogo" con el botón de alta (solo con permiso). Se actualiza al terminar de escribir (change),
  // no en cada tecla, para que no salte el layout mientras se teclea.
  const avisoCatalogo = document.createElement('div');
  avisoCatalogo.className = 'vl-aviso-catalogo';
  function actualizarAvisoCatalogo() {
    const estado = estadoAvisoProducto(inputMaterial.value);
    avisoCatalogo.innerHTML = '';
    avisoCatalogo.style.display = estado.visible ? '' : 'none';
    if (!estado.visible) return;
    const texto = document.createElement('span');
    texto.className = 'chip chip-warn';
    texto.textContent = estado.mensaje;
    avisoCatalogo.appendChild(texto);
    if (!estado.puedeAgregar) return;
    const botonAgregar = document.createElement('button');
    botonAgregar.type = 'button';
    botonAgregar.className = 'btn-secondary';
    botonAgregar.textContent = 'Agregar al catálogo';
    botonAgregar.addEventListener('click', () => {
      abrirModalAltaProducto(inputMaterial.value, (material) => {
        inputMaterial.value = material;
        inputMaterial.dispatchEvent(new Event('input'));
        actualizarAvisoCatalogo();
      });
    });
    avisoCatalogo.appendChild(botonAgregar);
  }
  inputMaterial.addEventListener('change', actualizarAvisoCatalogo);
  actualizarAvisoCatalogo();

  const inputCantidad = document.createElement('input');
  inputCantidad.type = 'number';
  inputCantidad.className = 'vl-cantidad';
  inputCantidad.placeholder = 'Cantidad';
  inputCantidad.step = '0.01';
  inputCantidad.required = true;
  if (precarga && precarga.cantidad !== undefined) inputCantidad.value = precarga.cantidad;

  const spanUnidad = document.createElement('span');
  spanUnidad.className = 'vl-unidad';

  const inputPrecio = document.createElement('input');
  inputPrecio.type = 'number';
  inputPrecio.className = 'vl-precio';
  inputPrecio.placeholder = 'Precio';
  inputPrecio.step = '0.0001';
  inputPrecio.min = '0';
  inputPrecio.required = true;
  if (precarga && precarga.precioUnitario !== undefined) inputPrecio.value = precarga.precioUnitario;
  if (!puedeVerPrecios) {
    inputPrecio.style.display = 'none';
  }

  const spanSubtotal = document.createElement('span');
  spanSubtotal.className = 'vl-subtotal';

  // IVA de una venta existente (solo lectura): se conserva tal cual al guardar; las líneas nuevas no llevan IVA.
  const ivaTrasladado = precarga ? Number(precarga.ivaTrasladado) || 0 : 0;
  const ivaRetenido = precarga ? (Number(precarga.ivaRetenido) || (precarga.retencionIVA ? ivaTrasladado : 0)) : 0;
  const conservaIva = ivaTrasladado > 0 || ivaRetenido > 0;
  if (conservaIva) {
    fila.dataset.ivaConservado = '1';
    fila.dataset.ivaTrasladado = String(ivaTrasladado);
    fila.dataset.ivaRetenido = String(ivaRetenido);
    fila.dataset.retencionIva = precarga.retencionIVA ? '1' : '0';
  }

  const spanIvaLectura = document.createElement('span');
  spanIvaLectura.className = 'vl-iva-lectura';
  spanIvaLectura.title = 'IVA capturado antes; se conserva y no se puede editar';
  if (conservaIva) {
    spanIvaLectura.textContent = `IVA ${window.formatearMoneda(ivaTrasladado)}` + (ivaRetenido > 0 ? ` · Retenido ${window.formatearMoneda(ivaRetenido)}` : '');
  } else {
    spanIvaLectura.style.display = 'none';
  }

  const spanTotalLinea = document.createElement('span');
  spanTotalLinea.className = 'vl-total-linea';
  if (!conservaIva) spanTotalLinea.style.display = 'none';

  const botonEliminar = document.createElement('button');
  botonEliminar.type = 'button';
  botonEliminar.className = 'btn-secondary';
  botonEliminar.textContent = '🗑️';
  botonEliminar.addEventListener('click', () => {
    fila.remove();
    onCambio();
  });

  function recalcular() {
    spanUnidad.textContent = unidadParaProducto(inputMaterial.value);
    if (!puedeVerPrecios) {
      const fecha = (obtenerFechaActual && obtenerFechaActual()) || window.obtenerFechaMexico();
      const precioInfo = window.obtenerPrecioVigente(inputMaterial.value, fecha);
      inputPrecio.value = precioInfo ? window.redondearPrecio(precioInfo.precio) : 0;
    }
    const subtotal = calcularSubtotal(inputCantidad.value, inputPrecio.value);
    spanSubtotal.textContent = window.formatearMoneda(subtotal);

    if (conservaIva) spanTotalLinea.textContent = window.formatearMoneda(window.redondearImporte(subtotal + ivaTrasladado - ivaRetenido));
    onCambio();
  }

  inputMaterial.addEventListener('input', recalcular);
  inputCantidad.addEventListener('input', recalcular);
  inputPrecio.addEventListener('input', recalcular);

  fila.appendChild(inputMaterial);
  fila.appendChild(inputCantidad);
  fila.appendChild(spanUnidad);
  fila.appendChild(inputPrecio);
  fila.appendChild(spanSubtotal);
  fila.appendChild(spanIvaLectura);
  fila.appendChild(spanTotalLinea);
  fila.appendChild(botonEliminar);
  fila.appendChild(avisoCatalogo);

  recalcular();
  return { fila, recalcular };
}

function crearGestorLineas(puedeVerPrecios, obtenerFechaActual, onCambioTotal) {
  const contenedor = document.createElement('div');
  contenedor.className = 'venta-lineas-wrapper';
  const recalculosFilas = [];

  function recalcularTotal() {
    const lineas = leerLineasDesdeContenedor(contenedor).map((l) => {
      const subtotal = calcularSubtotal(l.cantidad, l.precioUnitario);
      const iva = l.ivaConservado ? (Number(l.ivaTrasladado) || 0) - (Number(l.ivaRetenido) || 0) : 0;
      return { totalLinea: window.redondearImporte(subtotal + iva) };
    });
    onCambioTotal(calcularTotalVenta(lineas));
  }

  function agregarLinea(precarga) {
    const { fila, recalcular } = crearFilaLinea(puedeVerPrecios, recalcularTotal, obtenerFechaActual, precarga);
    contenedor.appendChild(fila);
    recalculosFilas.push(recalcular);
    recalcularTotal();
  }

  function obtenerLineasFormulario() {
    return leerLineasDesdeContenedor(contenedor);
  }

  function limpiar() {
    contenedor.innerHTML = '';
    recalculosFilas.length = 0;
  }

  return { contenedor, agregarLinea, obtenerLineasFormulario, limpiar, recalcularTotal };
}

// Verifica, línea por línea, que exista saldo suficiente del material considerando
// solo eventos con fecha <= a la fecha de la venta (no el ledger completo, que puede
// incluir producción/inventario inicial registrados con fecha futura respecto a esta venta).
// No bloquea: si falta saldo, pide confirmación explícita al usuario.
function verificarStockSuficienteVenta(venta, excluirVentaId) {
  const datosLedger = {
    inventarioInicial: window.EVE.inventarioInicial,
    registrosDestaraje: window.EVE.registrosDestaraje,
    registrosControlProduccion: window.EVE.registrosControlProduccion,
    ventas: window.EVE.ventas
  };
  const saldosRestantes = new Map();
  for (const linea of venta.lineas) {
    const material = window.normalizarMaterial(linea.material);
    if (!saldosRestantes.has(material)) {
      const saldo = window.EVE_INVENTARIO.calcularSaldoDisponibleEnFecha(
        datosLedger, material, venta.fecha, { ventaId: excluirVentaId }
      );
      saldosRestantes.set(material, saldo);
    }
    const saldoDisponible = saldosRestantes.get(material);
    if (saldoDisponible + 1e-6 < linea.cantidad) {
      const continuar = window.confirm(
        `"${material}" no tiene stock suficiente registrado antes del ${window.formatearFecha(venta.fecha)} ` +
        `(disponible: ${saldoDisponible} ${linea.unidad}, requerido: ${linea.cantidad} ${linea.unidad}). ` +
        '¿Continuar de todas formas?'
      );
      if (!continuar) return false;
    }
    saldosRestantes.set(material, saldoDisponible - linea.cantidad);
  }
  return true;
}

// ── Formulario de nueva venta ────────────────────────────────────────────

function aplicarResultadoVoz(texto) {
  let datos;
  try {
    datos = window.parseVenta(texto);
  } catch (error) {
    window.showError(error.message);
    return;
  }
  document.getElementById('vt-cliente').value = datos.cliente.toUpperCase();
  if (!document.getElementById('vt-fecha').value) {
    document.getElementById('vt-fecha').value = window.obtenerFechaMexico();
  }
  gestorLineasFormulario.limpiar();
  gestorLineasFormulario.agregarLinea({
    material: datos.material.toUpperCase(),
    cantidad: datos.cantidad,
    precioUnitario: datos.precioUnitario
  });
  window.showSuccess('Datos reconocidos, revisa y guarda');
}

async function manejarEnvioFormulario(evento) {
  evento.preventDefault();
  await window.protegerContraDobleRegistro('ventas', async () => {
    try {
      const datos = {
        cliente: document.getElementById('vt-cliente').value,
        fecha: document.getElementById('vt-fecha').value,
        fechaEsperadaCobro: document.getElementById('vt-fecha-cobro').value,
        lineas: gestorLineasFormulario.obtenerLineasFormulario(),
        ticketsOrigen: document.getElementById('vt-ticketsorigen').value,
        observaciones: document.getElementById('vt-observaciones').value
      };
      const venta = construirVentaDesdeFormulario(datos);
      if (!verificarStockSuficienteVenta(venta)) return false;
      // Aviso (no bloqueo) si ya hay una venta casi idéntica: fecha, cliente, material, cantidad y precio unitario.
      const revision = await window.revisarPosibleDuplicado('ventas', venta);
      if (!revision.continuar) return false;
      if (revision.confirmado) venta.duplicadoConfirmado = true;
      venta.registradoPor = (window.EVE.currentUser && window.EVE.currentUser.username) || 'Admin';
      const id = await guardarVentaNueva(venta);
      window.EVE.ventas.push({ id, ...venta, fechaRegistro: new Date().toISOString() });
      if (window.EVE_CXC) await window.EVE_CXC.generarCxCDesdeVenta(id, venta);

      document.getElementById('ventas-form').reset();
      gestorLineasFormulario.limpiar();
      gestorLineasFormulario.agregarLinea();
      document.getElementById('vt-fecha').value = window.obtenerFechaMexico();
      document.getElementById('vt-fecha-cobro').value = window.obtenerFechaMexico();
      document.getElementById('vt-folio-preview').innerHTML = `<strong>Folio:</strong> ${generarFolio(window.EVE.ventas, window.obtenerFechaMexico())}`;

      actualizarDatalistsVentas();
      renderizarVista();
      window.showSuccess(venta.folioProvisional
        ? `Venta guardada sin conexión con folio provisional ${venta.folio}; el definitivo se asigna al sincronizar`
        : 'Venta registrada');
    } catch (error) {
      window.showError(error.message);
      return false;
    }
  });
}

function crearFormulario() {
  const puedeVerPrecios = puedeVerPreciosActual();

  const form = document.createElement('form');
  form.id = 'ventas-form';
  form.className = 'card destaraje-form';

  const folioPreview = document.createElement('p');
  folioPreview.id = 'vt-folio-preview';
  folioPreview.innerHTML = `<strong>Folio:</strong> ${generarFolio(window.EVE.ventas, window.obtenerFechaMexico())}`;
  form.appendChild(folioPreview);

  const grid = document.createElement('div');
  grid.className = 'form-grid';
  grid.innerHTML = `
    <input type="text" id="vt-cliente" placeholder="Cliente" list="dl-ventas-clientes" required>
    <input type="date" id="vt-fecha" required>
    <input type="date" id="vt-fecha-cobro" title="Fecha esperada de cobro" ${ATRIBUTOS_FECHA_COBRO}>
  `;
  form.appendChild(grid);

  const gestor = crearGestorLineas(
    puedeVerPrecios,
    () => document.getElementById('vt-fecha').value,
    (total) => { document.getElementById('vt-total').textContent = window.formatearMoneda(total); }
  );
  gestorLineasFormulario = gestor;
  form.appendChild(gestor.contenedor);

  const botonAgregar = document.createElement('button');
  botonAgregar.type = 'button';
  botonAgregar.className = 'btn-secondary';
  botonAgregar.textContent = '+ Agregar otro producto';
  botonAgregar.addEventListener('click', () => gestor.agregarLinea());
  form.appendChild(botonAgregar);

  const total = document.createElement('p');
  total.className = 'venta-total';
  total.innerHTML = 'TOTAL VENTA: <span id="vt-total">$0.00</span>';
  form.appendChild(total);

  const gridExtra = document.createElement('div');
  gridExtra.className = 'form-grid';
  gridExtra.innerHTML = `
    <input type="text" id="vt-ticketsorigen" placeholder="Tickets origen (opcional, separados por coma)">
    <input type="text" id="vt-observaciones" placeholder="Observaciones (opcional)">
  `;
  form.appendChild(gridExtra);

  form.addEventListener('submit', manejarEnvioFormulario);
  form.appendChild(window.crearBotonVoz(aplicarResultadoVoz));

  const botonSubmit = document.createElement('button');
  botonSubmit.type = 'submit';
  botonSubmit.className = 'btn-primary';
  botonSubmit.textContent = 'Registrar Venta';
  form.appendChild(botonSubmit);

  return form;
}

// ── Edición ───────────────────────────────────────────────────────────────

function crearModalEdicion() {
  const overlay = document.createElement('div');
  overlay.id = 'ventas-modal-overlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal">
      <h3>Editar venta</h3>
      <form id="ventas-edit-form">
        <p><strong>Folio:</strong> <span id="ve-folio"></span></p>
        <div class="form-grid">
          <input type="text" id="ve-cliente" placeholder="Cliente" list="dl-ventas-clientes" required>
          <input type="date" id="ve-fecha" required>
          <input type="date" id="ve-fecha-cobro" title="Fecha esperada de cobro" ${ATRIBUTOS_FECHA_COBRO}>
        </div>
      </form>
    </div>
  `;
  const form = overlay.querySelector('#ventas-edit-form');

  const gestor = crearGestorLineas(
    true,
    () => document.getElementById('ve-fecha').value,
    (total) => { document.getElementById('ve-total').textContent = window.formatearMoneda(total); }
  );
  gestorLineasEdicion = gestor;
  form.appendChild(gestor.contenedor);

  const botonAgregar = document.createElement('button');
  botonAgregar.type = 'button';
  botonAgregar.className = 'btn-secondary';
  botonAgregar.textContent = '+ Agregar otro producto';
  botonAgregar.addEventListener('click', () => gestor.agregarLinea());
  form.appendChild(botonAgregar);

  const total = document.createElement('p');
  total.className = 'venta-total';
  total.innerHTML = 'TOTAL VENTA: <span id="ve-total">$0.00</span>';
  form.appendChild(total);

  const gridExtra = document.createElement('div');
  gridExtra.className = 'form-grid';
  gridExtra.innerHTML = `
    <input type="text" id="ve-ticketsorigen" placeholder="Tickets origen (opcional, separados por coma)">
    <input type="text" id="ve-observaciones" placeholder="Observaciones (opcional)">
  `;
  form.appendChild(gridExtra);

  const motivo = document.createElement('textarea');
  motivo.id = 've-motivo';
  motivo.placeholder = 'Motivo del cambio (opcional)';
  motivo.rows = 2;
  motivo.style.cssText = 'width:100%;padding:0.5rem;border:1px solid #ccc;border-radius:6px;font-family:inherit;font-size:0.9rem;resize:vertical';
  form.appendChild(motivo);

  const botonGuardar = document.createElement('button');
  botonGuardar.type = 'submit';
  botonGuardar.className = 'btn-primary';
  botonGuardar.textContent = 'Guardar cambios';
  form.appendChild(botonGuardar);

  const botonCancelar = document.createElement('button');
  botonCancelar.type = 'button';
  botonCancelar.id = 've-cancelar';
  botonCancelar.className = 'btn-secondary';
  botonCancelar.textContent = 'Cancelar';
  botonCancelar.addEventListener('click', () => cerrarModalEdicion());
  form.appendChild(botonCancelar);

  form.addEventListener('submit', manejarEnvioEdicion);
  return overlay;
}

function abrirModalEdicion(venta) {
  editandoId = venta.id;
  document.getElementById('ve-folio').textContent = venta.folio;
  document.getElementById('ve-cliente').value = venta.cliente;
  document.getElementById('ve-fecha').value = venta.fecha;
  document.getElementById('ve-fecha-cobro').value = venta.fechaEsperadaCobro || venta.fecha;
  document.getElementById('ve-ticketsorigen').value = (venta.ticketsOrigen || []).join(', ');
  document.getElementById('ve-observaciones').value = venta.observaciones || '';
  gestorLineasEdicion.limpiar();
  (venta.lineas || []).forEach((l) => gestorLineasEdicion.agregarLinea(l));
  document.getElementById('ventas-modal-overlay').classList.add('open');
}

function cerrarModalEdicion() {
  document.getElementById('ventas-modal-overlay').classList.remove('open');
  editandoId = null;
}

async function manejarEnvioEdicion(evento) {
  evento.preventDefault();
  const anterior = (window.EVE.ventas || []).find((v) => v.id === editandoId);
  const motivo = document.getElementById('ve-motivo').value.trim();
  try {
    const datos = {
      cliente: document.getElementById('ve-cliente').value,
      fecha: document.getElementById('ve-fecha').value,
      esFiscal: !!(anterior && anterior.esFiscal),
      fechaEsperadaCobro: document.getElementById('ve-fecha-cobro').value,
      lineas: gestorLineasEdicion.obtenerLineasFormulario(),
      ticketsOrigen: document.getElementById('ve-ticketsorigen').value,
      observaciones: document.getElementById('ve-observaciones').value
    };
    const ventaConstruida = construirVentaDesdeFormulario(datos);
    // construirVentaDesdeFormulario no asigna folio (solo se genera al crear);
    // hay que conservar el folio original o CxC queda con folio undefined.
    ventaConstruida.folio = anterior ? anterior.folio : undefined;
    if (!verificarStockSuficienteVenta(ventaConstruida, editandoId)) return;
    // Con abonos (cobros o saldo a favor aplicado) no se puede editar: se valida ANTES de tocar la venta para no dejarla
    // modificada con su CxC sin regenerar.
    if (window.EVE_CXC) window.EVE_CXC.validarVentaEditable(editandoId);
    await window.actualizarDato('ventas', editandoId, ventaConstruida);
    if (window.EVE_CXC) await window.EVE_CXC.regenerarCxCDesdeVenta(editandoId, ventaConstruida);
    window.EVE_HISTORIAL.registrar({
      coleccion: 'ventas',
      registroId: editandoId,
      accion: 'edicion',
      valorAnterior: anterior ? { cliente: anterior.cliente, fecha: anterior.fecha, lineas: anterior.lineas, totalVenta: anterior.totalVenta } : null,
      valorNuevo: ventaConstruida,
      motivo
    });
    const indice = window.EVE.ventas.findIndex((v) => v.id === editandoId);
    if (indice !== -1) {
      window.EVE.ventas[indice] = { ...window.EVE.ventas[indice], ...ventaConstruida };
    }
    document.getElementById('ve-motivo').value = '';
    cerrarModalEdicion();
    actualizarDatalistsVentas();
    renderizarVista();
    window.showSuccess('Venta actualizada');
  } catch (error) {
    window.showError(error.message);
  }
}

async function confirmarEliminar(id) {
  const venta = (window.EVE.ventas || []).find((v) => v.id === id);
  const motivo = window.prompt('¿Motivo de la eliminación? (opcional)');
  if (motivo === null) return;
  try {
    await window.EVE_CXC.eliminarVentaConCxC(venta || { id }, motivo);
    const indice = window.EVE.ventas.findIndex((v) => v.id === id);
    if (indice !== -1) window.EVE.ventas.splice(indice, 1);
    renderizarVista();
    window.showSuccess('Venta eliminada');
  } catch (error) {
    window.showError(error.message);
  }
}

// ── Migración: botón ─────────────────────────────────────────────────────

function crearBotonMigracion() {
  const boton = document.createElement('button');
  boton.id = 'ventas-btn-migrar';
  boton.className = 'btn-secondary';
  boton.style.display = 'none';
  boton.addEventListener('click', async () => {
    const pendientes = registrosDestarajeVentaSinMigrar();
    if (!pendientes.length) return;
    const confirmado = window.confirm(
      `¿Migrar ${pendientes.length} registro(s) de ventas antiguas (ticket V de Báscula) a la nueva colección Ventas? Los registros originales se conservarán marcados como migrados.`
    );
    if (!confirmado) return;
    boton.disabled = true;
    try {
      const n = await migrarRegistrosDestaraje();
      window.showSuccess(`${n} registro(s) migrado(s) a Ventas`);
      actualizarDatalistsVentas();
      renderizarVista();
    } catch (error) {
      window.showError(error.message);
    } finally {
      boton.disabled = false;
    }
  });
  return boton;
}

function actualizarBotonMigracion() {
  const boton = document.getElementById('ventas-btn-migrar');
  if (!boton) return;
  const pendientes = registrosDestarajeVentaSinMigrar().length;
  boton.style.display = pendientes > 0 ? '' : 'none';
  boton.textContent = `⚠️ Migrar ${pendientes} registro(s) antiguos de Báscula`;
}

// ── Tabs, filtros y tabla ────────────────────────────────────────────────

function crearTabsInternas() {
  const nav = document.createElement('div');
  nav.className = 'tabs destaraje-subtabs';
  const definiciones = [
    { id: 'hoy', nombre: 'Hoy' },
    { id: 'semana', nombre: 'Esta Semana' },
    { id: 'mes', nombre: 'Este Mes' },
    { id: 'ultimos30', nombre: 'Últimos 30 días' },
    { id: 'todas', nombre: 'Todas' }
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
  div.id = 'ventas-filtros';
  div.className = 'card destaraje-filtros';
  div.style.display = 'none';
  const campos = [
    { id: 'vf-cliente', etiqueta: 'Cliente', tipo: 'text' },
    { id: 'vf-material', etiqueta: 'Material', tipo: 'text' },
    { id: 'vf-desde', etiqueta: 'Desde', tipo: 'date' },
    { id: 'vf-hasta', etiqueta: 'Hasta', tipo: 'date' },
    { id: 'vf-montodesde', etiqueta: 'Monto desde', tipo: 'number' },
    { id: 'vf-montohasta', etiqueta: 'Monto hasta', tipo: 'number' }
  ];
  campos.forEach((campo) => {
    const contenedor = document.createElement('label');
    contenedor.className = 'filtro-campo';
    const etiqueta = document.createElement('span');
    etiqueta.textContent = campo.etiqueta;
    contenedor.appendChild(etiqueta);
    const input = document.createElement('input');
    input.type = campo.tipo;
    input.id = campo.id;
    input.addEventListener('input', () => {
      filtros = {
        cliente: document.getElementById('vf-cliente').value,
        material: document.getElementById('vf-material').value,
        desde: document.getElementById('vf-desde').value,
        hasta: document.getElementById('vf-hasta').value,
        montoDesde: document.getElementById('vf-montodesde').value,
        montoHasta: document.getElementById('vf-montohasta').value
      };
      renderizarVista();
    });
    contenedor.appendChild(input);
    div.appendChild(contenedor);
  });
  return div;
}

function crearTabla() {
  const wrapper = document.createElement('div');
  wrapper.className = 'card destaraje-tabla-wrapper';
  const tabla = document.createElement('table');
  tabla.className = 'tabla-destaraje';
  tabla.innerHTML = `
    <thead>
      <tr><th data-tipo="ticket">Folio</th><th data-tipo="texto">Cliente</th><th data-tipo="fecha">Fecha</th><th data-tipo="texto">Material</th><th data-tipo="numero">Cantidad</th><th data-tipo="moneda">Precio Unitario</th><th data-tipo="moneda">Subtotal línea</th><th></th></tr>
    </thead>
    <tbody id="ventas-tabla-body"></tbody>
  `;
  wrapper.appendChild(tabla);
  window.activarOrdenamiento(tabla);
  return wrapper;
}

// Una fila por línea de material, con el mismo desglose que CxC (construirDocsCxCDesdeVenta). Folio, cliente, fecha y los botones
// salen solo en la primera fila; al final del folio va una fila de subtotal (subtotalVenta, sin IVA). Las filas 2..n y el subtotal llevan
// data-fila-ligada para que el ordenamiento de la tabla las mueva junto con la primera fila del folio.
function construirCeldasFila(valores) {
  return valores.map((valor) => {
    const celda = document.createElement('td');
    celda.textContent = valor;
    return celda;
  });
}

function construirCeldaAcciones(venta) {
  const celdaAcciones = document.createElement('td');
  if (window.puedeEscribir('ventas')) {
    const botonEditar = document.createElement('button');
    botonEditar.textContent = 'Editar';
    botonEditar.className = 'btn-secondary';
    botonEditar.addEventListener('click', () => abrirModalEdicion(venta));
    const botonEliminar = document.createElement('button');
    botonEliminar.textContent = 'Eliminar';
    botonEliminar.className = 'btn-secondary';
    botonEliminar.addEventListener('click', () => confirmarEliminar(venta.id));
    celdaAcciones.appendChild(botonEditar);
    celdaAcciones.appendChild(botonEliminar);
  }
  return celdaAcciones;
}

function construirFilasTabla(venta) {
  const lineasCxC = window.EVE_CXC.construirDocsCxCDesdeVenta(venta, venta.id, '');
  const detalles = lineasCxC.length > 0
    ? lineasCxC
    : [{ material: 'SIN LÍNEAS', cantidad: '', precioUnitario: '', total: venta.totalVenta }];
  const filas = detalles.map((c, indice) => {
    const fila = document.createElement('tr');
    const primera = indice === 0;
    const valores = [
      primera ? venta.folio : '', primera ? venta.cliente : '', primera ? window.formatearFecha(venta.fecha) : '',
      c.material, c.cantidad === '' ? '' : window.formatearKg(c.cantidad, c.material),
      c.precioUnitario === '' ? '' : window.formatearMonedaPrecio(c.precioUnitario),
      lineasCxC.length > 0 ? window.formatearMoneda(window.subtotalLineaVenta(venta.lineas[indice], venta, indice)) : `${window.formatearMoneda(c.total)} (sin líneas, totalVenta)`
    ];
    construirCeldasFila(valores).forEach((celda) => fila.appendChild(celda));
    if (primera) {
      fila.style.borderTop = '2px solid #bbb';
      fila.appendChild(construirCeldaAcciones(venta));
    } else {
      fila.setAttribute('data-fila-ligada', '');
      fila.appendChild(document.createElement('td'));
    }
    return fila;
  });
  const subtotal = document.createElement('tr');
  subtotal.setAttribute('data-fila-ligada', '');
  subtotal.className = 'venta-subtotal';
  subtotal.style.fontWeight = 'bold';
  const subtotalDelFolio = window.subtotalVenta(venta);
  construirCeldasFila(['', '', '', 'Subtotal ' + (venta.folio || ''), '', '', subtotalDelFolio === null ? 'Sin líneas' : window.formatearMoneda(subtotalDelFolio)])
    .forEach((celda) => subtotal.appendChild(celda));
  subtotal.appendChild(document.createElement('td'));
  filas.push(subtotal);
  return filas;
}

function llenarTabla(ventas) {
  const tbody = document.getElementById('ventas-tabla-body');
  tbody.innerHTML = '';
  if (ventas.length === 0) {
    const fila = document.createElement('tr');
    const celda = document.createElement('td');
    celda.colSpan = 8;
    celda.textContent = 'Sin ventas';
    fila.appendChild(celda);
    tbody.appendChild(fila);
    return;
  }
  ventas.forEach((v) => construirFilasTabla(v).forEach((fila) => tbody.appendChild(fila)));
}

function obtenerVentasParaTab() {
  let ventas = window.EVE.ventas || [];
  if (tabActiva === 'hoy') {
    ventas = filtrarPorHoyVentas(ventas, window.obtenerFechaMexico());
  } else if (tabActiva === 'semana') {
    ventas = filtrarPorSemanaVentas(ventas, window.obtenerInicioSemana());
  } else if (tabActiva === 'mes') {
    ventas = filtrarPorMesVentas(ventas, window.obtenerInicioMes());
  } else if (tabActiva === 'ultimos30') {
    ventas = ventas.filter((v) => window.dentroDeUltimos30Dias(v.fecha));
  } else {
    ventas = aplicarFiltrosVentas(ventas, filtros);
  }
  return ventas.slice().sort(window.compararVentasRecientes);
}

function renderizarStats(ventas) {
  const { total, sinLineas } = resumirMontosSinIva(ventas);
  const contenedor = document.getElementById('ventas-stats');
  contenedor.innerHTML = '';
  const textos = [`Ventas: ${ventas.length}`, `Total sin IVA: ${window.formatearMoneda(total)}`];
  if (sinLineas.length > 0) {
    textos.push(`Sin líneas: ${sinLineas.length} (totalVenta ${window.formatearMoneda(sinLineas.reduce((s, v) => s + (Number(v.totalVenta) || 0), 0))}, no incluidas en el total)`);
  }
  textos.forEach((texto) => {
    const span = document.createElement('span');
    span.textContent = texto;
    contenedor.appendChild(span);
  });
}

function renderizarVista() {
  document.getElementById('ventas-filtros').style.display = tabActiva === 'todas' ? '' : 'none';
  const ventas = obtenerVentasParaTab();
  renderizarStats(ventas);
  llenarTabla(ventas);
  actualizarBotonMigracion();
  actualizarVisibilidadBotonCapturaVentas();
}

// ===== Vista para captura (Hoy / Esta Semana) =====

const COLUMNAS_CAPTURA_VENTAS = [
  { clave: 'folio', etiqueta: 'Folio', ancho: '18%', truncar: true },
  { clave: 'cliente', etiqueta: 'Cliente', ancho: '32%', truncar: false },
  { clave: 'fecha', etiqueta: 'Fecha', ancho: '18%', truncar: true, formato: (valor) => window.formatearFecha(valor) },
  { clave: 'esFiscal', etiqueta: 'Fiscal', ancho: '12%', truncar: true, formato: (valor) => (valor ? 'Sí' : 'No') },
  {
    clave: 'subtotalVista', etiqueta: 'Subtotal', ancho: '20%', alineacion: 'right', truncar: true,
    formato: (valor) => (typeof valor === 'number' ? window.formatearMoneda(valor) : valor)
  }
];

// Pestañas sin etiqueta propia (Este Mes, Últimos 30 días y Todos sin fechas): la del componente común.
function construirEtiquetaPeriodoCapturaVentas(tabId) {
  if (tabId !== 'hoy' && tabId !== 'semana' && !hayFiltroFechaActivoVentas()) return window.VistaCaptura.etiquetaPeriodo(tabId, filtros);
  const { desde, hasta } = window.obtenerRangoYEtiqueta(tabId, filtros);
  if (tabId === 'todas') {
    return construirEtiquetaDiaORangoVentas(desde, hasta);
  }
  const nombreTab = tabId === 'semana' ? 'Esta Semana' : 'Hoy';
  const rango = desde === hasta ? window.formatearFecha(desde) : `${window.formatearFecha(desde)} al ${window.formatearFecha(hasta)}`;
  return `${nombreTab} · ${rango}`;
}

// 'Día dd/mm/aaaa' si es una sola fecha (desde === hasta, o solo una de las
// dos viene llena), 'Del dd/mm/aaaa al dd/mm/aaaa' si es un rango real.
function construirEtiquetaDiaORangoVentas(desde, hasta) {
  if (desde && hasta && desde !== hasta) {
    return `Del ${window.formatearFecha(desde)} al ${window.formatearFecha(hasta)}`;
  }
  const fecha = desde || hasta;
  return `Día ${window.formatearFecha(fecha)}`;
}

// Filtro por FECHA activo en 'Todas' (desde y/o hasta), a diferencia de
// filtrar solo por folio, cliente, material o monto.
function hayFiltroFechaActivoVentas() {
  return Boolean(filtros.desde || filtros.hasta);
}

function construirGruposCapturaVentasPorDia(ventas) {
  const mapa = new Map();
  ventas.forEach((venta) => {
    const clave = venta.fecha;
    if (!mapa.has(clave)) mapa.set(clave, []);
    mapa.get(clave).push(venta);
  });
  return Array.from(mapa.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([fecha, filas]) => ({
      encabezado: window.formatearFecha(fecha),
      subtotal: `Subtotal ${window.formatearMoneda(resumirMontosSinIva(filas).total)}`,
      filas
    }));
}

function construirResumenProductoCapturaVentas(ventas) {
  const mapa = new Map();
  ventas.forEach((venta) => {
    (venta.lineas || []).forEach((linea, indiceLinea) => {
      const actual = mapa.get(linea.material) || { cantidad: 0, monto: 0, unidad: linea.unidad };
      actual.cantidad += Number(linea.cantidad) || 0;
      actual.monto += window.subtotalLineaVenta(linea, venta, indiceLinea);
      mapa.set(linea.material, actual);
    });
  });
  return Array.from(mapa.entries())
    .sort((a, b) => b[1].monto - a[1].monto)
    .map(([material, datos]) => ({
      label: material,
      valor: `${datos.cantidad.toLocaleString('es-MX')} ${datos.unidad} · ${window.formatearMoneda(datos.monto)}`
    }));
}

function construirResumenClienteCapturaVentas(ventas) {
  const mapa = new Map();
  ventas.forEach((venta) => {
    mapa.set(venta.cliente, (mapa.get(venta.cliente) || 0) + (window.subtotalVenta(venta) || 0));
  });
  return Array.from(mapa.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([cliente, total]) => ({ label: cliente, valor: window.formatearMoneda(total) }));
}

function abrirVistaCapturaVentas() {
  const ventas = obtenerVentasParaTab();
  const hayVentas = ventas.length > 0;
  const agruparPorDia = tabActiva === 'semana';

  const { total: subtotal, sinLineas } = resumirMontosSinIva(ventas);
  // La tabla muestra el subtotal (sin IVA); una venta sin líneas se marca con su totalVenta y no se suma.
  const filasCaptura = ventas.map((v) => {
    const sub = window.subtotalVenta(v);
    return { ...v, subtotalVista: sub === null ? `Sin líneas (totalVenta ${window.formatearMoneda(v.totalVenta)})` : sub };
  });

  window.VistaCaptura.abrir({
    titulo: 'Ventas',
    periodo: construirEtiquetaPeriodoCapturaVentas(tabActiva),
    kpis: hayVentas ? [
      { label: 'Ventas', valor: ventas.length.toLocaleString('es-MX') },
      { label: 'Subtotal', valor: window.formatearMoneda(subtotal) },
      ...(sinLineas.length > 0 ? [{ label: 'Sin líneas', valor: String(sinLineas.length) }] : [])
    ] : undefined,
    resumenSecciones: hayVentas ? [
      { titulo: 'Cantidad y monto por producto', filas: construirResumenProductoCapturaVentas(ventas), etiquetaLabel: 'Material', etiquetaValor: 'Cant. · Monto' },
      { titulo: 'Subtotal por cliente', filas: construirResumenClienteCapturaVentas(ventas), etiquetaLabel: 'Cliente', etiquetaValor: 'Subtotal' }
    ] : undefined,
    columnas: COLUMNAS_CAPTURA_VENTAS,
    filas: (hayVentas && !agruparPorDia) ? filasCaptura : undefined,
    grupos: (hayVentas && agruparPorDia) ? construirGruposCapturaVentasPorDia(filasCaptura) : undefined,
    vacioMensaje: 'Sin ventas en este periodo'
  });
}

// Visible en todas las pestañas (sin ventas, la vista muestra su mensaje de vacío).
function actualizarVisibilidadBotonCapturaVentas() {
  const boton = document.getElementById('btn-vista-captura-ventas');
  if (boton) boton.style.display = '';
}

// ── Exportaciones ────────────────────────────────────────────────────────

// El reporte (TXT, PDF y CSV) vive en js/reportes.js y lo comparten este módulo y Finanzas > Reportes > Ventas.
// Aquí solo se arma el periodo y la selección de ventas de la pestaña activa (semana y mes no tienen tope superior, como la tabla).
function periodoYVentasParaReporte() {
  const periodo = window.obtenerRangoYEtiqueta(tabActiva, filtros);
  const hasta = (tabActiva === 'semana' || tabActiva === 'mes') ? '' : periodo.hasta;
  const extra = tabActiva === 'todas' ? filtros : {};
  return { periodo, ventas: window.obtenerVentasReporte(periodo.desde, hasta, extra) };
}

function exportarVentasTXT() {
  const { periodo, ventas } = periodoYVentasParaReporte();
  const texto = window.generarTXTVentas(ventas, periodo);
  const blob = new Blob([texto], { type: 'text/plain;charset=utf-8;' });
  window.descargarArchivo(blob, `Reporte_Ventas_${periodo.etiquetaReporte}_${window.obtenerFechaMexico()}.txt`);
}

function exportarVentasPDF() {
  const { periodo, ventas } = periodoYVentasParaReporte();
  const doc = window.generarPDFVentas(ventas, periodo);
  doc.save(`Reporte_Ventas_${periodo.etiquetaReporte}_${window.obtenerFechaMexico()}.pdf`);
}

function exportarVentasCSV() {
  const { periodo, ventas } = periodoYVentasParaReporte();
  window.exportarCSV(window.construirFilasCSVVentas(ventas), `Reporte_Ventas_${periodo.etiquetaReporte}_${window.obtenerFechaMexico()}.csv`);
}

async function exportarVentasTelegram() {
  const { periodo, ventas } = periodoYVentasParaReporte();
  try {
    const configDoc = await window.db.collection('config').doc('telegram').get();
    if (!configDoc.exists) throw new Error('Configura el token de Telegram primero (Firestore: config/telegram)');
    const { token, chatId } = configDoc.data();
    if (!token || !chatId) throw new Error('Configura el token de Telegram primero (Firestore: config/telegram)');

    const total = resumirMontosSinIva(ventas).total;
    const mensaje = [
      '🛒 REPORTE DE VENTAS',
      `Periodo: ${periodo.etiquetaPeriodo}`,
      '',
      `Total sin IVA: ${window.formatearMoneda(total)}`,
      `Número de ventas: ${ventas.length}`
    ].join('\n');
    const formDataMensaje = new FormData();
    formDataMensaje.append('chat_id', chatId);
    formDataMensaje.append('text', mensaje);
    const respuestaMensaje = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', body: formDataMensaje });
    const resultadoMensaje = await respuestaMensaje.json();
    if (!resultadoMensaje.ok) throw new Error(`Telegram rechazó el mensaje: ${resultadoMensaje.description || 'error desconocido'}`);

    const doc = window.generarPDFVentas(ventas, periodo);
    const pdfBlob = doc.output('blob');
    const formData = new FormData();
    formData.append('chat_id', chatId);
    formData.append('document', pdfBlob, `Reporte_Ventas_${periodo.etiquetaReporte}_${window.obtenerFechaMexico()}.pdf`);
    const respuestaDocumento = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: formData });
    const resultadoDocumento = await respuestaDocumento.json();
    if (!resultadoDocumento.ok) throw new Error(`Telegram rechazó el PDF: ${resultadoDocumento.description || 'error desconocido'}`);

    window.showSuccess('Reporte enviado a Telegram');
  } catch (error) {
    window.showError(error.message);
  }
}

function crearBotonesExportar() {
  const div = document.createElement('div');
  div.className = 'destaraje-exportar';
  const acciones = [
    { texto: 'TXT', fn: exportarVentasTXT },
    { texto: 'PDF', fn: exportarVentasPDF },
    { texto: 'CSV', fn: exportarVentasCSV },
    { texto: 'Telegram', fn: exportarVentasTelegram }
  ];
  acciones.forEach((accion) => {
    const boton = document.createElement('button');
    boton.textContent = accion.texto;
    boton.className = 'btn-secondary';
    boton.addEventListener('click', accion.fn);
    div.appendChild(boton);
  });
  const botonCaptura = window.VistaCaptura.crearBoton({ id: 'btn-vista-captura-ventas' });
  botonCaptura.addEventListener('click', abrirVistaCapturaVentas);
  div.appendChild(botonCaptura);
  return div;
}

// ── Registro del módulo ──────────────────────────────────────────────────

function renderVentas(container) {
  tabActiva = 'hoy';
  filtros = { cliente: '', material: '', desde: '', hasta: '', montoDesde: '', montoHasta: '' };
  editandoId = null;

  const dlProductos = document.createElement('datalist');
  dlProductos.id = 'dl-productos-venta';
  const dlClientes = document.createElement('datalist');
  dlClientes.id = 'dl-ventas-clientes';
  container.appendChild(dlProductos);
  container.appendChild(dlClientes);

  if (window.puedeEscribir('ventas')) {
    container.appendChild(crearFormulario());
    container.appendChild(crearBotonMigracion());
  }
  container.appendChild(crearTabsInternas());
  container.appendChild(crearBarraFiltros());
  const stats = document.createElement('div');
  stats.id = 'ventas-stats';
  stats.className = 'card destaraje-stats';
  container.appendChild(stats);
  container.appendChild(crearBotonesExportar());
  container.appendChild(crearTabla());
  container.appendChild(crearModalEdicion());

  if (window.puedeEscribir('ventas')) {
    document.getElementById('vt-fecha').value = window.obtenerFechaMexico();
    document.getElementById('vt-fecha-cobro').value = window.obtenerFechaMexico();
    gestorLineasFormulario.agregarLinea();
  }

  actualizarDatalistsVentas();
  renderizarVista();
}

window.EVE_MODULES.ventas = { render: renderVentas };

})();
