# YMS Actual — Sistema productivo del cliente

> **Documento ejecutivo de descripción del sistema YMS que opera HOY en producción.**
>
> **Fecha:** 13 de mayo de 2026.
> **Audiencia:** stakeholders, equipo de propuesta, equipo de desarrollo del YMS nuevo.
> **Fuente:** [`MAPEO-YMS-ACTUAL.txt`](./MAPEO-YMS-ACTUAL.txt) — mapeo realizado in situ con el responsable operativo de Hg Transportaciones.
> **Propósito:** documentar el alcance funcional, las limitaciones y las áreas de mejora del sistema productivo, para sustentar las decisiones del YMS nuevo y servir como baseline de comparación.

---

## Resumen ejecutivo

El cliente opera hoy un **sistema YMS interno** en al menos dos patios (Dulces Nombres y Saltillo, con visibilidad multi-patio). El sistema tiene **tres puntos de operación**: garita con app móvil, rondín con app móvil para inventario, y oficina con app web para consulta y ajustes. Las mismas personas rotan entre las tres posiciones.

La funcionalidad central existe y se usa, pero presenta tres síntomas dominantes:

1. **Captura abundante de baja calidad.** ~20 campos por arribo, la mayoría como texto libre sin catálogos.
2. **Datos sucios y heterogéneos.** Campos que "no se llenan", campos que siempre tienen el mismo valor por defecto, valores escritos a discreción del personal de patio.
3. **Esfuerzos sin retorno.** Mecánicas que demandan disciplina (escaneo de código de barras) y entregan poco valor real (solo el ID que igual se podría teclear).

El propio cliente identifica **cuatro Quick Wins** explícitos para el sistema sucesor, que están incorporados al alcance del YMS nuevo (ver sección "Comparativa con la propuesta").

---

## Alcance funcional actual

### Componentes del sistema

| Componente | Tecnología | Quién lo usa | Propósito |
|---|---|---|---|
| **App móvil** | PWA / app nativa (no precisado) | Personal en puerta + personal de rondín | Captura de entrada/salida + inventario |
| **App web** | Web | Personal de oficina | Visor de tablas + ajustes puntuales |

### Pantallas identificadas

| Pantalla | App | Función |
|---|---|---|
| Pantalla de arribo | móvil | Captura de entradas y salidas de trailers |
| Inventario básico | móvil | Recorrido de rondín, ubicación de cada caja |
| Visor de entradas | web | Consulta tabular de entradas recientes |
| Visor de salidas | web | Consulta tabular de salidas recientes |
| Visor de inventario | web | Consulta tabular del inventario completo |

> El sistema se usa **multi-patio**: las tablas del visor muestran información de varios patios (al menos Dulces Nombres y Saltillo aparecen en el mapeo).

---

## Capa operativa: quién hace qué

| Posición | Herramienta | Responsabilidad |
|---|---|---|
| **Elemento en puerta** | app móvil | Es quien ingresa la información al sistema (entradas y salidas). |
| **Elemento de rondín** | app móvil | Recorre el patio para mantener el inventario actualizado. |
| **Elemento en oficina** | app web | Ve la información completa y hace ajustes puntuales. |

> **Observación crítica:** "Usualmente son las mismas personas que rotan posición; todos hacen todo, en cierto momento." Esto explica por qué el sistema no separa roles formalmente — la separación es por turno, no por persona.

---

## Pantalla de arribo (entrada/salida) — diccionario de datos

El personal de patio captura los siguientes campos en cada arribo. La lista refleja lo que realmente se llena vs lo que está pero queda vacío:

| # | Campo | Tipo | Valores típicos | Estado real |
|---|---|---|---|---|
| 1 | Tipo de arribo | enum | vacío / cargado / tractor / caja-remolque externo | ✅ Se llena |
| 2 | Empresa | enum | hg / ch / rl / ld | ✅ Se llena |
| 3 | Tipo unidad | enum | propio / externo | ✅ Se llena |
| 4 | Tipo de viaje | enum | local (sin camarote) / carretera (con camarote) / importación / exportación / doméstico | ✅ Se llena |
| 5 | Número de tractor | texto | — | ✅ Se llena |
| 6 | Línea de caja/remolque | texto libre | HG, etc. (comodín "tractor" si no trae caja) | ✅ Se llena |
| 7 | Número de caja/remolque | texto | (si no trae caja le ponen el mismo número del tractor) | ✅ Se llena |
| 8 | Etiqueta de caja/remolque | texto compuesto | concatena "UNID" + número de caja | ✅ Se llena (derivado) |
| 9 | Estatus caja/remolque | texto | "vacío" por defecto | ⚠️ No lo llenan |
| 10 | Contenido remolque | texto libre | — | ✅ Se llena |
| 11 | Estatus tractor | texto | null por defecto | ⚠️ No lo llenan |
| 12 | Ubicación tractor | texto | — | ⚠️ No lo llenan |
| 13 | Ubicación caja/remolque | texto | — | ⚠️ No lo llenan |
| 14 | Operador (= chofer del tractor) | texto | siempre "0" | 🔴 Información del **chofer/conductor del tractor**. Siempre se captura como "0" — el campo existe pero el dato del chofer real nunca se registra. |
| 15 | Licencia | texto | — | ✅ Se llena |
| 16 | Origen | texto libre | — | ✅ Se llena |
| 17 | Tipo | enum | entrada / salida | ✅ Se llena |
| 18 | Sello 1 | texto | — | 🔴 No lo llenan |
| 19 | Sello 2 | texto | — | 🔴 No lo llenan |
| 20 | Sello 3 | texto | — | 🔴 No lo llenan |
| 21 | Observaciones | texto libre | "a dónde van" (el personal de patio pregunta al chofer y transcribe la respuesta) | ✅ Se llena con texto libre |
| 22 | Bool dañado | bool | — | ⚠️ No lo marcan |
| 23 | Descripción de daño | texto libre | — | ⚠️ Sólo si marcaron dañado |

> **Total: ~23 campos por arribo.** De ellos, **~10 quedan sistemáticamente vacíos o con valores basura** (chofer "0", sellos vacíos, ubicaciones de tractor/caja no llenadas, estatus por defecto). El personal de patio realmente trabaja con ~13 campos útiles, todos capturados a mano.
>
> **Nota terminológica:** en este documento la palabra "operador" puede tener dos significados según el contexto:
> - **"Operador" como campo del YMS actual** (campo #14): se refiere al **chofer/conductor del tractor** que llega al patio. Se captura en `0` siempre. **Esta es la acepción del cliente.**
> - **"Operador del sistema" (uso heredado)**: se refiere al **personal de patio** (la persona que captura los datos en la app — puerta, rondín u oficina). En el resto de la documentación del YMS nuevo se usa siempre **"personal de patio"** para evitar confusión con el chofer.

### El documento físico que acompaña al arribo

> **Hallazgo central reportado por el cliente:**
>
> Existe un documento llamado **"carta de instrucciones / hoja de salida"** que el transportista trae consigo. Contiene el **~90% de la información** que el personal de patio captura manualmente. Tiene un **QR escaneable** que expondría esa información si fuera consumido por el sistema.
>
> Hoy ese QR **no se aprovecha**: el personal de patio transcribe a mano los datos del documento al formulario móvil.

---

## Pantalla de inventario básico — diccionario de datos

El personal de patio en rondín captura sólo cuatro campos por caja:

| # | Campo | Valores típicos | Estado real |
|---|---|---|---|
| 1 | Identificación de caja/remolque | número de caja | ✅ Se llena |
| 2 | Ubicación | cajas ventas / cajas nuevas / cajas clientes / patio dulces nombres (comodín) | ⚠️ Casi siempre usan "patio dulces nombres" (el comodín) — no aprovechan las zonas |
| 3 | Contenido | retornable nacional / retornable exportación / cargada / vacía | ⚠️ Siempre usan sólo "cargada" o "vacía" |
| 4 | Identificador de caja/remolque | (parece duplicado del campo 1) | ✅ Se llena |

> El sistema técnicamente soporta zonas (4 valores definidos), pero operativamente el cliente las ignora y todo termina en el comodín "patio dulces nombres". Las **zonas existen en el dato pero no en la operación**.

---

## Mecánica de escaneo de código de barras

El sistema incluye un **escaneo de código de barras** que el personal de patio hace al trailer:

- El código pegado en la caja se ve así: `VRLE5613` (ejemplo).
- Al escanear, el sistema obtiene **únicamente el ID identificador de la caja**.

**Problemas operativos reportados por el cliente con esta mecánica:**

| Problema | Detalle |
|---|---|
| Mucho esfuerzo, poco valor | El escaneo sólo obtiene el código identificador. Tecleando el código se logra lo mismo. |
| No se realiza disciplinadamente | Los códigos de barras **no se colocan en tiempo y forma** en las cajas, así que la mecánica falla en la práctica. |
| Códigos no homologados | No hay nomenclatura estandarizada — cada quien pone el código que quiere. |

**Lo que el personal de patio esperaría:** que el escaneo entregara **más información que el solo ID** — datos completos del trailer y del viaje, no solo un identificador que igual hay que teclear.

---

## Visor web — tablas

### Tabla de entradas (14 columnas)

| Columna | Ejemplo | Observación |
|---|---|---|
| Condición | "corregir filtraciones" | texto libre |
| Daño | "filtraciones" | texto libre |
| Línea | "HG" | texto libre (no es catálogo) |
| Código identificador caja | "VRLE5613" | el del escaneo de barras |
| Núm. caja | "14208" | |
| Folio | "5434355" | el de la hoja de salida |
| Patio | "Patio Saltillo" | indica multi-patio |
| Ubicación | "Patio Saltillo" | suele coincidir con patio (no granular) |
| Tipo de viaje | "carretera" | |
| Contenido | "vacía" | |
| Última acción | "arrival(web)" | tipo de evento |
| Días de estancia | "2" | computado |
| Fecha de entrada | (fecha) | |
| Registro entrada | "Jose Manuel Robles" | quién registró |

### Tabla de salidas (12 columnas)

| Columna | Ejemplo | Observación |
|---|---|---|
| Carrier local | "NO PONER VALOR EN BLANCO" | mensaje literal que aparece — indica que el sistema rechaza vacío y el personal de patio puso ese texto como workaround |
| Línea | "HG" | |
| Código identificador caja | "VRLE5613" | |
| Núm. caja | "14208" | |
| Núm. tractor | "TR-7323" | |
| Folio | "5434355" | |
| Operador | (nombre) | información del **chofer/conductor del tractor** — distinto al campo de arribo donde se captura "0" |
| Compañía transporte | "dexo" | texto libre, no catálogo |
| Contenido | "vacía" | |
| Fecha salida | (fecha) | |
| Registro salida | "Jose Manuel Robles" | |
| Destino | "SISAMEX" | **campo abierto** — escriben lo que quieren |

### Tabla de inventario (mismas columnas que entradas)

Muestra todos los trailers presentes con su ubicación y estatus (cargada, vacía, etc.).

---

## Limitaciones, fallos y áreas problemáticas

### Calidad del dato

| Problema | Evidencia | Impacto |
|---|---|---|
| **Mayoría de campos abiertos** | Línea, contenido, observaciones, destino, compañía transporte son texto libre | Información sucia, no homologada, no relacionable |
| **Campos sistemáticamente vacíos** | Chofer del tractor (campo "Operador") siempre "0", sellos 1/2/3 vacíos, ubicaciones de tractor/caja vacías, estatus tractor null, bool dañado no marcado | Datos no explotables — incluye pérdida de información del chofer (nombre, licencia operativa) |
| **Workarounds explícitos** | "NO PONER VALOR EN BLANCO" como valor de carrier local | Indica validaciones mal diseñadas que se sortean con datos basura |
| **Comodín de zona** | Casi siempre se usa "patio dulces nombres" en lugar de las zonas reales | Granularidad de ubicación inexistente en la práctica |
| **Contenido reducido a vacío/cargada** | El catálogo tiene 4 valores; se usan 2 | Información de retornables nacionales/exportación se pierde |

### Mecánicas de bajo valor

| Mecánica | Por qué es problema |
|---|---|
| **Escaneo de código de barras** | Mucho esfuerzo y disciplina para obtener sólo un ID que igual se podría teclear. Códigos no se colocan en tiempo y forma. Sin nomenclatura homologada. |
| **Captura manual de ~20 campos** | El documento físico ya tiene esa información en su QR; transcribirlo a mano triplica el tiempo. |
| **Inspección de daños** | Existen los campos (`bool dañado`, `descripción de daño`) pero **sin herramienta funcional** que apoye la inspección con foto, checklist o trazabilidad. |

### Roles y operación

| Aspecto | Observación |
|---|---|
| **Sin segregación formal de roles** | Las mismas personas rotan posición. El sistema no distingue puerta / rondín / oficina como roles distintos con permisos diferenciados. |
| **Sin información del chofer del tractor** | El campo "Operador" del YMS actual representa al **chofer/conductor del tractor** y se captura siempre como "0". No queda registro del chofer real que entró/salió del patio. La trazabilidad de **quién capturó** el movimiento (personal de patio) sí existe vía `registro_entrada` / `registro_salida`. |
| **GPS no integrado** | No hay validación cruzada entre captura humana y posición real del trailer. |

### Pantallas existentes pero subutilizadas

| Pantalla / funcionalidad | Situación |
|---|---|
| Escaneo de código de barras | Existe en la app, no se ejecuta disciplinadamente. |
| Zonas dentro del patio | Existen como valores del campo "ubicación", se usan principalmente con el comodín general. |
| Inspección de daños | Campos en BD, sin workflow que los explote. |

---

## Quick wins identificados por el cliente

El propio cliente, durante el mapeo, enumeró cuatro mejoras prioritarias:

| # | Quick win del cliente | Naturaleza |
|---|---|---|
| 1 | **Estandarizar datos con catálogos** | reemplazar texto libre con catálogos cerrados (Carrier, Línea, Destino, Tipo de viaje, Contenido) |
| 2 | **Facilitar sistema de inspección sencillo** | dar herramienta real para registrar daños con foto y checklist |
| 3 | **Reducir datos requeridos para entradas/salidas** | acotar la captura a los campos que realmente se usan |
| 4 | **Facilitar obtención de datos mediante QR de carta de instrucciones / hoja de salida** | aprovechar el QR del documento físico para pre-llenar el formulario |

---

## Comparativa rápida con la propuesta nueva

La propuesta de YMS nuevo (ver [yms-docs/00-vision-general/funcionalidad.md](../00-vision-general/funcionalidad.md)) incorpora directamente los cuatro Quick Wins del cliente más mejoras estructurales:

| Problema del YMS actual | Cómo lo resuelve la propuesta nueva |
|---|---|
| Captura manual de ~20 campos | **Escaneo del QR de hoja de salida** pre-llena ~90% — captura completa en ~30 segundos (ADR-040) |
| Catálogos abiertos / dato sucio | **Catálogos cerrados** administrados por Admin: Carrier, Line, TripType, ContentType, Origin, Destination |
| Sellos vacíos | **`TrailerSeal` como entidad de primera clase** con cadena de custodia, verificación al salir, anomalía `SealMismatch` si no coinciden |
| Inspección de daños sin herramienta | **Inspección rápida 360° obligatoria** (ADR-041): 4 fotos del trailer (frente/atrás/laterales) al registrar entrada y al registrar salida, modelo tipo arrendadoras de autos. Comparación visual lado a lado en yms-web cuando hay reclamación. Reportes complementarios de daños puntuales con foto obligatoria (`TrailerDamaged`, `SealMismatch`, `ManualReport`, incidentes físicos). Retención: **5 años para fotos de daños** (compliance LFPDPPP), 1 año para fotos generales. |
| Chofer del tractor (campo "Operador") siempre "0" | El **chofer** se captura en `ShipmentDocument.DriverName` + `DriverLicense` (ADR-040), pre-llenado por el QR de la hoja de salida — no requiere captura manual repetitiva. Adicionalmente, el **autor del registro en el sistema** queda trazado en `MovementEvent.RegisteredByUserId` y en `AuditLog` inmutable (ADR-039). |
| Zonas existen pero no se usan | **Zona como unidad operativa mínima** con polígono geográfico, validación cruzada por rondín del personal de patio (ADR-038) |
| Escaneo de código de barras sin valor | **Eliminado.** Se sustituye por escaneo de QR de hoja de salida que sí entrega información útil |
| Multi-patio implícito | **Multi-patio nativo** con permisos por yard (`UserYardAccess`, ADR-008) |
| GPS no integrado | **GPS Samsara como mecanismo de confirmación** de los registros del personal de patio (ADR-039) |

---

## Métricas estimadas del estado actual

| Métrica | Valor estimado |
|---|---|
| Campos capturados por arribo | ~23 |
| Campos que realmente se llenan | ~13 (~57%) |
| Campos con valor por defecto / basura | ~10 (~43%) |
| Tiempo de captura manual de un arribo | ~3 minutos (estimado) |
| Tiempo objetivo con QR en la propuesta nueva | ~30-60 segundos |
| Reducción esperada de tiempo de captura | ~70-80% |
| % de campos hoy capturados como texto libre | ~50% |
| % objetivo en la propuesta nueva | ~10% (sólo campos como "observaciones") |

---

## Documentos relacionados

- **[MAPEO-YMS-ACTUAL.txt](./MAPEO-YMS-ACTUAL.txt)** — mapeo crudo capturado in situ (fuente de este documento).
- **[../00-vision-general/funcionalidad.md](../00-vision-general/funcionalidad.md)** — funcionalidad del YMS nuevo que sustituye al actual.
- **[../01-tecnico/architecture-decision-records.md](../01-tecnico/architecture-decision-records.md)** — los ADRs 038, 039, 040 documentan las decisiones que cierran los gaps detectados aquí.

---

*Documento de descripción del YMS productivo — referencia para audit y propuesta.*
