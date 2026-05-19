# YMS — Yard Management System

> **Versión:** 1.5
> **Última actualización:** 13 de mayo de 2026
> **Cambios desde versión anterior:** depuración del alcance tras 8ª validación (ADRs 038-040). El personal de patio es la fuente de verdad de entrada/salida vía QR de hoja de salida; GPS pasa a mecanismo de confirmación; Zone reemplaza a Slot como unidad operativa mínima; multi-patio nativo desde el inicio.

## Sistema de gestión integral de patios de remolques

> Software diseñado para digitalizar la operación completa de uno o varios patios de trailers: desde la entrada hasta la salida, manteniendo en todo momento una representación digital del patio físico **capturada por el personal de patio** y **confirmada por GPS** como segunda señal. La fuente de verdad operativa es siempre el personal del patio.

---

## ¿Para qué sirve?

El YMS reemplaza los métodos manuales de gestión de patio (Excel, pizarrones, captura abierta) con un sistema digital en tiempo real. Permite que cualquier persona autorizada sepa, en cualquier momento, **en qué zona del patio está cada trailer, desde cuándo, quién registró su entrada y todo su histórico de movimientos**. Está diseñado para miembros del personal de patio en campo con celular en la mano, jefes de patio supervisando desde computadora, y personal de caseta controlando entradas y salidas.

Es ideal para uno o varios patios industriales con cientos de trailers que requieren coordinación entre múltiples miembros del personal de patio, integración con flotas equipadas con GPS, y auditoría completa de cada movimiento. La operación multi-patio se soporta de forma nativa: un mismo personal de patio puede tener acceso a uno o varios yards con permisos distintos por yard.

---

## Funcionalidades principales

### Digital twin del patio por zonas

El sistema mantiene una representación digital del patio físico organizado en **zonas** (no en slots individuales). Cada zona tiene un polígono geométrico y un nombre operativo (ej. "Zona Norte", "Refrigerados", "Pasillo Visitantes"). La zona es la unidad operativa mínima: el sistema no asume slots físicos definidos en el piso, ni postes con QR, porque en la operación real del cliente esas marcas no existen.

El layout del patio (zonas + perímetro) puede modificarse cuantas veces sea necesario (agregar zonas, redibujar, expandir áreas) sin perder el histórico previo. Cada cambio queda versionado, permitiendo consultar "cómo estaba dividido el patio el mes pasado" si una auditoría lo requiere.

### Registro de entrada y salida con QR de hoja de salida

Cuando un trailer llega al patio, el personal de patio en garita (modo caseta) o en campo registra su entrada desde la app móvil con dos opciones:

1. **Escaneo del QR de la "carta de instrucciones / hoja de salida"** (preferido): el documento físico que trae el transportista contiene un QR que pre-llena ~90% de los campos (folio, carrier, línea, número de caja, sellos, conductor, tipo de viaje, contenido).
2. **Captura manual con campos mínimos** (fallback): si el documento no tiene QR o está dañado, el personal de patio llena solo los campos críticos (folio, carrier, línea, número de caja, sellos), elegidos desde catálogos cerrados para evitar texto sucio.

En ambos casos, el personal de patio selecciona la **zona** donde quedó (no slot). El registro completo toma típicamente 30-60 segundos.

La salida funciona igual: el personal de patio registra la salida del trailer, opcionalmente escaneando un nuevo QR de hoja de salida; el sistema verifica que los sellos coincidan con los capturados al entrar. Si hay discrepancia, se genera una anomalía.

Para trailers visitantes sin GPS, el flujo es idéntico — el personal de patio es la única fuente de información para esos trailers, y la confirmación de zona se hace exclusivamente en el rondín.

### Inspección rápida 360° con 4 fotos al entrar y al salir

Tras capturar los datos del trailer (vía QR o manual) y antes de confirmar el registro, el sistema pide una **inspección rápida 360°**: 4 fotos obligatorias del trailer (frente, atrás, lateral izquierdo, lateral derecho). Lo mismo se repite al registrar la salida.

Si durante la inspección el personal de patio detecta un daño visible, agrega fotos adicionales con descripción y el sistema crea automáticamente una anomalía con razón "Daño detectado al ingreso" o "al egreso". Las fotos del ingreso y del egreso quedan visibles lado a lado en el detalle del trailer para que el jefe de patio resuelva reclamaciones de transportistas o aseguradoras.

Este patrón resuelve el Quick Win identificado por el cliente actual ("facilitar sistema de inspección sencillo") sin imponer un checklist formal por zonas — sigue el modelo conocido de las arrendadoras de autos (4 fotos al entregar y al recibir). Tiempo adicional al registro: ~30 segundos. Las fotos de daños tienen retención de 5 años por compliance LFPDPPP y soporte ante disputas legales.

### GPS Samsara como mecanismo de confirmación

El sistema se integra con la plataforma Samsara (GPS de flotas) **no para generar eventos sino para confirmarlos**. La fuente de verdad de entradas y salidas es el personal de patio; el GPS reporta tres señales que validan o cuestionan lo capturado manualmente:

1. **Confirmación de entrada al patio:** si el personal de patio registró una entrada y minutos después el GPS reporta "el trailer cruzó el geofence", el sistema marca esa entrada como confirmada por GPS. Si el GPS reporta entrada sin captura manual previa, se genera anomalía (`UnexpectedManualGap`) — alguien dejó entrar al trailer sin registrarlo.
2. **Confirmación de salida del patio:** análogo. Detecta salidas no registradas.
3. **Sugerencia de zona:** cuando el GPS ubica al trailer dentro del patio, lo asigna automáticamente a una zona (señal débil, ±15-30m). El personal de patio valida o corrige esa zona en rondín — ver siguiente sección.

Los trailers sin Samsara (~5%, principalmente visitantes) no producen estas confirmaciones. Su zona se establece directamente por el personal de patio.

### Rondín de confirmación de zonas

El personal de patio, durante su recorrido por el patio, valida que cada trailer esté en la zona que el sistema dice. Por cada trailer en su yard, ve:

- La zona reportada por GPS (señal débil).
- Acciones: **"Confirmar zona"** (la zona GPS es correcta) o **"Corregir zona"** (el trailer está en otra zona — elige la real).

Esto cierra el ciclo: GPS sugiere, personal de patio valida en campo. Para trailers visitantes sin GPS, la confirmación de zona en rondín es obligatoria dentro de un umbral de tiempo (sugerencia 4 horas), o se genera anomalía `VisitorZoneUnconfirmed`.

### Histórico completo y consultable

Cada movimiento queda registrado con timestamp, usuario y contexto. El histórico de cualquier trailer es consultable: cuándo entró, en qué zonas estuvo, cuándo se movió, cuándo salió, quién registró cada acción. Para cualquier disputa ("¿quién movió mi trailer?", "¿desde cuándo está aquí?") hay evidencia objetiva inmediata.

El audit log preserva la información a través de cambios de layout: incluso si una zona se renombra o redimensiona, los movimientos históricos siguen siendo consultables con la geometría vigente al momento del evento.

### Operación multi-usuario en tiempo real

Varios miembros del personal de patio pueden trabajar simultáneamente en el mismo patio sin conflictos. Cuando un integrante del personal de patio registra una entrada o confirma una zona en rondín, los demás ven el cambio al instante en sus dispositivos. El sistema previene registros duplicados: un mismo trailer no puede tener dos registros de entrada activos al mismo tiempo en el mismo yard.

El jefe de patio (Yard Manager) tiene acciones especiales: forzar el cierre de un registro de entrada por error, cambiar la zona de un trailer sin esperar al rondín, y consultar la bitácora de operaciones de cada miembro del personal de patio en su turno.

### Modo offline tolerante

La aplicación móvil sigue funcionando aunque pierda señal celular. Las operaciones críticas (registrar entrada, registrar salida, confirmar zona en rondín) se guardan localmente y se sincronizan automáticamente al recuperar red. Si durante la pérdida de red ocurrieron conflictos (otro usuario hizo algo sobre el mismo trailer), la app muestra opciones claras para resolverlos sin pérdida de datos.

### Detección de anomalías

El sistema detecta automáticamente situaciones que requieren atención: entradas manuales sin confirmación GPS dentro del umbral esperado (`ManualEntryNeedsGpsConfirmation`), zonas pendientes de confirmar en rondín de trailers sin GPS (`VisitorZoneUnconfirmed`), correcciones de zona reportadas por el personal de patio (`OperatorCorrectedGpsZone`, informativa), sellos que no coinciden al salir (`SealMismatch`, severidad High), eventos GPS sin captura manual previa (`UnexpectedManualGap`), trailers olvidados, daños reportados con foto. Cada anomalía tiene un workflow de resolución (investigar, resolver con razón, descartar) que queda auditado.

### Dashboard y KPIs

El jefe de patio tiene un dashboard con vista del patio en tiempo real: ocupación actual por zona, anomalías abiertas, rotación del día, tiempo promedio de estadía, eventos en vivo. Los KPIs son configurables por período (hoy, ayer, esta semana) y permiten profundizar en cada métrica con un click.

Para inventarios físicos ocasionales, hay un "modo verificación" que genera un PDF imprimible con la lista de trailers presentes en cada zona para recorrido y validación manual.

### Vista especializada para caseta

El personal de vigilancia en la caseta de entrada tiene una vista propia adaptada para uso continuo en monitor: trailers aproximándose al patio (detectados por GPS antes de llegar), trailers que acaban de cruzar entrando, trailers que acaban de salir (con alerta si no fueron liberados en sistema), y botón rápido para registrar visitantes a su llegada.

### Integraciones con sistemas del cliente

El sistema publica eventos relevantes (entradas registradas, salidas registradas, confirmaciones GPS, anomalías) a sistemas externos del cliente (TMS, WMS, ERP) vía webhooks firmados. También expone una API de consulta para que sistemas internos del cliente vean el estado del patio. La integración con Samsara es nativa.

---

## Casos de uso típicos del día a día

Para entender mejor cómo se ve el sistema en la operación real, estos son los flujos más comunes que el equipo encontrará durante un día normal de patio.

### Caso 1: llega un trailer con hoja de salida QR

El trailer llega a la puerta del patio. El personal de caseta (o en garita con la PWA) abre la pantalla **"Registrar entrada"**, escanea el QR de la hoja de salida que trae el transportista. El sistema pre-llena ~90% de los campos: folio, carrier, línea, número de caja, sellos, conductor, tipo de viaje, contenido. El personal de patio confirma, selecciona la **zona** del patio donde quedó (o donde le indicará al chofer estacionar), y registra. Tiempo total: ~30 segundos.

Minutos después, el GPS Samsara del trailer reporta "cruzó el geofence" y el sistema marca el registro manual como **confirmado por GPS** sin intervención humana adicional. Si el trailer estaciona en una zona distinta a la indicada, el GPS reportará otra zona — el personal de patio la corregirá en el siguiente rondín.

### Caso 2: llega un trailer visitante sin GPS y sin QR

El personal de patio ve llegar al trailer. No tiene Samsara y la hoja de salida no tiene QR (o no la trae). Abre "Registrar entrada" → "Captura manual", llena los campos mínimos: número de caja, carrier (catálogo), línea (catálogo), sellos. Marca al trailer como `Visitor` y `IsGpsCapable = false`. Selecciona zona. Toma foto opcional.

Como no hay GPS, la confirmación de zona **debe** hacerse en el siguiente rondín del personal de patio. Si no se hace en 4 horas, el sistema genera anomalía `VisitorZoneUnconfirmed` (severidad Low) para recordarlo.

### Caso 3: el personal de patio se equivoca de zona

El personal de patio registró trailer ABC-1234 en "Zona Norte" cuando en realidad estaba en "Zona Sur". Otro miembro del personal de patio o el jefe de patio lo detecta. Hay dos formas de corregirlo:

- **Vía rondín del personal de patio:** en su próximo recorrido, el personal de patio toca "Corregir zona" → "Zona Sur" → confirma. El sistema actualiza la zona actual del trailer y registra el cambio en histórico.
- **Vía Yard Manager:** fuerza el cambio desde web con razón "Corrección de error". Queda en bitácora.

### Caso 4: un trailer "se pierde"

Llega un cliente preguntando por su trailer. El personal de patio toca "Buscar" y escribe las primeras letras del número. El sistema muestra inmediatamente: "ABC-1234, Zona Norte, registrado desde 10:32 por Juan Pérez, último rondín 11:15." El personal de patio acompaña al cliente a la zona, donde encuentra el trailer entre los demás de esa zona.

### Caso 5: GPS reporta inconsistencia de zona

El personal de patio registró hace una hora que un trailer quedó en "Zona Roja". El GPS empieza a reportar posiciones que caen dentro del polígono de "Zona Verde" (al otro lado del patio). El sistema **no genera anomalía automática inmediata** — espera al rondín. Si el personal de patio en rondín confirma "Zona Roja" (el GPS está equivocado, o el dispositivo está descalibrado), no hay anomalía; queda registrado `OperatorCorrectedGpsZone` (informativa). Si en cambio el personal de patio corrige a "Zona Verde", el sistema actualiza la zona y el caso queda cerrado naturalmente.

> **Nota técnica:** la propuesta ya **no usa GPS para asignar zona automáticamente**. GPS sugiere y personal de patio valida. Esto elimina el ruido del GPS comercial (~±15-30m) y respeta la realidad operativa del patio.

### Caso 6: trailer dañado al salir

El personal de patio detecta daño al registrar la salida del trailer. Marca razón "Trailer dañado" en el registro de salida, adjunta foto del daño desde la app y captura los sellos al salir (si difieren de los de entrada, el sistema genera anomalía `SealMismatch` de severidad High). El sistema crea anomalía con foto como evidencia. Queda registrado para reportes a transportista o seguro.

### Caso 7: trailer olvidado en el patio

Un trailer lleva 30 días sin moverse en el patio. El sistema detecta automáticamente la situación y genera una anomalía "Long Dwell" para revisión. El Yard Manager investiga: ¿problema mecánico? ¿conflicto con cliente? ¿olvido administrativo? Toma acción y resuelve con razón documentada.

### Caso 8: cambio de turno

El personal de patio del turno mañana termina su jornada. El Yard Manager revisa la bitácora del personal de patio: 23 entradas registradas, 18 salidas registradas, 35 confirmaciones de zona en rondín, 2 anomalías reportadas. El personal de patio del turno tarde abre la app y ve el estado actualizado del patio inmediatamente, continuando la operación sin pérdida de información ni tiempo en sincronizar verbalmente.

### Caso 9: auditoría o consulta histórica

Un cliente pregunta: "¿desde cuándo tienen mi trailer XYZ-9999 en el patio?". El Yard Manager consulta el detalle del trailer y ve el timeline completo: entrada registrada el 14 de enero a las 09:43 por Juan Pérez (folio 2026-001234), ubicación inicial Zona Sur, confirmado por GPS a las 09:51, primer rondín 10:30 ("zona confirmada"), hoy es 22 de enero. Responde con datos objetivos en lugar de estimaciones.

### Caso 10: red intermitente en el patio

El personal de patio está en una zona del patio sin señal celular. Continúa trabajando: registra entradas, confirma zonas en rondín, captura salidas. La app guarda todo localmente. Cuando regresa a una zona con señal, se sincroniza automáticamente. Si hubo conflictos (otro miembro del personal de patio hizo algo mientras estaba offline), la app muestra opciones claras para resolverlos sin pérdida de datos.

### Caso 11: rondín de verificación de zonas

El personal de patio inicia un recorrido por el patio. Abre la pantalla "Rondín" en la app móvil. Ve una lista de trailers presentes en su yard, cada uno con la zona actualmente asignada (por GPS o por captura). Por cada trailer:

- Si el trailer está visualmente en la zona indicada → toca **"Confirmar zona"**. El sistema registra `OperatorZoneConfirmed` con timestamp.
- Si el trailer está en otra zona → toca **"Corregir zona"**, selecciona la zona real. El sistema genera evento `OperatorZoneCorrected` + anomalía informativa `OperatorCorrectedGpsZone`.
- Si el trailer no aparece físicamente en el patio → toca **"No encontrado"**. Se genera anomalía `TrailerNotFoundOnRound` para investigación.

Para trailers visitantes (`IsGpsCapable = false`), la confirmación de zona en rondín es **obligatoria** dentro del umbral configurado. La lista los muestra primero, marcados como pendientes.

---

## ¿Cómo funciona?

El sistema tiene tres componentes principales:

**App móvil (PWA):** instalada en los smartphones de el personal de patio en campo. Funciona como una aplicación nativa pero se distribuye como página web (sin Play Store ni App Store). Es la herramienta principal del personal de patio: escaneo de QR de hoja de salida, registro de entrada/salida, captura de sellos, rondín de confirmación de zona, búsqueda y reportes de anomalías.

**App web:** usada por el jefe de patio, personal de caseta, y consulta gerencial desde computadora. Incluye el dashboard con KPIs, gestión del layout del patio, administración de usuarios, vista de caseta especializada, y todas las funciones del personal de patio para cuando trabaja desde escritorio.

**Backend:** servidor central que mantiene la base de datos del sistema, procesa las posiciones GPS recibidas de Samsara y calcula transiciones (entrada, salida, movimiento dentro del patio) usando el modelo del patio almacenado localmente. Valida cada operación, mantiene la sincronización en tiempo real entre todos los dispositivos conectados, y se comunica con sistemas externos del cliente vía webhooks.

El sistema se instala dedicado por cliente (deployment-per-customer): cada cliente tiene su propia instancia separada en su infraestructura. Esto garantiza independencia, seguridad y customización sin riesgos de interferencia entre clientes.

---

## Entidades principales del sistema

| Entidad | Qué representa |
|---|---|
| **Yard** | Un patio físico completo. Un cliente puede tener uno o varios. Cada uno tiene su perímetro, zonas y configuración propia. |
| **Zone** | Subdivisión interna del patio (ej. "Zona Norte", "Refrigerados"). Unidad operativa mínima donde se ubica un trailer. |
| **Trailer** | Remolque que entra al patio. Puede ser propio (con GPS Samsara) o visitante (sin GPS, registrado manualmente). Atributo `IsGpsCapable` lo distingue. |
| **ShipmentDocument** | "Carta de instrucciones / hoja de salida" del transportista. Tiene QR escaneable que pre-llena el registro de entrada/salida con folio, carrier, línea, número de caja, sellos, conductor, tipo de viaje y contenido. |
| **TrailerSeal** | Sellos físicos del remolque (sello1, sello2, sello3). Capturados al entrar y verificados al salir. Cadena de custodia aduanal. |
| **Assignment** | Registro de que un trailer está actualmente presente en una zona de un yard. Tiene estado (Confirmed, Released, ForceClosed) y FK a `Zone` (no a slot). |
| **MovementEvent** | Cada entrada, salida, confirmación de zona o corrección de zona queda registrada con timestamp, fuente (Manual / GpsConfirmed / OperatorZoneConfirmed / OperatorZoneCorrected) y contexto. |
| **Anomaly** | Situación que requiere atención humana (entrada manual sin confirmación GPS, zona pendiente de confirmar, sellos no coinciden, trailer olvidado, daño reportado). Con severidad y workflow de resolución. |
| **LayoutVersion** | Cada vez que se rediseña el patio (perímetro o zonas) se crea una versión. Las anteriores se preservan para histórico. |
| **User / UserYardAccess** | Persona que usa el sistema, con rol global (Admin) o roles por patio (YardManager, Operator, Viewer). Multi-yard nativo. |
| **Catálogos: Carrier, Line, TripType, ContentType, Origin, Destination** | Catálogos cerrados administrados por el Admin, usados al capturar entradas. Sustituyen los campos abiertos del sistema actual del cliente. |

---

## Roles del sistema

**Admin:** configuración global, gestión de usuarios y patios. Acceso desde web.

**YardManager (jefe de patio):** edita el layout de zonas, gestiona permisos de su patio, fuerza el cierre de registros de entrada cuando hay errores, cambia zona de un trailer sin esperar al rondín, consulta bitácoras y resuelve anomalías. Acceso principal desde web, ocasional desde móvil.

**Operator (personal de patio, también llamado patiero o yardista):** registra entradas y salidas (escaneo QR de hoja de salida o captura manual), confirma/corrige zonas en rondín, reporta anomalías. Acceso principal desde móvil (en campo y en caseta), puede usar web también (oficina).

**Viewer:** consulta de solo lectura. Acceso desde web.

> **Importante para evitar confusiones:** el rol "Operator" en el sistema YMS se refiere al **personal de patio (patiero/yardista)** que registra entradas/salidas en garita y recorre el patio confirmando zonas en rondín. **NO es el chofer del tracto/camión** (esa persona no usa el sistema; sólo lleva el remolque al patio y se va, siendo detectado automáticamente vía GPS Samsara como mecanismo de confirmación). Tampoco es el conductor de ruta.

---

*Documento de funcionalidad — versión ejecutiva.*

---

## Documentos relacionados

- **`00-vision-general/glosario.md`** — definición de actores y entidades
- **`yms-indice.md`** — mapa completo de la documentación

> Para mapa completo de la documentación, ver `yms-indice.md`.
