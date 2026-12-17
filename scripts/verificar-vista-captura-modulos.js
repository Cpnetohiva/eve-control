// Vista para captura en TODOS los listados de Compras y Ventas (y Flujo de efectivo): recorre cada módulo, submenú y pestaña de periodo
// (Hoy, Esta Semana, Este Mes, Últimos 30 días, Todos y Rango/Personalizado si existe; en los módulos sin pestañas, sus filtros) y
// comprueba que el botón existe y se ve, que la vista abre, que oculta botones, casillas y columnas de acciones, que trae encabezado con
// módulo y periodo, y que se cierra. Monta los módulos reales en Chromium (Playwright) con datos simulados y permisos de escritura (para
// que las acciones existan en pantalla y se pueda verificar que la vista las oculta).
//
// Uso: node scripts/verificar-vista-captura-modulos.js              (código de salida 1 si algo falla)
//      node scripts/verificar-vista-captura-modulos.js --tabla      (además imprime la tabla de auditoría en Markdown)

const path = require('path');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..');
const HOY = '2026-12-17';
const BASE = ['js/config.js', 'js/utils.js', 'js/permisos.js', 'js/ordenar-tabla.js', 'js/vista-captura.js', 'js/reportes.js', 'js/voz.js'];
const IMPRIMIR_TABLA = process.argv.includes('--tabla');

const fechaDias = (n) => { const d = new Date(`${HOY}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
const FECHAS = [HOY, fechaDias(2), fechaDias(12)];

const cxpCuenta = (i, f) => ({ id: 'cp' + i, proveedor: 'ALFA', ticket: 'T' + i, material: 'PET', kg: 10, precioEfectivo: 10, total: 100, iva: 0, pagado: 0, saldo: 100, estado: 'pendiente', fechaTicket: f, abonos: [] });
const cxcCuenta = (i, f) => ({ id: 'cc' + i, ventaId: 'v' + i, cliente: 'ACME', folio: 'V-' + i, material: 'PET', cantidad: 10, unidad: 'KG', precioUnitario: 10, total: 100, pagado: 50, saldo: 50, estado: 'parcial', fechaVenta: f,
  abonos: [{ abonoId: 'ab' + i, monto: 50, fecha: f, referencia: 'Efectivo', fechaRegistro: `${f}T10:00:00.000Z`, grupoPagoId: 'g' + i }], abonosRevertidos: [] });

const DATOS = {
  registrosDestaraje: FECHAS.map((f, i) => ({ id: 'd' + i, ticket: 'T' + i, fechaEntrada: f, fechaSalida: f, proveedor: 'ALFA', material: 'PET', kg: 10, kgBruto: 12, tara: 2, unidad: 'KG' })),
  registrosPagos: FECHAS.map((f, i) => ({ id: 'p' + i, ticket: 'T' + i, proveedor: 'ALFA', material: 'PET', kg: 10, pagado: 100, total: 100, iva: 0, fecha: f, revertido: false, grupoPagoId: 'gp' + i, fechaRegistro: `${f}T10:00:00.000Z` })),
  cuentasPorPagar: FECHAS.map((f, i) => cxpCuenta(i, f)),
  ventas: FECHAS.map((f, i) => ({ id: 'v' + i, folio: 'V-' + i, cliente: 'ACME', fecha: f, totalVenta: 100, lineas: [{ material: 'PET', cantidad: 10, unidad: 'KG', precioUnitario: 10, subtotal: 100, ivaTrasladado: 0, ivaRetenido: 0, totalLinea: 100 }] })),
  cuentasPorCobrar: FECHAS.map((f, i) => cxcCuenta(i, f)),
  cobros: FECHAS.map((f, i) => ({ id: 'k' + i, cxcId: 'cc' + i, ventaId: 'v' + i, folio: 'V-' + i, cliente: 'ACME', material: 'PET', cantidad: 10, pagado: 50, iva: 0, fecha: f, referencia: 'Efectivo', origen: 'cxc_cobro_general', revertido: false, grupoPagoId: 'g' + i, fechaRegistro: `${f}T10:00:00.000Z` })),
  gastos: [],
  flujoMovimientos: [{ id: 'm1', fecha: '2026-09-01', tipo: 'Saldo inicial', concepto: 'Caja', importe: 1000, fechaRegistro: '2026-09-01T08:00:00.000Z' }],
  precios: [{ id: 'pr1', material: 'PET', precioEfectivo: 10, precioFactura: 11, fechaInicio: '2026-12-01', fechaRegistro: '2026-12-01T10:00:00.000Z' }],
  ordenesCompra: FECHAS.map((f, i) => ({ id: 'oc' + i, folio: 'OC-2026-000' + i, estado: 'Emitida', fecha: f, proveedor: { nombre: 'Plásticos del Norte' }, proveedorNormalizado: 'plasticos del norte',
    partidas: [{ producto: 'TAMBO', descripcion: '', cantidad: 1, unidad: 'PZ', precioUnitario: 100, descuentoPct: 0, importe: 100 }], totales: { subtotal: 100, aplicaIva: false, ivaTasa: 0.16, iva: 0, total: 100 } })),
  cotizaciones: FECHAS.map((f, i) => ({ id: 'ct' + i, folio: 'COT-2026-000' + i, estado: 'Enviada', fecha: f, cliente: { razonSocial: 'ACME SA' }, partidas: [], totales: { subtotal: 100, aplicaIva: false, iva: 0, total: 100 }, revision: 0 })),
  recibosDinero: FECHAS.map((f, i) => ({ id: 'rd' + i, tipo: 'Anticipo', cliente: { nombre: 'ACME' }, clienteNormalizado: 'acme', fecha: f, importe: 100, moneda: 'MXN', formaPago: 'Efectivo', concepto: 'Anticipo', folio: `RD-${i}`, estado: 'Emitido', historialEstados: [] })),
  proveedores: [], clientes: [], recibosPendientes: [], auditorias: [], composiciones: [], inventario: [], inventarioInicial: [], registrosVentas: [], metaPiezasDia: {},
  ordenesCompraProveedores: [], clientesCotizacion: []
};
const RECIBOS_PAGO = FECHAS.map((f, i) => ({ id: 'rp' + i, proveedor: 'ALFA', totalPago: 100, fecha: f, formaPago: 'efectivo', grupoPagoId: 'gp' + i }));

// Pestañas: selector de los botones de la barra; `vista` (opcional) abre el submenú antes.
const tabsDe = (selector) => async (page) => (await page.$$eval(selector, (bs) => bs.map((b) => b.textContent.trim()))).map((nombre, i) => ({
  nombre, activar: () => page.locator(selector).nth(i).click()
}));
const filtrosFecha = (selectorDesde, desde) => async (page) => [
  { nombre: 'Sin filtros', activar: async () => {} },
  { nombre: 'Con Desde', activar: () => page.fill(selectorDesde, desde) }
];

const MODULOS = [
  { grupo: 'Compras', modulo: 'Báscula', id: 'destaraje', scripts: ['js/destaraje.js'], vistas: [{ nombre: 'Listado', tabs: tabsDe('#main-content .destaraje-subtabs .tab') }] },
  { grupo: 'Compras', modulo: 'Pagos', id: 'pagos', scripts: ['js/anticipos-proveedor.js', 'js/cxp.js', 'js/pagos.js'], vistas: [{ nombre: 'Listado', tabs: tabsDe('#main-content .destaraje-subtabs .tab') }] },
  { grupo: 'Compras', modulo: 'Precios', id: 'precios', scripts: ['js/precios.js'], vistas: [{ nombre: 'Vistas', tabs: tabsDe('#main-content .destaraje-subtabs .tab') }] },
  {
    grupo: 'Compras', modulo: 'CxP', id: 'cxp', scripts: ['js/anticipos-proveedor.js', 'js/cxp.js', 'js/cxp-captura-pdf.js'], vistas: [
      { nombre: 'Por Proveedor', tabs: tabsDe('#cxp-proveedores-wrapper .destaraje-subtabs .tab') },
      { nombre: 'Todos', abrir: (page) => page.locator('#main-content .tabs .tab', { hasText: 'Todos' }).first().click(), tabs: tabsDe('#cxp-tabs-todos .tab') }
    ]
  },
  {
    grupo: 'Compras', modulo: 'Recibos de Pago', id: 'recibosPago', scripts: ['js/anticipos-proveedor.js', 'js/cxp.js', 'js/recibos-pago.js'],
    vistas: [{ nombre: 'Periodo', tabs: async (page) => {
      await page.waitForSelector('#rpg-periodo');
      return (await page.$$eval('#rpg-periodo option', (os) => os.map((o) => [o.value, o.textContent.trim()]))).map(([valor, nombre]) => ({ nombre, activar: () => page.selectOption('#rpg-periodo', valor) }));
    } }]
  },
  { grupo: 'Compras', modulo: 'Órdenes de Compra', id: 'ordenesCompra', scripts: ['js/cotizaciones.js', 'js/ordenescompra.js'], vistas: [{ nombre: 'Filtros', tabs: filtrosFecha('#modulo-ordenescompra .cot-filtros input[placeholder="dd/mm/aaaa"] >> nth=0', '01/12/2026') }] },
  { grupo: 'Ventas', modulo: 'Ventas', id: 'ventas', scripts: ['js/cxp.js', 'js/saldo-clientes.js', 'js/cxc.js', 'js/ventas.js'], vistas: [{ nombre: 'Listado', tabs: tabsDe('#main-content .destaraje-subtabs .tab') }] },
  {
    grupo: 'Ventas', modulo: 'CxC', id: 'cxc', scripts: ['js/cxp.js', 'js/saldo-clientes.js', 'js/cxc.js'], vistas: [
      { nombre: 'Por Cliente', tabs: tabsDe('#cxc-tabs-periodo-cliente .tab') },
      { nombre: 'Todos', abrir: (page) => page.locator('#cxc-tabs-principales .tab', { hasText: 'Todos' }).click(), tabs: tabsDe('#cxc-todos-wrapper > .tabs .tab') }
    ]
  },
  { grupo: 'Ventas', modulo: 'Cobros', id: 'cobros', scripts: ['js/cxp.js', 'js/saldo-clientes.js', 'js/cxc.js', 'js/cobros-agrupados.js', 'js/cobros.js'], vistas: [{ nombre: 'Listado', tabs: tabsDe('#main-content .destaraje-subtabs .tab') }] },
  { grupo: 'Ventas', modulo: 'Cotizaciones', id: 'cotizaciones', scripts: ['js/cotizaciones.js'], vistas: [{ nombre: 'Filtros', tabs: filtrosFecha('#main-content .cot-filtros input[placeholder="dd/mm/aaaa"] >> nth=0', '01/12/2026') }] },
  { grupo: 'Ventas', modulo: 'Recibos de dinero', id: 'recibosDinero', scripts: ['js/cotizaciones.js', 'js/recibosdinero.js'], vistas: [{ nombre: 'Filtros', tabs: filtrosFecha('#modulo-recibosdinero .cot-filtros input[placeholder="dd/mm/aaaa"] >> nth=0', '01/12/2026') }] },
  { grupo: 'Finanzas', modulo: 'Flujo de efectivo', id: 'flujo', scripts: ['js/cobros-agrupados.js', 'js/flujo.js'], vistas: [{ nombre: 'Listado', tabs: tabsDe('#main-content .destaraje-subtabs .tab') }] }
];

async function montar(browser, m) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  page.on('dialog', (d) => d.dismiss());
  await page.setContent('<div id="toast-container"></div><div id="main-content"></div>');
  await page.evaluate(() => {
    window.firebase = { initializeApp() {}, firestore() { return { enablePersistence() { return Promise.resolve(); } }; }, auth() { return { onAuthStateChanged() {} }; } };
    window.EVE_MODULES = {};
  });
  for (const s of [...BASE, ...m.scripts]) await page.addScriptTag({ path: path.join(RAIZ, s) });
  await page.evaluate(({ datos, recibos, hoy, id }) => {
    window.obtenerFechaMexico = () => hoy;
    window.puedeEscribir = () => true;
    window.puedeLeer = () => true;
    window.showError = (e) => { (window.__errores = window.__errores || []).push(e); };
    window.showSuccess = () => {};
    window.EVE_HISTORIAL = { registrar: () => {} };
    const docs = (lista) => ({ docs: lista.map((r) => ({ id: r.id, data: () => { const { id: _, ...resto } = r; return resto; } })) });
    const consulta = (lista) => ({ get: () => Promise.resolve(docs(lista)), orderBy: () => consulta(lista), where: () => consulta(lista), limit: () => consulta(lista) });
    window.db = { collection: (col) => ({ ...consulta(col === 'recibos_pago' ? recibos : []), doc: () => ({ get: () => Promise.resolve({ exists: false, data: () => ({}) }), onSnapshot() { return () => {}; } }) }) };
    window.EVE = Object.assign({ currentUser: { username: 'prueba', rol: 'admin', permisosResueltos: new Proxy({}, { get: () => 'escritura' }) } }, JSON.parse(JSON.stringify(datos)));
    window.EVE_MODULES[id].render(document.getElementById('main-content'));
  }, { datos: DATOS, recibos: RECIBOS_PAGO, hoy: HOY, id: m.id });
  await page.waitForTimeout(50);
  page.errores = errores;
  return page;
}

// Revisa la Vista para captura en el estado actual de la pantalla. Devuelve 'OK' o la lista de fallas.
async function revisar(page) {
  const fallas = [];
  const botones = page.locator('#main-content button', { hasText: 'Vista para captura' });
  if (await botones.count() === 0) return 'no existe';
  const visibles = botones.filter({ visible: true });
  if (await visibles.count() === 0) return 'oculto';
  const antes = page.errores.length;
  await visibles.first().click();
  await page.waitForTimeout(30);
  if (!(await page.$('#vista-captura-overlay'))) {
    return `no abre${page.errores.length > antes ? `: ${page.errores.slice(antes).join(' | ')}` : ''}`;
  }
  const info = await page.$eval('#vista-captura-overlay', (o) => ({
    titulo: (o.querySelector('h1') || {}).textContent || '',
    periodo: !!o.querySelector('.captura-periodo') && o.querySelector('.captura-periodo').textContent.trim() !== '',
    // Se permiten los controles propios de la vista (cerrar y la barra .captura-no-imprimir, p. ej. el PDF de CxP), no los del listado.
    accion: [...o.querySelectorAll('button')].filter((b) => !b.classList.contains('captura-cerrar') && !b.closest('.captura-no-imprimir')).map((b) => b.textContent.trim()),
    controles: [...o.querySelectorAll('input, select, textarea')].filter((c) => !c.closest('.captura-no-imprimir')).length,
    columnasAccion: [...o.querySelectorAll('th')].filter((th) => /^(acciones?|)$/i.test(th.textContent.trim()) && th.closest('.captura-cuerpo')).length,
    totales: !!o.querySelector('.captura-resumen-stats') || !!o.querySelector('.captura-vacio')
  }));
  if (!info.titulo.trim()) fallas.push('sin título');
  if (!info.periodo) fallas.push('sin periodo');
  if (info.accion.length) fallas.push(`muestra botones (${info.accion.join(', ')})`);
  if (info.controles) fallas.push('muestra casillas/controles');
  if (info.columnasAccion) fallas.push('muestra columna de acciones');
  if (!info.totales) fallas.push('sin totales');
  await page.click('#vista-captura-overlay .captura-cerrar');
  if (await page.$('#vista-captura-overlay')) fallas.push('no cierra');
  if (page.errores.length > antes) fallas.push(`error JS: ${page.errores.slice(antes).join(' | ')}`);
  return fallas.length ? fallas.join('; ') : 'OK';
}

(async () => {
  const browser = await chromium.launch();
  const resultados = [];
  for (const m of MODULOS) {
    for (const v of m.vistas) {
      let page;
      try {
        page = await montar(browser, m);
        if (v.abrir) await v.abrir(page);
        const tabs = await v.tabs(page);
        if (tabs.length === 0) resultados.push({ m, v, tab: '—', r: 'sin pestañas encontradas' });
        for (const t of tabs) {
          let r;
          try {
            await t.activar();
            await page.waitForTimeout(30);
            r = await revisar(page);
          } catch (e) { r = 'error: ' + e.message.split('\n')[0]; }
          resultados.push({ m, v, tab: t.nombre, r });
        }
      } catch (e) {
        resultados.push({ m, v, tab: '—', r: 'no se pudo montar: ' + e.message.split('\n')[0] });
      } finally {
        if (page) await page.close();
      }
    }
  }
  await browser.close();
  const fallidos = resultados.filter((x) => x.r !== 'OK');
  if (IMPRIMIR_TABLA) {
    console.log('| Menú | Módulo | Submenú / vista | Pestaña | Resultado |');
    console.log('|---|---|---|---|---|');
    resultados.forEach((x) => console.log(`| ${x.m.grupo} | ${x.m.modulo} | ${x.v.nombre} | ${x.tab} | ${x.r} |`));
    console.log('');
  }
  resultados.forEach((x) => console.log(`${x.r === 'OK' ? 'ok   ' : 'FALLA'} ${x.m.modulo} › ${x.v.nombre} › ${x.tab}${x.r === 'OK' ? '' : ': ' + x.r}`));
  console.log(`\n${resultados.length - fallidos.length}/${resultados.length} pestañas correctas`);
  process.exit(fallidos.length ? 1 : 0);
})();
