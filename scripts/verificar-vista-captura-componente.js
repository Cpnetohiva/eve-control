// Componente único de Vista para captura (js/vista-captura.js): botón común (crearBoton), etiqueta de periodo (etiquetaPeriodo) y vista a
// partir de la tabla en pantalla (abrirDesdeTabla: sin botones, casillas ni columnas de acciones; solo filas visibles). Además comprueba
// que ningún módulo arma el botón «Vista para captura» a mano: todos usan window.VistaCaptura.crearBoton.
//
// Uso: node scripts/verificar-vista-captura-componente.js   (código de salida 1 si algo falla)

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..');
const leer = (ruta) => fs.readFileSync(path.join(RAIZ, ruta), 'utf8');

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };
const igual = (real, esperado, m) => afirmar(JSON.stringify(real) === JSON.stringify(esperado), `${m}: esperado ${JSON.stringify(esperado)}, obtenido ${JSON.stringify(real)}`);

caso('ningún módulo crea el botón a mano: todos usan VistaCaptura.crearBoton', () => {
  const archivos = fs.readdirSync(path.join(RAIZ, 'js')).filter((f) => f.endsWith('.js') && f !== 'vista-captura.js');
  const aMano = archivos.filter((f) => /textContent = 'Vista para captura'|\('Vista para captura',/.test(leer(`js/${f}`)));
  igual(aMano, [], 'archivos que arman el botón por su cuenta');
  const conBoton = archivos.filter((f) => leer(`js/${f}`).includes('VistaCaptura.crearBoton('));
  igual(conBoton.sort(), ['cobros.js', 'cotizaciones.js', 'cxc.js', 'cxp.js', 'destaraje.js', 'flujo.js', 'gastos.js', 'ordenescompra.js', 'pagos.js', 'precios.js', 'recibos-pago.js', 'recibosdinero.js', 'rendimientos.js', 'ventas.js'], 'módulos con el botón común');
});

async function pagina(browser) {
  const page = await browser.newPage();
  await page.setContent('<div id="main-content"></div>');
  for (const s of ['js/utils.js', 'js/vista-captura.js']) await page.addScriptTag({ path: path.join(RAIZ, s) });
  await page.evaluate(() => {
    window.obtenerFechaMexico = () => '2026-12-17';
    window.obtenerInicioMes = () => '2026-12-01';
    window.obtenerInicioUltimos30Dias = () => '2026-11-18';
  });
  return page;
}

caso('crearBoton: mismo texto, clase y marca en todos; abre con alAbrir', async (browser) => {
  const page = await pagina(browser);
  const r = await page.evaluate(() => {
    let clics = 0;
    const b = window.VistaCaptura.crearBoton({ id: 'btn-x', alAbrir: () => { clics += 1; } });
    b.click();
    const c = window.VistaCaptura.crearBoton(() => { clics += 10; });
    c.click();
    return [b.id, b.textContent, b.className, b.type, b.dataset.vistaCaptura, clics];
  });
  igual(r, ['btn-x', 'Vista para captura', 'btn-secondary', 'button', '1', 11], 'botón');
  await page.close();
});

caso('etiquetaPeriodo: Hoy, Esta Semana (lunes a domingo), Este Mes, Últimos 30 días y Todos con o sin fechas', async (browser) => {
  const page = await pagina(browser);
  const r = await page.evaluate(() => {
    const e = window.VistaCaptura.etiquetaPeriodo;
    return [e('hoy'), e('semana'), e('mes'), e('ultimos30'), e('todos', {}), e('todas', {}), e('todos', { desde: '2026-12-01' }), e('todos', { hasta: '2026-12-05' }),
      e('rango', { desde: '2026-12-01', hasta: '2026-12-05' }), e('personalizado', { desde: '2026-12-03', hasta: '2026-12-03' })];
  });
  igual(r, ['Hoy · 17/12/2026', 'Esta Semana · 14/12/2026 al 20/12/2026', 'Este Mes · 01/12/2026 al 17/12/2026', 'Últimos 30 días · 18/11/2026 al 17/12/2026',
    'Todos', 'Todas', 'Desde 01/12/2026', 'Hasta 05/12/2026', 'Del 01/12/2026 al 05/12/2026', 'Día 03/12/2026'], 'etiquetas');
  await page.close();
});

caso('abrirDesdeTabla: quita columnas de acciones, botones y casillas; solo filas visibles; cierra con ✕ y con Escape', async (browser) => {
  const page = await pagina(browser);
  await page.evaluate(() => {
    document.getElementById('main-content').innerHTML = `<table id="t"><thead><tr><th><input type="checkbox"></th><th>Folio</th><th>Total</th><th></th><th>Acciones</th></tr></thead><tbody>
      <tr><td><input type="checkbox"></td><td>A-1</td><td>$10.00</td><td><button>Editar</button></td><td><button>Eliminar</button></td></tr>
      <tr style="display:none"><td></td><td>OCULTA</td><td>$1.00</td><td></td><td></td></tr>
      <tr><td><input type="checkbox"></td><td>A-2 <button>Ver</button></td><td>$20.00</td><td><button>Editar</button></td><td></td></tr></tbody></table>`;
    window.VistaCaptura.abrirDesdeTabla(document.getElementById('t'), { titulo: 'Prueba', periodo: 'Todos', kpis: [{ label: 'Total', valor: '$30.00' }] });
  });
  const r = await page.$eval('#vista-captura-overlay', (o) => ({
    titulo: o.querySelector('h1').textContent, periodo: o.querySelector('.captura-periodo').textContent,
    encabezados: [...o.querySelectorAll('.captura-cuerpo th')].map((th) => th.textContent),
    filas: [...o.querySelectorAll('.captura-cuerpo tbody tr')].map((tr) => [...tr.cells].map((c) => c.textContent)),
    botones: o.querySelectorAll('button:not(.captura-cerrar)').length, casillas: o.querySelectorAll('input').length
  }));
  igual(r, { titulo: 'Prueba', periodo: 'Todos', encabezados: ['Folio', 'Total'], filas: [['A-1', '$10.00'], ['A-2', '$20.00']], botones: 0, casillas: 0 }, 'vista');
  await page.click('.captura-cerrar');
  afirmar(!(await page.$('#vista-captura-overlay')), 'cierra con ✕');
  await page.evaluate(() => window.VistaCaptura.abrirDesdeTabla(null, { titulo: 'Vacía', periodo: 'Hoy', vacioMensaje: 'Nada' }));
  igual(await page.textContent('#vista-captura-overlay .captura-vacio'), 'Nada', 'sin tabla: mensaje de vacío');
  await page.keyboard.press('Escape');
  afirmar(!(await page.$('#vista-captura-overlay')), 'cierra con Escape');
  await page.close();
});

(async () => {
  let fallos = 0;
  let browser = null;
  for (const { nombre, fn } of casos) {
    try {
      if (fn.length > 0 && !browser) browser = await chromium.launch();
      await fn(browser);
      console.log(`OK   ${nombre}`);
    } catch (e) { fallos += 1; console.log(`FALLA ${nombre}\n     ${e.message.split('\n')[0]}`); }
  }
  if (browser) await browser.close();
  console.log(`\n${casos.length - fallos}/${casos.length} casos correctos`);
  process.exit(fallos ? 1 : 0);
})();
