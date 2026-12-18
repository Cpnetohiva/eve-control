// Precio por kg con hasta 4 decimales; importes, subtotales y totales siempre a 2 decimales.
// Caso real (cliente CPR): PET ETIQUETA 21,350 kg a 14.4588 = 308,695.38 y MULTI-COLOR 2,220 kg a 5.8285 = 12,939.27;
// total 321,634.65 (suma de importes ya redondeados a centavos).
//
// 1) Helpers de js/utils.js: redondearPrecio, redondearImporte, calcularImporte, formatearPrecio, formatearMonedaPrecio,
//    precioExcedeDecimales.
// 2) Ventas (js/ventas.js): la línea guarda el precio completo, el subtotal con calcularImporte y el total como suma de importes;
//    rechaza más de 4 decimales con mensaje claro.
// 3) Pagos (js/pagos.js) y Precios (js/precios.js): mismo criterio al guardar.
// 4) Los inputs de precio por kg aceptan 4 decimales (step 0.0001, min 0) en Ventas, Pagos y Precios.
//
// Uso: node scripts/verificar-precios-4-decimales.js   (código de salida 1 si algo falla)
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..');
const leer = (r) => fs.readFileSync(path.join(RAIZ, r), 'utf8').replace(/\r\n/g, '\n');
let ok = 0, total = 0;
function afirmar(c, m) { total++; if (!c) { console.error('FALLA: ' + m); process.exitCode = 1; } else ok++; }
function igual(a, b, m) { afirmar(JSON.stringify(a) === JSON.stringify(b), `${m}: esperado ${JSON.stringify(b)}, obtenido ${JSON.stringify(a)}`); }

function extraer(src, nombre) {
  const inicio = src.indexOf('\nfunction ' + nombre + '(');
  if (inicio < 0) throw new Error('no se encontró ' + nombre);
  const fin = src.indexOf('\n}\n', inicio);
  return src.slice(inicio, fin + 3);
}

// ── Contexto con js/utils.js real ──────────────────────────────────────────────────────────────────────────────────────────
const sandbox = { console, Math, Number, String, Array, Object, JSON, Promise, RegExp, Error, Map, Set, Date, parseInt, parseFloat, Intl, setTimeout, clearTimeout };
sandbox.window = sandbox;
sandbox.document = { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, createElement() { return { style: {}, classList: { add() {} }, appendChild() {} }; } };
sandbox.EVE = { ventas: [], registrosPagos: [] };
sandbox.normalizarMaterial = (m) => String(m || '').trim().toUpperCase();
sandbox.normalizarProveedor = (m) => String(m || '').trim().toUpperCase();
sandbox.materialesConStockHistoricos = () => ['PET ETIQUETA', 'MULTI-COLOR', 'PET'];
sandbox.materialesPZ = () => [];
vm.createContext(sandbox);
try { vm.runInContext(leer('js/utils.js'), sandbox); } catch (e) { console.error('No cargó js/utils.js: ' + e.message); }
const w = sandbox;

// ── 1) Helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
['redondearPrecio', 'redondearImporte', 'calcularImporte', 'formatearPrecio', 'formatearMonedaPrecio', 'precioExcedeDecimales']
  .forEach((n) => afirmar(typeof w[n] === 'function', `utils.js exporta window.${n}`));
if (typeof w.calcularImporte === 'function') {
  const a = w.calcularImporte(21350, 14.4588);
  const b = w.calcularImporte(2220, 5.8285);
  igual(a, 308695.38, 'calcularImporte(21350, 14.4588)');
  igual(b, 12939.27, 'calcularImporte(2220, 5.8285)');
  igual(w.redondearImporte(a + b), 321634.65, 'suma de importes CPR');
  igual(w.calcularImporte(1, 1.005), 1.01, 'calcularImporte(1, 1.005)');
  igual(w.calcularImporte(100, 12.5), 1250, 'calcularImporte(100, 12.5)');
  igual(w.calcularImporte('', 'x'), 0, 'calcularImporte con valores no numéricos');
}
if (typeof w.formatearPrecio === 'function') {
  igual(w.formatearPrecio(14.5), '14.50', 'formatearPrecio(14.5)');
  igual(w.formatearPrecio(14.4588), '14.4588', 'formatearPrecio(14.4588)');
  igual(w.formatearPrecio(14.45), '14.45', 'formatearPrecio(14.45)');
  igual(w.formatearPrecio(14.4500), '14.45', 'formatearPrecio(14.4500)');
  igual(w.formatearPrecio(1234.5), '1,234.50', 'formatearPrecio con miles');
  igual(w.formatearMonedaPrecio(14.4588), '$14.4588', 'formatearMonedaPrecio(14.4588)');
  igual(w.formatearMonedaPrecio(14.5), '$14.50', 'formatearMonedaPrecio(14.5)');
}
if (typeof w.redondearPrecio === 'function') {
  igual(w.redondearPrecio(14.4588), 14.4588, 'redondearPrecio conserva 4 decimales');
  igual(w.redondearPrecio(14.45885), 14.4589, 'redondearPrecio redondea el 5.º decimal');
  igual(w.redondearPrecio(0.1 + 0.2), 0.3, 'redondearPrecio quita ruido de punto flotante');
  igual(w.precioExcedeDecimales(14.4588), false, '4 decimales es válido');
  igual(w.precioExcedeDecimales('14.45881'), true, '5 decimales se rechaza');
  igual(w.precioExcedeDecimales(14.5), false, '1 decimal es válido');
}

// ── 2) Ventas ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const ventasSrc = leer('js/ventas.js');
const codigoVentas = 'function unidadParaProducto() { return "KG"; }\n' + ['calcularSubtotal', 'calcularTotalVenta', 'construirLineasDesdeFormulario', 'construirVentaDesdeFormulario']
  .map((n) => extraer(ventasSrc, n))
  .join('\n') + '\nthis.fv = { calcularSubtotal, construirVentaDesdeFormulario };';
try { vm.runInContext(codigoVentas, sandbox); } catch (e) { afirmar(false, 'cargar funciones de ventas.js: ' + e.message); }
const fv = sandbox.fv || {};
if (fv.construirVentaDesdeFormulario) {
  const venta = fv.construirVentaDesdeFormulario({
    cliente: 'CPR', fecha: '2026-12-18',
    lineas: [{ material: 'PET ETIQUETA', cantidad: '21350', precioUnitario: '14.4588' }, { material: 'MULTI-COLOR', cantidad: '2220', precioUnitario: '5.8285' }]
  });
  igual(venta.lineas[0].precioUnitario, 14.4588, 'venta guarda el precio completo (4 decimales)');
  igual(venta.lineas[0].subtotal, 308695.38, 'subtotal de la línea 1 a centavos');
  igual(venta.lineas[1].subtotal, 12939.27, 'subtotal de la línea 2 a centavos');
  igual(venta.lineas[0].totalLinea, 308695.38, 'totalLinea a centavos');
  igual(venta.totalVenta, 321634.65, 'total de la venta = suma de importes');
  igual(fv.calcularSubtotal(1, 1.005), 1.01, 'el total en vivo usa calcularImporte');
  let mensaje = '';
  try { fv.construirVentaDesdeFormulario({ cliente: 'CPR', fecha: '2026-12-18', lineas: [{ material: 'PET', cantidad: '10', precioUnitario: '14.45881' }] }); } catch (e) { mensaje = e.message; }
  afirmar(/4 decimales/.test(mensaje), `venta con 5 decimales se rechaza con mensaje claro (obtenido: "${mensaje}")`);
  const vieja = fv.construirVentaDesdeFormulario({ cliente: 'CPR', fecha: '2026-12-18', lineas: [{ material: 'PET', cantidad: '100', precioUnitario: '12.5' }] });
  igual(vieja.totalVenta, 1250, 'venta con precio de 2 decimales sigue igual');
}

// ── 3) Pagos y Precios ─────────────────────────────────────────────────────────────────────────────────────────────────────
const pagosSrc = leer('js/pagos.js');
try { vm.runInContext(extraer(pagosSrc, 'construirRegistroDesdeFormulario') + '\nthis.fp = construirRegistroDesdeFormulario;', sandbox); } catch (e) { afirmar(false, 'cargar construirRegistroDesdeFormulario: ' + e.message); }
if (sandbox.fp) {
  const r = sandbox.fp({ ticket: '1', proveedor: 'X', material: 'PET', fecha: '2026-12-18', kg: '21350', precioPorKg: '14.4588', pagado: '0' });
  igual(r.precioPorKg, 14.4588, 'pago guarda precio a 4 decimales');
  igual(r.total, 308695.38, 'pago total a centavos');
  let mensaje = '';
  try { sandbox.fp({ ticket: '1', proveedor: 'X', material: 'PET', fecha: '2026-12-18', kg: '10', precioPorKg: '1.23456', pagado: '0' }); } catch (e) { mensaje = e.message; }
  afirmar(/4 decimales/.test(mensaje), `pago con 5 decimales se rechaza (obtenido: "${mensaje}")`);
}
const preciosSrc = leer('js/precios.js');
afirmar(/precioExcedeDecimales\(/.test(preciosSrc), 'precios.js valida máximo 4 decimales');

// ── 4) Inputs de precio por kg ─────────────────────────────────────────────────────────────────────────────────────────────
afirmar(/inputPrecio\.step = '0\.0001'/.test(ventasSrc) && /inputPrecio\.min = '0'/.test(ventasSrc), 'Ventas: input de precio step 0.0001 y min 0');
afirmar(/id="pg-precio"[^>]*step="0\.0001"[^>]*min="0"/.test(pagosSrc), 'Pagos: pg-precio step 0.0001 min 0');
afirmar(/id="pge-precio"[^>]*step="0\.0001"[^>]*min="0"/.test(pagosSrc), 'Pagos: pge-precio step 0.0001 min 0');
afirmar(/id="pr-precio"[^>]*step="0\.0001"[^>]*min="0"/.test(preciosSrc), 'Precios: pr-precio step 0.0001 min 0');
['js/cotizaciones.js', 'js/ordenescompra.js', 'js/recibosdinero.js'].forEach((f) => afirmar(/precioExcedeDecimales\(/.test(leer(f)), `${f} valida máximo 4 decimales en precio`));
['js/cotizaciones-pdf.js', 'js/ordenescompra-pdf.js', 'js/recibosdinero-pdf.js'].forEach((f) => afirmar(/formatearMonedaPrecio\(p\.precioUnitario\)/.test(leer(f)), `${f} muestra el precio con formatearMonedaPrecio`));

// ── 5) Reporte de ventas: precio promedio por producto a 4 decimales ───────────────────────────────────────────────────────
const reportesSrc = leer('js/reportes.js');
const cxcSrc = leer('js/cxc.js');
try {
  vm.runInContext(extraer(cxcSrc, 'construirDocsCxCDesdeVenta') + '\nthis.EVE_CXC = { construirDocsCxCDesdeVenta };', sandbox);
  vm.runInContext(['redondearCentavosVentas', 'compararAlfabeticoVentas', 'construirReporteVentas'].map((n) => extraer(reportesSrc, n)).join('\n')
    + '\nthis.fr = construirReporteVentas;', sandbox);
} catch (e) { afirmar(false, 'cargar construirReporteVentas: ' + e.message); }
const lineaReporte = (material, cantidad, precioUnitario) => {
  const subtotal = w.calcularImporte(cantidad, precioUnitario);
  return { material, cantidad, unidad: 'KG', precioUnitario, subtotal, ivaTrasladado: 0, ivaRetenido: 0, totalLinea: subtotal };
};
if (sandbox.fr) {
  const promedioDe = (ventas, producto) => (sandbox.fr(ventas).porProducto.find((p) => p.producto === producto) || {}).precioPromedio;
  igual(promedioDe([{ id: 'a', folio: 'V-1', cliente: 'CPR', fecha: '2026-12-18', lineas: [lineaReporte('PET ETIQUETA', 21350, 14.4588)] }], 'PET ETIQUETA'),
    14.4588, 'precioPromedio de una partida 21350 kg a 14.4588');
  const dos = [
    { id: 'b', folio: 'V-2', cliente: 'CPR', fecha: '2026-12-18', lineas: [lineaReporte('PET', 1000, 10.1234)] },
    { id: 'c', folio: 'V-3', cliente: 'CPR', fecha: '2026-12-18', lineas: [lineaReporte('PET', 1000, 10.1236)] }
  ];
  igual(promedioDe(dos, 'PET'), 10.1235, 'precioPromedio de 1000 kg a 10.1234 y 1000 kg a 10.1236');
  const rep = sandbox.fr(dos);
  igual(rep.porProducto[0].total, 20247, 'subtotal del producto sigue a centavos');
  igual(rep.totalVentas, 20247, 'total del reporte sigue a centavos');
}
afirmar(/PRECIO PROMEDIO: \$\{window\.formatearMonedaPrecio\(p\.precioPromedio\)\}/.test(reportesSrc), 'TXT de ventas: precio promedio con formatearMonedaPrecio');
afirmar(/window\.formatearMonedaPrecio\(p\.precioPromedio\), window\.formatearMoneda\(p\.total\)\]/.test(reportesSrc), 'PDF de ventas: precio promedio con formatearMonedaPrecio');
afirmar(/precioPromedio: window\.redondearPrecio\(p\.precioPromedio\)/.test(reportesSrc), 'CSV de ventas: precio promedio con redondearPrecio');

console.log(`${ok}/${total} verificaciones OK`);
