# Manual de Operación — EVE Control

Este manual documenta el funcionamiento real de EVE Control, módulo por módulo, basado
en el código fuente (`js/*.js`). Se construye de forma incremental y aprobada por bloques.

**Última actualización:** sección 18, Pagos a proveedores y anticipos (recibos de pago, PDF, Flujo agrupado, estado de cuenta
sencillo y ¿Dónde está el dinero?) — 2026-12-17. Las secciones 1 a 17 siguen con fecha 2026-09-12.
Manual completo: 15 módulos + Mapa de Interacciones consolidado.

---

## Índice

1. [Destaraje](#1-destaraje)
2. [Precios](#2-precios)
3. [CxP (Cuentas por Pagar)](#3-cxp-cuentas-por-pagar)
4. [Pagos](#4-pagos)
5. [Control Producción](#5-control-producción)
6. [Rendimientos / Subproductos](#6-rendimientos--subproductos)
7. [Inventario](#7-inventario)
8. [Ventas](#8-ventas)
9. [Trazabilidad](#9-trazabilidad-dentro-de-control-producción)
10. [Dashboard](#10-dashboard)
11. [Reportes](#11-reportes)
12. [Auditoría OCR](#12-auditoría-ocr)
13. [Comisiones](#13-comisiones)
14. [Admin](#14-admin)
15. [PWA / Offline](#15-pwa--offline)
16. [Mapa de Interacciones](#16-mapa-de-interacciones)
17. [Flujo de efectivo](#17-flujo-de-efectivo)
18. [Pagos a proveedores y anticipos](#18-pagos-a-proveedores-y-anticipos)

---

## 1. Destaraje

### 1.1 Propósito y alcance

> **Nota:** desde el commit 9f32985, el nombre visible en la interfaz para el usuario es
> "Báscula". Este manual sigue usando "Destaraje" como nombre del módulo/capítulo porque
> así se llaman el permiso de rol, la colección de Firestore y las funciones internas —
> no hay cambio de identidad, solo de etiqueta visible.

Destaraje es el punto de entrada de material comprado a proveedores: registra cada
ticket físico de báscula (proveedor, material, kilos, fecha de entrada y fecha de
salida del camión). Es el primer eslabón de la cadena de datos del sistema — de aquí
se derivan las Cuentas por Pagar (CxP), y a través de ellas los Pagos.

**Qué NO cubre:**
- No calcula precios ni montos a pagar — eso ocurre en CxP, que toma cada registro de
  Destaraje y le aplica el precio vigente del material (módulo Precios).
- No gestiona ventas de material procesado. Sin embargo, por diseño técnico, la
  colección Firestore `destaraje` también almacena registros de venta legacy marcados
  con `ticket = 'V'` (ver Nota Técnica 1.8.1) — estos se enrutan al módulo Ventas y no
  aparecen en la vista de Destaraje.
- No audita ni compara contra evidencia fotográfica — eso es el módulo Auditoría OCR.

### 1.2 Quién lo usa

El acceso se controla por el permiso de rol `destaraje` (`js/permisos.js`,
`window.puedeLeer('destaraje')` / `window.puedeEscribir('destaraje')`), asignado desde
Admin → Roles y Permisos con tres niveles posibles: `ninguno`, `lectura`, `escritura`.

- **Sin acceso (`ninguno`):** la pestaña "Báscula" ni siquiera aparece en la barra de
  navegación (`tabsVisiblesPorPermiso` en `js/auth.js`).
- **Lectura:** ve las pestañas Hoy / Esta Semana / Todos, las estadísticas (Total
  Registros, Total KG, Total PZ si aplica), la barra de filtros y los botones de
  exportación (TXT/PDF/CSV). No ve el formulario de captura ni los botones
  Editar/Eliminar en la tabla.
- **Escritura:** además de lo anterior, ve el formulario de captura (incluyendo el
  botón de dictado por voz 🎤) y puede Editar o Eliminar cualquier registro.

### 1.3 Flujo de uso paso a paso

1. El usuario con escritura abre la pestaña "Báscula". Por defecto se muestra la
   sub-pestaña **Hoy** (registros cuya `fechaSalida` es la fecha actual en zona horaria
   de México).
2. Llena el formulario: Ticket, Proveedor (con autocompletado vía `datalist`, lista de
   proveedores ya usados + `PROVEEDORES_COMUNES`), Material (catálogo cerrado, ver 1.4),
   Kg, Fecha Entrada, Fecha Salida. Alternativamente puede usar el botón 🎤 para dictar
   los 5 campos por voz (`parseDestaraje` en `js/voz.js` separa el texto reconocido en
   segmentos y llena el formulario automáticamente para revisión antes de guardar).
3. Al enviar, el sistema valida campos obligatorios y que Kg sea un número mayor a 0
   (`construirRegistroDesdeFormulario`), normaliza proveedor y material (mayúsculas +
   alias conocidos), guarda en Firestore (colección `destaraje`) y lo agrega a la tabla
   en memoria sin recargar la página.
4. Para revisar el histórico completo, cambia a la sub-pestaña **Todos**, donde aparece
   una barra de filtros (Ticket, Desde, Hasta, Proveedor, Material) — todos son campos
   de texto/fecha libres, sin catálogo cerrado en el filtro.
5. Para corregir un registro ya guardado, usa "Editar": abre un modal con los mismos
   campos más un campo opcional de "Motivo del cambio". El ticket en edición debe ser
   estrictamente numérico (`/^\d+$/`) — el modal de edición rechaza cualquier otro
   formato. Cada edición y eliminación queda registrada en el módulo Historial
   (`window.EVE_HISTORIAL.registrar`) con el valor anterior, el valor nuevo y el motivo.
   **Si lo que se corrige es el Kg** y el ticket ya tiene Cuenta por Pagar, la CxP se
   recalcula sola en el mismo guardado (ver 1.4 y capítulo 3.3, paso 9); si la cuenta ya
   tiene abonos, la edición del Kg se bloquea ("Revierte los abonos de la CxP primero").
   Si el ticket ya se usó como entrada en Control Producción, o tiene una auditoría OCR
   `COINCIDE`, el sistema muestra una advertencia con confirmación antes de guardar.
6. Para exportar, usa los botones TXT / PDF / CSV de la barra de exportación — cada uno
   respeta la sub-pestaña activa y los filtros aplicados (ver 1.7).

### 1.4 Reglas de negocio y validaciones clave

- **Catálogo de materiales cerrado:** el formulario usa un `<select>` con
  `window.MATERIALES_COMUNES` (20 valores fijos, p. ej. BIDON, CRISTAL CON ETIQUETA,
  LECHERO, PET, etc.) — no se puede capturar un material fuera de esa lista desde la UI.
- **Proveedor no es un catálogo cerrado:** es texto libre con sugerencias
  (`PROVEEDORES_COMUNES` + historial de proveedores ya usados). Se normaliza a
  mayúsculas y se resuelven alias conocidos (`window.PROVEEDORES_ALIAS`, p. ej.
  "ARTURO" → "ARTURO LARA"). Un mismo proveedor escrito de varias maneras se unifica con ese
  alias (ver "Alias de proveedor" abajo).
- **Alias de proveedor (`window.PROVEEDORES_ALIAS`, `js/config.js`):** Báscula guarda el proveedor con
  `window.normalizarProveedor` (mayúsculas, espacios limpios y alias), igual que CxP, Pagos y Precios.
  Alias actuales → nombre que se guarda: `ARTURO` → ARTURO LARA; `JESUS` → JESÚS; `FÉLIX` y `FELIX` →
  FELIX LOZANO; `J.ENRIQUE`, `J. ENRIQUE`, `J ENRIQUE`, `J.E.`, `J`, `ENRIQUE` y `JOSE ENRIQUE` → JOSE
  ENRIQUE; `ANTONIO HERNANDEZ` → ANTONIO HERNANDEZ (sin acento); `GERMAN` → GERMAN; `MARIO M` → MARIO M;
  `JUANA G` y `JUANA G.0` → JUANA.
  **La clave ignora mayúsculas, acentos, puntos y espacios repetidos:** `J.E.`, `J. E.` y `j e` son la
  misma clave; `GERMÁN`, `german` y `German` también; `JUANA G.` y `JUANA G` comparten clave y `JUANA G.0` es
  otra. Solo cuenta el nombre **completo**: `JOSE ENRIQUEZ`, `JUANA GOVEA` o `MARIO MORANO` no se tocan. Un
  proveedor sin alias se guarda como lo escribió (mayúsculas y espacios limpios, **sin quitar acentos**: el
  canónico JESÚS lleva acento) y aparece en las sugerencias desde ese momento; nunca se bloquea.
  **Cómo agregar una variante nueva:** una línea en `PROVEEDORES_ALIAS` (`'VARIANTE': 'NOMBRE CANÓNICO'`),
  una prueba en `scripts/verificar-proveedor-alias.js`, subir `CACHE_NAME` y correr `verificar-appshell`. Antes
  de agregarla, confirma que ninguna otra persona real se escriba igual (una variante como `J` o `ENRIQUE`
  sueltos captura todo lo que se escriba exactamente así). **Los alias unifican lo que se guarda desde ahora
  y, en memoria, lo ya guardado al cargar los datos; no reescriben Firestore:** los registros viejos con la
  variante siguen así en la base y se corrigen aparte, con un script de Admin.
- **Materiales por pieza (PZ):** `window.MATERIALES_PZ` (`TAMBO`, `CAJA CO30`,
  `CAJA CH25`, `CAJA AGRO20`) reutilizan el mismo campo `kg` para representar número de
  piezas — `calcularStatsDestaraje` los excluye del total en kilos y los suma aparte
  como "Total PZ".
- **Kg > 0 obligatorio:** rechaza guardar si Kg no es un número finito mayor a 0.
- **Ticket 'V' reservado:** si el ticket capturado es exactamente `'V'`, el registro se
  guarda en Firestore pero se omite silenciosamente de la tabla en memoria de Destaraje
  (pertenece a Ventas — ver Nota Técnica 1.8.1).
- **Edición restringida a tickets numéricos:** el modal de edición exige que el ticket
  cumpla `/^\d+$/`, a diferencia del formulario de alta que no impone ese formato.
- **Operador de Báscula (sin lectura de CxP): edita sin ver la CxP.** Un usuario que no puede leer CxP
  no ve montos y el sistema **no consulta** `cuentas_por_pagar`, `pagos` ni recibos para él. Como antes
  de la regla de abajo: ticket, proveedor, material y fecha de entrada se guardan libres, solo en
  `destaraje` y con el historial de siempre, sin preguntar por actualizar la CxP; el **kg** sigue
  bloqueado con *El kg de un ticket solo se corrige desde CxP. Avisa al responsable de CxP para que use
  Editar kg.* Si ese cambio deja un ticket ya aprobado distinto de su CxP, el sistema no lo impide: **Admin
  recibe un aviso** (ver más abajo) con el ticket exacto para que decida.
- **Aviso de tickets desalineados (solo Admin):** los usuarios con lectura de CxP **y** de Báscula ven en
  Báscula y en CxP una franja amarilla "N tickets con diferencias entre Báscula y CxP" con el botón
  **Ver**. El modal lista ticket, campo que difiere (material, proveedor, kg o fecha de entrada), valor
  en Báscula, valor en CxP, quién editó y cuándo (si el historial ya está cargado; si no, queda vacío),
  sin montos. Se recalcula con los datos ya cargados (no hace lecturas nuevas), no se descarta y
  desaparece cuando ya no hay diferencias. Se empareja por número de ticket (material y kg iguales,
  luego material, luego cualquier cuenta libre); el ticket V se excluye, un ticket sin CxP no se marca
  y una CxP sin renglón en Báscula se marca como "CxP sin renglón en Báscula". La función es
  `EVE_CXP.detectarDesalineacionBasculaCxP`; no corrige nada sola.
- **Editar un ticket que ya tiene CxP (Báscula y CxP cambian juntas, usuarios con lectura de CxP):** Báscula es el origen de
  ticket, proveedor, material, kg y fecha de entrada; la CxP guarda lo mismo más precio y
  total. Al guardar una edición que cambia alguno de esos cinco campos, `manejarEnvioEdicion`
  llama a `EVE_CXP.validarEdicionBascula` **antes de escribir nada**. Reglas:

  | Caso | Situación del ticket | Qué pasa |
  |---|---|---|
  | **A** | Sin CxP ligada (pendiente de aprobar) o un cambio que la CxP no replica (fecha de salida) | Edición libre con el permiso actual de Báscula; solo se escribe `destaraje` |
  | **B** | Con CxP y sin pagos | Solo si el usuario puede escribir en Báscula **y** en CxP. Ticket, proveedor (se normaliza con `normalizarProveedor`), material, kg y fecha de entrada se actualizan en `destaraje` y `cuentas_por_pagar` en **una transacción** con lectura fresca de Firestore. Con material, proveedor o fecha de entrada nuevos el precio y el total se recalculan con `obtenerPrecioVigente(material, fechaEntrada, proveedor)` (se reinicia el precio negociado); si solo cambian ticket o kg se conserva el precio congelado. El proveedor ya no se pregunta con una confirmación: se propaga solo. Historial con valor anterior y nuevo en las dos colecciones |
  | **C** | Con pagos no revertidos (`pagos`), abonos, saldo a favor aplicado o un recibo pendiente de pago | Se bloquea: *Este ticket tiene pagos: revierte los pagos en CxP/Pagos y vuelve a editar.* (con recibo pendiente: la cuenta está incluida en un recibo pendiente, cancélalo primero) |
  | **D** | Varias filas del mismo material y kg que no se distinguen (en CxP o en Báscula), o la CxP no se puede ligar sin ambigüedad | Se bloquea: *El ticket tiene varias filas que no se pueden distinguir; revisalo en CxP.* |
  | **E** | El usuario puede leer CxP pero no escribirla, incluida una CxP que aparece mientras se edita (un usuario sin lectura de CxP no entra aquí: es el operador de arriba) | Se bloquea: *Este ticket ya tiene cuenta por pagar: solo Admin puede corregirlo.* |
  | **F** | Sin conexión y el ticket tiene CxP | Se bloquea: no se edita sin internet |

  Si el material, la fecha de entrada o el proveedor nuevo no tienen precio vigente, se
  bloquea con: *No hay precio vigente para el material nuevo con esa fecha y proveedor.
  Captura el precio en Precios antes de cambiar el material.* Si un pago llega mientras se
  edita, la transacción lo detecta y no escribe nada. La CxP se liga por ticket + proveedor y
  luego por material y kg (`elegirFilaDelTicket`). Una corrección solo de kg usa el mismo
  camino (precio y comisión congelados: ticket 1160, 1380 → 1350 kg da total 8775.00).

### 1.5 Datos que produce/consume

- **Colección Firestore:** `destaraje` (constante `window.COLECCIONES.DESTARAJE`).
- **Campos del documento:** `ticket`, `proveedor`, `material`, `kg`, `fechaEntrada`,
  `fechaSalida`, `fechaRegistro` (agregado al insertar en memoria).
- **Carga inicial:** `js/auth.js` (`cargarDatosEnParalelo`) trae toda la colección
  `destaraje` y la separa con `clasificarDestaraje` en `window.EVE.registrosDestaraje`
  (tickets numéricos) y `window.EVE.registrosVentas` (ticket `'V'`).
- **Historial de auditoría de cambios:** cada edición/eliminación se registra también en
  la colección que usa `window.EVE_HISTORIAL.registrar` (módulo Historial).

### 1.6 Interacción con otros módulos

- **→ CxP:** cada registro de Destaraje es candidato a generar una Cuenta por Pagar.
  CxP lo detecta mediante `listarPendientesSinAuditar` (compara contra
  `window.EVE.cuentasPorPagar` para no duplicar y contra los resultados de auditorías ya
  procesadas). Si CxP aún no tiene datos, todos los registros de Destaraje sin foto
  auditada aparecen como pendientes en la alerta de CxP.
- **↔ CxP (edición del ticket):** editar ticket, proveedor, material, kg o fecha de entrada de un
  registro con CxP actualiza su CxP en el mismo lote (reglas A a F de §1.4); a la inversa,
  "Editar kg", "Editar material" y "Editar proveedor" en CxP actualizan también el registro de
  Destaraje del mismo ticket en el mismo lote (si no se encuentra o es ambiguo, se bloquea). Inventario y Control Producción leen el Kg directamente de
  `window.EVE.registrosDestaraje`, así que reflejan el valor nuevo sin cambios; los procesos
  de Control Producción que ya usaron el ticket **no se modifican** (se avisa antes de
  guardar). Comisiones y Reportes solo leen CxP y muestran el Kg nuevo. Pagos no se toca.
- **→ Auditoría OCR:** el módulo de auditoría compara fotos de tickets contra estos
  registros de Destaraje para marcarlos como `COINCIDE`, `CON_DIFERENCIAS`,
  `NO_VERIFICADO` o `SIN_REGISTRO`.
- **→ Ventas:** los registros con ticket `'V'` terminan en `window.EVE.registrosVentas`,
  fuera de la vista de Destaraje.
- **Depende de:** nada — es el punto de entrada de datos de compra de material.

### 1.7 Reportes/exportaciones relacionados

Desde la barra de exportación de Destaraje (`crearBotonesExportar`), respetando la
sub-pestaña activa (Hoy/Semana/Todos) y los filtros de la vista "Todos":
- **TXT** (`exportarReporteDestarajeTXT`)
- **PDF** (`exportarReporteDestarajePDF`)
- **CSV** (`exportarReporteDestarajeCSV`) — usa `construirFilasCSV` con
  `{ destaraje: datos.destaraje, ventas: [], pagos: [] }`, es decir, el CSV generado
  desde Destaraje **excluye** ventas y pagos aunque la función subyacente soporte
  ambos (se usa también desde el reporte general).

No hay integración con Telegram para Destaraje individual (esa función existe para CxP
y Pagos, ver sus secciones).

### 1.8 Errores comunes y qué hacer

| Mensaje | Causa | Solución |
|---|---|---|
| "Todos los campos son obligatorios" | Falta ticket, proveedor, material, fecha de entrada o fecha de salida | Completa el campo faltante antes de guardar |
| "Kg debe ser un número mayor a 0" | El campo Kg está vacío, es 0, negativo o no numérico | Corrige el valor de Kg |
| "Ticket debe ser numérico" | Se intentó editar un registro y el campo Ticket del modal no cumple `/^\d+$/` | Usa solo dígitos en el ticket al editar |
| "Revierte los abonos de la CxP primero" | Se editó el Kg de un registro cuyo ticket ya tiene una CxP con abonos activos (o con saldo a favor aplicado) | Revierte los abonos desde CxP y vuelve a editar el Kg |
| "El kg de un ticket solo se corrige desde CxP. Avisa al responsable de CxP para que use Editar kg." / "...requiere permiso de escritura en CxP." | El usuario no puede leer/escribir CxP y el ticket requiere (o podría requerir) recalcular su cuenta | Avisa al responsable de CxP para que corrija el Kg con "Editar kg" |
| "Este ticket tiene pagos: revierte los pagos en CxP/Pagos y vuelve a editar." | Se editó un ticket cuya CxP tiene pagos, abonos o saldo a favor aplicado | Revierte los pagos desde CxP o Pagos y vuelve a editar |
| "El ticket tiene varias filas que no se pueden distinguir; revisalo en CxP." | Dos renglones iguales (mismo material y kg) o una CxP que no se puede ligar a un solo registro de Báscula | Revisa el ticket en CxP y Báscula y corrige un renglón desde CxP |
| "Este ticket ya tiene cuenta por pagar: solo Admin puede corregirlo." | El usuario puede leer CxP pero no escribirla | Que lo corrija Admin |
| "No hay precio vigente para el material nuevo con esa fecha y proveedor..." | El material, la fecha o el proveedor nuevos no tienen precio vigente | Captura el precio en Precios y vuelve a editar |
| "Tu navegador no soporta reconocimiento de voz" | El botón 🎤 se usó en un navegador sin Web Speech API | Usa el formulario manual o cambia de navegador (Chrome/Edge recomendados) |

#### Nota técnica 1.8.1 — Doble uso del ticket `'V'`

El formulario de captura de Destaraje no impide escribir `'V'` como ticket. Si ocurre,
el registro se guarda en Firestore normalmente, pero `insertarRegistroEnMemoria` lo
descarta silenciosamente de la tabla (sin aviso al usuario) porque ese valor está
reservado para registros legacy de Ventas. El registro sí es visible tras recargar la
página, porque en la carga inicial `clasificarDestaraje` lo enruta a
`window.EVE.registrosVentas`. Esto puede confundir a un usuario que capture por error
`'V'` como ticket: verá el mensaje "Registro guardado" pero el registro desaparecerá de
la tabla de Destaraje sin explicación visible en pantalla.

---

## 2. Precios

### 2.1 Propósito y alcance

Precios mantiene la lista de precios por Kg de cada material, con vigencia histórica
(fecha inicio/fin), y permite definir ajustes de precio específicos por combinación
Material + Proveedor. Es la fuente de verdad que CxP consulta para calcular el monto a
pagar de cada ticket de Destaraje.

**Qué NO cubre:**
- No genera Cuentas por Pagar ni aplica los precios a tickets — solo los define. La
  aplicación ocurre en CxP al momento de generar cada cuenta (`obtenerPrecioVigente`,
  usado desde `cxp.js`).
- No gestiona la comisión por Kg (existe una comisión global separada,
  `window.EVE.comisionPorKg`, configurada en Admin, que se suma al precio del material
  para obtener el "Precio Efectivo"). **Nota:** la comisión está discontinuada desde el
  31/08/2026 (`comisionPorKg = 0` de ahí en adelante); el histórico de $0.10/kg solo
  aplica a tickets con fecha anterior a esa fecha — ver capítulo Comisiones.
- No permite eliminar ni editar un precio o ajuste "in place" — cada cambio de precio
  es un nuevo registro con su propia vigencia (ver 2.4).

### 2.2 Quién lo usa

Controlado por el permiso de rol `precios`. Sin acceso, la pestaña no aparece.

- **Lectura:** ve las tres vistas (Precios Vigentes, Historial Completo, Ajustes por
  Proveedor), puede imprimir la lista de precios y exportar CSV. No ve los botones
  "+ Nuevo Precio", "+ Nuevo Ajuste por Proveedor", "Actualizar precio", "Eliminar" ni
  "Desactivar".
- **Escritura:** además de lo anterior, puede crear precios nuevos, crear ajustes por
  proveedor, actualizar un precio existente (equivalente a crear uno nuevo desde esa
  fecha), eliminar un precio del historial y desactivar un ajuste por proveedor.

Adicionalmente existe el permiso extra `ventas_precios` (`js/permisos.js`,
`tienePermisoExtra('ventas_precios')`), que **no** se evalúa dentro del módulo Precios
en sí, sino en el módulo Ventas (`js/ventas.js`): permite a un usuario sin acceso al
módulo Precios consultar precios vigentes desde la pantalla de Ventas.

### 2.3 Flujo de uso paso a paso

1. El usuario abre la pestaña "Precios"; por defecto ve **Precios Vigentes**: una tabla
   con Material, Precio, Comisión (global), Precio Efectivo (precio + comisión),
   vigente desde y notas.
2. Para dar de alta un precio nuevo, hace clic en "+ Nuevo Precio": selecciona Material
   (catálogo cerrado), captura Precio por Kg, Fecha de vigencia y notas opcionales. Si
   la fecha elegida cae dentro del rango de un precio ya existente (vigente o
   histórico) para ese material, el sistema muestra una advertencia in-line indicando
   que ese precio anterior quedará cerrado un día antes de la nueva fecha.
3. Al guardar, si corresponde, se cierra automáticamente el precio anterior
   (`fechaFin = nuevaFecha - 1 día`) y se crea el nuevo registro heredando el
   `fechaFin` original del precio cerrado (para no perder el límite si ya tenía uno).
4. Para actualizar un precio ya vigente, usa el botón "Actualizar precio" en la fila
   correspondiente — abre el mismo modal con el material prellenado.
5. Para revisar el histórico completo de un material, cambia a **Historial Completo**,
   selecciona el material en el selector y ve todas sus vigencias pasadas con su
   duración en días. Desde ahí puede "Eliminar" un precio del historial (con
   confirmación explícita de que no afecta CxP ya generadas).
6. Para definir un ajuste específico por proveedor (p. ej. un descuento o sobreprecio
   para un proveedor puntual), cambia a **Ajustes por Proveedor**, hace clic en
   "+ Nuevo Ajuste por Proveedor" y captura Material, Proveedor, Tipo de Ajuste (Monto
   Fijo o Porcentaje), Valor y Fecha de vigencia. El mismo mecanismo de cierre
   automático por fecha aplica aquí, mancomunado por Material+Proveedor.
7. Para dejar de aplicar un ajuste vigente, usa "Desactivar" (confirmación explícita de
   que no afecta CxP ya generadas, porque el ajuste queda copiado en cada CxP al
   generarse).
8. Para imprimir o exportar, usa "Imprimir lista de precios" (abre una ventana nueva
   con formato de impresión) o "Exportar CSV" (histórico completo, precios + ajustes).

### 2.4 Reglas de negocio y validaciones clave

- **Catálogo de materiales cerrado**, igual que en Destaraje (`MATERIALES_COMUNES`).
  PET es un material más de ese catálogo: necesita su propio precio vigente definido
  aquí como cualquier otro material — no existe ningún mecanismo especial para él.
- **Un precio por fecha exacta:** no se puede crear un precio para un material que
  inicie exactamente en una fecha ya usada por otro precio del mismo material — hay que
  eliminar el existente primero. Mismo criterio para ajustes por proveedor
  (Material+Proveedor+fecha exacta).
- **Encadenamiento automático de vigencias:** al insertar un precio con fecha dentro de
  un rango existente, ese precio existente se cierra un día antes
  (`window.restarUnDia`) y el nuevo hereda el `fechaFin` original. Si la fecha no cae
  dentro de ningún rango existente, el sistema busca el siguiente precio futuro del
  mismo material y usa el día anterior a esa fecha como `fechaFin` del nuevo registro.
- **Precio > 0 obligatorio.** Valor de ajuste debe ser distinto de 0.
- **Los cambios no son retroactivos sobre CxP ya generadas:** cada Cuenta por Pagar
  copia el precio y el ajuste aplicado en el momento de su creación
  (`precioBase`, `ajusteProveedorAplicado`), así que eliminar o desactivar un
  precio/ajuste posterior no altera cuentas ya generadas.

### 2.5 Datos que produce/consume

- **Colecciones Firestore:** `precios` (`window.COLECCIONES.PRECIOS`) y
  `ajustes_precio_proveedor` (`window.COLECCIONES.AJUSTES_PRECIO_PROVEEDOR`).
- **Campos de `precios`:** `material`, `precio`, `fechaInicio`, `fechaFin` (o `null` si
  vigente), `notas`, `creadoPor`, `fechaRegistro`.
- **Campos de `ajustes_precio_proveedor`:** `material`, `proveedor`, `tipoAjuste`
  (`'monto'` o `'porcentaje'`), `valorAjuste`, `fechaInicio`, `fechaFin`.
- **Estado en memoria:** `window.EVE.precios` y `window.EVE.ajustesPrecioProveedor`,
  cargados en `js/auth.js` bajo el permiso del módulo `precios`.
- **Config relacionada:** `window.EVE.comisionPorKg`, cargada desde
  `window.obtenerComisionVigente` (no pertenece a este módulo, se define en Admin, pero
  se usa para calcular el Precio Efectivo mostrado aquí).

### 2.6 Interacción con otros módulos

- **→ CxP:** al generar una Cuenta por Pagar, `window.obtenerPrecioVigente(material,
  fechaEntrada, proveedor)` consulta el precio vigente del material en la fecha del
  ticket y, si existe, el ajuste vigente para ese Material+Proveedor. Si no hay precio
  vigente para el material en esa fecha, CxP **no puede generar la cuenta** y lanza el
  error `Sin precio vigente para "<material>" en la fecha <fecha>`.
- **→ Ventas:** con el permiso extra `ventas_precios`, el módulo Ventas puede consultar
  precios vigentes sin necesidad de acceso de lectura al módulo Precios completo.
- **Depende de:** nada directamente, pero es un requisito previo obligatorio para que
  CxP pueda operar sobre cualquier material.
- **Qué pasa si Precios aún no tiene datos:** cualquier ticket de Destaraje de un
  material sin precio vigente queda bloqueado para generar CxP hasta que se capture un
  precio con `fechaInicio` anterior o igual a la fecha del ticket.

### 2.7 Reportes/exportaciones relacionados

- **Imprimir lista de precios** (`abrirVistaImpresionPrecios`): abre una ventana nueva
  del navegador con una tabla de Material/Precio/Fecha Inicio/Fecha Fin agrupada por
  material y lanza el diálogo de impresión (`ventana.print()`). Si el navegador bloquea
  la ventana emergente, se muestra el error "El navegador bloqueó la ventana de
  impresión. Habilita pop-ups para este sitio."
- **Exportar CSV** (`exportarPreciosCSV`): histórico completo (no solo lo vigente),
  combinando Precios Generales y Ajustes por Proveedor en un solo archivo, con columna
  `Tipo` para distinguirlos. Nombre de archivo:
  `lista_precios_completa_<fecha>.csv`.

### 2.8 Errores comunes y qué hacer

| Mensaje | Causa | Solución |
|---|---|---|
| "El material es obligatorio" | No se seleccionó material al guardar precio o ajuste | Selecciona un material del catálogo |
| "El precio debe ser un número mayor a 0" | Precio vacío, 0 o negativo | Corrige el valor |
| "Ya existe un precio para X que inicia exactamente el [fecha]..." | Ya hay un precio/ajuste con esa fecha de inicio exacta para ese material (o material+proveedor) | Elige otra fecha o elimina el precio existente desde el historial |
| "El valor del ajuste debe ser un número distinto de 0" | Se intentó guardar un ajuste con valor 0 | Usa un valor distinto de cero (negativo para descuento) |
| "El navegador bloqueó la ventana de impresión..." | Pop-ups bloqueados al usar "Imprimir lista de precios" | Habilitar pop-ups para el sitio y reintentar |

---

## 3. CxP (Cuentas por Pagar)

### 3.1 Propósito y alcance

CxP convierte cada registro de Destaraje en una obligación de pago hacia el proveedor:
calcula el monto (kg × precio efectivo), controla abonos parciales, saldo pendiente,
saldo a favor del proveedor, y exige una aprobación (foto auditada, manual, o "anterior
al corte") antes de generar la cuenta. Es el módulo más sensible del sistema en
términos de control interno, porque involucra dinero.

**Qué NO cubre:**
- No registra el pago físico en sí como transacción "cerrada" e inmutable — cada abono
  puede revertirse (con motivo obligatorio), lo cual re-abre el saldo. El registro de
  pago paralelo vive en la colección `pagos` (módulo Pagos), generado automáticamente
  cuando se registra un abono desde CxP.
- No calcula ni aplica precios — los toma tal cual del módulo Precios en el momento de
  generar la cuenta.
- No procesa ni interpreta fotos de tickets — depende de que el módulo Auditoría OCR le
  entregue resultados ya clasificados como `COINCIDE`.

### 3.2 Quién lo usa

Controlado por el permiso de rol `cxp`.

- **Lectura:** ve la vista "Por Proveedor" (tarjetas con Total/Pagado/Saldo por
  proveedor, detalle de cuentas, historial de abonos) y la vista "Todos" (con filtros de
  fecha/proveedor/material/estado). Ve la barra de alerta de tickets pendientes de
  auditar, pero **no** ve los botones de acción: "Aprobar manualmente TODOS",
  "Generar pendientes anteriores al corte", "Aprobar manualmente" por ticket,
  "Registrar Pago", "Revertir" (abono o saldo a favor), "Ajustar precio", "Editar
  material". Ve el botón "Exportar CSV" (no está gateado por permiso de escritura).
- **Escritura:** acceso completo a todas las acciones anteriores.
- El permiso extra `cxp_reportes` (evaluado en el módulo Reportes, no en CxP) habilita
  la opción "CxP" en el selector de módulo de Reportes para generar estados de cuenta,
  consolidados e historial de pagos en TXT/PDF/CSV/Telegram (ver 3.7 y el futuro
  capítulo de Reportes).

### 3.3 Flujo de uso paso a paso

Existen **tres caminos** para que un ticket de Destaraje se convierta en una Cuenta por
Pagar:

1. **Vía auditoría fotográfica (flujo normal):** el módulo Auditoría OCR procesa fotos
   de tickets y las compara contra Destaraje. Los que resultan `COINCIDE` se pueden
   generar en lote con el botón "💰 Generar CxP de tickets COINCIDEN" desde Auditoría
   (`generarCxPDesdeAuditoria`), que llama internamente a CxP.
2. **Vía "Generar pendientes anteriores al corte":** para tickets con `fechaEntrada`
   anterior a la fecha de corte de auditoría configurada
   (`window.EVE.fechaCorteAuditoria`, por defecto `2026-07-01`), no se exige foto. El
   botón en la barra de alerta de CxP genera todas las cuentas pendientes de ese tipo de
   una sola vez (`generarCxPSinFoto`).
3. **Vía aprobación manual:** para tickets posteriores al corte que no tienen foto
   auditada, un usuario con escritura puede aprobarlos uno por uno desde la lista
   expandible de pendientes (botón "Aprobar manualmente", exige un motivo obligatorio),
   o en bloque con "Aprobar manualmente TODOS" (usa un motivo genérico fijo pensado para
   la carga histórica inicial de 2026, con confirmación explícita antes de ejecutar).

Una vez generada la cuenta:

4. En la vista "Por Proveedor", el usuario ve el total adeudado por proveedor. Si el
   proveedor tiene saldo a favor (de pagos anteriores que excedieron su deuda), se
   aplica automáticamente a la siguiente cuenta que se genere para ese proveedor
   (`aplicarSaldoAFavor`), antes de que el usuario intervenga.
5. Para registrar un pago, usa "Registrar Pago" sobre la tarjeta del proveedor: puede
   indicar un ticket específico (abono dirigido a esa cuenta) o dejarlo vacío para un
   "pago general", que se distribuye automáticamente entre las cuentas con saldo
   pendiente de ese proveedor, de la más antigua a la más reciente
   (`distribuirPago`). Si el monto excede la deuda total, el excedente se guarda como
   saldo a favor del proveedor (con confirmación si el proveedor no tenía cuentas
   pendientes). Ese sobrante también crea su documento en `pagos` con `origen: 'anticipo'` y
   el mismo `grupoPagoId` que el movimiento de saldo a favor (`registrarAnticipoEnPagos`), para
   que aparezca en Pagos y en Flujo de efectivo (§17). Si esa escritura falla, el saldo a favor
   queda guardado y se muestra un aviso.
6. Cada pago registrado genera también un documento en la colección `pagos` (ver
   módulo Pagos) con el mismo `grupoPagoId`, que permite revertir ambos en conjunto.
7. Si un abono fue un error, se puede "Revertir" desde el detalle de abonos de la
   cuenta (exige motivo). Esto mueve el abono de `abonos` a `abonosRevertidos`,
   recalcula pagado/saldo/estado, y si el abono provenía de un `grupoPagoId` también
   revierte el movimiento de saldo a favor asociado y el registro correspondiente en
   `pagos` (el pago de ese ticket y, si el grupo tenía sobrante, también su anticipo).
   Un movimiento de saldo a favor se puede revertir también por separado desde la tabla de
   saldo a favor del proveedor (solo los de monto positivo, o sea los anticipos): esa
   reversión marca revertidos **solo los anticipos** de ese `grupoPagoId` en `pagos`; los
   pagos de tickets del mismo grupo siguen vigentes porque sus abonos de CxP no se tocan (para
   revertirlos se revierte cada abono). Las filas "Aplicado automáticamente a CxP del ticket X"
   (monto negativo) no tienen botón de reversión: se deshacen revirtiendo el abono "Saldo a favor
   aplicado automáticamente" de esa cuenta, lo que devuelve el monto al saldo a favor y no toca
   la colección `pagos` (esa aplicación nunca generó un pago).
8. Antes de que una cuenta reciba cualquier abono, se puede "Ajustar precio" (negociar
   un precio distinto al de Lista de Precios, con motivo obligatorio) o "Editar
   material" (si el ticket se catalogó mal, con motivo obligatorio y re-cálculo del
   precio vigente para el nuevo material; también actualiza el material del registro de Báscula
   del mismo ticket en el mismo lote). Ambas acciones se bloquean en cuanto la
   cuenta tiene al menos un abono aplicado ("Revierte los abonos primero").
9. Si el peso del ticket estaba mal, se puede corregir el Kg de dos maneras, y en ambas
   la CxP y el registro de Báscula quedan con el mismo valor:
   - **Desde Báscula:** al editar el Kg del registro, la CxP del mismo ticket y proveedor
     se recalcula automáticamente (ver capítulo 1.4).
   - **Desde CxP, botón "Editar kg"** (junto a "Ajustar precio" y "Editar material"):
     abre un modal con el Kg nuevo (mayor a 0) y un motivo obligatorio. Al confirmar se
     recalcula la cuenta y se actualiza también el Kg del registro de Báscula del mismo
     ticket (`corregirKgCxP`). El botón queda deshabilitado si la cuenta tiene abonos,
     es de saldo inicial, o el usuario no tiene escritura en Báscula.
   Si el ticket ya es entrada de un proceso de Control Producción, o tiene una auditoría
   OCR `COINCIDE`, aparece una advertencia con confirmación antes de guardar: el proceso
   conserva el Kg anterior y el resultado de la auditoría no cambia, aunque el Kg nuevo ya
   no coincida con la foto auditada.

### 3.4 Reglas de negocio y validaciones clave

- **No se duplican cuentas por ticket:** `yaExisteCxP` impide generar dos veces una CxP
  para el mismo ticket.
- **Precio vigente obligatorio:** si no hay precio vigente para el material en la fecha
  del ticket, no se puede generar la cuenta (error explícito con el nombre del material
  y la fecha).
- **Precio Efectivo = precio de Lista (o negociado) + comisión por Kg vigente** en la
  fecha del ticket (`window.obtenerComisionVigente`). El ajuste por proveedor, si
  existe, ya está incorporado en el precio antes de sumar la comisión. **Nota:** la
  comisión está discontinuada desde el 31/08/2026 (vale $0 para tickets con fecha igual
  o posterior); solo los tickets anteriores a esa fecha suman el histórico de
  $0.10/kg — ver capítulo Comisiones.
- **Saldo a favor se aplica automáticamente** a la siguiente cuenta generada del mismo
  proveedor, sin intervención manual, en el momento de crear la CxP.
- **Estado calculado:** `pendiente` (sin abonos), `parcial` (con abonos, saldo > 0),
  `liquidado` (saldo ≈ 0, tolerancia de 0.001).
- **Reversión con verificación de concurrencia:** `ajustarPrecioCxP` y
  `editarMaterialCxP` primero relee el documento fresco desde Firestore
  (`verificarSinPagosFrescos`) para detectar si alguien más registró un pago mientras se
  editaba; si el documento ya no existe o ya tiene pago, la operación se cancela con un
  mensaje explícito.
- **Cuentas de saldo inicial histórico** (`aprobacion.tipo === 'saldo_inicial'`) no
  permiten Ajustar precio, Editar material ni Editar kg (no tienen precio/material/kg
  aplicable en el sentido normal).
- **Corrección de Kg (`corregirKgCxP` / `calcularCorreccionKgCxP`):** solo sin abonos
  activos (`abonos` vacío y `pagado` = 0). El **saldo a favor aplicado** cuenta como abono:
  `aplicarSaldoAFavor` lo guarda como un abono con referencia "Saldo a favor aplicado
  automáticamente" y un movimiento negativo en `proveedores.saldoAFavor`; para corregir el
  Kg hay que revertir ese abono, lo que devuelve el monto al saldo a favor del proveedor.
  Tras la corrección el saldo a favor **no** se vuelve a aplicar solo. El recálculo usa el
  precio base (`precioNegociado` o `precioAplicado`) y la `comisionPorKg` congelados,
  conserva el IVA, y deja `saldo = total` y `estado = pendiente`. Siempre se relee la
  cuenta de Firestore (`verificarSinPagosFrescos`) y se exige permiso `cxp` con escritura.
- **Abonos requieren `abonoId` para poder revertirse:** si un abono antiguo no tiene
  `abonoId` (dato previo al fix de reversión), el sistema rechaza la reversión con un
  mensaje explícito en vez de fallar silenciosamente.

### 3.5 Datos que produce/consume

- **Colección Firestore:** `cuentas_por_pagar` (`window.COLECCIONES.CUENTAS_POR_PAGAR`).
- **Campos clave del documento:** `ticket`, `proveedor`, `material`, `kg`,
  `fechaTicket`, `precioAplicado`, `precioBase`, `comisionPorKg`, `precioEfectivo`,
  `montoMaterial`, `montoComision`, `total`, `pagado`, `saldo`, `estado`,
  `origenAuditoria`, `idAuditoria`, `idFotoAuditoria`, `aprobacion` (`{tipo, motivo,
  aprobadoPor, fecha}`), `abonos[]`, `abonosRevertidos[]`, `precioNegociado`,
  `motivoAjustePrecio`, `ajusteProveedorAplicado`, `materialAnterior`,
  `motivoAjusteMaterial`, `kgAnterior`, `motivoAjusteKg` (solo si el Kg fue corregido),
  `creadoPor`.
- **Estructura de cada abono:** `{ monto, fecha, referencia, registradoPor,
  fechaRegistro, grupoPagoId, abonoId }`. Al revertirse, se le agregan `motivo`,
  `revertidoPor`, `fechaReversion` y se mueve a `abonosRevertidos`.
- **Colección relacionada:** `proveedores` (saldo a favor por proveedor, array
  `saldoAFavor[]` con `{monto, fecha, motivo, grupoPagoId, revertido}`).
- **Escribe también en:** colección `pagos` (un documento por cada abono aplicado desde
  CxP, con `origen: 'cxp_pago_ticket'` o `'cxp_pago_general'`).
- **Estado en memoria:** `window.EVE.cuentasPorPagar`, `window.EVE.proveedores`,
  `window.EVE.auditorias`, `window.EVE.registrosPagos` (compartido con Pagos).

### 3.6 Interacción con otros módulos

- **← Destaraje:** fuente de los registros candidatos a CxP (`registrosDestaraje`).
- **↔ Destaraje (ticket):** corregir kg, material o proveedor en cualquiera de los dos módulos
  actualiza al otro en una sola transacción y con historial en las dos colecciones; con pagos se
  bloquea (ver §1.4 y 3.3 paso 9). Pagos no se modifica; Comisiones y Reportes leen el Kg nuevo de CxP.
- **← Precios:** consulta obligatoria de precio vigente + ajuste por proveedor antes de
  poder generar cualquier cuenta.
- **← Auditoría OCR:** entrega los resultados `COINCIDE` que disparan la generación
  automática de CxP con evidencia fotográfica.
- **→ Pagos:** cada abono registrado desde CxP crea un documento espejo en `pagos`.
  Revertir un abono desde CxP también revierte (marca `revertido: true`) el documento
  correspondiente en Pagos.
- **→ Proveedores (saldo a favor):** aplica y registra automáticamente movimientos de
  saldo a favor al generar cuentas o al recibir pagos que exceden la deuda.
- **Qué pasa si Destaraje o Precios aún no tienen datos:** sin registros de Destaraje no
  hay nada que generar; sin precio vigente para un material, ese ticket específico
  queda bloqueado (los demás no se ven afectados).

### 3.7 Reportes/exportaciones relacionados

- **Exportar Resumen** (botón en CxP, `exportarCxPResumenCSV`): descarga
  `cuentas_por_pagar_resumen_proveedor_<fecha>.csv` con una fila por proveedor
  (Proveedor, Total, Pagado, Saldo) y una fila final `TOTAL GENERAL`. Respeta el
  periodo del tab activo (Hoy/Esta Semana/Este Mes en "Por Proveedor", o Esta
  Semana/Este Mes en "Todos"); si el tab activo es "Todos", exporta el histórico
  completo.
- **Exportar Detalle** (botón en CxP, `exportarCxPDetalleCSV`): dispara **dos**
  descargas en una sola acción, también respetando el periodo del tab activo —
  - `cuentas_por_pagar_detalle_<fecha>.csv`: una fila por cuenta, con totales agregados
    (Total, Pagado, Saldo, Cantidad Abonos, Cantidad Abonos Revertidos).
  - `cuentas_por_pagar_abonos_<fecha>.csv`: una fila por abono individual, incluyendo
    los revertidos con su motivo, quién revirtió y cuándo (columna `Estado Abono`:
    `Activo` o `Revertido`).
- **Periodos de CxP:** "Esta Semana" es de lunes a domingo (`window.obtenerRangoSemana`
- **Vista para captura (Por Proveedor):** solo lista los tickets con saldo de al menos 1 centavo; los tickets ya pagados no aparecen y un proveedor sin tickets con saldo no genera bloque. Entra por `fechaTicket` dentro del periodo del tab activo (no por la fecha de los abonos) y respeta el interruptor de socios. El subtotal de cada proveedor es la suma de los saldos de las filas mostradas. **Exportar Resumen** y **Exportar Detalle** no usan este filtro: siguen incluyendo los tickets liquidados del periodo.
- **Orden de la Vista para captura:** arriba de la tabla hay un selector "Ordenar por" con **Fecha** (por defecto, el comportamiento de siempre: `fechaTicket` ascendente), **Ticket** (numérico de menor a mayor; el 9 va antes que el 80 y el 100; las cuentas sin ticket, como el saldo inicial, van al final) y **Material** (A-Z sin distinguir mayúsculas ni acentos, de modo que "cartón" y "CARTON" quedan juntos; dentro de cada material, por fecha y luego por ticket). El orden aplica solo a los tickets dentro de cada proveedor: no cambia el orden de los proveedores, los subtotales, el Resumen ni qué tickets se muestran (sigue el filtro de saldo, el interruptor de socios y los saldos iniciales). La elección se guarda en `localStorage` con la clave `cxp_captura_orden`; si el navegador bloquea el almacenamiento, se recuerda mientras la app siga abierta. Al cambiar el orden la vista se vuelve a armar y conserva la selección de proveedores y "Mostrar solo seleccionados". **Descargar PDF** y **Compartir** fotografían lo que está en pantalla, así que salen en el mismo orden; el selector no aparece en el PDF ni al imprimir.
- **Criterio de saldo en CxP:** un saldo menor a 0.01 se considera liquidado (`esLiquidadoCxP` en `js/cxp.js`). Es un solo criterio para `calcularEstado`, las listas de Por Proveedor y Todos, el conteo "proveedores con saldo pendiente", Saldo por proveedor del Resumen y la Vista para captura. Un proveedor cuyo saldo total sea menor a 0.01 no aparece. Solo decide si un saldo cuenta como pendiente: no cambia cómo se suman los saldos ni los datos guardados en Firestore, y respeta el interruptor de socios y los saldos iniciales. Un ticket con estado guardado "parcial" pero saldo menor a 0.01 se muestra como liquidado sin modificar el registro. El mismo criterio rige en los pagos: el reparto PEPS, los recibos, los abonos y "Pagos" no asignan nada a un ticket con saldo menor a 0.01; si el pago excede los saldos reales, el sobrante va a saldo a favor.
- **Redondeo a centavos:** `window.redondearCentavos` (`js/utils.js`) es la única función de redondeo. Se aplica al calcular y guardar el total de ticket (kg × precio y comisión), el saldo, el pagado y los abonos (`aplicarAbono`, `distribuirPago`, saldo a favor, `revertirAbono`), Ajustar precio, Ajustar IVA, Editar kg, Editar material, el saldo inicial y el total del formulario de Pagos. Evita residuos como 1.2100000000000002. El precio por kg y las sumas por proveedor no se redondean (las sumas se muestran con `formatearMoneda`). El IVA prorrateado de cada pago (`calcularIvaProrrateado`) tampoco cambia. Los datos ya guardados no se modifican: `scripts/listar-residuos-cxp.js` (solo lectura, requiere llave de servicio de Firebase con `--key`) lista las cuentas con saldo entre 0 y 0.01 o con total o saldo que no son múltiplos de centavo.
  en `js/utils.js`), igual que en todos los módulos, tanto en "Por Proveedor" como en
  "Todos". Hoy ⊂ Esta Semana; Este Mes va del día 1 sin tope; Rango y todos los periodos
  filtran por `fechaTicket` comparando cadenas AAAA-MM-DD. El ciclo de pago sábado→viernes
  (`calcularCorteSemanalCxP`) ya no define "Esta Semana".
- **Desde el módulo Reportes** (requiere el permiso extra `cxp_reportes`): Estado de
  Cuenta por proveedor, Consolidado por proveedor, e Historial de Pagos, cada uno en
  TXT/PDF/CSV y como mensaje/documento de Telegram
  (`enviarReporteCxPTelegram`). Estos reportes usan `aplanarAbonosCxP`, que solo itera
  el array `abonos` de cada cuenta — **los abonos revertidos quedan excluidos
  automáticamente** porque ya no están en ese array (se movieron a
  `abonosRevertidos` al revertirse).

### 3.8 Errores comunes y qué hacer

| Mensaje | Causa | Solución |
|---|---|---|
| "Sin precio vigente para "X" en la fecha [fecha]" | El material del ticket no tiene un precio cuya `fechaInicio` sea anterior o igual a la fecha del ticket | Captura un precio para ese material en Precios con fecha de vigencia adecuada |
| "No se encontró una cuenta por pagar para ese ticket" | Se registró un pago dirigido a un ticket que no tiene CxP generada para ese proveedor | Verifica el número de ticket o genera primero la CxP correspondiente |
| "El monto debe ser mayor a 0" | Campo monto vacío, 0 o negativo al registrar un pago | Corrige el monto |
| "Este abono no tiene un identificador válido y no puede revertirse (dato anterior al fix de reversión)." | El abono es de datos migrados/antiguos sin `abonoId` | No se puede revertir automáticamente; requiere corrección manual directa en Firestore o vía Admin |
| "No se puede ajustar el precio / editar el material: esta cuenta ya tiene abonos aplicados. Revierte los abonos primero." | Se intentó ajustar precio o material en una cuenta que ya recibió pagos | Revertir todos los abonos de esa cuenta antes de poder editarla |
| "Esta cuenta recibió un pago mientras se editaba, desde otra sesión..." | Otro usuario registró un abono en la misma cuenta mientras el primero tenía el modal de ajuste abierto | Recargar y revisar el estado actual antes de reintentar |
| "Revierte los abonos de la CxP primero" | Se intentó corregir el Kg (desde Báscula o con "Editar kg") de una cuenta con abonos activos o saldo a favor aplicado | Revertir los abonos de la cuenta y repetir la corrección |
| "Esta cuenta es un saldo inicial histórico y no tiene kg aplicable." | Se intentó editar el Kg de una cuenta cargada como saldo inicial | No aplica: las cuentas de saldo inicial no tienen Kg |
| "El motivo es obligatorio" / "Kg debe ser un número mayor a 0" | El modal "Editar kg" se envió sin motivo o con un Kg vacío, 0 o negativo | Captura el motivo y un Kg mayor a 0 |
| "Corregir el kg también actualiza el registro de Báscula... permiso de escritura en Báscula." | El usuario puede editar CxP pero no escribir en Báscula | Pide la corrección a un usuario con escritura en ambos módulos |
| "El ticket N tiene varias cuentas por pagar / varios renglones en Báscula: ..." | El ticket tiene varios renglones y no se puede determinar cuál corregir por material ni por Kg | Corrige el Kg desde el otro módulo, donde el renglón es explícito |
| "Esta cuenta ya no existe — probablemente fue eliminada. Recarga la página." | Se intentó ajustar una cuenta que fue eliminada por otro usuario/proceso | Recargar la página |

---

### 3.x Interruptor de socios y saldos iniciales

**Incluir material de socios.** Arriba del Resumen de CxP hay un interruptor (activo por defecto). Al apagarlo, los proveedores socios (`PROVEEDORES_SOCIOS` en `js/config.js`: GERMAN y MARIO M) dejan de contarse en el Total Adeudado General, el Resumen, Saldo por proveedor y el Consolidado de Reportes. Solo cambia lo que se ve: no modifica ni borra datos. Queda guardado en el navegador (`cxp_incluir_socios`).

**Registrar saldo inicial.** El botón "Registrar saldo inicial" (barra de exportación de CxP) crea una cuenta con `tipo = saldo_inicial`, sin ticket ni kg, con total y saldo iguales al monto. No permite Editar kg, material, proveedor ni precio.
- Suma en Total Adeudado General y Saldo por proveedor (con la línea "de los cuales saldo inicial").
- No suma en Total del periodo, ni en los totales de Compras > Pagos, ni en las compras del dashboard.
- Se descuenta con "Abono a saldo inicial" en Pagos (más antiguo primero) o con un pago normal al proveedor; ambos salen en Flujo de efectivo.

### Botón «↻ Actualizar» (Báscula y CxP)

A la derecha de la barra de subpestañas de Compras > Báscula y Compras > CxP: **Báscula** trae los tickets nuevos (y las cuentas por pagar nuevas y las auditorías, si tu rol lee CxP) y **CxP** vuelve a leer las cuentas por pagar completas (por los saldos), las auditorías y los tickets nuevos, y refrescan contador, Total Adeudado General, saldos por proveedor y tickets sin auditar; **no** recargan la app ni leen otros módulos (proveedores, precios, ventas…), **no** ven ediciones o borrados hechos en tickets viejos (para eso, recarga la página), y conservan pestaña, filtros, scroll e «Incluir material de socios». Muestra «Actualizado HH:MM». El botón se deshabilita («Actualizando…») solo mientras la actualización está en curso, así un clic durante la carga no dispara otra lectura, y queda disponible en cuanto termina, con éxito o con error; no hay espera extra entre una actualización y otra.

## 4. Pagos

### 4.1 Propósito y alcance

Registro de pagos a proveedores por material recibido y control del flujo de efectivo
semanal (ministraciones vs. pagos). Cubre dos rutas de captura: pagos vinculados a una
Cuenta por Pagar (CxP) generada previamente, y pagos "sueltos" capturados directamente
en este módulo (con o sin vínculo automático a una CxP existente).

**Barra de totales.** Muestra Registros, Total KG y Total Pagado (este último suma solo los
abonos dentro de la vista). Ya no hay "Total Deuda": la deuda por ticket se confundía con
el saldo de CxP. Las exportaciones TXT, PDF y CSV de Pagos tampoco traen la deuda (ni el
total ni la columna por fila). Tampoco el reporte general de Reportes (TXT, PDF y CSV) trae
deuda. `calcularResumenPagos` (campo `totalDeuda`), `deudaDePago` y el campo `deuda` de cada
grupo se conservan en `js/reportes.js` solo como cálculo interno; ninguna pantalla ni
exportación los muestra. El saldo adeudado se consulta en CxP.

### 4.2 Quién lo usa

Usuarios con el permiso de módulo `pagos`. Con nivel de solo lectura se puede ver el
historial, los filtros, las estadísticas, el Control de Flujo Semanal y exportar
reportes; se requiere nivel de escritura (`puedeEscribir('pagos')`) para ver el
formulario de captura, el panel de pago de CxP en lote, editar/eliminar pagos, y
gestionar ministraciones.

### 4.3 Flujo de uso paso a paso

**Ruta A — Pago de CxP en lote (panel de pago):**
1. Se selecciona un proveedor; el sistema lista sus cuentas por pagar con `saldo > 0`
   (`obtenerTicketsPendientes`).
2. El usuario marca una o varias cuentas y captura un monto total, fecha y referencia.
3. Al confirmar (`manejarConfirmarPagoCxP`), el sistema genera un `grupoPagoId` único
   (`window.EVE_CXP.generarGrupoPagoId()`) y distribuye el monto entre las cuentas
   marcadas (`window.EVE_CXP.distribuirPago`), en orden hasta agotar el monto o las
   cuentas.
4. Cada cuenta afectada se actualiza (`pagado`, `saldo`, `estado`, nuevo abono con el
   `grupoPagoId`), y se crea un documento espejo en `pagos` por cada cuenta
   (`origen: 'panel_cxp'`).
5. Si el monto excede la deuda total marcada, el sobrante se guarda como saldo a favor
   del proveedor (`window.EVE_CXP.guardarSaldoAFavor`).

**Ruta B — Formulario general de pago (independiente):**
1. El usuario llena ticket, proveedor, material, fecha, kg, precio por kg y monto
   pagado. El total se calcula automáticamente (`kg * precioPorKg`).
2. Si el ticket no corresponde a ninguna CxP existente, el sistema exige una nota
   explicativa (`requiereNotaPorTicketSinCxp`).
3. Al guardar (`manejarEnvioFormulario`), si existe una CxP cuyo `ticket` coincide
   (comparación por número de ticket), el sistema intenta enlazar el pago a esa cuenta
   automáticamente (`window.EVE_CXP.actualizarAbonoCxP`) — ver Nota técnica.
4. El registro de pago se guarda siempre, se muestra "Pago guardado" y aparece en las
   pestañas Hoy/Semana/Todos según su fecha.

**Ministraciones y Control de Flujo:**
1. En la pestaña "Esta Semana" se puede capturar una ministración (monto + fecha); el
   sistema calcula su semana ISO automáticamente.
2. El panel de Control de Flujo Semanal muestra el total ministrado, el total pagado
   (excluyendo pagos revertidos) y el saldo disponible de la semana.

**Edición/eliminación:** un pago con vínculo activo a una CxP (`pagoTieneVinculoActivo`
— su `grupoPagoId` aparece en un abono activo o en un saldo a favor no revertido) no
puede editarse en monto/ticket ni eliminarse desde Pagos; el sistema indica que debe
revertirse primero desde CxP.

### 4.4 Reglas de negocio y validaciones clave

- Campos obligatorios en el formulario general: ticket, proveedor, material, fecha, kg
  (> 0), precio por kg (> 0), pagado (≥ 0).
- Se exige nota cuando el ticket capturado no tiene CxP asociada
  (`requiereNotaPorTicketSinCxp`).
- Ministraciones: fecha obligatoria, monto > 0.
- Un pago marcado `revertido: true` se muestra tachado con chip "↩️ Revertido" y queda
  excluido de `calcularStats` y de `calcularControlFlujo`.
- El vínculo a CxP (`pagoTieneVinculoActivo`) bloquea edición de ticket/monto y
  eliminación mientras siga activo (abono no revertido o saldo a favor no revertido con
  ese `grupoPagoId`).

### 4.5 Datos que produce/consume

- **Colección `pagos`**: ticket, proveedor, material, fecha, kg, precioPorKg, total,
  pagado, nota, `revertido`, `grupoPagoId` (cuando viene de CxP u origen enlazado),
  `origen` (`panel_cxp` en pagos generados desde el panel de lote).
- **Colección `ministraciones`**: monto, fecha, semana (ISO).
- Consume: `window.EVE.cuentasPorPagar` (para vincular por ticket y listar pendientes
  por proveedor), catálogo de proveedores y materiales.
- En memoria: `window.EVE.registrosPagos`, `window.EVE.registrosMinistraciones`.

### 4.6 Interacción con otros módulos

- **← CxP:** el panel de pago en lote opera directamente sobre las cuentas por pagar
  (abonos, saldo, estado); cada abono de CxP genera un documento espejo en Pagos.
- **→ CxP:** un pago capturado desde el formulario general puede enlazarse
  automáticamente a una CxP existente por número de ticket.
- **← Destaraje/CxP:** el catálogo de tickets disponibles para pago proviene de las
  cuentas por pagar generadas a partir de Destaraje.

### 4.7 Reportes/exportaciones relacionados

- `window.exportarReportePagosTXT/PDF/CSV` (definidos en `js/reportes.js`), respetan la
  pestaña activa (Hoy/Semana/Todos) y los filtros de la barra (Ticket, Desde, Hasta,
  Proveedor, Material).

### 4.8 Errores comunes y qué hacer

| Mensaje | Causa | Solución |
|---|---|---|
| "El monto debe ser mayor a 0" | Monto vacío, 0 o negativo | Corrige el monto |
| Exige nota antes de guardar | Ticket capturado no coincide con ninguna CxP | Escribe una nota explicando el pago, o verifica el número de ticket |
| No permite editar/eliminar el pago | El pago tiene un vínculo activo con una CxP (`grupoPagoId` en un abono no revertido, o en un saldo a favor no revertido) | Revertir el abono correspondiente desde CxP primero |
| El pago se guarda pero no se refleja en la CxP esperada | El ticket coincide con una CxP de **otro proveedor** (el enlace automático solo compara ticket, no proveedor) — ver Nota técnica | Verificar manualmente en CxP y corregir el abono si fue mal aplicado |

**Nota técnica:**
1. El enlace automático de un pago independiente a una CxP (`manejarEnvioFormulario`)
   compara únicamente el número de **ticket**, sin verificar que el **proveedor**
   coincida. Si dos proveedores distintos usan el mismo número de ticket, el pago podría
   enlazarse a la CxP equivocada.
2. Si la llamada a `window.EVE_CXP.actualizarAbonoCxP` falla durante ese enlace
   automático, el error solo se registra en la consola del navegador
   (`console.error`) — el usuario nunca lo ve, y el mensaje "Pago guardado" se muestra
   igualmente, aun cuando la CxP no quedó actualizada.

---

## 5. Control Producción

### 5.1 Propósito y alcance

Registro de los procesos internos de transformación de material: Selección, Empacado,
Molienda, Lavado, Peletizado, Producción de Cajas y Producción de Tambos. Cada registro
documenta uno o más materiales de entrada (inputs, opcionalmente ligados a un ticket de
origen) y uno o más materiales de salida (outputs, marcando cuáles son merma),
permitiendo encadenar procesos (p. ej. Destaraje → Molienda → Lavado → Peletizado).
Incluye también, dentro de su misma interfaz, la vista de Trazabilidad.

### 5.2 Quién lo usa

Usuarios con permiso de módulo `control_produccion` (clave legacy en datos de usuario:
`controlProduccion`). Con solo lectura se pueden ver las pestañas, filtros,
estadísticas, tabla, exportar CSV y consultar Trazabilidad; se requiere escritura
(`puedeEscribir('control_produccion')`) para capturar o editar registros.

### 5.3 Flujo de uso paso a paso

1. Se genera automáticamente el siguiente número de ticket correlativo (`P-XXX`).
2. Se elige el tipo de proceso (uno de los 7 catálogos fijos); cada tipo sugiere un
   output principal, sin forzarlo.
3. Se capturan uno o más inputs: material, kg y, opcionalmente, un ticket de origen
   (el campo ofrece tanto tickets de Destaraje como tickets previos de Control
   Producción, permitiendo encadenar procesos).
4. Se capturan uno o más outputs: material, kg y si es merma o no. Debe existir al
   menos un output que no sea merma.
5. Se capturan operador, turno, fecha de inicio y fecha de fin (la fecha de fin debe
   ser posterior a la de inicio; con ello se calculan horas trabajadas, eficiencia,
   porcentaje de merma y productividad).
6. Antes de guardar, el sistema verifica si hay stock suficiente de cada material de
   entrada a la fecha de fin del proceso (`verificarStockSuficienteProceso`). Si no
   alcanza, se muestra una advertencia (`confirm()`) que el usuario puede aceptar para
   guardar de todas formas — es solo informativa, no bloquea el guardado.
7. El registro se guarda con su ticket `P-XXX`; queda disponible como posible
   `ticketOrigen` para procesos futuros.
8. Pestaña "Trazabilidad" (dentro de este mismo módulo): permite consultar la cadena
   completa de un ticket, desde su origen en Destaraje hasta los procesos que lo
   consumieron y sus outputs subsecuentes.

### 5.4 Reglas de negocio y validaciones clave

- El tipo de proceso debe ser una de las 7 claves del catálogo `PROCESOS`.
- Al menos un input (material requerido, kg finito y mayor a 0).
- Al menos un output (material requerido, kg finito y mayor a 0, marca de merma
  booleana); al menos un output no-merma.
- Operador, turno, fecha de inicio y fecha de fin son obligatorios; la fecha de fin debe
  ser estrictamente posterior a la de inicio.
- Eficiencia = kg del output principal / total de kg de inputs × 100 (verde ≥ 90%,
  naranja ≥ 80%, rojo < 80%).
- La verificación de stock suficiente es únicamente advertencia (`confirm()`); el
  usuario puede continuar y guardar aunque el stock calculado no alcance.

### 5.5 Datos que produce/consume

- **Colección `registrosControlProduccion`**: ticket (`P-XXX`), tipoProceso, inputs[]
  (`material, kg, ticketOrigen`), outputs[] (`material, kg, esMerma`), operador, turno,
  fechaInicio, fechaFin, horasTrabajo, eficiencia, porcentajeMerma, productividad.
- Consume: `window.EVE.registrosDestaraje` y registros previos de Control Producción
  (para el datalist de `ticketOrigen`), y datos de inventario/ventas para el cálculo de
  stock disponible (`window.EVE_INVENTARIO.calcularSaldoDisponibleEnFecha`).
- En memoria: `window.EVE.registrosControlProduccion`.
- Historial de auditoría vía `window.EVE_HISTORIAL.registrar` al crear/editar/eliminar.

### 5.6 Interacción con otros módulos

- **← Destaraje:** los tickets de Destaraje son la fuente típica de `ticketOrigen` en
  el primer proceso de una cadena.
- **↔ Control Producción (autoencadenado):** el output de un proceso puede volverse
  input de otro (vía `ticketOrigen` apuntando a un ticket `P-XXX` anterior).
- **← Rendimientos/Subproductos:** la composición vigente de un material define, de
  forma orientativa, qué subproductos y procesos "válidos" se esperan de él — pero
  Control Producción no lee ni aplica esas reglas (ver Nota técnica).
- **← Inventario:** se usa para validar (de forma advisoria) si hay stock suficiente
  del material de entrada a la fecha del proceso.
- **→ Trazabilidad:** cada registro es un eslabón consultable en la cadena completa de
  un ticket.
- **→ Reportes de Rendimiento:** los registros de Control Producción, junto con las
  entradas de Destaraje y las composiciones vigentes de Rendimientos, alimentan el
  reporte "esperado vs. real" (ver §6.7).

### 5.7 Reportes/exportaciones relacionados

- Exportación CSV histórica completa (`exportarControlProduccionCSV`): un cruce
  (cross-join) de inputs × outputs por registro — p. ej. 2 inputs × 1 output genera 2
  filas; un registro sin inputs/outputs genera 1 fila con campos vacíos. No existen
  exportaciones TXT/PDF propias de este módulo (ver Nota técnica sobre la columna
  Fecha).
- Desde el módulo Reportes: reporte "Control de Producción" (TXT/PDF/CSV), filtrado por
  periodo; y los reportes de categoría "📊 Rendimientos" (por Material, por Operador —
  contra una meta de eficiencia configurable, `window.EVE.metaEficiencia`, 90% por
  defecto — y por Proceso), exportables en TXT/PDF/CSV y enviables por Telegram.

### 5.8 Errores comunes y qué hacer

| Mensaje | Causa | Solución |
|---|---|---|
| "Debe haber al menos un output que no sea merma" | Todos los outputs capturados están marcados como merma | Agrega o corrige un output que no sea merma |
| "La fecha de fin debe ser posterior a la fecha de inicio" | Fecha de fin igual o anterior a la fecha de inicio | Corrige las fechas |
| Advertencia de stock insuficiente (`confirm()`) | El material de entrada no tiene suficiente saldo disponible calculado a la fecha del proceso | Verificar el stock real antes de continuar, o aceptar y guardar de todas formas si se confirma que es correcto |
| No se puede eliminar un ticket que ya fue usado como origen | (No aplica — ver Nota técnica: el sistema no lo impide) | Verificar manualmente en Trazabilidad antes de eliminar un ticket que pueda estar referenciado |

**Nota técnica:**
1. La eliminación de un registro (`confirmarEliminar`) no verifica si ese ticket está
   siendo usado como `ticketOrigen` en un proceso posterior. A diferencia de Pagos (que
   sí bloquea eliminar/editar si hay un vínculo activo), aquí se puede eliminar un
   eslabón de una cadena de producción sin ninguna advertencia, dejando referencias
   huérfanas.
2. La columna "Fecha" del CSV histórico usa `fechaInicio`, mientras que los filtros en
   pantalla (pestañas Hoy/Semana/Todos) usan `fechaFin`. Un registro puede aparecer en
   una pestaña distinta a la fecha que muestra su propia exportación CSV.
3. Los campos `procesosValidos` y `procesoSugerido`, capturados en el módulo
   Rendimientos por subproducto, son puramente informativos: Control Producción no los
   lee ni los valida al capturar outputs, por lo que es posible registrar un output con
   un proceso no contemplado en la composición vigente sin que el sistema lo señale.

### 5.9 Captura simple

La captura simple es un segundo formulario de Control Producción, **apagado por omisión**. Se enciende con el
interruptor «Captura simple» que aparece encima del formulario; la elección se recuerda en cada dispositivo. Con el
interruptor apagado se usa la captura completa de siempre (§5.3), sin ningún cambio. Ambas guardan **el mismo tipo de
registro**: los reportes no distinguen cuál se usó.

**Qué se captura en cada proceso**

| Proceso | El operador captura | El sistema deriva |
|---|---|---|
| Selección | Material de entrada, kg de entrada y kg de cada salida | Una salida por cada componente (que no es merma) de la composición vigente del material, con el kg vacío; la merma |
| Empacado | Material de entrada y kg | La salida es el mismo material, con los kg de la entrada (se pueden editar). Empacado no tiene merma |
| Molienda | Material de entrada, kg de entrada y kg de salida | La salida es el molido del material (el que define el catálogo); la merma (LODOS) |
| Lavado | Material de entrada, kg de entrada y kg de salida | La salida es el mismo material; la merma (LODOS) |
| Peletizado | Uno o varios molidos con sus kg, el pellet de salida y sus kg | La merma (PIEDRAS). **No se sugiere ninguna salida ni mezcla** |
| Inyección, Soplado y Tapones | El producto, las piezas y los kg de material consumido; si hay rechazo, sus kg | El pellet y el rechazo se derivan del producto. No hay merma |

Siempre se pueden corregir: la fecha (hoy por omisión), el operador, el turno (Matutino o Vespertino) y las
observaciones.

**Listas derivadas y «Mostrar todos»**

- La lista de materiales de entrada solo ofrece lo que tiene saldo **en las etapas de origen del proceso**, con el saldo
  junto al nombre (por ejemplo: `PET CRISTAL — 800 kg en SELECCIÓN`). El saldo se calcula a la fecha del proceso y, al
  editar un registro, sin contar ese mismo registro.
- Selección solo ofrece materiales crudos que se seleccionan; los molidos, pellets y rechazos no.
- Molienda solo ofrece materiales que tienen un molido definido en el catálogo y los rechazos. **No ofrece DURO, VERDE ni
  los CRISTAL** (ni siquiera con «Mostrar todos»): DURO no se muele, se selecciona y produce P.P., P.E. y BASURA.
- «Mostrar todos los materiales» quita el filtro de etapas y de saldo, para correcciones. Si no hay materiales con saldo
  en el origen, el formulario lo avisa y propone usar «Mostrar todos».

**Selección con varios materiales.** Se puede agregar otro material al mismo ticket, pero el formulario avisa de la
mezcla: el reporte Por Material compara contra una sola composición. Las salidas precargadas son la **unión** de las
composiciones de todos los materiales (sin repetir nombres) y la merma esperada es el promedio de las suyas ponderado
por los kg de cada material. Si a un material le falta su composición, se avisa y se captura a mano.

**Peletizado.** El operador elige uno o varios molidos con saldo (sin límite) y el pellet de salida entre los pellets del
catálogo. El registro guarda solo los molidos con sus kg y el pellet de salida. No existe ningún campo de fórmula,
color, dureza ni notas de fórmula: **las mezclas son secreto industrial**. Los reportes de Por Proceso no muestran las
entradas de Peletizado.

**Piezas.**
- El producto se elige entre las piezas que se producen en ese proceso. El pellet consumido se deriva del producto; con una
  sola opción se preselecciona. Tapón, O-ring y sello pueden usar `PELLET TAPON` o `MATERIAL VIRGEN`: el operador elige y
  se recuerda el último usado de cada producto.
- Si el pellet del producto no tiene saldo, el formulario avisa y deja elegir otro material con saldo en el origen.
- El rechazo (por ejemplo `RECHAZO CAJAS P.E.`) se deriva del producto, se captura en kg y **no cuenta como pieza ni
  como merma**. Tapón, O-ring y sello no generan rechazo.
- El resumen muestra el material consumido, las piezas y el rechazo por separado (nunca se suman piezas con kg) y el
  cumplimiento diario del producto (incluyendo este ticket), o «Sin meta configurada».

**Merma calculada y avisos**

- La merma es la diferencia: kg de entrada menos kg de las salidas que no son merma. Se muestra con su porcentaje y su
  tipo (BASURA en Selección, LODOS en Molienda y Lavado, PIEDRAS en Peletizado). El tipo y los kg se pueden corregir; si se
  cambian los kg, el registro queda como merma no calculada.
- Si las salidas **superan** la entrada, no se inventa una merma negativa: se avisa en rojo y solo se guarda si se
  escribe un motivo, que queda en las observaciones.
- Avisos (nunca bloquean):
  - **Selección:** la merma real supera la esperada de la composición por más de 5 puntos.
  - **Empacado:** entrada y salida difieren más de 1 %.
  - **Molienda, Lavado y Peletizado:** no avisan hasta que el proceso tenga 10 registros con merma calculada; con 10 o
    más avisan si la merma supera el promedio histórico más 5 puntos.
- Estos umbrales están en un solo lugar (`js/config.js`) y se pueden ajustar.

**Duplicar último registro.** Copia el proceso, el material de entrada (o el producto y el pellet en las piezas), el
operador y el turno del último registro **del mismo proceso**. Los kg y las piezas quedan vacíos y la fecha en hoy.

**Operador y turno.** Se recuerdan por dispositivo (no por usuario), se ven siempre y se pueden cambiar.

**Ticket de origen.** Lo resuelve el sistema: es el último ticket que produjo ese material en la etapa de origen (si el
origen es Báscula, el último ticket de Báscula de ese material). Es una aproximación, porque no hay lotes: el registro lo
marca como inferido y Trazabilidad muestra «(inferido)». Un ticket de Báscula puede tener varios renglones; el origen es
la pareja ticket y material, y dos renglones del mismo material cuentan como uno.

**Editar un registro.** Con el interruptor encendido, «Editar» abre el formulario simple **solo si el registro cabe en
él** (proceso cubierto, una merma del tipo del proceso, salidas y entradas que el formulario sabe mostrar, materiales
activos). Si no cabe, o con el interruptor apagado, abre la edición completa de siempre. Los registros anteriores (con
fecha de inicio y de fin, turno Nocturno, sin ticket de origen inferido ni merma calculada) se leen y se editan sin perder
datos ni agregarles campos nuevos. La edición usa las mismas validaciones y avisos que el alta y deja el cambio en el
historial, con el motivo.

**Importador.** El formato del archivo no cambia y no se calcula merma ni ticket de origen al importar. Si una salida no
corresponde a la regla del proceso, la vista previa muestra una **advertencia** (la fila sigue siendo válida).

**Reportes.** El reporte Por Proceso destaca el **% de merma**, el rendimiento (lo que no es merma entre la entrada), la
merma por tipo y el % de la entrada de cada salida (TXT, vista previa, PDF y CSV; Telegram agrega solo el % de merma). Con
la merma calculada por diferencia, el total de salida de los procesos de kg coincide con el de entrada, así que **la
pérdida se lee en el % de merma**. En Por Operador, en los procesos de pieza la «salida» son los kg de rechazo y las
piezas van aparte.

---

## 6. Rendimientos / Subproductos

### 6.1 Propósito y alcance

Define, por material de entrada, la composición esperada de subproductos que debe
generar (porcentajes que deben sumar 100%, marcando cuáles son merma), con control de
versiones a través del tiempo (vigencia y cierre). Incluye un simulador de lote
(ilustrativo, no genera registros) y alimenta el cálculo de rendimiento
esperado-vs-real usado por Reportes.

### 6.2 Quién lo usa

Usuarios con permiso de módulo `rendimientos`. Con solo lectura se pueden consultar
composiciones vigentes, historial, usar el simulador de lote y exportar CSV; se
requiere escritura para crear o editar una composición.

### 6.3 Flujo de uso paso a paso

**Definir/actualizar una composición:**
1. Se elige el material de entrada y una fecha de vigencia (debe ser posterior a la
   fecha de vigencia de la versión anterior del mismo material, si existe).
2. Se agregan filas de componentes: nombre del subproducto, porcentaje, si es merma, y
   (si no es merma) los procesos válidos en los que puede generarse y un proceso
   sugerido entre los marcados.
3. Un chip muestra el total acumulado en vivo (verde si suma 100%, en alerta si no).
4. Si ya existe una versión vigente abierta para ese material, el sistema exige un
   motivo para la actualización y muestra un aviso indicando que la versión anterior se
   cerrará (con fecha de cierre = un día antes de la nueva fecha de vigencia).
5. Al guardar, se crea la nueva versión (`version = anterior + 1`, o `1` si es la
   primera) y, si aplica, se cierra la anterior en la misma operación.

**Consultar:**
- Pestaña "Composiciones": tabla de versiones vigentes por material, con acciones Ver,
  Editar e Historial.
- Pestaña "Historial": todas las versiones de un material, con su duración en días.
- Pestaña "Simulador de Lote": se elige un material (solo aquellos con composición
  vigente **hoy**) y una cantidad; el sistema calcula el kg estimado por subproducto y
  separa el total en aprovechable vs. merma. Es solo una proyección — no crea ningún
  registro.

### 6.4 Reglas de negocio y validaciones clave

- Debe existir al menos un componente; cada uno requiere nombre de subproducto y
  porcentaje finito mayor a 0; la suma de porcentajes (redondeada a 2 decimales) debe
  ser exactamente 100.
- La nueva fecha de vigencia debe ser posterior a la de la versión vigente anterior del
  mismo material.
- Se requiere un motivo al actualizar (cerrar) una versión previamente abierta.
- Si un componente se marca como merma, sus `procesosValidos` se fuerzan a vacío y su
  `procesoSugerido` a nulo (un subproducto de merma no tiene proceso de destino).
- "Vigente" se determina por fecha: `fechaVigencia <= hoy` y (`fechaCierre` nulo o
  `fechaCierre >= hoy`); si hay varias que cumplen, se toma la de `fechaVigencia` más
  reciente.
- **PET tiene su propia composición**, independiente de la de MIXTO — no participa en
  los porcentajes de MIXTO ni de MIXTO 2. Al igual que MIXTO 2, la plantilla de
  importación (§14.3.3, hoja Composiciones) trae para PET una fila de ejemplo con
  porcentaje 0 intencionalmente inválida, que debe reemplazarse con subproductos y
  porcentajes reales antes de importar.

### 6.5 Datos que produce/consume

- **Colección `composiciones`**: materialEntrada, descripción, componentes[]
  (`subproducto, porcentaje, esMerma, procesosValidos[], procesoSugerido`),
  totalPorcentaje, version, fechaVigencia, fechaCierre, actualizadoPor, motivo.
- En memoria: `window.EVE.composiciones`.
- Consume: el catálogo de procesos definido en Control Producción
  (`window.EVE_CONTROL_PRODUCCION.PROCESOS`), más una opción sintética adicional
  "Venta Directa", para poblar los procesos válidos seleccionables.
- Historial de auditoría vía `window.EVE_HISTORIAL.registrar` al crear/editar (no existe
  función de eliminación en este módulo).

### 6.6 Interacción con otros módulos

- **← Control Producción:** su catálogo de procesos (`PROCESOS`) se usa para poblar las
  opciones de "procesos válidos"/"proceso sugerido" al definir una composición.
- **→ Control Producción / Destaraje (vía Reportes):** la composición vigente de cada
  material, junto con las entradas de Destaraje y los outputs reales de Control
  Producción, alimenta el cálculo de rendimiento esperado-vs-real (ver §6.7). El propio
  módulo de Rendimientos no ejecuta este cálculo; vive en `js/reportes.js`.
- **⚠️ Sin verificación cruzada con Control Producción:** los procesos "válidos"
  definidos aquí son informativos únicamente — no se validan al capturar un output real
  (ver Nota técnica de §5.8, punto 3).

### 6.7 Reportes/exportaciones relacionados

- Exportación CSV histórica completa (`exportarComposicionesCSV`): una fila por
  componente, ordenada por material y versión ascendente; la columna "Fecha Cierre"
  muestra `Vigente` cuando la versión sigue abierta.
- Desde el módulo Reportes, categoría "📊 Rendimientos": tres reportes —
  - **Por Material:** compara el kg esperado por subproducto (según la composición
    vigente aplicada a cada entrada de Destaraje del periodo) contra el kg real
    registrado en Control Producción.
  - **Por Operador:** compara la eficiencia real de cada operador contra una meta
    configurable (`window.EVE.metaEficiencia`, 90% por defecto).
  - **Por Proceso:** agrupa el mismo comparativo esperado-vs-real por tipo de proceso.
  - Los tres son exportables en TXT/PDF/CSV y enviables por Telegram
    (`enviarReporteRendimientoTelegram`).

### 6.8 Errores comunes y qué hacer

| Mensaje | Causa | Solución |
|---|---|---|
| "Debe capturar al menos un componente" | Se intentó guardar una composición sin filas de componentes | Agrega al menos un componente |
| "El porcentaje de todos los componentes debe sumar 100%" | La suma de porcentajes no es exactamente 100 tras redondear a 2 decimales | Ajusta los porcentajes hasta que el chip de total marque verde |
| Pide un motivo antes de guardar | Se está actualizando una versión ya vigente/abierta del mismo material | Escribe el motivo de la actualización |
| Un material no aparece en el Simulador de Lote | El material no tiene una composición vigente **a la fecha de hoy** (aunque tenga historial) | Verifica en "Composiciones" si existe una versión vigente actual para ese material |

**Nota técnica:**
1. Los campos `procesosValidos`/`procesoSugerido` capturados aquí no se aplican en
   ningún punto de validación en Control Producción; sirven únicamente como referencia
   visual/documental (ver también §5.8, punto 3).
2. No existe función de eliminación de composiciones en este módulo — solo creación de
   nuevas versiones (con cierre automático de la anterior). Una composición mal
   capturada solo puede corregirse creando una nueva versión correctiva, no borrando la
   errónea.

---

## 7. Inventario

### 7.1 Propósito y alcance

Muestra un inventario **calculado** (no capturado directamente): a partir de los eventos
de Destaraje (recepciones), Control Producción (consumos y salidas por etapa) y Ventas
(salidas por venta), reconstruye un saldo por material y etapa. Permite reconciliar ese
cálculo con la realidad física mediante ajustes manuales auditados, y cargar un
inventario inicial (stock físico existente al momento del corte). No es un módulo
transaccional de captura directa de existencias.

### 7.2 Quién lo usa

Usuarios con permiso de módulo `inventario`. Con solo lectura se puede ver la matriz,
el resumen, la merma acumulada, el historial de ajustes y exportar CSV; se requiere
escritura (`puedeEscribir('inventario')`) para aplicar ajustes manuales o registrar
inventario inicial.

### 7.3 Flujo de uso paso a paso

1. El sistema reconstruye una línea de tiempo de eventos (inventario inicial,
   recepciones de Destaraje, procesos de Control Producción, ventas), ordenada por
   fecha, y la procesa secuencialmente por material y etapa (`RECEPCIÓN`, `SELECCIÓN`,
   `EMPACADO`, `MOLIENDA`, `LAVADO`, `MEZCLADO`, `PELETIZADO`, `INYECCIÓN`, `SOPLADO`,
   `PRODUCTO TERMINADO`, `VENDIDO`).
2. Se muestra una matriz material × etapa con el saldo real (calculado + ajuste neto
   acumulado) de cada combinación, y un total en planta por material.
3. Un panel de resumen agrega: total en planta, listo para venta, en proceso y
   pendiente de procesar. Otro panel muestra la merma histórica acumulada por material
   (solo informativa, no es inventario disponible).
4. **Ajuste manual:** el usuario elige material + etapa (o da clic directo en una celda
   de la matriz), ve la cantidad calculada y la cantidad real actual, y captura la
   cantidad real física junto con un motivo obligatorio. La diferencia se guarda como
   ajuste acumulado y queda en un historial auditable.
5. **Inventario inicial:** carga única de stock físico existente por material + etapa
   (no permite duplicar la misma combinación); no aplica a la etapa `VENDIDO`.
6. Pestaña "Historial de Ajustes": selector de material + etapa, muestra cronológicamente
   todos los ajustes y la entrada de inventario inicial (si existe) para esa combinación.

### 7.4 Reglas de negocio y validaciones clave

- Al consumir un material (por proceso o venta), el sistema descuenta primero de la
  etapa más avanzada que tenga saldo (`ORDEN_CONSUMO`: de Producto Terminado hacia atrás
  hasta Recepción); si ninguna etapa tiene saldo suficiente, descuenta de `RECEPCIÓN`,
  lo que puede dejarla en negativo.
- Solo los outputs de Control Producción marcados como no-merma alimentan la etapa
  destino correspondiente al tipo de proceso (`ETAPA_POR_PROCESO`).
- El ajuste manual exige motivo obligatorio y una cantidad real numérica; no se puede
  deshacer, solo corregir con un nuevo ajuste.
- El inventario inicial exige material, etapa válida (no `VENDIDO`), kg > 0 y fecha; y
  bloquea duplicar la misma combinación material + etapa.
- Todos los cálculos se redondean a 2 decimales.

### 7.5 Datos que produce/consume

- **Colección `inventario`**: material, etapa, unidad, `ajusteNeto` (acumulado),
  `ajustes[]` (historial: fecha, cantidadAntes, cantidadDespues, diferencia, motivo,
  ajustadoPor).
- **Colección `inventario_inicial`**: material, etapa, kg, fecha, nota, creadoPor.
- Consume: `window.EVE.registrosDestaraje`, `window.EVE.registrosControlProduccion`, y
  `window.EVE.ventas` (la colección **nueva** de Ventas con folio — ver Nota técnica).
- En memoria: `window.EVE.inventario`, `window.EVE.inventarioInicial`.
- Historial de auditoría vía `window.EVE_HISTORIAL.registrar` (acción `ajuste`).

### 7.6 Interacción con otros módulos

- **← Destaraje:** cada recepción incrementa la etapa `RECEPCIÓN` del material.
- **← Control Producción:** cada proceso consume kg de los materiales de entrada (de la
  etapa con saldo disponible) y agrega los outputs no-merma a la etapa destino;
  también consume esta lógica (`calcularSaldoDisponibleEnFecha`) para su verificación
  advisoria de stock (§5.3, punto 6).
- **← Ventas:** cada línea de venta descuenta del material vendido y lo mueve a la
  etapa `VENDIDO`; Ventas también usa esta misma función para su propia verificación
  advisoria de stock (§8.3).
- **Depende de:** Destaraje, Control Producción y Ventas como únicas fuentes de eventos;
  no tiene entrada propia de "recepción" salvo el Inventario Inicial.

### 7.7 Reportes/exportaciones relacionados

- Exportación CSV del snapshot actual (`exportarInventarioCSV`): una fila por
  combinación material + etapa con saldo distinto de cero, incluyendo cantidad
  calculada, ajuste neto, cantidad real y estado. No hay exportación TXT/PDF, ni
  exportación específica del historial de ajustes (solo se puede consultar en pantalla).

### 7.8 Errores comunes y qué hacer

| Mensaje | Causa | Solución |
|---|---|---|
| "Selecciona un material" / "Selecciona una etapa válida" | Campos vacíos o inválidos en el modal de ajuste o de inventario inicial | Completa ambos campos |
| "La cantidad real debe ser un número" | Campo de cantidad real vacío o no numérico | Corrige el valor |
| "El motivo del ajuste es obligatorio" | Se intentó guardar un ajuste sin motivo | Escribe el motivo |
| "Ya existe un Inventario Inicial para este Material + Etapa" | Se intentó cargar dos veces el inventario inicial de la misma combinación | Usa "Ajustar" en vez de "Agregar Inventario Inicial" para corregir esa combinación |
| Una celda aparece en rojo como "⚠️ Error de captura" | La cantidad real quedó negativa (se consumió más de lo que el sistema calculó como disponible) | Revisar si falta una recepción de Destaraje, un ajuste inicial, o si hubo un consumo mal capturado |

**Nota técnica:**
1. `construirEventos` solo lee `window.EVE.ventas` (la colección nueva de Ventas, con
   folio). Los registros legado de Destaraje con ticket `'V'`
   (`window.EVE.registrosVentas`, ver Nota Técnica 1.8.1) que **no** han sido migrados
   a la nueva colección (§8.3, botón de migración) no descuentan nada del inventario
   calculado — el material vendido por esa vía legado seguirá apareciendo como
   disponible hasta que se migre.
2. Una cantidad real negativa solo se marca visualmente en rojo; el sistema no impide
   guardarla ni bloquea nuevos consumos sobre ella.

---

## 8. Ventas

### 8.1 Propósito y alcance

Registro de ventas a clientes con folio correlativo (`V-<año>-XXX`), soporta múltiples
productos por venta (líneas independientes de material, cantidad y precio). Incluye
una herramienta de migración de los registros legado de Destaraje con ticket `'V'`
(ver Nota Técnica 1.8.1) hacia esta colección.

### 8.2 Quién lo usa

Usuarios con permiso de módulo `ventas`. Con solo lectura se pueden ver pestañas,
filtros, estadísticas, tabla y exportar reportes; se requiere escritura
(`puedeEscribir('ventas')`) para el formulario, migrar registros legado, editar y
eliminar. El permiso extra `ventas_precios` controla si el usuario puede ver/capturar
el precio unitario manualmente (ver Nota técnica).

### 8.3 Flujo de uso paso a paso

1. Al abrir el formulario se previsualiza el siguiente folio correlativo del año en
   curso.
2. Se captura cliente y fecha, y se agregan una o más líneas: material (con
   autocompletado de `window.productosVenta()`: los materiales activos del catálogo que
   se ofrecen en Ventas, incluido LECHERO LAVADO),
   cantidad y precio unitario. La unidad se determina automáticamente (`PZ` para cajas y
   tambo, `KG` para el resto).
   - **Producto que no está en el catálogo:** al terminar de escribirlo aparece un aviso
     (`'X' no está en el catálogo`) y la venta no se puede guardar con él. Solo un usuario
     **Admin con escritura** ve además el botón **Agregar al catálogo**; los demás ven
     únicamente el aviso. El botón abre una confirmación que muestra el nombre normalizado
     (mayúsculas, sin espacios dobles), propone el producto parecido si existe ("Se parece
     a LECHERO LAVADO. ¿Es el mismo producto?", con el botón *Usar LECHERO LAVADO*) y las
     banderas **Se vende** (sí), **Se obtiene en producción** (sí) y **Se recibe en
     báscula** (no), que se pueden cambiar. Un nombre duplicado, que ya es alias de otro o
     que está archivado no se puede crear: solo se ofrece usar el existente. Al confirmar
     se guarda en el catálogo (requiere internet), se deja el producto seleccionado en la
     línea y se avisa con un mensaje. **Nunca se crea un producto de forma silenciosa al
     guardar la venta.**
   - Si el usuario **no** tiene el permiso extra `ventas_precios`, el campo de precio se
     oculta y se autocompleta con el precio vigente del material a la fecha de la venta
     (`window.obtenerPrecioVigente`) — ver Nota técnica.
3. Antes de guardar, se verifica (de forma advisoria, igual que en Control Producción)
   si hay stock suficiente por material a la fecha de la venta
   (`verificarStockSuficienteVenta`); si no alcanza, se pide confirmación explícita pero
   no se bloquea el guardado.
4. Al guardar, se asigna el folio real y se registra la venta; también admite captura
   por voz (`parseVenta`).
5. Se puede indicar opcionalmente una lista de tickets de origen (separados por coma)
   para conectar la venta con la cadena de Trazabilidad.
6. **Edición:** modal con motivo opcional, reconstruye completamente cliente, fecha y
   líneas. Desde octubre de 2026 no tiene casilla "Venta fiscal" ni campos de IVA; si la
   venta ya traía IVA capturado, ese IVA se muestra solo como lectura en cada línea y se
   conserva tal cual (ver 8.9).
7. **Eliminación:** solicita motivo opcional; no hay verificación de vínculos previos.
8. **Migración de registros legado:** si existen registros de Destaraje con ticket
   `'V'` sin migrar, aparece un botón que los convierte en documentos de esta colección
   (folio generado automáticamente, precio unitario en 0 pendiente de revisión), y marca
   el registro original como `migrado: true` para no volver a ofrecerlo.

### 8.4 Reglas de negocio y validaciones clave

- Cliente y fecha obligatorios; al menos una línea de producto.
- Por línea: material obligatorio, cantidad numérica > 0, precio unitario numérico ≥ 0.
- La unidad de cada producto está fijada por el catálogo, no es editable por el usuario.
- Un producto dado de alta desde Ventas se guarda en la extensión del catálogo
  (`config/sistema.catalogoExtra`) con `window.EVE_CATALOGO.agregarMaterialAlCatalogo`,
  que además lo registra en el historial (`coleccion: 'catalogo'`, `accion: 'alta'`) y lo
  deja disponible de inmediato en Ventas, Inventario y Rendimientos sin recargar la página.
  Solo el Admin con escritura puede hacerlo: así lo exige `firestore.rules` para `config/*`.
- El folio es correlativo por año (`V-<año>-XXX`), no reutilizable.
- **Desde octubre de 2026 toda venta se captura sin IVA:** no existe la casilla "Venta
  fiscal", el IVA automático del 16% ni la retención de IVA. El total de la línea es su
  subtotal y el total de la venta es la suma de subtotales (ver 8.9).
- La verificación de stock es únicamente advertencia; el usuario puede continuar y
  guardar aunque el stock calculado no alcance.

### 8.5 Datos que produce/consume

- **Colección `ventas`**: cliente, fecha, folio, `lineas[]` (`material, cantidad,
  unidad, precioUnitario, subtotal`), totalVenta, observaciones, `ticketsOrigen[]`
  (opcional), registradoPor. Por compatibilidad con los registros históricos cada venta
  conserva `esFiscal` y, en cada línea, `ivaTrasladado`, `retencionIVA`, `ivaRetenido` y
  `totalLinea`; en toda venta nueva valen `false` / 0 y `totalLinea` = `subtotal`.
- Consume: el catálogo de materiales (`window.productosVenta()`), precios vigentes (Precios) cuando el
  usuario no captura precio manualmente, e Inventario para la verificación advisoria de
  stock.
- En memoria: `window.EVE.ventas`. Se distingue de `window.EVE.registrosVentas`
  (registros legado con ticket `'V'`, ver Nota Técnica 1.8.1), que solo se incorpora a
  esta colección tras una migración explícita.
- Historial de auditoría vía `window.EVE_HISTORIAL.registrar` en edición y eliminación
  (no en creación ni en migración).

### 8.6 Interacción con otros módulos

- **← Precios:** si el usuario no tiene `ventas_precios`, el precio de cada línea se
  toma automáticamente del precio vigente del material a la fecha de la venta.
- **← Inventario:** se usa para validar (de forma advisoria) si hay stock suficiente del
  material vendido a la fecha de la venta.
- **← Destaraje:** los registros legado con ticket `'V'` son la fuente de la migración
  hacia esta colección.
- **→ Trazabilidad:** cada venta aparece como nodo terminal ("venta") en la cadena de un
  ticket, ya sea por `ticketsOrigen` (colección nueva) o por `ticketOrigen` (registros
  legado no migrados) — ver §9.

### 8.7 Reportes/exportaciones relacionados

- Exportación propia TXT/PDF/CSV/Telegram (`exportarVentasTXT/PDF/CSV/Telegram`),
  respetando la pestaña activa (Hoy/Semana/Todas) y los filtros (cliente, material,
  fechas, monto). El TXT y el PDF incluyen un desglose de kg/pz totales por material.
- La **Vista para captura** de Ventas muestra los KPI Ventas, Subtotal y Total; ya no
  muestra un KPI de IVA.

### 8.8 Errores comunes y qué hacer

| Mensaje | Causa | Solución |
|---|---|---|
| "El cliente es obligatorio" / "La fecha es obligatoria" | Campos vacíos al guardar | Completa los campos |
| "Debe agregar al menos un producto" | Se intentó guardar sin líneas | Agrega al menos una línea de producto |
| "Cantidad inválida para [material]" / "Precio inválido para [material]" | Cantidad ≤ 0 o precio negativo/no numérico en una línea | Corrige el valor de esa línea |
| Advertencia de stock insuficiente (`confirm()`) | El material no tiene suficiente saldo calculado a la fecha de la venta | Verificar el stock real antes de continuar, o aceptar y guardar de todas formas |
| El precio de una línea no se ve o no se puede editar | El usuario no tiene el permiso extra `ventas_precios` — el precio se autocompleta con el vigente | Solicitar el permiso extra si necesita capturar un precio distinto al vigente |

**Nota técnica:**
1. Cuando el usuario no tiene `ventas_precios`, el precio se fuerza silenciosamente al
   precio vigente calculado; si no existe un precio vigente para ese material en esa
   fecha, el precio queda en 0 sin ningún aviso visible.
2. La eliminación de una venta (`confirmarEliminar`) no verifica si el ticket de origen
   está referenciado en una cadena de Trazabilidad — a diferencia de Pagos, se puede
   eliminar sin advertencia.

### 8.9 Captura sin IVA desde octubre de 2026 (Ventas, Cobros y Gastos)

Desde octubre de 2026 el sistema ya no captura ni calcula IVA. Los campos siguen existiendo
en los documentos (en 0 para lo nuevo) para que lo histórico se lea igual que antes; lo que
cambió es la interfaz.

**Regla de negocio: ventas, cobrado y pagado se muestran siempre sin IVA.** Una sola definición
en `js/utils.js` la aplica en Ventas, Reportes, Dashboard y Flujo de efectivo:

- **Ventas:** el importe de una línea es su subtotal (`window.subtotalLineaVenta`: el `subtotal`
  guardado o, si falta, cantidad × precio unitario) y el de una venta es la suma de los subtotales
  de sus líneas (`window.subtotalVenta`), no `totalVenta`. Aplica a Ventas > Todas (columna
  "Subtotal línea", fila de subtotal por folio y barra de total), los filtros de monto, la vista
  para captura, el reporte de Ventas (TXT, PDF, CSV; también Finanzas > Reportes > Ventas) y
  Dashboard > Entradas de material vs Salidas. Una venta **sin líneas** no se suma en silencio:
  se lista aparte con la marca "sin líneas" y su `totalVenta`.
- **Cobrado:** cada cobro se convierte a base prorrateando **pagado × subtotal / total de la
  cuenta por cobrar** (`window.cobroSinIva` y `window.montoSinIvaDeAbono`). Esto cubre también
  el IVA retenido: si una cuenta tiene subtotal y total iguales (p. ej. IVA trasladado y
  retenido que se compensan), el cobro entra completo. Sin cuenta por cobrar se usa la línea de
  venta (pagado × subtotal / total de la línea) y, si tampoco existe, `pagado − iva`. Un
  **anticipo de cliente** cuenta completo. Lo usan Flujo de efectivo y Dashboard > Cobrado por
  Mes y Cliente.
- **Pagado:** `pagado − iva`, con el anticipo a proveedor completo (Flujo de efectivo y
  Dashboard > Pagado por Mes y Proveedor).

**Ventas** (`js/ventas.js`)
- Se eliminaron la casilla "Venta fiscal (con factura)", el IVA automático del 16%, el campo
  de IVA por línea y la retención de IVA, tanto en el alta como en la edición.
- Toda venta nueva se guarda con `esFiscal=false`, `ivaTrasladado=0`, `retencionIVA=false`,
  `ivaRetenido=0` y `totalLinea=subtotal`; `totalVenta` es la suma de subtotales. Lo mismo
  aplica a las ventas que llegan por Importar Datos.
- **Editar una venta que ya tenía IVA:** el IVA (y la retención) de cada línea se muestra solo
  como lectura y se conserva sin recalcular, aunque se cambie la cantidad o el precio; la
  venta mantiene su `esFiscal`. Una línea que se agregue durante esa edición va sin IVA.
- CxC copia el IVA de cada línea al crear la cuenta (0 en lo nuevo) y los cobros lo prorratean
  con `calcularIvaProrrateado`, que con IVA 0 devuelve 0: no requiere ningún cambio.

**Cobros** (`js/cobros.js`)
- La tabla y el CSV de Cobros ya no tienen la columna IVA. El documento de cobro conserva su
  campo `iva` (0 en lo nuevo, prorrateado en los históricos); solo dejó de mostrarse.
- Los cobros revertidos (`revertido: true`) ya no se listan en Cobros (ni en la tabla, el conteo,
  los filtros ni el CSV); siguen en Firestore y en el historial. Los totales ya los excluían.

**Gastos** (`js/gastos.js`)
- Se eliminaron la casilla de IVA automático, el campo de IVA, el "Monto Total Pagado" y la
  derivación `montoBase = total / 1.16`. Se captura **un solo Monto**, que es siempre el
  importe antes de IVA: se guarda como `montoBase` con `iva = 0`.
- La tabla, el KPI y la Vista para captura de Gastos ya no muestran IVA. El Total sigue siendo
  `montoBase + iva`, así que los gastos históricos con IVA conservan su total.
- **Editar un gasto que ya tenía IVA** (`iva > 0`): su `iva` y su `montoBase` se conservan tal
  cual; el monto base queda deshabilitado y el IVA y el Total se muestran como lectura. Los
  demás campos (fecha, beneficiario, concepto, notas) siguen editables. Un gasto sin IVA se
  edita normalmente.

**Tipo de gasto** (`js/gastos.js`, campo `tipoGasto`)
- El alta de un gasto pide **Tipo de gasto**, obligatorio y sin opción preseleccionada (hay que
  elegir): **Operación** (`operacion`) o **Financiamiento (deuda)** (`financiamiento`). Usa
  Financiamiento para el pago de capital o intereses de deuda y Operación para el resto.
- Al **editar** cualquier gasto el tipo siempre se puede cambiar, también en gastos históricos con
  IVA (en ellos el monto base y el IVA siguen bloqueados). Queda en el historial de cambios.
- Un gasto anterior a este campo (sin `tipoGasto`) se muestra y se cuenta como **Operación**; el
  documento no se modifica hasta que alguien guarde una edición.
- La tabla tiene la columna **Tipo**, la pestaña **Todos** un filtro por tipo, y junto al Total
  General se muestran los subtotales **Operación** y **Financiamiento** (también en la Vista para
  captura). Los dos subtotales suman el Total General.

---

## 9. Trazabilidad (dentro de Control Producción)

Trazabilidad no es un módulo con permiso propio ni pestaña de nivel superior: vive como
una sub-pestaña dentro de Control Producción (ver §5.1 y §5.3, punto 8), gateada por el
mismo permiso `control_produccion`. Este capítulo **no repite** el flujo de "consultar
la cadena de un ticket" ya documentado en §5.3.8 y §5.6; cubre únicamente lo que esta
vista aporta y que no está descrito ahí.

### 9.1 Qué aporta esta vista, más allá de lo ya documentado

- **Búsqueda por 5 criterios**, no solo por ticket: ticket, proveedor, material, tipo de
  proceso o folio de venta (`buscarTicketsPorCriterio`). Si el criterio elegido produce
  más de un ticket coincidente, se muestra una lista para elegir uno antes de construir
  la cadena.
- El árbol es **bidireccional**: hacia atrás (`construirArbolHaciaAtras`, sigue el
  `ticketOrigen` de cada input hasta llegar a una entrada de Destaraje) y hacia adelante
  (`construirArbolHaciaAdelante`, sigue qué procesos posteriores consumieron el ticket y
  en qué ventas terminó — tanto en la colección nueva `ventas` como en los registros
  legado `registrosVentas` no migrados).
- **Resumen global**, calculado sobre *todos* los tickets alcanzables desde el ticket
  buscado (no solo la cadena directa mostrada): kg de entrada, kg vendido, merma total,
  kg pendiente, eficiencia global, ingreso generado, costo de material (cruzando cada
  ticket de entrada contra su CxP) y margen (ingreso − costo).
- Un **banner destacado de merma histórica acumulada** (`calcularMermaGlobalHistorica`),
  calculado sobre todos los registros de Control Producción del sistema — no depende de
  la búsqueda activa.
- **Exportación propia en PDF** (`exportarTrazabilidadPDF`) del árbol y el resumen de la
  búsqueda activa. No existe exportación TXT ni CSV para esta vista.

### 9.2 Nota técnica

1. El "kg pendiente" del resumen global es una resta simple (entrada − salida − merma)
   sobre los eventos alcanzables desde el ticket buscado; **no** es el mismo cálculo que
   usa Inventario (`calcularSaldoDisponibleEnFecha`, ver §7), por lo que ambos números
   pueden no coincidir para el mismo material.
2. El "costo de material" del resumen toma el campo `total` de la CxP que coincide por
   número de **ticket** — el mismo patrón de coincidencia solo-por-ticket usado en
   Pagos (§4.8), sin verificar proveedor.

---

## 10. Dashboard

### 10.1 Propósito y alcance

Dashboard es un panel de solo lectura que consolida datos ya registrados en otros
módulos (Destaraje, CxP, Pagos) y los presenta agrupados por mes, para dar una vista
panorámica de volumen, monto expuesto y pagos realizados. No captura, edita ni elimina
ningún dato — es puramente un tablero de agregados mensuales.

**Qué NO cubre:**
- No genera ningún archivo exportable — a diferencia de todos los demás módulos
  documentados hasta ahora, Dashboard no tiene TXT, PDF, CSV ni Telegram (ver 10.7).
- No tiene formularios ni botones de edición: nada en esta vista es escribible, por lo
  que no aplica el patrón `puedeEscribir` usado en el resto del sistema.

### 10.2 Quién lo usa

Gateado por el permiso tri-estado `dashboard` (`MODULOS_PERMISOS`). Al ser una vista
100% de lectura, no existe una distinción de "solo lectura vs. lectura+escritura" dentro
del propio módulo — el permiso solo decide si la pestaña es visible.

### 10.3 Flujo de uso paso a paso

Al entrar se muestran 4 sub-pestañas:

1. **KG por Mes y Material** (`calcularVistaKgPorMesMaterial`): matriz mes×material
   construida sobre `registrosDestaraje.fechaSalida`, usando como catálogo base fijo
   `window.MATERIALES_COMUNES` (los 20 materiales, incluyendo PET, siempre aparecen,
   incluso en cero), con totales por fila y columna.
2. **$ por Mes y Material** (`calcularVistaMontoPorMesMaterial`): misma estructura,
   sobre `cuentasPorPagar.fechaTicket`/`.total`, mismo catálogo base de 20 materiales. Debajo de la
   matriz se muestra una tabla de alerta (`calcularMaterialesSinPrecioVigente`) que
   cruza las fechas de tickets de Destaraje contra las ventanas de vigencia
   (`fechaInicio`/`fechaFin`) de Precios, para señalar materiales/rangos de fecha con
   tickets que no tienen cobertura de precio — explica por qué esos tickets no han
   generado CxP.
3. **Pagado por Mes y Proveedor** (`calcularVistaPagadoPorMesProveedor`): sobre
   `registrosPagos` filtrados por `!revertido`, agrupado por proveedor — **sin**
   catálogo base, por lo que solo aparecen proveedores con pagos reales.
4. **Exposición Actual**: desglose completo proveedor→material del saldo de CxP
   (`agregarCxPPorProveedorYMaterial`, solo CxP con `saldo > 0`), con subtotales por
   proveedor y un gran total.

**Nota (octubre de 2026):** la sub-pestaña "Posición de IVA" fue retirada del Dashboard
porque el sistema ya no captura IVA (ver §8.9). Sus datos siguen intactos en Firestore y los
cálculos siguen exportados en `window.EVE_DASHBOARD`; solo se quitó de la interfaz. La lista
de sub-pestañas de arriba corresponde al diseño original del capítulo: el Dashboard vigente
suma además "Subproductos: Real vs Teórico por Mes", que este capítulo no detalla.

**Nota (octubre de 2026):** la sub-pestaña "Flujo de Efectivo Histórico" también se retiró del
Dashboard. Su función la cubre el módulo **Flujo de efectivo** (§17), que parte del 1 de
septiembre de 2026, calcula el saldo acumulado y no incluye IVA.

### 10.4 Reglas de negocio y validaciones clave

- No hay validaciones de captura — es un módulo de solo agregación.
- `agruparPorMesY`/`construirMatrizMesClave` es el agregador genérico mes×clave detrás
  de 3 de las 4 vistas; el parámetro opcional `catalogoBase` decide si se fuerzan filas
  en cero para claves sin datos (usado en las vistas 1 y 2, no en la 3).
- `calcularMaterialesSinPrecioVigente` es un cruce diagnóstico, no una validación que
  bloquee ninguna acción — solo informa.

### 10.5 Datos que produce/consume

- Consume: `window.EVE.registrosDestaraje`, `.cuentasPorPagar`, `.registrosPagos`,
  `window.MATERIALES_COMUNES`, y las ventanas de vigencia de Precios.
- No produce nada: no escribe en Firestore ni mantiene estado propio en
  `window.EVE`.

### 10.6 Interacción con otros módulos

- **← Destaraje:** vista "KG por Mes y Material".
- **← CxP:** vista "$ por Mes y Material" y "Exposición Actual".
- **← Pagos:** vista "Pagado por Mes y Proveedor".
- **← Precios:** alerta de materiales sin precio vigente.
- Ningún módulo consume datos que salgan de Dashboard — es una vista terminal.

### 10.7 Reportes/exportaciones relacionados

Ninguno. Dashboard no tiene ninguna función de exportación (ni CSV, ni TXT, ni PDF, ni
Telegram) — ver Nota técnica. Para obtener un archivo descargable con información
equivalente, debe usarse el módulo Reportes (§11).

### 10.8 Errores comunes y qué hacer

| Situación | Causa | Qué hacer |
|---|---|---|
| Un material no aparece con monto en "$ por Mes y Material" aunque tenga tickets de Destaraje | El material no tiene precio vigente definido en Precios para esa fecha — no se generó CxP | Revisar la tabla de alerta bajo esa misma pestaña y definir el precio vigente en Precios |
| Un proveedor no aparece en "Pagado por Mes y Proveedor" | No tiene pagos vigentes (o todos fueron revertidos) en el rango mostrado | No es un error — la vista solo lista proveedores con pagos activos |
| El total de "Exposición Actual" no coincide con lo esperado | Solo se incluyen CxP con `saldo > 0`; las liquidadas (`saldo = 0`) se excluyen | Verificar el estado de cada CxP en el módulo CxP |
| Se necesita descargar esta información | Dashboard no genera ningún export | Usar el módulo Reportes (§11) |

**Nota técnica:**
1. A diferencia de las otras tres vistas, "Pagado por Mes y Proveedor" no usa
   `catalogoBase`: un proveedor sin pagos en el rango simplemente no tiene fila, en vez
   de mostrarse en cero como ocurre con los materiales del catálogo en las vistas de
   KG/$.
2. `calcularMaterialesSinPrecioVigente` solo se muestra bajo "$ por Mes y Material" — no
   existe una alerta equivalente en ninguna otra vista del sistema para el mismo
   problema (tickets de Destaraje sin cobertura de precio vigente).

---

## 11. Reportes

### 11.1 Propósito y alcance

Reportes es el módulo dedicado a generar archivos exportables (TXT, PDF, CSV, Telegram)
filtrados por periodo, a partir de datos que ya existen en otros módulos. Es, junto con
Dashboard, un módulo de solo lectura — pero a diferencia de Dashboard, su salida es
siempre un archivo o un envío a Telegram, no una vista en pantalla (aunque también
ofrece una vista previa en texto antes de exportar).

**Qué NO cubre:**
- No es la única fuente de exportaciones del sistema: Destaraje (§1.7), CxP (§3.7),
  Pagos (§4.7), Control Producción (§5.7), Rendimientos (§6.7) y Ventas (§8.7) tienen
  cada uno su propia exportación local, con sus propios filtros de pestaña
  (Hoy/Semana/Todas). Reportes es una capa aparte con su propio sistema de filtros por
  periodo, y en varios casos reutiliza — o reimplementa con variaciones — las mismas
  funciones de generación (ver Nota técnica).

### 11.2 Quién lo usa

Gateado por el permiso tri-estado `reportes` (`MODULOS_PERMISOS`). Dentro de Reportes,
la categoría "CxP" del selector de módulo solo aparece si el usuario tiene además el
permiso extra `cxp_reportes` — el mismo permiso extra que gatea los reportes propios de
CxP en §3.7.

### 11.3 Flujo de uso paso a paso

1. **Selector de módulo** (`crearSelectorModulo`): "Reporte General", "Control de
   Producción", "📊 Rendimientos" y, si aplica, "CxP".
2. **Pestañas de periodo:** Hoy / Esta Semana / Este Mes / Personalizado (con selectores
   de fecha desde/hasta, visibles solo en Personalizado).
3. **Barra de filtros**, que cambia según el módulo activo:
   - *Reporte General:* ticket, proveedor, material, cliente.
   - *Control de Producción:* ticket, operador, turno, tipo de proceso.
   - *CxP:* ticket, proveedor, material, estado (pendiente/parcial/liquidado), y un
     selector de subtipo (Estado de Cuenta / Consolidado / Historial de Pagos).
   - *Rendimientos:* un selector de subtipo (Por Material / Por Operador / Por Proceso /
     Por Ticket) y, según el subtipo, material/operador/proceso. **"Por Ticket" no tiene
     filtros propios**: solo muestra un aviso ("El reporte por ticket usa la vista de
     Trazabilidad") y un botón que lleva directamente a la pestaña de Trazabilidad
     dentro de Control Producción (§9) — Reportes no genera nada por sí mismo en este
     caso.
4. **Botones de acción:** Vista Previa (muestra el texto en pantalla), Limpiar
   (resetea los filtros), y exportar TXT / PDF / CSV / Telegram.

### 11.4 Reglas de negocio y validaciones clave

- `obtenerRangoYEtiqueta(tabId, filtros)` resuelve el rango real por pestaña: Hoy = fecha
  actual; Semana = inicio de semana..hoy; Mes = inicio de mes..hoy; Personalizado =
  `filtros.desde`/`hasta` libres (si ambos quedan vacíos, se interpreta como "todos los
  registros").
- El Reporte General filtra Destaraje por `fechaSalida`, Pagos por `fecha` (excluyendo
  los revertidos), y Ventas por su propio conjunto normalizado (ver Nota técnica).
- La categoría "CxP" y el reporte "Por Ticket" de Rendimientos requieren o dependen del
  permiso extra `cxp_reportes` / de la vista de Trazabilidad respectivamente — ninguno
  de los dos genera su salida directamente dentro de Reportes.
- Los botones de exportar de Rendimientos "Por Material" y "Por Proceso" bloquean con un
  mensaje de error si no se seleccionó material o si no hay procesos en el periodo,
  respectivamente, en vez de generar un archivo vacío.

### 11.5 Datos que produce/consume

- Consume, según el módulo activo: `window.EVE.registrosDestaraje`, `.registrosPagos`,
  `.ventas`, `.registrosVentas` (legado), `.cuentasPorPagar`, `.registrosControlProduccion`,
  `.composiciones`, `.metaEficiencia` — prácticamente toda la memoria operativa del
  sistema, sin generar ninguna colección propia.
- Produce únicamente archivos de descarga (TXT/PDF/CSV) o mensajes enviados a Telegram —
  no escribe nada en Firestore ni en `window.EVE`.

### 11.6 Interacción con otros módulos

- **← Destaraje, CxP, Pagos, Control Producción, Rendimientos/Subproductos, Ventas:**
  fuente de todos los datos que Reportes agrega y exporta.
- **← Precios:** indirectamente, a través de los montos ya calculados en CxP.
- **→ Trazabilidad:** el subtipo "Por Ticket" de Rendimientos no genera nada dentro de
  Reportes; redirige a la vista de Trazabilidad en Control Producción (§9).
- Ningún módulo consume datos que salgan de Reportes.

### 11.7 Reportes/exportaciones relacionados

Este módulo *es* la capa de reportes, organizada en 4 categorías:

- **Reporte General:** `generarTXT`/`generarPDF`/`construirFilasCSV`,
  `enviarReporteTelegram` — construidos sobre `obtenerDatosPeriodo` (Destaraje + ventas
  normalizadas + Pagos). El título que ahora imprime este reporte (TXT/PDF) es "BÁSCULA
  GENERAL" — el nombre interno de las funciones (`generarTXT`/`generarPDF`) no cambió, y
  el selector de categoría en la UI sigue mostrando la etiqueta "Reporte General".
- **Control de Producción:** `generarTXTControlProduccion`/`generarPDFControlProduccion`/
  `construirFilasCSVControlProduccion` — un resumen por periodo, una fila por registro
  (ver Nota técnica; distinto de la exportación histórica del propio módulo, §5.7).
- **CxP:** `generarTXTEstadoCuenta`/`Consolidado`/`HistorialPagos` (+ PDF/CSV/Telegram) —
  las mismas funciones ya referenciadas en §3.7, aplicadas aquí sobre un conjunto de
  cuentas filtrado por periodo/proveedor/material/estado propio de Reportes.
- **Rendimientos:** `generarTXTRendimientoMaterial`/`Operador`/`PorProceso` (+
  PDF/CSV/Telegram) — las mismas funciones ya referenciadas en §6.7.
- **Entradas de material** (requiere el permiso extra `cxp_reportes`): lista los tickets de
  `cuentas_por_pagar` cuya `fechaTicket` cae en el periodo elegido (Hoy / Esta Semana / Este
  Mes / Personalizado; si Desde y Hasta son la misma fecha, es un solo día), con filtros
  opcionales de proveedor y material. Cada renglón trae ticket, proveedor, fecha, material,
  kg y costo, donde costo = `montoMaterial` + `montoComision` (sin IVA). Va ordenado por
  fecha descendente y luego por proveedor, con totales de kg y costo, y al final un resumen
  por material y otro por proveedor. Se exporta en Vista Previa, PDF, TXT y CSV
  (`generarTXTEntradasMaterial`/`generarPDFEntradasMaterial`/`construirFilasCSVEntradasMaterial`);
  no tiene envío a Telegram. Solo lee: no crea colecciones ni escribe en Firestore.
  **Aviso:** solo aparecen tickets con cuenta por pagar generada; un ticket de báscula sin
  CxP no sale en este reporte.

### 11.8 Errores comunes y qué hacer

| Mensaje/Situación | Causa | Solución |
|---|---|---|
| "Selecciona un material" | Se intentó exportar Rendimientos "Por Material" sin elegir material | Selecciona un material en el filtro |
| "No hay procesos registrados en el período" | Se intentó exportar Rendimientos "Por Proceso" sin registros en el rango | Ajusta el periodo o el tipo de proceso |
| "El reporte por ticket se exporta/envía desde Trazabilidad" | Se intentó exportar/enviar Rendimientos "Por Ticket" desde Reportes | Usa la vista de Trazabilidad en Control Producción (§9) |
| La categoría "CxP" no aparece en el selector de módulo | El usuario no tiene el permiso extra `cxp_reportes` | Solicitar el permiso extra |
| Un dato de Destaraje o Pagos no aparece en el Reporte General para la fecha esperada | El filtro de periodo usa `fechaSalida` (Destaraje) o `fecha` (Pagos), no otras fechas del registro | Verificar cuál fecha se está usando como referencia |

**Nota técnica:**
1. `agregarPorMaterial` (campo genérico `material`/`kg`, usada por el Reporte General) y
   `agregarPorMaterialVentas` (§8, usa `cantidad`/`unidad` de las líneas de la colección
   `ventas`) son dos funciones distintas con el mismo propósito conceptual: no producen
   el mismo desglose si se comparan lado a lado, porque parten de datos y unidades
   distintas.
2. `obtenerVentasNormalizadas()` (usada solo por el Reporte General de este módulo)
   combina los registros legado de Destaraje con ticket `'V'` no migrados
   (`registrosDestarajeVentaSinMigrar`, o su respaldo
   `registrosVentas.filter(migrado !== true)`) **junto con** la colección nueva `ventas`
   — un universo de "ventas" más amplio que el que usa Inventario (§7, que solo lee la
   colección nueva `ventas`) o el propio módulo Ventas (§8, ídem). El mismo concepto de
   "ventas" tiene tres alcances distintos según el módulo o reporte desde el que se
   consulte.
3. `construirFilasCSV(datos)` es una única función compartida cuyo resultado depende
   por completo de cuáles de los tres arreglos `{destaraje, ventas, pagos}` llene quien
   la invoque: el CSV del Reporte General llena los tres; el CSV de Destaraje-solo
   (§1.7) llena solo `destaraje`; el CSV de Pagos-solo (§4.7) llena solo `pagos`. No es
   un error, pero no debe asumirse que "construirFilasCSV" siempre produce un CSV con
   las mismas columnas pobladas.
4. `construirFilasCSVControlProduccion` (este módulo) genera **una fila por registro**
   de Control Producción, con columnas resumen (incluida `mermaKg`, calculada sumando
   los outputs marcados `esMerma`). Esto es una forma completamente distinta de
   `construirFilasCSVControlProduccionHistorico` (§5.7), que genera un cross-join de una
   fila por cada combinación input×output de cada registro. Ambas exportan
   "Control de Producción" pero con estructuras de fila incompatibles entre sí.
5. En `obtenerDatosPeriodo`, el filtro de ventas normalizadas usa
   `aplicaFiltroExacto(r, 'proveedor', f.cliente)` — es decir, el campo interno se sigue
   llamando `'proveedor'` aunque conceptualmente representa al cliente de la venta
   (mismo patrón ya visto en Ventas, §8).

---

## 12. Auditoría OCR

### 12.1 Propósito y alcance

Herramienta de verificación y conciliación que cruza evidencia externa (fotos de
tickets, texto pegado de conversaciones de pago) contra los registros ya capturados en
Destaraje y Pagos, para detectar tickets sin registrar, diferencias de datos o pagos no
reconciliados. **No es un módulo independiente ni un permiso propio**: es una
sub-pestaña (`auditoria`) dentro de Admin (`js/admin-auditoria.js`, expuesto como
`window.EVE_ADMIN_AUDITORIA.crearVistaAuditoria`). Cubre tres funciones distintas:

1. **Carga masiva con OCR:** el usuario sube varias fotos de tickets; el sistema corre
   reconocimiento óptico de caracteres (Tesseract.js, worker en español) sobre cada
   imagen, extrae ticket/proveedor/material/peso/fecha, y compara cada campo contra el
   registro de Destaraje correspondiente.
2. **Carga individual / búsqueda de foto:** adjuntar manualmente una foto a un ticket
   específico (sin OCR), o buscar la foto más reciente guardada para un ticket dado.
3. **Auditoría por TXT (Pagos):** pegar un bloque de texto libre (p. ej. un mensaje de
   WhatsApp/Telegram con una lista de tickets pagados) y compararlo contra los pagos ya
   registrados en el sistema.

### 12.2 Quién lo usa

- Requiere el permiso `admin` en modo `escritura` o `lectura` (permiso tri-estado
  resuelto por `js/permisos.js`).
  - `admin = 'escritura'`: ve todas las sub-pestañas de Admin, incluida Auditoría.
  - `admin = 'lectura'`: ve **únicamente** la sub-pestaña Auditoría — el resto de Admin
    (usuarios, roles, importar, backup, config, datos, historial) queda oculto.
  - `admin = 'ninguno'`: no ve el botón Admin en absoluto.
- **Ruta de compatibilidad con datos antiguos:** para usuarios sin un rol asignado (o
  cuyo rol fue eliminado), `resolverPermisosDesdeLegacy` traduce el flag booleano
  legado `permissions.auditoria === true` directamente a `admin = 'lectura'` — es decir,
  el acceso de solo-Auditoría puede venir de una configuración de permisos histórica,
  no solo de un rol definido explícitamente con esa restricción.

### 12.3 Flujo de uso paso a paso

**Carga masiva con OCR:**
1. Seleccionar una o varias fotos de tickets.
2. El sistema procesa cada foto (`procesarLoteFotos` → `detectarCamposEnImagen` →
   `extraerCampos`): identifica el número de ticket (prioriza números de 3 a 5 dígitos
   más prominentes en la imagen; si no encuentra ninguno, busca una etiqueta
   "ticket:"/"folio:"), y extrae proveedor, material, peso y fecha, cada uno con un
   nivel de confianza calculado a partir de la confianza por palabra que reporta
   Tesseract.
3. Cada campo leído se compara contra el registro de Destaraje de ese ticket
   (`compararCampos`), pero **solo si su confianza alcanza el umbral mínimo (60%)** —
   un campo leído con baja confianza no se compara, se marca como no verificado.
4. Cada foto recibe un estado: `COINCIDE` (todos los campos confiables coinciden),
   `CON_DIFERENCIAS` (al menos un campo confiable no coincide), `NO_VERIFICADO` (todos
   los campos confiables coinciden, pero al menos uno no alcanzó el umbral de
   confianza), `SIN_REGISTRO` (el ticket leído no existe en Destaraje), `SIN_TICKET`
   (no se pudo leer ningún número de ticket) o `ERROR` (falla de procesamiento).
5. Se presenta una tarjeta por foto con tabla comparativa campo por campo (foto vs.
   sistema, con ✅/❌/❔). Las tarjetas `CON_DIFERENCIAS` incluyen un botón "Corregir
   registro en Báscula" (solo si el usuario tiene escritura en `destaraje`).
6. Al guardar el lote (`guardarResultadosLote`), cada foto se comprime (máx. 800px de
   ancho, calidad JPEG 0.7, base64) y se guarda en la colección `auditoria_fotos`; el
   resumen del lote completo se guarda como un documento en `auditorias`.
7. Si el lote produjo resultados `COINCIDE`, aparece el botón "💰 Generar CxP de
   tickets COINCIDEN", que llama a `window.EVE_CXP.generarCxPDesdeAuditoria` — el mismo
   flujo ya documentado en §3.3 (camino 1, "Vía auditoría fotográfica").

**Carga individual / búsqueda:**
1. Adjuntar una foto a un ticket puntual (sin pasar por OCR): se guarda directo en
   `auditoria_fotos`.
2. Buscar la foto más reciente de un ticket: consulta directa a Firestore
   (`auditoria_fotos` filtrado por ticket, ordenado por fecha, límite 1) — **esta
   consulta no pasa por `window.EVE.auditoriaFotos` en memoria**, va directo a la base
   de datos cada vez.

**Auditoría por TXT (Pagos):**
1. Pegar un bloque de texto con una línea por ticket (el sistema extrae ticket, kg y
   monto de cada línea con expresiones regulares).
2. El sistema arma la lista de pagos del sistema a comparar
   (`obtenerPagosSistema`) combinando `window.EVE.registrosPagos` con las cuentas de
   `window.EVE.cuentasPorPagar` que aún no tengan un pago registrado, evitando
   duplicados.
3. Se clasifica cada ticket en cuatro grupos: coincidencias, discrepancias (diferencia
   de kg mayor a 0.5 o de monto mayor a 1), "solo en el texto" (sin registro en el
   sistema) y "solo en el sistema" (sin línea correspondiente en el texto pegado).
4. Las discrepancias muestran un botón "Corregir" que abre el modal de edición de Pagos
   — **solo si el registro no proviene de CxP** y el usuario tiene escritura en
   `pagos`; si el registro proviene de CxP, se muestra el texto fijo "Editar en CxP" sin
   acción directa desde esta vista.

### 12.4 Reglas de negocio y validaciones clave

- **Umbral de confianza OCR: 60%** (`UMBRAL_CONFIANZA_OCR`). Un campo por debajo de ese
  umbral, o sin valor detectado, nunca se marca como "diferencia" — como máximo queda
  "no verificado".
- **Tolerancia de peso: 2%** de diferencia entre el peso leído en la foto y el `kg` del
  registro de Destaraje antes de marcarlo como discrepancia.
- **Comparación de texto normalizada** (`normalizarTexto`, quita acentos vía NFD) para
  proveedor y material, evitando falsos positivos por mayúsculas/acentos.
- **Tolerancias del TXT de Pagos:** diferencia de kg > 0.5 o de monto > 1 para marcar
  discrepancia (más laxo que el 2% de la comparación por foto).
- **El botón "Generar CxP" solo aparece si `window.EVE_CXP` existe** (dependencia
  cruzada con el módulo CxP cargado) y si el lote produjo al menos un resultado
  `COINCIDE` con un `idAuditoria` válido.

### 12.5 Datos que produce/consume

- **Colecciones Firestore:** `auditoria_fotos` (una por foto: `ticket`, `fotoBase64`,
  `registroId`, `subidoPor`, `timestamp`, `idLoteAuditoria`) y `auditorias` (un
  documento por lote: `fecha`, `totalFotos`, `resultados[]`, `creadoPor`,
  `fechaRegistro`).
- **Estado en memoria:** `window.EVE.auditorias`, `window.EVE.auditoriaFotos`.
- **Consume:** `window.EVE.registrosDestaraje` (para comparar), `window.EVE.registrosPagos`
  y `window.EVE.cuentasPorPagar` (para la auditoría por TXT).

### 12.6 Interacción con otros módulos

- **← Destaraje:** fuente de los registros contra los que se compara cada foto.
- **← Pagos / CxP:** fuente de los registros contra los que se compara el TXT pegado.
- **→ CxP:** los resultados `COINCIDE` de un lote disparan `generarCxPDesdeAuditoria`
  (§3.3, §3.6).
- **→ Destaraje:** el botón "Corregir registro" de una tarjeta `CON_DIFERENCIAS`
  permite editar directamente el registro de Destaraje afectado.
- **→ Pagos:** el botón "Corregir" de una discrepancia del TXT abre el modal de edición
  de Pagos (`window.EVE_PAGOS.abrirModalEdicion`).

### 12.7 Reportes/exportaciones relacionados

No genera exportaciones propias (TXT/PDF/CSV/Telegram). Las fotos guardadas se pueden
descargar individualmente desde la función de búsqueda (12.3, carga individual).

### 12.8 Errores comunes y qué hacer

| Situación | Causa | Solución |
|---|---|---|
| Una foto queda en `SIN_TICKET` | El OCR no pudo leer ningún número de 3-5 dígitos ni una etiqueta "ticket:"/"folio:" | Volver a tomar la foto con mejor enfoque/iluminación, o usar la carga individual indicando el ticket manualmente |
| Una foto queda en `SIN_REGISTRO` | El ticket leído no existe en `window.EVE.registrosDestaraje` | Verificar que el ticket se haya capturado en Destaraje, o corregir el número leído |
| Un campo aparece como "no verificado" en vez de coincidir o diferir | Su confianza OCR fue menor al 60% | Revisar visualmente la foto contra el sistema; no es un error, es el diseño del umbral |
| No aparece el botón "Generar CxP" tras guardar un lote | Ninguna foto del lote resultó `COINCIDE`, o el módulo CxP no está cargado en la sesión | Revisar los resultados del lote; recargar si el módulo CxP no cargó |
| Una discrepancia del TXT no tiene botón "Corregir", solo texto "Editar en CxP" | El registro de pago proviene de CxP (`origen: 'cxp'`), no de Pagos directo | Editar el abono desde el módulo CxP, no desde esta vista |

**Nota técnica:**
1. Las colecciones que alimentan esta vista (`auditorias`, `auditoriaFotos`,
   `comisiones`, `proveedores`) se cargan en `js/auth.js` (`CARGAS_MODULO`) con la
   compuerta de permiso `cxp` (`window.puedeLeer('cxp')`), **no** con la compuerta
   `admin` que controla si la sub-pestaña Auditoría es visible. Un usuario con
   `admin = 'lectura'` pero sin lectura en `cxp` vería la sub-pestaña Auditoría
   renderizada, pero con `window.EVE.auditorias`/`.auditoriaFotos` vacíos — la
   comparación contra fotos previas o pagos existentes no tendría datos con qué
   comparar, sin que el usuario reciba un aviso explícito de por qué está vacío.
2. La búsqueda de "foto más reciente" en la carga individual consulta Firestore
   directamente en cada búsqueda, sin usar el arreglo `window.EVE.auditoriaFotos` ya
   cargado en memoria — un patrón distinto (y más costoso en lecturas) que el resto del
   módulo, que sí trabaja sobre el estado en memoria.

---

## 13. Comisiones

### 13.1 Propósito y alcance

Gestión de la comisión por Kg que se suma al precio de Lista de cada material para
calcular el "Precio Efectivo" usado al generar Cuentas por Pagar (ver §2.4, §3.4). Se
administra desde Admin → Configuración (`js/admin-config.js`, sección "Comisión sobre
Precio (CxP)"), con el **mismo mecanismo de vigencias abiertas/cerradas que Precios**
(§2): en todo momento existe como máximo un registro de comisión "vigente" (sin fecha de
cierre), y cada nuevo registro cierra automáticamente al anterior el día previo a su
propia fecha de inicio.

**Estado actual (comportamiento vigente, no histórico):** desde el 31/08/2026 la
comisión vigente tiene `valor = 0`. Esto **no es una función deshabilitada ni un valor
fijo/bloqueado** — es simplemente el registro de comisión actualmente abierto, capturado
como cualquier otro, con un valor de cero. El histórico de $0.10/kg (vigente hasta el
30/08/2026) sigue existiendo como un registro cerrado en el historial, y el mecanismo de
captura sigue activo y editable exactamente igual que antes de la discontinuación.

### 13.2 Quién lo usa

- Solo usuarios con `admin = 'escritura'` (la sub-pestaña "Configuración" de Admin no es
  visible para `admin = 'lectura'`, que solo ve Auditoría — ver §12.2).

### 13.3 Flujo de uso paso a paso

1. En Admin → Configuración, la sección "Comisión sobre Precio (CxP)" muestra un
   indicador con la comisión vigente hoy (`llenarInfoVigente`,
   `comisionVigenteAbierta`: busca el registro de `window.EVE.comisiones` con
   `fechaFin === null`).
2. "+ Nueva Comisión" abre un modal para capturar `valor` (puede ser 0), `fechaInicio`
   y notas opcionales. El modal advierte en qué fecha quedará cerrado el registro
   vigente actual antes de guardar.
3. Al enviar (`manejarEnvioComision`): se valida el nuevo registro
   (`construirNuevaComision`), se cierra el registro vigente anterior (su `fechaFin`
   queda en el día previo a la nueva `fechaInicio`, vía `window.restarUnDia`), se crea
   el nuevo registro con `fechaFin: null`, y se recalcula de inmediato
   `window.EVE.comisionPorKg` para la fecha de hoy
   (`window.obtenerComisionVigente(window.obtenerFechaMexico())`).
4. Un historial (`historialComisiones` / `llenarHistorialComisiones`) lista todos los
   registros, vigentes y cerrados, con su valor, vigencia y notas.

**Cómo se reactivaría un valor de comisión mayor a cero:** el procedimiento es idéntico
al de capturar cualquier otro cambio de comisión — un usuario con `admin = 'escritura'`
abre "+ Nueva Comisión", captura un `valor > 0` y una `fechaInicio` posterior a la del
registro de $0 actualmente vigente, y guarda. No existe ninguna confirmación adicional,
bandera de "función discontinuada" ni bloqueo especial que lo impida: el sistema lo
trata como una vigencia más. El nuevo valor aplicaría únicamente a los tickets con
`fechaEntrada` igual o posterior a esa nueva fecha de inicio (ver regla de
no-retroactividad abajo).

### 13.4 Reglas de negocio y validaciones clave

- **`valor` debe ser un número finito ≥ 0** (`construirNuevaComision`). A diferencia de
  Precios, donde el valor debe ser estrictamente mayor a 0, en Comisiones **0 es un
  valor válido** — este es el mecanismo real que permite el estado "discontinuada": no
  hay un interruptor especial, solo un registro con `valor: 0`.
- **`fechaInicio` es obligatoria y debe ser estrictamente posterior** a la
  `fechaInicio` del registro vigente anterior; de lo contrario se rechaza con error.
- **No son retroactivas:** un cambio de comisión solo afecta a los tickets con fecha
  igual o posterior a su `fechaInicio`. Las Cuentas por Pagar ya generadas conservan el
  `comisionPorKg`/`precioEfectivo` con el que se calcularon originalmente.
- **Si no existe ningún registro de comisión vigente para una fecha dada** (hueco de
  cobertura), `window.obtenerComisionVigente` devuelve `0` silenciosamente, sin error —
  el mismo comportamiento que "discontinuada", pero por ausencia de dato en vez de por
  una comisión de $0 explícita.

### 13.5 Datos que produce/consume

- **Colección Firestore:** `comisiones` (`window.EVE.comisiones`). Documento:
  `{valor, fechaInicio, fechaFin, notas, creadoPor}`.
- **`window.EVE.comisionPorKg`:** valor escalar cacheado, calculado **una sola vez al
  iniciar sesión** con la fecha de hoy (`js/auth.js`, `cargarDatosEnParalelo`). Se usa
  únicamente para mostrar la columna "Comisión (global)"/"Precio Efectivo" en Precios
  (§2.5) — no se recalcula durante la sesión salvo que el propio usuario acabe de
  capturar un cambio (paso 3 de 13.3, que sí lo actualiza en el momento).
- **`window.obtenerComisionVigente(fecha)`** (`js/utils.js`): consulta en vivo, usada por
  CxP (`generarYGuardarCxP`, `js/cxp.js`) con la fecha propia de cada ticket al generar
  la cuenta — siempre exacta, independiente de cuánto tiempo lleve abierta la sesión.

### 13.6 Interacción con otros módulos

- **→ Precios:** el "Precio Efectivo" mostrado en la tabla de Precios usa el valor
  cacheado `window.EVE.comisionPorKg` (§2.5, §2.6).
- **→ CxP:** cada CxP generada consulta la comisión vigente en la fecha propia del
  ticket (fresca, no cacheada) para calcular `montoComision`/`precioEfectivo` (§3.4,
  §3.5).
- **Depende de:** nada — es un catálogo de configuración independiente, análogo a
  Precios pero mucho más simple (un solo valor global en vez de por material).

### 13.7 Reportes/exportaciones relacionados

No tiene exportaciones propias. El valor de comisión aplicado a cada cuenta queda
registrado como parte del documento de CxP (`comisionPorKg`, `montoComision`) y por lo
tanto aparece en los reportes y exportaciones de CxP (§3.7) y Reportes (§11).

### 13.8 Errores comunes y qué hacer

| Situación | Causa | Solución |
|---|---|---|
| "La fecha de inicio debe ser posterior a la vigencia actual" | Se intentó capturar una nueva comisión con `fechaInicio` igual o anterior a la del registro vigente | Elegir una fecha posterior |
| El "Precio Efectivo" mostrado en Precios no refleja un cambio de comisión recién capturado por otro usuario | `window.EVE.comisionPorKg` es un valor cacheado al iniciar sesión, no se refresca solo | Recargar la página para traer el valor actualizado |
| Se generó una CxP con un `montoComision` distinto al que se ve en Precios | Precios muestra el valor cacheado (hoy); CxP usa el valor vigente en la fecha propia del ticket, que puede ser una fecha distinta a hoy | No es un error — son dos cálculos con distinta fecha de referencia por diseño |
| La comisión aparece en $0 para un ticket con fecha dentro de un hueco sin registro | No hay ningún registro de comisión que cubra esa fecha | Verificar el historial de comisiones y capturar el registro faltante si corresponde |

**Nota técnica:** el nombre "discontinuada" describe una decisión de negocio (dejar de
cobrar comisión desde el 31/08/2026), no una restricción técnica. El código no distingue
entre "comisión en $0 por decisión" y "comisión en $0 por configuración normal" — ambos
casos son, para el sistema, exactamente el mismo tipo de registro de vigencia.

---

## 14. Admin

### 14.1 Propósito y alcance

El módulo Admin agrupa la configuración y administración del sistema completo: alta y
gestión de usuarios, definición de roles y permisos, importación masiva de datos desde
Excel, respaldo (backup) de la información, parámetros globales de configuración (Telegram,
comisión sobre precio, fecha de corte de auditoría, meta de eficiencia, interruptor del Dashboard Ejecutivo para socios), borrado masivo de
datos y el historial de cambios del sistema.

Está organizado en 8 subpestañas, todas gobernadas por el código en `js/admin.js` y
renderizadas por sus propios archivos (`js/admin-usuarios.js`, `js/admin-roles.js`,
`js/admin-importar.js`, `js/admin-backup.js`, `js/admin-config.js`, `js/admin-datos.js`,
`js/admin-auditoria.js`, `js/historial.js`):

1. **Usuarios** — alta, edición, activación/desactivación y reinicio de contraseña.
2. **Roles** — definición de roles con permisos por módulo (tri-estado) y migración de
   usuarios legacy.
3. **Importar Datos** — carga masiva desde una plantilla Excel de 9 hojas.
4. **Backup** — respaldo de datos operativos en JSON/Excel y envío a Telegram.
5. **Config** — parámetros globales (Telegram, comisión, fecha de corte de auditoría, meta
   de eficiencia).
6. **Datos** (Gestión de Datos) — borrado masivo por módulo o de todos los módulos.
7. **Auditoría** — ya documentada en el §12 (Auditoría OCR); esta subpestaña es la interfaz
   de revisión de auditorías dentro de Admin.
8. **Historial** — bitácora de cambios del sistema (`historial_cambios`).

Este bloque documenta las 7 subpestañas restantes (todas excepto Auditoría, cubierta en el
§12) en un único módulo "Admin", ya que las 8 comparten el mismo gateo de permisos y el
mismo punto de entrada (`js/admin.js`).

### 14.2 Quién lo usa

Personal administrativo con el permiso de módulo `admin` en `escritura` (ve las 8
subpestañas) o en `lectura` (ve únicamente Auditoría, per §12.2). No existe una
granularidad de permisos por subpestaña dentro de Admin: es un único permiso de módulo
que gobierna la visibilidad de las 7 subpestañas administrativas más la subpestaña de
Auditoría (`js/admin.js`, función `subpestanasVisibles()`).

### 14.3 Flujo de uso paso a paso

#### 14.3.1 Usuarios (`js/admin-usuarios.js`)

1. El admin abre Admin → Usuarios y ve la lista de usuarios existentes (usuario, email,
   rol asignado, estado activo/inactivo).
2. Para crear un usuario nuevo: abre el modal, captura usuario, email y contraseña
   inicial, y selecciona un rol (el selector por defecto ofrece "Sin acceso").
3. Al guardar, el sistema crea la cuenta de autenticación usando una instancia
   **secundaria** de Firebase (`obtenerAppSecundaria`/`firebase.initializeApp` con una
   segunda app) — esto evita que la sesión del propio admin (en la app primaria) se cierre
   o se sustituya al crear la cuenta nueva. El documento de Firestore del usuario nuevo se
   escribe usando la sesión **primaria** (la del admin), de modo que quede registrado
   correctamente como creado por el admin.
4. El documento de usuario nuevo se crea con `{username, email, authUid, rolId, active}`.
5. Para reasignar el rol de un usuario existente, el admin lo edita y selecciona otro rol;
   el sistema actualiza únicamente `{rolId, active}`.
6. Para desactivar/activar un usuario, el admin usa el toggle correspondiente. Un admin no
   puede desactivarse a sí mismo (bloqueo explícito en el código).
7. Para reiniciar la contraseña de un usuario, el admin dispara el envío de un correo de
   restablecimiento (`sendPasswordResetEmail`) — no hay una función para fijar una
   contraseña directamente desde el panel.
8. El modal de usuario incluye una sección de solo lectura (`PERMISOS_DISPLAY`, 16
   permisos legacy tipo booleano) que se muestra deshabilitada, únicamente como referencia
   histórica de cómo estaba configurado el usuario en el modelo de permisos anterior a
   roles.

#### 14.3.2 Roles y Permisos (`js/admin-roles.js`)

1. El admin abre Admin → Roles y ve la lista de roles existentes (nombre, activo/inactivo,
   cantidad de usuarios asignados).
2. Para crear un rol: abre el modal y, para cada uno de los 11 módulos con permiso
   (`destaraje, pagos, ventas, precios, rendimientos, cxp, control_produccion, inventario,
   reportes, dashboard, admin`), selecciona uno de tres niveles: `ninguno`, `lectura` o
   `escritura`. Adicionalmente puede activar dos permisos extra independientes:
   `ventas_precios` y `cxp_reportes`.
3. El sistema valida que el nombre del rol sea único antes de guardar.
4. **Al editar un rol existente** (no al crearlo), el sistema ejecuta
   `sincronizarPermisosResueltosDeRol`: recorre en lotes de 500 todos los usuarios que
   tienen ese `rolId` asignado y les actualiza su campo denormalizado
   `permisosResueltos` con el nuevo set de permisos del rol.
5. Para desactivar un rol, el sistema primero verifica que no tenga usuarios activos
   asignados; si los tiene, bloquea la desactivación y lista los nombres de usuario
   afectados para que el admin decida qué hacer primero.
6. Existe un rol especial "Sin acceso" (`NOMBRE_ROL_SIN_ACCESO`) que el sistema garantiza
   que siempre exista (`asegurarRolSinAcceso()`), usado como valor por defecto al crear
   usuarios nuevos.
7. **Migración de usuarios legacy ("TAREA 1.4"):** una herramienta separada dentro de la
   misma subpestaña agrupa a todos los usuarios que NO tienen `rolId` asignado (usuarios
   del modelo booleano anterior) según su firma de permisos legacy
   (`firmaPermisosLegacy`/`agruparUsuariosPorFirma` — usuarios con exactamente el mismo
   patrón de permisos booleanos quedan en el mismo grupo). El admin revisa una vista previa
   (`renderizarVistaPreviaMigracion`) antes de ejecutar. Al confirmar, `ejecutarMigracion`
   crea un rol nuevo por cada grupo distinto y asigna a cada usuario del grupo su `rolId` y
   su `permisosResueltos` ya resuelto, en lotes de 500. El campo `permissions` (booleano)
   original se conserva sin borrar, como respaldo.

#### 14.3.3 Importar Datos (`js/admin-importar.js`)

1. El admin descarga la plantilla Excel (`generarPlantilla`) — un único archivo con 9
   hojas de datos (**no 5, como podría asumirse**: `PreciosGenerales`, `AjustesProveedor`,
   `Destaraje`, `Pagos`, `SaldosIniciales`, `InventarioInicial`, `ControlProduccion`,
   `Composiciones`, `Ventas`) más una hoja `Instrucciones`. Solo 3 hojas son obligatorias:
   `Destaraje`, `Pagos` y `SaldosIniciales`. **La hoja se sigue llamando literalmente
   `Destaraje`** en el archivo Excel — el rename a "Báscula" (commit 9f32985) fue solo de
   texto de interfaz, no del nombre de esta hoja.
2. El admin llena la plantilla fuera del sistema y la sube.
3. El sistema procesa cada hoja (`procesarHoja`), valida cada fila según reglas propias de
   esa hoja, y muestra una vista previa por hoja con una columna "Estado" por fila
   (`renderizarTablaHoja`) y una sección separada de advertencias no bloqueantes
   (`renderizarSeccionAdvertencias`), distinta de la tabla de errores bloqueantes.
4. El admin elige el modo de importación: **"Agregar"** (agrega registros nuevos sin
   tocar los existentes) o **"Reemplazar todo"** (borra y reemplaza) — pero el modo
   "Reemplazar todo" solo tiene efecto en 2 de las 9 hojas (`HOJAS_CON_REEMPLAZO =
   ['destaraje', 'pagos']`); en el resto, el sistema siempre agrega.
5. Para habilitar "Reemplazar todo" el admin debe escribir literalmente "CONFIRMAR" en un
   campo de texto (gate de seguridad).
6. Al confirmar la importación (`manejarConfirmarImportacion`), el sistema escribe los
   datos válidos de cada hoja en lotes de 500 (`ejecutarOperacionesEnLotes`, que además
   autocompleta el campo `fechaRegistro`). Las hojas que forman parte de una cadena de
   vigencia (Precios, Ajustes por Proveedor, Composiciones) se delegan a sus propias
   funciones de confirmación para respetar esa lógica de cierre/apertura de vigencias. Tras
   importar la hoja Pagos, el sistema dispara automáticamente `sincronizarPagosConCxP`.
7. La UI de esta subpestaña indica explícitamente el orden recomendado de importación:
   **"Precios → Báscula → Generar corte (en CxP) → Pagos"** (el texto visible dice
   "Báscula"; el nombre de la hoja de la plantilla sigue siendo `Destaraje`, sin cambios —
   ver punto 1).
8. **Resincronización de pagos huérfanos:** herramienta independiente
   (`resincronizarPagosHuerfanos()`) para los casos en que se importaron Pagos antes de que
   existiera la CxP (corte) correspondiente. El sistema busca vincular cada pago huérfano
   con su CxP, pero deliberadamente **no resuelve automáticamente** los casos con más de un
   candidato posible — los reporta como "ambiguo" para revisión manual
   (`renderizarResumenResincronizacion` muestra totales de huérfanos, vinculados, ambiguos
   y sin match).

#### 14.3.4 Backup (`js/admin-backup.js`)

1. El admin abre Admin → Backup y genera un respaldo bajo demanda.
2. `construirBackupCompleto` arma el respaldo con exactamente **5 grupos de datos**:
   `destaraje` (que incluye tanto los registros de destaraje como los de ventas legacy),
   `pagos`, `ministraciones`, `controlProduccion` y `ventas`. **No incluye** precios,
   comisiones, cuentas por pagar, auditorías, proveedores, composiciones, inventario ni
   configuración.
3. El admin puede descargar el respaldo como JSON (`generarBackupJSON`) o como Excel de 5
   hojas (`generarBackupExcel` — la hoja de ventas se aplana con `aplanarVentas`, que
   convierte el arreglo `lineas[]` de cada venta en filas planas). La hoja correspondiente
   a los registros de destaraje se nombra literalmente "Báscula" en el Excel generado
   (el campo interno sigue siendo `backup.destaraje`).
4. El admin puede probar el envío del respaldo a Telegram con un botón de prueba
   (`probarTelegram()`), independiente del envío real.

#### 14.3.5 Config (`js/admin-config.js`)

1. **Telegram:** el admin captura el token del bot y el chat ID de destino
   (`validarConfiguracion`, `construirPayloadConfig`), guardado en `config/telegram`.
2. **Comisión sobre Precio:** ya documentado en el §13 (Comisiones) — esta subpestaña es
   la interfaz donde se captura la comisión vigente y se consulta su historial.
3. **Fecha de Corte de Auditoría:** el admin captura una fecha (`fechaCorteAuditoria`,
   guardada en `config/sistema`, valor por defecto `'2026-07-01'`) que delimita a partir de
   cuándo las auditorías OCR son exigibles (ver §12).
4. **Meta de Eficiencia de Operadores:** el admin captura un porcentaje (`metaEficiencia`,
   guardado en `config/sistema`, valor por defecto `90`, validado entre 1 y 100) usado como
   referencia en reportes de eficiencia.
5. **Dashboard Ejecutivo para socios (interruptor):** tarjeta al inicio de Admin → Config
   que abre o cierra el Dashboard Ejecutivo (`dashboard-ejecutivo/index.html`, fuera de este
   repo) a los socios. Muestra el estado (Cerrado o Abierto), quién lo cambió y cuándo, y un
   botón **Abrir para socios** o **Cerrar a socios** según el estado.
   - **Quién puede usarla:** solo quien tiene el permiso `admin` en `escritura` (la tarjeta no
     aparece con `lectura` ni sin permiso; las reglas de Firestore también limitan la escritura
     de `config/*` a Admin con escritura).
   - **Cada cambio pide confirmación.** Para abrir: «¿Abrir el Dashboard Ejecutivo para los
     socios? Cualquier usuario con sesión podrá entrar y verlo.» Para cerrar: «¿Cerrar el
     Dashboard Ejecutivo? Los socios verán En mantenimiento al actualizar o volver a entrar.»
   - **Qué escribe:** el documento `config/dashboard_ejecutivo` con `abierto` (booleano),
     `cambiadoPor` (usuario) y `cambiadoEn` (fecha y hora ISO), en una transacción que lee
     el estado actual (si ya está en el estado pedido no hace nada), y registra el cambio en
     el Historial con el valor anterior y el nuevo.
   - **Sin conexión no se puede cambiar:** se muestra un mensaje y no se guarda nada. Si la
     escritura falla, la tarjeta conserva el estado real y muestra el error.
   - **Sin documento queda cerrado.** El Dashboard Ejecutivo lee este documento al abrir y al
     actualizar (botón Actualizar o volver a entrar); un socio con la página ya abierta no se
     entera hasta que actualice.

#### 14.3.6 Gestión de Datos (`js/admin-datos.js`)

1. El admin abre Admin → Datos y elige un módulo específico de una lista de 14
   (`MODULOS_BORRABLES`, cada uno con su propio campo de fecha para poder filtrar) o la
   opción de borrar TODOS los módulos.
2. Al seleccionar `proveedores`, el sistema muestra una advertencia especial (chip de
   alerta) por el impacto que tiene este borrado sobre otros módulos que referencian
   proveedores.
3. Para ejecutar el borrado, el admin debe escribir "CONFIRMAR" en un campo de texto. Si
   eligió el modo "todos los módulos", se exige además marcar un checkbox adicional (doble
   gate de seguridad para la operación más destructiva del sistema).
4. El borrado se ejecuta en lotes de 500 (`ejecutarBorradoEnLotes`).

#### 14.3.7 Historial (`js/historial.js`)

1. El admin abre Admin → Historial y ve una tabla con los últimos cambios registrados en
   la colección `historial_cambios` (consulta con límite fijo de 200 registros, sin filtro
   de rango de fechas).
2. Puede filtrar por módulo usando un desplegable con solo 4 opciones: Todos, Báscula,
   Pagos, Control Producción — aunque otros módulos (por ejemplo Composiciones, en sus
   importaciones) también escriben en `historial_cambios`.
3. Puede exportar a CSV la tabla actualmente cargada/filtrada en pantalla (botón "Exportar
   CSV", funcional).
4. El registro de cada cambio (`registrar()`) es "fire-and-forget": si falla, solo emite
   un `console.warn` en consola y nunca detiene ni revierte la operación que lo disparó.

### 14.4 Reglas de negocio y validaciones clave

- El permiso de módulo `admin` es tri-estado (`ninguno`/`lectura`/`escritura`) y es el
  ÚNICO permiso que gobierna la visibilidad de las 8 subpestañas: `escritura` muestra las
  8; `lectura` muestra únicamente Auditoría; `ninguno` o ausencia del permiso no muestra
  ninguna. No hay permisos independientes por subpestaña dentro de Admin.
- Los 11 módulos con permiso tri-estado (`destaraje, pagos, ventas, precios, rendimientos,
  cxp, control_produccion, inventario, reportes, dashboard, admin`) están definidos de
  forma idéntica en `js/permisos.js` (`MODULOS_PERMISOS`) y en `js/admin-roles.js`
  (`MODULOS_ROL`). Los dos permisos extra (`ventas_precios`, `cxp_reportes`) son booleanos
  independientes, no tri-estado.
- El campo `permisosResueltos` de cada usuario es una copia denormalizada de los permisos
  de su rol. Existe porque las reglas de seguridad de Firestore restringen la lectura de
  la colección `roles` a usuarios con `admin` en `escritura`; si un usuario no-admin
  intentara leer su propio rol al iniciar sesión, la regla se lo negaría. Por eso
  `permisosResueltos` se guarda directamente en el documento del usuario, que sí puede
  leer.
- `permisosResueltos` se mantiene sincronizado **únicamente** cuando se **edita** un rol ya
  existente (`sincronizarPermisosResueltosDeRol`, en lotes de 500). Crear un rol nuevo no
  dispara ninguna sincronización porque, al momento de crearlo, ningún usuario tiene aún
  ese `rolId`.
- Al iniciar sesión, `js/auth.js` (`resolverPermisosUsuario`) usa `permisosResueltos` si
  existe; si no existe, cae de vuelta a `resolverPermisosDesdeLegacy(usuario.permissions)`
  como red de seguridad para usuarios migrados que aún no tuvieran ese campo.
- Un rol no puede desactivarse mientras tenga usuarios activos asignados.
- El nombre de un rol debe ser único.
- La importación masiva exige "CONFIRMAR" (texto exacto) para habilitar el modo
  "Reemplazar todo", y solo 2 de las 9 hojas de la plantilla respetan ese modo
  (`destaraje`, `pagos`); en las 7 restantes la importación siempre agrega.
- El borrado masivo en Gestión de Datos exige "CONFIRMAR" (texto) y, si el alcance es
  "todos los módulos", un checkbox adicional.
- Un admin no puede desactivarse a sí mismo desde Usuarios.

### 14.5 Datos que produce/consume

- **Usuarios (`users/{uid}`):** `username, email, authUid, rolId, active, permissions`
  (legacy), `permisosResueltos` (denormalizado, ver arriba).
- **Roles (`roles/{id}`):** `nombre, activo`, un mapa de permisos tri-estado por cada uno
  de los 11 módulos, y el sub-mapa `permisosExtra` (`ventas_precios`, `cxp_reportes`).
- **Config (`config/telegram`, `config/sistema`, `config/dashboard_ejecutivo`):** token/chat ID de
  Telegram; `fechaCorteAuditoria`; `metaEficiencia`; datos de comisión vigente (ver §13);
  `abierto`, `cambiadoPor` y `cambiadoEn` del interruptor del Dashboard Ejecutivo.
- **Importación:** escribe directamente en las colecciones nativas de cada módulo
  (precios, destaraje, pagos, saldos iniciales, inventario inicial, control de producción,
  composiciones, ventas) — no existe una colección propia de "importaciones".
- **Backup:** solo lectura de 5 colecciones para generar el archivo de salida (JSON/Excel);
  no escribe nada en Firestore.
- **Historial (`historial_cambios`):** consumido por la subpestaña Historial; producido
  por `registrar()`, invocado desde distintos módulos (Destaraje, Pagos, Control
  Producción, Composiciones, entre otros).

### 14.6 Interacción con otros módulos

- **→ Todos los módulos con permiso tri-estado:** Roles define qué puede ver/editar cada
  usuario en Destaraje, Pagos, Ventas, Precios, Rendimientos, CxP, Control Producción,
  Inventario, Reportes, Dashboard y el propio Admin.
- **→ Precios / CxP:** el permiso extra `cxp_reportes` y `ventas_precios` habilitan
  visibilidad cruzada puntual entre esos módulos (ver §2 y §3 para el detalle de dónde se
  consultan).
- **← CxP (Pagos huérfanos):** la resincronización de pagos huérfanos en Importar Datos
  depende de que ya exista la CxP (corte) generada en CxP.
- **→ Todos los módulos con importación:** Precios, Destaraje, Pagos, Inventario, Control
  Producción, Composiciones y Ventas pueden recibir datos masivos desde Importar Datos.
- **← Destaraje, Pagos, Control Producción, Composiciones:** escriben eventos en
  `historial_cambios`, consumidos por la subpestaña Historial.
- **→ Auditoría OCR (§12):** comparte la subpestaña Admin y su mismo gateo de permiso
  (`lectura` en `admin` habilita ver solo Auditoría).

### 14.7 Reportes/exportaciones relacionados

- **Backup:** exportación en JSON y Excel (5 hojas) de los datos operativos cubiertos por
  `construirBackupCompleto`, más envío/prueba de envío a Telegram. La hoja de destaraje
  del Excel se llama literalmente "Báscula" (ver §14.3.4).
- **Historial:** exportación a CSV de la tabla actualmente cargada/filtrada en pantalla
  (sujeta al límite de 200 registros y al filtro de módulo de 4 opciones descritos arriba).
- **Importar Datos:** no exporta; sí genera y permite descargar la plantilla Excel vacía
  (`generarPlantilla`, 9 hojas + Instrucciones) para que el admin la llene.
- Roles, Usuarios, Config y Gestión de Datos no tienen exportaciones propias.

### 14.8 Errores comunes y qué hacer

| Situación | Causa | Solución |
|---|---|---|
| Un usuario recién creado no ve ningún módulo al iniciar sesión, aunque se le asignó un rol con permisos | Ver Nota técnica abajo: el usuario nuevo no tiene `permisosResueltos` hasta que el rol asignado se edite (guarde) al menos una vez | Editar y volver a guardar el rol asignado a ese usuario (sin necesidad de cambiar nada) para forzar la sincronización |
| No se puede desactivar un rol | El rol tiene usuarios activos asignados | Reasignar o desactivar primero a esos usuarios, listados por el propio sistema |
| El botón "Reemplazar todo" no borra los datos de una hoja distinta a Destaraje o Pagos | Solo esas 2 hojas respetan ese modo; el resto siempre agrega | Usar Gestión de Datos para borrar esa hoja/módulo antes de reimportar, si se necesita reemplazo real |
| Aparecen pagos marcados "ambiguo" tras resincronizar pagos huérfanos | Hay más de una CxP candidata para ese pago y el sistema no resuelve automáticamente casos ambiguos | Revisar manualmente cada caso y vincularlo a mano |
| El nombre de un rol no se puede guardar | Ya existe un rol con ese nombre | Elegir un nombre distinto |
| El borrado de "todos los módulos" no se habilita aunque se escribió CONFIRMAR | Falta marcar el checkbox adicional exigido solo para ese alcance | Marcar el checkbox además de escribir CONFIRMAR |

**Nota técnica:** al crear un usuario nuevo (`crearUsuarioNuevo`, `js/admin-usuarios.js`)
o al reasignarle el rol a un usuario existente (`construirPayloadUsuario`), el sistema
escribe únicamente `{username, email, authUid, rolId, active}` o `{rolId, active}` —
en ningún caso escribe `permisosResueltos`. Como `resolverPermisosUsuario` (`js/auth.js`)
confía en `permisosResueltos` si existe, y solo cae al cálculo legacy si el usuario no
tiene ese campo en absoluto, un usuario nuevo (o reasignado) queda, en la práctica, sin
`permisosResueltos` y sin `permissions` legacy — por lo que al iniciar sesión se resuelve
con todos los módulos en `'ninguno'`, sin importar el rol que se le haya asignado, hasta
que ese rol se edite y guarde al menos una vez (única ruta de código que llena
`permisosResueltos` para ese usuario). Se señala aquí como hallazgo de código, no como
propuesta de rediseño de `firestore.rules` ni de la lógica de permisos.

---

## 15. PWA / Offline

### 15.1 Propósito y alcance

EVE Control funciona como una Progressive Web App (PWA) instalable, con capacidad de
operar (parcialmente) sin conexión a internet. El soporte descansa en tres piezas:
`manifest.json` (metadatos de instalación), `service-worker.js` (precache de la aplicación
y estrategia de caché en las peticiones de red) y `js/offline.js` (cola de operaciones
pendientes en IndexedDB, indicador de estado de conexión y sincronización al recuperar
conectividad).

### 15.2 Quién lo usa

Todos los usuarios de la aplicación se benefician de esta capa de forma transparente —
no es una subpestaña ni requiere un permiso propio; opera por debajo de todos los módulos.

### 15.3 Flujo de uso paso a paso

1. Al cargar la aplicación por primera vez con conexión, el navegador instala el
   `service-worker.js` y precachea el "app shell" (`APP_SHELL`, una lista de 30 recursos
   estáticos: HTML, CSS, íconos y scripts) bajo la caché versionada `eve-control-v3-r12`.
2. En cargas posteriores, el service worker sirve primero desde caché ("cache-first") y,
   si el recurso no estaba cacheado, lo pide a la red y lo guarda en caché para la próxima
   vez. Solo intercepta peticiones GET.
3. Si una petición de navegación (por ejemplo, recargar la página) falla por falta de
   conexión, el service worker devuelve el `index.html` cacheado como respaldo.
4. Mientras el usuario navega, `js/offline.js` escucha los eventos `online`/`offline` del
   navegador y actualiza un indicador visual de 4 estados de conexión
   (`actualizarEstadoConexion`).
5. `js/offline.js` mantiene además una copia local (IndexedDB, base `EVEControlOffline`)
   de un snapshot de 15 colecciones operativas (`cargarCacheDatos`/`guardarCacheDatos`):
   destaraje, ventas_legacy, ventas, pagos, ministraciones, control_produccion, comisiones,
   precios, cuentas_por_pagar, auditorias, auditoria_fotos, composiciones, inventario,
   proveedores, config. Esta copia permite que ciertas pantallas sigan mostrando datos
   aunque no haya conexión.
6. Si el usuario intenta **guardar** un registro nuevo (`window.guardarDato`) sin
   conexión, la operación se encola en IndexedDB (`cola_pendiente`, vía
   `encolarOperacion`) en vez de perderse, y se muestra en un panel de "operaciones
   pendientes" (`crearPanelPendientes`/`actualizarPanelPendientes`).
7. Si el usuario intenta **actualizar** (`window.actualizarDato`) o **eliminar**
   (`window.eliminarDato`) un registro sin conexión, el sistema **no** encola la
   operación — muestra de inmediato un error ("Sin conexión. Vuelve a intentarlo cuando
   tengas internet.") y no permite continuar. Este comportamiento está señalado en el
   propio código como decisión deliberada, no como una limitación pendiente de resolver.
8. Al recuperar la conexión, `sincronizarCola()` procesa automáticamente las operaciones
   de guardado que quedaron pendientes en IndexedDB y las envía a Firestore.

### 15.4 Reglas de negocio y validaciones clave

- Solo las operaciones de **creación** (`guardarDato`) son offline-capable. Las de
  **actualización** y **eliminación** requieren conexión activa; si no la hay, fallan de
  inmediato con un mensaje de error, sin encolarse.
- El snapshot local de IndexedDB cubre 15 colecciones, un conjunto más amplio que las 5
  cubiertas por el Backup de Admin (§14.3.4) — no incluye `roles` ni `users`, ya que el
  propio inicio de sesión requiere conectividad.
- La caché del service worker está versionada (`eve-control-v3-r12`); cambiar esa
  constante fuerza a los navegadores a descartar la caché anterior e instalar la nueva en
  la siguiente carga.
- El service worker solo actúa sobre peticiones GET; las peticiones a Firestore/Firebase
  (que usan sus propios protocolos, no HTTP GET estándar interceptable de forma útil) no
  pasan por esta capa de caché.

### 15.5 Datos que produce/consume

- **IndexedDB `EVEControlOffline`:** almacén `cola_pendiente` (operaciones de guardado
  encoladas mientras no hay conexión) y almacén `cache_datos` (snapshot de las 15
  colecciones listadas arriba).
- **Cache Storage del navegador:** la caché `eve-control-v3-r12` con los 30 recursos del
  `APP_SHELL` más cualquier recurso adicional cacheado en tiempo de ejecución tras su
  primera carga exitosa.
- No produce ni consume documentos de Firestore directamente — actúa como intermediario
  entre la UI y las funciones `guardarDato`/`actualizarDato`/`eliminarDato` que sí
  escriben en Firestore.

### 15.6 Interacción con otros módulos

- **→ Todos los módulos que usan `guardarDato`:** cualquier alta de registro se vuelve
  offline-capable de forma transparente gracias al monkey-patch de `js/offline.js`.
- **→ Todos los módulos que usan `actualizarDato`/`eliminarDato`:** quedan sujetos al
  bloqueo inmediato sin conexión descrito arriba.
- **← Ninguno:** esta capa no depende de datos de negocio de ningún módulo específico;
  es transversal.

### 15.7 Reportes/exportaciones relacionados

No genera reportes ni exportaciones propias.

### 15.8 Errores comunes y qué hacer

| Situación | Causa | Solución |
|---|---|---|
| "Sin conexión. Vuelve a intentarlo cuando tengas internet." al editar o eliminar un registro | `actualizarDato`/`eliminarDato` no son offline-capable por diseño | Esperar a recuperar conexión y repetir la acción |
| Una operación de guardado hecha sin conexión no aparece de inmediato en Firestore | Quedó encolada en IndexedDB (`cola_pendiente`) a la espera de conexión | Verificar el panel de "operaciones pendientes"; se sincroniza sola al recuperar internet |
| La aplicación muestra una versión vieja de la interfaz tras una actualización | El service worker sigue sirviendo la caché anterior hasta que el navegador detecta la nueva versión del `CACHE_NAME` | Recargar forzando refresco (o esperar a que el navegador active el nuevo service worker) |
| Una pantalla no carga datos estando sin conexión, aunque otras sí | Esa colección no forma parte del snapshot de 15 colecciones cacheadas en IndexedDB | Confirmar si la colección en cuestión está en la lista soportada; si no lo está, esa pantalla requiere conexión |

**Nota técnica:** la lista `APP_SHELL` de `service-worker.js` (precache al instalar)
incluye solo 20 de los 27 archivos `js/*.js` que `index.html` realmente carga —
faltan `js/permisos.js`, `js/ventas.js`, `js/rendimientos.js`, `js/inventario.js`,
`js/dashboard.js`, `js/admin-roles.js` y `js/historial.js`. En la práctica, el manejador
de `fetch` del propio service worker cachea en tiempo de ejecución cualquier recurso que
se pida y no esté aún en caché, por lo que estos 7 archivos terminan cacheados de todos
modos después de la primera carga exitosa con conexión — pero la primera instalación
(precache) queda incompleta respecto a la lista real de scripts de la aplicación. Se
señala como hallazgo de código, no como propuesta de cambio.

---

## 16. Mapa de Interacciones

Tabla consolidada de todas las relaciones entre módulos descritas en las secciones
"Interacción con otros módulos" de los 15 capítulos anteriores. Agrupada por módulo
origen. Dashboard y Trazabilidad no aparecen como origen: ambos son vistas de consulta
terminales que no disparan escrituras hacia otros módulos.

| Módulo origen | Módulo destino | Qué dato fluye | Qué lo dispara |
|---|---|---|---|
| Destaraje | CxP | Nuevo ticket con proveedor, material, kg netos y precio vigente aplicado → crea la cuenta por pagar | Guardar un registro de Destaraje |
| Destaraje | Control Producción | Kg netos disponibles como material de entrada (input) para un proceso | Selección del ticket de Destaraje como input al iniciar un proceso |
| Destaraje | Inventario | Entrada de material recibido (kg netos) en la etapa "Recepción" | Guardar un registro de Destaraje |
| Destaraje | Auditoría OCR | Ticket detectado/creado sirve como referencia para conciliar contra fotos de báscula auditadas | Ejecutar auditoría OCR sobre tickets de un rango de fechas |
| Destaraje | CxP | Corrección del Kg de un registro: recalcula `kg`, montos, `total`, `saldo` y `estado` de la CxP del mismo ticket con precio y comisión congelados (guarda `kgAnterior` y `motivoAjusteKg`); se bloquea si la cuenta tiene abonos activos o saldo a favor aplicado | Editar el Kg de un registro de Destaraje con CxP existente |
| CxP | Destaraje | Nuevo Kg de la cuenta → actualiza el Kg del registro de Báscula del mismo ticket y proveedor (mismo lote de escritura); Inventario y Control Producción lo leen de ahí sin cambios, y los procesos ya guardados no se modifican | Botón "Editar kg" en CxP |
| Precios | Destaraje | Precio vigente por material/proveedor (con ajustes por proveedor aplicados) usado para calcular el precio efectivo del ticket | Guardar un registro de Destaraje (lookup del precio vigente a la fecha) |
| Precios | CxP | Precio efectivo congelado en el ticket al momento de crearlo (no se recalcula retroactivamente si Precios cambia después) | Guardar un registro de Destaraje |
| CxP | Pagos | Cuentas pendientes/parciales disponibles para aplicar abonos | Registrar un pago/abono contra una o varias cuentas |
| CxP | Comisiones | Kg y precio efectivo de tickets con comisión aplicable, usados para calcular comisiones del comprador | Cierre/consulta de periodo de comisiones |
| CxP | Reportes | Datos de cuentas, abonos y abonos revertidos para los reportes de CxP | Generar/exportar un reporte de CxP |
| Pagos | CxP | Abono aplicado actualiza `pagado`, `saldo` y `estado` de la cuenta | Registrar un pago/abono |
| Pagos | Reportes | Historial de abonos (activos y revertidos) para reportes de pagos | Generar/exportar un reporte de Pagos |
| Control Producción | Inventario | Kg de salida (outputs) entran a Inventario en la etapa correspondiente; los kg de entrada (inputs) se descuentan de la etapa de origen | Guardar un registro de Control Producción |
| Control Producción | Rendimientos/Subproductos | Registro de proceso usado para comparar rendimiento real (kg output/kg input) contra la composición vigente del material | Guardar un registro de Control Producción |
| Control Producción | Trazabilidad | Encadenamiento de tickets de Destaraje → procesos → subproductos, consultable como cadena completa | Consulta de trazabilidad de un ticket u output |
| Control Producción | Ventas | Subproductos de salida (outputs) disponibles como origen para una venta | Guardar un registro de Control Producción |
| Rendimientos/Subproductos | Control Producción | Composición vigente (porcentajes esperados por subproducto/merma) usada para validar/alertar sobre el rendimiento real registrado | Guardar un registro de Control Producción con material de entrada que tiene composición vigente |
| Inventario | Ventas | Existencia disponible por material/etapa como origen de una venta | Registrar una venta |
| Inventario | Reportes | Snapshot calculado (cantidad calculada, ajustes, cantidad real) por material/etapa | Generar/exportar un reporte de Inventario |
| Ventas | Inventario | Kg vendidos descuentan la existencia de la etapa "Vendido" (o equivalente) del material de origen | Registrar una venta |
| Ventas | Reportes | Datos de ventas (cliente, material, kg, precio) para reportes de Ventas | Generar/exportar un reporte de Ventas |
| Reportes | (consulta transversal) | Lee y consolida datos ya escritos por Destaraje, CxP, Pagos, Control Producción, Inventario, Ventas, Comisiones | Generar/exportar cualquier reporte |
| Auditoría OCR | Destaraje | Discrepancias detectadas entre foto de báscula (OCR) y ticket registrado, para corrección manual | Ejecutar auditoría OCR y revisar sus resultados |
| Comisiones | Reportes | Comisiones calculadas por comprador/periodo para su reporte correspondiente | Generar/exportar un reporte de Comisiones |
| Admin (Roles y Permisos) | Todos los módulos | Nivel de permiso (`ninguno`/`lectura`/`escritura`) y permisos extra (`ventas_precios`, `cxp_reportes`) por usuario, que habilitan o bloquean acciones en cada módulo | Guardar cambios de rol o de permisos de un usuario |
| Admin (Importar) | Precios, Destaraje, Pagos, Inventario, Control Producción, Rendimientos (Composiciones), Ventas | Carga masiva de datos desde la plantilla Excel hacia las colecciones correspondientes de cada módulo | Confirmar la importación de la plantilla |
| Admin (Importar) | CxP | Saldos iniciales de Cuentas por Pagar (registros `aprobacion.tipo === 'saldo_inicial'`), escritos directamente en `cuentas_por_pagar` | Confirmar la importación de la hoja SaldosIniciales |
| Admin (Backup) | (todos los módulos, lectura) | Exportación de respaldo de las colecciones de Firestore | Ejecutar un backup manual |
| Admin (Config) | Precios, CxP | Parámetros globales (p. ej. comisión por kg por defecto) usados como valores base al calcular precios/comisiones | Guardar cambios de configuración |
| PWA/Offline | Destaraje, Pagos | Cola de operaciones pendientes sincronizadas contra Firestore al recuperar conexión | Recuperar conectividad con operaciones en cola |

---

## 17. Flujo de efectivo

Módulo nuevo desde octubre de 2026 (pestaña **Flujo de efectivo**, grupo Finanzas; código en
`js/flujo.js`). Muestra lo que realmente entró y salió de caja, con un saldo acumulado desde el
**1 de septiembre de 2026** (`FLUJO_FECHA_INICIO`). Reemplaza a la sub-pestaña "Flujo de Efectivo
Histórico" del Dashboard, que se retiró (ver §10.3).

### 17.1 Qué entra en el flujo

| Tipo | Origen | Importe | Notas |
|---|---|---|---|
| Entrada | Cobros (colección `cobros`) no revertidos con fecha ≥ 2026-09-01 | `pagado × subtotal / total` de su cuenta por cobrar (`window.cobroSinIva`, §8.9) | Concepto "Cobro", con cliente y folio de la venta. Entra siempre sin IVA, sin ningún aviso. El **anticipo de cliente** (`origen: 'anticipo'`) cuenta completo |
| Salida | Pagos (colección `pagos`) no revertidos con fecha ≥ 2026-09-01 | `pagado − iva` | El **anticipo** (`origen: 'anticipo'`) cuenta completo. Los abonos de CxP ya generan su espejo en `pagos`, por eso el módulo **no** lee `cuentas_por_pagar` (contaría doble) |
| Salida | Gastos con fecha ≥ 2026-09-01 | `montoBase` (respaldo: `total`, luego `monto`) | No suma el `iva` de gastos históricos. Un gasto con tipo **Financiamiento (deuda)** cuenta en el flujo de financiamiento (§17.9) |
| Entrada o Salida (según el tipo) | Movimientos manuales (colección `flujo_movimientos`) | `importe` | Para lo que no pasa por Cobros, Pagos ni Gastos. Los tipos disponibles y su rubro están en §17.9 |

Los movimientos se ordenan por fecha y, dentro del mismo día, por `fechaRegistro`. El saldo de
cada fila es el acumulado desde el 1 de septiembre **aunque la vista esté filtrada** (por eso en
"Hoy" el saldo no empieza en cero). La interfaz no muestra ninguna columna ni KPI de IVA.

> **Nota — sin IVA y sin avisos.** Los cobros entran sin IVA con la regla de §8.9 (pagado × subtotal / total de la cuenta por cobrar) y los pagos como `pagado − iva`. El flujo ya no muestra banner de "septiembre puede estar incompleto" ni la alerta de cobro con IVA en filas, TXT, PDF, CSV o vista para captura.

**Anticipos a proveedor (aviso de doble conteo).** Un anticipo es dinero que ya salió de caja y
queda como saldo a favor del proveedor. Se registra solo en `pagos` con `origen: 'anticipo'` (por
su monto completo, sin restar IVA) en estos casos, y por eso **ya aparece solo en el flujo**:
- el excedente de un recibo pagado en Recibos de Pago (Pagos);
- el **sobrante de un pago general en CxP** (incluido el pago a un proveedor sin cuentas
  pendientes, donde todo el monto es sobrante). Antes de esta corrección (octubre de 2026)
  este camino guardaba el saldo a favor sin crear el documento en `pagos`, así que los
  sobrantes anteriores no figuran en Pagos ni en el flujo.

Lo que se aplica después de ese saldo a favor a una cuenta nueva ("Saldo a favor aplicado
automáticamente") **no** genera un pago ni vuelve a contar: el dinero ya se contó cuando se
entregó el anticipo. Por eso **no se debe capturar un anticipo de CxP o de Pagos como movimiento
manual**: se contaría dos veces. Un movimiento manual de tipo anticipo solo es para dinero
entregado fuera del sistema (sin pago en CxP ni en Recibos de Pago); el formulario lo recuerda
con un aviso fijo. Si el anticipo se revierte (desde el abono o desde la tabla de saldo a favor
de CxP), su documento en `pagos` se marca revertido y sale del flujo.

### 17.2 Quién lo usa

Permiso tri-estado propio `flujo` (Admin → Roles → "Flujo de efectivo"). Con lectura se ve la
tabla y se exporta; con escritura (`puedeEscribir('flujo')`) además se capturan, editan y
eliminan movimientos manuales. Los roles existentes no lo traen: queda en `ninguno` hasta
asignarlo desde Admin → Roles. El módulo lee también Cobros (permiso `cxc`), Pagos (`pagos`) y
Gastos (`gastos`); si el rol no puede leer alguno, un aviso indica que el flujo se ve incompleto.

### 17.3 Flujo de uso paso a paso

1. Las sub-pestañas **Hoy / Esta Semana / Este Mes / Todos** filtran por fecha. Solo "Todos"
   muestra la barra de filtros: Desde, Hasta, texto (cliente, proveedor o concepto, sin
   distinguir acentos ni mayúsculas) y tipo (Entrada o Salida).
2. Arriba aparecen seis indicadores: **Entradas**, **Salidas**, **Neto del periodo**,
   **Flujo operativo**, **Flujo de financiamiento** y **Acumulado al cierre**. El neto del periodo
   es igual al flujo operativo más el de financiamiento (§17.9). **El acumulado al cierre** es la suma
   de entradas menos salidas de **todos** los movimientos (incluido el saldo inicial) **desde el
   01/09/2026 (`FLUJO_FECHA_INICIO`) hasta la fecha final del periodo mostrado, inclusive**: en
   Hoy es hoy; en Esta Semana, el domingo; en Este Mes y Últimos 30 días, hoy; en Todos, la fecha
   "Hasta" (sin "Hasta", todo el flujo). Si el periodo termina antes del 01/09/2026 vale $0.00. No
   cambia con el filtro de texto ni de tipo y ya **no existe "Saldo actual"** (el acumulado a hoy sin
   importar el periodo): para octubre, por ejemplo, muestra cómo cerró octubre, igual que el
   acumulado al cierre del Reporte mensual del Dashboard Ejecutivo. Lo calcula una sola función,
   `calcularAcumuladoAlCierre` (`js/flujo.js`), con la lista completa de movimientos.
3. La tabla tiene las columnas Fecha, Concepto, Cliente / Proveedor, Folio, Rubro, Entrada,
   Salida y Saldo.
4. Con escritura, el formulario **Movimiento manual** pide fecha, tipo (hay que elegirlo: no
   viene preseleccionado), concepto, cliente o proveedor, folio, importe y notas. Solo los movimientos manuales tienen botones Editar y
   Eliminar; un cobro, pago o gasto se corrige en su propio módulo.
5. **Exportar TXT / PDF / CSV** y **Vista para captura** respetan la sub-pestaña y los filtros
   activos. No hay envío a Telegram.

### 17.4 Reglas de negocio y validaciones clave

- Fecha obligatoria, con formato AAAA-MM-DD y del 2026-09-01 en adelante (antes no entraría al
  flujo y el movimiento quedaría invisible).
- Importe mayor a 0 y un tipo de movimiento válido (los de §17.9; los tipos anteriores Entrada, Salida,
  Aportación de socio y Retiro de socio también se leen).
- Los importes se redondean a centavos para que el saldo acumulado no arrastre diferencias.
- Editar y eliminar un movimiento manual quedan en el Historial (`EVE_HISTORIAL`) con valor
  anterior, valor nuevo y motivo; el alta no se registra, igual que en Gastos.

### 17.5 Datos que produce/consume

- **Colección `flujo_movimientos`:** `fecha`, `tipo` (uno de los tipos de §17.9), `concepto`,
  `contraparte`, `folio`, `importe`, `notas`, `creadoPor`, `fechaRegistro`.
- Consume: `window.EVE.cobros`, `.registrosPagos`, `.gastos` y `.flujoMovimientos` (esta última
  es la única que el módulo escribe).
- Reglas de Firestore: `flujo_movimientos` usa el patrón de Cobros pero con el permiso `flujo`
  (lectura con `puedeLeer('flujo')`, escritura con `puedeEscribir('flujo')`). **Publicadas el
  08/10/2026.**

### 17.6 Interacción con otros módulos

- **← Cobros / CxC:** cada cobro vigente es una entrada.
- **← Pagos / CxP:** cada pago vigente es una salida (sin IVA).
- **← Gastos:** cada gasto es una salida por su monto base.
- **→ Dashboard:** ninguno; el Dashboard ya no tiene vista de flujo de efectivo.

### 17.7 Reportes/exportaciones relacionados

- **TXT** (`Reporte_Flujo_<periodo>_<fecha>.txt`), **PDF** y **CSV** de la vista activa, con el
  formato de las exportaciones de Ventas: encabezado con periodo, totales de entradas, salidas
  y neto, el acumulado al cierre y el listado de movimientos. El CSV agrega al final las filas TOTAL
  ENTRADAS, TOTAL SALIDAS, NETO DEL PERIODO, FLUJO OPERATIVO, FLUJO DE FINANCIAMIENTO y SALDO
  ACUMULADO AL CIERRE y una columna Rubro. El TXT, el PDF y la vista para captura rotulan el valor
  "ACUMULADO AL CIERRE" / "Acumulado al cierre" (antes "SALDO FINAL"), con la misma función que la
  pantalla. El TXT y el
  PDF también traen el flujo operativo, el de financiamiento y el rubro de cada movimiento. Ninguna exportación tiene columna de IVA.
- **Vista para captura** (`window.VistaCaptura`) con los indicadores y la tabla del periodo;
  con más de 60 movimientos solo muestra los indicadores.

### 17.8 Errores comunes y qué hacer

| Mensaje | Causa | Solución |
|---|---|---|
| "La fecha es obligatoria" / "La fecha debe tener el formato AAAA-MM-DD" | Fecha vacía o mal escrita en el movimiento manual | Captura una fecha válida |
| "La fecha debe ser 01/09/2026 o posterior…" | El movimiento manual es anterior al inicio del flujo | Usa una fecha desde el 1 de septiembre de 2026 |
| "El importe debe ser un número mayor a 0" | Importe vacío, 0 o negativo | Captura un importe mayor a 0; la dirección (entrada o salida) la da el tipo |
| "Tu rol no puede leer: Cobros (CxC), Pagos…" (aviso en pantalla) | El rol no tiene lectura en alguno de los módulos fuente | Pide a Admin que agregue lectura de ese módulo al rol |
| El flujo muestra una salida de más tras capturar un anticipo | El anticipo se capturó como movimiento manual, pero ya se había registrado desde CxP o desde Recibos de Pago (se cuenta dos veces) | Elimina el movimiento manual duplicado (queda en el Historial) |
| Aviso "El sobrante de $X quedó como saldo a favor, pero no se pudo registrar en Pagos" al hacer un pago general en CxP | El pago y el saldo a favor se guardaron, pero falló la escritura del anticipo en `pagos` (permisos o conexión) | Avisa a un administrador: hasta que ese anticipo exista en `pagos` no aparece en Pagos ni en el flujo. No lo captures como movimiento manual sin confirmar antes que no se creó |
| El movimiento manual no se guarda y sale un error de permisos | El rol no tiene escritura en `flujo` | Asigna escritura en `flujo` al rol desde Admin → Roles (las reglas ya están publicadas) |

### 17.9 Rubros: operativo, financiamiento y saldo inicial

Cada movimiento del flujo pertenece a un **rubro** (columna Rubro de la tabla y del CSV):

| Rubro | Qué entra |
|---|---|
| **Saldo inicial** | El tipo manual *Saldo inicial* |
| **Financiamiento** | Los tipos manuales *Aportación o préstamo*, *Disposición de crédito* y *Retiro o devolución a socio*, y los gastos con tipo **Financiamiento (deuda)** |
| **Operación** | Todo lo demás: cobros, pagos a proveedores, anticipos, gastos con tipo Operación (o sin tipo), *Anticipo de cliente*, *Otra entrada* y *Otra salida* |

**Tipos de movimiento manual**

- Entradas: *Saldo inicial*, *Aportación o préstamo*, *Disposición de crédito*, *Anticipo de cliente*, *Otra entrada*.
- Salidas: *Anticipo a proveedor*, *Retiro o devolución a socio*, *Otra salida*.
- Entre cajas: *Traspaso entre cajas* (rubro **Traspaso**, desde el 18/12/2026). No es entrada ni salida: no cambia entradas, salidas, neto ni saldo; pide dirección (Bancos a Efectivo o Efectivo a Bancos) en lugar de forma de pago. Ver §18.7.
- Las **aportaciones y los préstamos de socios** se capturan con el mismo tipo, *Aportación o préstamo*; el
  **concepto** indica cuál de los dos es (por ejemplo, "PRESTAMO MM").
- El **pago de deuda** (capital o intereses) no se captura en el flujo: se registra en Gastos con el tipo
  **Financiamiento (deuda)** y de ahí entra solo al flujo de financiamiento (ver §8.9, Tipo de gasto).
- *Anticipo a proveedor* es solo para dinero entregado fuera del sistema; los anticipos de CxP y de Pagos ya
  aparecen solos (ver §17.1).
- Los movimientos guardados antes de estos tipos se leen igual que su equivalente y no se modificaron:
  *Entrada* = *Otra entrada*, *Salida* = *Otra salida*, *Aportación de socio* = *Aportación o préstamo* y
  *Retiro de socio* = *Retiro o devolución a socio*. Si un movimiento anterior debe cambiar de rubro (por ejemplo, un
  préstamo capturado como *Entrada*, que cuenta como operación), edítalo y elige el tipo correcto.

**Cómo se suman los indicadores**

- **Entradas**, **Salidas** y **Neto del periodo** *no* incluyen el saldo inicial: este solo aporta al **Acumulado
  al cierre** (el acumulado desde el 1 de septiembre hasta el fin del periodo).
- **Flujo operativo** = entradas menos salidas de los movimientos de rubro Operación.
- **Flujo de financiamiento** = entradas menos salidas de los movimientos de rubro Financiamiento.
- **Neto del periodo = Flujo operativo + Flujo de financiamiento.**

---

**Manual de Operación — EVE Control: completo y cerrado.** Cubre los 15 módulos
funcionales de la aplicación y el Mapa de Interacciones consolidado entre ellos,
basado en el código fuente vigente al 2026-09-12. El capítulo 17 (Flujo de efectivo) se agregó
en octubre de 2026 y no figura en el Mapa de Interacciones del capítulo 16; sus relaciones están
en §17.6.

---

## 18. Pagos a proveedores y anticipos

*Agregado el 2026-12-17. Explica en palabras sencillas cómo se ve hoy el dinero que se entrega a los proveedores.*

### 18.1 Las cuatro palabras que se usan en todos lados

En pantallas, PDF y reportes se usan siempre las mismas cuatro palabras:

- **Dinero entregado**: todo lo que salió de caja en un pago. Siempre es **Pago tickets + Quedó de anticipo**.
- **Pago tickets**: la parte del dinero que pagó tickets que el proveedor ya entregó.
- **Quedó de anticipo**: la parte que sobró y queda como adelanto. El proveedor la "surte" después con material.
- **Uso de anticipo (sin dinero nuevo)**: cuando llega un ticket nuevo y se paga con el anticipo que el proveedor ya tenía. No sale dinero de caja, así que **nunca suma** a Dinero entregado.

Todas las cifras salen de un solo lugar (el motor de anticipos, `js/anticipos-proveedor.js`). Si dos pantallas muestran el mismo periodo, dan exactamente lo mismo, al centavo.

### 18.2 Recibos de pago

Cada pago a un proveedor deja un **recibo de pago** con su firma (efectivo o cheque) o su referencia y comprobante (transferencia).

- **Desde Pagos** (Recibos Pendientes → Ejecutar pago): igual que antes.
- **Desde CxP** (Registrar Pago, pago general o a un ticket): al guardar el pago se abre la ventana **Recibo del pago**. Muestra cuánto fue Dinero entregado, Pago tickets y Quedó de anticipo. Pide la firma, o la referencia si fue transferencia. Al guardar, se crea el recibo y se descarga su PDF. Si se cierra sin guardar, el pago sí queda registrado y aparece en el listado como "(pago general CxP)", pero sin firma.
- Desde ahora cada recibo guarda también su **Dinero entregado**. En los recibos viejos se calcula igual: Pago tickets + Quedó de anticipo.

**Listado Recibos de Pago** (Compras): columnas Fecha, Proveedor, Dinero entregado, Pago tickets, Quedó de anticipo y Tipo. Los usos de anticipo aparecen en gris y no suman. El selector de periodo arranca en **Esta semana** (lunes a domingo). Abajo vienen los totales del periodo.

### 18.3 PDF del recibo

Desde el 01/12/2026 el PDF del recibo empieza con un recuadro grande, **DINERO ENTREGADO HOY**. Debajo trae Pago tickets y Quedó de anticipo. Luego viene el bloque **ANTICIPO DEL PROVEEDOR**:

- cuánto traía antes;
- el anticipo de hoy;
- el anticipo pendiente por surtir.

Al final van la tabla de tickets y la firma o el comprobante. Los recibos anteriores al 01/12/2026 conservan su formato.

### 18.4 Tarjeta del proveedor en CxP

Sobre "Pagos por día" hay un resumen con **Quedó de anticipo**, **Uso de anticipo (sin dinero nuevo)** y **Anticipo pendiente por surtir**. Dentro de "Pagos por día":

- los anticipos aparecen como filas "Quedó de anticipo";
- la forma de pago de un día pagado con anticipo dice "Uso de anticipo (sin dinero nuevo)";
- al ver los tickets, cada uno dice si fue "Pago tickets" o "Uso de anticipo".

### 18.5 Flujo de efectivo agrupado por recibo

En Flujo de efectivo, todos los movimientos de un recibo (sus tickets y su anticipo) salen en **una sola línea**, "Pago a proveedor - PROVEEDOR (Recibo)". El botón **Ver desglose** muestra cada ticket y el anticipo. La línea queda en el lugar de su último movimiento y lleva exactamente su saldo, así que el saldo del día no cambia. Si se ordena la tabla por una columna, el desglose se queda pegado a su recibo.

El Flujo sigue **sin IVA**: si un ticket del recibo llevaba IVA, la línea del Flujo es menor que el Dinero entregado por ese IVA.

### 18.6 Estado de cuenta sencillo del proveedor (CxP)

Es un estado de cuenta para enseñarle o mandarle al proveedor. El botón **Estado de cuenta sencillo** está arriba en la tarjeta de cada proveedor, junto a Ver Detalle y Registrar Pago, en todas las pestañas. El estado de cuenta de siempre no cambió.

- Se elige el proveedor y el periodo: Esta semana (por defecto), Semana pasada, Este mes, Mes pasado o Personalizado.
- Arriba dice cómo estábamos al inicio, con todo el historial hasta el día anterior.
- La tabla tiene las columnas **Fecha, Ticket, Material, Importe y Cómo vamos**, en orden de fecha:
  - **Ticket entregado**: número de ticket, material e importe completo del ticket.
  - **Dinero**: sin ticket; en Material dice **Te pagamos** o **Te adelantamos**, con el Dinero entregado.
- Los usos de anticipo no aparecen, porque no hubo dinero nuevo.
- **Te debemos** sale en verde y **Nos debes** en rojo. Nunca salen las palabras saldo a favor, aplicado, liquidado ni abono, ni signos negativos.
- El recuadro final va siempre en este orden:
  - **ENTREGASTE**: un renglón por material y precio por kg, de mayor a menor importe (por ejemplo, `5,680 kg MIXTO a $8.00 .... $45,440.00`). Si un material tuvo dos precios en el periodo, salen dos renglones. Después, **Total entregado (N kg)**.
  - **Más lo que te debíamos** o **Menos lo que nos debías**, según cómo se empezó el periodo. Si se empezó a mano, este renglón no sale.
  - **Menos lo que te pagamos**, aunque sea $0.00.
  - El resultado en grande: **HOY TE DEBEMOS** o **HOY NOS DEBES**. Si hay movimientos después del periodo, dice "AL dd/mm/aaaa".
- El precio por kg es el del ticket. Si un ticket no tiene precio guardado, se calcula como importe entre kg y la pantalla lo avisa.
- **Cuadre**: el saldo final tiene que ser igual a lo que el proveedor tiene por cobrar en CxP menos su anticipo vigente, y la suma del recuadro tiene que dar ese saldo al centavo. Si algo no cuadra, sale una alerta roja con la diferencia y **no se puede exportar** hasta corregirlo.
- **Exportar PDF**: una hoja con logo, letra grande y línea de **Firma de conformidad**. La casilla "Agregar hoja con detalle de tickets" agrega una segunda hoja.
- **Copiar texto para WhatsApp**: el mismo contenido del recuadro final (proveedor, periodo, ENTREGASTE por material, total, saldo inicial, lo que te pagamos y el resultado), listo para pegar.

### 18.7 ¿Dónde está el dinero? (Finanzas)

Es una pestaña de Finanzas, para quien tiene permiso de Flujo. Desde diciembre de 2026 responde, para el periodo elegido (Esta semana por defecto, de lunes a domingo), **con cuánto dinero se empezó, cuánto se cobró, cuánto se pagó de material y de gastos, y cuánto dinero hay al cierre en efectivo y en bancos**. Todas las cifras van sin IVA y sin registros revertidos.

- **Renglones grandes**, en este orden y cada uno con **Ver detalle**:
  - **Dinero al inicio del periodo** (al dd/mm/aaaa del día anterior al inicio): el acumulado del Flujo de efectivo desde el 01/09/2026 hasta ese día, con el saldo inicial manual y todos los movimientos, separado en efectivo y bancos. Si el periodo empieza antes del 01/09/2026 vale 0. Un «Saldo inicial» capturado dentro del periodo también se suma aquí.
  - **+ Se cobró** (Dinero recibido de clientes): un renglón por cobro (los cobros con el mismo `grupoPagoId` van juntos), con fecha, cliente, forma de pago e importe.
  - **− Se pagó material** (Dinero entregado a proveedores): por proveedor, **Dinero entregado = Pago tickets + Quedó de anticipo**, separado en efectivo y bancos. **Uso de anticipo (sin dinero nuevo)** se muestra solo como dato y no suma, porque ese dinero se contó cuando se entregó el anticipo. En el mismo detalle sigue el reporte de anticipos (Anticipos al inicio + Dinero entregado − Pago tickets − Uso de anticipo = Anticipos al final, comprobación con Flujo y anticipos vivos por proveedor).
  - **− Se pagaron gastos**: fecha, concepto, beneficiario, forma de pago e importe.
  - **± Otros movimientos** (sale si mueve dinero en alguna caja o tiene algo que listar): los movimientos capturados a mano en Flujo de efectivo en el periodo, sin el saldo inicial. Los **traspasos entre cajas** del periodo van aquí: mueven el importe entre efectivo y bancos (el total del renglón no cambia) y se listan como «Traspaso entre cajas (informativo)» con su dirección.
  - **= Dinero disponible al dd/mm/aaaa** (día de cierre) = Dinero al inicio + Se cobró − Se pagó material − Se pagaron gastos ± Otros movimientos. Se calcula por separado para **efectivo** y para **bancos**, y los dos montos aparecen debajo. Su Ver detalle es la tabla de todos los renglones (incluido el inicio) en efectivo, bancos y total.
- **Resultado del periodo** (texto chico, debajo de efectivo y bancos) = Se cobró − Se pagó material − Se pagaron gastos ± Otros movimientos: lo que el periodo sumó o restó, sin el dinero con que se empezó.
- **Efectivo o bancos en negativo:** aparece la nota «Posible retiro o depósito entre caja y banco no registrado.» (por ejemplo, se depositó efectivo al banco y no se capturó).
- **Bancos o efectivo (regla de cajas, decisión del 18/12/2026):** Bancos es **solo el dinero que entra o sale de la cuenta de la empresa**. Hoy solo ENVASES PLASTICOS transfiere a la cuenta de la empresa; los demás clientes pagan a cuentas de terceros (socios), que desde su cuenta pagan a proveedores, y eso para la empresa es efectivo. La regla (`EVE_FORMAS_PAGO.clasificarCaja` en `js/config.js`, también expuesta como `EVE_ANTICIPOS.clasificarCaja`; sin distinguir mayúsculas ni acentos), en este orden:
  1. Si la forma dice **terceros** → **efectivo** (va primero, porque «Transferencia terceros» también empieza con «transf»).
  2. **Transferencia empresa**, exactamente **Transferencia** (dato viejo sin migrar) o una forma que contiene **SPEI** → **bancos**.
  3. Cualquier otra (Efectivo, Cheque, Depósito, Otro, «transf», «Transferencia bancaria»…), vacía o sin campo → **efectivo**.
  - Cobros: la forma de pago que se captura en CxC. Un cobro agrupado («Cobro - CLIENTE» en el Flujo) hereda la forma de sus cobros; si sus cobros tienen formas distintas, el importe se reparte entre efectivo y bancos según cada cobro.
  - Pagos a proveedores: `pagos.formaPago` y, si está vacío, la forma del recibo de pago (mismo `grupoPagoId`). Al ejecutar un recibo pendiente en Pagos, la forma elegida en ese momento se guarda en cada pago y en el recibo final; la que se eligió al generar el recibo en CxP solo precarga el selector.
  - Gastos: el campo nuevo **Forma de pago** del formulario de Gastos.
  - Movimientos manuales de Flujo: desde diciembre de 2026 el alta y la edición tienen **Forma de pago** (mismas opciones que Gastos, Efectivo por defecto). Se guarda en el movimiento, queda en el historial de cambios y aparece en la Vista para captura del Flujo. Los movimientos viejos sin forma cuentan en efectivo (no se migraron).
  - **Traspaso entre cajas** (tipo de movimiento manual del Flujo, grupo «Entre cajas»): se captura con **dirección** (Bancos a Efectivo o Efectivo a Bancos), fecha, importe y concepto; no lleva forma de pago. No cambia entradas, salidas, neto ni saldo acumulado del Flujo: aparece en la lista en cursiva, con rubro **Traspaso**, el importe en el concepto y sin entrada ni salida (el filtro Tipo tiene «Traspaso entre cajas»). En ¿Dónde está el dinero? solo pasa el importe de una caja a la otra: si su fecha es anterior al periodo ajusta el Dinero al inicio; si cae en el periodo, va en Otros movimientos como informativo. Sirve para registrar un retiro del banco para pagar en efectivo, o un depósito de efectivo al banco.
  - **Ojo con los cheques:** un cobro capturado como Cheque cuenta en efectivo con esta regla, aunque el cheque se deposite en el banco.
- **Comprobación con el Flujo de efectivo:** el Dinero disponible debe ser igual al **acumulado del Flujo de efectivo al cierre del periodo** (el mismo «Acumulado al cierre» de la pantalla de Flujo; salen de los mismos movimientos). Si cuadra dice «Coincide con el acumulado del Flujo de efectivo al dd/mm/aaaa»; si no, se avisa en rojo con la diferencia.
- **Exportar PDF** y **Exportar TXT**, con la misma estructura: los renglones (empezando por el dinero al inicio) con efectivo, bancos y total, el resultado del periodo, la nota, la comprobación y el detalle de cada renglón. El PDF termina con los anticipos vivos.

**Formas de pago (desde el 18/12/2026):** todos los selectores usan el mismo catálogo (`EVE_FORMAS_PAGO.FORMAS_PAGO` en `js/config.js`): **Efectivo** (por defecto), **Transferencia empresa**, **Transferencia terceros**, **Cheque**, **Depósito** y **Otro**. Están en CxC (registrar cobro y anticipo de cliente), CxP (Generar Recibo y Registrar pago), Pagos (pago manual y ejecutar recibo pendiente), Gastos (alta y edición) y movimientos manuales del Flujo (alta y edición). Se guarda la etiqueta tal cual (`formaPago`, o `referencia` en cobros). Las vistas, el PDF de los recibos de pago, la lista de Recibos de pago y la Vista para captura muestran el texto nuevo; los valores viejos («Transferencia», «transferencia», «efectivo», «cheque») se siguen mostrando legibles. Al editar un registro con un valor viejo, el selector lo conserva como «Transferencia (anterior)» para no cambiarlo sin querer. Cualquier transferencia (empresa, terceros o la vieja) pide referencia y comprobante en lugar de firma.

**Migración de formas de pago (18/12/2026):** `tools/diag/migrar_formas_pago_2026-12.js` (fuera de git, como los demás diagnósticos) corrige los datos anteriores al 18/12/2026, no revertidos: (a) cobros con «Transferencia» de ENVASES PLASTICOS → «Transferencia empresa»; (b) los demás cobros con «Transferencia» → «Transferencia terceros»; (c) pagos de tickets y anticipos sin forma propia cuyo recibo de pago dice «transferencia» → `pagos.formaPago` = «Transferencia terceros» (los `recibos_pago` no se editan). Cada cambio guarda el valor anterior (`referenciaAnterior` / `formaPagoAnterior`) y deja un registro en `historial_cambios` con el motivo «Migracion formas de pago 18/12/2026». Por defecto corre en simulación y no escribe nada; solo escribe con `--aplicar` (antes guarda un respaldo en `chat/`). Imprime la lista de cambios, cuántos por grupo y el Dinero al inicio al 13/12/2026 en efectivo y bancos (el total debe seguir en 988,899.64). Es idempotente: la segunda corrida no cambia nada.

### 18.8 El mismo reporte en el Dashboard Ejecutivo

El Dashboard Ejecutivo de socios tiene la pestaña **Dónde está el dinero** con el mismo reporte (con la misma regla de cajas y los traspasos entre cajas: el renglón Otros movimientos aparece aunque un traspaso deje su total en 0). Usa los mismos archivos de EVE Control (no copias): el motor de anticipos (`anticipos-proveedor.js`) y, desde diciembre de 2026, también `utils.js`, `cobros-agrupados.js` y `flujo.js`, para armar los mismos movimientos del Flujo. Por eso las cifras (dinero al inicio, cobrado, material, gastos, otros, resultado del periodo y disponible en efectivo y bancos) y la comprobación contra el acumulado del Flujo son idénticas para el mismo periodo, en el mismo orden. Arriba van los renglones con su detalle y debajo el reporte de anticipos. Tiene su propio selector de periodo. El interruptor de socios no le aplica.

---

## Anexo — Saldo a favor de clientes: base de datos y funciones (colección `clientes`)

Desde noviembre de 2026 existe la base del saldo a favor de clientes. Replica el saldo a favor de proveedores de CxP (`proveedores.saldoAFavor[]`). La base se completa en las secciones siguientes: sobrante de cobros como anticipo y reversión conjunta (abajo). La tarjeta en CxC (sección siguiente) ya está; la aplicación automática a ventas nuevas se describe en la última sección.

- **Dónde se guarda:** un documento por cliente en la colección `clientes`, con id igual al nombre normalizado igual que Ventas al guardar el cliente (recortar espacios y pasar a mayúsculas; `window.normalizarCliente`). Campos: `nombre`, `saldoAFavor[]` y `ultimaActualizacion`.
- **Movimiento:** `{revertido, monto, fecha, motivo, grupoPagoId}`. Un anticipo es un monto positivo y una aplicación a una cuenta es un monto negativo. El saldo es la suma de los movimientos no revertidos (`EVE_CXP.totalSaldoAFavor`).
- **Carga:** `window.EVE.clientes` se carga junto con CxC (permiso de lectura `cxc`), se limpia al cerrar sesión y fusiona en memoria los documentos duplicados del mismo cliente (`window.fusionarClientesDuplicados`, sin escribir en Firestore). Si la lectura falla por permisos, se muestra un aviso en pantalla una sola vez (antes de esto, el saldo se vería en cero sin explicación).
- **Funciones** (`js/saldo-clientes.js`, `window.EVE_SALDO_CLIENTES`): `guardarSaldoAFavorCliente`, `revertirMovimientoSaldoAFavorClienteSiExiste`, `validarAnticipoClienteNoConsumido`, `aplicarSaldoAFavorACuentasCliente`, `totalSaldoAFavorCliente`, `saldoAFavorDisponibleCliente` y `claveCliente`. Escribir, revertir, validar y aplicar leen el documento fresco de Firestore (dentro de una transacción en las escrituras), no la memoria, porque hay varias sesiones a la vez. Requieren conexión.
- **Anticipo consumido:** un anticipo ya aplicado a otra cuenta no se puede revertir; el mensaje es el mismo de CxP: «Este anticipo ya fue aplicado a otra cuenta. Revierte primero ese abono y vuelve a intentar.».
- **Aplicar a cuentas:** escribe, en una transacción, un abono «Saldo a favor aplicado» por cuenta y un movimiento negativo con el mismo `grupoPagoId`. No crea documento en `cobros`, porque el efectivo ya se contó con el anticipo.
- **Historial de cambios:** cada alta, aplicación y reversión queda registrada (colección `clientes`, acciones Alta, Aplicación y Reversión).
- **Regla de Firestore:** el bloque `match /clientes/{docId}` (lectura `cxc`, escritura `cxc`) está en `firestore.rules` y se publica a mano. Hasta publicarlo, la lectura falla con el aviso descrito arriba. Pruebas del Playground en `matriz-pruebas-firestore-rules.md`.

### Sobrante de cobros como anticipo de cliente y reversión conjunta

Igual que en CxP (pago con sobrante → anticipo), el sobrante de un cobro **no se pierde**: queda como anticipo, que son dos registros con el mismo `grupoPagoId`: un documento en `cobros` (`origen: 'anticipo'`, sin `cxcId`, sin IVA) y un movimiento positivo en `clientes/{CLIENTE}.saldoAFavor`. Aplicar después ese saldo a una venta **no crea cobro**, porque el efectivo ya se contó con el anticipo.

- **Cobro por folio** (`registrarCobroFactura`): ya no rechaza el exceso. Cobra hasta el saldo de la factura (cada partida topada a su saldo) y el excedente se guarda como anticipo **dentro de la misma transacción**: o se guarda todo, o no se guarda nada. Caso V-2026-053 (debía 38,304 y pagó 40,000): cobro de 38,304 y anticipo de 1,696 con motivo «Sobrante de cobro folio V-2026-053». En el modal, el aviso en rojo pasó a un aviso informativo con el monto del sobrante y Guardar queda habilitado.
- **Cobro general** (`registrarCobroGeneral`): reparte lo adeudado (más antiguo primero) y, ya escritos los abonos, registra el anticipo. Si eso falla **no se revierte nada**: se muestra un aviso para registrarlo a mano (como en CxP). Un cliente sin cuentas pendientes ya no se rechaza: todo el monto va a saldo a favor.
- **Confirmación:** siempre que haya sobrante (por folio, general o cliente sin deuda) se pide confirmar con el nombre del cliente y el monto que se registrará como saldo a favor. Sin confirmar no se guarda nada. Aviso final: «El sobrante de $X quedó registrado como saldo a favor de CLIENTE».
- **Reversión conjunta:** al revertir un abono desde CxC se valida primero que el anticipo no se haya aplicado; si ya se aplicó se bloquea con «Este anticipo ya fue aplicado a otra cuenta. Revierte primero ese abono y vuelve a intentar.» sin modificar nada. Si no, se revierten el abono, el cobro, el documento anticipo y el movimiento de clientes. Revertir un abono de «Saldo a favor aplicado» devuelve el saldo solo.
- **Lista de Cobros:** los anticipos tienen botón **Revertir** (mismas validaciones, pide motivo). **Eliminar** un cobro vinculado a una CxC o a un saldo a favor activo se bloquea: hay que revertir.
- **Flujo de efectivo:** el anticipo entra como entrada con el concepto «Anticipo cliente» (el efectivo real entra completo); la aplicación posterior no crea cobro, así que no se cuenta dos veces. Un anticipo revertido no cuenta. Sin anticipos, las cifras son las mismas de antes.
- **Dashboard:** no tiene indicador «Cobrado» ni cuadratura; solo la Posición de IVA lee `cobros.iva`, y el anticipo trae IVA 0, así que no cambia nada.

### Saldo a favor en la pantalla de CxC (tarjeta Por Cliente)

La vista **Por Cliente** muestra el saldo a favor igual que **Por Proveedor** en CxP:

- **Chip verde** «✅ CLIENTE — Saldo a favor: $X (se aplicará a la próxima venta)» cuando el saldo es mayor a $0.01.
- **Ver / Ocultar Movimientos (n)**: despliega la tabla de movimientos (fecha, monto, motivo, estado). Está **colapsada por defecto**. Cada anticipo activo tiene el botón **Revertir** (pide motivo): valida que el anticipo no se haya aplicado, revierte su movimiento en `clientes` y marca revertido el documento anticipo en `cobros`. Si ya se aplicó, se bloquea con «Este anticipo ya fue aplicado a otra cuenta. Revierte primero ese abono y vuelve a intentar.».
- **Aplicar saldo a favor**: abre un modal con las CxC pendientes del cliente (más antiguas primero) con el reparto sugerido; se puede elegir cuentas y montos. Escribe, con lectura fresca de Firestore, un abono «Saldo a favor aplicado» por cuenta y un movimiento negativo con el mismo `grupoPagoId`. No crea cobro. Si el saldo cambió desde otra sesión, el modal avisa y no escribe nada.
- **Historial colapsable**: cuando el saldo ya se consumió (chip y botones ya no aparecen), el historial sigue dentro de **Ver Detalle** como «Historial de movimientos de saldo a favor (n)», cerrado por defecto.
- **Clientes sin deuda**: la lista Por Cliente (pestaña Todos) incluye también a los clientes con saldo a favor mayor a $0.01 aunque su saldo pendiente sea 0, o aunque no tengan ninguna CxC, con su tarjeta y el botón **Registrar Pago**. Un pago a un cliente sin deuda se registra íntegro como saldo a favor (con confirmación).
- **Encabezado del módulo**: junto a «Total por Cobrar General» aparece «Saldo a favor de clientes: $X». Es solo informativo: **no se resta** de Total por Cobrar General.
- **Permisos**: sin escritura en CxC se pueden ver chip, movimientos e historial, pero no hay **Aplicar saldo a favor**, **Revertir** ni **Registrar Pago**.

### Aplicación automática del saldo a favor en ventas nuevas

Igual que CxP aplica el saldo a favor del proveedor a la siguiente cuenta, al registrar una **venta nueva** (`generarCxCDesdeVenta`) se aplica solo el saldo a favor del cliente:

- Se aplica **línea por línea** (en el orden de la venta): cada CxC recibe un abono «Saldo a favor aplicado automáticamente» (registrado por «Sistema») por el menor entre el saldo disponible y lo que debe esa línea, con `pagado`, `saldo` y `estado` ya calculados. Por cada línea se agrega un movimiento **negativo** en `clientes.saldoAFavor` con el mismo `grupoPagoId` que su abono. El saldo es un fondo común: no importa de qué anticipo salió.
- Es **una sola transacción por venta** con lectura fresca del documento del cliente: se crean las CxC y se escriben los movimientos, o no se escribe nada. Si el saldo cambió desde otra sesión, se aplica lo que realmente hay. Cada aplicación queda en el historial de cambios.
- **No crea cobro**: el efectivo ya se contó con el anticipo. Por eso Flujo de efectivo no cuenta la aplicación como entrada.
- **Si la aplicación falla** la venta y sus CxC se crean igual, sin aplicar, y se muestra un aviso para usar «Aplicar saldo a favor» en Por Cliente. Nunca queda la venta a medias. Sin saldo en memoria, o sin conexión, se crean normales (sin abrir transacción).
- **Editar o eliminar la venta:** los abonos de saldo a favor cuentan como abonos activos y bloquean ambas acciones, con el mensaje de revertir primero ese abono (Por Cliente → Ver Detalle). Al revertirlo el saldo vuelve solo y la venta vuelve a poder editarse. La validación de edición ahora se hace **antes** de modificar la venta (antes, con abonos, la venta quedaba modificada y su CxC sin regenerar).
- **Cuadratura:** cobros + saldo de CxC = ventas + saldo a favor pendiente. Con un anticipo sin aplicar la diferencia es el saldo a favor; al aplicarse, vuelve a cuadrar sin él. El Dashboard no muestra cuadratura, así que no hay línea que agregar.

### Registrar anticipo de cliente (botón del encabezado de CxC) — OCULTO por bandera

> **Estado actual: el botón está oculto.** Ya no se usa porque el sobrante de los cobros pasa solo a saldo a favor. No se eliminó: está apagado con la bandera `window.MOSTRAR_BOTON_ANTICIPO_CLIENTE = false` en `js/config.js` (mismo criterio que `MINISTRACIONES_ACTIVAS` en Pagos). **Para volver a mostrarlo:** cambia esa bandera a `true`, sube en uno el número de `CACHE_NAME` en `service-worker.js` y publica. Con la bandera en `false` el botón y su formulario no se renderizan; la lógica de anticipos (que usa el sobrante de los cobros), las tarjetas con saldo a favor, «Aplicar saldo a favor», «Ver Movimientos» y las reversiones siguen igual.

Con la bandera en `true`, para capturar saldo a favor de un cliente que **no tiene tarjeta** en Por Cliente (sin deuda y sin saldo a favor), o para registrar un anticipo a un cliente **con** deuda sin que se reparta contra sus cuentas, CxC tiene el botón **Registrar anticipo de cliente** arriba de las pestañas Por Cliente y Todos. Solo se ve con permiso de escritura en CxC.

- **Formulario (solo con la bandera en `true`):** cliente (sugerencias con los nombres de Ventas y de las cuentas por cobrar, normalizados igual que el resto; se puede escribir un cliente nuevo), monto mayor a 0, fecha, referencia (Efectivo, Transferencia o Cheque, como el cobro general) y nota (opcional).
- **Siempre va completo a saldo a favor**, aunque el cliente tenga cuentas pendientes: no se reparte nada contra sus CxC. Para usarlo contra una venta, se aplica después con «Aplicar saldo a favor» en su tarjeta, o solo en la siguiente venta nueva.
- **Qué se guarda:** el mismo anticipo que el sobrante de un cobro: un documento en `cobros` (`origen: 'anticipo'`, sin `cxcId`, IVA 0, con la referencia y la nota) y un movimiento positivo en `clientes/{CLIENTE}.saldoAFavor` con el mismo `grupoPagoId` (motivo «Anticipo de cliente: nota»). Comparte la misma función con el sobrante de cobros.
- **Confirmación:** antes de guardar se pide confirmar con el nombre del cliente y el monto. Si se cancela no se guarda nada y el formulario sigue abierto.
- **Después de guardar:** la pantalla pasa a Por Cliente → Todos y el cliente aparece con su tarjeta (chip verde, Ver Movimientos, Aplicar saldo a favor y Registrar Pago) aunque no tenga deuda. La línea «Saldo a favor de clientes» del encabezado se actualiza.
- **Flujo de efectivo:** entra como entrada «Anticipo cliente». No lo captures también como movimiento manual «Anticipo de cliente» en Flujo: se contaría dos veces.
- **Revertir:** igual que cualquier anticipo: botón Revertir en Ver Movimientos o en la lista de Cobros. Se bloquea si el saldo ya se aplicó a una venta (revierte primero esa aplicación). Revertir marca el anticipo y su movimiento; no borra nada.

### Cliente en las listas de CxC → Todos y de Cobros → Todos

Antes, la pestaña **Todos** de CxC no mostraba el cliente, y un cliente liquidado ya no tiene tarjeta en Por Cliente: no había cómo ubicar una CxC vieja (por ejemplo V-2026-045 de CHINOS QUERETARO) para revertir su abono.

- **Columna Cliente** en la tabla de CxC → Todos, justo después de Folio, ordenable como las demás. La tabla del detalle dentro de Por Cliente no la lleva (ahí el cliente ya es la tarjeta).
- **Filtros Cliente y Folio**, visibles en **todas** las subpestañas (Hoy, Esta Semana, Este Mes y Personalizado) y combinables. Buscan por contenido, sin distinguir mayúsculas ni espacios de los lados («chinos» encuentra CHINOS QUERETARO). El campo Cliente sugiere los clientes conocidos (ventas, cuentas por cobrar y clientes con saldo a favor, normalizados igual que el resto). Se conservan al cambiar de subpestaña.
- **Fechas, Material y Estado** siguen solo en Personalizado.
- **Para encontrar una CxC vieja:** entra a Todos → Personalizado, deja Desde y Hasta vacíos y elige el cliente: se ven todas sus CxC, de cualquier fecha, y desde ahí se abren sus abonos para revertirlos. En Hoy, Esta Semana y Este Mes el filtro actúa dentro de ese periodo.
- **Exportar CSV** en Todos exporta ahora lo mismo que se ve (periodo, cliente, folio y filtros de Personalizado); antes, en Hoy y en Personalizado exportaba todas las cuentas. El detalle ya traía la columna Cliente. La Vista para captura de Todos (Personalizado con fechas) usa el mismo filtro.
- **Cobros → Todos:** la columna Cliente y el filtro por cliente ya existían (junto a folio, fechas y material); se agregaron las sugerencias de clientes al campo, sin duplicarlo.

### Revertir directo desde la lista de Cobros

En Cobros, un cobro ligado a una cuenta por cobrar (o a un saldo a favor) no se puede eliminar. Ahora esa fila trae el botón **Revertir** en lugar de **Eliminar** (todas las pestañas; solo con escritura en CxC). Un cobro sin vínculo conserva **Eliminar**; los anticipos conservan su **Revertir**.

- **Es el mismo flujo que Revertir en el detalle de abonos de CxC** (`revertirAbonoCxC`): pide el motivo (obligatorio; vacío o cancelar no hace nada), valida que el anticipo del grupo no se haya aplicado y, si ya se aplicó, bloquea con «Este anticipo ya fue aplicado a otra cuenta. Revierte primero ese abono…» sin cambiar nada.
- **Qué revierte exactamente:** el abono de **esa** cuenta (pasa a abonos revertidos y la CxC recupera su saldo), el cobro de esa cuenta, y —si el pago tuvo sobrante— el cobro anticipo y el movimiento de saldo a favor del mismo pago. Los cobros del mismo pago que van a **otras** cuentas no se tocan: hay que revertirlos uno por uno. El aviso del motivo lo dice según el caso (menciona el sobrante y cuántos cobros más incluye el pago).
- **Cobros antiguos:** si el cobro no trae los datos para localizar su abono (anterior a la corrección de reversión), se muestra un mensaje claro para revertirlo desde CxC (Todos → buscar cliente o folio → abonos → Revertir).
- **Después de revertir:** el cobro desaparece de la lista de Cobros (los revertidos no se listan) y se actualizan el conteo y los datos en memoria. CxC, Por Cliente, el saldo a favor y Flujo de efectivo se ven al día al volver a entrar a cada módulo, sin recargar la página.

### Descuento posterior en una venta con cobro ya registrado (CxC)

Cuando ya se cobró una venta y después se acuerda un descuento (merma, calidad, ajuste de precio), se captura como **descuento**, no como cobro.

- **Aplicar:** CxC → Por Cliente → Ver Detalle → botón **Aplicar descuento** en la fila de la partida. Pide monto, partida (material de la venta), motivo (obligatorio) y fecha (hoy por defecto). El monto debe ser mayor a 0 y no exceder el saldo pendiente de la venta. Requiere permiso de escritura en CxC y en Ventas.
- **Qué hace:** guarda el descuento en `ventas/{id}.descuentos[]` y baja el saldo de la CxC (saldo = total − descuentos no revertidos − cobros). Si el saldo llega a 0 la CxC queda **liquidada**. No cambia el precio unitario ni los kg de la venta.
- **No es un cobro:** no crea registros en Cobros ni movimientos en **Flujo de efectivo**; el flujo no cambia.
- **Ventas netas:** los reportes de Ventas, el módulo Ventas y el Dashboard Ejecutivo restan los descuentos no revertidos en el **mes de la fecha de la venta** (no el de la fecha del descuento) y en la partida indicada. Ejemplo: V-2026-045 (CHINOS QUERETARO, 21/10/2026), descuento de 4,906.00 a PET VERDE → la partida baja a 60,598.00 en octubre y el saldo de la CxC queda en 0.
- **Revertir:** en el mismo detalle, la lista de descuentos trae el botón **Revertir** (pide motivo). Marca `revertido = true`, no borra: el saldo, el estado y las ventas netas vuelven a su valor anterior.
- **Con descuentos vigentes** no se puede editar las líneas de la venta ni eliminarla: revierte primero los descuentos.

### Aviso de doble conteo del anticipo de cliente en Flujo de efectivo

El formulario de **Movimiento manual** de Flujo ya avisaba (aviso amarillo, siempre visible) que los anticipos a proveedor hechos desde CxP o Pagos entran solos al flujo. Ahora, al elegir el tipo **Anticipo de cliente**, aparece además un aviso del lado de los clientes:

- Cuando un cobro trae **sobrante**, ese sobrante pasa solo a saldo a favor del cliente y ya entra solo al flujo como **Anticipo cliente**; capturarlo también como movimiento manual lo contaría dos veces. El tipo manual «Anticipo de cliente» es solo para dinero recibido fuera del sistema (sin cobro ni anticipo en CxC).
- Es **solo informativo**: no bloquea el guardado y no cambia ninguna cifra ni fórmula del flujo. El aviso se oculta al cambiar de tipo y al guardar.

### Saldo a favor en el estado de cuenta del cliente (Reportes → CxC)

El estado de cuenta del cliente (vista previa, TXT, PDF, CSV y mensaje de Telegram) muestra ahora el saldo a favor que vive en `clientes/{CLIENTE}.saldoAFavor[]`:

- **Sección «Saldo a favor»:** debajo del saldo pendiente aparece «SALDO A FAVOR: $X» (el disponible actual) y, al final del reporte, «MOVIMIENTOS DE SALDO A FAVOR» con fecha, concepto y monto de los movimientos **no revertidos** (anticipo en positivo, aplicación en negativo). Es el saldo vigente: no depende del periodo elegido.
- **El saldo pendiente de CxC no cambia ni se resta.** Si el cliente tiene deuda y saldo a favor a la vez, se agrega una línea «SALDO PENDIENTE MENOS SALDO A FAVOR (informativo)», solo para orientar.
- **Cliente sin movimientos** (o con todos revertidos): la sección no aparece y el reporte queda idéntico al de antes (verificado texto contra texto con el código anterior).
- **CSV:** el CSV de ventas no cambia; si hay movimientos se baja además `CxC_SaldoAFavor_CLIENTE_fecha.csv` con los movimientos y el disponible al final. **Telegram:** agrega «Saldo a favor: $X» solo si existe.
- **Permisos:** el informe de CxC solo existe con lectura de CxC y `clientes` se carga con ese mismo permiso. Si la lectura de `clientes` falla por permisos, el estado de cuenta se genera igual, sin la sección y con la nota «no se pudo leer el saldo a favor del cliente».

### Vista «Últimos 30 días»

Las barras de periodo que tenían **Hoy, Esta Semana y Este Mes** ahora traen, justo después de Este Mes, la pestaña **Últimos 30 días**:

- **Definición:** de hoy menos 29 días hasta hoy, ambos incluidos (30 días corridos), con la misma fecha de hoy (zona horaria de México) que usan Hoy, Esta Semana y Este Mes. Se calcula en un solo lugar (`obtenerInicioUltimos30Dias` en `js/utils.js`); el rango y el título del periodo para las exportaciones salen de `obtenerRangoYEtiqueta` (`js/reportes.js`).
- **Módulos con la pestaña:** Báscula (Destaraje), Control de Producción, Cobros, Pagos, Ventas, Gastos, Flujo de efectivo, CxC (Por Cliente y Todos), CxP (Por Proveedor) y Reportes. Se comporta como Este Mes en cada uno: misma tabla o tarjetas, mismas estadísticas del encabezado y mismos TXT, PDF y CSV; el título del periodo dice «ÚLTIMOS 30 DÍAS: dd/mm/aaaa al dd/mm/aaaa» y los archivos llevan «ULTIMOS_30_DIAS».
- **Diferencia con Este Mes:** Este Mes no tiene tope superior (incluye registros con fecha posterior a hoy); Últimos 30 días sí lo tiene (no incluye fechas futuras).
- **Flujo de efectivo:** el saldo de cada movimiento sigue siendo el acumulado desde el 1 de septiembre, igual que en Este Mes; la vista solo cambia qué movimientos se listan.
- **No se tocó:** la pestaña por defecto (Hoy) ni la que se recuerda al volver; la barra de **Todos** de CxP, que solo tiene Esta Semana, Este Mes y Todos (sin Hoy).
