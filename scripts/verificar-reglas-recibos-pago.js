// Reglas de recibos_pago en firestore.rules (aprobadas 2026-12-17).
//
// No hay emulador ni firebase-tools en el proyecto, así que la prueba toma del archivo real las expresiones `allow` del bloque
// match /recibos_pago y las funciones puedeLeer / puedeEscribir / esAdminEscritura, y las evalúa en JavaScript con usuarios
// simulados (permisosResueltos). Casos pedidos:
//   - solo flujo: puede leer y NO puede crear;
//   - cxp escritura: puede crear;
//   - sin permisos: no puede leer ni crear;
//   - nadie borra; update solo con esMarcaDeReversion() (2026-12-18: marcar revertido desde CxP; sus casos contra el emulador están en
//     scripts/verificar-reglas-reversion.js).
// Además comprueba que el resto de firestore.rules es idéntico al de antes del cambio (commit 0d03082), salvo la función
// esMarcaDeReversion y el allow update de pagos que la usa, y que no se tocó
// rules-test/firestore.rules.
//
// Uso: node scripts/verificar-reglas-recibos-pago.js   (código de salida 1 si algún caso falla)

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const RAIZ = path.join(__dirname, '..');
const BASE = '0d03082';
const leer = (r) => fs.readFileSync(path.join(RAIZ, r), 'utf8').replace(/\r\n/g, '\n');
const reglas = leer('firestore.rules');

const casos = [];
const caso = (nombre, fn) => casos.push({ nombre, fn });
const afirmar = (c, m) => { if (!c) throw new Error(m); };

function bloque(texto, encabezado) {
  const ini = texto.indexOf(encabezado);
  afirmar(ini >= 0, `no está ${encabezado}`);
  let nivel = 0;
  for (let i = texto.indexOf('{', ini + encabezado.length); i < texto.length; i += 1) {
    if (texto[i] === '{') nivel += 1;
    if (texto[i] === '}') { nivel -= 1; if (nivel === 0) return texto.slice(ini, i + 1); }
  }
  throw new Error(`bloque sin cerrar: ${encabezado}`);
}

const recibos = bloque(reglas, 'match /recibos_pago/{docId}');
function expresion(op) {
  const m = recibos.match(new RegExp(`allow ${op}: if ([^;]+);`));
  afirmar(m, `sin allow ${op}`);
  return m[1].trim();
}

// Las funciones auxiliares deben seguir siendo las que esta evaluación imita.
caso('funciones auxiliares sin cambios', () => {
  afirmar(/function puedeLeer\(modulo\) \{\s*return estaAutenticado\(\) && \(esAdminEscritura\(\) \|\| permisoModulo\(modulo\) in \['lectura', 'escritura'\]\);/.test(reglas), 'puedeLeer');
  afirmar(/function puedeEscribir\(modulo\) \{\s*return estaAutenticado\(\) && \(esAdminEscritura\(\) \|\| permisoModulo\(modulo\) == 'escritura'\);/.test(reglas), 'puedeEscribir');
  afirmar(/function esAdminEscritura\(\) \{\s*return estaAutenticado\(\) && permisoModulo\('admin'\) == 'escritura';/.test(reglas), 'esAdminEscritura');
});

function evaluar(op, usuario) {
  const permiso = (m) => (usuario && usuario[m]) || 'ninguno';
  const auth = !!usuario;
  const esAdminEscritura = () => auth && permiso('admin') === 'escritura';
  const puedeLeer = (m) => auth && (esAdminEscritura() || ['lectura', 'escritura'].includes(permiso(m)));
  const puedeEscribir = (m) => auth && (esAdminEscritura() || permiso(m) === 'escritura');
  const js = expresion(op);
  // La marca de reversión depende del documento (diff de campos); aquí solo se evalúa su primer requisito, la escritura en CxP.
  if (js === 'esMarcaDeReversion()') return puedeEscribir('cxp');
  afirmar(/^[\w\s'()|&!]+$/.test(js), `expresión inesperada: ${js}`);
  // Expresión tomada de firestore.rules y validada arriba (solo llamadas a estas funciones, ||, && y !).
  return Function('puedeLeer', 'puedeEscribir', 'esAdminEscritura', `return (${js});`)(puedeLeer, puedeEscribir, esAdminEscritura);
}

const USUARIOS = {
  'solo flujo (lectura)': { flujo: 'lectura' },
  'solo flujo (escritura)': { flujo: 'escritura' },
  'cxp escritura': { cxp: 'escritura' },
  'cxp lectura': { cxp: 'lectura' },
  'pagos escritura': { pagos: 'escritura' },
  'pagos lectura': { pagos: 'lectura' },
  'admin escritura': { admin: 'escritura' },
  'sin permisos (autenticado)': {},
  'dashboard interno solamente': { dashboard: 'lectura' },
  'sin sesión': null
};

const ESPERADO = {
  //                               read   create update delete   (update = puede intentar marcar revertido)
  'solo flujo (lectura)':         [true,  false, false, false],
  'solo flujo (escritura)':       [true,  false, false, false],
  'cxp escritura':                [true,  true,  true,  false],
  'cxp lectura':                  [true,  false, false, false],
  'pagos escritura':              [true,  true,  false, false],
  'pagos lectura':                [true,  false, false, false],
  'admin escritura':              [true,  true,  true,  false],
  'sin permisos (autenticado)':   [false, false, false, false],
  'dashboard interno solamente':  [false, false, false, false],
  'sin sesión':                   [false, false, false, false]
};

Object.keys(USUARIOS).forEach((nombre) => {
  caso(`${nombre}: read/create/update/delete = ${ESPERADO[nombre].join('/')}`, () => {
    const obtenido = ['read', 'create', 'update', 'delete'].map((op) => evaluar(op, USUARIOS[nombre]));
    afirmar(JSON.stringify(obtenido) === JSON.stringify(ESPERADO[nombre]), `obtenido ${obtenido.join('/')}`);
  });
});

caso('solo cambió el bloque de recibos_pago; las demás colecciones quedan igual', () => {
  const antes = execSync(`git show ${BASE}:firestore.rules`, { cwd: RAIZ, encoding: 'utf8' }).replace(/\r\n/g, '\n');
  const recibosAntes = bloque(antes, 'match /recibos_pago/{docId}');
  const sinReversion = (texto) => texto
    .replace(/    \/\/ Reversión de un pago a proveedor[\s\S]*?\n    function esMarcaDeReversion\(\) \{[\s\S]*?\n    \}\n\n/, '')
    .replace(/      \/\/ Revertir una operación desde CxP[^\n]*\n      allow update: if esMarcaDeReversion\(\);\n/, '');
  afirmar(antes.replace(recibosAntes, '@@') === sinReversion(reglas.replace(recibos, '@@')), 'hay cambios fuera de recibos_pago y de la marca de reversión');
  afirmar(!/allow (write|delete): if (?!false)/.test(recibos), 'recibos_pago no gana write/delete');
  afirmar(expresion('update') === 'esMarcaDeReversion()', 'el único update de recibos_pago es la marca de reversión');
  afirmar(/affectedKeys\(\)\.hasOnly\(\['revertido', 'revertidoMotivo', 'revertidoPor', 'fechaReversion'\]\)/.test(reglas), 'hasOnly con los 4 campos');
  afirmar(/request\.resource\.data\.get\('revertido', false\) == true/.test(reglas) && /resource\.data\.get\('revertido', false\) != true/.test(reglas), 'no se desmarca ni se reedita');
});

caso('rules-test/firestore.rules no se tocó', () => {
  const cambios = execSync(`git diff --name-only ${BASE} -- rules-test/firestore.rules`, { cwd: RAIZ, encoding: 'utf8' }).trim();
  afirmar(cambios === '', `cambió: ${cambios}`);
});

let fallas = 0;
for (const { nombre, fn } of casos) {
  try { fn(); console.log(`OK   ${nombre}`); } catch (e) { fallas += 1; console.log(`FALLA ${nombre}\n      ${e.message}`); }
}
console.log(`\n${casos.length - fallas}/${casos.length} casos correctos`);
if (fallas > 0) process.exitCode = 1;
