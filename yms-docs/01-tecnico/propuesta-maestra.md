# Yard Management System (YMS) — Propuesta Técnica

> **Última actualización:** 13 de mayo de 2026.
>
> **Modelo operativo:** el patio se organiza en **zonas** (sin slots). El personal de patio es la fuente de verdad de entrada/salida vía QR de hoja de salida; el GPS Samsara confirma esos eventos a posteriori. La zona reportada por GPS se valida en rondín del personal de patio. Detalle en §8.0 (esquema canónico) y ADRs 038-040.
>
> **Stack confirmado:** .NET 9 + Angular 18+ + SQL Server 2022 + Samsara.
> **Cliente piloto:** Hg Transportaciones — patio "Dulces Nombres" (ver sección 1.1).
> **Hosting:** On-premise en oficina central de Hg Transportaciones (validado con cliente).
> **Documentación relacionada:** índice completo en [`yms-docs/README.md`](../README.md). Workflows operativos en [`03-workflows-operativos/`](../03-workflows-operativos/): registro de entrada, registro de salida, rondín de zonas, anomalías, editor de zonas, modo caseta, visitantes, incidentes. Visión ejecutiva en [`00-vision-general/`](../00-vision-general/): funcionalidad, glosario, roles y permisos. ADRs en [`architecture-decision-records.md`](architecture-decision-records.md).
>
> **Naturaleza del producto:** YMS operativo interno construido como deployment-per-customer (instancias separadas). El alcance se concentra en 4 pilares funcionales que deben funcionar de forma brutalmente óptima: (1) digital twin del patio por zonas, (2) registro de entrada/salida con QR de hoja de salida (personal de patio como fuente de verdad), (3) GPS Samsara como mecanismo de confirmación, (4) histórico consultable. Sin licencias, sin planes comerciales, sin marketplace de conectores.

---

## Tabla de contenido

1. [Resumen ejecutivo](#1-resumen-ejecutivo)
2. [Análisis del problema](#2-análisis-del-problema)
3. [Opciones tecnológicas evaluadas](#3-opciones-tecnológicas-evaluadas)
4. [Solución propuesta: modelo híbrido por capas](#4-solución-propuesta-modelo-híbrido-por-capas)
5. [Arquitectura técnica](#5-arquitectura-técnica)
6. [Stack tecnológico final](#6-stack-tecnológico-final)
7. [Detalles específicos de SQL Server](#7-detalles-específicos-de-sql-server)
8. [Modelo de datos](#8-modelo-de-datos)
9. [Estrategia offline](#9-estrategia-offline)
10. [Detalles operativos](#10-detalles-operativos)
11. [KPIs y observabilidad](#11-kpis-y-observabilidad)
12. [Roadmap por fases](#12-roadmap-por-fases)
13. [Decisiones cerradas del proyecto](#13-decisiones-cerradas-del-proyecto)
14. [Próximos pasos / Pendientes de desarrollo](#14-próximos-pasos--pendientes-de-desarrollo)
15. [Áreas de oportunidad post-MVP](#15-áreas-de-oportunidad-post-mvp)

---

## 1. Resumen ejecutivo

Se construye un **sistema interno de Yard Management** para gestionar un patio de remolques. El cliente piloto es **Hg Transportaciones** con su patio "Dulces Nombres" en Apodaca, Nuevo León (~17.4 hectáreas, capacidad estimada ~620 trailers en operación normal con potencial de hasta ~680 con buffer de cola/staging). En el futuro cercano podrían sumarse 2-3 clientes más, cada uno con su propia instancia separada (deployment-per-customer).

Los remolques cuentan con **antenas GPS de Samsara**. La operación se apoya en captura humana del personal de patio (con QR de hoja de salida o manual) y el GPS Samsara confirma esa captura como segunda señal.

El reto técnico real **no es el CRUD operativo**, sino **dos pilares simultáneos**:

1. **El personal de patio es la fuente de verdad** (registra entradas/salidas, confirma zonas en rondín). El GPS confirma esos eventos a posteriori. Así se evita el ruido del GPS comercial (~±15-30m) y se respeta la realidad operativa.
2. **Layout temporal versionado**: los patios se reconfiguran ocasionalmente, pero el historial debe seguir siendo consultable y consistente para auditoría y disputas.

### Forma del producto

- **Backend único** en .NET 9 + ASP.NET Core + SQL Server, con dos grupos de endpoints:
  - `/api/v1/...` — API consumida por las apps del personal del cliente (`Operator`, `YardManager`, `Viewer`, `Admin`; ver sección 5.0 para definición de roles).
  - `/api/integrations/...` — API consumida por sistemas externos del cliente (TMS, WMS, ERP) con secreto compartido.
- **Dos apps frontend** en un monorepo Angular (Nx):
  - `apps/yms-web` — app web para personal del cliente (`Operator` cuando está en oficina/caseta, `YardManager`, `Viewer`, `Admin`). Incluye sección de administración (gestión de usuarios y configuración de yards) accesible solo a rol `Admin`.
  - `apps/yms-mobile` — PWA del personal de patio de campo (escaneo QR de hoja de salida, registro de entrada/salida, rondín de confirmación de zona, modo offline).

### Pilares de la solución

- **Digital twin del patio** (jerarquía Yard → LayoutVersion → Zone).
- **Captura primaria por el personal de patio** vía QR de hoja de salida o manual con campos mínimos.
- **GPS Samsara como mecanismo de confirmación** (no como motor de eventos).
- **Rondín del personal de patio** para validar/corregir las zonas que el GPS sugiere.
- **Operación offline tolerante** a cortes esporádicos de red.
- **Multi-yard con permisos por yard**: el cliente puede tener varios patios independientes con personal distinto asignado a cada uno.
- **Integración con sistemas del cliente**: eventos hacia TMS/WMS/ERP (entradas registradas, salidas registradas, anomalías, confirmaciones GPS), mapeo de IDs externos. **Sin recepción de pre-registros en MVP** (esa feature se evaluará post-Go-Live; ver sección 15).

### 1.1. Patio piloto: Dulces Nombres (Hg Transportaciones)

> Esta sección documenta las características físicas y operativas del **patio piloto** sobre el cual se valida el sistema. Los supuestos de capacidad y volumen del resto del documento parten de esta realidad concreta, no de proyecciones genéricas.

#### Características físicas

| Aspecto | Valor |
|---|---|
| **Ubicación** | Apodaca, Nuevo León, México (zona UTM 14N) |
| **Coordenadas centro aproximadas** | 25.733°N, -100.099°W |
| **Área total del polígono** | 173,702 m² (17.37 hectáreas) |
| **Perímetro de la geocerca** | ~2,067 m |
| **Dimensiones aproximadas** | 760 m (E-O) × 323 m (N-S) |
| **Forma del polígono** | Irregular (22 vértices) |
| **Comparativo de tamaño** | Equivalente a ~24 canchas de fútbol profesional |

#### Características operativas

| Aspecto | Valor |
|---|---|
| **Tipo de unidades** | Cajas secas desenganchadas (sin tractor permanente) |
| **Patrón de estacionamiento** | Filas dobles cola-con-cola con pasillos de maniobra |
| **Capacidad estimada operativa** | **~620 trailers** (basado en densidad observada de ~250 m²/trailer) |
| **Capacidad con buffer de cola/staging** | **~680 trailers** |
| **Puntos de acceso operativos** | **1 puerta única (P1)** — anteriormente había P2 y P3, ahora cerradas |
| **Zonas operativas activas** | Toda la superficie del polígono (incluye terraplén norte, ahora en uso) |
| **Estructuras internas** | Bodegas y oficinas en zona sureste (~10% del área total) |

#### Implicaciones para el diseño del sistema

Estas características validan o refinan decisiones del sistema:

1. **Captura humana primaria + GPS de confirmación es la arquitectura correcta.** Con 17.4 ha y filas con trailers a <5m entre sí, el GPS comercial (precisión ±15-30m) puede distinguir zonas pero no más allá. La fuente de verdad es el personal de patio (registro manual con QR de hoja de salida); el GPS confirma esos eventos como segunda señal.

2. **Una sola geocerca, un solo punto de acceso.** No requiere modelado de múltiples `AccessPoint`s. El polígono define el yard; P1 es el cruce físico pero el sistema no necesita modelarlo explícitamente.

3. **Múltiples miembros del personal de patio simultáneos son obligatorios.** Un patio de 760m de largo no puede ser operado por una sola persona. El sistema soporta concurrencia de varios miembros del personal de patio en distintas zonas vía SignalR + grupos por yard.

4. **Cobertura celular debe verificarse en campo.** El patio está en zona semi-rural con árboles perimetrales. La PWA tiene modo offline (8 horas) que mitiga zonas muertas, pero conviene caminar el patio antes de Go-Live para mapear zonas con señal débil.

5. **Capacidad ~620 trailers determina supuestos del documento.** Las queries, índices y particionamiento están dimensionados para esta escala con margen para crecer hasta ~1,000 sin re-arquitectura.

6. **Performance del tablero SVG cerca del límite recomendado.** Renderizar 700 zonas en SVG es alcanzable (el documento contempla migrar a Canvas si supera 1,000), pero conviene **prueba de carga temprana** en Sprint 7. Detalle en [14.8.4 Sprint 7](#148-plan-detallado-del-mvp).

7. **Editor de Zonas con polígonos a mano.** Como hay solo ~10-20 zonas por yard, se crean a mano con la herramienta de polígono (sin necesidad de plantillas masivas). Detalle en [14.8.5 Sprints 23-24](#148-plan-detallado-del-mvp).

#### Características operativas validadas con cliente

> Esta subsección documenta **respuestas concretas del cliente Hg Transportaciones** a una validación operativa de 35 preguntas estructuradas. Estos datos no son supuestos sino confirmaciones del responsable operativo del patio.

| Aspecto | Dato validado |
|---|---|
| **Personal operativo** | 4-8 miembros del personal de patio en total rotando turnos |
| **Régimen de operación** | 24/7 sin ventanas naturales de baja actividad |
| **Jerarquía** | Jefe de patio claramente identificado + personal de patio reportando directamente |
| **Cobertura celular** | Completa en todo el patio (validar con caminata pre-Sprint 1) |
| **Dispositivos del personal de patio** | Smartphones corporativos estándar (Android/iOS) |
| **Hosting del sistema** | Servidores on-premise en oficina central de Hg Transportaciones |
| **Caseta de control en P1** | Sí, con PC y monitor + personal de vigilancia permanente |
| **Comunicación operativa actual** | Radio (frecuencia compartida) |
| **Origen de trailers** | Casi todos propios con GPS Samsara (>95%) |
| **Estadía típica** | 1-3 días |
| **Sistema actual** | No existe ningún sistema; el YMS será el primero |
| **Acceso a Samsara** | Administrativo total + personal interno con conocimiento |
| **TMS/WMS/ERP** | TMS limitado sin integraciones disponibles |
| **Errores actuales** | Ocasionales (1-2 por semana) |
| **Reclamos de clientes** | Raros — confianza en lo que se registra |
| **Inventarios formales** | Ocasionales cuando hay duda específica |
| **Familiaridad tecnológica** | Equipo familiarizado con apps móviles |
| **Plan de capacitación** | Presencial intensiva (workshops de varios días, asumida por cliente) |
| **Restricciones legales** | Sin restricciones significativas |
| **Soporte post-Go-Live esperado** | Ad-hoc cuando haya problemas reales |
| **Plazo de Go-Live** | Plan completo de ~20 meses con Go-Live formal aceptado |

#### Implicaciones derivadas de la validación operativa

Estas decisiones de cliente refinan el plan original:

1. **Operación 24/7 sin ventanas** elimina la posibilidad de "ventanas valle" para mantenimiento. Implica:
   - Migraciones de BD online (zero-downtime).
   - Backups con `BACKUP DATABASE ... WITH COPY_ONLY` que no bloquean.
   - Despliegues con coordinación previa, sin downtime perceptible.
   - Jobs Hangfire dimensionados para coexistir con operación activa.

2. **Hosting on-premise** elimina dependencia cloud y agrega complejidades específicas:
   - Setup en Sprint 1 incluye coordinación con TI del cliente, VPN, firewall.
   - Backups a almacenamiento dedicado del cliente (NAS interno, no cloud blob).
   - DR con réplica probable en otro servidor on-premise o standby cloud.
   - Acceso del equipo de desarrollo vía VPN gestionada por TI del cliente.

3. **Caseta con PC en P1** abre vista especializada en yms-web:
   - "Modo caseta" con dashboard de llegadas/salidas en tiempo real.
   - Botón rápido para registrar trailer visitante a la llegada.
   - Validación visual de salidas vs asignaciones liberadas.
   - Detalle en Sprint 6 (frontend bootstrap) o sprint dedicado.

4. **Comunicación por radio actual** revaloriza el sistema de notificaciones operativas:
   - Las notificaciones in-app del Sprint 13 cobran más valor que el supuesto inicial.
   - Persistencia hasta atender resuelve transitoriedad del radio.
   - Notificaciones dirigidas a usuario específico evitan saturación grupal.
   - Histórico de notificaciones queda como evidencia (el radio no deja registro).

5. **Sin sistema actual + sin baseline medible** requiere captura de baseline post-Go-Live:
   - Primer mes después de Go-Live se enfoca en establecer métricas reales.
   - El cliente NO sabe sus métricas actuales (errores reales, tiempos exactos).
   - Las estimaciones del documento son inferencias, no datos del cliente.
   - Dashboard inicial debe enfocarse en construir histórico, no comparar con pasado.

6. **Equipo familiarizado con tecnología + capacitación presencial intensiva** simplifica alcance del equipo de desarrollo:
   - No hay que producir videos tutoriales largos.
   - Sprint 38 (documentación) se enfoca en manual de administrador + cheat sheet del personal de patio.
   - Casos de uso documentados sirven como material para el capacitador interno.

7. **Sin restricciones legales significativas** simplifica Sprint 36:
   - Cifrado en reposo se mantiene por buenas prácticas, no por compliance.
   - Audit log se mantiene para auditoría interna del cliente.
   - Export de datos personales pasa a opcional/post-MVP (sección 15.4).
   - Política de retención decidida por cliente, no por regulación.

8. **Soporte ad-hoc + monitoreo proactivo automatizado** define modelo post-Go-Live:
   - Sin guardia rotativa del equipo de desarrollo.
   - Alertas automáticas del sistema (Sprint 35 observabilidad) detectan problemas antes que el cliente reporte.
   - SLAs no estrictos por contrato.

9. **Autonomía parcial con reglas implícitas (cliente X → zona Y)** introduce concepto nuevo:
   - Modelar entidad `Customer` (cliente del transporte).
   - Modelar `AssignmentRule` o `ZonePreference` como sugerencia visual.
   - El personal de patio conserva autoridad de override.
   - Detalle en sección 15.6 (post-MVP).

10. **TMS limitado sin integraciones** mantiene Sprint 30 (webhooks salientes) pero sin destinatario inicial:
    - Sistema preparado técnicamente.
    - Activación cuando el cliente actualice TMS.

11. **TI con voz importante** requiere validación técnica formal con TI del cliente antes de Sprint 1:
    - Reunión técnica para validar stack, hosting, seguridad.
    - TI debe estar en kickoff del proyecto.
    - Canal de comunicación con TI definido para todo el ciclo.

#### Crecimiento futuro previsible

- Activación completa del terraplén norte (ya considerado en los ~620).
- Posibilidad de 2-3 clientes adicionales con sus propios patios (cada uno con su instancia separada, deployment-per-customer).
- Cada nuevo patio puede tener escala distinta (entre 100 y 1,500 trailers según el caso).

---

## 2. Análisis del problema

### 2.1. La pregunta central

> *"¿En qué posición específica dentro del patio está el remolque X en este momento?"*

### 2.2. Realidad del GPS Samsara

La precisión típica de un GPS comercial de flota está en:

- **2.5 a 5 metros** en cielo abierto.
- **5 a 15 metros** con interferencia (estructuras metálicas, otros remolques apilados, naves cercanas, multipath en patios pavimentados).

### 2.3. Realidad operativa del patio

| Elemento | Dimensión típica |
|---|---|
| Remolque (caja seca) | ~2.6 m ancho × 12–16 m largo |
| Zona de patio | 3.5 a 4.5 m de ancho |
| Pasillo de maniobra entre filas | 15 a 25 m |

### 2.4. Conclusión

El GPS por sí solo **no puede distinguir zonas adyacentes con confiabilidad**. Puede confundir una zona con su vecino e incluso saltar entre filas. Construir el sistema asumiendo que el GPS da la posición exacta produciría bugs operativos crónicos.

Sin embargo, el GPS **sí es excelente** para:

- Saber en qué **zona** del patio está un remolque.
- Detectar **entrada y salida** del patio.
- Detectar **movimientos** sin intervención humana.

Esta distinción —GPS para zona, registro de entrada por zona— es la columna vertebral de la solución.

---


## 4. Solución propuesta: modelo híbrido por capas

Cada tecnología hace lo que mejor sabe hacer.

### Capa 1 — Mapa lógico del patio (digital twin)

Modelado jerárquico: `Patio → Zonas`.

- Cada zona tiene un identificador legible (ej. `Z3`).
- Cada zona tiene coordenadas geográficas asociadas (centro de la zona).
- Se configura **una sola vez** mediante una herramienta interna donde un admin dibuja los polígonos sobre una imagen satelital o plano CAD.

### Capa 2 — GPS Samsara para zona y eventos

- Consumo de la API de Samsara (webhooks + polling cada 30–60 s).
- Geofencing del lado servidor: cuando un remolque entra al polígono de una zona, se registra como "presente en zona X".
- Detección automática de entrada/salida del patio completo.
- Esta capa automatiza el **~70% del trabajo**.

### Capa 3 — Confirmación discreta de la zona

Cuando Samsara reporta que el remolque se detuvo dentro del yard (evento `vehicleStop`, ver mapeo completo en [14.9.12](#14912-tipos-de-evento-de-samsara-que-procesamos)), el sistema:

1. **Sugiere automáticamente** la zona libre más cercano según GPS (snap-to-nearest).
2. Un integrante del personal de patio con tablet/celular **confirma o corrige** la zona:
   - Escaneando el **QR pegado a la zona real**, o
   - Tocando la zona en el mapa de la app.

### Capa 4 — Validación cruzada

- El backend compara la posición GPS reportada con la **zona confirmada por el personal de patio en rondín** (ver sección 14.9.8 para justificación matemática del nivel de granularidad).
- Si la posición GPS está en una **zona DISTINTA** a la confirmada por el personal de patio, se genera una **`Anomaly` de tipo `GpsZoneMismatch`** para revisión.
- Adicionalmente, si un trailer con asignación activa reporta posiciones consecutivas FUERA del yard, se genera **`UnexpectedMovement`** (probable salida sin registrar).
- La severidad de `GpsZoneMismatch` se determina por adyacencia entre zonas: zona adyacente a la confirmada → `Low`; zona no adyacente → `Medium`; zona muy lejana (>2 zonas de distancia) → `High`.
- Esta capa detecta errores operativos (zona mal confirmada) y dispositivos GPS averiados. La granularidad máxima es la zona — el sistema no intenta inferir sub-posiciones porque la precisión del GPS no lo permite.

> Implementación detallada en [14.9.9](#1499-detección-de-anomalías-gps-zona-confirmada). La tolerancia por yard permite ajuste según densidad de zonas de cada patio.

### Beneficios del enfoque híbrido

- ✅ **Automatización máxima** (Samsara hace el trabajo pesado).
- ✅ **Precisión garantizada** (la confirmación humana es ground truth).
- ✅ **Costo bajo** (QR impresos, sin RFID/beacons).
- ✅ **Resiliencia** (si falla GPS → manual; si falla red → cache local).

---

## 5. Arquitectura técnica

### 5.0. Roles del sistema (terminología canónica)

> Esta sección define los **4 roles del sistema** y la terminología que se usa consistentemente en todo el documento. Antes de leer cualquier flujo o sección de UX, conviene tener este modelo claro: en este documento se usa **"personal de patio"** como traducción humana del rol técnico `Operator`. La palabra "operador" en la jerga del cliente se refiere al **chofer del tractor**, que NO es usuario del sistema.

#### 5.0.1. Modelo de roles

| Rol | Alcance | Usuario típico |
|---|---|---|
| **`Admin`** | Global (todos los yards) | Personal de TI / responsable del despliegue del sistema |
| **`YardManager`** | Por yard | Jefe de patio / coordinador / responsable operativo del yard |
| **`Operator`** | Por yard | Personal de patio que registra entradas/salidas, confirma zonas y reporta anomalías |
| **`Viewer`** | Por yard | Usuario de consulta sin permisos de modificación |

**Importante sobre `Operator`:** el rol técnico `Operator` corresponde al **personal de patio** de tu cliente — un empleado del cliente que opera el patio y puede:

- Caminar por el patio con celular o tablet en mano (la mayoría del tiempo).
- Conducir un yard truck (tractor de patio) y bajarse a confirmar acciones.
- Sentarse en una caseta de control o estación de oficina y hacer las mismas operaciones desde monitor (yms-web).

Es una sola persona física, no varios roles distintos. El sistema no diferencia entre "personal de patio caminando" y "personal de patio en yard truck": ambos modos de trabajo se atienden con la misma PWA móvil + opcionalmente yms-web cuando hay monitor.

> **Nombres alternativos del rol `Operator` en español:** "personal de patio" (preferido en este documento), "patiero", "yardista". Todos refieren a la misma persona.

#### 5.0.1.b. Personas que NO usan el sistema YMS (importante para evitar confusiones)

> **Esta sub-sección existe porque el término "operador" en español es ambiguo.** En la operación real de transporte hay varias personas a las que se les llama "operador" o "conductor", y solo UNA categoría usa el sistema YMS. Esta tabla aclara la distinción:

| Persona | Uso del sistema YMS | Por qué |
|---|---|---|
| **Operador / chofer del tracto / camión** | ❌ NO usa el sistema | Solo lleva el remolque al patio, lo estaciona, se va. El sistema lo detecta vía GPS automáticamente. **En la jerga del cliente, "operador" se refiere a esta persona.** |
| **Conductor de ruta / tramo / local** | ❌ NO usa el sistema | Solo transporta. Sin interacción con el sistema. |
| **Cliente del transporte** | ❌ NO usa el sistema | Si necesita información de su trailer, la pide al personal administrativo de Hg. |
| **Personal de patio** (`Operator`) | ✅ Usuario principal del sistema | Recorre el patio con smartphone, registra entradas/salidas, confirma zonas. **Esta es la persona del rol `Operator` en este documento.** |
| **Jefe de patio** (`YardManager`) | ✅ Usuario supervisor del sistema | Supervisa operación desde oficina/PC. |
| **Personal de caseta** | ✅ Usuario operativo en vigilancia | Usa yms-web con vista "Modo caseta". Tiene rol `Operator`. |

#### 5.0.2. Matriz de permisos por rol

| Acción | Admin | YardManager | Operator | Viewer |
|---|---|---|---|---|
| **Configuración del sistema** | | | | |
| Crear / eliminar yards | ✅ | ❌ | ❌ | ❌ |
| Configurar integraciones (Samsara, webhooks) | ✅ | ❌ | ❌ | ❌ |
| Gestionar usuarios globalmente | ✅ | ❌ | ❌ | ❌ |
| **Gestión del yard** | | | | |
| Editar layout (zonas, zonas) | ✅ | ✅ | ❌ | ❌ |
| Publicar nueva versión de layout | ✅ | ✅ | ❌ | ❌ |
| Otorgar / revocar accesos al yard | ✅ | ✅ | ❌ | ❌ |
| **Operaciones de campo** | | | | |
| Registrar entrada en zona a trailer | ✅ | ✅ | ✅ | ❌ |
| Confirmar asignación con QR | ✅ | ✅ | ✅ | ❌ |
| Liberar asignación (con razón) | ✅ | ✅ | ✅ | ❌ |
| Reportar anomalía manual | ✅ | ✅ | ✅ | ❌ |
| Registrar trailer en campo (visitantes) | ✅ | ✅ | ✅ | ❌ |
| **Acciones especiales (solo gerencial)** | | | | |
| Forzar cierre de asignación sin participación del personal de patio | ✅ | ✅ | ❌ | ❌ |
| Cambiar zona del trailer sin re-escaneo | ✅ | ✅ | ❌ | ❌ |
| Resolver / descartar anomalías | ✅ | ✅ | ❌ | ❌ |
| Ver bitácora de operaciones por usuario | ✅ | ✅ | ❌ | ❌ |
| **Consulta** | | | | |
| Ver tablero del yard | ✅ | ✅ | ✅ | ✅ |
| Ver detalle de trailer y su histórico | ✅ | ✅ | ✅ | ✅ |
| Ver dashboard de KPIs | ✅ | ✅ | ✅ | ✅ |
| Buscar trailers | ✅ | ✅ | ✅ | ✅ |

#### 5.0.3. Apps usadas por cada rol

| Rol | yms-web (browser desktop/tablet) | yms-mobile (PWA optimizada para celular) |
|---|---|---|
| **Admin** | App principal (configuración) | Acceso ocasional |
| **YardManager** | App principal (gestión + supervisión) | Acceso para operaciones puntuales en campo |
| **Operator** | Acceso secundario (cuando hay monitor en caseta) | **App principal** (escaneo QR, asignación rápida) |
| **Viewer** | App principal (consulta) | Acceso ocasional |

**Decisión clave:** un `Operator` puede usar **ambas apps** indistintamente y ejecutar **todas** sus operaciones desde cualquiera de las dos. La única diferencia funcional es que el escaneo QR físico solo es práctico desde móvil (la cámara de un monitor de oficina no apunta al patio). En `yms-web`, el personal de patio puede asignar haciendo click directamente en la zona del tablero SVG.

#### 5.0.4. Notas operativas sobre los roles

- **Un yard puede tener varios `YardManager`s y `Operator`s simultáneos.** El sistema no fuerza unicidad.
- **Un usuario puede tener `Operator` en yard A y `YardManager` en yard B**: los permisos son por yard.
- **El `Admin` global tiene acceso implícito a todos los yards** sin necesidad de filas en `UserYardAccess` (ver sección 14.4).
- **Sin `Supervisor` como rol formal:** la auditoría funcional consideró agregar un cuarto rol intermedio pero se descartó por simplicidad. Las funciones que típicamente haría un supervisor (forzar cierres, ver bitácora, resolver anomalías) son cubiertas por `YardManager`. Si la organización del cliente tiene una jerarquía operativa real "patiero → supervisor → manager", se puede modelar asignando `Operator` al primero y `YardManager` a los otros dos.

#### 5.0.5. Implementación técnica de los roles

Detalles en sección [14.4 (Autorización por yard)](#144-autorización-y-permisos-por-yard). Resumen:

- `User.GlobalRole` ∈ `{Admin}` o `null` — solo Admin global.
- Tabla `UserYardAccess` con columna `YardRole` ∈ `{YardManager, Operator, Viewer}` — permisos por yard.
- Cache de permisos de 5 minutos para queries hot path.
- Toda autorización se verifica server-side; el frontend solo deshabilita UI por UX.

---

### 5.1. Backend (.NET 9, ASP.NET Core)

Capas limpias:

- **Dominio**: entidades y eventos (`Trailer`, `Zone`, `Assignment`, `MovementEvent`).
- **Aplicación**: casos de uso (registrar entrada en zona, confirmar zona, registrar salida, registrar movimiento). CQRS ligero con **MediatR**.
- **Infraestructura**: EF Core, integración Samsara, SignalR.
- **API**: Controllers REST + Hubs SignalR.

Patrón de **eventos de dominio**:
- `TrailerEnteredYard`
- `TrailerStopped`
- `EntryRegistered`
- `ZoneConfirmed`
- `AnomalyDetected`

→ Facilita auditoría e historial.

### 5.2. Worker de Samsara

> **🛠️ Amended 2026-05-13 por ADR-039.** El worker ya **no genera `MovementEvent` autónomamente**. Pasa a **validador**: busca eventos manuales pre-existentes (creados por el personal de patio) y los marca como `GpsConfirmedAt` cuando la posición Samsara coincide. Si recibe un evento GPS sin contraparte manual, genera anomalía `UnexpectedManualGap` (entrada/salida fantasma). Ver §8.0.5 y §8.0.6 para los tipos vigentes.

`BackgroundService` que:

1. Hace **polling cada 30–60 s** a la API de Samsara (locations).
2. Normaliza las lecturas.
3. Pasa al pipeline de procesamiento que:
   - Hace match contra geofences (consultas espaciales en SQL Server).
   - Detecta cambios de estado (entró/salió/se detuvo/se movió).
   - **Tras ADR-039:** busca el `MovementEvent` manual correspondiente (`EntryRegistered` / `ExitRegistered`) y actualiza `GpsConfirmedAt`. Si no encuentra contraparte → anomalía `UnexpectedManualGap`.
   - Actualiza `Trailer.CurrentZoneId` (señal débil) — la zona "real" se establece en el rondín del personal de patio.
4. Si Samsara expone **webhooks** en el plan contratado, se usan como complemento (reacción más rápida); el polling queda como red de seguridad.
5. Implementa **retry con Polly** y **dead-letter queue** para lecturas que no se pueden procesar.

### 5.3. Frontend Angular

Versión moderna (Angular 18+) con **signals** y **standalone components**.

Dos vistas principales:

- **Vista esquemática (tablero)** — SVG nativo. Cada zona es un `<rect>` con clases CSS según estado. Es la vista que más usará el personal de oficina.
- **Vista geográfica (mapa)** — **Leaflet** con tiles satelitales (Mapbox o Esri World Imagery) y overlays de zonas y marcadores de remolques.

Características adicionales:

- Búsqueda y filtros (por número de remolque, cliente, tiempo en patio).
- Indicadores en tiempo real vía **SignalR**.
- Estado reactivo con **NgRx Signal Store**.

### 5.4. App móvil del Operator (yms-mobile)

**PWA en Angular** (decisión cerrada — ver sección 14.11 para implementación detallada). Esta decisión se cerró tras evaluar que las APIs web modernas (Service Worker, Background Sync, IndexedDB, getUserMedia para QR) cubren todos los requisitos sin necesidad de runtime nativo (Ionic/Capacitor). Las ventajas son: un solo codebase Angular compartido con `yms-web`, despliegue como sitio web sin paso por App Store / Play Store, y actualizaciones automáticas del Service Worker.

**Usuario principal:** rol `Operator` (ver sección 5.0). Otros roles (`YardManager`, `Admin`) pueden acceder pero su uso principal es desde `yms-web`.

**Patrón de navegación:** bottom navigation con 4 tabs + FAB para acción principal. Detalle en [sección 14.3.20](#14320-arquitectura-de-navegación-de-la-pwa-móvil).

Funciones principales:

- **Tareas pendientes** (home): trailers detectados sin zona asignado, listados cronológicamente.
- **Tablero del yard**: vista del patio con todos las zonas y su estado en tiempo real.
- **Búsqueda rápida** de trailer ("¿dónde está ABC-1234?"): tab dedicado, accesible con un toque.
- **Registrar entrada en zona** (FAB): escanea QR de hoja de salida + identifica trailer (autocomplete o lista de recientes).
- **Liberar asignación**: con razón predefinida + foto opcional para "Trailer dañado".
- **Reportar anomalía manual** con foto opcional.
- **Registrar trailer en campo** (visitantes/sin GPS): captura mínima + foto opcional.
- **Centro de notificaciones**: eventos críticos + asignaciones liberadas/forzadas que afectan al personal de patio.
- **Modo offline** con outbox local: las operaciones críticas funcionan sin red (ver [sección 14.11](#1411-outbox-offline-del-cliente-pwa-móvil)).

### 5.5. Tiempo real (SignalR)

Eventos empujados al frontend:

- `TrailerArrived`
- `TrailerStopped`
- `EntryRegistered`
- `ExitRegistered`
- `AnomalyDetected`

Cliente Angular suscrito al hub y actualizando un store reactivo basado en signals.

---

## 6. Stack tecnológico final

| Capa | Tecnología |
|---|---|
| Backend | .NET 9, ASP.NET Core, EF Core 9 |
| Mediación / CQRS | MediatR |
| Validación | FluentValidation |
| Logs | Serilog → Seq o Application Insights |
| Resiliencia | Polly |
| Tiempo real | SignalR |
| Base de datos | **SQL Server 2022** (con `geography` + NetTopologySuite) |
| Background jobs | **Hangfire** (storage en SQL Server, dashboard incluido) |
| Frontend | Angular 18+, signals, standalone components |
| Mapas | Leaflet (con tiles satelitales) |
| Tablero | SVG nativo |
| Estado | NgRx Signal Store |
| Offline | Service Worker + Dexie.js (IndexedDB) + Background Sync API |
| Auth | JWT custom con componentes oficiales de Microsoft (`Microsoft.AspNetCore.Authentication.JwtBearer` + `Microsoft.AspNetCore.Identity.PasswordHasher`). Sin Identity completo, sin proveedor externo. Detalle en 14.12. |
| Testing | xUnit, FluentAssertions, Testcontainers (SQL Server real en CI) |

---

## 7. Detalles específicos de SQL Server

### 7.1. Tipos espaciales

- Se usa `geography` (no `geometry`) porque trabajamos con lat/long reales.
- **SRID 4326** (WGS84, estándar GPS).

> ⚠️ **Bug clásico**: en `geography`, los polígonos deben definirse en **sentido antihorario** (counter-clockwise) vistos desde fuera de la Tierra. Si se definen al revés, SQL Server interpreta que el polígono cubre *el resto del planeta*. Solución: usar `MakeValid()` o `ReorientObject()`. NetTopologySuite abstrae parte del problema, pero no todo.

### 7.2. Paquetes NuGet requeridos

```
Microsoft.EntityFrameworkCore.SqlServer
Microsoft.EntityFrameworkCore.SqlServer.NetTopologySuite
NetTopologySuite
```

### 7.3. Configuración de DbContext

```csharp
services.AddDbContext<YardDbContext>(opt =>
    opt.UseSqlServer(connectionString,
        sql => sql.UseNetTopologySuite()));
```

Las propiedades en las entidades se tipan como `Point` y `Polygon` de NetTopologySuite y EF Core las mapea a `geography` automáticamente.

### 7.4. Índices espaciales

Sintaxis para `geography`:

```sql
CREATE SPATIAL INDEX IX_Zone_Centroid
ON Zone(Center)
USING GEOGRAPHY_AUTO_GRID
WITH (CELLS_PER_OBJECT = 16);
```

> ⚠️ EF Core **no genera índices espaciales automáticamente**. Hay que añadirlos manualmente en la migración con `migrationBuilder.Sql(...)`. Hacerlo desde la primera migración que tenga columnas espaciales.

Sin estos índices, `STDistance` y `STIntersects` hacen scans completos. Con ~620 trailers operativos no se nota al inicio, pero con un año de historial en `MovementEvent` se vuelve crítico.

### 7.5. Consultas espaciales clave

**Encontrar la zona donde cae un punto GPS:**

```sql
SELECT TOP 1 Id, Code
FROM Zone
WHERE Polygon.STIntersects(@point) = 1;
```

**Snap-to-nearest-zone (zona disponible más cercano):**

```sql
SELECT TOP 1 Id, Code, Center.STDistance(@point) AS DistanceMeters
FROM Zone
WHERE Status = 'Available'
ORDER BY Center.STDistance(@point);
```

**Equivalente en LINQ (NetTopologySuite):**

```csharp
var nearest = await _db.Zones
    .Where(s => s.Status == ZoneStatus.Available)
    .OrderBy(s => s.Center.Distance(trailerPoint))
    .FirstOrDefaultAsync();
```

> ✅ EF Core traduce `.Distance()` a `STDistance` correctamente.
> ✅ En `geography`, `.Distance()` devuelve **metros** (no grados).

### 7.6. Concurrencia optimista

SQL Server tiene `rowversion` nativo (antes llamado `timestamp`):

```csharp
public byte[] RowVersion { get; set; }

// Configuración Fluent:
builder.Property(s => s.RowVersion).IsRowVersion();
```

SQL Server lo actualiza automáticamente en cada UPDATE. Si dos operaciones modifican el mismo `Zone` simultáneamente, la segunda lanza `DbUpdateConcurrencyException` y se maneja el reintento.

### 7.7. JSON

Para `MovementEvent.Payload`: columna `nvarchar(max)` con JSON (SQL Server 2016+ soporta `JSON_VALUE`, `JSON_QUERY`, `OPENJSON`).

```csharp
public string Payload { get; set; }  // serializado JSON
```

### 7.8. Edición y volumen

Asumimos **SQL Server 2019 o más reciente** (idealmente 2022 con compresión de página y particionamiento).

#### Volumen real esperado del sistema

Asumiendo el patio piloto "Dulces Nombres" con ~620 trailers operativos (estimación basada en análisis del polígono de 17.4 ha y observación visual del layout actual) y la estrategia de filtrado documentada en [14.9.12](#14912-tipos-de-evento-de-samsara-que-procesamos):

| Métrica | Volumen | Notas |
|---|---|---|
| Posiciones GPS recibidas de Samsara | ~1.8M / día | 620 trailers × 1 posición cada 30s × 86400s |
| Posiciones descartadas en filtro bbox | ~95% del total | No intersectan bounding box de ningún yard |
| Posiciones procesadas con STContains | ~5% del total | Pasaron el filtro bbox, requieren verificación precisa |
| Transiciones reales (EnteredYard/LeftYard/MovedToZone) | ~60K-120K / día | Solo estas generan `MovementEvent` persistente |
| `MovementEvent` por año | ~25-45M filas/año | Particionada mensualmente (sección 14.9.10) |
| Tamaño en disco con índices | ~12 GB / año | Compresión de página recomendada |

#### Implicaciones de SKU

| SKU | Límite de tamaño | Tiempo hasta saturación | Adecuación |
|---|---|---|---|
| **Express Edition** | 10 GB | ~1 año (al borde) | ❌ Insuficiente para producción |
| **Standard Edition** | 524 PB efectivo | Indefinido | ✅ Recomendado para producción |
| **Enterprise** | 524 PB efectivo | Indefinido | Sólo si se requieren features específicos (TDE row-level, compresión columnstore) |

> **Decisión cerrada:** producción usa **Standard Edition** mínimo. Express está reservado solo para entornos de desarrollo local.

#### Estrategia de retención

- **`MovementEvent`:** mantener indefinidamente, particionada por mes (sección 14.9.10). Particionamiento permite que queries sobre el último mes mantengan performance aunque la tabla acumule años.
- **`SamsaraIngestionQueue`:** limpieza nocturna de entradas `Completed > 7 días`. Las `DeadLetter` se mantienen para investigación.
- **`AuditLog`:** retención 5 años por compliance LFPDPPP (sección 14.13).
- **`WebhookDelivery`:** retención 90 días con archivado opcional a almacenamiento frío.

> **Por qué retención indefinida de `MovementEvent` es viable:** el particionamiento mensual permite operaciones de archivado por partición sin bloquear queries operativas. Si en el futuro el cliente decide archivar particiones >24 meses a almacenamiento frío (Azure Blob, S3), el cambio es localizado al job `MovementEventPartitionMaintenanceJob` (sección 14.9.10).

### 7.9. Backup y entornos

Sistema operacional crítico (si se cae, no se sabe dónde están los remolques):

- Backups full nocturnos + diferenciales cada hora + log backups cada 15 min (modelo `FULL`).
- Entorno de **staging** idéntico para probar migraciones antes de producción. Migraciones espaciales son delicadas.
- **Health checks** de SQL Server en ASP.NET Core (`AddHealthChecks().AddSqlServer(...)`) expuestos en `/health`.

---

## 8. Modelo de datos

> **🛠️ Addendum 2026-05-13 — Depuración del alcance (ADRs 038-040).**
>
> Esta sección §8 y la sección detallada §14.5 más adelante quedan **vigentes como referencia técnica** del modelo original, pero **enmendadas** por los ADRs 038, 039 y 040. **El esquema canónico actual está descrito en el addendum §8.0 inmediatamente abajo.** Si una definición en §14.5 contradice §8.0, prevalece §8.0.
>
> Los cambios estructurales son:
>
> | Cambio | Origen | Efecto |
> |---|---|---|
> | **Zone eliminado del modelo** | ADR-038 | `Assignment`, `MovementEvent` y `Anomaly` pierden FK a Zone y la sustituyen por FK a `Zone`. `Zone` y `` ya no existen como entidades. |
> | **GPS pasa de motor a confirmación** | ADR-039 | `MovementEvent.Source` se amplía; `Trailer` agrega `IsGpsCapable` y `ManualZoneConfirmedAt`; nuevos tipos de `Anomaly`; `SamsaraIngestionQueue` y el worker (§14.6) cambian semántica. |
> | **ShipmentDocument con QR como entrada primaria** | ADR-040 | Entidad nueva `ShipmentDocument` + `TrailerSeal` + cinco catálogos (`Carrier`, `Line`, `TripType`, `ContentType`, `Origin`, `Destination`). |
> | **Multi-yard productivo desde Sprint 1** | sin cambio de modelo | `UserYardAccess` ya existía; el cambio es operativo, no de esquema. |

### 8.0. Esquema canónico post-depuración (mayo 2026)

> **Esta subsección es la fuente de verdad del esquema vigente.** Cualquier discrepancia con §14.5 o secciones posteriores se resuelve a favor de ésta.

#### 8.0.1. Jerarquía conceptual vigente

```
Yard (uno o varios patios físicos del cliente)
  └── LayoutVersion (revisiones del layout, una activa a la vez)
        └── Zone (con vigencia temporal — UNIDAD OPERATIVA MÍNIMA)
                                        ↑ Zone eliminado por ADR-038

Independientes:
  - User (con roles globales y permisos por yard)
  - UserYardAccess (multi-yard nativo desde el inicio)
  - Trailer (compartidos entre yards; con IsGpsCapable + ManualZoneConfirmedAt)
  - ShipmentDocument (hoja de salida con QR — entidad nueva por ADR-040)
  - TrailerSeal (sellos de cadena de custodia — entidad nueva por ADR-040)
  - Catálogos: Carrier, Line, TripType, ContentType, Origin, Destination
  - ExternalIdentity (mapeo a sistemas externos: TMS, WMS, ERP)
  - Setting (parámetros globales del sistema)

Append-only / históricos:
  - Assignment (FK a Zone), MovementEvent (FK a Zone), Anomaly (FK a Zone)
  - IntegrationOutbox, WebhookDelivery, PendingOperationLog
  - AuditLog
  - LayoutSnapshot (snapshots de LayoutVersion + zonas)
```

#### 8.0.2. Esquemas nuevos por ADR-040

```csharp
public class ShipmentDocument : AuditableEntity
{
    public string Folio { get; private set; } = null!;          // único por instancia
    public string QrCode { get; private set; } = null!;         // token raw o firmado
    public DateTime IssuedAt { get; private set; }

    public string? DeclaredOrigin { get; private set; }
    public string? DeclaredDestination { get; private set; }
    public Guid? CarrierId { get; private set; }                // FK Carrier
    public Guid? LineId { get; private set; }                   // FK Line (HG/CH/RL/LD)
    public string? BoxNumber { get; private set; }              // complementa Trailer.Number
    public Guid? TripTypeId { get; private set; }               // FK TripType
    public Guid? ContentTypeId { get; private set; }            // FK ContentType
    public string? DriverName { get; private set; }
    public string? DriverLicense { get; private set; }

    public Guid? TrailerId { get; private set; }                // resuelto al escanear
    public Guid? MovementEventId { get; private set; }          // evento que originó el escaneo
    public byte[] RowVersion { get; private set; } = null!;

    // Factory methods
    public static ShipmentDocument CreateFromQr(string folio, string qrCode, DateTime issuedAt,
        Guid? carrierId, Guid? lineId, string? boxNumber, Guid? tripTypeId, Guid? contentTypeId,
        string? driverName, string? driverLicense, string? declaredOrigin, string? declaredDestination);

    public static ShipmentDocument CreateManually(string folio, Guid? carrierId, Guid? lineId,
        string? boxNumber, Guid registeredByUserId);

    // Métodos del dominio
    public void LinkToTrailer(Guid trailerId);
    public void LinkToMovementEvent(Guid movementEventId);
}

public class TrailerSeal : AuditableEntity
{
    public Guid TrailerId { get; private set; }
    public int Position { get; private set; }                   // 1, 2 o 3
    public string Number { get; private set; } = null!;
    public Guid? AppliedInDocumentId { get; private set; }      // FK ShipmentDocument
    public DateTime AppliedAt { get; private set; }
    public DateTime? RemovedAt { get; private set; }
    public Guid? RemovalPhotoId { get; private set; }           // FK Photo

    public static TrailerSeal Apply(Guid trailerId, int position, string number,
        Guid? appliedInDocumentId, DateTime appliedAt);
    public void Remove(DateTime removedAt, Guid? removalPhotoId);
}
```

#### 8.0.3. Catálogos operativos (5 nuevas tablas)

Todas comparten la forma básica `(Id, [Code,] Name, IsActive, RowVersion)`. Administradas exclusivamente por el rol `Admin`.

```csharp
public class Carrier : AuditableEntity        { public string Name { get; private set; } = null!; public bool IsActive { get; private set; } }
public class Line : AuditableEntity           { public string Code { get; private set; } = null!; public string Name { get; private set; } = null!; public bool IsActive { get; private set; } }  // HG, CH, RL, LD
public class TripType : AuditableEntity       { public string Code { get; private set; } = null!; public string Name { get; private set; } = null!; }  // Local, Carretera, Importación, Exportación, Doméstico
public class ContentType : AuditableEntity    { public string Code { get; private set; } = null!; public string Name { get; private set; } = null!; }  // Empty, Loaded, ReturnableNacional, ReturnableExport
public class Origin : AuditableEntity         { public string Name { get; private set; } = null!; public bool IsActive { get; private set; } }
public class Destination : AuditableEntity    { public string Name { get; private set; } = null!; public bool IsActive { get; private set; } }
```

#### 8.0.4. Campos agregados a entidades existentes (por ADR-039)

```csharp
// Trailer.cs — campos NUEVOS
public bool IsGpsCapable { get; private set; }                  // true si Samsara funcional, false para visitantes sin GPS
public DateTime? ManualZoneConfirmedAt { get; private set; }    // última confirmación de zona por personal de patio en rondín
public Guid? LastConfirmedZoneId { get; private set; }          // zona confirmada manualmente (puede diferir de CurrentZoneId del GPS)

// MovementEvent.cs — campos NUEVOS
public DateTime? GpsConfirmedAt { get; private set; }           // null hasta que GPS confirma el evento manual
public Guid? ShipmentDocumentId { get; private set; }           // FK opcional al documento que originó el evento

// Assignment.cs — FK cambia
public Guid ZoneId { get; private set; }                        // ANTES: ZoneId. Ahora apunta a Zone.
public Guid? ShipmentDocumentId { get; private set; }           // FK al ShipmentDocument de la entrada
public DateTime? GpsConfirmedAt { get; private set; }           // espejo del campo en MovementEvent
```

#### 8.0.5. Tipos de `MovementEvent.Type` actualizados

| Tipo | Origen | Reemplaza |
|---|---|---|
| `EntryRegistered` | nuevo | `EnteredYard` cuando Source = Manual / ShipmentDocumentScan |
| `ExitRegistered` | nuevo | `LeftYard` cuando Source = Manual |
| `GpsConfirmedEntry` | nuevo | (sin reemplazo — confirma `EntryRegistered` previo) |
| `GpsConfirmedExit` | nuevo | (sin reemplazo — confirma `ExitRegistered` previo) |
| `OperatorZoneConfirmed` | nuevo | (sin reemplazo — generado en rondín cuando personal de patio confirma) |
| `OperatorZoneCorrected` | nuevo | (sin reemplazo — generado en rondín cuando personal de patio corrige zona GPS) |
| `InternalMove` | sin cambio | conserva semántica de cambio de zona |
| `EntryRegistered` | **eliminado** | — |
| `ExitRegistered` | **eliminado** | — |
| `EnteredYard` / `LeftYard` | **deprecated** | reemplazados por `EntryRegistered` / `ExitRegistered` + confirmaciones |
| `MovedToZone` | sin cambio | sigue válido para tránsitos GPS dentro del patio |

#### 8.0.6. Tipos de `Anomaly.Type` actualizados

| Tipo | Estado | Detalle |
|---|---|---|
| `ManualEntryNeedsGpsConfirmation` | **nuevo** | Entrada manual sin confirmación GPS en >15 min para trailer `IsGpsCapable=true`. |
| `VisitorZoneUnconfirmed` | **nuevo** | Trailer sin GPS con zona pendiente de confirmar en rondín. Umbral configurable (sugerencia 4h). |
| `OperatorCorrectedGpsZone` | **nuevo** | Personal de patio corrigió zona GPS en rondín — informativa (Low). |
| `UnexpectedManualGap` | **nuevo** | GPS reporta evento sin contraparte manual (entrada o salida fantasma). |
| `SealMismatch` | **nuevo** | Los sellos al salir no coinciden con los del entrar. Severidad High. |
| `TrailerNotFoundOnRound` | **nuevo** | Personal de patio buscó el trailer en rondín y no estaba físicamente. |
| `GpsZoneMismatch` | **reformulado** | Ahora compara GPS vs `Trailer.LastConfirmedZoneId`, no GPS vs `Assignment.Zone`. |
| `NoGpsSignal`, `LongDwell`, `UnexpectedMovement`, `ManualReport` | sin cambio estructural | Sigue aplicando para trailers `IsGpsCapable=true`. |

#### 8.0.7. Constraint en `Assignment`

```sql
-- Un trailer solo puede tener una asignación activa por yard.
CREATE UNIQUE INDEX IX_Assignment_TrailerYard_Active
    ON Assignment(YardId, TrailerId)
    WHERE Status = 'Confirmed';
```

> Múltiples trailers pueden coexistir en la misma zona — la zona no es exclusiva. La unicidad es por (yard, trailer) activo.

---

### 8.1. Jerarquía conceptual

```
Yard (uno o varios patios físicos del cliente)
  └── LayoutVersion (revisiones del layout, una activa a la vez)
        ├── Zone (con vigencia temporal)
        └── Zone (con vigencia temporal)

Independientes:
  - User (con roles globales y permisos por yard)
  - UserYardAccess (qué usuarios acceden a qué yards)
  - Trailer (compartidos entre yards)
  - ExternalIdentity (mapeo a sistemas externos: TMS, WMS, ERP)
  - Setting (parámetros globales del sistema)

Append-only / históricos:
  - Assignment, MovementEvent, Anomaly
  - IntegrationOutbox (eventos a propagar a sistemas externos)
  - WebhookDelivery (histórico de entregas)
  - PendingOperationLog (auditoría de sync offline)
  - AuditLog (acciones sensibles: cambios de layout, configuración, etc.)
  - LayoutSnapshot (snapshots adicionales por seguridad de auditoría)
```

### 8.2. Esquema detallado

> **Esta sección es la fuente única de verdad del modelo de datos.** Cualquier inconsistencia entre esta sección y otra del documento se resuelve a favor de esta.

#### Convenciones del modelo

- Identificadores: `Guid` con `Guid.CreateVersion7()` (UUIDv7, ordenable temporalmente).
- Naming: tablas en **singular**, PascalCase. Campos en PascalCase.
- `RowVersion` (`byte[]`, mapeado a `rowversion`) en entidades con concurrencia optimista activa.
- Soft-delete (`IsDeleted` + `DeletedAt`) solo en entidades específicamente marcadas; el resto es append-only o hard-delete vía cascade.

#### Identidad y configuración

```
User
  Id, Username, Email, PasswordHash, FullName,
  GlobalRole [Admin | Operator | Viewer], IsActive, LastLoginAt?,
  CreatedAt, ...

UserYardAccess
  Id, UserId, YardId,
  YardRole [YardManager | Operator | Viewer],
  GrantedAt, GrantedByUserId, RevokedAt?, RevokedByUserId?
  -- UNIQUE INDEX FILTERED (UserId, YardId) WHERE RevokedAt IS NULL

Setting
  Id, Key (ej. "geofence.dwellWarningMinutes"), Value (JSON), Description?,
  CreatedAt, UpdatedAt, UpdatedByUserId?
  -- UNIQUE (Key)

PendingOperationLog (auditoría de sync offline)
  Id, ClientUuid (idempotency key), UserId, OperationType, Payload,
  ReceivedAt, ProcessedAt?,
  Status [Pending | Processing | Completed | Failed | Conflict],
  ErrorMessage?
  -- UNIQUE (ClientUuid)

RefreshToken (autenticación, ver sección 14.12)
  Id, UserId, TokenHash (SHA-256 del plaintext),
  IssuedAt, ExpiresAt, UsedAt?, RevokedAt?, RevokedReason?,
  IpAddress?, UserAgent?, ReplacedByTokenId? (rotación)
  -- UNIQUE (TokenHash)
  -- INDEX (UserId), INDEX (ExpiresAt)

SamsaraIngestionQueue (cola de eventos de Samsara pendientes, ver sección 14.9)
  Id, DeviceId, EventType, OccurredAt,
  Payload (JSON crudo), Source [Webhook | Polling], SamsaraEventId,
  Status [Pending | Processing | Completed | Failed | DeadLetter],
  Attempts, LastAttemptAt?, NextAttemptAt?, LastError?, ProcessedAt?
  -- UNIQUE (DeviceId, OccurredAt)  -- idempotencia
  -- INDEX (Status, NextAttemptAt) WHERE Status IN ('Pending','Failed')

AuditLog (append-only)
  Id, UserId?, Action, TargetEntity, TargetId?,
  Payload? (JSON), IpAddress?, UserAgent?, OccurredAt
```

> **Sobre roles**: cada usuario tiene un `GlobalRole` (papel en el sistema) y, adicionalmente, accesos a yards específicos vía `UserYardAccess` con un `YardRole` por yard. Un usuario puede ser `Operator` global pero `YardManager` en el yard A y `Viewer` en el yard B. El rol `Admin` (global) implica acceso completo a todos los yards sin necesidad de `UserYardAccess`.

#### Geografía del patio (versionada)

```
Yard
  Id, Code, Name, Boundary (geography polygon),
  TimeZone, ActiveLayoutVersionId? (FK a LayoutVersion),
  CreatedAt, ..., RowVersion
  -- UNIQUE (Code)

LayoutVersion
  Id, YardId, VersionNumber (1, 2, 3...),
  Status [Draft | Published | Archived | Discarded],
  PublishedAt?, PublishedByUserId?,
  EffectiveFrom, EffectiveTo? (NULL = vigente),
  ChangeNotes?, ParentVersionId? (genealogía),
  CreatedAt, ..., RowVersion
  -- UNIQUE (YardId, VersionNumber)
  -- UNIQUE INDEX FILTERED (YardId) WHERE Status = 'Published'

Zone
  Id, YardId, LayoutVersionId,
  LogicalZoneId (estable entre versiones),
  Code, Name, Polygon (geography), DisplayOrder,
  GpsToleranceMeters (calculado al publicar; usado en detector GpsZoneMismatch),
  EffectiveFrom, EffectiveTo? (NULL = vigente)
  -- UNIQUE (LayoutVersionId, Code)

LayoutSnapshot (respaldo adicional por seguridad de auditoría)
  Id, YardId, CapturedAt, Reason,
  LayoutJson (JSON con zonas + zonas completas, incluye polígonos),
  CapturedByUserId?
  -- INDEX (YardId, CapturedAt)

LayoutDraft (borrador del editor visual; un solo activo por yard)
  Id, YardId, OwnerUserId,
  LockedAt, LastSavedAt, PublishedAt?,
  ParentLayoutVersionId? (versión sobre la que se basa),
  DraftJson (estado completo del borrador en edición),
  RevisionNumber (concurrencia optimista entre auto-saves del mismo usuario),
  RowVersion
  -- UNIQUE INDEX FILTERED (YardId) WHERE PublishedAt IS NULL  -- lock pesimista
  -- INDEX (OwnerUserId), INDEX (LastSavedAt)
```

> **Sobre `LayoutSnapshot`:** se genera automáticamente antes y después de cada `Publish` de `LayoutVersion`. Es redundante con el modelo SCD2 (las filas con `EffectiveTo` ya conservan el histórico), pero da una capa adicional de respaldo formato JSON, útil para presentar evidencia ante auditoría sin tener que reconstruir la query temporal.

> **Sobre `LayoutDraft`:** ver sección 14.10. Es el borrador en edición del editor visual; el índice único filtrado actúa como lock pesimista (solo un draft activo por yard simultáneamente).

#### Operación

```
Trailer (con soft-delete)
  Id, Number, SamsaraDeviceId?, OwnerCompany?,
  Type [DryBox | Reefer | Flatbed | Tanker | Other],
  CustomType? (string libre cuando Type = Other),
  Ownership [Own | Visitor | Vendor | ThirdParty],
  Status [InTransit | InYard | Departed],
  CurrentYardId? (NULL = en tránsito o no rastreado; ver sección 10.5),
  CurrentZoneId? (NULL si fuera del yard o en pasillo entre zonas; detectado por GPS),
  LastKnownPosition? (geography point), LastPositionAt?,
  OutsideYardConsecutiveCount (anti-falsos-positivos para anomalía UnexpectedMovement),
  IsDeleted, DeletedAt?, DeletedByUserId?,
  CreatedAt, ..., RowVersion
  -- UNIQUE INDEX FILTERED (Number) WHERE IsDeleted = 0

Assignment
  Id, YardId, TrailerId, ZoneId, LayoutVersionId,
  AssignedAt, ReleasedAt?, AssignedByUserId,
  Source [Manual | QrScan | AutoSuggested | Reservation],
  Status [Pending | Confirmed | Released],
  ConfirmedAt?, ConfirmedByUserId?, Notes?,
  RowVersion
  -- UNIQUE INDEX FILTERED (TrailerId) WHERE Status IN ('Pending','Confirmed')
  -- UNIQUE INDEX FILTERED (ZoneId)    WHERE Status IN ('Pending','Confirmed')

MovementEvent (append-only)
  Id, YardId? (NULL para eventos en tránsito sin yard resuelto),
  TrailerId, EventType, OccurredAt,
  Source [Samsara | Manual | System],
  PreviousZoneId?, NewZoneId?, LayoutVersionId? (NULL si no hay zona),
  Position? (geography point), Payload? (JSON)
  -- INDEX (TrailerId, OccurredAt)
  -- INDEX (OccurredAt)
  -- INDEX (EventType)

Anomaly
  Id, YardId, TrailerId,
  Type [GpsZoneMismatch | UnexpectedMovement | LongStay | NoGpsSignal | LongDwell | ManualReport | PhysicalIncident],
  Severity [Low | Medium | High],
  Status [Open | InProgress | Resolved | Dismissed],
  DetectedAt, Notes?,
  PhotoId? (FK opcional a Photo, para anomalías manuales con foto),
  InvestigatingUserId?, InvestigatingStartedAt? (cuando pasa a InProgress),
  ResolvedAt?, ResolvedByUserId?,
  ResolutionReason? [OnSiteVerification | ZoneCorrected | FalsePositive | EquipmentFailure | Other],
  DismissReason? [Duplicate | NotApplicable | AutoResolved | Other],
  ResolutionNotes?
  -- INDEX (Status, DetectedAt)
  -- INDEX (TrailerId, Type, Status) WHERE Status IN ('Open', 'InProgress')   (anti-duplicación)
```

> **`MovementEvent.YardId` y `LayoutVersionId` son nullable** porque algunos eventos (como `EnteredYard` antes de detenerse, o eventos derivados de Samsara en transición) pueden ocurrir cuando el trailer está moviéndose y aún no está asociado a un yard ni una zona específicos.

#### Reservas (esquema en MVP, lógica activable post-MVP)

```
ShipmentDocument
  Id, YardId, ZoneId, TrailerId? (puede ser por TripNumber sin trailer aún identificado),
  ExpectedTrailerNumber?, ExpectedArrivalAt, ExpiresAt,
  Status [Active | Fulfilled | Expired | Cancelled],
  CreatedByUserId, CreatedAt,
  FulfilledByAssignmentId?
  -- INDEX (ZoneId, Status)
  -- INDEX (ExpiresAt) WHERE Status = 'Active'
```

> **Estado de la feature de Reservas:**
> - El **esquema de tabla** se crea desde la migración inicial para evitar migración de datos posterior.
> - Los **handlers, comandos, endpoints y UI** están **explícitamente fuera del MVP** (sección 14.8.10).
> - Durante el MVP (18 meses), la tabla `ShipmentDocument` permanecerá vacía y sin uso.
> - La feature se activará en una fase posterior si el cliente la prioriza, agregando handlers, queries y UI sin necesidad de migración de schema.
> - **Las queries del catálogo 14.7.13 marcadas como "ShipmentDocument"** corresponden a esta feature inactiva; se documentan ahí como referencia para el momento de activación.

#### Integración con sistemas del cliente

```
ExternalIdentity (mapeo de IDs internos ↔ externos)
  Id, EntityType [Trailer | Yard | User | Zone | Assignment],
  InternalId, ExternalSystem (ej. "ClienteTMS", "ClienteWMS", "ClienteERP"),
  ExternalId,
  CreatedAt, ...
  -- UNIQUE (ExternalSystem, EntityType, ExternalId)
  -- INDEX (EntityType, InternalId)

IntegrationCredential (configuración de credenciales para integraciones salientes)
  Id, Name (ej. "TMS Producción"), TargetSystem,
  ConfigCipher (JSON cifrado con AES-GCM, contiene URLs y secretos),
  IsEnabled, LastUsedAt?, LastError?,
  CreatedAt, UpdatedAt, RowVersion

WebhookSubscription (qué eventos quiere recibir el cliente y dónde enviarlos)
  Id, Name, Url,
  SecretCipher (AES-GCM cifrado),
  EventsJson (lista de eventos suscritos),
  IsActive, LastSuccessAt?, LastFailureAt?,
  ConsecutiveFailures, DisabledAt?, DisabledReason?,
  CreatedAt, ...

IntegrationOutbox (cola transaccional de eventos a propagar)
  Id, EventType, AggregateType, AggregateId,
  Payload (JSON), OccurredAt, ProcessedAt?,
  Status [Pending | Processing | Completed | Failed | DeadLettered],
  Attempts, NextAttemptAt?, LastError?, CorrelationId?,
  LockedBy? (worker id), LockedAt?
  -- INDEX (Status, NextAttemptAt) WHERE Status IN ('Pending','Processing')
  -- INDEX (AggregateType, AggregateId, OccurredAt)
  -- INDEX (OccurredAt)

WebhookDelivery (histórico de entregas)
  Id, SubscriptionId, OutboxEntryId, Attempt,
  RequestedAt, CompletedAt?, ResponseStatusCode?,
  ResponseBody? (truncado a 4000 chars), DurationMs?,
  Status [Success | Failed | Timeout]
  -- INDEX (RequestedAt)
  -- INDEX (SubscriptionId, RequestedAt)
```

> **Sobre integraciones**: cada instancia del sistema (cada cliente) tiene su propia configuración de integración con su TMS/WMS/ERP. No hay marketplace de conectores ni configuración self-service. Las credenciales se cifran con AES-GCM (ver sección 14.6).

### 8.3. Notas de diseño layout versionado

- **`LayoutVersion`** modela el patio en el tiempo. Cada cambio publicado genera una nueva versión.
- **`Zone` y `Zone`** se duplican por versión (Type 2 SCD).
- **`MovementEvent`, `Assignment`** llevan `LayoutVersionId` (nullable en `MovementEvent`) para histórico contextualizado.
- **Identidad lógica:** `LogicalZoneId` y `LogicalZoneId` persisten entre versiones, permitiendo reportes longitudinales.
- **`LayoutSnapshot`** complementa el SCD2 con respaldo en JSON para auditoría.

### 8.4. Notas de diseño integraciones

- **`IntegrationOutbox`** se escribe en la **misma transacción** que el cambio de dominio (atomicidad real).
- **`IntegrationCredential.ConfigCipher`** y **`WebhookSubscription.SecretCipher`** se cifran con AES-GCM, no se hashean (el dispatcher necesita el plaintext para firmar HMAC y autenticar contra sistemas externos).
- **`ExternalIdentity`** desacopla los IDs internos de los externos (anti-corruption layer).

### 8.5. Notas de diseño multi-yard

- **`UserYardAccess`** controla qué usuarios pueden ver/operar qué yards.
- Usuarios con `GlobalRole = Admin` tienen acceso a todos los yards sin necesidad de filas en `UserYardAccess`.
- Las queries con scope de yard verifican acceso del usuario actual via middleware (sección 14.4).

### 8.6. Notas de diseño generales

- `MovementEvent` es **append-only** y es la fuente de verdad histórica.
- `Zone.CurrentAssignmentCount` es **desnormalización deliberada** para tablero rápido. Mantenida vía transacciones.
- `RowVersion` en `Yard`, `LayoutVersion`, `Zone`, `Trailer`, `Assignment`, `IntegrationCredential` para concurrencia optimista.
- `ClientUuid` en `PendingOperationLog` es único globalmente (`UNIQUE (ClientUuid)`), no por usuario; es un UUID generado por el cliente PWA.

## 9. Estrategia offline

Internet disponible la mayor parte del tiempo, con cortes esporádicos cubiertos por offline.

### 9.1. Shell de la app

**Service Worker** (`@angular/service-worker`). Cachea HTML, JS, CSS, íconos y la imagen del plano del patio.

### 9.2. Datos de lectura (read-only)

Cuando hay red, se sincroniza a IndexedDB con **Dexie.js**. La UI lee siempre de IndexedDB y, en paralelo, refresca contra el servidor. Si pierde red, sigue mostrando el último snapshot con un indicador visual de "datos del [hora]".

### 9.3. Writes — Patrón **outbox local**

1. El personal de patio escanea un QR y confirma zona.
2. La operación se guarda **localmente** en una tabla IndexedDB de `pendingOperations` con un **UUID generado en cliente**.
3. Si hay red, se envía al servidor inmediatamente. Si no, queda en cola.
4. Un **background sync** (Background Sync API) intenta drenar la cola cuando vuelve la conectividad.
5. El servidor recibe la operación con el UUID como **idempotency key**: reintentos no duplican.
6. La UI marca esos cambios como "pendientes de sincronizar" con un ícono distinto.

### 9.4. Resolución de conflictos

Concurrencia es baja → conflictos serán raros.

**Regla simple: el servidor es la verdad.** Si llega una asignación offline para una zona que entre tanto fue asignado a otro remolque, el servidor rechaza con `TrailerAlreadyRegistered` y el cliente muestra una notificación pidiendo al personal de patio resolver manualmente.

> ❌ No intentar auto-resolver; es más confuso que útil.

### 9.5. Tiempo máximo offline tolerable

Definido en **8 horas** (un turno de trabajo completo). Más allá de ese tiempo sin sincronización, los datos en cache se consideran obsoletos: el personal de patio no puede ejecutar operaciones críticas (asignar/confirmar/registrar salida) hasta reconectar y refrescar.

Esta política previene que un integrante del personal de patio opere "a ciegas" todo un día con información potencialmente muy desactualizada del estado del patio.

> Implementación detallada y manejo de UI cuando se alcanza el threshold: ver [sección 14.11.11](#141111-manejo-de-cache-stale).

### 9.6. Tecnologías de implementación

- **Service Worker** con Background Sync API.
- **Dexie.js** para IndexedDB (más cómoda que la API nativa).
- **NgRx Signal Store** + plugins de persistencia, o servicios con signals + Dexie directamente. Sin NgRx completo (overkill).

---

## 10. Detalles operativos

### 10.1. Cierre automático de asignación al detectar salida GPS

Cuando Samsara reporta que el remolque salió del geofence del patio (o se movió más de X metros desde su zona), el sistema **libera automáticamente la zona** y registra `MovementEvent` de salida. Sin intervención humana. Aquí Samsara realmente paga su costo.

### 10.2. Movimientos internos (yard moves)

El remolque cambia de zona dentro del mismo patio sin salir.

Detección: sigue dentro del geofence general pero su posición cambió.

Flujo:

1. Marca la zona anterior como libre.
2. Sugiere el nueva zona por GPS.
3. Personal de patio confirma con QR.

### 10.3. Remolques sin GPS

Visitas, terceros, GPS averiado.

- Personal de patio los registra manualmente en la app: número de remolque + zona asignado por QR.
- Se marcan con flag `SamsaraDeviceId = null`.
- Nunca reciben actualizaciones automáticas hasta que alguien los marque como salidos.

### 10.4. Detección de anomalías

**Job nocturno** (Hangfire) revisa:

- Remolques con más de N días sin moverse (`LongStay`).
- Zona reportada por GPS DISTINTA a la zona confirmada por el personal de patio (`GpsZoneMismatch`).
- GPS fuera del patio pero asignación activa (`UnexpectedMovement`).
- Remolques sin reporte GPS reciente (`NoGpsSignal`).

Cada hallazgo genera una `Anomaly` que aparece en un dashboard de revisión.

### 10.5. Ciclo de vida del trailer y `CurrentYardId`

> Resuelve H17 de la auditoría — semántica clara de `Trailer.CurrentYardId` en escenarios multi-yard.

El campo `Trailer.CurrentYardId` indica **el yard donde el remolque está físicamente presente ahora**, no el yard al que "pertenece" (los remolques son entidades globales del sistema; lo que cambia es dónde están).

#### Estados del ciclo de vida

| Estado del trailer | `Status` | `CurrentYardId` | Significado |
|---|---|---|---|
| **En tránsito (sin destino conocido)** | `InTransit` | `NULL` | Remolque rastreado por GPS pero sin yard de destino resuelto. |
| **Esperando llegada a yard X** | `InTransit` | `X` | Detectado por GPS acercándose al geofence de X. |
| **En yard X (sin zona)** | `InYard` | `X` | Cruzó el geofence pero aún no se le asignó zona. |
| **En yard X (con zona)** | `InYard` | `X` | Asignado a una zona. Tiene `Assignment` activa. |
| **Saliendo de yard X** | `InYard` | `X` | Aún dentro del geofence pero sin zona (ya liberado). |
| **Salió completamente** | `Departed` | `NULL` | Cruzó el geofence saliendo. La próxima vez que entre, vuelve a `InTransit` o `InYard`. |

#### Reglas de transición

```
InTransit (CurrentYardId=NULL)
    ↓ GPS detecta aproximación a un yard
InTransit (CurrentYardId=X)
    ↓ cruzar geofence de yard X
InYard (CurrentYardId=X) ← → InYard con Assignment activa
    ↓ liberar asignación
InYard (CurrentYardId=X, sin assignment)
    ↓ cruzar geofence saliendo
Departed (CurrentYardId=NULL)
    ↓ rastreo GPS continúa (próximo viaje)
InTransit (CurrentYardId=NULL)
```

#### Casos especiales

**Movimiento entre yards:**
1. Remolque sale de yard A → `Departed (CurrentYardId=NULL)`.
2. GPS lo detecta acercándose a yard B → `InTransit (CurrentYardId=B)`.
3. Cruza geofence de B → `InYard (CurrentYardId=B)`.

Entre los pasos 1 y 2 hay una ventana donde `CurrentYardId=NULL`. Las queries que cuentan "remolques en algún yard" deben usar `WHERE CurrentYardId IS NOT NULL`. Para "remolques activos" (cualquier estado), usar `WHERE Status != 'Departed'`.

**Worker offline / GPS sin reporte:**
Si el GPS deja de reportar pero la última posición fue dentro de un yard, `CurrentYardId` se mantiene. Si pasa el umbral de `NoGpsSignal` (anomalía), se genera alerta pero el `CurrentYardId` no se modifica automáticamente.

#### Queries comunes

```csharp
// Remolques actualmente en algún yard
_db.Trailers.Where(t => t.CurrentYardId != null);

// Remolques en yard específico
_db.Trailers.Where(t => t.CurrentYardId == yardId);

// Remolques en tránsito hacia algún yard
_db.Trailers.Where(t => t.Status == TrailerStatus.InTransit && t.CurrentYardId != null);

// Remolques con asignación activa en yard X
from t in _db.Trailers
where t.CurrentYardId == yardId
join a in _db.Assignments on t.Id equals a.TrailerId
where a.Status != AssignmentStatus.Released
select new { t, a };
```

---

## 11. KPIs y observabilidad

### 11.1. KPIs operativos a exponer desde el día uno

- Ocupación actual y promedio del patio.
- Tiempo promedio de estadía por remolque.
- Rotación diaria/semanal.
- Número de movimientos internos.
- Tasa de errores de asignación detectados por validación cruzada.
- Anomalías abiertas vs. resueltas.

> Estos KPIs **justifican el sistema** ante quien lo paga.

### 11.2. Observabilidad técnica

- **Logs estructurados** con Serilog → Seq (gratis) o Application Insights.
- **Health checks** en `/health`.
- **Hangfire dashboard** para monitorear el worker de Samsara.

---

## 12. Roadmap por fases

> **Resumen ejecutivo del roadmap macro.** El plan detallado sprint-por-sprint está en la [sección 14.8](#148-plan-detallado-del-mvp). Esta sección existe para dar contexto a quien lee el documento de manera secuencial.

### Calendario macro

Asumiendo **1 desarrollador fullstack** trabajando en sprints de 2 semanas:

| Fase | Sprints | Semanas | Meses | Entregable principal |
|---|---|---|---|---|
| **1. Cimientos** | 1-9 | 18 | ~4 | Backend + auth + autorización por yard + tablero estático con layout cargado vía JSON |
| **2. Operación** | 10-22 | 28 | ~7 | Asignación con QR + registro manual + ingesta Samsara + anomalías + dashboard + acciones de YardManager |
| **3. Avanzado** | 23-31 | 18 | ~4.5 | Editor visual de layout + outbox offline en PWA + integraciones (consultas + webhooks) |
| **4. Estabilización** | 32-41 | 20 | ~5 | Performance budget + observabilidad + DR/LFPDPPP + runbooks + Go-Live |
| **Total** | **~41** | **~84** | **~20** | Sistema operativo completo en producción |

> **Nota post-auditoría funcional + validación operativa + auditoría multi-agente + revisión arquitectónica de cimientos transversales:** el plan original era de 39 sprints. Se agregaron Sprint 2.5 (Patterns transversales y observabilidad — revisión arquitectónica), Sprint 4.5 (UI gestión usuarios — auditoría H5), Sprint 11.5 (registro de trailer en campo, F8), Sprint 14.5 (sync de catálogo de trailers con Samsara, post-validación), Sprint 18.5 (acciones del YardManager, F5), Sprint 21.5 (Modo caseta, post-validación operativa), Sprint 33.5 (Panel de configuración Settings — auditoría H6). Se eliminaron pre-registros de Sprint 31 (-1) y simplificó Sprint 36 (~0.3-0.4 sprints liberados). Plan neto: **+6 sprints** (~22-23 meses calendario en lugar de 18).

### Hitos de validación

Cada ~9 sprints hay un hito explícito de validación con el cliente para detectar desvíos a tiempo:

- **Hito 1 (Sprint 9, mes 4):** cimientos validados (tablero estático funcional).
- **Hito 2 (Sprint 22, mes 11):** operación validada (asignación QR + Samsara funcionando + acciones de YardManager). **Punto de no retorno técnico.**
- **Hito 3 (Sprint 32, mes 15):** funcional validado (editor + offline + integraciones).
- **Go-Live (Sprint 41, mes 20):** sistema en producción.

### Política de cambios al alcance

Detallada en sección 14.8.11. Resumen: cambios menores absorbidos en buffer; cambios moderados negociados explícitamente con ajuste de calendario; cambios mayores replantean alcance del MVP.

> Para detalle sprint-por-sprint, dependencias técnicas, criterios de "Done" y análisis de riesgos, ver [sección 14.8](#148-plan-detallado-del-mvp).

---

## 13. Decisiones cerradas del proyecto

### 13.1. Naturaleza del producto

| Aspecto | Decisión | Implicación |
|---|---|---|
| **Modelo de operación** | ✅ Sistema interno del cliente, deployment-per-customer | Cada cliente (1 actual, 2-3 futuros) tiene su propia instancia separada (BD, app, URL). Sin multi-tenancy en código. |
| **Multi-yard por instancia** | ✅ El cliente puede tener varios patios | Las apps muestran selector de yard. Las queries cross-yard son comunes. |
| **Permisos por yard** | ✅ Cada usuario tiene acceso a uno o varios yards | Modelo `UserYardAccess` con rol por yard. Detalle en 14.4. |
| **Layout versionado** | ✅ Cada yard tiene `LayoutVersion`s en el tiempo | Reconfiguraciones puntuales en ventana de mantenimiento. Modelo SCD2 para histórico exacto. Detalle en 14.5. |
| **Integraciones con TMS/WMS/ERP del cliente** | ✅ Capa de integración punto a punto | API con secreto compartido + webhooks salientes con HMAC. Configurada por instancia. Detalle en 14.6. |
| **Tipos de remolque** | ✅ Enum hardcoded + campo libre `CustomType` | DryBox, Reefer, Flatbed, Tanker, Other. Catálogo extensible queda como roadmap futuro si lo amerita. |
| **Idiomas** | ✅ `es-MX` y `en-US` en fase 1 | Arquitectura preparada para más. |
| **Zonas horarias** | ✅ Multi-zona horaria | Cada `Yard` tiene su `TimeZone`; el backend persiste todo en UTC. |

### 13.2. Decisiones del negocio (heredadas, vigentes)

| Pregunta | Respuesta | Implicación |
|---|---|---|
| ¿Volumen de asignaciones simultáneas? | **Bajo** | Concurrencia optimista con `RowVersion`. Sin estrategias de bloqueo sofisticadas. |
| ¿Conectividad WiFi/celular en el patio? | **Sí, con cortes esporádicos** | Offline tolerante con outbox cliente. |
| ¿Dispositivos GPS soportados? | **Samsara como primer proveedor** | Adaptador genérico para que en el futuro se sumen otros. |
| ¿Histórico exacto del layout? | **Sí, requerido para auditoría y disputas** | Modelo SCD2 con `LogicalZoneId` + `LayoutSnapshot` JSON. |
| ¿Múltiples miembros del personal de patio en mismo patio? | **Sí (`YardManager` + `Operator`s)** | SignalR con grupos por yard para sincronización en vivo. |

### 13.3. Decisiones técnicas — Backend

| Decisión | Estado | Razón / Implicación |
|---|---|---|
| **Stack base** | ✅ Cerrada | .NET 9 + ASP.NET Core + EF Core 9. |
| **Base de datos** | ✅ Cerrada | SQL Server 2022 + NetTopologySuite + índices `GEOGRAPHY_AUTO_GRID`. |
| **Arquitectura** | ✅ Cerrada | Clean Architecture ligera + CQRS con MediatR + Result pattern. Detalle en 14.2. |
| **Endpoints diferenciados** | ✅ Cerrada | `/api/v1/...` (apps del cliente), `/api/integrations/...` (sistemas externos del cliente). |
| **Autorización** | ✅ Cerrada | Roles globales + permisos por yard (`UserYardAccess`). Detalle en 14.4. |
| **Background jobs** | ✅ Cerrada | Hangfire (storage en SQL Server, dashboard incluido). |
| **Tiempo real** | ✅ Cerrada | SignalR con grupos por `YardId` para sincronización entre `YardManager` y `Operator`s. |
| **Idempotencia** | ✅ Cerrada | Doble protección: middleware HTTP + behavior MediatR, mismo store con clave `ClientUuid`. |
| **Errores HTTP** | ✅ Cerrada | RFC 7807 ProblemDetails + códigos tipados (`Zone.AlreadyOccupied`, etc.). |
| **Outbox transaccional para integraciones** | ✅ Cerrada | Tabla `IntegrationOutbox` + worker Hangfire con retries y dead-letter. Detalle en 14.6. |
| **Cifrado de credenciales** | ✅ Cerrada | Azure Key Vault (o equivalente) para credenciales de integraciones. |

### 13.4. Decisiones técnicas — Frontend

| Decisión | Estado | Razón / Implicación |
|---|---|---|
| **Framework** | ✅ Cerrada | Angular 18+ con standalone components y signals. |
| **Apps frontend** | ✅ Cerrada | Dos apps en un monorepo Nx: `yms-web` (`Operator` en oficina, `YardManager`, `Viewer`, `Admin`) y `yms-mobile` (`Operator` en campo, principalmente). Las funciones de admin viven dentro de `yms-web` con acceso solo para rol `Admin`. |
| **State management** | ✅ Cerrada | NgRx Signal Store. |
| **Autenticación cliente** | ✅ Cerrada | JWT en memoria + refresh token en cookie `httpOnly`. |
| **Mutaciones / offline** | ✅ Cerrada | Toda mutación pasa por `OutboxService` con `Idempotency-Key` generado en cliente. |
| **UI / estilos** | ✅ Cerrada | Tailwind + design system propio en `libs/shared/ui`. Sin Material/PrimeNG. |
| **Estructura del repo** | ✅ Cerrada | Monorepo Nx (`apps/yms-web`, `apps/yms-mobile`, `libs/*`). |
| **Tablero del patio** | ✅ Cerrada | SVG nativo (renderiza ~10-20 zonas como polígonos con contadores agregados de trailers). Migración a Canvas/WebGL no aplicaría salvo cambio drástico de modelo. |
| **Mapa geográfico** | ✅ Cerrada | Leaflet con tiles satelitales. |
| **Persistencia local** | ✅ Cerrada | IndexedDB vía Dexie.js. |
| **Comunicación tiempo real** | ✅ Cerrada | `@microsoft/signalr` con reconexión automática. |
| **Multi-idioma** | ✅ Cerrada | `@angular/localize`, default `es-MX`, build separado por locale. |

### 13.5. Decisiones técnicas — Seguridad

| Decisión | Estado | Razón / Implicación |
|---|---|---|
| **Identidad de usuario** | ✅ Cerrada | JWT incluye claims de `sub`, `global_role`. Permisos por yard se resuelven server-side via `UserYardAccess`. |
| **Auditoría** | ✅ Cerrada | Tabla `AuditLog` registra acciones sensibles (cambios de layout, configuración de integraciones, cambios de permisos). |
| **Aislamiento SignalR** | ✅ Cerrada | Cada conexión se une a grupos `yard:{id}` solo de yards a los que tiene acceso. |
| **Rate limiting** | ✅ Cerrada | Por usuario y por IP. Protección contra abuso, no monetización. |
| **Cifrado en reposo** | ✅ Cerrada | TDE habilitado en SQL Server, AES-GCM para secretos en Key Vault. |
| **Cifrado en tránsito** | ✅ Cerrada | TLS 1.3 obligatorio. |
| **Compliance LFPDPPP** | ✅ Cerrada | Derechos ARCO, mascarado, retention de audit log 5 años. Detalle en 14.13. |

### 13.6. Triggers de re-evaluación arquitectónica

Decisiones cerradas hoy que conviene **reabrir** si se cumple alguna condición:

| Decisión actual | Reabrir si... | Cambio probable |
|---|---|---|
| Deployment-per-customer | Aparecen muchos clientes (>5) y mantener instancias se vuelve costoso. | Migrar a multi-tenant lógico (mucho trabajo, pero la base de código actual ya separa concerns). |
| SVG para tablero | Si en el futuro el modelo cambia y se introduce una unidad sub-zona (cajones físicos, p.ej.) el render podría exceder presupuesto. | Migrar a Canvas o WebGL (PixiJS, three.js). Contrato del componente no cambia. |
| Eventos in-process + Outbox SQL | Volumen de eventos a integraciones supera ~10k/día sostenido o latencia es crítica. | Migrar el outbox a un broker dedicado (Azure Service Bus, RabbitMQ). |
| Polling de Samsara cada 30-60 s | Latencia percibida muy alta o cuota de API queda corta. | Activar webhooks de Samsara como mecanismo principal; polling como red de seguridad. |
| Hangfire con storage en SQL Server | Volumen de jobs supera 10k/día o necesitamos delays sub-segundo. | Hangfire Pro con Redis storage, o broker dedicado. |
| Layout versionado SCD2 | Reconfiguraciones se vuelven mucho más frecuentes (mensuales) o el patio empieza a operar 24/7. | El modelo ya soporta ambos casos; solo se ajustaría el flow de publicación. |
| Una sola app para personal del cliente (`yms-web`) | El admin requiere herramientas muy diferentes a las del personal de patio. | Separar en `yms-admin` (interna del cliente) cuando lo justifique la complejidad de la UI. |

> Estas se reabren cuando aplica, **no antes**. Optimizar antes de tiempo es deuda técnica al revés.

---

## 14. Próximos pasos / Pendientes de desarrollo

Las siguientes secciones se irán agregando a este documento conforme se profundice en cada tema. **Pendientes de decidir cuál abordar primero:**

### ✅ 14.1. Bootstrap del proyecto y migración inicial

Esta sección define **cómo arrancar el proyecto desde cero** consolidando el schema con multi-yard y layout versionado en una migración inicial única.

> **Fuentes del schema (autoridad):**
> - **Modelo de datos**: sección 8.2 (consolidada).
> - **Detalles autorización por yard**: sección 14.4.
> - **Detalles layout versionado**: sección 14.5.
> - **Detalles integraciones**: sección 14.6.
>
> Esta sección **no duplica** el código de entidades; remite a las secciones autoritativas. Aquí solo va lo específico de bootstrap: estructura de proyectos, configuración inicial, comandos para arrancar, y una migración inicial **única** que crea todas las tablas en orden correcto.

#### 14.1.1. Estructura de proyectos

Solución con **separación en capas** (Clean Architecture ligera):

```
YMS.sln
├── src/
│   ├── YMS.Domain/                 ← Entidades, enums, eventos de dominio
│   ├── YMS.Application/            ← Casos de uso, MediatR handlers, validaciones
│   ├── YMS.Infrastructure/         ← DbContext, EF Core, Samsara client, Hangfire jobs
│   ├── YMS.Api/                    ← ASP.NET Core (Controllers + SignalR Hubs)
│   └── YMS.Integrations.*/         ← Conectores plug-in (un proyecto por sistema externo)
└── tests/
    ├── YMS.Domain.Tests/
    ├── YMS.Application.Tests/
    └── YMS.Infrastructure.Tests/   ← Testcontainers con SQL Server real
```

**Dependencias** (regla: las flechas solo van hacia adentro):

```
Api → Application → Domain
Api → Infrastructure → Application → Domain
Infrastructure → Domain
Integrations.* → Infrastructure (vía interfaces) + Application (vía contratos)
```

#### 14.1.2. Convenciones generales

| Convención | Regla |
|---|---|
| **IDs primarios** | `Guid` con `Guid.CreateVersion7()` (.NET 9). |
| **Naming de tablas** | Singular en PascalCase (`Trailer`, `Zone`, `Yard`). |
| **Naming de columnas** | PascalCase (`CreatedAt`, `SamsaraDeviceId`). |
| **Naming de interfaces** | `I<NombreConcepto>` sin prefijos `App`/`Yard` salvo colisión real. Ej: `ICurrentUser`, `IRealtimeNotifier`, `IPasswordHasher`, `ISecretEncryptor`. |
| **Enums en BD** | Almacenados como **string** (`nvarchar`), no como `int`. |
| **Concurrencia** | `RowVersion` en `Yard`, `LayoutVersion`, `Zone`, `Trailer`, `Assignment`, `IntegrationCredential`. |
| **Auditoría** | Clase base `AuditableEntity` + `AuditableEntityInterceptor` en `SaveChanges`. |
| **Soft delete** | Solo en entidades específicamente marcadas (`Trailer`); el resto append-only o cascade hard-delete. |
| **Geometrías** | `Point` y `Polygon` de NetTopologySuite con **SRID 4326** (WGS84). En NTS, `new Point(X=longitud, Y=latitud)` (estándar OGC). |
| **Strings** | Longitudes explícitas en Fluent API. Sin `nvarchar(max)` por defecto. |
| **JSON** | `nvarchar(max)` con métodos `JSON_VALUE`/`JSON_QUERY` cuando se filtra. |
| **Filtros explícitos en handlers** | Los filtros por yard se aplican explícitamente en handlers vía `ICurrentUser.GetAccessibleYardIdsAsync()`. **No se usan global query filters multi-tenant** porque no existe tenancy. |

#### 14.1.3. Clases base del dominio

```csharp
// src/YMS.Domain/Common/AuditableEntity.cs
namespace YMS.Domain.Common;

public abstract class AuditableEntity
{
    public Guid Id { get; protected set; } = Guid.CreateVersion7();
    public DateTime CreatedAt { get; private set; }
    public Guid? CreatedByUserId { get; private set; }
    public DateTime? UpdatedAt { get; private set; }
    public Guid? UpdatedByUserId { get; private set; }

    private readonly List<IDomainEvent> _domainEvents = new();
    public IReadOnlyCollection<IDomainEvent> DomainEvents => _domainEvents.AsReadOnly();
    protected void RaiseEvent(IDomainEvent evt) => _domainEvents.Add(evt);
    public void ClearDomainEvents() => _domainEvents.Clear();

    internal void SetCreated(DateTime at, Guid? byUserId)
    {
        CreatedAt = at;
        CreatedByUserId = byUserId;
    }

    internal void SetUpdated(DateTime at, Guid? byUserId)
    {
        UpdatedAt = at;
        UpdatedByUserId = byUserId;
    }
}

public interface ISoftDeletable
{
    bool IsDeleted { get; }
    DateTime? DeletedAt { get; }
}
```

> **Como el sistema es deployment-per-customer, no existe `TenantEntity` ni `TenantId`.** Todas las entidades heredan directamente de `AuditableEntity`. La autorización por yard se aplica en handlers explícitamente vía `ICurrentUser` (sección 14.4), no con filtros globales EF Core.

#### 14.1.4. Migración inicial — orden de creación de tablas

La migración inicial (`InitialSchema`) crea **todas** las tablas en una sola operación. El orden importa por las FKs:

```
1. User                              (raíz, sin FKs salientes)
2. UserYardAccess                    (FK → User, Yard) — se crea después de Yard
3. Setting                           (sin FKs salientes)
4. AuditLog                          (FK opcional → User)
5. Yard                              (sin FKs salientes; ActiveLayoutVersionId NULL inicialmente)
6. LayoutVersion                     (FK → Yard; ParentVersionId self-FK)
7. Zone                              (FK → LayoutVersion, Yard)
8. LayoutSnapshot                    (FK → Yard)
10. LayoutDraft                       (FK → Yard, User; un activo por yard via UNIQUE FILTERED)
11. Trailer                          (CurrentYardId opcional → Yard)
12. Assignment                       (FK → Trailer, LayoutVersion, Yard)
13. MovementEvent                    (FK → Trailer; opcional → Yard, LayoutVersion)
14. Anomaly                          (FK → Trailer, Yard)
15. ShipmentDocument                  (FK → Zone, Yard)
16. ExternalIdentity                 (sin FKs)
17. IntegrationCredential            (sin FKs)
18. WebhookSubscription              (sin FKs)
19. IntegrationOutbox                (sin FKs)
20. WebhookDelivery                  (FK → WebhookSubscription, IntegrationOutbox)
21. PendingOperationLog              (FK → User)
22. RefreshToken                      (FK → User)
23. SamsaraIngestionQueue            (sin FKs, idempotencia por UNIQUE (DeviceId, OccurredAt))
24. IdempotencyKey                   (sin FKs; ver 14.2.10)

Después de las tablas:
  - Spatial indexes (GEOGRAPHY_AUTO_GRID) — sección 7.4
  - Filtered unique indexes (Assignment activo, Trailer.Number not deleted, UserYardAccess activo)
  - CHECK constraints (Zone.Status consistency)
  - FK Yard → ActiveLayoutVersionId (después de crear LayoutVersion)
  - Seed: 1 User Admin inicial con password forzando cambio en primer login
```

#### 14.1.5. Generación y aplicación

```bash
# 1. Crear los proyectos
dotnet new sln -n YMS
dotnet new classlib -n YMS.Domain         -o src/YMS.Domain
dotnet new classlib -n YMS.Application    -o src/YMS.Application
dotnet new classlib -n YMS.Infrastructure -o src/YMS.Infrastructure
dotnet new webapi   -n YMS.Api            -o src/YMS.Api

# 2. Paquetes (lista completa en 14.2.15)
dotnet add src/YMS.Infrastructure package Microsoft.EntityFrameworkCore.SqlServer
dotnet add src/YMS.Infrastructure package Microsoft.EntityFrameworkCore.SqlServer.NetTopologySuite
dotnet add src/YMS.Infrastructure package NetTopologySuite
dotnet add src/YMS.Infrastructure package Hangfire.AspNetCore
dotnet add src/YMS.Infrastructure package Hangfire.SqlServer
dotnet add src/YMS.Infrastructure package Polly

# 3. Herramienta EF Core
dotnet tool install --global dotnet-ef --version 9.*

# 4. Migración inicial UNIFICADA
dotnet ef migrations add InitialSchema \
    --project src/YMS.Infrastructure \
    --startup-project src/YMS.Api \
    --output-dir Persistence/Migrations

# 5. Editar la migración para añadir SQL manual (índices espaciales,
#    índices filtrados, check constraints, seeds). Detalle en 14.1.6.

# 6. Aplicar
dotnet ef database update \
    --project src/YMS.Infrastructure \
    --startup-project src/YMS.Api

# 7. Para staging/prod: generar script idempotente
dotnet ef migrations script --idempotent \
    --project src/YMS.Infrastructure \
    --startup-project src/YMS.Api \
    --output ./deploy/migrations/InitialSchema.sql
```

#### 14.1.6. SQL manual obligatorio en la migración inicial

EF Core **no genera** los siguientes elementos. Se añaden al método `Up()` de la migración con `migrationBuilder.Sql(...)`:

##### Índices espaciales (uno por cada columna geography)

```sql
CREATE SPATIAL INDEX SIX_Yard_Boundary
ON [Yard]([Boundary])
USING GEOGRAPHY_AUTO_GRID
WITH (CELLS_PER_OBJECT = 16);

CREATE SPATIAL INDEX SIX_Zone_Polygon
ON [Zone]([Polygon])
USING GEOGRAPHY_AUTO_GRID
WITH (CELLS_PER_OBJECT = 16);

CREATE SPATIAL INDEX SIX_Zone_Centroid
ON [Zone]([Center])
USING GEOGRAPHY_AUTO_GRID
WITH (CELLS_PER_OBJECT = 16);

CREATE SPATIAL INDEX SIX_Trailer_LastKnownPosition
ON [Trailer]([LastKnownPosition])
USING GEOGRAPHY_AUTO_GRID
WITH (CELLS_PER_OBJECT = 16);

CREATE SPATIAL INDEX SIX_MovementEvent_Position
ON [MovementEvent]([Position])
USING GEOGRAPHY_AUTO_GRID
WITH (CELLS_PER_OBJECT = 16);
```

##### Índices únicos filtrados

```sql
-- Solo un Assignment activo por trailer
CREATE UNIQUE INDEX UX_Assignment_ActivePerTrailer
ON [Assignment]([TrailerId])
WHERE [Status] IN ('Pending', 'Confirmed');

-- Solo un Assignment activo por zona
CREATE UNIQUE INDEX UX_Assignment_ActivePerZone
ON [Assignment]([ZoneId])
WHERE [Status] IN ('Pending', 'Confirmed');

-- Trailer.Number único entre los NO eliminados
CREATE UNIQUE INDEX UX_Trailer_Number
ON [Trailer]([Number])
WHERE [IsDeleted] = 0;

-- LayoutVersion: solo una Published por yard
CREATE UNIQUE INDEX UX_LayoutVersion_OnePublishedPerYard
ON [LayoutVersion]([YardId])
WHERE [Status] = 'Published';

-- ShipmentDocument: solo una activa por zona
CREATE UNIQUE INDEX UX_ShipmentDocument_ActivePerZone
ON [ShipmentDocument]([ZoneId])
WHERE [Status] = 'Active';

-- UserYardAccess: solo un acceso activo por (User, Yard)
CREATE UNIQUE INDEX UX_UserYardAccess_OneActivePerUserYard
ON [UserYardAccess]([UserId], [YardId])
WHERE [RevokedAt] IS NULL;

-- IntegrationOutbox: lookup eficiente del worker
CREATE INDEX IX_IntegrationOutbox_WorkerLookup
ON [IntegrationOutbox]([Status], [NextAttemptAt])
WHERE [Status] IN ('Pending', 'Processing');
```

##### CHECK constraints

```sql
-- Coherencia entre Zone.Status y CurrentAssignmentId
ALTER TABLE [Zone] ADD CONSTRAINT CK_Zone_AssignmentConsistency
CHECK (
    ([Status] = 'Occupied' AND [CurrentAssignmentId] IS NOT NULL)
    OR
    ([Status] <> 'Occupied' AND [CurrentAssignmentId] IS NULL)
);

-- Coherencia: si MovementEvent tiene NewZoneId, debe tener LayoutVersionId
ALTER TABLE [MovementEvent] ADD CONSTRAINT CK_MovementEvent_LayoutWithZone
CHECK (
    ([NewZoneId] IS NULL AND [PreviousZoneId] IS NULL)
    OR
    [LayoutVersionId] IS NOT NULL
);

-- AuditLog: UserId puede ser NULL para acciones del sistema (jobs, anomaly detection)
-- No requiere CHECK constraint adicional.
```

##### Seed inicial — usuario administrador

```sql
-- Genera password aleatorio en deploy script. Aquí placeholder:
INSERT INTO [User] (Id, Username, Email, PasswordHash, FullName,
                    GlobalRole, IsActive, CreatedAt)
VALUES (NEWID(), 'admin', 'admin@cliente.local',
        '$argon2id$<placeholder—replace at deploy>',
        'Administrador del Sistema',
        'Admin', 1, GETUTCDATE());
```

> El password real se inyecta vía variable de entorno y secreto de deploy. El primer login fuerza cambio de password.

#### 14.1.7. Seed de datos para desarrollo

Para entornos `Development`, un seeder crea un yard demo, una versión inicial de layout publicada, y usuarios de prueba:

```csharp
// src/YMS.Infrastructure/Persistence/DevSeeder.cs
public static class DevSeeder
{
    public static async Task SeedAsync(YardDbContext db, CancellationToken ct = default)
    {
        if (await db.Users.AnyAsync(ct)) return;

        // 1. Usuarios
        var admin = new User("admin", "admin@cliente.local",
                             "<hash>", "Admin Demo", GlobalRole.Admin);
        var op = new User("op1", "op1@cliente.local",
                          "<hash>", "Patiero 1", GlobalRole.Operator);
        db.Users.AddRange(admin, op);
        await db.SaveChangesAsync(ct);

        // 2. Yard + LayoutVersion v1 + Zonas
        var yard = CreateDemoYard();
        db.Yards.Add(yard);
        await db.SaveChangesAsync(ct);

        // 3. Acceso del personal de patio al yard demo (admin no necesita)
        db.UserYardAccess.Add(new UserYardAccess(op.Id, yard.Id, YardRole.Operator, admin.Id));

        var v1 = LayoutVersion.CreateInitial(yard.Id);
        db.LayoutVersions.Add(v1);
        await db.SaveChangesAsync(ct);

        var zones = CreateDemoZones(yard, v1);
        db.Zones.AddRange(zones);

        var zonas = CreateDemoZones(yard, v1, zones);
        db.Zones.AddRange(zones);

        // Publicar la versión inicial
        v1.Publish(admin.Id, "Layout inicial generado por seeder");
        yard.SetActiveLayoutVersion(v1.Id);

        await db.SaveChangesAsync(ct);
    }

    // Métodos privados para construir geometría demo en Sonora...
}
```

#### 14.1.8. Verificación post-migración

Tras aplicar la migración, ejecutar estas queries para validar:

```sql
-- 1. Índices espaciales presentes
SELECT i.name, t.name AS TableName
FROM sys.indexes i
INNER JOIN sys.tables t ON i.object_id = t.object_id
WHERE i.type_desc = 'SPATIAL';
-- Esperado: 5 filas (Yard.Boundary, Zone.Polygon, Zone.Centroid, Trailer.LastKnownPosition, MovementEvent.Position)

-- 2. Índices únicos filtrados
SELECT name, has_filter, filter_definition
FROM sys.indexes
WHERE has_filter = 1 AND name LIKE 'UX_%';

-- 3. CHECK constraints
SELECT name, definition
FROM sys.check_constraints
WHERE name LIKE 'CK_%';

-- 4. Verificar que la query de tablero responde correctamente
-- (ejecutar desde test de integración con datos demo)
```

#### 14.1.9. Criterios de aceptación de la migración inicial

La migración se considera completa cuando:

- [ ] Todas las tablas listadas en 14.1.4 existen.
- [ ] Todas las FKs configuradas con `ReferentialAction` apropiada.
- [ ] **5 índices espaciales** presentes (Yard.Boundary, Zone.Polygon, Zone.Centroid, Trailer.LastKnownPosition, MovementEvent.Position).
- [ ] **Índices únicos filtrados** presentes (Assignment×2, Trailer.Number, LayoutVersion, ShipmentDocument, UserYardAccess, LayoutDraft, SamsaraIngestionQueue).
- [ ] CHECK constraints presentes (Zone.AssignmentConsistency, MovementEvent.LayoutWithZone).
- [ ] 1 User Admin sembrado con password forzando cambio en primer login.
- [ ] DevSeeder crea datos demo en `Development` sin errores.

##### Test bloqueante de spatial indexes

```csharp
[Test]
[Category("Integration")]
public async Task Migration_Creates_All_Required_Spatial_Indexes()
{
    using var scope = _services.CreateScope();
    var db = scope.ServiceProvider.GetRequiredService<YardDbContext>();

    var indexes = await db.Database
        .SqlQuery<string>(
            $"SELECT name FROM sys.indexes WHERE type_desc = 'SPATIAL' ORDER BY name")
        .ToListAsync();

    Assert.That(indexes, Is.EquivalentTo(new[]
    {
        "SIX_MovementEvent_Position",
        "SIX_Zone_Centroid",
        "SIX_Trailer_LastKnownPosition",
        "SIX_Yard_Boundary",
        "SIX_Zone_Polygon"
    }), "Faltan o sobran spatial indexes. Sin ellos, el geofencing y snap-to-nearest hacen full scan.");
}
```

> Este test debe ser **bloqueante** en CI: sin spatial indexes, el sistema funciona pero con performance degradada de forma silenciosa hasta que el volumen lo expone.
- [ ] Tests de integración (`YMS.Infrastructure.Tests`) pasan con Testcontainers.
- [ ] Aplicación arranca y responde a `/health` con status `Healthy`.

### ✅ 14.2. Arquitectura técnica del backend

> **Esta sección integra layout versionado y autorización por yard como parte natural de la arquitectura.** Los detalles específicos de autorización están en sección 14.4. Cualquier ejemplo de comando/handler en esta sección asume que `ICurrentUser` está resuelto y se aplica autorización por yard cuando corresponde.

Esta sección define **cómo se organiza el código backend, qué patrones se usan y cómo fluye una request** desde que entra al API hasta que regresa al cliente. La meta es que cualquier desarrollador del equipo entienda dónde va cada cosa y por qué, sin tener que adivinar.

#### 14.2.1. Principios de diseño

| Principio | Aplicación concreta en este proyecto |
|---|---|
| **Separación de capas** | Domain no conoce a Application, Application no conoce a Infrastructure. Las dependencias apuntan hacia el dominio. |
| **CQRS ligero** | Comandos (writes) y queries (reads) separados. Comandos pasan por dominio + transacción; queries leen directo (incluso bypass de EF si conviene). |
| **Mediator pattern** | MediatR como bus de comandos/queries internos. Los controllers son delgados: traducen HTTP → comando, ejecutan, devuelven. |
| **Pipeline de cross-cutting** | Validación, logging, transacción, autorización viven en `IPipelineBehavior<,>` de MediatR, no dispersos en cada handler. |
| **Result pattern** | Los handlers devuelven `Result<T>` (éxito/error tipado), no lanzan excepciones para flujo de negocio. Excepciones solo para errores inesperados. |
| **Idempotencia first-class** | Toda mutación importante acepta una `Idempotency-Key` y el sistema garantiza que un retry produce el mismo resultado. |
| **Observabilidad por defecto** | Cada request tiene `CorrelationId`. Logs estructurados. Health checks. Métricas. |
| **Failure modes explícitos** | Errores se modelan como tipos (`TrailerAlreadyRegistered`, `TrailerNotFound`, etc.), no como strings. Cliente puede actuar sobre cada caso. |

#### 14.2.2. Mapa completo de capas

```
┌─────────────────────────────────────────────────────────────────────┐
│                         YMS.Api                                      │
│  ┌────────────────────────────────────────────────────────────┐    │
│  │  Middlewares (orden importa):                               │    │
│  │    1. Exception handler                                     │    │
│  │    2. Correlation ID                                        │    │
│  │    3. Request/Response logging                              │    │
│  │    4. Authentication (JWT)                                  │    │
│  │    5. Authorization                                         │    │
│  │    6. Idempotency                                           │    │
│  │    7. Rate limiting                                         │    │
│  │  ─────────────────────────────────────────────             │    │
│  │  Controllers (delgados) + SignalR Hubs                      │    │
│  │  Filters: ModelValidation, ETag, FluentValidation auto      │    │
│  └────────────────────────────────────────────────────────────┘    │
│                            │                                         │
│                            ▼ MediatR.Send(command/query)            │
└─────────────────────────────────────────────────────────────────────┘
┌─────────────────────────────────────────────────────────────────────┐
│                       YMS.Application                                │
│  ┌────────────────────────────────────────────────────────────┐    │
│  │  Pipeline behaviors (orden importa):                        │    │
│  │    1. LoggingBehavior                                       │    │
│  │    2. ValidationBehavior (FluentValidation)                 │    │
│  │    3. AuthorizationBehavior (policies por comando)          │    │
│  │    4. IdempotencyBehavior (solo comandos)                   │    │
│  │    5. TransactionBehavior (solo comandos)                   │    │
│  │    6. PerformanceBehavior (alerta si >500 ms)              │    │
│  └────────────────────────────────────────────────────────────┘    │
│  Commands + CommandHandlers   Queries + QueryHandlers               │
│  DTOs   Validators   Mappers   Domain event handlers                │
└─────────────────────────────────────────────────────────────────────┘
┌─────────────────────────────────────────────────────────────────────┐
│                          YMS.Domain                                  │
│  Entities + Value Objects + Domain Events + Domain Services         │
│  Sin dependencias externas (excepto NetTopologySuite)               │
└─────────────────────────────────────────────────────────────────────┘
┌─────────────────────────────────────────────────────────────────────┐
│                     YMS.Infrastructure                               │
│  EF Core (DbContext, Configurations, Migrations, Interceptors)      │
│  Repositorios (si los hay) + UnitOfWork                             │
│  Samsara client + Hangfire jobs + SignalR notifiers                 │
│  External: storage, email, etc.                                     │
└─────────────────────────────────────────────────────────────────────┘
```

#### 14.2.3. Estructura de carpetas detallada

```
src/
├── YMS.Domain/
│   ├── Common/                  ← AuditableEntity, IDomainEvent, ValueObject base
│   ├── Entities/                ← Yard, Zone, Trailer, etc.
│   ├── ValueObjects/            ← (futuro: TrailerNumber, ZoneCode tipados)
│   ├── Events/                  ← TrailerEnteredYard, EntryRegistered, etc.
│   ├── Enums/
│   ├── Exceptions/              ← DomainException, InvariantViolation
│   └── Abstractions/            ← Interfaces que el dominio expone (ej. IClock)
│
├── YMS.Application/
│   ├── Common/
│   │   ├── Behaviors/           ← Pipeline behaviors de MediatR
│   │   ├── Exceptions/          ← ValidationException, NotFoundException, etc.
│   │   ├── Models/              ← Result<T>, PagedList<T>, Error
│   │   ├── Interfaces/          ← IApplicationDbContext, ICurrentUser, etc.
│   │   ├── Mappings/            ← Profiles de Mapster (o AutoMapper)
│   │   └── Security/            ← AuthorizeAttribute custom, RequirePermission
│   ├── Trailers/
│   │   ├── Commands/
│   │   │   ├── RegisterEntry/
│   │   │   │   ├── RegisterEntryCommand.cs
│   │   │   │   ├── RegisterEntryCommandHandler.cs
│   │   │   │   ├── RegisterEntryCommandValidator.cs
│   │   │   │   └── RegisterEntryResult.cs
│   │   │   ├── ConfirmEntry/
│   │   │   ├── RegisterExit/
│   │   │   └── RegisterTrailer/
│   │   └── Queries/
│   │       ├── GetTrailerById/
│   │       ├── SearchTrailers/
│   │       └── GetTrailerHistory/
│   ├── Zones/
│   ├── Yards/
│   ├── Anomalies/
│   ├── Dashboards/
│   └── EventHandlers/           ← Handlers de eventos de dominio (notificaciones, etc.)
│
├── YMS.Infrastructure/
│   ├── Persistence/
│   │   ├── YardDbContext.cs
│   │   ├── Configurations/
│   │   ├── Interceptors/        ← AuditInterceptor, DispatchDomainEventsInterceptor
│   │   ├── Migrations/
│   │   └── Repositories/        ← (si terminan haciendo falta)
│   ├── Identity/                ← JWT, password hashing, current user
│   ├── Idempotency/             ← IIdempotencyStore (SQL Server)
│   ├── Samsara/                 ← Cliente HTTP + DTOs + worker
│   ├── Realtime/                ← Implementaciones de notificadores SignalR
│   ├── BackgroundJobs/          ← Hangfire jobs (anomaly detection, etc.)
│   └── DependencyInjection.cs   ← AddInfrastructure(IServiceCollection)
│
└── YMS.Api/
    ├── Controllers/
    │   ├── TrailersController.cs
    │   ├── ZonesController.cs
    │   ├── YardsController.cs
    │   └── AnomaliesController.cs
    ├── Hubs/
    │   └── YardHub.cs
    ├── Middlewares/
    │   ├── ExceptionHandlingMiddleware.cs
    │   ├── CorrelationIdMiddleware.cs
    │   └── IdempotencyMiddleware.cs
    ├── Filters/
    │   ├── ETagFilter.cs
    │   └── ValidationFilter.cs
    ├── Endpoints/               ← (si se prefiere Minimal APIs en algún caso)
    ├── Configuration/           ← Extension methods para Program.cs
    ├── Program.cs
    └── appsettings.json
```

#### 14.2.4. Patrón Result + Errores tipados

Las excepciones son **caras** (stack traces, allocation) y mezclan flujo de control con condiciones de error normales. Para resultados de negocio se usa un `Result<T>`:

```csharp
// src/YMS.Application/Common/Models/Error.cs
namespace YMS.Application.Common.Models;

public sealed record Error(string Code, string Message, ErrorType Type)
{
    public static readonly Error None = new(string.Empty, string.Empty, ErrorType.None);

    public static Error NotFound(string code, string message)   => new(code, message, ErrorType.NotFound);
    public static Error Validation(string code, string message) => new(code, message, ErrorType.Validation);
    public static Error Conflict(string code, string message)   => new(code, message, ErrorType.Conflict);
    public static Error Forbidden(string code, string message)  => new(code, message, ErrorType.Forbidden);
    public static Error Unexpected(string code, string message) => new(code, message, ErrorType.Unexpected);
}

public enum ErrorType { None, NotFound, Validation, Conflict, Forbidden, Unexpected }
```

```csharp
// src/YMS.Application/Common/Models/Result.cs
namespace YMS.Application.Common.Models;

public class Result
{
    public bool IsSuccess { get; }
    public bool IsFailure => !IsSuccess;
    public Error Error { get; }

    protected Result(bool isSuccess, Error error)
    {
        if (isSuccess && error != Error.None) throw new InvalidOperationException();
        if (!isSuccess && error == Error.None) throw new InvalidOperationException();
        IsSuccess = isSuccess;
        Error = error;
    }

    public static Result Success() => new(true, Error.None);
    public static Result Failure(Error error) => new(false, error);
    public static Result<T> Success<T>(T value) => new(value, true, Error.None);
    public static Result<T> Failure<T>(Error error) => new(default!, false, error);
}

public class Result<T> : Result
{
    public T Value { get; }
    internal Result(T value, bool isSuccess, Error error) : base(isSuccess, error)
    {
        Value = value;
    }
    public static implicit operator Result<T>(T value) => Success(value);
}
```

**Catálogo central de errores del dominio** (un solo lugar para mantenerlos):

```csharp
// src/YMS.Application/Common/Errors/DomainErrors.cs
public static class DomainErrors
{
    public static class Trailer
    {
        public static readonly Error NotFound = Error.NotFound(
            "Trailer.NotFound", "El remolque no existe.");
        public static readonly Error AlreadyAssigned = Error.Conflict(
            "Trailer.AlreadyAssigned", "El remolque ya tiene una asignación activa.");
        public static readonly Error NotInYard = Error.Conflict(
            "Trailer.NotInYard", "El remolque no se encuentra en el patio.");
    }

    public static class Zone
    {
        public static readonly Error NotFound = Error.NotFound(
            "Zone.NotFound", "La zona no existe.");
        public static readonly Error AlreadyOccupied = Error.Conflict(
            "Zone.AlreadyOccupied", "La zona ya está ocupada por otro remolque.");
        public static readonly Error OutOfService = Error.Conflict(
            "Zone.OutOfService", "La zona está fuera de servicio.");
    }

    public static class Assignment
    {
        public static readonly Error ConcurrencyConflict = Error.Conflict(
            "Assignment.ConcurrencyConflict",
            "La asignación fue modificada por otro usuario. Recargue e intente de nuevo.");
    }
}
```

> Estos códigos de error viajan al cliente. El frontend puede mapear `Zone.AlreadyOccupied` a una notificación específica con el mensaje correcto en el idioma del usuario.

#### 14.2.5. CQRS con MediatR

##### Comando

```csharp
// src/YMS.Application/Trailers/Commands/RegisterEntry/RegisterEntryCommand.cs
using MediatR;
using YMS.Application.Common.Models;
using YMS.Application.Common.Security;

namespace YMS.Application.Trailers.Commands.RegisterEntry;

[Authorize(Permission = "trailers.assign")]
[Idempotent]
[Transactional]
public sealed record RegisterEntryCommand(
    Guid TrailerId,
    Guid ZoneId,
    string Source,            // "Manual" | "QrScan" | "AutoSuggested"
    string? Notes
) : IRequest<Result<RegisterEntryResponse>>;

public sealed record RegisterEntryResponse(Guid AssignmentId, DateTime AssignedAt);
```

##### Validador

```csharp
// src/YMS.Application/Trailers/Commands/RegisterEntry/RegisterEntryCommandValidator.cs
using FluentValidation;

public sealed class RegisterEntryCommandValidator : AbstractValidator<RegisterEntryCommand>
{
    public RegisterEntryCommandValidator()
    {
        RuleFor(x => x.TrailerId).NotEmpty();
        RuleFor(x => x.ZoneId).NotEmpty();
        RuleFor(x => x.Source).NotEmpty()
            .Must(s => s is "Manual" or "QrScan" or "AutoSuggested")
            .WithMessage("Source debe ser Manual, QrScan o AutoSuggested.");
        RuleFor(x => x.Notes).MaximumLength(1000);
    }
}
```

##### Handler

```csharp
// src/YMS.Application/Trailers/Commands/RegisterEntry/RegisterEntryCommandHandler.cs
using MediatR;
using Microsoft.EntityFrameworkCore;
using YMS.Application.Common.Errors;
using YMS.Application.Common.Interfaces;
using YMS.Application.Common.Models;
using YMS.Domain.Entities;
using YMS.Domain.Enums;

public sealed class RegisterEntryCommandHandler
    : IRequestHandler<RegisterEntryCommand, Result<RegisterEntryResponse>>
{
    private readonly IApplicationDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly IDomainEventDispatcher _events;

    public RegisterEntryCommandHandler(IApplicationDbContext db,
        ICurrentUser currentUser, IDomainEventDispatcher events)
    {
        _db = db;
        _currentUser = currentUser;
        _events = events;
    }

    public async Task<Result<RegisterEntryResponse>> Handle(
        RegisterEntryCommand request, CancellationToken ct)
    {
        var trailer = await _db.Trailers
            .FirstOrDefaultAsync(t => t.Id == request.TrailerId, ct);
        if (trailer is null) return Result.Failure<RegisterEntryResponse>(DomainErrors.Trailer.NotFound);

        var zona = await _db.Zones
            .FirstOrDefaultAsync(s => s.Id == request.ZoneId, ct);
        if (zone is null) return Result.Failure<RegisterEntryResponse>(DomainErrors.Zone.NotFound);

        if (zone.Status == ZoneStatus.OutOfService)
            return Result.Failure<RegisterEntryResponse>(DomainErrors.Zone.OutOfService);
        if (zone.Status == ZoneStatus.Occupied)
            return Result.Failure<RegisterEntryResponse>(DomainErrors.Zone.AlreadyOccupied);

        var source = Enum.Parse<AssignmentSource>(request.Source);
        var assignment = new Assignment(trailer.Id, zona.Id, _currentUser.UserId, source, request.Notes);

        _db.Assignments.Add(assignment);
        zona.Occupy(assignment.Id);
        trailer.MarkInYard();

        // El TransactionBehavior + DispatchDomainEventsInterceptor se encargan
        // del SaveChangesAsync y de publicar eventos de dominio.
        return new RegisterEntryResponse(assignment.Id, assignment.AssignedAt);
    }
}
```

##### Query (separada del modelo de dominio)

```csharp
// src/YMS.Application/Trailers/Queries/SearchTrailers/SearchTrailersQuery.cs
public sealed record SearchTrailersQuery(
    string? Number, string? Status, int Page = 1, int PageSize = 50
) : IRequest<Result<PagedList<TrailerListItemDto>>>;

public sealed record TrailerListItemDto(
    Guid Id, string Number, string Status, string? CurrentZoneCode, DateTime? LastPositionAt);
```

```csharp
// Handler — NO usa entidades; proyecta directo a DTO
public sealed class SearchTrailersQueryHandler
    : IRequestHandler<SearchTrailersQuery, Result<PagedList<TrailerListItemDto>>>
{
    private readonly IApplicationDbContext _db;
    public SearchTrailersQueryHandler(IApplicationDbContext db) => _db = db;

    public async Task<Result<PagedList<TrailerListItemDto>>> Handle(
        SearchTrailersQuery q, CancellationToken ct)
    {
        var query = _db.Trailers.AsNoTracking();

        if (!string.IsNullOrWhiteSpace(q.Number))
            query = query.Where(t => EF.Functions.Like(t.Number, $"%{q.Number}%"));
        if (!string.IsNullOrWhiteSpace(q.Status) &&
            Enum.TryParse<TrailerStatus>(q.Status, out var status))
            query = query.Where(t => t.Status == status);

        var items = await query
            .OrderBy(t => t.Number)
            .Skip((q.Page - 1) * q.PageSize)
            .Take(q.PageSize)
            .Select(t => new TrailerListItemDto(
                t.Id, t.Number, t.Status.ToString(),
                _db.Assignments
                    .Where(a => a.TrailerId == t.Id && a.Status != AssignmentStatus.Released)
                    .Join(_db.Zones, a => a.ZoneId, s => s.Id, (a, s) => s.Code)
                    .FirstOrDefault(),
                t.LastPositionAt))
            .ToListAsync(ct);

        var total = await query.CountAsync(ct);
        return new PagedList<TrailerListItemDto>(items, total, q.Page, q.PageSize);
    }
}
```

> Nota la **regla de oro de CQRS**: las queries usan `AsNoTracking()` y proyectan a DTOs directamente. Nunca devuelven entidades de dominio.

#### 14.2.6. Pipeline behaviors (cross-cutting en Application)

Estos `IPipelineBehavior<TRequest, TResponse>` se ejecutan **alrededor** de cada handler en el orden registrado. Centralizan logging, validación, transacciones, autorización e idempotencia.

##### LoggingBehavior

```csharp
// src/YMS.Application/Common/Behaviors/LoggingBehavior.cs
public sealed class LoggingBehavior<TRequest, TResponse>
    : IPipelineBehavior<TRequest, TResponse> where TRequest : notnull
{
    private readonly ILogger<LoggingBehavior<TRequest, TResponse>> _log;
    private readonly ICurrentUser _user;

    public LoggingBehavior(ILogger<LoggingBehavior<TRequest, TResponse>> log, ICurrentUser user)
    { _log = log; _user = user; }

    public async Task<TResponse> Handle(TRequest req, RequestHandlerDelegate<TResponse> next,
        CancellationToken ct)
    {
        var name = typeof(TRequest).Name;
        using var scope = _log.BeginScope(new Dictionary<string, object?>
        {
            ["RequestName"] = name,
            ["UserId"] = _user.UserId,
            ["UserName"] = _user.Username
        });

        _log.LogInformation("→ {RequestName}", name);
        var sw = Stopwatch.StartNew();
        try
        {
            var response = await next();
            _log.LogInformation("← {RequestName} completed in {Elapsed}ms", name, sw.ElapsedMilliseconds);
            return response;
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "× {RequestName} failed after {Elapsed}ms", name, sw.ElapsedMilliseconds);
            throw;
        }
    }
}
```

##### ValidationBehavior

```csharp
public sealed class ValidationBehavior<TRequest, TResponse>
    : IPipelineBehavior<TRequest, TResponse> where TRequest : notnull
{
    private readonly IEnumerable<IValidator<TRequest>> _validators;
    public ValidationBehavior(IEnumerable<IValidator<TRequest>> validators) => _validators = validators;

    public async Task<TResponse> Handle(TRequest req, RequestHandlerDelegate<TResponse> next,
        CancellationToken ct)
    {
        if (!_validators.Any()) return await next();

        var ctx = new ValidationContext<TRequest>(req);
        var failures = (await Task.WhenAll(_validators.Select(v => v.ValidateAsync(ctx, ct))))
            .SelectMany(r => r.Errors).Where(e => e is not null).ToList();

        if (failures.Count > 0) throw new Common.Exceptions.ValidationException(failures);
        return await next();
    }
}
```

##### AuthorizationBehavior (atributo `[Authorize]` por comando/query)

```csharp
public sealed class AuthorizationBehavior<TRequest, TResponse>
    : IPipelineBehavior<TRequest, TResponse> where TRequest : notnull
{
    private readonly ICurrentUser _user;
    private readonly IAuthorizationService _authz;
    public AuthorizationBehavior(ICurrentUser user, IAuthorizationService authz)
    { _user = user; _authz = authz; }

    public async Task<TResponse> Handle(TRequest req, RequestHandlerDelegate<TResponse> next,
        CancellationToken ct)
    {
        var attrs = req.GetType().GetCustomAttributes<AuthorizeAttribute>().ToList();
        if (attrs.Count == 0) return await next();

        if (_user.UserId == Guid.Empty) throw new ForbiddenException("Usuario no autenticado.");

        foreach (var attr in attrs)
        {
            var allowed = await _authz.HasPermissionAsync(_user.UserId, attr.Permission, ct);
            if (!allowed) throw new ForbiddenException($"Permiso requerido: {attr.Permission}");
        }

        return await next();
    }
}
```

##### TransactionBehavior

Solo aplica a comandos (interfaz marcadora `ICommand`):

```csharp
public sealed class TransactionBehavior<TRequest, TResponse>
    : IPipelineBehavior<TRequest, TResponse> where TRequest : ICommand
{
    private readonly IApplicationDbContext _db;
    private readonly ILogger<TransactionBehavior<TRequest, TResponse>> _log;

    public TransactionBehavior(IApplicationDbContext db,
        ILogger<TransactionBehavior<TRequest, TResponse>> log)
    { _db = db; _log = log; }

    public async Task<TResponse> Handle(TRequest req, RequestHandlerDelegate<TResponse> next,
        CancellationToken ct)
    {
        if (_db.HasActiveTransaction) return await next();

        var strategy = _db.Database.CreateExecutionStrategy();
        return await strategy.ExecuteAsync(async () =>
        {
            await using var tx = await _db.Database.BeginTransactionAsync(ct);
            try
            {
                var response = await next();
                await _db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);
                return response;
            }
            catch (DbUpdateConcurrencyException ex)
            {
                await tx.RollbackAsync(ct);
                _log.LogWarning(ex, "Concurrency conflict in {Request}", typeof(TRequest).Name);
                throw new ConcurrencyException("La entidad fue modificada por otro usuario.");
            }
        });
    }
}
```

> ⚠️ **`CreateExecutionStrategy`** es necesario porque habilitamos `EnableRetryOnFailure` en EF Core. Sin la `strategy`, las transacciones manuales lanzan excepción.

##### IdempotencyBehavior

Solo aplica a comandos marcados con `[Idempotent]`. Detalle completo en sección **14.2.10**.

##### PerformanceBehavior

```csharp
public sealed class PerformanceBehavior<TRequest, TResponse>
    : IPipelineBehavior<TRequest, TResponse> where TRequest : notnull
{
    private const int SlowThresholdMs = 500;
    private readonly ILogger<PerformanceBehavior<TRequest, TResponse>> _log;
    public PerformanceBehavior(ILogger<PerformanceBehavior<TRequest, TResponse>> log) => _log = log;

    public async Task<TResponse> Handle(TRequest req, RequestHandlerDelegate<TResponse> next,
        CancellationToken ct)
    {
        var sw = Stopwatch.StartNew();
        var response = await next();
        sw.Stop();
        if (sw.ElapsedMilliseconds > SlowThresholdMs)
            _log.LogWarning("⚠ Slow request {Name} took {Elapsed}ms",
                typeof(TRequest).Name, sw.ElapsedMilliseconds);
        return response;
    }
}
```

##### Registro de behaviors (orden importa)

```csharp
// src/YMS.Application/DependencyInjection.cs
services.AddMediatR(cfg =>
{
    cfg.RegisterServicesFromAssembly(typeof(DependencyInjection).Assembly);
    // Orden: outermost primero
    cfg.AddBehavior(typeof(IPipelineBehavior<,>), typeof(LoggingBehavior<,>));
    cfg.AddBehavior(typeof(IPipelineBehavior<,>), typeof(ValidationBehavior<,>));
    cfg.AddBehavior(typeof(IPipelineBehavior<,>), typeof(AuthorizationBehavior<,>));
    cfg.AddBehavior(typeof(IPipelineBehavior<,>), typeof(IdempotencyBehavior<,>));
    cfg.AddBehavior(typeof(IPipelineBehavior<,>), typeof(TransactionBehavior<,>));
    cfg.AddBehavior(typeof(IPipelineBehavior<,>), typeof(PerformanceBehavior<,>));
});
services.AddValidatorsFromAssembly(typeof(DependencyInjection).Assembly);
```

#### 14.2.7. Middlewares HTTP (orden de registro en `Program.cs`)

El orden importa. Esta es la pipeline recomendada:

```csharp
// src/YMS.Api/Program.cs (extracto)
var app = builder.Build();

// 1. Exception handler global (lo más afuera)
app.UseMiddleware<ExceptionHandlingMiddleware>();

// 2. Correlation ID (debe ir antes de logging)
app.UseMiddleware<CorrelationIdMiddleware>();

// 3. Request/response logging (Serilog)
app.UseSerilogRequestLogging(opts =>
{
    opts.EnrichDiagnosticContext = (diag, http) =>
    {
        diag.Set("CorrelationId", http.Items["CorrelationId"]);
        diag.Set("UserId", http.User?.FindFirst("sub")?.Value);
    };
});

// 4. HTTPS / HSTS / Forwarded headers
app.UseForwardedHeaders();
app.UseHttpsRedirection();

// 5. CORS (configurado para el origen del frontend Angular)
app.UseCors("AngularApp");

// 6. Rate limiting
app.UseRateLimiter();

// 7. Authentication + Authorization
app.UseAuthentication();
app.UseAuthorization();

// 8. Idempotency (después de auth: usamos UserId en la key)
app.UseMiddleware<IdempotencyMiddleware>();

// 9. Endpoints
app.MapControllers();
app.MapHub<YardHub>("/hubs/yard");
app.MapHealthChecks("/health");
app.MapHangfireDashboard("/hangfire");  // protegido con autorización propia

app.Run();
```

##### ExceptionHandlingMiddleware

Convierte excepciones en respuestas **RFC 7807 ProblemDetails** (estándar):

```csharp
public sealed class ExceptionHandlingMiddleware
{
    private readonly RequestDelegate _next;
    private readonly ILogger<ExceptionHandlingMiddleware> _log;
    private readonly IHostEnvironment _env;

    public ExceptionHandlingMiddleware(RequestDelegate next,
        ILogger<ExceptionHandlingMiddleware> log, IHostEnvironment env)
    { _next = next; _log = log; _env = env; }

    public async Task InvokeAsync(HttpContext ctx)
    {
        try { await _next(ctx); }
        catch (ValidationException ex) { await Write(ctx, 400, "validation", "Validación fallida", ex.Errors); }
        catch (NotFoundException ex)   { await Write(ctx, 404, "not-found", ex.Message); }
        catch (ForbiddenException ex)  { await Write(ctx, 403, "forbidden", ex.Message); }
        catch (ConflictException ex)   { await Write(ctx, 409, "conflict", ex.Message); }
        catch (ConcurrencyException ex){ await Write(ctx, 409, "concurrency", ex.Message); }
        catch (Exception ex)
        {
            _log.LogError(ex, "Unhandled exception");
            var detail = _env.IsDevelopment() ? ex.ToString() : "Ha ocurrido un error inesperado.";
            await Write(ctx, 500, "server-error", "Error interno", detail: detail);
        }
    }

    private static async Task Write(HttpContext ctx, int status, string type, string title,
        object? errors = null, string? detail = null)
    {
        var problem = new
        {
            type = $"https://yms/errors/{type}",
            title,
            status,
            detail,
            errors,
            traceId = ctx.Items["CorrelationId"]
        };
        ctx.Response.ContentType = "application/problem+json";
        ctx.Response.StatusCode = status;
        await ctx.Response.WriteAsJsonAsync(problem);
    }
}
```

##### CorrelationIdMiddleware

```csharp
public sealed class CorrelationIdMiddleware
{
    private const string Header = "X-Correlation-Id";
    private readonly RequestDelegate _next;
    public CorrelationIdMiddleware(RequestDelegate next) => _next = next;

    public async Task InvokeAsync(HttpContext ctx)
    {
        var id = ctx.Request.Headers[Header].FirstOrDefault() ?? Guid.NewGuid().ToString();
        ctx.Items["CorrelationId"] = id;
        ctx.Response.OnStarting(() =>
        {
            ctx.Response.Headers[Header] = id;
            return Task.CompletedTask;
        });
        await _next(ctx);
    }
}
```

#### 14.2.8. Controllers delgados

Los controllers son **traductores HTTP**. No tienen lógica de negocio.

```csharp
// src/YMS.Api/Controllers/TrailersController.cs
[ApiController]
[Route("api/v1/trailers")]
[Authorize]
[Produces("application/json")]
public sealed class TrailersController : ControllerBase
{
    private readonly ISender _mediator;
    public TrailersController(ISender mediator) => _mediator = mediator;

    /// <summary>Buscar remolques con filtros y paginación.</summary>
    [HttpGet]
    [ProducesResponseType(typeof(PagedList<TrailerListItemDto>), 200)]
    public async Task<IActionResult> Search([FromQuery] SearchTrailersQuery q, CancellationToken ct)
        => (await _mediator.Send(q, ct)).ToActionResult();

    /// <summary>Obtener un remolque por Id.</summary>
    [HttpGet("{id:guid}")]
    [ProducesResponseType(typeof(TrailerDetailDto), 200)]
    [ProducesResponseType(404)]
    public async Task<IActionResult> GetById(Guid id, CancellationToken ct)
        => (await _mediator.Send(new GetTrailerByIdQuery(id), ct)).ToActionResult();

    /// <summary>Asignar una zona a un remolque.</summary>
    [HttpPost("{id:guid}/assignments")]
    [ProducesResponseType(typeof(RegisterEntryResponse), 201)]
    [ProducesResponseType(409)]
    public async Task<IActionResult> RegisterEntry(Guid id, [FromBody] RegisterEntryRequest body,
        CancellationToken ct)
    {
        var cmd = new RegisterEntryCommand(id, body.ZoneId, body.Source, body.Notes);
        var result = await _mediator.Send(cmd, ct);
        return result.ToActionResult(onSuccess: r =>
            CreatedAtAction(nameof(GetById), new { id }, r));
    }
}
```

##### Helper `Result.ToActionResult()`

```csharp
public static class ResultExtensions
{
    public static IActionResult ToActionResult<T>(this Result<T> r,
        Func<T, IActionResult>? onSuccess = null) =>
        r.IsSuccess
            ? (onSuccess?.Invoke(r.Value) ?? new OkObjectResult(r.Value))
            : ProblemFromError(r.Error);

    private static IActionResult ProblemFromError(Error e) => e.Type switch
    {
        ErrorType.NotFound   => new NotFoundObjectResult(new { e.Code, e.Message }),
        ErrorType.Conflict   => new ConflictObjectResult(new { e.Code, e.Message }),
        ErrorType.Validation => new BadRequestObjectResult(new { e.Code, e.Message }),
        ErrorType.Forbidden  => new ObjectResult(new { e.Code, e.Message }) { StatusCode = 403 },
        _                    => new ObjectResult(new { e.Code, e.Message }) { StatusCode = 500 }
    };
}
```

#### 14.2.9. Filters (action filters de MVC)

Los filters resuelven cosas que dependen de detalles del **endpoint HTTP**, no del comando interno.

##### Filter de validación automática

(Si no quieres usar `[ApiController]` que ya devuelve 400 automático con `ModelStateInvalidFilter`.)

```csharp
public sealed class ModelValidationFilter : IActionFilter
{
    public void OnActionExecuting(ActionExecutingContext ctx)
    {
        if (!ctx.ModelState.IsValid) ctx.Result = new BadRequestObjectResult(ctx.ModelState);
    }
    public void OnActionExecuted(ActionExecutedContext ctx) { }
}
```

##### Filter de ETag (HTTP caching para queries)

Para queries pesadas (dashboard, listas grandes) el filter calcula un hash del payload y usa `If-None-Match`:

```csharp
public sealed class ETagFilter : IAsyncActionFilter
{
    public async Task OnActionExecutionAsync(ActionExecutingContext ctx, ActionExecutionDelegate next)
    {
        var executed = await next();
        if (executed.Result is OkObjectResult ok && ok.Value is not null)
        {
            var json = System.Text.Json.JsonSerializer.Serialize(ok.Value);
            var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(json)));
            var etag = $"\"{hash}\"";
            var req = ctx.HttpContext.Request.Headers["If-None-Match"].ToString();
            if (req == etag) executed.Result = new StatusCodeResult(304);
            else ctx.HttpContext.Response.Headers["ETag"] = etag;
        }
    }
}
```

#### 14.2.10. Idempotencia

##### Atributo marcador (en el comando)

```csharp
[AttributeUsage(AttributeTargets.Class)]
public sealed class IdempotentAttribute : Attribute { }
```

##### Almacén de idempotencia (en SQL Server)

Usamos la tabla `PendingOperationLog` ya definida en 14.1, y agregamos una tabla específica `IdempotencyKey` para respuestas cacheadas:

```sql
CREATE TABLE [IdempotencyKey] (
    [Key] uniqueidentifier NOT NULL,
    [UserId] uniqueidentifier NOT NULL,
    [RequestHash] varbinary(32) NOT NULL,
    [StatusCode] int NOT NULL,
    [Response] nvarchar(max) NULL,
    [CreatedAt] datetime2 NOT NULL,
    [ExpiresAt] datetime2 NOT NULL,
    CONSTRAINT PK_IdempotencyKey PRIMARY KEY ([Key])
);
CREATE INDEX IX_IdempotencyKey_ExpiresAt ON [IdempotencyKey]([ExpiresAt]);
```

Un job de Hangfire borra entradas con `ExpiresAt < GETUTCDATE()` cada noche. TTL recomendado: **24 horas**.

##### IdempotencyMiddleware (HTTP)

Captura el header `Idempotency-Key`, persiste el resultado y devuelve la respuesta cacheada en retries:

```csharp
public sealed class IdempotencyMiddleware
{
    private const string HeaderName = "Idempotency-Key";
    private const long MaxRequestBodyBytes = 10 * 1024 * 1024;    // 10 MB
    private const long MaxResponseCacheBytes = 1 * 1024 * 1024;   // 1 MB
    private readonly RequestDelegate _next;
    public IdempotencyMiddleware(RequestDelegate next) => _next = next;

    public async Task InvokeAsync(HttpContext ctx, IIdempotencyStore store, ICurrentUser user)
    {
        if (!HttpMethods.IsPost(ctx.Request.Method) && !HttpMethods.IsPut(ctx.Request.Method))
        { await _next(ctx); return; }

        if (!ctx.Request.Headers.TryGetValue(HeaderName, out var raw) ||
            !Guid.TryParse(raw, out var key))
        { await _next(ctx); return; }

        // Limitar buffer del body para prevenir DoS (resuelve H12)
        ctx.Request.EnableBuffering(
            bufferThreshold: 1024 * 64,        // 64 KB en memoria, resto a disco
            bufferLimit: MaxRequestBodyBytes); // máximo absoluto

        var bodyHash = await ComputeHashAsync(ctx.Request.Body);
        ctx.Request.Body.Position = 0;

        var cached = await store.GetAsync(key, user.UserId, ctx.RequestAborted);
        if (cached is not null)
        {
            if (!cached.RequestHash.SequenceEqual(bodyHash))
            {
                ctx.Response.StatusCode = 422;
                await ctx.Response.WriteAsJsonAsync(new
                {
                    code = "Idempotency.KeyReused",
                    message = "Idempotency-Key reused with different body."
                });
                return;
            }
            ctx.Response.StatusCode = cached.StatusCode;
            ctx.Response.ContentType = "application/json";
            if (cached.Response is not null) await ctx.Response.WriteAsync(cached.Response);
            return;
        }

        // Capturar la respuesta para guardarla, pero solo si es razonablemente pequeña
        var originalBody = ctx.Response.Body;
        await using var memStream = new MemoryStream();
        ctx.Response.Body = memStream;

        try
        {
            await _next(ctx);
        }
        finally
        {
            memStream.Position = 0;
            await memStream.CopyToAsync(originalBody);
            ctx.Response.Body = originalBody;
        }

        // Solo cachear si el response es exitoso Y de tamaño razonable
        if (ctx.Response.StatusCode is >= 200 and < 300 && memStream.Length <= MaxResponseCacheBytes)
        {
            memStream.Position = 0;
            var responseText = await new StreamReader(memStream).ReadToEndAsync();

            await store.SaveAsync(new IdempotencyEntry(
                key, user.UserId, bodyHash, ctx.Response.StatusCode, responseText,
                DateTime.UtcNow, DateTime.UtcNow.AddHours(24)), ctx.RequestAborted);
        }
        // Si el response es muy grande (export, lista masiva), simplemente no se cachea.
        // El cliente que reintente recibirá un 200 fresco con el mismo Idempotency-Key
        // (idempotente porque el handler subyacente ya es idempotente vía PendingOperationLog).
    }

    private static async Task<byte[]> ComputeHashAsync(Stream body)
    {
        using var sha = SHA256.Create();
        return await sha.ComputeHashAsync(body);
    }
}
```

> **Cambios respecto al diseño original (corrección post-auditoría H12):**
>
> 1. **`EnableBuffering` con límites explícitos**: 64KB threshold (memoria), 10MB hard cap (disco/rechazo). Evita DoS por bodies enormes.
> 2. **Cache solo para responses ≤1MB**: para exports masivos, no se cachea. La idempotencia subyacente la garantiza el handler vía `PendingOperationLog` con `ClientUuid`.
> 3. **`await using var memStream`**: dispose explícito del MemoryStream.
> 4. **`try/finally`**: garantiza que el response stream original se restaure incluso si `_next(ctx)` lanza excepción.

##### Doble protección: middleware + behavior

- El **middleware** maneja idempotencia para clientes HTTP (frontend, integraciones externas, app móvil).
- El **IdempotencyBehavior** dentro de MediatR maneja idempotencia para llamadas internas (Hangfire jobs, eventos de dominio que disparan comandos, worker de Samsara).

Ambos usan el mismo `IIdempotencyStore`, así que un mismo `ClientUuid` enviado por la app offline protege contra duplicados aunque pase por dos caminos distintos.

#### 14.2.11. Otros middlewares y políticas

##### Rate limiting

Built-in en .NET 8+. Política recomendada:

```csharp
builder.Services.AddRateLimiter(opts =>
{
    opts.RejectionStatusCode = 429;

    // Por usuario autenticado: 200 req/min
    opts.AddPolicy("per-user", ctx =>
    {
        var key = ctx.User?.FindFirst("sub")?.Value ?? ctx.Connection.RemoteIpAddress?.ToString() ?? "anon";
        return RateLimitPartition.GetFixedWindowLimiter(key, _ =>
            new FixedWindowRateLimiterOptions
            { PermitLimit = 200, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 });
    });

    // Específico para endpoints sensibles (login): 10/min por IP
    opts.AddPolicy("auth", ctx =>
        RateLimitPartition.GetFixedWindowLimiter(
            ctx.Connection.RemoteIpAddress?.ToString() ?? "anon",
            _ => new FixedWindowRateLimiterOptions
            { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
});

// Por controller:
[EnableRateLimiting("per-user")]
public class TrailersController : ControllerBase { }
```

##### CORS

```csharp
builder.Services.AddCors(opts => opts.AddPolicy("AngularApp", p => p
    .WithOrigins(builder.Configuration["Cors:AllowedOrigins"]!.Split(','))
    .AllowAnyHeader()
    .AllowAnyMethod()
    .AllowCredentials()                  // necesario para SignalR con auth
    .WithExposedHeaders("X-Correlation-Id", "ETag")));
```

##### Versionado de API

```csharp
builder.Services.AddApiVersioning(opts =>
{
    opts.DefaultApiVersion = new ApiVersion(1, 0);
    opts.AssumeDefaultVersionWhenUnspecified = true;
    opts.ReportApiVersions = true;
}).AddApiExplorer();

// Ruta: /api/v1/trailers (segment-based versioning)
```

##### OpenAPI / Swagger

```csharp
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new() { Title = "YMS API", Version = "v1" });
    c.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme {
        Type = SecuritySchemeType.Http, Scheme = "bearer", BearerFormat = "JWT" });
    c.AddSecurityRequirement(/* … */);
    c.IncludeXmlComments(Path.Combine(AppContext.BaseDirectory, "YMS.Api.xml"));
});
```

#### 14.2.12. Eventos de dominio

##### Cómo se publican

Las entidades agregan eventos a una lista interna. Un **interceptor de EF Core** los publica vía MediatR **antes** de que `SaveChangesAsync` persista los cambios. Esto es **crítico para la atomicidad del outbox transaccional** (sección 14.6.5): los handlers de eventos pueden agregar entidades adicionales al `DbContext` (como `IntegrationOutboxEntry`), y EF Core las persiste en la **misma transacción** que el cambio de dominio original.

```csharp
public sealed class DispatchDomainEventsInterceptor : SaveChangesInterceptor
{
    private readonly IPublisher _publisher;
    public DispatchDomainEventsInterceptor(IPublisher publisher) => _publisher = publisher;

    /// <summary>
    /// Se ejecuta ANTES de persistir los cambios. Los handlers pueden agregar
    /// entidades al DbContext (ej. IntegrationOutboxEntry) y se persistirán
    /// en la misma transacción que el cambio de dominio original.
    /// </summary>
    public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
        DbContextEventData data, InterceptionResult<int> result, CancellationToken ct = default)
    {
        if (data.Context is null) return result;

        // Recolectar eventos de todas las entidades trackeadas
        var aggregates = data.Context.ChangeTracker.Entries<IHasDomainEvents>()
            .Where(e => e.Entity.DomainEvents.Any())
            .Select(e => e.Entity)
            .ToList();

        var events = aggregates.SelectMany(a => a.DomainEvents).ToList();

        // Limpiar antes de publicar para evitar re-publicación si un handler
        // dispara otro SaveChanges dentro de la misma transacción
        aggregates.ForEach(a => a.ClearDomainEvents());

        // Publicar pre-save: los handlers pueden agregar entidades al DbContext
        // (ej. WriteToOutboxHandler agrega IntegrationOutboxEntry) y EF Core
        // las incluirá en el SaveChanges actual.
        foreach (var ev in events)
        {
            await _publisher.Publish(ev, ct);
        }

        return result;
    }
}
```

> **Decisión arquitectónica clave (corrección de B1 post-auditoría):** este interceptor usa `SavingChangesAsync` (pre-save), NO `SavedChangesAsync` (post-save). La diferencia es crítica:
>
> - `SavingChangesAsync` se ejecuta **antes** de persistir. Si un handler agrega entidades al `DbContext`, **se incluyen en la transacción actual**. Atomicidad real garantizada.
> - `SavedChangesAsync` se ejecuta **después**. Las entidades agregadas en handlers quedarían en memoria sin persistir hasta el siguiente `SaveChanges`, rompiendo la atomicidad del outbox.
>
> Esta decisión es la que hace que el "outbox transaccional" de la sección 14.6.5 cumpla su garantía: o se persiste el cambio de dominio Y el outbox entry, o ninguno.

##### Handler de evento (notificación in-process)

```csharp
public sealed class TrailerEnteredYardHandler : INotificationHandler<TrailerEnteredYardEvent>
{
    private readonly IRealtimeNotifier _realtime;
    public TrailerEnteredYardHandler(IRealtimeNotifier realtime) => _realtime = realtime;

    public Task Handle(TrailerEnteredYardEvent ev, CancellationToken ct)
        => _realtime.NotifyTrailerArrivedAsync(ev.TrailerId, ev.OccurredAt, ct);
}
```

> **Importante sobre handlers que agregan al DbContext:** los handlers que agregan entidades (como `WriteToOutboxHandler` en sección 14.6.5) **NO deben llamar a `SaveChanges`**. Solo agregan al `DbContext`; EF Core se encarga de persistir todo junto al completar el `SaveChanges` original.
>
> En cambio, handlers que solo notifican (SignalR, logs) no tocan el `DbContext` y son seguros de cualquier manera.

##### Tests bloqueantes para B1

Para evitar regresiones en esta garantía crítica, agregar tests:

```csharp
[Test]
public async Task Domain_Event_Adds_Entity_To_DbContext_And_Persists_In_Same_Transaction()
{
    // Arrange: command que dispara un evento que agrega outbox entry
    var command = new RegisterEntryCommand(/*...*/);

    // Act
    var result = await _sender.Send(command);

    // Assert: el outbox entry existe en la misma BD donde se persistió la asignación
    var assignment = await _db.Assignments.FirstAsync(a => a.Id == result.Value.Id);
    var outboxEntry = await _db.IntegrationOutbox
        .FirstOrDefaultAsync(o => o.AggregateId == assignment.Id);

    Assert.That(outboxEntry, Is.Not.Null,
        "Outbox entry must be persisted atomically with domain change");
}

[Test]
public async Task When_Domain_Operation_Fails_After_Event_Publish_Outbox_Entry_Is_Rolled_Back()
{
    // Arrange: forzar un fallo después de publicar el evento pero antes del commit
    // Verifica que NI la asignación NI el outbox entry quedan persistidos.
}
```

> Para fase 1 con eventos in-process es suficiente. Si el sistema crece (microservicios, escalabilidad horizontal), se puede migrar a un **outbox externo** que escribe los eventos en un broker (RabbitMQ, Azure Service Bus). El cambio queda localizado al `WriteToOutboxHandler`; el resto del sistema no se entera.

#### 14.2.13. Ejemplo completo: flujo de una request

`POST /api/v1/trailers/{id}/assignments` con body `{ zoneId, source, notes }` y header `Idempotency-Key: <uuid>`.

```
1. CorrelationIdMiddleware       → asigna X-Correlation-Id
2. ExceptionHandlingMiddleware   → wraps todo en try/catch
3. SerilogRequestLogging         → registra inicio
4. UseAuthentication             → valida JWT, popula HttpContext.User
5. UseAuthorization              → verifica [Authorize]
6. IdempotencyMiddleware         → checa el key; si existe, devuelve cache
7. RateLimiter                   → política per-user
8. Routing → TrailersController.RegisterEntry()
9. ModelBinding + ApiController  → 400 automático si el body es inválido
10. _mediator.Send(RegisterEntryCommand)
    └─ LoggingBehavior            → log "→ RegisterEntryCommand"
       └─ ValidationBehavior      → RegisterEntryCommandValidator
          └─ AuthorizationBehavior → checa permission "trailers.assign"
             └─ IdempotencyBehavior → (si llega aquí desde otro path)
                └─ TransactionBehavior → BEGIN TRAN
                   └─ RegisterEntryCommandHandler → lógica de negocio
                   └─ SaveChangesAsync
                      └─ DispatchDomainEventsInterceptor → publica eventos
                         └─ TrailerEnteredYardHandler → SignalR push
                   └─ COMMIT
                └─ Result<RegisterEntryResponse>
       └─ PerformanceBehavior     → log si > 500 ms
11. Controller convierte Result → 201 Created con CreatedAtAction
12. IdempotencyMiddleware guarda el response cacheado
13. ExceptionHandlingMiddleware (sin excepción) → respuesta sale
14. CorrelationIdMiddleware añade header X-Correlation-Id en response
```

#### 14.2.14. Tabla resumen — dónde va cada cosa

| Tema | Capa | Mecanismo |
|---|---|---|
| Validar formato de input | Api | `[ApiController]` + DataAnnotations |
| Validar reglas de negocio | Application | FluentValidation en pipeline |
| Validar invariantes | Domain | Excepciones en métodos de entidad |
| Autenticación | Api | `UseAuthentication` (JWT) |
| Autorización por endpoint HTTP | Api | `[Authorize(Roles=...)]` |
| Autorización por permiso (granular) | Application | `[Authorize(Permission)]` + AuthorizationBehavior |
| Logging de requests HTTP | Api | Serilog + middleware |
| Logging de comandos/queries | Application | LoggingBehavior |
| Manejo de errores HTTP | Api | ExceptionHandlingMiddleware → ProblemDetails |
| Errores de negocio | Application | `Result<T>` + códigos tipados |
| Transacciones | Application | TransactionBehavior |
| Concurrencia optimista | Domain + Infra | `RowVersion` + DbUpdateConcurrencyException |
| Idempotencia HTTP | Api | IdempotencyMiddleware |
| Idempotencia interna | Application | IdempotencyBehavior |
| Auditoría (CreatedAt/By) | Infra | AuditableEntityInterceptor |
| Eventos de dominio | Infra | DispatchDomainEventsInterceptor → MediatR Publish |
| Notificaciones tiempo real | Infra | SignalR Hub + IRealtimeNotifier |
| Background jobs | Infra | Hangfire |
| Health checks | Api | `MapHealthChecks("/health")` |
| Métricas | Api | OpenTelemetry / `/metrics` Prometheus |

#### 14.2.15. Paquetes NuGet recomendados

```
# Core
MediatR
FluentValidation.AspNetCore
Microsoft.AspNetCore.Authentication.JwtBearer
Microsoft.AspNetCore.OpenApi
Swashbuckle.AspNetCore
Asp.Versioning.Mvc
Asp.Versioning.Mvc.ApiExplorer

# Infraestructura
Microsoft.EntityFrameworkCore.SqlServer
Microsoft.EntityFrameworkCore.SqlServer.NetTopologySuite
Hangfire.AspNetCore
Hangfire.SqlServer
Polly
Microsoft.Extensions.Http.Polly

# Mapping (escoger uno)
Mapster                      # más rápido, menos magia
# AutoMapper                 # alternativa

# Logging y observabilidad
Serilog.AspNetCore
Serilog.Sinks.Console
Serilog.Sinks.Seq            # opcional, dev local
Serilog.Enrichers.Environment
Serilog.Enrichers.CorrelationId
OpenTelemetry.Extensions.Hosting
OpenTelemetry.Instrumentation.AspNetCore
OpenTelemetry.Instrumentation.SqlClient

# Health checks
AspNetCore.HealthChecks.SqlServer
AspNetCore.HealthChecks.UI

# Testing
xunit
FluentAssertions
Testcontainers.MsSql
NSubstitute
```

#### 14.2.16. Decisiones arquitectónicas registradas (ADRs implícitos)

| # | Decisión | Razón | Trade-off aceptado |
|---|---|---|---|
| 1 | CQRS ligero (no event sourcing completo) | Beneficio claro: separación reads/writes. Costo: bajo. | No tenemos reconstrucción total del estado por eventos; aceptable porque tenemos `MovementEvent` como historial. |
| 2 | MediatR + behaviors en lugar de filters de MVC para cross-cutting | Funciona también para invocaciones no-HTTP (Hangfire jobs, SignalR). | Una capa adicional de indirección. |
| 3 | Result pattern en lugar de excepciones para flujo de negocio | Performance + claridad de contratos. | Más código que `throw`; la consistencia se mantiene con linting / code review. |
| 4 | Eventos de dominio in-process (no bus externo) | Suficiente para fase 1. | Si crece a múltiples servicios, hay que migrar a outbox + bus. Cambio localizado. |
| 5 | Sin repositorios genéricos sobre EF Core | EF Core ya implementa Unit of Work + Repository. Otra capa solo añade ruido. | Tests usan `IApplicationDbContext` o Testcontainers. |
| 6 | Idempotencia a nivel HTTP **y** a nivel pipeline | Cubre clientes web y disparos internos. | Dos puntos donde mantener consistencia. Mismo store mitiga. |
| 7 | ProblemDetails (RFC 7807) para errores | Estándar, parseable por cualquier cliente HTTP. | Consumidores antiguos esperan formatos custom; aceptable porque estamos verdes. |
| 8 | API versioning desde el día uno (`/api/v1/...`) | Cambios futuros sin romper clientes. | Mínima fricción inicial. |

### ✅ 14.3. Arquitectura técnica del frontend

> **Esta sección describe la arquitectura de las dos apps frontend del sistema:** `yms-web` (`Operator` en oficina, `YardManager`, `Viewer` y `Admin`) y `yms-mobile` (PWA principalmente para `Operator` en campo). Las funciones de administración viven dentro de `yms-web` con acceso solo para usuarios con rol `Admin`. Los detalles de autorización se desarrollan en sección 14.4. Definición canónica de roles en [sección 5.0](#50-roles-del-sistema-terminología-canónica).

Esta sección define las "reglas del juego" para el frontend Angular: cómo se organiza el código, qué patrones se usan, cómo fluye la información desde la UI hasta el backend y cómo se mantiene el código consistente y mantenible. La meta es la misma que en el backend: que cualquier desarrollador del equipo entienda dónde va cada cosa y por qué.

#### 14.3.1. Principios de diseño

| Principio | Aplicación concreta en este proyecto |
|---|---|
| **Standalone components** | Sin NgModules. Toda la app usa standalone components, directives y pipes. Es el estándar Angular moderno (18+). |
| **Signals first** | Estado reactivo basado en signals nativos. Los `BehaviorSubject` y `Observable` se mantienen solo donde tienen sentido (HTTP, WebSocket streams). |
| **Feature-based folders** | Organización por dominio (trailers, zonas, yard, anomalies), no por tipo técnico (components, services). |
| **Smart vs. Dumb components** | Componentes "container" (smart) consumen stores y servicios; componentes "presentational" (dumb) reciben input y emiten output. |
| **Strict typing** | TypeScript en modo estricto. DTOs tipados que reflejan los del backend. Nada de `any`. |
| **Minimal third-party state libs** | NgRx Signal Store es el único state manager. Nada de NgRx tradicional, Redux, ni Akita. Menos boilerplate, más signals. |
| **Single source of truth** | El backend manda. El frontend nunca calcula estado de negocio que pueda derivarse del servidor. |
| **Errores tipados** | Mapeo 1:1 con los códigos de error del backend (`Zone.AlreadyOccupied`, etc.). El frontend reacciona específicamente a cada caso. |
| **Offline-aware desde diseño** | Toda mutación pasa por la cola de outbox. La UI no asume que la red está disponible. |
| **Accesibilidad y diseño consistente** | Angular CDK + un design system propio mínimo. No mezclar Material con Bootstrap con custom CSS. |

#### 14.3.2. Mapa completo de capas

```
┌─────────────────────────────────────────────────────────────────────┐
│                        Presentation Layer                            │
│  ┌────────────────────────────────────────────────────────────┐    │
│  │  Pages (smart components, route-level)                      │    │
│  │    - YardBoardPage, TrailerListPage, TrailerDetailPage,     │    │
│  │      AnomaliesPage, AdminZoneEditorPage                     │    │
│  │  ─────────────────────────────────────────────             │    │
│  │  Feature components (smart, sub-page)                       │    │
│  │    - YardSvgBoard, TrailerSearchBar, AssignmentDialog       │    │
│  │  ─────────────────────────────────────────────             │    │
│  │  Shared UI (dumb, presentational)                           │    │
│  │    - Button, Input, Select, Table, Card, Badge, Tag, Map    │    │
│  └────────────────────────────────────────────────────────────┘    │
│                            │                                         │
│                            ▼ inject() — signals + observables       │
└─────────────────────────────────────────────────────────────────────┘
┌─────────────────────────────────────────────────────────────────────┐
│                      Application Layer (state)                       │
│  ┌────────────────────────────────────────────────────────────┐    │
│  │  Signal Stores (uno por feature)                            │    │
│  │    - TrailersStore, ZonesStore, YardStore, AnomaliesStore   │    │
│  │  Computed signals para derivaciones                         │    │
│  │  Effects para side-effects (notificaciones, navegación)     │    │
│  │  Suscripciones a SignalR vía RealtimeService                │    │
│  └────────────────────────────────────────────────────────────┘    │
│                            │                                         │
│                            ▼ ApiService.<feature>.<method>()       │
└─────────────────────────────────────────────────────────────────────┘
┌─────────────────────────────────────────────────────────────────────┐
│                      Infrastructure Layer                            │
│  ┌────────────────────────────────────────────────────────────┐    │
│  │  ApiClient (HttpClient wrapper) + interceptors:             │    │
│  │    1. AuthInterceptor (JWT)                                 │    │
│  │    2. CorrelationIdInterceptor                              │    │
│  │    3. IdempotencyInterceptor                                │    │
│  │    4. ErrorInterceptor (mapea ProblemDetails → AppError)    │    │
│  │    5. RetryInterceptor (reintentos con backoff exponencial) │    │
│  │    6. OfflineInterceptor (encola si no hay red)             │    │
│  │  ─────────────────────────────────────────────             │    │
│  │  RealtimeService (SignalR client)                           │    │
│  │  PersistenceService (IndexedDB vía Dexie)                   │    │
│  │  OutboxService (cola offline + sincronización)              │    │
│  │  AuthService (login, refresh, logout)                       │    │
│  └────────────────────────────────────────────────────────────┘    │
│                            │                                         │
│                            ▼ HTTP / WebSocket / IndexedDB           │
└─────────────────────────────────────────────────────────────────────┘
┌─────────────────────────────────────────────────────────────────────┐
│                        Cross-cutting                                 │
│  Routing (lazy + guards) | i18n | Theming | Error boundary         │
│  Logging | Feature flags | Configuration                            │
└─────────────────────────────────────────────────────────────────────┘
```

#### 14.3.3. Estructura de carpetas detallada

Dos aplicaciones Angular en un workspace nx (o monorepo simple):

```
frontend/
├── apps/
│   ├── yms-web/          ← App de oficina (vista completa de tablero, admin)
│   │   └── src/
│   └── yms-mobile/       ← PWA del personal de patio (escaneo QR, asignación rápida)
│       └── src/
└── libs/
    ├── shared/
    │   ├── ui/                ← Design system: button, input, modal, card, etc.
    │   ├── data-access/       ← ApiClient, interceptors, DTOs
    │   ├── state/             ← Signal stores compartidos
    │   ├── realtime/          ← SignalR service
    │   ├── offline/           ← OutboxService, PersistenceService
    │   ├── auth/              ← AuthService, guards, JWT helpers
    │   ├── util/              ← Funciones puras: formatters, validators
    │   └── types/             ← TypeScript types/interfaces compartidos
    ├── features/
    │   ├── trailers/
    │   │   ├── pages/         ← TrailerListPage, TrailerDetailPage
    │   │   ├── components/    ← TrailerSearchBar, TrailerStatusBadge
    │   │   ├── store/         ← TrailersStore
    │   │   └── routes.ts
    │   ├── zones/
    │   ├── yard-board/        ← Vista esquemática SVG
    │   ├── yard-map/          ← Vista geográfica Leaflet
    │   ├── anomalies/
    │   └── admin-zone-editor/
    └── core/
        ├── config/            ← Environment, runtime config
        ├── i18n/              ← Traducciones es-MX (default), en-US
        ├── theme/             ← Variables CSS, dark mode
        └── error-handling/    ← GlobalErrorHandler, AppError types
```

**Estructura interna típica de una feature** (usando `trailers` como ejemplo):

```
libs/features/trailers/
├── pages/
│   ├── trailer-list.page.ts
│   ├── trailer-list.page.html
│   ├── trailer-list.page.scss
│   └── trailer-detail.page.ts
├── components/
│   ├── trailer-search-bar.component.ts
│   ├── trailer-status-badge.component.ts
│   └── assignment-dialog.component.ts
├── store/
│   └── trailers.store.ts
├── data-access/
│   └── trailers-api.service.ts
└── routes.ts
```

#### 14.3.4. Estado con Signal Store

NgRx Signal Store es la única opción de state management. Cada feature tiene **un store** que encapsula:

- Estado (signals).
- Computed signals (derivaciones).
- Métodos (acciones).
- Hooks de ciclo de vida (`onInit`, `onDestroy`).

##### Store de ejemplo

```typescript
// libs/features/trailers/store/trailers.store.ts
import { signalStore, withState, withMethods, withComputed, patchState } from '@ngrx/signals';
import { computed, inject } from '@angular/core';
import { TrailersApiService } from '../data-access/trailers-api.service';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { pipe, switchMap, tap, catchError, of } from 'rxjs';
import { tapResponse } from '@ngrx/operators';

interface TrailersState {
  items: TrailerListItem[];
  total: number;
  page: number;
  pageSize: number;
  loading: boolean;
  error: AppError | null;
  filters: { number?: string; status?: TrailerStatus };
}

const initialState: TrailersState = {
  items: [], total: 0, page: 1, pageSize: 50,
  loading: false, error: null, filters: {}
};

export const TrailersStore = signalStore(
  { providedIn: 'root' },
  withState(initialState),
  withComputed((state) => ({
    inYardCount: computed(() => state.items().filter(t => t.status === 'InYard').length),
    isEmpty: computed(() => !state.loading() && state.items().length === 0),
    hasError: computed(() => state.error() !== null),
  })),
  withMethods((store, api = inject(TrailersApiService)) => ({
    setFilters(filters: Partial<TrailersState['filters']>) {
      patchState(store, { filters: { ...store.filters(), ...filters }, page: 1 });
    },

    load: rxMethod<void>(pipe(
      tap(() => patchState(store, { loading: true, error: null })),
      switchMap(() => api.search({
        ...store.filters(),
        page: store.page(),
        pageSize: store.pageSize()
      }).pipe(
        tapResponse({
          next: (result) => patchState(store, {
            items: result.items, total: result.total, loading: false
          }),
          error: (error: AppError) => patchState(store, { error, loading: false })
        })
      ))
    )),

    // Reacción a un evento de SignalR — actualización optimista
    onTrailerArrived(trailerId: string) {
      const items = store.items();
      const exists = items.some(i => i.id === trailerId);
      if (!exists) this.load();   // refresca si es nuevo
    },
  })),
);
```

##### Reglas para el uso de stores

1. **Un store por feature**, no uno gigantesco para toda la app.
2. **Los stores no se inyectan en componentes dumb**. Solo en pages y feature components (smart).
3. **Los stores no tocan HTTP directo**: usan servicios `*-api.service.ts`.
4. **Computed signals para todo lo derivable**. Si un valor puede calcularse desde otros signals, debe ser `computed()`, no estado adicional.
5. **`rxMethod` para flujos asíncronos**. Maneja cancelación con `switchMap` automáticamente.
6. **Estado compartido entre features va en `libs/shared/state/`** (ej. `CurrentUserStore`, `ConnectivityStore`).

#### 14.3.5. Smart vs. Dumb components

##### Smart component (page)

```typescript
// libs/features/trailers/pages/trailer-list.page.ts
@Component({
  selector: 'yms-trailer-list-page',
  standalone: true,
  imports: [
    TrailerSearchBarComponent, TrailerTableComponent,
    PaginatorComponent, EmptyStateComponent
  ],
  template: `
    <yms-trailer-search-bar
      [filters]="store.filters()"
      (filtersChange)="store.setFilters($event); store.load()" />

    @if (store.loading()) {
      <yms-spinner />
    } @else if (store.isEmpty()) {
      <yms-empty-state message="No hay remolques con estos filtros." />
    } @else {
      <yms-trailer-table
        [items]="store.items()"
        (rowClick)="goToDetail($event)" />
      <yms-paginator
        [page]="store.page()"
        [total]="store.total()"
        [pageSize]="store.pageSize()"
        (pageChange)="onPageChange($event)" />
    }
  `,
})
export class TrailerListPage {
  protected readonly store = inject(TrailersStore);
  private readonly router = inject(Router);

  constructor() { this.store.load(); }

  protected goToDetail(id: string) {
    this.router.navigate(['/trailers', id]);
  }

  protected onPageChange(page: number) {
    patchState(this.store, { page });
    this.store.load();
  }
}
```

##### Dumb component (presentational)

```typescript
// libs/features/trailers/components/trailer-status-badge.component.ts
@Component({
  selector: 'yms-trailer-status-badge',
  standalone: true,
  template: `
    <span class="badge" [class]="cssClass()">{{ label() }}</span>
  `,
  styleUrl: './trailer-status-badge.component.scss',
})
export class TrailerStatusBadgeComponent {
  status = input.required<TrailerStatus>();

  protected readonly label = computed(() => ({
    InTransit: 'En tránsito',
    InYard: 'En patio',
    Departed: 'Salió'
  }[this.status()]));

  protected readonly cssClass = computed(() => `badge--${this.status().toLowerCase()}`);
}
```

##### Reglas para diferenciarlos

- **Page/Smart**: tiene rutas asociadas, inyecta stores, conoce dominio. Termina en `.page.ts` o `.container.ts`.
- **Dumb**: solo `input()` y `output()`, sin inyectar nada de negocio. Reusable. Termina en `.component.ts`.
- **Cuando dudes, hazlo dumb**. Es más fácil promover un dumb a smart que romper un smart en pedazos.

#### 14.3.6. Capa HTTP — ApiClient e interceptors

##### ApiClient base

```typescript
// libs/shared/data-access/api-client.ts
@Injectable({ providedIn: 'root' })
export class ApiClient {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(API_BASE_URL);

  get<T>(path: string, params?: HttpParamsLike): Observable<T> {
    return this.http.get<T>(`${this.baseUrl}${path}`, { params: toHttpParams(params) });
  }

  post<T>(path: string, body: unknown, opts?: { idempotencyKey?: string }): Observable<T> {
    const headers = opts?.idempotencyKey
      ? new HttpHeaders({ 'Idempotency-Key': opts.idempotencyKey })
      : undefined;
    return this.http.post<T>(`${this.baseUrl}${path}`, body, { headers });
  }

  put<T>(path: string, body: unknown, opts?: { idempotencyKey?: string }): Observable<T> { /* ... */ }
  delete<T>(path: string): Observable<T> { /* ... */ }
}
```

##### Servicio API por feature

```typescript
// libs/features/trailers/data-access/trailers-api.service.ts
@Injectable({ providedIn: 'root' })
export class TrailersApiService {
  private readonly api = inject(ApiClient);

  search(params: SearchTrailersParams): Observable<PagedList<TrailerListItem>> {
    return this.api.get<PagedList<TrailerListItem>>('/api/v1/trailers', params);
  }

  getById(id: string): Observable<TrailerDetail> {
    return this.api.get<TrailerDetail>(`/api/v1/trailers/${id}`);
  }

  registerEntry(trailerId: string, body: RegisterEntryRequest): Observable<RegisterEntryResponse> {
    return this.api.post<RegisterEntryResponse>(
      `/api/v1/trailers/${trailerId}/assignments`,
      body,
      { idempotencyKey: crypto.randomUUID() }
    );
  }
}
```

##### Interceptors (orden importa)

```typescript
// apps/yms-web/src/app/app.config.ts
export const appConfig: ApplicationConfig = {
  providers: [
    provideHttpClient(
      withInterceptors([
        correlationIdInterceptor,    // 1. Añade X-Correlation-Id
        authInterceptor,             // 2. Añade Authorization: Bearer
        idempotencyInterceptor,      // 3. Añade Idempotency-Key si falta
        offlineInterceptor,          // 4. Encola si no hay red
        retryInterceptor,            // 5. Reintenta errores transitorios
        errorInterceptor,            // 6. Mapea ProblemDetails → AppError
      ])
    ),
    // ...
  ]
};
```

##### `errorInterceptor` (el más crítico)

```typescript
// libs/shared/data-access/interceptors/error.interceptor.ts
export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const notifier = inject(NotificationService);
  const router = inject(Router);

  return next(req).pipe(
    catchError((err: HttpErrorResponse) => {
      const appError = mapToAppError(err);

      // Side effects globales para ciertos errores
      if (appError.type === 'Unauthorized') {
        router.navigate(['/login']);
      } else if (appError.type === 'NetworkError') {
        notifier.warn('Sin conexión. Tus cambios se guardarán y enviarán al volver la red.');
      }

      // Errores tipados de negocio NO se notifican aquí. Los maneja el llamador.
      return throwError(() => appError);
    })
  );
};

function mapToAppError(err: HttpErrorResponse): AppError {
  if (err.status === 0)   return { type: 'NetworkError', code: 'network', message: 'Sin conexión.' };
  if (err.status === 401) return { type: 'Unauthorized', code: 'unauthorized', message: 'Sesión expirada.' };
  if (err.status === 403) return { type: 'Forbidden', code: err.error?.code, message: err.error?.message };
  if (err.status === 404) return { type: 'NotFound', code: err.error?.code, message: err.error?.message };
  if (err.status === 409) return { type: 'Conflict', code: err.error?.code, message: err.error?.message };
  if (err.status === 422) return { type: 'Validation', code: err.error?.code, message: err.error?.message,
                                   errors: err.error?.errors };
  return { type: 'Unexpected', code: 'unexpected', message: 'Error inesperado.' };
}
```

##### Tipo `AppError` (espejo del backend)

```typescript
// libs/core/error-handling/app-error.ts
export type AppError =
  | { type: 'NetworkError';  code: string; message: string }
  | { type: 'Unauthorized';  code: string; message: string }
  | { type: 'Forbidden';     code: string; message: string }
  | { type: 'NotFound';      code: string; message: string }
  | { type: 'Conflict';      code: string; message: string }   // ej. Zone.AlreadyOccupied
  | { type: 'Validation';    code: string; message: string; errors?: ValidationError[] }
  | { type: 'Unexpected';    code: string; message: string };
```

#### 14.3.7. Manejo de errores en componentes

Errores de negocio **no se notifican globalmente**. Cada componente reacciona específicamente:

```typescript
// Dentro de AssignmentDialog component
protected onConfirm() {
  const cmd = { zoneId: this.selectedZoneId(), source: 'Manual', notes: this.notes() };

  this.api.registerEntry(this.trailerId(), cmd).subscribe({
    next: (response) => {
      this.notifier.success(`Entrada registrada: ${response.zoneCode}`);
      this.dialogRef.close(response);
    },
    error: (err: AppError) => {
      switch (err.code) {
        case 'Zone.AlreadyOccupied':
          this.notifier.error('Esa zona ya fue ocupado. Recargando opciones...');
          this.refreshAvailableZones();
          break;
        case 'Zone.OutOfService':
          this.notifier.warn('Esa zona está fuera de servicio. Elige otro.');
          break;
        case 'Trailer.NotFound':
          this.notifier.error('El remolque ya no existe.');
          this.dialogRef.close();
          break;
        default:
          // Error genérico (ya fue notificado globalmente si era de red/auth)
          if (err.type !== 'NetworkError' && err.type !== 'Unauthorized') {
            this.notifier.error(err.message);
          }
      }
    }
  });
}
```

> **Regla**: errores **transversales** (red, auth, 500) → interceptor.
> Errores **de negocio** (`Zone.AlreadyOccupied`, `Trailer.NotInYard`) → componente que los disparó.

#### 14.3.8. Tiempo real con SignalR

##### Cliente

```typescript
// libs/shared/realtime/realtime.service.ts
@Injectable({ providedIn: 'root' })
export class RealtimeService {
  private connection!: HubConnection;
  private readonly auth = inject(AuthService);
  private readonly _connected = signal(false);
  readonly connected = this._connected.asReadonly();

  // Subjects tipados por evento
  readonly trailerArrived$ = new Subject<TrailerArrivedEvent>();
  readonly entryRegistered$ = new Subject<EntryRegisteredEvent>();
  readonly anomalyRaised$ = new Subject<AnomalyRaisedEvent>();

  async start() {
    this.connection = new HubConnectionBuilder()
      .withUrl(`${environment.apiUrl}/hubs/yard`, {
        accessTokenFactory: () => this.auth.token() ?? ''
      })
      .withAutomaticReconnect([0, 2000, 5000, 10000, 30000])
      .configureLogging(LogLevel.Warning)
      .build();

    this.connection.on('TrailerArrived', (e: TrailerArrivedEvent) => this.trailerArrived$.next(e));
    this.connection.on('EntryRegistered', (e: EntryRegisteredEvent) => this.entryRegistered$.next(e));
    this.connection.on('AnomalyRaised', (e: AnomalyRaisedEvent) => this.anomalyRaised$.next(e));

    this.connection.onreconnected(() => this._connected.set(true));
    this.connection.onreconnecting(() => this._connected.set(false));
    this.connection.onclose(() => this._connected.set(false));

    await this.connection.start();
    this._connected.set(true);
  }

  stop() { return this.connection?.stop(); }
}
```

##### Consumo desde un store

```typescript
// Dentro de TrailersStore (withHooks)
withHooks({
  onInit(store, realtime = inject(RealtimeService)) {
    realtime.trailerArrived$.pipe(takeUntilDestroyed())
      .subscribe(e => store.onTrailerArrived(e.trailerId));

    realtime.entryRegistered$.pipe(takeUntilDestroyed())
      .subscribe(e => store.onEntryRegistered(e));
  }
});
```

##### Reglas

1. **Un solo `RealtimeService`** para toda la app, conectado al inicio (después de login).
2. **Eventos tipados** que reflejan los eventos del backend (`TrailerArrived`, `EntryRegistered`, etc.).
3. **Los stores se suscriben**, los componentes no. Si un componente necesita reaccionar, lo hace a través del store.
4. **Reconexión automática** con backoff (0s, 2s, 5s, 10s, 30s).
5. **Si no hay conexión SignalR**, la app sigue funcionando con polling de fallback opcional (cada 60s) para datos críticos.

#### 14.3.9. Routing

##### Rutas a nivel app (lazy loading)

```typescript
// apps/yms-web/src/app/app.routes.ts
export const appRoutes: Routes = [
  {
    path: '',
    canActivate: [authGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'yard' },
      {
        path: 'yard',
        loadChildren: () => import('@yms/features/yard-board').then(m => m.routes)
      },
      {
        path: 'trailers',
        loadChildren: () => import('@yms/features/trailers').then(m => m.routes)
      },
      {
        path: 'anomalies',
        loadChildren: () => import('@yms/features/anomalies').then(m => m.routes)
      },
      {
        path: 'admin',
        canActivate: [roleGuard(['Admin'])],
        loadChildren: () => import('@yms/features/admin-zone-editor').then(m => m.routes)
      }
    ]
  },
  { path: 'login', loadComponent: () => import('@yms/features/auth').then(m => m.LoginPage) },
  { path: '**', redirectTo: '' }
];
```

##### Guards funcionales

```typescript
// libs/shared/auth/guards/auth.guard.ts
export const authGuard: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (auth.isAuthenticated()) return true;
  router.navigate(['/login'], { queryParams: { returnUrl: state.url } });
  return false;
};

export const roleGuard = (allowedRoles: UserRole[]): CanActivateFn =>
  (_, __) => {
    const auth = inject(AuthService);
    const router = inject(Router);
    if (allowedRoles.includes(auth.currentUser()?.role!)) return true;
    router.navigate(['/']);
    return false;
  };
```

#### 14.3.10. Formularios

Reactive forms tipados (Angular 14+). Nada de template-driven en formularios complejos.

```typescript
// Ejemplo: formulario de búsqueda de trailers
type SearchForm = {
  number: FormControl<string>;
  status: FormControl<TrailerStatus | ''>;
};

@Component({/* ... */})
export class TrailerSearchBarComponent {
  private readonly fb = inject(NonNullableFormBuilder);

  form = this.fb.group<SearchForm>({
    number: this.fb.control(''),
    status: this.fb.control('')
  });

  filtersChange = output<SearchTrailersParams>();

  constructor() {
    // Debounce y emit a parent
    this.form.valueChanges.pipe(
      debounceTime(300),
      distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b)),
      takeUntilDestroyed()
    ).subscribe(v => this.filtersChange.emit(v as SearchTrailersParams));
  }
}
```

**Validadores asíncronos** se conectan al backend cuando aplica (ej. validar que un número de remolque no exista al registrarlo).

#### 14.3.11. Estilos y design system

##### Stack

- **Tailwind CSS** para utilidades de layout y spacing.
- **Componentes propios** en `libs/shared/ui/` para botones, inputs, modals, etc. — un design system mínimo, no Material/PrimeNG.
- **Variables CSS** en `:root` para colores y tipografía. Habilita dark mode con `prefers-color-scheme`.
- **Angular CDK** para overlays (dialogs, popovers, tooltips), drag & drop y a11y.

##### Estructura

```
libs/shared/ui/
├── button/
│   ├── button.component.ts
│   ├── button.component.html
│   └── button.component.scss
├── input/
├── select/
├── modal/
├── card/
├── badge/
├── tag/
├── spinner/
├── toast/
└── styles/
    ├── _variables.scss     ← Variables base
    ├── _mixins.scss
    └── tokens.css          ← Custom properties (colores, spacing, fonts)
```

##### Reglas

- **No mezclar librerías de UI**. Una sola.
- **No estilos inline** salvo casos puntuales (animaciones, valores dinámicos).
- **Clases utilitarias de Tailwind para spacing**, **componentes propios para todo lo que sea identidad visual**.

#### 14.3.12. Internationalization (i18n)

Default `es-MX` (Sonora), preparado para `en-US`.

- `@angular/localize` para mensajes en plantillas.
- Archivos `messages.es-MX.xlf` / `messages.en-US.xlf`.
- Texto en componentes: `i18n` attribute. Texto en TS: función `$localize` o servicio `TranslationService` propio.
- Build separado por locale (compilación AOT por idioma).
- **Fechas y números** con `Intl.DateTimeFormat` / `Intl.NumberFormat`, no librerías externas.

#### 14.3.13. PWA y offline

Solo para `yms-mobile` (la app del personal de patio). El detalle de la implementación va en la sección **14.8** (outbox); aquí solo el contrato:

```typescript
// libs/shared/offline/outbox.service.ts
@Injectable({ providedIn: 'root' })
export class OutboxService {
  private readonly db = inject(PersistenceService);
  private readonly api = inject(ApiClient);
  readonly pendingCount = signal(0);

  async enqueue(operation: PendingOperation): Promise<void> { /* ... */ }
  async drain(): Promise<DrainResult> { /* ... */ }
  async getPendingForEntity(entityId: string): Promise<PendingOperation[]> { /* ... */ }
}

interface PendingOperation {
  clientUuid: string;       // UUID v7 generado en cliente — idempotency key
  endpoint: string;
  method: 'POST' | 'PUT' | 'DELETE';
  body: unknown;
  createdAt: number;
  attempts: number;
  lastError?: string;
}
```

##### Reglas

1. **Toda mutación pasa por OutboxService**, incluso con red disponible. Así el código es uniforme.
2. **`clientUuid` se genera en el cliente y viaja como `Idempotency-Key`**.
3. **La UI muestra un badge** con `pendingCount` cuando hay operaciones sin sincronizar.
4. **Background Sync API** dispara el drenaje al volver la conectividad.
5. **Conflictos** (HTTP 409 con `code` específico) se marcan en la UI y requieren resolución manual; nunca auto-merge.

#### 14.3.14. Configuración y entornos

```typescript
// libs/core/config/environment.ts
export interface Environment {
  production: boolean;
  apiUrl: string;
  signalRUrl: string;
  samsaraEnabled: boolean;
  outboxRetention: { hours: number };
  featureFlags: {
    showZoneEditor: boolean;
    enableAnalytics: boolean;
  };
}
```

- `environment.ts` (dev), `environment.prod.ts` (prod), `environment.staging.ts`.
- **Runtime config** vía `assets/config.json` para variables que deban cambiarse sin rebuild (URLs, feature flags). Cargado en el `APP_INITIALIZER`.

#### 14.3.15. Testing

| Tipo | Herramienta | Cuándo |
|---|---|---|
| Unit (lógica pura, stores) | **Vitest** + `@ngrx/signals/testing` | Reglas de negocio del frontend, validators, computed signals. |
| Component tests | **Angular Testing Library** + Vitest | Smart components con stores mockeados. |
| Integration | Cypress component tests | Flujos UI completos sin backend (con MSW). |
| E2E | **Playwright** | Smoke tests críticos (login, registrar entrada en zona, escanear QR). |

##### Reglas

- **Cobertura mínima**: 70% en `libs/features/*/store` y `libs/shared/*` (lógica reusable).
- **Componentes dumb se testean visualmente** (snapshots o screenshots con Playwright), no obsesivamente con asserts de DOM.
- **MSW (Mock Service Worker)** para mockear el backend en tests E2E sin dependencia de un API real corriendo.
- **No mockear `HttpClient` directamente**. Mockear los servicios `*-api.service.ts` o usar MSW.

#### 14.3.16. Performance

##### Reglas que pagan dividendos

1. **`OnPush` change detection en todos los componentes**. Ya viene por default en Angular moderno con signals.
2. **`trackBy` en todos los `@for`**. Sin excepciones.
3. **Lazy loading** de features. Ninguna feature debe estar en el bundle inicial salvo el shell.
4. **Imágenes optimizadas**: `NgOptimizedImage` directive.
5. **Defer blocks** (`@defer`) para componentes pesados que no se ven en el viewport inicial.
6. **Virtual scrolling** (CDK) para listas largas (más de 100 items).
7. **SVG vs. Canvas** en el tablero del patio: SVG hasta ~1000 elementos. Si el patio crece a varios miles, migrar a Canvas o WebGL.
8. **Web Workers** para procesamiento pesado (ej. cálculo de capacidades, agregaciones masivas).

##### Métricas a vigilar

- **LCP < 2.5s**, **TBT < 200ms**, **CLS < 0.1**.
- **Bundle inicial < 500KB** comprimido.
- Lighthouse CI corriendo en cada PR como gate.

#### 14.3.17. Observabilidad del frontend

- **Sentry** o equivalente para errores no atrapados (`GlobalErrorHandler` los reporta).
- **Logging estructurado**: servicio `LoggerService` que en prod manda a Sentry/Application Insights, en dev a `console`.
- **Correlation IDs** propagados desde el backend hasta los logs del frontend para debugging cross-stack.
- **Métricas de producto**: número de asignaciones por sesión, tiempo promedio de captura, tasa de errores de QR. (Definidas con producto.)

#### 14.3.18. Seguridad en frontend

- **JWT en memoria, no en localStorage**. Refresh token en cookie httpOnly.
- **CSP estricta** (Content Security Policy) en headers del servidor que sirve la SPA.
- **Sanitización**: usar `DomSanitizer` solo cuando sea necesario, y siempre con razón documentada.
- **No logs sensibles** en consola en prod.
- **Validación dual**: el frontend valida para UX, el backend valida para seguridad. Nunca confiar solo en el frontend.

#### 14.3.19. Flujo canónico de asignación de zona (F1 cerrado)

> Esta sección define **el flujo único de asignación** que reemplaza las descripciones contradictorias previas. El sistema soporta dos puntos de entrada distintos según si el trailer ya está identificado por GPS o no, pero ambos convergen en el mismo paso final: identificación de la zona por **QR (preferido) o ID textual (alternativa/fallback)**.
>
> **Nota post-validación con cliente (sección de workflow de asignación):** se documentaron explícitamente las decisiones tomadas durante validación operativa con el cliente. Los cambios principales: (1) el estado `Pending` se eliminó del MVP (asignaciones nacen como `Confirmed`); (2) se agregó identificación híbrida de la zona (QR + ID textual); (3) se aclaró terminología de roles (Operator = personal de patio; YardManager = jefe de patio).

##### Principios del flujo

1. **El QR está en la zona físico, no en el trailer.** Pegado al pavimento o poste con epoxy. Cada zona tiene **AND** un ID textual visible (ej. "Zona Norte") pintado/impreso de forma legible junto al QR. Esto evita el costo operativo de mantener QRs en cada trailer (especialmente visitantes) y provee fallback cuando el QR está dañado/sucio/iluminado/nocturno.
2. **El sistema usa la información que ya tiene.** Si el trailer tiene GPS Samsara, el sistema ya sabe quién es; el personal de patio solo confirma zona.
3. **El personal de patio identifica al trailer solo cuando es necesario.** Trailers visitantes/sin GPS requieren identificación manual; trailers con GPS no.
4. **Identificación híbrida de la zona.** El personal de patio elige entre escanear QR (preferido cuando funciona) o teclear ID con autocomplete (fallback cuando QR no funciona). Ambos métodos producen el mismo resultado.
5. **Verificación cruzada en backend.** Si el trailer tiene GPS y la posición está en una **zona DISTINTA** a la identificada (no a nivel de zona, ver sección 14.9.8 para justificación), se genera anomalía `GpsZoneMismatch` para revisión. La validación a nivel de zona exacta NO es viable por la precisión del GPS comercial.

##### Punto de entrada A: desde tarea pendiente (caso típico)

Aplica cuando un trailer ya fue detectado por GPS (90% de los casos):

```
T+0   Operator abre yms-mobile → Tab Inicio.
      Ve "ABC-1234 detectado en zona Norte hace 2 min".

T+1   Toca la tarjeta del trailer.
      Modal: "ABC-1234 → ¿En qué zona?"
      Dos opciones:
         [📷 Escanear QR]  o  [⌨️ Buscar por ID]

T+2a  OPCIÓN QR (preferida):
      Toca "Escanear QR". Cámara abre, scanner activo.
      Personal de patio apunta al QR físico de la zona Z3.
      Sistema decodifica el QR (token firmado HMAC).

T+2b  OPCIÓN ID TEXTUAL (alternativa/fallback):
      Toca "Buscar por ID".
      Tipea "Z3" o "S07" (autocomplete activo).
      Sistema sugiere coincidencias mientras tipea.
      Selecciona "Z3" de la lista.

T+3   Confirmación: "ABC-1234 → Z3. ¿Confirmar?"
      Detalle de la zona visible: zona, código, estado.

T+4   Toca [Confirmar].
      Asignación creada en estado Confirmed. Toast: "Asignación confirmada."
      Vuelve a Tab Inicio sin la tarea de ABC-1234.
```

**Total:**
- Vía QR: ~10-15 segundos.
- Vía ID textual: ~15-20 segundos.

##### Punto de entrada B: desde FAB (caso especial)

Aplica para trailers sin GPS, visitantes, o cuando el personal de patio quiere asignar antes de que el sistema detecte:

```
T+0   Operator abre yms-mobile.
      Toca FAB "+ Acciones" → "Registrar entrada en zona".

T+1   Modal: "¿Qué trailer estás asignando?"
      Tres opciones:
      a. Campo de búsqueda (autocomplete).
      b. Lista "Trailers recientes en este yard sin zona".
      c. [+ Trailer nuevo] (registro manual).

T+2   Personal de patio elige opción según contexto:
      - Tipea las primeras letras → autocomplete.
      - O selecciona de la lista de recientes (1 toque).
      - O registra trailer nuevo si es visitante (Sprint 11.5).

T+3   Trailer identificado.
      Modal: "[trailer] → ¿En qué zona?"
      Dos opciones:
         [📷 Escanear QR]  o  [⌨️ Buscar por ID]

T+4-7 Mismo flujo que punto A desde T+2 en adelante (QR o ID textual).
```

**Total: ~20-30 segundos** dependiendo de qué opciones usa el personal de patio.

##### Punto de entrada C: desde yms-web (uso secundario, casos excepcionales)

> ⚠️ **VARIANTE SECUNDARIA — usar con precaución.** Este flujo es **menos confiable** que los anteriores porque el personal de patio en oficina no está viendo físicamente el trailer ni la zona. Asigna en base a información reportada (radio, llamada, indicación verbal). Conservar este flujo es útil para casos excepcionales pero **NO debe ser el flujo principal**.

En `yms-web`, el escaneo QR físico no es práctico. El equivalente es:

```
T+0   Operator abre yms-web.
      Ve tablero del yard con todos las zonas.

T+1   Click en zona vacía (visualmente verde) donde quiere asignar.

T+2   Modal: "Asignar trailer a la zona Z3"
      Campo de búsqueda + lista de recientes.

T+3   Selecciona el trailer.
      Confirmación visible.

T+4   [Confirmar] → asignación creada.
```

**Importante operativamente:** este flujo **NO debe ser la práctica habitual**. Asume que alguien en el patio reportó verbalmente la posición correcta. La verificación cruzada en backend (GPS vs zona) sigue funcionando como salvaguarda automática y detectará discrepancias.

**Recomendación de uso:**
- ✅ Usar para corregir asignaciones rápidamente sin necesidad de salir al patio.
- ✅ Usar cuando un integrante del personal de patio reportó por radio que el trailer ya está estacionado.
- ❌ NO usar como flujo habitual.
- ❌ NO usar para asignar trailers que el personal de patio en PC NO ha visto físicamente NI ha sido confirmado por alguien en el patio.

##### Backend: comando único, tres formas de identificación de la zona

```csharp
public sealed record RegisterEntryCommand(
    Guid TrailerId,                  // resuelto por flujo A (GPS) o B (selección manual)
    Guid ZoneId,                     // resuelto por QR (móvil), ID textual (móvil), o click (web)
    AssignmentSource Source,         // QrScan | ManualId | WebClick | LegacyManual
    string? QrToken,                 // solo si Source == QrScan: firma HMAC de la zona
    string IdempotencyKey
) : IRequest<Result<AssignmentDto>>;

public enum AssignmentSource
{
    QrScan = 1,        // personal de patio escaneó QR físico de la zona (preferido en móvil)
    ManualId = 2,      // personal de patio tipeó/buscó el ID textual de la zona (alternativa móvil)
    WebClick = 3,      // personal de patio hizo click en zona del tablero SVG (yms-web, secundario)
    LegacyManual = 4   // creado por acción administrativa o integración (TMS, etc.)
}
```

**Validaciones del handler:**

1. Si `Source == QrScan`: validar `QrToken` (HMAC firmado, no expirado, corresponde al `ZoneId`).
2. Si `Source == ManualId`: NO requiere QrToken pero valida estrictamente el permiso del usuario sobre el yard de la zona (sin token, la única salvaguarda contra asignaciones a zonas de otros yards es el permiso por yard).
3. Verificar que `Trailer` existe y no tiene asignación activa en otro zona.
4. Verificar que `Zone` existe, está libre (no ocupado), y `IsActive == true`.
5. Verificar que `User` tiene rol `Operator` o superior en el yard de la zona.
6. Crear `Assignment` con `Status = Confirmed` y `Source` registrada.
7. Después del SaveChanges (vía evento `AssignmentCreatedEvent`):
   - El AnomalyDetector verifica GPS↔zona (sección 14.9.9) y crea anomalía si aplica.
   - Outbox de integraciones envía evento a TMS/WMS si hay subscribers.

##### Flujo offline (cuando móvil sin red)

El flujo es idéntico desde la perspectiva del personal de patio. La diferencia está debajo:

```
T+0-T+5   Operator hace flujo normal. UI no le notifica si está offline.
T+5+      Comando se encola en OutboxService local con IdempotencyKey.
          UI muestra badge "1 pendiente de sincronizar" en banner persistente.
          Asignación visible localmente como "pendiente de sincronizar" (icono ⏳).
          (Esto es indicador UI local del modo offline, no es un estado del enum AssignmentStatus.)

T+15min   Vuelve la red. Background Sync dispara drain del outbox.
          Comando se envía con su IdempotencyKey original.
          Backend procesa, retorna 201 Created.
          UI marca asignación como confirmada.
          Banner se actualiza.

Si conflicto: backend retorna 409 con código (ej. TrailerAlreadyRegistered).
          UI muestra modal de conflicto con opciones:
          - "Cambiar de zona" → reabre flujo de asignación.
          - "Ver quién lo tomó" → muestra detalle de la zona.
          - "Cancelar mi operación" → descarta del outbox.
```

##### Tests bloqueantes del flujo

| Test | Verificar |
|---|---|
| `RegisterEntry_FromTaskCard_QrSuccess` | Flujo A completo end-to-end |
| `RegisterEntry_FromFab_AutocompleteFlow` | Flujo B con identificación por autocomplete |
| `RegisterEntry_FromFab_RecentTrailerFlow` | Flujo B con identificación por lista de recientes |
| `RegisterEntry_FromWeb_ClickFlow` | Flujo C en yms-web |
| `RegisterEntry_QrTokenExpired_Rejects` | QR firmado >24h rechaza |
| `RegisterEntry_QrTokenMismatch_Rejects` | QR firmado para otro zona rechaza |
| `RegisterEntry_OfflineThenSync_PreservesIdempotency` | Operación offline se sincroniza correctamente |
| `RegisterEntry_Concurrent_OnlyOneWins` | Dos miembros del personal de patio intentando misma zona, uno gana |
| `RegisterEntry_GpsMismatch_GeneratesAnomaly` | Si GPS está lejos de la zona, anomalía se crea |

#### 14.3.20. Arquitectura de navegación de la PWA móvil

> Define la estructura de pantallas y navegación de `yms-mobile`. Es **la espina dorsal** de la UX del personal de patio en campo: las decisiones aquí definen cómo se siente la app cuando el personal de patio la usa decenas de veces al día.

##### Patrón de navegación: Bottom Navigation + FAB

Decisión cerrada: **bottom navigation con 4 tabs fijos abajo + FAB (Floating Action Button) para la acción principal**. Es el patrón estándar de apps operacionales modernas (Uber, FedEx, Slack mobile) y es el que mejor se adapta al personal de patio con prisa, ocasionalmente con guantes, usando una mano.

```
┌─────────────────────────────────────────┐
│ ┌─ Header ──────────────────────────┐   │
│ │ Yard: Norte ▼      [🔔3] [👤]    │   │
│ └─────────────────────────────────────┘   │
│ ┌─ Banner sync (solo si aplica) ──┐      │
│ │ ⚠ 2 pendientes por sincronizar │      │
│ └──────────────────────────────────┘      │
│                                          │
│                                          │
│       ┌──────────────────────┐          │
│       │                      │          │
│       │    Contenido de      │          │
│       │    la pantalla       │          │
│       │    actual            │          │
│       │                      │          │
│       └──────────────────────┘          │
│                                          │
│                                ╔═══╗    │
│                                ║ + ║◄── FAB
│                                ╚═══╝    │
│                                          │
│ ┌─ Bottom Navigation ──────────────┐    │
│ │  🏠      📋       🔍       ⚙️    │    │
│ │ Inicio Tablero  Buscar    Más   │    │
│ └─────────────────────────────────────┘    │
└─────────────────────────────────────────┘
```

##### Estructura de pantallas

```
yms-mobile — Mapa completo de pantallas
═════════════════════════════════════════

[Login]
   │
   ▼
[Selector de yard] (solo si tiene acceso a >1 yard)
   │
   ▼
┌─────────── App principal con bottom nav ───────────┐
│                                                     │
│ Tab 🏠 Inicio (HOME)                                │
│   └─ Tareas pendientes (lista cronológica)          │
│       ├─ [Tap en task] → Modal de asignación        │
│       └─ Pull-to-refresh                            │
│                                                     │
│ Tab 📋 Tablero                                      │
│   └─ Vista del patio con todos las zonas            │
│       ├─ [Tap en zona ocupado] → Detalle de la zona   │
│       └─ [Tap en zona libre] → Acción rápida asignar│
│                                                     │
│ Tab 🔍 Buscar                                       │
│   └─ Campo de búsqueda + resultados en vivo         │
│       └─ [Tap en resultado] → Detalle del trailer   │
│                                                     │
│ Tab ⚙️ Más                                          │
│   ├─ Mi perfil                                      │
│   ├─ Cambiar yard activo                            │
│   ├─ Ver pendientes de sincronización (si hay)      │
│   ├─ Ver conflictos pendientes (si hay)             │
│   ├─ Preferencias                                   │
│   └─ Cerrar sesión                                  │
│                                                     │
│ FAB ➕ (visible en Tab Inicio y Tablero)            │
│   └─ Bottom sheet con acciones:                     │
│       ├─ Registrar entrada en zona (escaneo QR)                  │
│       ├─ Liberar asignación (escaneo QR)            │
│       ├─ Reportar anomalía                          │
│       └─ Registrar trailer nuevo (visitante)        │
│                                                     │
└─────────────────────────────────────────────────────┘

Pantallas modales (no en bottom nav, navegadas por contexto):

[Detalle del trailer]            ← desde búsqueda, tablero, tareas
[Detalle de la zona]               ← desde tablero
[Modal de asignación]            ← desde tarea pendiente o FAB
[Cámara de escaneo QR]           ← desde modal de asignación
[Modal de salida]            ← desde detalle de zona ocupado
[Formulario de anomalía]         ← desde FAB o desde detalle
[Formulario nuevo trailer]       ← desde FAB
[Centro de notificaciones]       ← desde icono campana en header
[Lista de conflictos]            ← desde banner persistente
```

##### Componentes Angular implicados

```
libs/features/mobile-shell/
├── pages/
│   ├── home.page.ts              ← Tab Inicio (tareas pendientes)
│   ├── board.page.ts             ← Tab Tablero (vista SVG del patio)
│   ├── search.page.ts            ← Tab Buscar
│   └── more.page.ts              ← Tab Más (perfil, settings, logout)
├── components/
│   ├── shell.component.ts        ← Layout con header + bottom nav + FAB
│   ├── bottom-nav.component.ts   ← Bottom navigation
│   ├── floating-action.component.ts  ← FAB con bottom sheet
│   ├── sync-status-banner.component.ts  ← Banner persistente (ya existe)
│   ├── notification-bell.component.ts   ← Icono campana con badge
│   └── yard-selector.component.ts       ← Cambio de yard
└── routes.ts                      ← Configuración de rutas
```

##### Configuración de rutas

```typescript
// apps/yms-mobile/src/app/app.routes.ts
export const routes: Routes = [
  { path: 'login', loadComponent: () => import('@yms/features/auth/login.page') },
  {
    path: '',
    canActivate: [authGuard, requireYardSelectionGuard],
    loadComponent: () => import('@yms/features/mobile-shell/shell.component'),
    children: [
      { path: 'home', loadComponent: () => import('@yms/features/operator-home/home.page') },
      { path: 'board', loadComponent: () => import('@yms/features/board/board-mobile.page') },
      { path: 'search', loadComponent: () => import('@yms/features/search/search.page') },
      { path: 'more', loadComponent: () => import('@yms/features/more/more.page') },
      { path: 'trailer/:id', loadComponent: () => import('@yms/features/trailer-detail/trailer-detail.page') },
      { path: 'zone/:id', loadComponent: () => import('@yms/features/zone-detail/zone-detail.page') },
      { path: 'conflicts', loadComponent: () => import('@yms/features/conflicts/conflicts.page') },
      { path: 'notifications', loadComponent: () => import('@yms/features/notifications/notifications.page') },
      { path: '', redirectTo: 'home', pathMatch: 'full' }
    ]
  }
];
```

##### Decisiones de UX para campo

| Aspecto | Decisión | Razón |
|---|---|---|
| **Tap targets** | Mínimo 56×56 px (recomendación Material es 48; vamos más grande) | Personal de patio con guantes ocasionales, prisa, dedos sucios |
| **Tipografía** | Mínimo 16 px en formularios; 14 px en listas densas | Legibilidad bajo sol, sin lentes |
| **Confirmaciones destructivas** | Bottom sheet con doble tap (no swipe peligroso) | Evitar ejecuciones accidentales con la mano que sostiene el celular |
| **Modo alto contraste** | Toggle en preferencias | Pantalla bajo sol directo |
| **Vibración háptica** | En confirmaciones exitosas y errores | Feedback no-visual cuando el personal de patio no mira la pantalla |
| **Sonidos** | Opcionales, deshabilitados por default | Patios ruidosos los hacen inútiles; vibración es mejor |
| **Orientación** | Solo portrait | El uso esperado es vertical; landscape no aporta valor |
| **Modo oscuro** | Auto según sistema operativo | Personal de patio en turnos nocturnos lo agradecerá |

##### Decisiones arquitectónicas registradas

| # | Decisión | Razón | Trade-off aceptado |
|---|---|---|---|
| 1 | Bottom nav + FAB (no drawer hamburguesa) | Patrón estándar de apps operacionales; mejor para uso con una mano | 4 destinos máximo en el bottom nav |
| 2 | 4 tabs fijos: Inicio, Tablero, Buscar, Más | Cubre los flujos principales sin saturar | Funciones secundarias van en "Más" |
| 3 | FAB con bottom sheet (no menú vertical) | Mejor para opciones de igual prioridad | Hay que cuidar que no crezca a >5 acciones |
| 4 | Solo orientación portrait | Operación con una mano, no sostener celular horizontal | Tablet podría aprovechar landscape; aceptable |
| 5 | Vibración háptica para feedback | Útil cuando el personal de patio no mira pantalla | Algunas plataformas tienen API limitada |

#### 14.3.21. Pantalla home del Operator (tareas pendientes)

> Define la pantalla que el `Operator` ve al abrir `yms-mobile`. Es la pantalla **más importante de toda la app**: es lo primero que el personal de patio ve y debe responder a la pregunta "¿qué hago ahora?".

##### Diseño de la pantalla

```
┌─────────────────────────────────────────────┐
│ Yard: Norte ▼              [🔔 2] [👤]      │
├─────────────────────────────────────────────┤
│                                             │
│  Pendientes (5)                             │
│                                             │
│  ┌─────────────────────────────────────┐   │
│  │ 🆕  ABC-1234            hace 2 min  │   │
│  │     Detectado en zona Norte         │   │
│  │     [Registrar entrada en zona →]                │   │
│  └─────────────────────────────────────┘   │
│                                             │
│  ┌─────────────────────────────────────┐   │
│  │ 🆕  XYZ-9999            hace 8 min  │   │
│  │     Detectado en zona Sur           │   │
│  │     [Registrar entrada en zona →]                │   │
│  └─────────────────────────────────────┘   │
│                                             │
│  ┌─────────────────────────────────────┐   │
│  │ ⏰  DEF-5678           hace 47 min  │   │
│  │     Esperando asignación            │   │
│  │     [Registrar entrada en zona →]                │   │
│  └─────────────────────────────────────┘   │
│                                             │
│  ┌─────────────────────────────────────┐   │
│  │ ⚠️  GHI-1111            hace 2h 14m │   │
│  │     Sin GPS reciente                │   │
│  │     [Verificar manualmente →]       │   │
│  └─────────────────────────────────────┘   │
│                                             │
│  ┌─────────────────────────────────────┐   │
│  │ 🔴  JKL-2222            anomalía    │   │
│  │     GPS inconsistente con zona Z3│   │
│  │     [Revisar →]                     │   │
│  └─────────────────────────────────────┘   │
│                                             │
│  Pull-to-refresh ↓                          │
│                                ╔═══╗       │
│                                ║ + ║       │
│                                ╚═══╝       │
├─────────────────────────────────────────────┤
│  🏠   📋   🔍   ⚙️                          │
└─────────────────────────────────────────────┘
```

##### Tipos de tareas pendientes

| Icono | Tipo | Origen | Acción esperada |
|---|---|---|---|
| 🆕 | Trailer detectado sin asignar | Worker Samsara generó `EnteredYard` o `MovedToZone` sin assignment activo | Registrar entrada en zona |
| ⏰ | Trailer esperando asignación >30 min | El de arriba pero ha pasado tiempo notable | Registrar entrada en zona con prioridad |
| ⚠️ | Trailer sin GPS reciente | `LastPositionAt` > 2h y está en yard | Verificar manualmente |
| 🔴 | Anomalía abierta del personal de patio | `Anomaly` con `Type` operacional pendiente | Revisar y resolver |

##### Ordenamiento

**Lista cronológica simple, más reciente arriba.** Decisión confirmada en auditoría funcional.

Excepción: las anomalías abiertas con severidad `High` aparecen siempre arriba, independiente de su antigüedad. Es la única regla de priorización forzada.

##### Comportamiento operativo

- **Pull-to-refresh** dispara recarga manual (sin esperar SignalR).
- **SignalR push** agrega elementos arriba en tiempo real cuando llegan nuevas tareas, con badge de "(+1) Nuevo" en el header del tab Inicio.
- **Tap en tarea** abre el modal de acción correspondiente (asignar, verificar, revisar).
- **Long press en tarea** abre menú contextual con opciones secundarias (ver detalle, marcar como vista sin acción, etc.).
- **Sin tareas** muestra estado vacío con mensaje motivador: "✓ Todo al día. No hay trailers pendientes."

##### Backend: query

Endpoint nuevo: `GET /api/v1/yards/{yardId}/operator/pending-tasks`

```csharp
public record OperatorPendingTaskDto(
    Guid Id,
    OperatorTaskType Type,           // NewTrailerDetected | StaleAwaiting | GpsLost | OpenAnomaly
    Guid TrailerId,
    string TrailerNumber,
    DateTime DetectedAt,
    string? Description,             // ej. "Detectado en zona Norte"
    AnomalySeverity? Severity,       // solo para OpenAnomaly
    string ActionLabel,              // ej. "Registrar entrada en zona"
    string ActionRoute               // ej. "/trailer/abc-id/assign"
);

// Query LINQ
public async Task<List<OperatorPendingTaskDto>> GetPendingTasksAsync(Guid yardId, CancellationToken ct)
{
    var trailers = await _db.Trailers
        .AsNoTracking()
        .Where(t => t.CurrentYardId == yardId
                  && !_db.Assignments.Any(a => a.TrailerId == t.Id
                                             && a.Status != AssignmentStatus.Released))
        .Select(t => new {
            t.Id, t.Number, t.LastPositionAt,
            DetectedAt = _db.MovementEvents
                .Where(m => m.TrailerId == t.Id && m.YardId == yardId)
                .OrderByDescending(m => m.OccurredAt)
                .Select(m => m.OccurredAt)
                .FirstOrDefault()
        })
        .ToListAsync(ct);

    var openAnomalies = await _db.Anomalies
        .AsNoTracking()
        .Where(a => a.YardId == yardId && a.Status == AnomalyStatus.Open)
        .Select(a => new { a.Id, a.TrailerId, a.Type, a.Severity, a.DetectedAt, a.Notes,
                           TrailerNumber = _db.Trailers.Where(t => t.Id == a.TrailerId)
                               .Select(t => t.Number).FirstOrDefault() })
        .ToListAsync(ct);

    var tasks = new List<OperatorPendingTaskDto>();

    foreach (var t in trailers)
    {
        var staleness = DateTime.UtcNow - t.DetectedAt;
        var hasNoRecentGps = t.LastPositionAt < DateTime.UtcNow.AddHours(-2);

        var type = hasNoRecentGps ? OperatorTaskType.GpsLost
                  : staleness > TimeSpan.FromMinutes(30) ? OperatorTaskType.StaleAwaiting
                  : OperatorTaskType.NewTrailerDetected;

        tasks.Add(new OperatorPendingTaskDto(
            Id: t.Id,
            Type: type,
            TrailerId: t.Id,
            TrailerNumber: t.Number,
            DetectedAt: t.DetectedAt,
            Description: hasNoRecentGps ? "Sin GPS reciente" : "Detectado en yard",
            Severity: null,
            ActionLabel: hasNoRecentGps ? "Verificar manualmente" : "Registrar entrada en zona",
            ActionRoute: $"/trailer/{t.Id}/assign"
        ));
    }

    foreach (var a in openAnomalies)
    {
        tasks.Add(new OperatorPendingTaskDto(
            Id: a.Id,
            Type: OperatorTaskType.OpenAnomaly,
            TrailerId: a.TrailerId,
            TrailerNumber: a.TrailerNumber!,
            DetectedAt: a.DetectedAt,
            Description: a.Notes,
            Severity: a.Severity,
            ActionLabel: "Revisar",
            ActionRoute: $"/anomaly/{a.Id}"
        ));
    }

    // Ordenar: anomalías High primero, luego cronológico
    return tasks
        .OrderByDescending(t => t.Severity == AnomalySeverity.High)
        .ThenByDescending(t => t.DetectedAt)
        .ToList();
}
```

##### Performance objetivo

| Volumen | P95 |
|---|---|
| 50 trailers en yard, 5 anomalías abiertas | <100 ms |
| 620 trailers en yard, 50 anomalías abiertas | <300 ms |
| 700 trailers en yard, 100 anomalías abiertas | <500 ms |

##### Tests bloqueantes

| Test | Verificar |
|---|---|
| `PendingTasks_NewTrailer_Appears` | Trailer recién detectado aparece como `NewTrailerDetected` |
| `PendingTasks_OldTrailer_BecomesStale` | Tras 30min se reclasifica como `StaleAwaiting` |
| `PendingTasks_NoGps_BecomesGpsLost` | Tras 2h sin GPS, reclasifica a `GpsLost` |
| `PendingTasks_HighAnomalyAlwaysFirst` | Anomalía High aparece arriba aunque sea más vieja |
| `PendingTasks_EmptyYard_ReturnsEmpty` | Yard vacío devuelve lista vacía |
| `PendingTasks_TrailerWithAssignment_ExcludedFromTasks` | Trailer ya asignado no aparece |

#### 14.3.22. Resoluciones de patrones de UX recurrentes

> Define decisiones de UX que se aplican consistentemente en toda la app.

##### Confirmaciones destructivas

Acciones destructivas (eliminar trailer, descartar conflicto, forzar cierre, eliminar usuario) usan **confirmación tipo GitHub**:

```
┌─────────────────────────────────────────────┐
│ ⚠️ Eliminar trailer ABC-1234                 │
│                                             │
│ Esta acción no se puede deshacer.           │
│ El histórico de movimientos se preserva.    │
│                                             │
│ Para confirmar, escribe el número exacto:   │
│ ┌─────────────────────────────────────┐   │
│ │ ABC-1234                              │   │
│ └─────────────────────────────────────┘   │
│                                             │
│        [Cancelar]  [Eliminar (deshabilitado hasta tipear)] │
└─────────────────────────────────────────────┘
```

El botón de acción destructiva queda **deshabilitado** hasta que el personal de patio tipea exactamente el identificador. Patrón aplicable en:

- Eliminar trailer.
- Descartar operación en conflicto.
- Forzar cierre de asignación de zona ocupado.
- Eliminar usuario o revocar acceso.
- Despublicar layout activo (si se permitiera).

##### Indicador de calidad de GPS

En el detalle del trailer, mostrar el estado del GPS:

| Estado | Indicador visual | Criterio |
|---|---|---|
| ✅ Confiable | Verde | Última posición < 2 min |
| ⚠️ Inconsistente | Amarillo | Última posición 2-30 min, o saltos >50m en última hora |
| ❌ Sin reporte | Rojo | Última posición > 2 h |
| 🚫 Sin GPS | Gris | `SamsaraDeviceId is null` |

**Backend:** el estado se calcula on-the-fly al consultar el detalle del trailer. No se persiste — el cliente recibe `gpsQuality: 'reliable' | 'inconsistent' | 'stale' | 'no-gps'` calculado en el momento de la query.

```csharp
public static GpsQuality CalculateGpsQuality(Trailer t, IEnumerable<MovementEvent> recentMoves)
{
    if (t.SamsaraDeviceId is null) return GpsQuality.NoGps;
    if (t.LastPositionAt is null) return GpsQuality.Stale;

    var sinceLast = DateTime.UtcNow - t.LastPositionAt.Value;
    if (sinceLast > TimeSpan.FromHours(2)) return GpsQuality.Stale;
    if (sinceLast > TimeSpan.FromMinutes(30)) return GpsQuality.Inconsistent;

    // Verificar saltos en la última hora (jitter)
    var lastHour = recentMoves.Where(m => m.OccurredAt > DateTime.UtcNow.AddHours(-1)).ToList();
    if (HasJumps(lastHour, thresholdMeters: 50)) return GpsQuality.Inconsistent;

    return GpsQuality.Reliable;
}
```

##### Cambio de yard activo

Si un usuario tiene acceso a múltiples yards, el flujo es:

1. **Tras login**, si `accessibleYards.Count > 1`: redirige a `/select-yard` con la lista de yards accesibles. Si solo tiene 1 yard, redirige automáticamente al home con ese yard activo.
2. **Yard activo persiste en `localStorage`** bajo key `yms.activeYardId`. Persistencia tras cierre del browser hasta cambio explícito o expiración del JWT.
3. **Cambiar yard:**
   - **yms-web:** dropdown en header (siempre visible) con yards accesibles del usuario.
   - **yms-mobile:** opción en tab "Más" → "Cambiar yard" → bottom sheet con lista.
4. **Al cambiar yard**, el cliente:
   - Actualiza `localStorage.yms.activeYardId`.
   - Llama `RealtimeService.setActiveYard(newYardId)` que invoca el método `SubscribeToYard` en el hub (cubre B13 de auditoría técnica).
   - Limpia caché local de queries del yard anterior (Signal Stores).
   - Recarga datos del nuevo yard (home, tablero).
   - Navega a `/home` por defecto (no preserva ruta del yard anterior).

##### Validaciones

- **Server-side:** cada request incluye el yard activo en el header `X-Active-Yard-Id`. El backend valida que el usuario tiene acceso al yard. Si no, retorna `403 Forbidden`. Esta validación es **adicional** a la autorización por endpoint (defensa en profundidad).
- **Client-side:** si el usuario pierde acceso al yard activo (revocación de permisos en tiempo real), el siguiente request retorna 403 y el cliente fuerza re-selección de yard.

##### Test bloqueante

```typescript
test('change yard preserves activeYardId across page reload', async () => {
  // 1. Usuario logueado con acceso a 3 yards
  await loginAs('user-with-3-yards');

  // 2. Selecciona Yard B
  await page.click('[data-yard-id="yard-b"]');
  expect(localStorage.getItem('yms.activeYardId')).toBe('yard-b');

  // 3. Recarga la página
  await page.reload();

  // 4. Sigue en Yard B (no vuelve al selector)
  expect(await page.title()).toContain('Yard B');
});
```

#### 14.3.23. Tabla resumen — dónde va cada cosa

| Tema | Capa | Mecanismo |
|---|---|---|
| Validación de formularios | Presentation | Reactive forms tipados |
| Validación de reglas de UX | Presentation | Validators custom |
| Validación de negocio | Backend | (se confía solo en backend) |
| Estado local de UI | Component | `signal()` local |
| Estado de feature | Application | Signal Store |
| Estado global (sesión, red) | Cross-cutting | Signal Stores en `libs/shared/state` |
| HTTP requests | Infrastructure | `ApiClient` + servicios `*-api.service.ts` |
| JWT / refresh | Infrastructure | `AuthInterceptor` + `AuthService` |
| Idempotencia | Infrastructure | Header `Idempotency-Key` generado en cliente |
| Errores transversales | Infrastructure | `errorInterceptor` + notificaciones globales |
| Errores de negocio | Component | Switch sobre `AppError.code` |
| Tiempo real | Infrastructure | `RealtimeService` (SignalR) |
| Persistencia local | Infrastructure | `PersistenceService` (Dexie/IndexedDB) |
| Cola offline | Infrastructure | `OutboxService` |
| Routing | Cross-cutting | `app.routes.ts` + lazy loading |
| Guards | Cross-cutting | `authGuard`, `roleGuard` funcionales |
| Navegación móvil | Presentation | Bottom nav + FAB (sección 14.3.20) |
| Captura de fotos | Infrastructure | `PhotoCaptureService` (sección 14.3.24) |
| i18n | Cross-cutting | `@angular/localize` |
| Theming | Cross-cutting | Variables CSS + Tailwind |
| Lazy loading | Build | `loadChildren` por feature |
| Performance | Build + Runtime | OnPush, defer blocks, virtual scroll |
| Logs / errores | Cross-cutting | `LoggerService` + Sentry |

#### 14.3.24. Captura de fotos para incidencias

> Sistema compartido de captura de fotos usado por: registro de trailer en campo (F8), salida con daños (F10), reporte de anomalías (F15).

##### Servicio Angular

```typescript
// libs/data-access/photos/photo-capture.service.ts
@Injectable({ providedIn: 'root' })
export class PhotoCaptureService {
  /**
   * Captura una foto usando la cámara del dispositivo.
   * Retorna un Blob comprimido a JPEG quality 85, max 1080p.
   */
  async capturePhoto(): Promise<Blob | null> {
    if (!('mediaDevices' in navigator)) {
      throw new Error('Cámara no disponible en este dispositivo');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }
    });

    // ... mostrar UI de captura, tomar foto, parar stream ...
    // ... comprimir a JPEG quality 85 ...

    return blob;
  }

  async uploadPhoto(blob: Blob, context: PhotoContext): Promise<string> {
    const formData = new FormData();
    formData.append('photo', blob, `photo-${Date.now()}.jpg`);
    formData.append('context', JSON.stringify(context));

    const response = await firstValueFrom(this.http.post<{ photoId: string }>(
      '/api/v1/photos', formData
    ));

    return response.photoId;
  }
}

export interface PhotoContext {
  type: 'TrailerRegistration' | 'AssignmentRelease' | 'AnomalyReport';
  trailerId?: string;
  assignmentId?: string;
  anomalyId?: string;
}
```

##### Backend

```csharp
[ApiController]
[Route("api/v1/photos")]
public class PhotosController : ControllerBase
{
    [HttpPost]
    [RequestSizeLimit(10_000_000)]   // 10 MB max por foto
    public async Task<IActionResult> UploadPhoto(IFormFile photo, [FromForm] string context)
    {
        // Validar tipo de archivo
        if (!IsAllowedImageType(photo.ContentType))
            return BadRequest("Tipo de archivo no permitido. Solo JPEG/PNG.");

        // Validar tamaño
        if (photo.Length > 10_000_000)
            return BadRequest("Foto excede 10 MB.");

        // Subir a Azure Blob / S3
        var photoId = Guid.CreateVersion7();
        var url = await _storage.UploadAsync(photoId.ToString(), photo.OpenReadStream(),
                                              photo.ContentType);

        // Generar thumbnail (256x256) para previews
        await _thumbnailService.GenerateAsync(photoId, photo.OpenReadStream());

        // Persistir metadata
        var photoEntity = Photo.Create(photoId, url, photo.ContentType, photo.Length,
                                        ContextFromJson(context), _currentUser.UserId);
        _db.Photos.Add(photoEntity);
        await _db.SaveChangesAsync();

        return Ok(new { photoId, url });
    }
}
```

##### Almacenamiento

- **Producción (Hg on-premise):** filesystem del servidor on-premise en `/var/yms/photos/{yyyy}/{MM}/{photoId}.{ext}`. Backup periódico junto con la BD del cliente.
- **Lifecycle (configurable por cliente vía Settings — ADR-034):**
  - **Fotos generales** (anomalías informativas, evidencia operativa rutinaria): default `retention.photos.general.days = 365` (1 año).
  - **Fotos de daños** (`TrailerDamaged`, `SealMismatch`, incidentes con daño): default `retention.photos.damage.days = 1825` (5 años) por compliance LFPDPPP + soporte ante disputas legales con transportistas y aseguradoras.
- **Acceso:** URLs firmadas con expiración corta (15 minutos) servidas por el backend; sin hot-linking directo al filesystem.
- **Compresión:** thumbnails 256x256 generados al upload para previews rápidos.
- **Cliente con infraestructura cloud (futuro deployment):** mismo lifecycle aplica sustituyendo filesystem por blob storage equivalente (Azure Blob, AWS S3).

##### Límites operativos

| Operación | Límite |
|---|---|
| Fotos por trailer (registro) | 1 |
| Fotos por salida con daños | 5 |
| Fotos por anomalía | 10 |
| Tamaño máximo por foto | 10 MB |
| Resolución máxima | 1920x1080 |
| Formato | JPEG/PNG |

#### 14.3.25. Paquetes npm recomendados

```json
{
  "dependencies": {
    "@angular/core": "^18.0.0",
    "@angular/router": "^18.0.0",
    "@angular/common": "^18.0.0",
    "@angular/forms": "^18.0.0",
    "@angular/cdk": "^18.0.0",
    "@angular/service-worker": "^18.0.0",
    "@angular/localize": "^18.0.0",
    "@ngrx/signals": "^18.0.0",
    "@ngrx/operators": "^18.0.0",
    "@microsoft/signalr": "^8.0.0",
    "rxjs": "^7.8.0",
    "leaflet": "^1.9.0",
    "dexie": "^4.0.0",
    "tailwindcss": "^3.4.0"
  },
  "devDependencies": {
    "@playwright/test": "^1.45.0",
    "@testing-library/angular": "^17.0.0",
    "vitest": "^2.0.0",
    "msw": "^2.3.0",
    "@nx/angular": "^19.0.0",
    "@sentry/angular": "^8.0.0"
  }
}
```

#### 14.3.26. Decisiones arquitectónicas registradas (ADRs implícitos)

| # | Decisión | Razón | Trade-off aceptado |
|---|---|---|---|
| 1 | Standalone components, sin NgModules | Estándar Angular moderno, menos boilerplate. | Equipo debe estar familiarizado con el modelo nuevo. |
| 2 | NgRx Signal Store en lugar de NgRx tradicional | Menos boilerplate, signals nativos, más rápido. | Comunidad más pequeña que NgRx clásico. |
| 3 | Errores tipados con `AppError` discriminated union | Type-safe, autocompletado en `switch` | Mantener sincronía con códigos del backend. |
| 4 | Toda mutación pasa por OutboxService (incluso online) | Código uniforme, robusto a cortes de red. | Levísima latencia adicional (negligible). |
| 5 | Feature-based folders con monorepo (Nx) | Escalable, reusabilidad clara entre web y mobile. | Setup inicial más complejo. |
| 6 | Reactive forms tipados, no template-driven | Type-safety, testabilidad. | Más verboso al inicio. |
| 7 | Tailwind + componentes propios, no Material | Identidad visual propia, menos peso de bundle. | Hay que construir el design system. |
| 8 | SVG para tablero (no Canvas) | Interactividad nativa, accesible, debug fácil. | Si el patio crece >un yard típico, evaluar migrar a Canvas. |
| 9 | Lazy loading agresivo por feature | Bundle inicial pequeño, carga rápida. | Algunas transiciones tienen lazy load (mitigado con prefetch). |
| 10 | Idempotency-Key en cada mutación | Garantiza que retries no duplican. | Backend debe respetar el contrato (ya lo hace, sección 14.2.10). |


### ✅ 14.4. Autorización y permisos por yard

> Esta sección reemplaza la antigua "Multi-tenancy detallado". Como el sistema ya no es SaaS multi-tenant sino instancia-por-cliente, lo que importa aquí es la autorización **dentro** de la instancia: qué usuario puede ver y operar qué yards, qué endpoints requieren qué nivel de acceso, y cómo se aplica esto de forma infalible.

#### 14.4.1. Modelo conceptual

Cada usuario tiene:

- Un **`GlobalRole`** que define su capacidad general en el sistema:
  - `Admin`: acceso completo a todos los yards y configuración del sistema.
  - `Operator`: usuario operativo. Su acceso a yards se define vía `UserYardAccess`.
  - `Viewer`: usuario de solo lectura. Su acceso a yards se define vía `UserYardAccess`.
- Cero o más entradas en **`UserYardAccess`** que le otorgan rol específico por yard:
  - `YardManager`: puede configurar el yard, cambiar layouts, gestionar usuarios del yard.
  - `Operator`: puede crear/confirmar/liberar asignaciones, registrar movimientos.
  - `Viewer`: solo lectura del yard.

> **Regla de oro:** un usuario `Admin` global no necesita filas en `UserYardAccess`. Para cualquier otro rol global, el acceso a un yard específico **requiere** una fila activa en `UserYardAccess`.

#### 14.4.2. Entidad `UserYardAccess`

```csharp
// src/YMS.Domain/Entities/UserYardAccess.cs
namespace YMS.Domain.Entities;

public class UserYardAccess : AuditableEntity
{
    public Guid UserId { get; private set; }
    public Guid YardId { get; private set; }
    public YardRole YardRole { get; private set; }
    public DateTime GrantedAt { get; private set; }
    public Guid GrantedByUserId { get; private set; }
    public DateTime? RevokedAt { get; private set; }
    public Guid? RevokedByUserId { get; private set; }

    private UserYardAccess() { }

    public UserYardAccess(Guid userId, Guid yardId, YardRole role, Guid grantedByUserId)
    {
        UserId = userId;
        YardId = yardId;
        YardRole = role;
        GrantedAt = DateTime.UtcNow;
        GrantedByUserId = grantedByUserId;
    }

    public void Revoke(Guid revokedByUserId)
    {
        if (RevokedAt is not null) return;
        RevokedAt = DateTime.UtcNow;
        RevokedByUserId = revokedByUserId;
    }

    public bool IsActive => RevokedAt is null;
}

public enum YardRole { YardManager, Operator, Viewer }
```

#### 14.4.3. Servicio `ICurrentUser` con permisos por yard

```csharp
// src/YMS.Application/Common/Interfaces/ICurrentUser.cs
public interface ICurrentUser
{
    Guid UserId { get; }
    string Username { get; }
    GlobalRole GlobalRole { get; }
    bool IsAuthenticated { get; }

    /// <summary>True si el usuario es Admin global o tiene acceso activo al yard.</summary>
    Task<bool> CanAccessYardAsync(Guid yardId, CancellationToken ct = default);

    /// <summary>True si el usuario es Admin global o tiene rol >= required en el yard.</summary>
    Task<bool> HasYardRoleAsync(Guid yardId, YardRole minimumRole, CancellationToken ct = default);

    /// <summary>Lista de yards a los que el usuario tiene acceso.</summary>
    Task<IReadOnlyList<Guid>> GetAccessibleYardIdsAsync(CancellationToken ct = default);
}
```

##### Implementación

```csharp
// src/YMS.Infrastructure/Auth/CurrentUser.cs
internal sealed class CurrentUser : ICurrentUser
{
    private readonly IHttpContextAccessor _http;
    private readonly IApplicationDbContext _db;
    private readonly IMemoryCache _cache;

    public Guid UserId => GetClaim<Guid>("sub", Guid.Parse);
    public string Username => GetClaim<string>("preferred_username", x => x);
    public GlobalRole GlobalRole => GetClaim<GlobalRole>("global_role", Enum.Parse<GlobalRole>);
    public bool IsAuthenticated => _http.HttpContext?.User.Identity?.IsAuthenticated ?? false;

    public async Task<bool> CanAccessYardAsync(Guid yardId, CancellationToken ct)
    {
        if (GlobalRole == GlobalRole.Admin) return true;
        var accessible = await GetAccessibleYardIdsAsync(ct);
        return accessible.Contains(yardId);
    }

    public async Task<bool> HasYardRoleAsync(Guid yardId, YardRole minimum, CancellationToken ct)
    {
        if (GlobalRole == GlobalRole.Admin) return true;

        var cacheKey = $"yard-access:{UserId}:{yardId}";
        if (_cache.TryGetValue<YardRole?>(cacheKey, out var cachedRole))
            return cachedRole is not null && cachedRole.Value <= minimum;

        var role = await _db.UserYardAccess
            .Where(a => a.UserId == UserId && a.YardId == yardId && a.RevokedAt == null)
            .Select(a => (YardRole?)a.YardRole)
            .FirstOrDefaultAsync(ct);

        _cache.Set(cacheKey, role, TimeSpan.FromMinutes(5));
        return role is not null && role.Value <= minimum;
    }

    public async Task<IReadOnlyList<Guid>> GetAccessibleYardIdsAsync(CancellationToken ct)
    {
        if (GlobalRole == GlobalRole.Admin)
        {
            return await _db.Yards.Select(y => y.Id).ToListAsync(ct);
        }

        var cacheKey = $"accessible-yards:{UserId}";
        if (_cache.TryGetValue<List<Guid>>(cacheKey, out var cached))
            return cached!;

        var yardIds = await _db.UserYardAccess
            .Where(a => a.UserId == UserId && a.RevokedAt == null)
            .Select(a => a.YardId)
            .ToListAsync(ct);

        _cache.Set(cacheKey, yardIds, TimeSpan.FromMinutes(5));
        return yardIds;
    }

    private T GetClaim<T>(string type, Func<string, T> parse)
    {
        var raw = _http.HttpContext?.User.FindFirst(type)?.Value;
        return raw is null ? default! : parse(raw);
    }
}
```

> **Sobre el orden de los enums**: `YardRole` está ordenado de menor a mayor restricción (`YardManager = 0, Operator = 1, Viewer = 2`). La comparación `role.Value <= minimum` significa "el usuario tiene al menos el nivel requerido" (mayor poder).

#### 14.4.4. Atributo `[RequireYardRole]` para controllers

```csharp
// src/YMS.Api/Authorization/RequireYardRoleAttribute.cs
[AttributeUsage(AttributeTargets.Method | AttributeTargets.Class)]
public class RequireYardRoleAttribute : Attribute, IAsyncAuthorizationFilter
{
    private readonly YardRole _minimumRole;
    private readonly string _yardIdRouteParam;

    public RequireYardRoleAttribute(YardRole minimumRole, string yardIdParam = "yardId")
    {
        _minimumRole = minimumRole;
        _yardIdRouteParam = yardIdParam;
    }

    public async Task OnAuthorizationAsync(AuthorizationFilterContext ctx)
    {
        var currentUser = ctx.HttpContext.RequestServices.GetRequiredService<ICurrentUser>();

        if (!ctx.RouteData.Values.TryGetValue(_yardIdRouteParam, out var raw) ||
            !Guid.TryParse(raw?.ToString(), out var yardId))
        {
            ctx.Result = new BadRequestObjectResult(new
            {
                code = "Auth.YardIdMissing",
                message = $"La ruta no contiene el parámetro {_yardIdRouteParam}."
            });
            return;
        }

        if (!await currentUser.HasYardRoleAsync(yardId, _minimumRole, ctx.HttpContext.RequestAborted))
        {
            ctx.Result = new ForbidResult();
        }
    }
}
```

##### Uso en controllers

```csharp
[ApiController]
[Route("api/v1/yards/{yardId:guid}")]
[Authorize]
public class YardController : ControllerBase
{
    [HttpGet("board")]
    [RequireYardRole(YardRole.Viewer)]    // mínimo Viewer
    public async Task<IActionResult> GetBoard(Guid yardId) { /* ... */ }

    [HttpPost("assignments")]
    [RequireYardRole(YardRole.Operator)]   // mínimo Operator
    public async Task<IActionResult> CreateAssignment(Guid yardId, [FromBody] ...) { /* ... */ }

    [HttpPost("layout-versions")]
    [RequireYardRole(YardRole.YardManager)]  // mínimo YardManager
    public async Task<IActionResult> PublishLayout(Guid yardId, [FromBody] ...) { /* ... */ }
}
```

#### 14.4.5. Filtro automático de queries por yards accesibles

Para queries que listan recursos de múltiples yards (ej. "todos los remolques que puedo ver"), el `ICurrentUser.GetAccessibleYardIdsAsync()` se aplica explícitamente en los handlers:

```csharp
public class GetMyTrailersQueryHandler : IRequestHandler<GetMyTrailersQuery, List<TrailerDto>>
{
    private readonly IApplicationDbContext _db;
    private readonly ICurrentUser _currentUser;

    public async Task<List<TrailerDto>> Handle(GetMyTrailersQuery req, CancellationToken ct)
    {
        var accessibleYards = await _currentUser.GetAccessibleYardIdsAsync(ct);

        return await _db.Trailers
            .Where(t => t.CurrentYardId == null || accessibleYards.Contains(t.CurrentYardId.Value))
            .Select(t => new TrailerDto(...))
            .ToListAsync(ct);
    }
}
```

> **Nota:** **no se usan filtros globales EF Core** para esto. La razón es que un usuario `Admin` ve todos los yards sin filtrar, y los filtros globales con lógica condicional sobre rol global complicarían más de lo que aportan. El filtro explícito en handler es claro, predecible y testeable.

#### 14.4.6. Invalidación de cache de permisos

Cuando cambian los accesos de un usuario, el cache de 5 minutos puede dejar pasar permisos viejos. Para casos donde la inmediatez importa:

```csharp
public class UserYardAccessChangedEventHandler : INotificationHandler<UserYardAccessChangedEvent>
{
    private readonly IMemoryCache _cache;

    public Task Handle(UserYardAccessChangedEvent ev, CancellationToken ct)
    {
        _cache.Remove($"accessible-yards:{ev.UserId}");
        _cache.Remove($"yard-access:{ev.UserId}:{ev.YardId}");
        return Task.CompletedTask;
    }
}
```

#### 14.4.7. SignalR — grupos por yard activo

Cada conexión SignalR opera con **un yard activo a la vez**. El cliente lo declara explícitamente al conectarse o cambiar de yard. Esto evita que un personal de patio móvil reciba ruido de eventos de otros yards a los que tiene acceso pero no está usando en ese momento.

```csharp
public class YardHub : Hub
{
    private const string ActiveYardKey = "ActiveYardId";

    private readonly ICurrentUser _currentUser;
    private readonly ILogger<YardHub> _log;

    public YardHub(ICurrentUser currentUser, ILogger<YardHub> log)
    {
        _currentUser = currentUser;
        _log = log;
    }

    public override async Task OnConnectedAsync()
    {
        // Suscribir a un grupo personal para notificaciones dirigidas al usuario
        // (cross-yard, ej. cambios de permisos).
        await Groups.AddToGroupAsync(Context.ConnectionId, $"user:{_currentUser.UserId}");
        await base.OnConnectedAsync();
    }

    /// <summary>
    /// El cliente declara qué yard quiere monitorear. Reemplaza cualquier yard previo.
    /// Idempotente: llamar dos veces con el mismo yard es no-op.
    /// </summary>
    public async Task SubscribeToYard(Guid yardId)
    {
        // Verificar acceso (defensa en profundidad: el cliente nunca debería pedir un yard
        // al que no tiene acceso, pero el backend lo verifica de todos modos).
        if (!await _currentUser.HasYardRoleAsync(yardId, YardRole.Viewer, Context.ConnectionAborted))
        {
            _log.LogWarning(
                "User {UserId} attempted to subscribe to yard {YardId} without access",
                _currentUser.UserId, yardId);
            throw new HubException("Sin acceso al yard solicitado.");
        }

        // Salir del yard previo (si lo hay)
        await UnsubscribeFromCurrentYardAsync();

        // Suscribir al nuevo
        await Groups.AddToGroupAsync(Context.ConnectionId, $"yard:{yardId}");
        Context.Items[ActiveYardKey] = yardId;
    }

    /// <summary>
    /// El cliente declara que ya no monitorea ningún yard (ej. navegó a una pantalla cross-yard).
    /// </summary>
    public Task UnsubscribeFromYard() => UnsubscribeFromCurrentYardAsync();

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        await UnsubscribeFromCurrentYardAsync();
        await Groups.RemoveFromGroupAsync(Context.ConnectionId, $"user:{_currentUser.UserId}");
        await base.OnDisconnectedAsync(exception);
    }

    private async Task UnsubscribeFromCurrentYardAsync()
    {
        if (Context.Items.TryGetValue(ActiveYardKey, out var prev) && prev is Guid previousYardId)
        {
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, $"yard:{previousYardId}");
            Context.Items.Remove(ActiveYardKey);
        }
    }
}
```

##### Patrón en el cliente Angular

```typescript
@Injectable({ providedIn: 'root' })
export class RealtimeService {
  private connection: HubConnection;
  private currentYardId: string | null = null;

  async setActiveYard(yardId: string | null): Promise<void> {
    if (this.currentYardId === yardId) return;   // idempotente

    if (yardId) {
      await this.connection.invoke('SubscribeToYard', yardId);
    } else {
      await this.connection.invoke('UnsubscribeFromYard');
    }
    this.currentYardId = yardId;
  }
}
```

El cliente invoca `setActiveYard()` cuando el usuario cambia de yard en la UI.

##### Cuándo emitir a `user:{id}` vs `yard:{id}`

| Tipo de evento | Grupo destino | Razón |
|---|---|---|
| `EntryRegistered`, `TrailerArrived`, `AnomalyDetected` | `yard:{yardId}` | Afecta el yard activo del usuario |
| `UserPermissionsChanged`, `PasswordResetForced` | `user:{userId}` | Cross-yard: el usuario debe enterarse aunque no esté viendo ningún yard |
| `LayoutVersionPublished` (yard donde estaba editando) | `yard:{yardId}` | Sólo relevante para quien está en ese yard |

```csharp
// Eventos por yard
await _hub.Clients.Group($"yard:{yardId}").SendAsync("EntryRegistered", payload);

// Eventos por usuario
await _hub.Clients.Group($"user:{userId}").SendAsync("PermissionsChanged");
```

#### 14.4.8. Auditoría de accesos sensibles

Cada cambio en `UserYardAccess` (otorgar, revocar, cambiar rol) genera entrada en `AuditLog`:

```
UserYardAccess.Granted   (UserId, YardId, YardRole, GrantedByUserId)
UserYardAccess.Revoked   (UserId, YardId, RevokedByUserId)
UserYardAccess.RoleChanged (UserId, YardId, OldRole, NewRole)
```

#### 14.4.8.1. Invariantes de negocio en gestión de permisos

> **Sub-sección agregada post-validación del modelo de roles.** Documenta reglas duras del sistema que protegen contra estados inconsistentes en la gestión de permisos. Estas reglas se enforce en los handlers de comandos correspondientes y NO se pueden saltear desde la UI.

##### Invariante 1: Auto-degradación bloqueada del último YardManager

**Regla:** un usuario `YardManager` NO puede degradarse a sí mismo (cambiar su `YardRole` a `Operator` o `Viewer`) si es el **único `YardManager` activo** en ese yard.

**Justificación:** evitar quedar sin `YardManager` en un yard, lo cual lo dejaría imposible de gestionar (configurar layout, gestionar usuarios, resolver anomalías).

**Implementación:** el handler de `ChangeUserYardRoleCommand` debe verificar antes de aplicar:

```csharp
public class ChangeUserYardRoleCommandHandler : IRequestHandler<ChangeUserYardRoleCommand, Result>
{
    private readonly IApplicationDbContext _db;
    private readonly ICurrentUser _currentUser;

    public async Task<Result> Handle(ChangeUserYardRoleCommand req, CancellationToken ct)
    {
        var access = await _db.UserYardAccesses
            .FirstOrDefaultAsync(a => a.UserId == req.TargetUserId
                                   && a.YardId == req.YardId
                                   && a.RevokedAt == null, ct);
        if (access is null) return Result.Failure(YardAccessErrors.AccessNotFound);

        // Invariante 1: si está degradándose y era el último YardManager activo, bloquear
        var isDowngrade = access.YardRole == YardRole.YardManager
                       && req.NewRole != YardRole.YardManager;
        var isSelfChange = req.TargetUserId == _currentUser.UserId;

        if (isDowngrade && isSelfChange)
        {
            var otherActiveManagers = await _db.UserYardAccesses
                .CountAsync(a => a.YardId == req.YardId
                              && a.YardRole == YardRole.YardManager
                              && a.UserId != req.TargetUserId
                              && a.RevokedAt == null, ct);

            if (otherActiveManagers == 0)
            {
                return Result.Failure(YardAccessErrors.LastYardManagerSelfDowngrade);
            }
        }

        // Resto de la lógica: cambiar rol + audit log
        access.ChangeRole(req.NewRole, _currentUser.UserId);
        await _db.SaveChangesAsync(ct);
        return Result.Success();
    }
}

public static class YardAccessErrors
{
    public static readonly Error LastYardManagerSelfDowngrade = new(
        "YardAccess.LastYardManagerSelfDowngrade",
        "No puedes degradarte a ti mismo porque eres el único YardManager activo de este yard. Pide al Admin global que asigne otro YardManager primero.");

    public static readonly Error AccessNotFound = new(
        "YardAccess.NotFound",
        "El usuario no tiene acceso activo a este yard.");
}
```

> **Nota:** un `Admin` global SÍ puede degradar a un `YardManager` aunque sea el único activo (el Admin puede gestionar el yard sin necesidad de YardManager). Esta invariante solo aplica a la auto-degradación del propio YardManager.

##### Invariante 2: Revocación del último YardManager bloqueada (excepto Admin)

**Regla:** un `YardManager` NO puede revocar el acceso de otro `YardManager` si es el último activo del yard. Solo un `Admin` global puede hacerlo.

**Justificación:** misma lógica que la invariante 1 — evitar dejar el yard sin gestor.

**Implementación:** el handler de `RevokeUserYardAccessCommand` debe verificar:

```csharp
// Si el usuario a revocar es YardManager y es el único activo, bloquear
// excepto si quien revoca es Admin global.
if (accessToRevoke.YardRole == YardRole.YardManager
    && otherActiveManagers == 0
    && _currentUser.GlobalRole != GlobalRole.Admin)
{
    return Result.Failure(YardAccessErrors.LastYardManagerRevocation);
}
```

##### Invariante 3: YardManager solo puede gestionar permisos de yards donde ÉL es YardManager

**Regla:** un `YardManager` solo puede otorgar, revocar o cambiar roles de usuarios en yards donde él mismo tiene rol `YardManager` activo. NO puede hacerlo en yards donde es `Operator` o `Viewer`.

**Justificación:** consistencia jerárquica — solo quien tiene autoridad de gestión en un yard puede delegar accesos en él.

**Implementación:** los handlers de `GrantUserYardAccessCommand`, `RevokeUserYardAccessCommand` y `ChangeUserYardRoleCommand` deben verificar al inicio:

```csharp
// Si el usuario actual NO es Admin global, debe ser YardManager activo del yard objetivo.
if (_currentUser.GlobalRole != GlobalRole.Admin)
{
    var canManage = await _currentUser.HasYardRoleAsync(req.YardId, YardRole.YardManager, ct);
    if (!canManage)
    {
        return Result.Failure(YardAccessErrors.InsufficientPermission);
    }
}
```

##### Invariante 4: Solo Admin puede crear/eliminar usuarios y cambiar GlobalRole

**Regla:** las operaciones a nivel de `User` (crear, desactivar, cambiar `GlobalRole`) son exclusivas del rol `Admin` global. Un `YardManager` NO puede crear usuarios desde su yard.

**Justificación:** crear un usuario impacta a todo el sistema, no solo a un yard. Es decisión de administración global.

**Implementación:** los endpoints `POST /api/v1/users`, `PATCH /api/v1/users/{id}/role`, `PATCH /api/v1/users/{id}/active` requieren `[Authorize(Roles = "Admin")]` (autorización por rol global, no por yard).

##### Invariante 5: AuditLog es append-only sin posibilidad de borrado

**Regla:** ninguna operación del sistema permite eliminar entradas del `AuditLog`. Ni siquiera el `Admin` global tiene esta capacidad.

**Justificación:** garantía técnica fuerte para investigaciones posteriores. Sin esta regla, un mal actor con acceso de Admin podría borrar evidencia.

**Implementación:**

1. NO existe `DeleteAuditLogCommand` ni endpoint correspondiente.
2. La tabla `AuditLog` NO tiene `RemoveRange` permitido en ningún repositorio.
3. Política de retención por particionamiento: las particiones antiguas pueden archivarse pero NO eliminarse.

```csharp
// En ApplicationDbContext, override del método Remove para AuditLog
public override EntityEntry Remove(object entity)
{
    if (entity is AuditLog)
        throw new InvalidOperationException(
            "AuditLog entries cannot be deleted. The audit log is append-only by design.");
    return base.Remove(entity);
}
```

#### 14.4.9. Decisiones arquitectónicas registradas

| # | Decisión | Razón | Trade-off |
|---|---|---|---|
| 1 | Deployment-per-customer (no multi-tenant) | Simplicidad operativa, aislamiento total entre clientes, sin riesgo de leak. | Cada cliente nuevo requiere despliegue manual; aceptable porque son 1-3. |
| 2 | `UserYardAccess` separada de `User` | Permite cambiar permisos sin tocar el usuario. | Una tabla más; trivial. |
| 3 | `Admin` global con acceso implícito a todos los yards | Simplifica casos de soporte, sin necesidad de generar filas para administradores. | Cuidado en code review: una promoción a Admin es decisión grande. |
| 4 | Filtros explícitos en handler (no global query filters) | Más claro y predecible que filtros condicionales en EF Core. | El dev debe acordarse de aplicarlos; mitigado con tests y code review. |
| 5 | Cache de permisos por usuario (5 min TTL) | Evita N queries por request. | Cambios de permisos tardan hasta 5 min en propagarse, salvo invalidación explícita. |
| 6 | SignalR auto-suscribe a grupos por yard | UX correcta sin código repetitivo en cliente. | Una reconexión recalcula yards accesibles; aceptable. |
| 7 | **Auto-degradación bloqueada del último YardManager activo** | Evitar dejar yards sin gestor cuando el único YardManager se degrada a sí mismo. | Si el cliente quiere intencional rotar 100% del equipo de gestión, debe hacerlo via Admin global. Aceptable. |
| 8 | **YardManager solo puede gestionar permisos de yards donde es manager** | Consistencia jerárquica de autoridad. Un YardManager de yard A no puede otorgar accesos en yard B. | El Admin global cubre los casos cross-yard cuando es necesario. |
| 9 | **AuditLog append-only sin posibilidad de borrado** (incluso por Admin) | Garantía fuerte de trazabilidad para investigaciones posteriores. Sin esto, un Admin malicioso podría borrar evidencia. | Crecimiento de tabla con el tiempo; mitigado con particionamiento y archivado. |
| 10 | **Operaciones sobre `User` (crear/desactivar/cambiar GlobalRole) son exclusivas de Admin global** | Estas operaciones afectan al sistema completo, no a un yard específico. | YardManagers no pueden auto-gestionar su equipo sin pasar por Admin; aceptable porque son operaciones poco frecuentes. |

### ✅ 14.5. Layout versionado

Esta sección define **cómo evoluciona la geografía interna de un yard a lo largo del tiempo sin romper el histórico**. Es la base sobre la que se construye el editor de zonas (sección 14.10) y muchas queries históricas (sección 14.7).

#### 14.5.1. El problema y el patrón de solución

Un patio se reconfigura ocasionalmente: se añaden zonas, se eliminan zonas, se mueve la línea entre dos zonas. Si simplemente "editamos" zonas y zonas:

- **El histórico se rompe.** "El remolque X estuvo en `Z3` el 15 de mayo" deja de tener sentido si esa zona ya no existe o cambió de geometría.
- **Las anomalías históricas se vuelven incorrectas.** Una validación cruzada GPS↔zona que ocurrió el 15 de mayo bajo una geometría distinta puede aparecer como falso positivo hoy.
- **No hay rollback.** Si una publicación introdujo errores (zonas mal dibujadas, polígonos con orientación equivocada), no hay manera de regresar.

**Patrón aplicado: Temporal Validity (Type 2 Slowly Changing Dimensions).**

Cada `Zone` y cada `Zone` se modelan como **filas con vigencia temporal** (`EffectiveFrom` / `EffectiveTo`). Cuando se publica una nueva versión del layout:

1. Las filas de la versión anterior se "cierran" poblando su `EffectiveTo`.
2. Se crean filas nuevas para la versión actual con `EffectiveTo = NULL`.
3. Los `MovementEvent` y `Assignment` históricos siguen apuntando a las filas viejas (con su `Id` original).

Adicionalmente, se introduce una **identidad lógica estable** (`LogicalZoneId`, `LogicalZoneId`) para responder preguntas como "ocupación promedio de la zona Z3 a lo largo del tiempo, sin importar cuántas versiones haya pasado".

> **Sobre la simplificación de este modelo:** las publicaciones de nueva versión se hacen en **ventana de mantenimiento** (sin operación activa), por lo que muchas complicaciones de "publicar en vivo" no aplican aquí. Aún así, el modelo SCD2 se mantiene completo para garantizar histórico exacto requerido para auditoría y disputas legales.

#### 14.5.2. Doble identidad: `Id` vs. `LogicalId`

| Campo | Cambia entre versiones | Para qué sirve |
|---|---|---|
| `Zone.Id` | **Sí**: cada versión tiene un `Id` distinto. | FKs desde `MovementEvent`, `Assignment`. Identidad técnica de la fila. |
| `Zone.LogicalZoneId` | **No**: persiste entre versiones. | Reportes longitudinales, reconciliación al publicar, identidad de negocio. |

**Regla mnemotécnica:**
- Si quieres saber "¿dónde estaba el remolque el 15 de mayo?", usas `Id`.
- Si quieres saber "¿cuál es la ocupación de esa zona a lo largo del año?", usas `LogicalZoneId`.

> Lo mismo aplica a `Zone` (`Id` vs. `LogicalZoneId`).

#### 14.5.3. Entidades del modelo temporal

##### `LayoutVersion.cs`

```csharp
// src/YMS.Domain/Entities/LayoutVersion.cs
using YMS.Domain.Common;
using YMS.Domain.Enums;

namespace YMS.Domain.Entities;

public class LayoutVersion : AuditableEntity
{
    public Guid YardId { get; private set; }
    public int VersionNumber { get; private set; }
    public LayoutVersionStatus Status { get; private set; }
    public DateTime? PublishedAt { get; private set; }
    public Guid? PublishedByUserId { get; private set; }
    public DateTime EffectiveFrom { get; private set; }
    public DateTime? EffectiveTo { get; private set; }
    public string? ChangeNotes { get; private set; }
    public Guid? ParentVersionId { get; private set; }
    public byte[] RowVersion { get; private set; } = null!;

    private readonly List<Zone> _zones = new();
    public IReadOnlyCollection<Zone> Zones => _zones.AsReadOnly();

    private readonly List<Zone> _zones = new();
    public IReadOnlyCollection<Zone> Zones => _zones.AsReadOnly();

    private LayoutVersion() { }

    public static LayoutVersion CreateInitial(Guid yardId)
    {
        return new LayoutVersion
        {
            YardId = yardId,
            VersionNumber = 1,
            Status = LayoutVersionStatus.Draft,
            EffectiveFrom = DateTime.UtcNow
        };
    }

    public static LayoutVersion CreateDraftFrom(LayoutVersion parent, int nextVersionNumber)
    {
        return new LayoutVersion
        {
            YardId = parent.YardId,
            VersionNumber = nextVersionNumber,
            Status = LayoutVersionStatus.Draft,
            EffectiveFrom = DateTime.UtcNow,
            ParentVersionId = parent.Id
        };
    }

    /// <summary>
    /// Crea la siguiente versión (que será publicada inmediatamente) basada en
    /// el VersionNumber siguiente y la versión padre opcional.
    /// </summary>
    /// <remarks>
    /// Diseñado para ser usado por <c>PublishLayoutVersionCommandHandler</c> sin necesidad de reflection.
    /// El estado inicial es <c>Draft</c>; el handler llama <c>Publish()</c> después.
    /// </remarks>
    public static LayoutVersion CreateNext(Guid yardId, int versionNumber, Guid? parentVersionId)
    {
        if (versionNumber < 1)
            throw new ArgumentOutOfRangeException(nameof(versionNumber), "Debe ser >= 1");

        return new LayoutVersion
        {
            YardId = yardId,
            VersionNumber = versionNumber,
            Status = LayoutVersionStatus.Draft,
            EffectiveFrom = DateTime.UtcNow,
            ParentVersionId = parentVersionId
        };
    }

    public void Publish(Guid byUserId, string? notes)
    {
        if (Status != LayoutVersionStatus.Draft)
            throw new InvalidOperationException($"Solo borradores pueden publicarse (estado actual: {Status}).");
        Status = LayoutVersionStatus.Published;
        PublishedAt = DateTime.UtcNow;
        PublishedByUserId = byUserId;
        EffectiveFrom = PublishedAt.Value;
        ChangeNotes = notes;
    }

    public void Archive(DateTime supersededAt)
    {
        if (Status != LayoutVersionStatus.Published)
            throw new InvalidOperationException("Solo versiones publicadas pueden archivarse.");
        Status = LayoutVersionStatus.Archived;
        EffectiveTo = supersededAt;
    }

    public void Discard()
    {
        if (Status != LayoutVersionStatus.Draft)
            throw new InvalidOperationException("Solo borradores pueden descartarse.");
        Status = LayoutVersionStatus.Discarded;
    }
}
```

##### Enum `LayoutVersionStatus`

```csharp
public enum LayoutVersionStatus
{
    Draft,
    Published,
    Archived,
    Discarded
}
```

##### `Zone.cs`

```csharp
public class Zone : AuditableEntity
{
    public Guid YardId { get; private set; }
    public Guid LayoutVersionId { get; private set; }
    public Guid LogicalZoneId { get; private set; }
    public string Code { get; private set; } = null!;
    public string Name { get; private set; } = null!;
    public Polygon Polygon { get; private set; } = null!;
    public int DisplayOrder { get; private set; }

    /// <summary>
    /// Tolerancia GPS calculada automáticamente al publicar el layout, basada en
    /// el área de la zona + buffer típico de error GPS (15m).
    /// Fórmula: sqrt(area / pi) + 15.0
    /// Usado por el detector GpsZoneMismatch para determinar si una posición GPS
    /// dentro de una zona "vecina" debe considerarse anomalía o tolerancia normal.
    /// Sobreescribible por Setting "gpsToleranceMeters:zone:{zoneId}".
    /// </summary>
    public double GpsToleranceMeters { get; private set; }

    public DateTime EffectiveFrom { get; private set; }
    public DateTime? EffectiveTo { get; private set; }

    private readonly List<Zone> _zones = new();
    public IReadOnlyCollection<Zone> Zones => _zones.AsReadOnly();

    private Zone() { }

    public Zone(Guid yardId, Guid layoutVersionId, Guid logicalZoneId,
                string code, string name, Polygon polygon, int displayOrder, DateTime effectiveFrom)
    {
        YardId = yardId;
        LayoutVersionId = layoutVersionId;
        LogicalZoneId = logicalZoneId;
        Code = code;
        Name = name;
        Polygon = polygon;
        DisplayOrder = displayOrder;
        EffectiveFrom = effectiveFrom;
        GpsToleranceMeters = CalculateTolerance(polygon);
    }

    /// <summary>
    /// Recalcula la tolerancia GPS si el polígono cambia (al publicar nueva versión).
    /// </summary>
    public void RecalculateGpsTolerance()
    {
        GpsToleranceMeters = CalculateTolerance(Polygon);
    }

    private static double CalculateTolerance(Polygon polygon)
    {
        var areaM2 = polygon.Area;
        var radiusM = Math.Sqrt(areaM2 / Math.PI);
        const double GpsErrorBufferM = 15.0;   // error típico GPS comercial
        return radiusM + GpsErrorBufferM;
    }

    public bool IsCurrent => EffectiveTo is null;

    internal void SupersededAt(DateTime when) => EffectiveTo = when;
}
```

##### `Yard.cs` extendido

```csharp
public class Yard : AuditableEntity
{
    public string Name { get; private set; } = null!;
    public string Code { get; private set; } = null!;
    public Polygon Boundary { get; private set; } = null!;

    // Bounding box pre-calculado del Boundary, usado en filtro espacial Paso 1
    // (sección 14.9.8). Se recalcula on-publish del layout o al modificar Boundary.
    public Polygon BoundingBox { get; private set; } = null!;

    public string TimeZone { get; private set; } = null!;
    public Guid? ActiveLayoutVersionId { get; private set; }
    public bool IsActive { get; private set; } = true;
    public byte[] RowVersion { get; private set; } = null!;
    // ... resto de campos

    public void SetActiveLayoutVersion(Guid layoutVersionId)
        => ActiveLayoutVersionId = layoutVersionId;

    /// <summary>
    /// Recalcula el bounding box a partir del Boundary actual.
    /// Llamar siempre que Boundary cambie (publicación de layout que modifica geometría).
    /// El BoundingBox tiene un buffer pequeño para evitar falsos negativos en bordes.
    /// </summary>
    public void RecalculateBoundingBox(double bufferMeters = 100.0)
    {
        var envelope = Boundary.Envelope as Polygon
            ?? throw new InvalidOperationException("Boundary envelope is not a polygon");

        // Buffer aproximado en grados (1 grado ≈ 111 km en latitud)
        var bufferDegrees = bufferMeters / 111_000.0;
        BoundingBox = (Polygon)envelope.Buffer(bufferDegrees);
        BoundingBox.SRID = Boundary.SRID;
    }
}
```

> **`Yard.ActiveLayoutVersionId` es redundante** con `LayoutVersion.Status = Published` y `EffectiveTo = NULL`, pero hace las queries del estado actual triviales y rápidas: `WHERE LayoutVersionId = Yard.ActiveLayoutVersionId`. Se mantiene consistente vía transacciones.

> **`Yard.BoundingBox`** es una optimización post-revisión arquitectónica. Permite descartar >95% de posiciones GPS en microsegundos antes de hacer el `STContains` preciso (sección 14.9.8). Se recalcula on-publish del layout cuando cambia `Boundary`. El buffer de ~100m evita falsos negativos en posiciones muy cercanas al borde.

#### 14.5.4. Cambios a entidades históricas

`MovementEvent` y `Assignment` ganan `LayoutVersionId` para preservar coherencia histórica con el versionado del layout:

- `MovementEvent.LayoutVersionId` (nullable — eventos `EnteredYard`/`LeftYard` sin zona/zona aún resuelta).
- `MovementEvent.YardId` (nullable — mismo motivo).
- `Assignment.LayoutVersionId` (requerido — toda asignación ocurre en una versión específica).
- `Assignment.YardId` (requerido).
- `Assignment.TransferToZone(...)` método interno usado al publicar nuevas versiones del layout (mueve la asignación a la zona equivalente en la nueva versión).

> **Definiciones completas de las clases C#** — ver sección 14.5.4.1 (`Trailer`, `MovementEvent`, `Assignment`, `Anomaly`, `Photo`, `Setting`, `AuditLog`, `IdempotencyKey`, `ShipmentDocument`).

> **Por qué `MovementEvent.LayoutVersionId` y `YardId` son nullable y los de `Assignment` no:**
> - Algunos `MovementEvent` (ej. `EnteredYard` antes de detenerse) ocurren cuando el remolque está en transición o aún sin yard confirmado.
> - Toda `Assignment` por definición ocurre en una zona de una versión específica de un yard.

#### 14.5.4.1. Definición completa de entidades del dominio

> **Sección agregada post-auditoría.** La auditoría detectó que varias entidades aparecían referenciadas en código pero no tenían clase C# definida explícitamente. Esta sección consolida todas las entidades del dominio con sus métodos completos. Las entidades ya cubiertas en secciones anteriores (Yard, LayoutVersion, Zone, LayoutDraft, UserYardAccess, User, RefreshToken) NO se repiten aquí.

##### `Trailer.cs`

```csharp
namespace YMS.Domain.Entities;

public class Trailer : AuditableEntity
{
    public string Number { get; private set; } = null!;
    public string? SamsaraDeviceId { get; private set; }
    public TrailerType Type { get; private set; }
    public string? CustomType { get; private set; }            // libre cuando Type = Other
    public TrailerOwnership Ownership { get; private set; }
    public TrailerStatus Status { get; private set; }
    public Guid? CurrentYardId { get; private set; }
    public Guid? CurrentZoneId { get; private set; }            // detectado por GPS (sección 14.9.8)
    public Point? LastKnownPosition { get; private set; }
    public DateTime? LastPositionAt { get; private set; }

    /// <summary>
    /// Contador de posiciones GPS consecutivas reportadas fuera de cualquier yard.
    /// Anti-falsos-positivos para anomalía UnexpectedMovement (sección 14.9.9).
    /// </summary>
    public int OutsideYardConsecutiveCount { get; private set; }

    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public Guid? DeletedByUserId { get; private set; }
    public string? DeactivationReason { get; private set; }
    public byte[] RowVersion { get; private set; } = null!;

    private Trailer() { }

    public Trailer(string number, string? samsaraDeviceId, TrailerType type,
                   string? customType, TrailerOwnership ownership)
    {
        if (string.IsNullOrWhiteSpace(number))
            throw new ArgumentException("Number is required", nameof(number));
        if (type == TrailerType.Other && string.IsNullOrWhiteSpace(customType))
            throw new ArgumentException("CustomType required when Type is Other", nameof(customType));

        Number = number;
        SamsaraDeviceId = samsaraDeviceId;
        Type = type;
        CustomType = customType;
        Ownership = ownership;
        Status = TrailerStatus.InTransit;
        OutsideYardConsecutiveCount = 0;
        IsDeleted = false;
    }

    public void UpdateLastKnownPosition(Point position, DateTime occurredAt, Guid? yardId)
    {
        LastKnownPosition = position;
        LastPositionAt = occurredAt;
        CurrentYardId = yardId;

        if (yardId is not null)
        {
            Status = TrailerStatus.InYard;
            ResetOutsideYardCounter();
        }
        else if (Status == TrailerStatus.InYard)
        {
            Status = TrailerStatus.InTransit;
        }
    }

    public void UpdateCurrentZone(Guid? zoneId) => CurrentZoneId = zoneId;
    public void IncrementOutsideYardCounter() => OutsideYardConsecutiveCount++;
    public void ResetOutsideYardCounter() => OutsideYardConsecutiveCount = 0;

    public void Deactivate(Guid byUserId, string reason)
    {
        if (IsDeleted)
            throw new InvalidOperationException("Trailer ya está inactivo.");
        if (string.IsNullOrWhiteSpace(reason))
            throw new ArgumentException("Reason is required", nameof(reason));

        IsDeleted = true;
        DeletedAt = DateTime.UtcNow;
        DeletedByUserId = byUserId;
        DeactivationReason = reason;
        Status = TrailerStatus.Departed;
    }
}

public enum TrailerType { DryBox, Reefer, Flatbed, Tanker, Other }
public enum TrailerOwnership { Own, Visitor, Vendor, ThirdParty }
public enum TrailerStatus { InTransit, InYard, Departed }
```

##### `MovementEvent.cs` (definición completa)

```csharp
public class MovementEvent : AuditableEntity
{
    public Guid TrailerId { get; private set; }
    public Guid? YardId { get; private set; }
    public Guid? LayoutVersionId { get; private set; }
    public Guid? ZoneId { get; private set; }                    // zona detectada por GPS
    public Guid? PreviousZoneId { get; private set; }
    public Guid? ZoneId { get; private set; }                    // solo en EntryRegistered/Released
    public Guid? PreviousZoneId { get; private set; }
    public MovementEventType EventType { get; private set; }
    public DateTime OccurredAt { get; private set; }
    public MovementEventSource Source { get; private set; }
    public Point? Position { get; private set; }
    public string? PayloadJson { get; private set; }

    private MovementEvent() { }

    /// <summary>
    /// Factoría privada al ensamblado de Application — los MovementEvent solo se crean
    /// desde el pipeline de ingesta o desde comandos de asignación, nunca directamente.
    /// </summary>
    internal static MovementEvent Create(
        Guid trailerId, Guid? yardId, MovementEventType eventType,
        DateTime occurredAt, MovementEventSource source,
        Guid? previousZoneId = null, Guid? newZoneId = null,
        Guid? previousZoneId = null, Guid? newZoneId = null,
        Guid? layoutVersionId = null, Point? position = null,
        string? payloadJson = null)
    {
        return new MovementEvent
        {
            Id = Guid.NewGuid(),
            TrailerId = trailerId,
            YardId = yardId,
            EventType = eventType,
            OccurredAt = occurredAt,
            Source = source,
            PreviousZoneId = previousZoneId,
            ZoneId = newZoneId,
            PreviousZoneId = previousZoneId,
            ZoneId = newZoneId,
            LayoutVersionId = layoutVersionId,
            Position = position,
            PayloadJson = payloadJson
        };
    }
}

public enum MovementEventType
{
    EnteredYard,
    LeftYard,
    MovedToZone,        // detectado por GPS al cambiar de zona dentro del yard
    EntryRegistered,       // generado al registrar la entrada del personal de patio
    ExitRegistered,       // generado al registrar la salida del personal de patio (cierre de la asignación)
    InternalMove        // cambio administrativo de zona por YardManager
}

public enum MovementEventSource
{
    Samsara,            // pipeline de ingesta GPS
    Manual,             // personal de patio confirmó/liberó
    ManagerAction,      // YardManager forzó/reasignó
    System              // ajuste automático (ej. layout publication)
}
```

##### `Assignment.cs` (definición completa, expande sección 14.5.4)

```csharp
public class Assignment : AuditableEntity
{
    public Guid TrailerId { get; private set; }
    public Guid ZoneId { get; private set; }
    public Guid YardId { get; private set; }
    public Guid LayoutVersionId { get; private set; }
    public AssignmentStatus Status { get; private set; }
    public DateTime AssignedAt { get; private set; }
    public Guid AssignedByUserId { get; private set; }
    public AssignmentSource Source { get; private set; }
    public DateTime? ReleasedAt { get; private set; }
    public Guid? ReleasedByUserId { get; private set; }
    public ReleaseReason? ReleaseReason { get; private set; }
    public string? ReleaseNotes { get; private set; }
    public Guid? ForceClosedByUserId { get; private set; }
    public ForceReleaseReason? ForceReleaseReason { get; private set; }
    public byte[] RowVersion { get; private set; } = null!;

    private Assignment() { }

    public Assignment(Guid trailerId, Guid zoneId, Guid yardId, Guid layoutVersionId,
                      Guid byUserId, AssignmentSource source)
    {
        Id = Guid.NewGuid();
        TrailerId = trailerId;
        ZoneId = zoneId;
        YardId = yardId;
        LayoutVersionId = layoutVersionId;
        Status = AssignmentStatus.Confirmed;          // nace como Confirmed (sin Pending en MVP)
        AssignedAt = DateTime.UtcNow;
        AssignedByUserId = byUserId;
        Source = source;
    }

    public void Release(Guid byUserId, ReleaseReason reason, string? notes)
    {
        if (Status != AssignmentStatus.Confirmed)
            throw new InvalidOperationException($"Solo asignaciones Confirmed pueden liberarse. Estado actual: {Status}");

        Status = AssignmentStatus.Released;
        ReleasedAt = DateTime.UtcNow;
        ReleasedByUserId = byUserId;
        ReleaseReason = reason;
        ReleaseNotes = notes;
    }

    public void ForceRelease(Guid byUserId, ForceReleaseReason reason, string notes)
    {
        if (Status != AssignmentStatus.Confirmed)
            throw new InvalidOperationException($"Solo asignaciones Confirmed pueden ser force-released. Estado actual: {Status}");
        if (string.IsNullOrWhiteSpace(notes))
            throw new ArgumentException("Notes obligatorias en force release", nameof(notes));

        Status = AssignmentStatus.ForceClosed;
        ReleasedAt = DateTime.UtcNow;
        ForceClosedByUserId = byUserId;
        ForceReleaseReason = reason;
        ReleaseNotes = notes;
    }

    /// <summary>
    /// Transfiere la asignación a un nuevo Zone (publicación de layout o reasignación).
    /// </summary>
    internal void TransferToZone(Guid newZoneId, Guid newLayoutVersionId)
    {
        if (Status != AssignmentStatus.Confirmed)
            throw new InvalidOperationException("No se puede transferir una asignación no-Confirmed.");
        ZoneId = newZoneId;
        LayoutVersionId = newLayoutVersionId;
    }
}

public enum AssignmentStatus { Confirmed, Released, ForceClosed }
public enum AssignmentSource { QrScan, ManualId, WebClick, LegacyManual, Reassignment }
public enum ReleaseReason { NormalDeparture, TrailerDamaged, TrailerEmpty, OperationalNeed, Other }
public enum ForceReleaseReason { OperatorUnavailable, WrongAssignment, EmergencyOperation, AdministrativeCorrection }
```

##### `Anomaly.cs`

```csharp
public class Anomaly : AuditableEntity
{
    public Guid YardId { get; private set; }
    public Guid TrailerId { get; private set; }
    public AnomalyType Type { get; private set; }
    public AnomalySeverity Severity { get; private set; }
    public AnomalyStatus Status { get; private set; }
    public DateTime DetectedAt { get; private set; }
    public string? Notes { get; private set; }
    public Guid? PhotoId { get; private set; }                  // anomalías manuales con foto

    // Campos del workflow de investigación/resolución (sección 14.8 Sprint 18)
    public Guid? InvestigatingUserId { get; private set; }
    public DateTime? InvestigatingStartedAt { get; private set; }
    public DateTime? ResolvedAt { get; private set; }
    public Guid? ResolvedByUserId { get; private set; }
    public AnomalyResolutionReason? ResolutionReason { get; private set; }
    public string? ResolutionNotes { get; private set; }
    public AnomalyDismissReason? DismissReason { get; private set; }

    private Anomaly() { }

    public static Anomaly Create(Guid yardId, Guid trailerId, AnomalyType type,
                                 AnomalySeverity severity, string? notes = null,
                                 Guid? photoId = null)
    {
        return new Anomaly
        {
            Id = Guid.NewGuid(),
            YardId = yardId,
            TrailerId = trailerId,
            Type = type,
            Severity = severity,
            Status = AnomalyStatus.Open,
            DetectedAt = DateTime.UtcNow,
            Notes = notes,
            PhotoId = photoId
        };
    }

    public void StartInvestigating(Guid byUserId)
    {
        if (Status != AnomalyStatus.Open)
            throw new InvalidOperationException($"Solo anomalías Open pueden ponerse InProgress. Estado actual: {Status}");

        Status = AnomalyStatus.InProgress;
        InvestigatingUserId = byUserId;
        InvestigatingStartedAt = DateTime.UtcNow;
    }

    public void Resolve(Guid byUserId, AnomalyResolutionReason reason, string? notes)
    {
        if (Status != AnomalyStatus.Open && Status != AnomalyStatus.InProgress)
            throw new InvalidOperationException($"Solo anomalías Open o InProgress pueden resolverse. Estado actual: {Status}");

        Status = AnomalyStatus.Resolved;
        ResolvedAt = DateTime.UtcNow;
        ResolvedByUserId = byUserId;
        ResolutionReason = reason;
        ResolutionNotes = notes;
    }

    public void Dismiss(Guid byUserId, AnomalyDismissReason reason, string? notes)
    {
        if (Status != AnomalyStatus.Open && Status != AnomalyStatus.InProgress)
            throw new InvalidOperationException($"Solo anomalías Open o InProgress pueden descartarse. Estado actual: {Status}");

        Status = AnomalyStatus.Dismissed;
        ResolvedAt = DateTime.UtcNow;
        ResolvedByUserId = byUserId;
        DismissReason = reason;
        ResolutionNotes = notes;
    }
}

public enum AnomalyType
{
    GpsZoneMismatch,        // GPS en zona distinta a la confirmada por el personal de patio en rondín (sección 14.9.9)
    UnexpectedMovement,     // trailer fuera del yard con asignación activa
    LongDwell,              // trailer sin movimiento por mucho tiempo (post-MVP)
    NoGpsSignal,            // GPS perdido prolongado
    ManualReport,           // reportada por personal de patio con foto
    PhysicalIncident        // incidente físico en el patio (accidente, daño, robo, médico) — ver 03-workflows-operativos/incidentes.md
}

public enum AnomalySeverity { Low, Medium, High }
public enum AnomalyStatus { Open, InProgress, Resolved, Dismissed }
public enum AnomalyResolutionReason
{
    OnSiteVerification,
    ZoneCorrected,
    FalsePositive,
    EquipmentFailure,
    Other
}
public enum AnomalyDismissReason { Duplicate, NotApplicable, AutoResolved, Other }
```

##### `Photo.cs`

```csharp
public class Photo : AuditableEntity
{
    public Guid? AnomalyId { get; private set; }                // foto adjunta a anomalía
    public Guid? AssignmentId { get; private set; }             // foto adjunta a salida o cierre
    public string FilePath { get; private set; } = null!;       // path en filesystem local
    public string MimeType { get; private set; } = null!;
    public long SizeBytes { get; private set; }
    public DateTime CapturedAt { get; private set; }
    public Guid CapturedByUserId { get; private set; }

    private Photo() { }

    public Photo(string filePath, string mimeType, long sizeBytes,
                 Guid byUserId, Guid? anomalyId = null, Guid? assignmentId = null)
    {
        if (anomalyId is null && assignmentId is null)
            throw new ArgumentException("Photo must reference either an Anomaly or an Assignment");

        Id = Guid.NewGuid();
        FilePath = filePath;
        MimeType = mimeType;
        SizeBytes = sizeBytes;
        CapturedAt = DateTime.UtcNow;
        CapturedByUserId = byUserId;
        AnomalyId = anomalyId;
        AssignmentId = assignmentId;
    }
}
```

> **Decisión de almacenamiento (Hg on-premise):** las fotos se guardan en filesystem del servidor on-premise (`/var/yms/photos/{yyyy}/{MM}/{photoId}.{ext}`). Backup periódico junto con la BD. Retención **configurable desde Sprint 33.5** (Settings UI) según ADR-034: 1 año default para fotos generales, 5 años para fotos de daños (compliance LFPDPPP).

##### `Setting.cs`

```csharp
public class Setting : AuditableEntity
{
    public string Key { get; private set; } = null!;
    public string Value { get; private set; } = null!;          // JSON serializado
    public string? Description { get; private set; }
    public string? Category { get; private set; }               // ej. "samsara", "anomaly", "ui"

    private Setting() { }

    public Setting(string key, string value, string? description = null, string? category = null)
    {
        if (string.IsNullOrWhiteSpace(key))
            throw new ArgumentException("Key is required", nameof(key));

        Id = Guid.NewGuid();
        Key = key;
        Value = value;
        Description = description;
        Category = category;
    }

    public void UpdateValue(string newValue) => Value = newValue;
}
```

##### `AuditLog.cs`

```csharp
public class AuditLog
{
    public Guid Id { get; private set; }
    public DateTime Timestamp { get; private set; }
    public Guid? UserId { get; private set; }                   // null para acciones del sistema
    public string Action { get; private set; } = null!;         // ej. "UserYardAccess.Granted"
    public string? EntityType { get; private set; }
    public Guid? EntityId { get; private set; }
    public string? PayloadJson { get; private set; }            // datos adicionales serializados

    private AuditLog() { }

    public AuditLog(string action, Guid? userId, string? entityType = null,
                    Guid? entityId = null, string? payloadJson = null)
    {
        Id = Guid.NewGuid();
        Timestamp = DateTime.UtcNow;
        Action = action;
        UserId = userId;
        EntityType = entityType;
        EntityId = entityId;
        PayloadJson = payloadJson;
    }
}
```

> **Inmutabilidad:** `AuditLog` es **append-only** por diseño (sección 14.4.8.1 Invariante 5). El `ApplicationDbContext` overrides `Remove` para lanzar `InvalidOperationException` si se intenta eliminar.

##### `IdempotencyKey.cs`

```csharp
public class IdempotencyKey
{
    public string Key { get; private set; } = null!;            // valor del header X-Idempotency-Key
    public string Method { get; private set; } = null!;
    public string Path { get; private set; } = null!;
    public string? RequestBodyHash { get; private set; }
    public int ResponseStatusCode { get; private set; }
    public string? ResponseBodyJson { get; private set; }
    public DateTime CreatedAt { get; private set; }
    public DateTime ExpiresAt { get; private set; }

    private IdempotencyKey() { }

    public IdempotencyKey(string key, string method, string path,
                          string? requestBodyHash, int statusCode,
                          string? responseBody, TimeSpan ttl)
    {
        Key = key;
        Method = method;
        Path = path;
        RequestBodyHash = requestBodyHash;
        ResponseStatusCode = statusCode;
        ResponseBodyJson = responseBody;
        CreatedAt = DateTime.UtcNow;
        ExpiresAt = DateTime.UtcNow.Add(ttl);
    }
}
```


#### 14.5.5. Configuraciones EF Core

##### `LayoutVersion`

```csharp
public class LayoutVersionConfiguration : IEntityTypeConfiguration<LayoutVersion>
{
    public void Configure(EntityTypeBuilder<LayoutVersion> b)
    {
        b.ToTable("LayoutVersion");
        b.HasKey(x => x.Id);
        b.Property(x => x.Status).HasConversion<string>().HasMaxLength(20).IsRequired();
        b.Property(x => x.ChangeNotes).HasMaxLength(2000);
        b.Property(x => x.RowVersion).IsRowVersion();

        b.HasIndex(x => new { x.YardId, x.VersionNumber }).IsUnique();
        b.HasIndex(x => new { x.YardId, x.Status });
        b.HasIndex(x => new { x.YardId, x.EffectiveFrom });

        b.HasMany(x => x.Zones).WithOne().HasForeignKey(z => z.LayoutVersionId).OnDelete(DeleteBehavior.Cascade);
        b.HasMany(x => x.Zones).WithOne().HasForeignKey(s => s.LayoutVersionId).OnDelete(DeleteBehavior.Cascade);
    }
}
```

##### `Zone` y `Zone`

```csharp
public class ZoneConfiguration : IEntityTypeConfiguration<Zone>
{
    public void Configure(EntityTypeBuilder<Zone> b)
    {
        b.ToTable("Zone");
        b.HasKey(x => x.Id);
        b.Property(x => x.Code).HasMaxLength(40).IsRequired();
        b.Property(x => x.Name).HasMaxLength(120).IsRequired();
        b.Property(x => x.Polygon).HasColumnType("geography").IsRequired();

        b.HasIndex(x => new { x.LayoutVersionId, x.Code }).IsUnique();
        b.HasIndex(x => new { x.YardId, x.LayoutVersionId });
        b.HasIndex(x => x.LogicalZoneId);
        b.HasIndex(x => new { x.YardId, x.EffectiveTo });
    }
}

public class ZoneConfiguration : IEntityTypeConfiguration<Zone>
{
    public void Configure(EntityTypeBuilder<Zone> b)
    {
        b.ToTable("Zone");
        b.HasKey(x => x.Id);
        b.Property(x => x.Code).HasMaxLength(40).IsRequired();
        b.Property(x => x.Label).HasMaxLength(20).IsRequired();
        b.Property(x => x.Center).HasColumnType("geography").IsRequired();
        b.Property(x => x.Polygon).HasColumnType("geography");
        b.Property(x => x.OrientationDegrees).IsRequired();   // 0-359
        b.Property(x => x.Status).HasConversion<string>().HasMaxLength(20).IsRequired();
        b.Property(x => x.RowVersion).IsRowVersion();

        // CHECK constraint para validar rango de OrientationDegrees a nivel de BD
        b.ToTable(t => t.HasCheckConstraint(
            "CK_Zone_OrientationDegrees",
            "[OrientationDegrees] >= 0 AND [OrientationDegrees] < 360"));

        b.HasIndex(x => new { x.LayoutVersionId, x.Code }).IsUnique();
        b.HasIndex(x => new { x.YardId, x.LayoutVersionId, x.Status });
        b.HasIndex(x => x.LogicalZoneId);
        b.HasIndex(x => new { x.ZoneId, x.EffectiveTo });
        b.HasIndex(x => x.CurrentAssignmentId);
    }
}
```

#### 14.5.6. Flujo de publicación

Las publicaciones se hacen en **ventana de mantenimiento** (sin personal de patio activo en el yard). El flujo simplificado:

```
1. Admin sube nuevo layout vía POST /api/v1/yards/{yardId}/layout-versions
   con JSON completo de zonas y zonas.

2. Sistema valida (sección 14.5.7):
   - Polígonos válidos y CCW.
   - Zonas no se solapan.
   - Zonas dentro de su zona.
   - Códigos únicos.
   - Reconciliación: ¿hay remolques activos? (debería ser 0 en ventana de mantenimiento).

3. Si validación OK:
   - Crear LayoutVersion (Draft).
   - Crear Zonas y zonas con LogicalIds nuevos (o reusar si vienen del JSON).
   - Crear LayoutSnapshot con el estado anterior.
   - Archivar versión vigente (EffectiveTo poblada).
   - Publicar nueva versión.
   - Reconciliar assignments (si hay alguna activa, fallar con detalle de cuál).
   - Crear LayoutSnapshot con el estado nuevo.

4. Todo lo anterior en una transacción atómica.
```

#### 14.5.7. Validación

```csharp
public sealed record PublishLayoutVersionCommand(
    Guid YardId,
    LayoutDefinitionDto Definition,
    string? ChangeNotes
) : IRequest<Result<PublishLayoutResponse>>;

public sealed record LayoutDefinitionDto(
    List<ZoneDefinitionDto> Zones,
    List<ZoneDefinitionDto> Zones
);

public sealed record ZoneDefinitionDto(
    string Code, string Name, Polygon Polygon, int DisplayOrder,
    Guid? LogicalZoneId   // si viene, se conserva (cambio incremental); si NULL, se genera
);

public sealed record ZoneDefinitionDto(
    string Code, string Label, Point Center, Polygon? Polygon,
    int OrientationDegrees,    // 0-359
    string ZoneCode,    // referencia por code, no por Id
    Guid? LogicalZoneId
);

public sealed record PublishLayoutResponse(Guid PublishedVersionId, int VersionNumber, DateTime PublishedAt);

public sealed record LayoutValidationReport(
    bool IsValid,
    List<LayoutValidationIssue> Errors,
    List<LayoutValidationIssue> Warnings
);

public sealed record LayoutValidationIssue(string Code, string Message, string? EntityRef);
```

##### Validaciones aplicadas

```csharp
private LayoutValidationReport ValidateDefinition(LayoutDefinitionDto def)
{
    var errors = new List<LayoutValidationIssue>();
    var warnings = new List<LayoutValidationIssue>();

    // 1. Polígonos válidos y CCW
    foreach (var z in def.Zones)
    {
        if (!z.Polygon.IsValid)
            errors.Add(new("Layout.Zone.InvalidPolygon",
                $"Polígono de zona {z.Code} no es válido.", z.Code));
        if (z.Polygon.Shell.IsCCW == false)
            errors.Add(new("Layout.Zone.WrongOrientation",
                $"Polígono de zona {z.Code} debe definirse en sentido antihorario (CCW).", z.Code));
    }

    // 2. Zonas no se solapan
    var zonesArray = def.Zones.ToArray();
    for (int i = 0; i < zonesArray.Length; i++)
    for (int j = i + 1; j < zonesArray.Length; j++)
    {
        if (zonesArray[i].Polygon.Intersects(zonesArray[j].Polygon) &&
            !zonesArray[i].Polygon.Touches(zonesArray[j].Polygon))
        {
            errors.Add(new("Layout.Zones.Overlap",
                $"Zonas {zonesArray[i].Code} y {zonesArray[j].Code} se solapan.", null));
        }
    }

    // 3. Codes únicos
    var dupZones = def.Zones.GroupBy(z => z.Code).Where(g => g.Count() > 1).Select(g => g.Key);
    foreach (var dup in dupZones)
        errors.Add(new("Layout.Zone.DuplicateCode", $"Código de zona duplicado: {dup}.", dup));

    var dupZones = def.Zones.GroupBy(s => s.Code).Where(g => g.Count() > 1).Select(g => g.Key);
    foreach (var dup in dupZones)
        errors.Add(new("Layout.Zone.DuplicateCode", $"Código de zona duplicado: {dup}.", dup));

    return new LayoutValidationReport(errors.Count == 0, errors, warnings);
}
```

##### Validación del `Yard.Boundary` al crear yard (corrección B2 post-auditoría)

> **Crítico para correctitud del geofencing.** El tipo `geography` de SQL Server requiere que los polígonos exteriores estén en **sentido antihorario (CCW)**. Si un yard se crea con boundary en sentido horario (CW), `Boundary.Contains(point)` devuelve resultado opuesto al esperado, haciendo que el geofencing del worker (sección 14.9.8) falle silenciosamente.

```csharp
public sealed record CreateYardCommand(
    string Code,
    string Name,
    Polygon Boundary,
    string TimeZone
) : IRequest<Result<CreateYardResponse>>;

public sealed record CreateYardResponse(Guid YardId, string Code);

public class CreateYardCommandValidator : AbstractValidator<CreateYardCommand>
{
    private readonly IApplicationDbContext _db;

    public CreateYardCommandValidator(IApplicationDbContext db)
    {
        _db = db;

        RuleFor(x => x.Code)
            .NotEmpty()
            .MaximumLength(50)
            .Matches(@"^[A-Z0-9_-]+$").WithMessage("Code debe ser alfanumérico mayúsculas, guiones o underscores.")
            .MustAsync(BeUniqueCode)
                .WithErrorCode("Yard.CodeAlreadyExists")
                .WithMessage(c => $"Yard con código '{c}' ya existe.");

        RuleFor(x => x.Name).NotEmpty().MaximumLength(200);

        RuleFor(x => x.TimeZone)
            .NotEmpty()
            .Must(BeValidTimeZone)
                .WithErrorCode("Yard.InvalidTimeZone")
                .WithMessage("TimeZone debe ser un identificador IANA válido (ej. 'America/Hermosillo').");

        RuleFor(x => x.Boundary)
            .NotNull()
            .Must(BeValidPolygon)
                .WithErrorCode("Yard.BoundaryInvalid")
                .WithMessage("El polígono del Boundary no es válido geométricamente.")
            .Must(BeCounterClockwise)
                .WithErrorCode("Yard.BoundaryOrientation")
                .WithMessage("El polígono del Boundary debe estar en sentido antihorario (CCW). " +
                             "Use NetTopologySuite.Algorithm.Orientation o llame a Polygon.Reverse() antes de enviarlo.")
            .Must(HaveReasonableSize)
                .WithErrorCode("Yard.BoundaryUnreasonableSize")
                .WithMessage("El Boundary tiene un área irrazonable (debe estar entre 100 m² y 10 km²).")
            .MustAsync(NotOverlapExistingYards)
                .WithErrorCode("Yard.BoundaryOverlapsExisting")
                .WithMessage("El Boundary se solapa con un yard existente.");
    }

    private async Task<bool> BeUniqueCode(string code, CancellationToken ct)
        => !await _db.Yards.AnyAsync(y => y.Code == code, ct);

    private static bool BeValidTimeZone(string tz)
    {
        try { TimeZoneInfo.FindSystemTimeZoneById(tz); return true; }
        catch { return false; }
    }

    private static bool BeValidPolygon(Polygon p) => p is { IsValid: true, IsEmpty: false };

    private static bool BeCounterClockwise(Polygon p)
        => NetTopologySuite.Algorithm.Orientation.IsCCW(p.ExteriorRing.Coordinates);

    private static bool HaveReasonableSize(Polygon p)
    {
        // Para geography: convertir a área en m². Un patio típico es 10,000-500,000 m².
        // Validamos un rango muy amplio (100 m² a 10 km²) para detectar errores groseros.
        var areaSqMeters = p.Area * 111_000 * 111_000;   // aproximación grosera
        return areaSqMeters is >= 100 and <= 10_000_000;
    }

    private async Task<bool> NotOverlapExistingYards(Polygon boundary, CancellationToken ct)
    {
        return !await _db.Yards
            .Where(y => y.Boundary.Intersects(boundary))
            .AnyAsync(ct);
    }
}
```

##### Handler con normalización defensiva

Aunque la validación rechaza polígonos CW, el handler también aplica normalización defensiva como segunda línea de defensa contra entradas mal formadas:

```csharp
public class CreateYardCommandHandler : IRequestHandler<CreateYardCommand, Result<CreateYardResponse>>
{
    private readonly IApplicationDbContext _db;

    public async Task<Result<CreateYardResponse>> Handle(CreateYardCommand req, CancellationToken ct)
    {
        // Validación pasó (CCW garantizado), pero por robustez aplicamos MakeValid
        // que normaliza self-intersections y otros problemas geométricos sutiles.
        var normalizedBoundary = (Polygon)req.Boundary.Copy();
        if (!normalizedBoundary.IsValid)
        {
            normalizedBoundary = (Polygon)NetTopologySuite.Operation.Valid.MakeValidOp.MakeValid(normalizedBoundary);
        }
        normalizedBoundary.SRID = 4326;

        var yard = Yard.Create(req.Code, req.Name, normalizedBoundary, req.TimeZone);
        _db.Yards.Add(yard);
        await _db.SaveChangesAsync(ct);

        return Result.Success(new CreateYardResponse(yard.Id, yard.Code));
    }
}
```

##### Migración de yards existentes (si los hay)

Para entornos donde ya existan yards creados antes de este validador, una migración de datos:

```sql
-- Detectar y reportar yards con orientación incorrecta
SELECT Id, Code, Name
FROM Yard
WHERE Boundary.STIsValid() = 0
   OR Boundary.MakeValid().STArea() <> Boundary.STArea();   -- aproximación de detección CW

-- Corrección manual (revisar caso por caso, no automatizar):
-- UPDATE Yard SET Boundary = Boundary.ReorientObject() WHERE Id = ...;
```

##### Tests bloqueantes

```csharp
[Test]
public async Task CreateYard_With_CW_Boundary_Fails_Validation()
{
    // Arrange: polígono en sentido horario
    var cwPolygon = CreateClockwiseRectangle(/* ... */);
    var command = new CreateYardCommand("Y1", "Yard 1", cwPolygon, "America/Hermosillo");

    // Act
    var result = await _sender.Send(command);

    // Assert
    Assert.That(result.IsFailure, Is.True);
    Assert.That(result.Error.Code, Is.EqualTo("Yard.BoundaryOrientation"));
}

[Test]
public async Task CreateYard_With_Overlapping_Boundary_Fails_Validation()
{
    // Arrange: yard existente + nuevo yard con boundary que se solapa
    var existingPolygon = CreateRectangle(0, 0, 100, 100);
    await CreateYardAsync("EXISTING", existingPolygon);

    var overlappingPolygon = CreateRectangle(50, 50, 150, 150);
    var command = new CreateYardCommand("NEW", "New Yard", overlappingPolygon, "America/Hermosillo");

    // Act
    var result = await _sender.Send(command);

    // Assert
    Assert.That(result.Error.Code, Is.EqualTo("Yard.BoundaryOverlapsExisting"));
}

[Test]
public async Task CreateYard_With_CCW_NonOverlapping_Boundary_Succeeds()
{
    var ccwPolygon = CreateCounterClockwiseRectangle(/* ... */);
    var command = new CreateYardCommand("Y1", "Yard 1", ccwPolygon, "America/Hermosillo");

    var result = await _sender.Send(command);

    Assert.That(result.IsSuccess, Is.True);
}
```

#### 14.5.8. Publicación atómica

```csharp
public class PublishLayoutVersionCommandHandler
    : IRequestHandler<PublishLayoutVersionCommand, Result<PublishLayoutResponse>>
{
    private readonly IApplicationDbContext _db;
    private readonly ICurrentUser _currentUser;

    public async Task<Result<PublishLayoutResponse>> Handle(
        PublishLayoutVersionCommand req, CancellationToken ct)
    {
        // 1. Validar
        var validation = ValidateDefinition(req.Definition);
        if (!validation.IsValid)
            return Result.Failure<PublishLayoutResponse>(DomainErrors.Layout.ValidationFailed);

        // 2. Cargar yard y versión actual
        var yard = await _db.Yards.FirstOrDefaultAsync(y => y.Id == req.YardId, ct);
        if (yard is null) return Result.Failure<PublishLayoutResponse>(DomainErrors.Yard.NotFound);

        // 3. Verificar que NO hay assignments activos (publicación esperada en ventana de mantenimiento)
        var activeAssignmentsCount = await _db.Assignments
            .CountAsync(a => a.YardId == req.YardId
                          && a.Status != AssignmentStatus.Released, ct);
        if (activeAssignmentsCount > 0)
        {
            return Result.Failure<PublishLayoutResponse>(
                DomainErrors.Layout.HasActiveAssignments(activeAssignmentsCount));
        }

        // 4. Snapshot del estado actual antes del cambio
        if (yard.ActiveLayoutVersionId is Guid currentVersionId)
        {
            await CreateSnapshotAsync(yard.Id, "Pre-publish snapshot", ct);
        }

        // 5. Calcular próximo VersionNumber
        var nextNumber = (await _db.LayoutVersions
            .Where(v => v.YardId == req.YardId)
            .MaxAsync(v => (int?)v.VersionNumber, ct) ?? 0) + 1;

        var publishedAt = DateTime.UtcNow;

        // 6. Crear nueva LayoutVersion con método de dominio explícito
        // (corrección B20 post-auditoría: sin reflection, encapsulación respetada)
        var newVersion = LayoutVersion.CreateNext(
            yardId: req.YardId,
            versionNumber: nextNumber,
            parentVersionId: yard.ActiveLayoutVersionId);

        _db.LayoutVersions.Add(newVersion);

        // 7. Crear Zones y zonas de la nueva versión
        var zoneByCode = new Dictionary<string, Zone>();
        foreach (var zDef in req.Definition.Zones)
        {
            var zone = new Zone(
                yardId: req.YardId,
                layoutVersionId: newVersion.Id,
                logicalZoneId: zDef.LogicalZoneId ?? Guid.CreateVersion7(),
                code: zDef.Code, name: zDef.Name,
                polygon: zDef.Polygon, displayOrder: zDef.DisplayOrder,
                effectiveFrom: publishedAt);
            _db.Zones.Add(zone);
            zoneByCode[zDef.Code] = zone;
        }

        foreach (var sDef in req.Definition.Zones)
        {
            var zone = new Zone(
                yardId: req.YardId,
                zoneId: zoneByCode[sDef.ZoneCode].Id,
                layoutVersionId: newVersion.Id,
                logicalZoneId: sDef.LogicalZoneId ?? Guid.CreateVersion7(),
                code: sDef.Code, label: sDef.Label,
                center: sDef.Center, polygon: sDef.Polygon,
                effectiveFrom: publishedAt);
            _db.Zones.Add(zone);
        }

        // 8. Archivar versión anterior
        if (yard.ActiveLayoutVersionId is Guid currentId)
        {
            var current = await _db.LayoutVersions
                .Include(v => v.Zones).Include(v => v.Zones)
                .FirstAsync(v => v.Id == currentId, ct);
            current.Archive(publishedAt);
            foreach (var z in current.Zones) z.SupersededAt(publishedAt);
            foreach (var s in current.Zones) s.SupersededAt(publishedAt);
        }

        // 9. Publicar nueva versión y activarla en el yard
        newVersion.Publish(_currentUser.UserId, req.ChangeNotes);
        yard.SetActiveLayoutVersion(newVersion.Id);

        // 10. Snapshot post-publicación
        await CreateSnapshotAsync(yard.Id, "Post-publish snapshot", ct);

        // 11. Evento de dominio (publicado por interceptor al SaveChanges)
        newVersion.RaiseEvent(new LayoutVersionPublishedEvent(
            newVersion.YardId, newVersion.Id, newVersion.VersionNumber, publishedAt));

        return Result.Success(new PublishLayoutResponse(
            newVersion.Id, newVersion.VersionNumber, publishedAt));
    }

    private async Task CreateSnapshotAsync(Guid yardId, string reason, CancellationToken ct)
    {
        var zones = await _db.Zones
            .Where(z => z.YardId == yardId && z.EffectiveTo == null)
            .ToListAsync(ct);
        var zonas = await _db.Zones
            .Where(s => s.YardId == yardId && s.EffectiveTo == null)
            .ToListAsync(ct);

        var snapshotJson = JsonSerializer.Serialize(new
        {
            CapturedAt = DateTime.UtcNow,
            Zones = zones.Select(z => new { z.Id, z.Code, z.Name, Polygon = z.Polygon.AsText(), z.LogicalZoneId }),
            Zones = zonas.Select(s => new { s.Id, s.Code, s.Label, Center = s.Center.AsText(),
                                            Polygon = s.Polygon?.AsText(), s.LogicalZoneId, s.ZoneId })
        });

        _db.LayoutSnapshots.Add(new LayoutSnapshot(yardId, reason, snapshotJson, _currentUser.UserId));
    }
}
```

> **Cambios de simplificación respecto al diseño previo:**
>
> - **Sin lock pesimista** (`WITH UPDLOCK, HOLDLOCK`): la publicación es en ventana de mantenimiento, no compite con operaciones activas. Concurrencia optimista en `Yard.RowVersion` basta.
> - **Sin `ValidateInsideLockAsync`**: la validación se hace una vez al inicio. Si por alguna razón hay assignments activos (alguien del personal de patio no respetó la ventana), el handler falla limpio con error claro.
> - **Sin transferencia automática de assignments**: si hay assignments activos, falla con detalle. El admin debe coordinar con el personal de patio para que liberen antes de la ventana.
> - **`LayoutSnapshot` antes y después**: capa adicional de respaldo en formato JSON, útil para auditoría.

#### 14.5.9. Queries del estado actual vs. históricas

##### Helper de queries

Para hacer las queries cómodas, se introduce un servicio `ILayoutResolver`:

```csharp
public interface ILayoutResolver
{
    Task<Guid> GetActiveVersionIdAsync(Guid yardId, CancellationToken ct);
    Task<Guid?> GetVersionAtAsync(Guid yardId, DateTime at, CancellationToken ct);
}

public class LayoutResolver : ILayoutResolver
{
    private readonly IApplicationDbContext _db;

    public async Task<Guid> GetActiveVersionIdAsync(Guid yardId, CancellationToken ct)
    {
        var yard = await _db.Yards.FirstAsync(y => y.Id == yardId, ct);
        if (yard.ActiveLayoutVersionId is null)
            throw new InvalidOperationException($"Yard {yardId} no tiene versión activa.");
        return yard.ActiveLayoutVersionId.Value;
    }

    public async Task<Guid?> GetVersionAtAsync(Guid yardId, DateTime at, CancellationToken ct)
        => await _db.LayoutVersions
            .Where(v => v.YardId == yardId
                       && v.EffectiveFrom <= at
                       && (v.EffectiveTo == null || v.EffectiveTo > at)
                       && v.Status != LayoutVersionStatus.Draft
                       && v.Status != LayoutVersionStatus.Discarded)
            .Select(v => (Guid?)v.Id)
            .FirstOrDefaultAsync(ct);
}
```

##### Query del estado actual: tablero del patio

```csharp
public async Task<List<ZoneBoardDto>> GetCurrentBoardAsync(Guid yardId, CancellationToken ct)
{
    var versionId = await _layout.GetActiveVersionIdAsync(yardId, ct);

    return await _db.Zones
        .Where(s => s.LayoutVersionId == versionId)
        .OrderBy(s => s.Code)
        .Select(s => new ZoneBoardDto(
            s.Id, s.Code, s.Label, s.Status.ToString(),
            s.CurrentAssignmentId,
            s.Center.X, s.Center.Y))
        .ToListAsync(ct);
}
```

##### Query histórica: ¿dónde estaba el remolque X el 15 de mayo?

```csharp
public async Task<TrailerHistoricalLocationDto?> GetTrailerLocationAtAsync(
    Guid trailerId, DateTime at, CancellationToken ct)
{
    var lastMove = await _db.MovementEvents
        .Where(m => m.TrailerId == trailerId && m.OccurredAt <= at)
        .OrderByDescending(m => m.OccurredAt)
        .FirstOrDefaultAsync(ct);

    if (lastMove?.NewZoneId is null) return null;

    var zona = await _db.Zones
        .Where(s => s.Id == lastMove.NewZoneId)
        .FirstOrDefaultAsync(ct);

    if (zone is null) return null;

    return new TrailerHistoricalLocationDto(
        TrailerId: trailerId,
        At: at,
        ZoneId: zona.Id,
        ZoneCode: zona.Code,
        LayoutVersionId: zona.LayoutVersionId);
}
```

##### Query longitudinal: ocupación de la zona Z3 a lo largo del tiempo

```csharp
public async Task<ZoneOccupancyTimelineDto> GetZoneOccupancyTimelineAsync(
    Guid logicalZoneId, DateTime from, DateTime to, CancellationToken ct)
{
    var zoneIds = await _db.Zones
        .Where(s => s.LogicalZoneId == logicalZoneId)
        .Select(s => s.Id)
        .ToListAsync(ct);

    var assignments = await _db.Assignments
        .Where(a => zoneIds.Contains(a.ZoneId)
                  && a.AssignedAt >= from
                  && (a.ReleasedAt == null || a.ReleasedAt <= to))
        .OrderBy(a => a.AssignedAt)
        .Select(a => new ZoneOccupancyEntryDto(
            a.AssignedAt,
            a.ReleasedAt ?? DateTime.UtcNow,
            a.TrailerId))
        .ToListAsync(ct);

    return new ZoneOccupancyTimelineDto(logicalZoneId, from, to, assignments);
}
```

#### 14.5.10. Audit log de cambios de layout

Cada acción importante genera entradas en `AuditLog`:

```
LayoutVersion.Published        (YardId, VersionId, VersionNumber, Notes, ByUser)
LayoutVersion.Archived         (YardId, VersionId, SupersededBy)
LayoutSnapshot.Captured        (YardId, SnapshotId, Reason, ByUser)
```

#### 14.5.11. Eventos de dominio publicados

Para integraciones (sección 14.6):

| Evento | Disparado por | Payload |
|---|---|---|
| `LayoutVersionPublishedEvent` | Publicación exitosa | `YardId, VersionId, VersionNumber, EffectiveFrom` |

#### 14.5.12. Estrategia de retención

- **Por default, conservar todas las versiones publicadas** (compliance + histórico requerido).
- Job mensual `ArchivedLayoutsCleanupJob` que opcionalmente elimina versiones con `Status = Discarded` y `CreatedAt > 90 días`.
- `LayoutSnapshot`: conservar todos. Son JSONs ligeros (~500KB por yard de un yard típico).
- Para `Status = Archived`, **nunca** eliminar automáticamente.

#### 14.5.13. Migración EF Core

La migración inicial crea todas las tablas con el modelo SCD2 desde el inicio (sin necesidad de migración de datos legacy):

```csharp
public partial class InitialSchema : Migration
{
    protected override void Up(MigrationBuilder mb)
    {
        // Tablas Yard, LayoutVersion, Zone, Zone con todas las columnas SCD2:
        // YardId, LayoutVersionId, LogicalZoneId/LogicalZoneId, EffectiveFrom, EffectiveTo

        // Índices:
        mb.CreateIndex("IX_LayoutVersion_YardVersion",
            "LayoutVersion", new[] { "YardId", "VersionNumber" }, unique: true);
        mb.CreateIndex("UX_LayoutVersion_OnePublishedPerYard",
            "LayoutVersion", new[] { "YardId" }, unique: true,
            filter: "[Status] = 'Published'");
        mb.CreateIndex("IX_Zone_LayoutVersion_Code",
            "Zone", new[] { "LayoutVersionId", "Code" }, unique: true);
        mb.CreateIndex("IX_Zone_LayoutVersion_Code",
            "Zone", new[] { "LayoutVersionId", "Code" }, unique: true);
        // ... resto de índices ...

        // Tabla LayoutSnapshot
        mb.CreateTable("LayoutSnapshot", cols => new {
            Id = cols.Column<Guid>(),
            YardId = cols.Column<Guid>(),
            CapturedAt = cols.Column<DateTime>(),
            Reason = cols.Column<string>(maxLength: 200),
            LayoutJson = cols.Column<string>(type: "nvarchar(max)"),
            CapturedByUserId = cols.Column<Guid>(nullable: true),
        });
        mb.CreateIndex("IX_LayoutSnapshot_YardCapturedAt",
            "LayoutSnapshot", new[] { "YardId", "CapturedAt" });
    }
}
```

#### 14.5.14. Tabla resumen

| Aspecto | Decisión |
|---|---|
| Modelo | Temporal Validity (Type 2 SCD) con `EffectiveFrom`/`EffectiveTo`. |
| Identidad técnica | `Id` distinto por versión (FKs históricas estables). |
| Identidad de negocio | `LogicalZoneId` / `LogicalZoneId` persistente entre versiones. |
| Estados de version | `Draft`, `Published`, `Archived`, `Discarded`. |
| Solo una `Published` activa por yard | Garantizada por `Yard.ActiveLayoutVersionId` + índice único filtrado. |
| Edición | Vía POST con JSON completo del nuevo layout (no draft/preview UI en MVP). |
| Validación | Polígonos válidos + CCW + no solapamiento + zonas dentro de zona + códigos únicos. |
| Concurrencia | Optimista vía `Yard.RowVersion`. Si colisionan, una falla y se reintenta. |
| Reconciliación de assignments activos | **Falla la publicación** con detalle. Esperado: ventana de mantenimiento sin assignments. |
| Snapshots | Antes y después de cada publicación, formato JSON. Capa adicional de respaldo. |

#### 14.5.15. Decisiones arquitectónicas registradas

| # | Decisión | Razón | Trade-off aceptado |
|---|---|---|---|
| 1 | Type 2 SCD con `EffectiveFrom`/`EffectiveTo` | Histórico exacto requerido para auditoría y disputas. | Las filas de `Zone` y `Zone` se duplican por versión. |
| 2 | Doble identidad (`Id` técnica + `LogicalId` de negocio) | FKs estables + identidad longitudinal. | Un campo más por entidad. |
| 3 | `Yard.ActiveLayoutVersionId` redundante | Tablero del estado actual con un solo seek. | Mantener consistente con transacciones. |
| 4 | Publicación esperada en ventana de mantenimiento | Simplifica enormemente el handler (sin lock pesimista, sin ValidateInsideLock, sin transferencia automática). | Si por error se intenta publicar con assignments activos, falla limpio. |
| 5 | API simple (`POST` con JSON completo) en lugar de draft/preview UI | MVP enfocado; reduce complejidad del frontend. | Si se necesita UI editor visual con preview, se agrega después sin cambiar el modelo. |
| 6 | `LayoutSnapshot` antes y después | Capa adicional de respaldo para auditoría. | Storage menor (~500KB por snapshot); aceptable. |
| 7 | Concurrencia optimista (sin pessimistic lock) | Conflictos raros en ventana de mantenimiento. | Si dos admins publican simultáneamente, uno falla y reintenta. |

### ✅ 14.6. Integración con sistemas del cliente

> Esta sección define **cómo el sistema se comunica con el TMS, WMS y ERP del cliente**: principalmente enviando eventos (llegadas, asignaciones, salidas) y opcionalmente recibiendo consultas o creación manual de movimientos.
>
> **Importante:** esto NO es una "API pública versionada" para múltiples clientes. Es **una integración específica para los sistemas del cliente actual**, configurada por instancia. Cada cliente nuevo (futuro) tendrá su propia configuración.
>
> **Decisión post-auditoría funcional (F2):** la feature de **pre-registros desde TMS está fuera del MVP**. El cliente actual opera por flujo natural (los trailers llegan cuando llegan, sin citas programadas), y no tiene un TMS funcional que pudiera enviar pre-registros. La feature está documentada en [sección 15.5](#155-pre-registros-desde-tms) como área de oportunidad post-MVP, con casos de uso claros para activarla cuando aplique.

#### 14.6.1. Las dos vías de integración

| Vía | Dirección | Caso de uso (MVP) |
|---|---|---|
| **Webhooks salientes (salida)** | YMS → Cliente | Notificar al TMS/WMS/ERP cuando un trailer llega, se asigna, se libera, sale, o se detecta anomalía. **Vía principal del MVP.** |
| **API de integración (entrada)** | Cliente → YMS | Consultas de estado y operaciones manuales puntuales (sin pre-registros). |

#### 14.6.2. Arquitectura general

```
┌──────────────────────────────────────────────────────────────────────┐
│  Sistemas del cliente (TMS, WMS, ERP)                                 │
└──────────────────────────────────────────────────────────────────────┘
            ↑                                          │
            │ Webhooks salientes                       │ API integración
            │ (POST firmados con HMAC)                 │ (REST con secreto compartido)
            │ ───── VÍA PRINCIPAL ─────                │ ───── consulta ─────
            │                                          ↓
┌──────────────────────────────────────────────────────────────────────┐
│                          YMS Backend                                  │
│  ┌────────────────────────────────────────────────────────────────┐ │
│  │  /api/integrations/...  (Controllers de integración)            │ │
│  │    - Auth: secreto compartido en header X-Integration-Secret    │ │
│  │    - Endpoints de consulta y operaciones manuales (no pre-reg)  │ │
│  └────────────────────────────────────────────────────────────────┘ │
│  ┌────────────────────────────────────────────────────────────────┐ │
│  │  IntegrationOutbox (tabla SQL)                                  │ │
│  │    - Escrita en MISMA transacción del cambio de dominio        │ │
│  │    - Drenada por WebhookDispatcherJob (Hangfire)                │ │
│  │    - Orden FIFO por AggregateId                                 │ │
│  └────────────────────────────────────────────────────────────────┘ │
│  ┌────────────────────────────────────────────────────────────────┐ │
│  │  WebhookDispatcherJob                                           │ │
│  │    - Lee outbox → resuelve subscriptores → envía POST firmado   │ │
│  │    - Retries con backoff exponencial                            │ │
│  │    - Dead-letter después de N intentos                          │ │
│  └────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────┘
```

#### 14.6.3. API de integración (entrada)

##### Características

| Aspecto | Decisión |
|---|---|
| **Path** | `/api/integrations/...` |
| **Autenticación** | Secreto compartido en header `X-Integration-Secret`. Una credencial por cada sistema externo, almacenada cifrada en `IntegrationCredential`. |
| **Formato** | JSON. Fechas ISO 8601 UTC. |
| **Errores** | RFC 7807 ProblemDetails. |
| **Idempotencia** | Header `Idempotency-Key` requerido para POST/PUT/DELETE. |
| **Rate limiting** | Por sistema (configurable, default 1000 req/minuto). Es protección contra bugs del cliente. |
| **Versionado** | Sin prefijo `/v1`. Si en el futuro cambia el contrato, se coordina con el cliente directamente. |
| **CORS** | Cerrado. La API no se llama desde browsers, solo de servidor a servidor. |

##### Endpoints en MVP

```
# Consultas (vía principal en MVP)
GET    /api/integrations/yards/{yardId}/board     Estado actual del tablero
GET    /api/integrations/trailers/{externalId}    Consultar estado de trailer
GET    /api/integrations/trailers/{externalId}/history   Histórico de movimientos

# Operaciones manuales (caso especial, ej. corrección desde TMS)
POST   /api/integrations/assignments              Crear asignación (caso especial)
DELETE /api/integrations/assignments/{id}         Liberar
```

> **Endpoints fuera del MVP** (ver sección 15.5):
> - `POST /api/integrations/preregister` — Pre-registro de trailer esperado.
> - `GET /api/integrations/expected-arrivals` — Lista de trailers esperados.
> - Endpoints de gestión de `ShipmentDocument`.

##### Authentication scheme `IntegrationSecret`

```csharp
// src/YMS.Api/Authentication/IntegrationSecretAuthenticationOptions.cs
public class IntegrationSecretAuthenticationOptions : AuthenticationSchemeOptions
{
    public string HeaderName { get; set; } = "X-Integration-Secret";
}

// src/YMS.Api/Authentication/IntegrationSecretAuthenticationHandler.cs
public class IntegrationSecretAuthenticationHandler
    : AuthenticationHandler<IntegrationSecretAuthenticationOptions>
{
    private readonly IIntegrationSecretValidator _validator;

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!Request.Headers.TryGetValue(Options.HeaderName, out var raw))
            return AuthenticateResult.NoResult();

        var secret = raw.ToString();
        var validation = await _validator.ValidateAsync(secret, Context.RequestAborted);
        if (validation is null) return AuthenticateResult.Fail("Invalid integration secret.");

        var claims = new[]
        {
            new Claim("integration_id", validation.CredentialId.ToString()),
            new Claim("integration_name", validation.Name),
            new Claim("auth_method", "IntegrationSecret"),
        };

        var identity = new ClaimsIdentity(claims, Scheme.Name);
        return AuthenticateResult.Success(new AuthenticationTicket(
            new ClaimsPrincipal(identity), Scheme.Name));
    }
}
```

##### Validación con cache

```csharp
public class IntegrationSecretValidator : IIntegrationSecretValidator
{
    private readonly IApplicationDbContext _db;
    private readonly IMemoryCache _cache;
    private readonly ISecretEncryptor _encryptor;

    public async Task<IntegrationSecretValidationResult?> ValidateAsync(string secret, CancellationToken ct)
    {
        var hash = ComputeKeyHash(secret);
        var cacheKey = $"integration-secret:{hash}";
        if (_cache.TryGetValue<IntegrationSecretValidationResult>(cacheKey, out var cached))
            return cached;

        // Cargar todas las credenciales activas (deberían ser pocas: 1-3 por instancia)
        var credentials = await _db.IntegrationCredentials
            .Where(c => c.IsEnabled).ToListAsync(ct);

        foreach (var cred in credentials)
        {
            var configJson = await _encryptor.DecryptAsync(cred.ConfigCipher, ct);
            var config = JsonSerializer.Deserialize<IntegrationConfig>(configJson)!;
            if (CryptographicOperations.FixedTimeEquals(
                Encoding.UTF8.GetBytes(config.SharedSecret),
                Encoding.UTF8.GetBytes(secret)))
            {
                var result = new IntegrationSecretValidationResult(cred.Id, cred.Name);
                _cache.Set(cacheKey, result, TimeSpan.FromMinutes(5));
                return result;
            }
        }

        return null;
    }
}

public record IntegrationSecretValidationResult(Guid CredentialId, string Name);

internal record IntegrationConfig(string SharedSecret, string? BaseUrl, /* otros campos según sistema */);
```

##### Configuración del cliente (admin)

El admin del sistema configura cada integración via la sección de admin en `yms-web`:

- Nombre descriptivo (ej. "TMS Producción", "WMS Almacén Norte").
- URL base del sistema externo (para webhooks salientes).
- Secreto compartido (lo genera el sistema, se muestra al admin **una sola vez**).

#### 14.6.4. Webhooks salientes — diseño

##### Suscripciones

El cliente puede registrar uno o más webhooks. Cada uno se suscribe a un conjunto de eventos:

```csharp
public class WebhookSubscription : AuditableEntity
{
    public string Name { get; private set; } = null!;
    public string Url { get; private set; } = null!;
    public string SecretCipher { get; private set; } = null!;
    public string EventsJson { get; private set; } = null!;
    public bool IsActive { get; private set; }
    public DateTime? LastSuccessAt { get; private set; }
    public DateTime? LastFailureAt { get; private set; }
    public int ConsecutiveFailures { get; private set; }
    public DateTime? DisabledAt { get; private set; }
    public string? DisabledReason { get; private set; }

    // ... métodos del dominio ...
}
```

##### Catálogo de eventos publicables

| Evento | Aggregate | Cuándo se dispara |
|---|---|---|
| `trailer.entered_yard` | Trailer | Detectado al entrar al geofence del yard. |
| `trailer.left_yard` | Trailer | Detectado al salir del geofence. |
| `entry.registered` | Zone | Asignación creada en estado Confirmed (Manual, QrScan, ManualId, WebClick, o LegacyManual). |
| `exit.registered` | Zone | Asignación liberada normalmente por el personal de patio. |
| `exit.force_registered` | Zone | Asignación liberada forzosamente por el jefe de patio. |
| `anomaly.raised` | Anomaly | Anomalía detectada por el sistema. |
| `anomaly.resolved` | Anomaly | Anomalía resuelta. |
| `layout.version_published` | Yard | Nueva versión de layout publicada. |

##### Estructura del payload

```json
{
  "id": "01950abc-1234-7891-89ab-cdef01234567",
  "type": "entry.registered",
  "version": "1.0",
  "occurred_at": "2026-04-28T14:32:11.123Z",
  "yard_id": "0193abcd-9999-7891-89ab-cdef01234567",
  "data": {
    "assignment_id": "01950abc-...",
    "trailer_id": "01950abc-...",
    "trailer_number": "ABC-1234",
    "zone_id": "01950abc-...",
    "zone_code": "Z3",
    "source": "QrScan",
    "assigned_by_user_id": "01950abc-...",
    "assigned_at": "2026-04-28T14:32:11.000Z"
  },
  "external_identities": {
    "trailer": [
      { "system": "ClienteTMS", "id": "TRL-789012" }
    ]
  }
}
```

##### Headers del webhook saliente

```
POST {webhook_url}
Content-Type: application/json
User-Agent: YMS-Webhook/1.0
X-YMS-Event-Id: 01950abc-1234-7891-89ab-cdef01234567
X-YMS-Event-Type: zona.assigned
X-YMS-Timestamp: 1714316931
X-YMS-Signature: sha256=<hex_hmac>
X-YMS-Delivery-Id: 01950def-1234-7891-89ab-cdef01234567
X-YMS-Delivery-Attempt: 1
```

##### Firma HMAC

El cliente verifica la firma:

```
signed_payload = "{X-YMS-Timestamp}.{request_body}"
expected_signature = "sha256=" + hex(HMAC-SHA256(secret, signed_payload))
```

El cliente debe rechazar requests con timestamp más viejo que 5 minutos (anti-replay).

##### Política de respuesta

| Código del receptor | Interpretación |
|---|---|
| `200` / `201` / `202` / `204` | **Éxito.** Marcar como entregado. |
| `408` / `429` / `5xx` | **Error transitorio.** Reintentar con backoff. |
| `4xx` (excepto 408, 429) | **Error permanente.** No reintentar. Marcar como `Failed`. |
| Timeout >10s | **Error transitorio.** Reintentar. |

##### Política de reintentos

```
Intento 1: inmediato            (RetryDelays[0] = TimeSpan.Zero)
Intento 2: +30 s                (RetryDelays[1])
Intento 3: +2 min               (RetryDelays[2])
Intento 4: +10 min              (RetryDelays[3])
Intento 5: +1 h                 (RetryDelays[4])
Intento 6: +6 h                 (RetryDelays[5])
Intento 7: +24 h                (RetryDelays[6])
Después: dead-letter
```

> **Tabla de correspondencia con el código** (sección 14.6.6): la constante `MaxAttempts = 7` y el array `RetryDelays` con 7 elementos implementan exactamente esta política. El delay del intento N se obtiene como `RetryDelays[Attempts]` antes de incrementar `Attempts`. Tras el 7º fallo (`Attempts == 7`), la entrada se marca como `DeadLettered`.

> **Auto-disable:** si `ConsecutiveFailures >= 100`, deshabilitar el webhook con `DisabledReason = "Demasiados fallos consecutivos"` y notificar al admin por email.

#### 14.6.5. Outbox transaccional

##### `IntegrationOutbox` (entidad)

```csharp
public class IntegrationOutboxEntry : AuditableEntity
{
    public string EventType { get; private set; } = null!;
    public string AggregateType { get; private set; } = null!;
    public Guid AggregateId { get; private set; }
    public string Payload { get; private set; } = null!;
    public DateTime OccurredAt { get; private set; }
    public DateTime? ProcessedAt { get; private set; }
    public OutboxStatus Status { get; private set; }
    public int Attempts { get; private set; }
    public DateTime? NextAttemptAt { get; private set; }
    public string? LastError { get; private set; }
    public Guid? CorrelationId { get; private set; }
    public string? LockedBy { get; private set; }
    public DateTime? LockedAt { get; private set; }

    // ... constructor y métodos del dominio ...
}

public enum OutboxStatus { Pending, Processing, Completed, Failed, DeadLettered }
```

##### Escritura en outbox desde un evento de dominio

El `DispatchDomainEventsInterceptor` (sección 14.2.12) publica eventos in-process. Un handler escribe en outbox:

```csharp
public class WriteToOutboxHandler<TEvent> : INotificationHandler<TEvent>
    where TEvent : IDomainEvent, IIntegrationEvent
{
    private readonly IApplicationDbContext _db;

    public Task Handle(TEvent ev, CancellationToken ct)
    {
        var entry = new IntegrationOutboxEntry(
            eventType: ev.IntegrationEventType,
            aggregateType: ev.AggregateType,
            aggregateId: ev.AggregateId,
            payload: JsonSerializer.Serialize(ev.ToIntegrationPayload()),
            correlationId: ev.CorrelationId);
        _db.IntegrationOutbox.Add(entry);
        // No SaveChanges — la escritura va en la transacción del cambio de dominio
        return Task.CompletedTask;
    }
}
```

> **Atomicidad real garantizada por el diseño del interceptor.** El `DispatchDomainEventsInterceptor` (sección 14.2.12) publica eventos en `SavingChangesAsync` (**antes** de persistir), no en `SavedChangesAsync`. Cuando `WriteToOutboxHandler` agrega la entidad al `DbContext`, EF Core la incluye automáticamente en el mismo `SaveChanges` que está procesando el cambio de dominio original. Resultado: o se persiste el cambio Y el outbox entry en la misma transacción, o ninguno. Esta garantía está cubierta por tests bloqueantes (sección 14.2.12).

##### Interfaz `IIntegrationEvent`

```csharp
public interface IIntegrationEvent
{
    string IntegrationEventType { get; }
    string AggregateType { get; }
    Guid AggregateId { get; }
    Guid? CorrelationId { get; }
    object ToIntegrationPayload();
}
```

#### 14.6.6. Worker que drena el outbox

```csharp
public class WebhookDispatcherJob
{
    private const int BatchSize = 50;
    private const int MaxAttempts = 7;
    private static readonly TimeSpan StaleProcessingTimeout = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan[] RetryDelays = {
        TimeSpan.Zero,
        TimeSpan.FromSeconds(30),
        TimeSpan.FromMinutes(2),
        TimeSpan.FromMinutes(10),
        TimeSpan.FromHours(1),
        TimeSpan.FromHours(6),
        TimeSpan.FromHours(24),
    };

    private readonly IDbContextFactory<YardDbContext> _dbFactory;
    private readonly IHttpClientFactory _httpFactory;
    private readonly ISecretEncryptor _encryptor;
    private readonly ILogger<WebhookDispatcherJob> _log;
    private readonly string _workerId = $"{Environment.MachineName}-{Guid.NewGuid():N}";

    public async Task ExecuteAsync(CancellationToken ct)
    {
        await ReleaseStaleProcessingAsync(ct);
        var claimed = await ClaimBatchAsync(ct);
        if (claimed.Count == 0) return;

        var groups = claimed.GroupBy(e => e.AggregateId);
        await Task.WhenAll(groups.Select(g => ProcessGroupAsync(g.ToList(), ct)));
    }

    /// <summary>
    /// Claim atómico con UPDATE ... OUTPUT WITH (READPAST, ROWLOCK).
    /// Permite escalado horizontal sin duplicación de deliveries.
    /// </summary>
    private async Task<List<IntegrationOutboxEntry>> ClaimBatchAsync(CancellationToken ct)
    {
        await using var db = await _dbFactory.CreateDbContextAsync(ct);

        var sql = @"
            UPDATE TOP (@batchSize) [IntegrationOutbox] WITH (READPAST, ROWLOCK)
            SET Status = 'Processing',
                LockedBy = @workerId,
                LockedAt = GETUTCDATE()
            OUTPUT inserted.*
            WHERE Status = 'Pending' AND NextAttemptAt <= GETUTCDATE();";

        return await db.IntegrationOutbox
            .FromSqlRaw(sql,
                new SqlParameter("@batchSize", BatchSize),
                new SqlParameter("@workerId", _workerId))
            .AsNoTracking()
            .ToListAsync(ct);
    }

    private async Task ReleaseStaleProcessingAsync(CancellationToken ct)
    {
        await using var db = await _dbFactory.CreateDbContextAsync(ct);
        var threshold = DateTime.UtcNow - StaleProcessingTimeout;

        var released = await db.Database.ExecuteSqlAsync(
            $@"UPDATE [IntegrationOutbox]
               SET Status = 'Pending', LockedBy = NULL, LockedAt = NULL,
                   LastError = CONCAT(ISNULL(LastError, ''), ' [Released by stale-cleanup]')
               WHERE Status = 'Processing' AND LockedAt < {threshold}", ct);

        if (released > 0)
            _log.LogWarning("Released {Count} stale processing entries", released);
    }

    private async Task ProcessGroupAsync(List<IntegrationOutboxEntry> group, CancellationToken ct)
    {
        foreach (var entry in group.OrderBy(e => e.OccurredAt))
        {
            await using var db = await _dbFactory.CreateDbContextAsync(ct);
            db.IntegrationOutbox.Attach(entry);

            try
            {
                await DispatchAsync(entry, db, ct);
                entry.MarkCompleted();
            }
            catch (PermanentDeliveryException ex)
            {
                entry.MarkDeadLetter(ex.Message);
                _log.LogError(ex, "Permanent failure delivering {EventType}", entry.EventType);
            }
            catch (Exception ex)
            {
                if (entry.Attempts + 1 >= MaxAttempts)
                {
                    entry.MarkDeadLetter($"Max attempts reached: {ex.Message}");
                }
                else
                {
                    var delay = RetryDelays[Math.Min(entry.Attempts + 1, RetryDelays.Length - 1)];
                    var jitter = TimeSpan.FromSeconds(Random.Shared.Next(0, 30));
                    entry.MarkFailed(ex.Message, DateTime.UtcNow.Add(delay).Add(jitter));
                }
            }

            entry.ReleaseLock();
            await db.SaveChangesAsync(ct);
        }
    }

    private async Task DispatchAsync(IntegrationOutboxEntry entry, YardDbContext db, CancellationToken ct)
    {
        var subscriptions = await db.WebhookSubscriptions
            .Where(s => s.IsActive).ToListAsync(ct);

        var subscribed = subscriptions.Where(s =>
            JsonSerializer.Deserialize<List<string>>(s.EventsJson)!.Contains(entry.EventType));

        var enrichedPayload = await EnrichWithExternalIdentitiesAsync(entry, db, ct);

        foreach (var sub in subscribed)
        {
            await DeliverToSubscriberAsync(sub, entry, enrichedPayload, db, ct);
        }
    }

    private async Task DeliverToSubscriberAsync(WebhookSubscription sub, IntegrationOutboxEntry entry,
        string payload, YardDbContext db, CancellationToken ct)
    {
        var http = _httpFactory.CreateClient("Webhooks");
        var timestamp = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var deliveryId = Guid.CreateVersion7();
        var secret = await _encryptor.DecryptAsync(sub.SecretCipher, ct);
        var signature = SignPayload(secret, timestamp, payload);

        using var req = new HttpRequestMessage(HttpMethod.Post, sub.Url)
        {
            Content = new StringContent(payload, Encoding.UTF8, "application/json")
        };
        req.Headers.Add("X-YMS-Event-Id", entry.Id.ToString());
        req.Headers.Add("X-YMS-Event-Type", entry.EventType);
        req.Headers.Add("X-YMS-Timestamp", timestamp.ToString());
        req.Headers.Add("X-YMS-Signature", signature);
        req.Headers.Add("X-YMS-Delivery-Id", deliveryId.ToString());
        req.Headers.Add("X-YMS-Delivery-Attempt", (entry.Attempts + 1).ToString());

        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(TimeSpan.FromSeconds(10));

        HttpResponseMessage? resp;
        try { resp = await http.SendAsync(req, cts.Token); }
        catch (TaskCanceledException) { throw new TransientDeliveryException("Timeout"); }
        catch (HttpRequestException ex) { throw new TransientDeliveryException(ex.Message); }

        if (resp.IsSuccessStatusCode)
        {
            sub.RecordSuccess();
            db.WebhookDeliveries.Add(new WebhookDelivery(/* éxito */));
            return;
        }

        var status = (int)resp.StatusCode;
        if (status == 408 || status == 429 || status >= 500)
            throw new TransientDeliveryException($"HTTP {status}");
        else
        {
            sub.RecordFailure();
            throw new PermanentDeliveryException($"HTTP {status}");
        }
    }
}
```

#### 14.6.7. Anti-corruption layer y mapeo de identidades

`ExternalIdentity` mapea bidireccionalmente IDs internos con IDs del cliente:

```csharp
public class ExternalIdentity : AuditableEntity
{
    public ExternalEntityType EntityType { get; private set; }
    public Guid InternalId { get; private set; }
    public string ExternalSystem { get; private set; } = null!;
    public string ExternalId { get; private set; } = null!;
    public string? Metadata { get; private set; }

    private ExternalIdentity() { }

    public ExternalIdentity(ExternalEntityType type, Guid internalId,
                            string externalSystem, string externalId, string? metadata = null)
    {
        EntityType = type; InternalId = internalId;
        ExternalSystem = externalSystem; ExternalId = externalId;
        Metadata = metadata;
    }
}

public enum ExternalEntityType { Trailer, Yard, User, Assignment }
```

##### Uso típico

Cuando viene una request con un ID externo:

```csharp
[HttpGet("{externalSystem}/trailers/{externalId}")]
public async Task<IActionResult> GetByExternalId(string externalSystem, string externalId)
{
    var mapping = await _db.ExternalIdentities
        .FirstOrDefaultAsync(m => m.ExternalSystem == externalSystem
                               && m.EntityType == ExternalEntityType.Trailer
                               && m.ExternalId == externalId);
    if (mapping is null) return NotFound();

    var trailer = await _db.Trailers.FirstAsync(t => t.Id == mapping.InternalId);
    return Ok(TrailerDto.FromEntity(trailer));
}
```

#### 14.6.8. Cifrado de credenciales

`IntegrationCredential.ConfigCipher` y `WebhookSubscription.SecretCipher` se cifran con **AES-GCM** (no hash):

```csharp
public interface ISecretEncryptor
{
    Task<string> EncryptAsync(string plaintext, CancellationToken ct);
    Task<string> DecryptAsync(string encrypted, CancellationToken ct);
}
```

##### Estrategia

- **Producción**: Azure Key Vault (o AWS Secrets Manager) custodia la clave maestra; cifrado AES-GCM de los secretos con esa clave.
- **Desarrollo**: clave simétrica en `appsettings.Development.json` (no apto para prod).

> **Por qué cifrado y no hash:** el dispatcher necesita el plaintext del secret de webhook para firmar HMAC en cada delivery. Si solo guardáramos el hash, no podríamos firmar. La protección viene del cifrado en reposo + acceso restringido a Key Vault.

#### 14.6.9. Migración EF Core

```csharp
// Migración inicial (agregada al InitialSchema):

mb.CreateTable("ExternalIdentity", cols => new {
    Id = cols.Column<Guid>(),
    EntityType = cols.Column<string>(maxLength: 30),
    InternalId = cols.Column<Guid>(),
    ExternalSystem = cols.Column<string>(maxLength: 60),
    ExternalId = cols.Column<string>(maxLength: 200),
    Metadata = cols.Column<string>(type: "nvarchar(max)", nullable: true),
});
mb.CreateIndex("IX_ExternalIdentity_SystemTypeId",
    "ExternalIdentity", new[] { "ExternalSystem", "EntityType", "ExternalId" }, unique: true);
mb.CreateIndex("IX_ExternalIdentity_TypeInternalId",
    "ExternalIdentity", new[] { "EntityType", "InternalId" });

mb.CreateTable("IntegrationCredential", cols => new {
    Id = cols.Column<Guid>(),
    Name = cols.Column<string>(maxLength: 120),
    TargetSystem = cols.Column<string>(maxLength: 60),
    ConfigCipher = cols.Column<string>(maxLength: 4000),
    IsEnabled = cols.Column<bool>(),
    LastUsedAt = cols.Column<DateTime>(nullable: true),
    LastError = cols.Column<string>(maxLength: 4000, nullable: true),
});

mb.CreateTable("WebhookSubscription", cols => new {
    Id = cols.Column<Guid>(),
    Name = cols.Column<string>(maxLength: 120),
    Url = cols.Column<string>(maxLength: 500),
    SecretCipher = cols.Column<string>(maxLength: 1000),
    EventsJson = cols.Column<string>(type: "nvarchar(max)"),
    IsActive = cols.Column<bool>(),
    LastSuccessAt = cols.Column<DateTime>(nullable: true),
    LastFailureAt = cols.Column<DateTime>(nullable: true),
    ConsecutiveFailures = cols.Column<int>(),
    DisabledAt = cols.Column<DateTime>(nullable: true),
    DisabledReason = cols.Column<string>(maxLength: 500, nullable: true),
});
mb.CreateIndex("IX_WebhookSubscription_IsActive", "WebhookSubscription", "IsActive");

mb.CreateTable("IntegrationOutbox", cols => new {
    Id = cols.Column<Guid>(),
    EventType = cols.Column<string>(maxLength: 80),
    AggregateType = cols.Column<string>(maxLength: 80),
    AggregateId = cols.Column<Guid>(),
    Payload = cols.Column<string>(type: "nvarchar(max)"),
    OccurredAt = cols.Column<DateTime>(),
    ProcessedAt = cols.Column<DateTime>(nullable: true),
    Status = cols.Column<string>(maxLength: 20),
    Attempts = cols.Column<int>(),
    NextAttemptAt = cols.Column<DateTime>(nullable: true),
    LastError = cols.Column<string>(maxLength: 4000, nullable: true),
    CorrelationId = cols.Column<Guid>(nullable: true),
    LockedBy = cols.Column<string>(maxLength: 200, nullable: true),
    LockedAt = cols.Column<DateTime>(nullable: true),
});
mb.CreateIndex("IX_IntegrationOutbox_StatusNextAttempt",
    "IntegrationOutbox", new[] { "Status", "NextAttemptAt" });
mb.CreateIndex("IX_IntegrationOutbox_AggregateOccurred",
    "IntegrationOutbox", new[] { "AggregateType", "AggregateId", "OccurredAt" });
mb.CreateIndex("IX_IntegrationOutbox_OccurredAt",
    "IntegrationOutbox", "OccurredAt");

mb.CreateTable("WebhookDelivery", cols => new {
    Id = cols.Column<Guid>(),
    SubscriptionId = cols.Column<Guid>(),
    OutboxEntryId = cols.Column<Guid>(),
    Attempt = cols.Column<int>(),
    RequestedAt = cols.Column<DateTime>(),
    CompletedAt = cols.Column<DateTime>(nullable: true),
    ResponseStatusCode = cols.Column<int>(nullable: true),
    ResponseBody = cols.Column<string>(maxLength: 4000, nullable: true),
    DurationMs = cols.Column<int>(nullable: true),
    Status = cols.Column<string>(maxLength: 20),
});
mb.CreateIndex("IX_WebhookDelivery_RequestedAt", "WebhookDelivery", "RequestedAt");
mb.CreateIndex("IX_WebhookDelivery_SubRequestedAt",
    "WebhookDelivery", new[] { "SubscriptionId", "RequestedAt" });
```

#### 14.6.10. Política de retención

| Tabla | Retención | Quién limpia |
|---|---|---|
| `IntegrationOutbox` (Status=Completed) | 90 días | Job nocturno `OutboxCleanupJob`. |
| `IntegrationOutbox` (Status=DeadLettered) | 365 días | Manual por admin (con audit). |
| `WebhookDelivery` | 90 días | Job nocturno (purga por `RequestedAt`). |
| `IntegrationOutbox` (Status=Pending) | Sin límite | Si está pendiente, debe drenarse. |

#### 14.6.11. Métricas y observabilidad

OpenTelemetry traces específicos:
- Span `webhook.deliver` con tags `event_type`, `subscription_id`, `attempt`, `status_code`.
- Counter `outbox.entries.total{status="..."}`.

Alertas sugeridas:
- `outbox_pending > 1000` durante 5 min → warning.
- `webhook_success_rate_24h < 0.95` → warning.
- `outbox_deadlettered_24h_increase > 10` → critical.

#### 14.6.12. Tabla resumen — flujo de un evento

| Paso | Componente | Acción |
|---|---|---|
| 1 | Handler de comando | `zone.RegisterEntry(...)` → entidad emite `EntryRegisteredEvent`. |
| 2 | `DispatchDomainEventsInterceptor` | Publica el evento vía MediatR (después de SaveChanges, antes de Commit). |
| 3 | `WriteToOutboxHandler<EntryRegisteredEvent>` | Añade `IntegrationOutboxEntry` al DbContext (no hace SaveChanges). |
| 4 | `TransactionBehavior` | Hace `SaveChangesAsync` final + `CommitAsync`. **Outbox y dominio juntos en transacción.** |
| 5 | `WebhookDispatcherJob` (Hangfire, cada 30s) | Lee `IntegrationOutbox` con claim atómico (`READPAST`). |
| 6 | Worker | Resuelve subscriptores, carga payload enriquecido con `external_identities`. |
| 7 | Worker | Construye payload firmado HMAC + envía POST con timeout 10s. |
| 8 | Worker | Persiste `WebhookDelivery` con resultado. |
| 9a | Si éxito | `outbox.MarkCompleted()`, `subscription.RecordSuccess()`. |
| 9b | Si error transitorio | `outbox.MarkFailed()` con `NextAttemptAt = now + backoff`. |
| 9c | Si max attempts | `outbox.MarkDeadLetter()`. |

#### 14.6.13. Decisiones arquitectónicas registradas

| # | Decisión | Razón | Trade-off aceptado |
|---|---|---|---|
| 1 | Outbox transaccional en SQL Server | Atomicidad real con la transacción de dominio. | Polling cada 30s; latencia mínima ~30s entre evento y delivery. Aceptable. |
| 2 | API de integración con secreto compartido (no API pública versionada) | Apropiado para integración punto a punto con sistemas conocidos del cliente. | Si se necesitara abrir a terceros se rediseña; no aplica a este caso. |
| 3 | Webhooks firmados con HMAC + timestamp | Anti-tampering + anti-replay. | Cliente debe implementar verificación; documentación clara mitiga. |
| 4 | Auto-disable de webhooks tras N fallos consecutivos | Evita seguir intentando contra endpoints muertos. | Cliente debe re-habilitar manualmente; notificado por email. |
| 5 | `ExternalIdentity` separada, no embebida | Limpieza del modelo de dominio; permite N sistemas externos por entidad. | Una tabla extra y un join cuando se requiere mapeo. |
| 6 | Cifrado de credenciales con Azure Key Vault (AES-GCM) | Estándar de la industria. | Dependencia de servicio externo. |
| 7 | Orden FIFO por `AggregateId` | Evita que el cliente reciba "Released" antes de "Assigned" del mismo zona. | Procesamiento serial por aggregate; throughput limitado pero suficiente. |
| 8 | Payload de integración separado del payload de dominio | Cambios al modelo interno no rompen contratos externos. | Mantenimiento de DTO público; valor mayor que el costo. |
| 9 | Claim atómico con `UPDATE OUTPUT WITH (READPAST)` | Soporta escalado horizontal (varios workers) sin duplicar deliveries. | SQL crudo en un punto; aceptable. |

### ✅ 14.7. Queries clave del sistema

> Esta sección define las **consultas críticas del sistema** con suficiente detalle para validar índices y performance, junto con un **catálogo compacto** de las demás queries CRUD y **patrones generales** que aplican a todas.
>
> **Estructura:**
> - **Parte A** (14.7.1–14.7.12): 12 queries críticas con LINQ + SQL + plan esperado + índice usado.
> - **Parte B** (14.7.13): catálogo compacto de queries CRUD restantes en tablas.
> - **Parte C** (14.7.14): patrones generales y reglas que aplican a todas las queries.

> **Nota sobre planes de ejecución:** los planes documentados aquí son **planes esperados** basados en los índices definidos. El plan real depende de estadísticas, cardinalidad y versión de SQL Server. Los criterios de aceptación incluyen validación con `SET STATISTICS IO ON` en pre-producción con datos representativos.

---

#### Parte A — Queries críticas detalladas

#### 14.7.1. Q1: Tablero del yard (estado actual completo)

**Objetivo:** mostrar todos las zonas del yard activo con su asignación actual y trailer ocupante. Es la query más frecuente del sistema (cada vez que un integrante del personal de patio abre la PWA).

**Endpoint:** `GET /api/v1/yards/{yardId}/board`

##### LINQ

```csharp
public async Task<BoardDto> GetBoardAsync(Guid yardId, CancellationToken ct)
{
    var versionId = await _layout.GetActiveVersionIdAsync(yardId, ct);

    var zonas = await _db.Zones
        .AsNoTracking()
        .Where(s => s.LayoutVersionId == versionId)
        .OrderBy(s => s.Code)
        .Select(s => new ZoneBoardDto(
            s.Id,
            s.Code,
            s.Label,
            s.Status.ToString(),
            s.ZoneId,
            s.Center.X,
            s.Center.Y,
            s.CurrentAssignmentId,
            s.CurrentAssignmentId == null ? null :
                _db.Assignments
                    .Where(a => a.Id == s.CurrentAssignmentId)
                    .Select(a => new AssignmentSummaryDto(
                        a.Id,
                        a.TrailerId,
                        _db.Trailers.Where(t => t.Id == a.TrailerId)
                            .Select(t => t.Number).FirstOrDefault(),
                        a.Status.ToString(),
                        a.AssignedAt))
                    .FirstOrDefault()
        ))
        .ToListAsync(ct);

    return new BoardDto(yardId, versionId, zonas);
}
```

##### SQL equivalente

```sql
SELECT s.Id, s.Code, s.Label, s.Status, s.ZoneId,
       s.Center.STX AS CenterX, s.Center.STY AS CenterY,
       s.CurrentAssignmentId,
       a.Id AS AssignmentId, a.TrailerId, t.Number, a.Status, a.AssignedAt
FROM Zone s
LEFT JOIN Assignment a ON a.Id = s.CurrentAssignmentId
LEFT JOIN Trailer t ON t.Id = a.TrailerId AND t.IsDeleted = 0
WHERE s.LayoutVersionId = @versionId
ORDER BY s.Code;
```

##### Plan de ejecución esperado

```
1. Index Seek en IX_Zone_LayoutVersion_Code (UNIQUE) por @versionId
   → devuelve ~1000 filas ordenadas por Code automáticamente.
2. Loop Join × Assignment.PK (lookup por CurrentAssignmentId).
3. Loop Join × Trailer.PK (lookup por TrailerId).
```

##### Índice clave

```sql
CREATE UNIQUE INDEX IX_Zone_LayoutVersion_Code
ON [Zone]([LayoutVersionId], [Code])
INCLUDE ([Label], [Status], [ZoneId], [Center], [CurrentAssignmentId]);
```

> **Por qué `INCLUDE`:** convierte la query en covered index — el motor no necesita ir a la tabla principal para datos de la zona, todo está en el índice. Crítico porque esta query corre cientos de veces por minuto.

##### Performance objetivo

| Volumen | P95 |
|---|---|
| 1 yard, 500 zonas | < 50 ms |
| 1 yard, 1,000 zonas | < 100 ms |
| 1 yard, 5,000 zonas | < 300 ms |

##### Casos límite

- Yard sin layout activo (`ActiveLayoutVersionId == null`): `GetActiveVersionIdAsync` devuelve `InvalidOperationException`. Handler captura y devuelve 404.
- Zone con `CurrentAssignmentId` pero el `Assignment` ya fue liberado: el `LEFT JOIN` devuelve null en los campos de assignment. La denormalización debe estar consistente; si no, hay un bug que se detecta con esta query.

---

#### 14.7.2. Q2: Snap-to-nearest zona disponible (asignación con click en mapa)

**Objetivo:** dado un punto GPS o un click en el mapa, encontrar la zona disponible más cercano del yard activo. Es la query base del flujo de asignación rápida.

**Endpoint:** `GET /api/v1/yards/{yardId}/zones/nearest?lat=X&lng=Y`

##### LINQ

```csharp
public async Task<ZoneDto?> FindNearestAvailableZoneAsync(
    Guid yardId, double latitude, double longitude, double maxDistanceMeters, CancellationToken ct)
{
    var versionId = await _layout.GetActiveVersionIdAsync(yardId, ct);
    var point = new Point(longitude, latitude) { SRID = 4326 };

    return await _db.Zones
        .AsNoTracking()
        .Where(s => s.LayoutVersionId == versionId
                  && s.Status == ZoneStatus.Available
                  && s.Center.Distance(point) <= maxDistanceMeters)
        .OrderBy(s => s.Center.Distance(point))
        .Select(s => new ZoneDto(s.Id, s.Code, s.Label, s.Center.X, s.Center.Y))
        .FirstOrDefaultAsync(ct);
}
```

##### SQL equivalente

```sql
SELECT TOP 1 s.Id, s.Code, s.Label, s.Center.STX, s.Center.STY
FROM Zone s
WHERE s.LayoutVersionId = @versionId
  AND s.Status = 'Available'
  AND s.Center.STDistance(@point) <= @maxDistance
ORDER BY s.Center.STDistance(@point);
```

##### Plan de ejecución esperado

```
1. Spatial Index Seek en SIX_Zone_Centroid con bounding box derivado de @maxDistance.
   → narrow los candidatos a ~50-200 zonas dentro del radio.
2. Filtro por LayoutVersionId y Status (residual scan sobre el resultado del spatial seek).
3. Sort por distancia exacta + TOP 1.
```

##### Índices clave

```sql
-- Spatial index (sección 7.4)
CREATE SPATIAL INDEX SIX_Zone_Centroid
ON [Zone]([Center])
USING GEOGRAPHY_AUTO_GRID;

-- Cobertura para el filtrado residual
CREATE INDEX IX_Zone_LayoutVersion_Status
ON [Zone]([LayoutVersionId], [Status])
INCLUDE ([Code], [Label], [Center]);
```

##### Performance objetivo

| Volumen | P95 |
|---|---|
| 1,000 zonas, radio 50m | < 30 ms |
| 1,000 zonas, radio 500m | < 80 ms |
| 5,000 zonas, radio 50m | < 50 ms |

##### Casos límite

- Punto fuera del yard: la query devolvió zona pero está en otro yard físicamente cercano. **Mitigación:** el handler valida adicionalmente que `Yard.Boundary.Contains(point)` antes de aceptar el resultado.
- Sin zonas disponibles dentro del radio: `FirstOrDefaultAsync` devuelve `null`. Handler responde 404 con código `Zone.NoneAvailableNearby`.
- Si `maxDistanceMeters = 0`: query degenerada que sólo devuelve si hay zona exactamente en ese punto. **Mitigación:** validar `maxDistanceMeters > 1` en el comando.

---

#### 14.7.3. Q3: Geofencing — yard que contiene el punto

**Objetivo:** dado un punto GPS, determinar el yard al que pertenece. Usado por el `SamsaraEventPipeline` (sección 14.9) en cada evento ingerido.

##### LINQ

```csharp
public async Task<YardResolution?> ResolveYardAsync(Point position, CancellationToken ct)
{
    return await _db.Yards
        .AsNoTracking()
        .Where(y => y.Boundary.Contains(position))
        .Select(y => new YardResolution(y.Id, y.ActiveLayoutVersionId))
        .FirstOrDefaultAsync(ct);
}
```

##### SQL equivalente

```sql
SELECT TOP 1 y.Id, y.ActiveLayoutVersionId
FROM Yard y
WHERE y.Boundary.STContains(@point) = 1;
```

##### Plan de ejecución esperado

```
1. Spatial Index Seek en SIX_Yard_Boundary.
2. Filter "exacto" del polígono (el index reduce candidatos, el filter confirma).
3. TOP 1 (asume yards no se solapan; el modelo lo garantiza).
```

##### Índice clave

```sql
CREATE SPATIAL INDEX SIX_Yard_Boundary
ON [Yard]([Boundary])
USING GEOGRAPHY_AUTO_GRID;
```

##### Performance objetivo

| Volumen | P95 |
|---|---|
| 1-3 yards (caso real) | < 5 ms |
| 100 yards (futuro) | < 15 ms |

##### Casos límite

- Punto en el boundary de dos yards (aristas compartidas): el modelo prohíbe yards solapados. Si por bug ocurre, `TOP 1` devuelve uno arbitrariamente. **Validación:** test que verifica que `Yard.Boundary` no se solape entre yards.
- Punto fuera de cualquier yard: `null`. El pipeline interpreta como "trailer en tránsito".

---

#### 14.7.4. Q4: Historial de un trailer (cross-version, con resolución temporal)

**Objetivo:** lista de movimientos del trailer en un rango de fechas, con resolución de la zona en su versión vigente al momento del evento.

**Endpoint:** `GET /api/v1/trailers/{trailerId}/history?from=...&to=...`

##### LINQ

```csharp
public async Task<List<MovementHistoryDto>> GetTrailerHistoryAsync(
    Guid trailerId, DateTime from, DateTime to, CancellationToken ct)
{
    return await _db.MovementEvents
        .AsNoTracking()
        .Where(m => m.TrailerId == trailerId
                  && m.OccurredAt >= from
                  && m.OccurredAt <= to)
        .OrderByDescending(m => m.OccurredAt)
        .Select(m => new MovementHistoryDto(
            m.Id,
            m.EventType.ToString(),
            m.OccurredAt,
            m.YardId,
            m.NewZoneId,
            m.NewZoneId == null ? null :
                _db.Zones.Where(s => s.Id == m.NewZoneId)
                         .Select(s => s.Code).FirstOrDefault(),
            m.Position == null ? (double?)null : m.Position.X,
            m.Position == null ? (double?)null : m.Position.Y,
            m.Source.ToString()))
        .ToListAsync(ct);
}
```

##### SQL equivalente

```sql
SELECT m.Id, m.EventType, m.OccurredAt, m.YardId, m.NewZoneId,
       s.Code AS ZoneCode,
       m.Position.STX AS PosX, m.Position.STY AS PosY,
       m.Source
FROM MovementEvent m
LEFT JOIN Zone s ON s.Id = m.NewZoneId
WHERE m.TrailerId = @trailerId
  AND m.OccurredAt >= @from
  AND m.OccurredAt <= @to
ORDER BY m.OccurredAt DESC;
```

##### Plan de ejecución esperado

```
1. Index Seek en IX_MovementEvent_TrailerOccurred por (@trailerId, rango fechas).
   → range scan, ya ordenado descendente.
2. Loop Join × Zone.PK por NewZoneId (resuelve el código de la zona).
   Nota: la zona referenciado puede ser de versión archivada — eso es CORRECTO,
   queremos saber el código de la zona tal como existía en ese momento.
3. Particionamiento de MovementEvent (sección 14.9.10) limita el scan a las particiones
   que cubren [@from, @to].
```

##### Índices clave

```sql
CREATE INDEX IX_MovementEvent_TrailerOccurred
ON [MovementEvent]([TrailerId], [OccurredAt] DESC)
INCLUDE ([EventType], [YardId], [NewZoneId], [Position], [Source]);
```

##### Performance objetivo

| Volumen | P95 |
|---|---|
| Trailer con 1k eventos en rango | < 100 ms |
| Trailer con 10k eventos en rango | < 300 ms |
| Trailer con 100k eventos en rango (límite paginar) | < 1.5 s |

> **Recomendación:** si el rango supera 10k eventos, paginar en el handler. La UI ya lo hace por scroll.

##### Casos límite

- `Zone` referenciado fue parte de versión archivada con `EffectiveTo` poblada: el `LEFT JOIN` lo encuentra igual (la fila existe). El `Code` devuelto es el que tenía esa versión específica. **Esto es correcto** — el histórico debe reflejar la realidad del momento.
- `NewZoneId == null` (trailer salió del yard): el join devuelve null, el DTO también. Correcto.

---

#### 14.7.5. Q5: Búsqueda de trailers (paginada con filtros)

**Objetivo:** búsqueda paginada de trailers con filtros (número, yard actual, status). Es la query principal del módulo de "Listado de remolques".

**Endpoint:** `GET /api/v1/trailers?numberContains=...&currentYardId=...&status=...&page=...`

##### LINQ

```csharp
public async Task<PagedResult<TrailerListItemDto>> SearchTrailersAsync(
    TrailerSearchQuery query, CancellationToken ct)
{
    var accessible = await _currentUser.GetAccessibleYardIdsAsync(ct);

    var q = _db.Trailers
        .AsNoTracking()
        .Where(t => !t.IsDeleted)
        .Where(t => t.CurrentYardId == null || accessible.Contains(t.CurrentYardId.Value));

    if (!string.IsNullOrEmpty(query.NumberContains))
        q = q.Where(t => t.Number.Contains(query.NumberContains));

    if (query.CurrentYardId is Guid yardId)
        q = q.Where(t => t.CurrentYardId == yardId);

    if (query.Status is TrailerStatus status)
        q = q.Where(t => t.Status == status);

    var totalCount = await q.CountAsync(ct);

    var items = await q
        .OrderBy(t => t.Number)
        .Skip(query.Page * query.PageSize)
        .Take(query.PageSize)
        .Select(t => new TrailerListItemDto(
            t.Id, t.Number, t.Type.ToString(), t.Status.ToString(),
            t.CurrentYardId, t.LastPositionAt))
        .ToListAsync(ct);

    return new PagedResult<TrailerListItemDto>(items, totalCount, query.Page, query.PageSize);
}
```

##### SQL equivalente (caso típico con filtro Number)

```sql
SELECT COUNT(*)
FROM Trailer t
WHERE t.IsDeleted = 0
  AND (t.CurrentYardId IS NULL OR t.CurrentYardId IN @accessibleYardIds)
  AND t.Number LIKE @numberPattern;

SELECT t.Id, t.Number, t.Type, t.Status, t.CurrentYardId, t.LastPositionAt
FROM Trailer t
WHERE t.IsDeleted = 0
  AND (t.CurrentYardId IS NULL OR t.CurrentYardId IN @accessibleYardIds)
  AND t.Number LIKE @numberPattern
ORDER BY t.Number
OFFSET @skip ROWS FETCH NEXT @take ROWS ONLY;
```

##### Plan de ejecución esperado

- Para `Number LIKE 'ABC%'` (prefix): **Index Seek** en `UX_Trailer_Number`.
- Para `Number LIKE '%XYZ%'` (contiene): **Index Scan** en `UX_Trailer_Number`. Aceptable porque la tabla suele tener pocos miles de filas.
- Filtro residual por status / yardId.

##### Índices clave

```sql
-- Filtrado por número (prefix-friendly)
CREATE UNIQUE INDEX UX_Trailer_Number
ON [Trailer]([Number])
WHERE [IsDeleted] = 0
INCLUDE ([Type], [Status], [CurrentYardId], [LastPositionAt]);

-- Filtrado por yard (para "trailers en este yard")
CREATE INDEX IX_Trailer_CurrentYardId
ON [Trailer]([CurrentYardId])
WHERE [IsDeleted] = 0
INCLUDE ([Number], [Status]);
```

##### Performance objetivo

| Volumen | P95 |
|---|---|
| 1k trailers, prefix search | < 30 ms |
| 10k trailers, prefix search | < 80 ms |
| 10k trailers, contains search | < 150 ms |

##### Casos límite

- Búsqueda con string vacío: no aplicar filtro `Contains`. Sin esto, `LIKE '%%'` escanea toda la tabla.
- Paginación profunda (`page > 100`): OFFSET grande es ineficiente. **Mitigación:** UI no permite navegar más de 100 páginas; sugiere refinar filtros.

---

#### 14.7.6. Q6: Resolver zona histórico ("¿dónde estaba el trailer X el día Y?")

**Objetivo:** dado un trailer y una fecha, devolver la zona exacta donde estaba en esa fecha (con la geometría vigente en ese momento).

**Endpoint:** `GET /api/v1/trailers/{trailerId}/location-at?at=...`

##### LINQ

```csharp
public async Task<TrailerHistoricalLocationDto?> GetTrailerLocationAtAsync(
    Guid trailerId, DateTime at, CancellationToken ct)
{
    var lastMove = await _db.MovementEvents
        .AsNoTracking()
        .Where(m => m.TrailerId == trailerId
                  && m.OccurredAt <= at
                  && (m.EventType == MovementEventType.EntryRegistered
                   || m.EventType == MovementEventType.LeftYard))
        .OrderByDescending(m => m.OccurredAt)
        .Select(m => new { m.NewZoneId, m.YardId, m.LayoutVersionId, m.OccurredAt, m.EventType })
        .FirstOrDefaultAsync(ct);

    if (lastMove is null || lastMove.EventType == MovementEventType.LeftYard)
        return null;   // trailer no estaba en yard en esa fecha

    var zona = await _db.Zones
        .AsNoTracking()
        .Where(s => s.Id == lastMove.NewZoneId)
        .Select(s => new {
            s.Id, s.Code, s.Label, s.LayoutVersionId,
            CenterX = s.Center.X, CenterY = s.Center.Y,
            s.EffectiveFrom, s.EffectiveTo
        })
        .FirstOrDefaultAsync(ct);

    if (zone is null) return null;

    return new TrailerHistoricalLocationDto(
        TrailerId: trailerId,
        At: at,
        ZoneId: zona.Id,
        ZoneCode: zona.Code,
        ZoneLabel: zona.Label,
        LayoutVersionId: zona.LayoutVersionId,
        ZoneEffectiveFrom: zona.EffectiveFrom,
        ZoneEffectiveTo: zona.EffectiveTo,
        CenterX: zona.CenterX,
        CenterY: zona.CenterY,
        YardId: lastMove.YardId);
}
```

##### SQL equivalente

```sql
-- Step 1: último evento relevante antes de @at
SELECT TOP 1 m.NewZoneId, m.YardId, m.LayoutVersionId, m.OccurredAt, m.EventType
FROM MovementEvent m
WHERE m.TrailerId = @trailerId
  AND m.OccurredAt <= @at
  AND m.EventType IN ('EntryRegistered', 'LeftYard')
ORDER BY m.OccurredAt DESC;

-- Step 2: detalles de la zona en su versión vigente
SELECT s.Id, s.Code, s.Label, s.LayoutVersionId,
       s.Center.STX, s.Center.STY, s.EffectiveFrom, s.EffectiveTo
FROM Zone s
WHERE s.Id = @zoneId;
```

##### Plan de ejecución esperado

```
Step 1:
  Index Seek en IX_MovementEvent_TrailerOccurred
    por (@trailerId, OccurredAt <= @at)
  Filter residual por EventType
  TOP 1

Step 2:
  Clustered Index Seek en Zone.PK por @zoneId
```

##### Índices clave

Ya cubiertos por `IX_MovementEvent_TrailerOccurred` (Q4) y la PK de `Zone`.

##### Performance objetivo

| Volumen | P95 |
|---|---|
| Trailer con 100k eventos históricos | < 50 ms |

##### Casos límite

- Trailer no tenía registro en esa fecha (nuevo después): devuelve `null`. Correcto.
- La zona referenciado pertenece a una `LayoutVersion` archivada: la fila sigue existiendo en BD por SCD2. **Esto es la magia del modelo:** la query funciona aunque el patio se haya reconfigurado N veces desde entonces.

---

#### 14.7.7. Q7: Ocupación temporal de una zona lógico (longitudinal)

**Objetivo:** dado un `LogicalZoneId`, mostrar cuándo estuvo ocupado a lo largo del tiempo. Es la query base para reportes longitudinales que cruzan versiones de layout.

**Endpoint:** `GET /api/v1/zones/{logicalZoneId}/occupancy?from=...&to=...`

##### LINQ

```csharp
public async Task<ZoneOccupancyTimelineDto> GetZoneOccupancyTimelineAsync(
    Guid logicalZoneId, DateTime from, DateTime to, CancellationToken ct)
{
    var zoneIds = await _db.Zones
        .AsNoTracking()
        .Where(s => s.LogicalZoneId == logicalZoneId)
        .Select(s => s.Id)
        .ToListAsync(ct);

    if (zoneIds.Count == 0) return ZoneOccupancyTimelineDto.Empty(logicalZoneId, from, to);

    var assignments = await _db.Assignments
        .AsNoTracking()
        .Where(a => zoneIds.Contains(a.ZoneId)
                  && a.AssignedAt >= from
                  && (a.ReleasedAt == null || a.ReleasedAt <= to))
        .OrderBy(a => a.AssignedAt)
        .Select(a => new ZoneOccupancyEntryDto(
            a.AssignedAt,
            a.ReleasedAt,
            a.TrailerId,
            _db.Trailers.Where(t => t.Id == a.TrailerId)
                .Select(t => t.Number).FirstOrDefault()!))
        .ToListAsync(ct);

    return new ZoneOccupancyTimelineDto(logicalZoneId, from, to, assignments);
}
```

##### SQL equivalente

```sql
-- Step 1: encontrar todos los Zone.Id que comparten el mismo LogicalZoneId
SELECT s.Id FROM Zone s WHERE s.LogicalZoneId = @logicalZoneId;

-- Step 2: assignments en cualquiera de esos zonas dentro del rango
SELECT a.AssignedAt, a.ReleasedAt, a.TrailerId, t.Number
FROM Assignment a
LEFT JOIN Trailer t ON t.Id = a.TrailerId AND t.IsDeleted = 0
WHERE a.ZoneId IN (@zoneIds)
  AND a.AssignedAt >= @from
  AND (a.ReleasedAt IS NULL OR a.ReleasedAt <= @to)
ORDER BY a.AssignedAt;
```

##### Plan de ejecución esperado

```
Step 1: Index Seek en IX_Zone_LogicalZoneId, devuelve N filas (una por versión).
Step 2: para cada ZoneId, Index Seek en IX_Assignment_EntryRegistered.
        Loop join con Trailer.PK.
```

##### Índices clave

```sql
CREATE INDEX IX_Zone_LogicalZoneId
ON [Zone]([LogicalZoneId]);

CREATE INDEX IX_Assignment_EntryRegistered
ON [Assignment]([ZoneId], [AssignedAt])
INCLUDE ([ReleasedAt], [TrailerId]);
```

##### Performance objetivo

| Volumen | P95 |
|---|---|
| Zone lógico con 5 versiones, 50 assignments en rango | < 30 ms |
| Zone lógico con 20 versiones, 500 assignments en rango | < 100 ms |

##### Casos límite

- `LogicalZoneId` no existe (typo del cliente): `zoneIds.Count == 0` → devuelve timeline vacío. Handler responde 404.
- Assignment cruza el rango (`AssignedAt < from` y `ReleasedAt > to`): la query lo excluye. **Decisión consciente:** el reporte responde "qué pasó dentro del rango", no "qué estaba activo al inicio". Documentado.

---

#### 14.7.8. Q8: Worker dispatcher de outbox de integraciones (claim atómico)

**Objetivo:** el `WebhookDispatcherJob` (sección 14.6.6) toma un batch de eventos pendientes con un claim atómico que evita que dos workers procesen el mismo evento.

##### SQL crudo (no es LINQ; es una query SQL directa por necesidad de `OUTPUT`)

```sql
UPDATE TOP (@batchSize) [IntegrationOutbox] WITH (READPAST, ROWLOCK)
SET Status = 'Processing',
    LockedBy = @workerId,
    LockedAt = GETUTCDATE()
OUTPUT inserted.*
WHERE Status = 'Pending' AND NextAttemptAt <= GETUTCDATE();
```

##### Por qué SQL crudo y no LINQ

EF Core no genera `UPDATE ... OUTPUT WITH (READPAST, ROWLOCK)`. Esta combinación es lo que garantiza:

| Hint | Efecto |
|---|---|
| `READPAST` | Si una fila está bloqueada por otra transacción, **saltarla** en lugar de esperar. Permite escalado horizontal sin contención. |
| `ROWLOCK` | Forzar locks a nivel fila, no a nivel página. Sin esto, dos workers podrían bloquearse mutuamente sobre filas adyacentes. |
| `OUTPUT inserted.*` | Devolver las filas actualizadas en la misma transacción atómica. |
| `TOP (@batchSize)` | Limitar lote para no procesar 10,000 entries en un mismo worker. |

##### Plan de ejecución esperado

```
1. Index Seek en IX_IntegrationOutbox_StatusNextAttempt (filtered) → @batchSize candidatos.
2. Lock filas con ROWLOCK; saltar las que ya están lockedas (READPAST).
3. Update inline + OUTPUT.
```

##### Índice clave

```sql
CREATE INDEX IX_IntegrationOutbox_StatusNextAttempt
ON [IntegrationOutbox]([Status], [NextAttemptAt])
WHERE [Status] IN ('Pending', 'Processing');
```

##### Performance objetivo

| Volumen | P95 |
|---|---|
| 100 pendientes, batch 50 | < 20 ms |
| 10,000 pendientes, batch 50 | < 50 ms |

##### Casos límite

- Worker se cae antes de procesar el batch: filas quedan en `Processing` con `LockedAt` poblado. El `ReleaseStaleProcessingAsync` (sección 14.6.6) las libera tras 5 min. Cubierto.
- Dos workers concurrentes corren al mismo tiempo: ambos hacen seek; el primero locks rows, el segundo skip por `READPAST` y toma las siguientes. Cero contención.

---

#### 14.7.9. Q9: Detección de anomalía GPS↔zona confirmado

**Objetivo:** verificar si hay anomalía abierta del mismo tipo para el trailer (anti-duplicación). Usado por `AnomalyDetector` (sección 14.9.9) en cada evento GPS procesado.

##### LINQ

```csharp
public async Task<bool> HasOpenAnomalyAsync(
    Guid trailerId, Guid yardId, AnomalyType type, CancellationToken ct)
{
    return await _db.Anomalies
        .AsNoTracking()
        .AnyAsync(a => a.TrailerId == trailerId
                     && a.YardId == yardId
                     && a.Type == type
                     && a.Status == AnomalyStatus.Open, ct);
}
```

##### SQL equivalente

```sql
SELECT TOP 1 1
FROM Anomaly a
WHERE a.TrailerId = @trailerId
  AND a.YardId = @yardId
  AND a.Type = @type
  AND a.Status = 'Open';
```

##### Plan de ejecución esperado

```
Index Seek en IX_Anomaly_OpenByTrailer.
TOP 1 → exit early en cuanto encuentra una.
```

##### Índice clave

```sql
CREATE INDEX IX_Anomaly_OpenByTrailer
ON [Anomaly]([TrailerId], [YardId], [Type])
WHERE [Status] = 'Open';
```

##### Performance objetivo

| Volumen | P95 |
|---|---|
| Cualquier volumen | < 5 ms |

> **Por qué este índice es crítico:** se ejecuta una vez por cada evento GPS procesado (potencialmente 50/s). Cualquier degradación aquí impacta toda la ingesta.

---

#### 14.7.10. Q10: Lista de anomalías abiertas con paginación (dashboard)

**Objetivo:** el `YardManager` ve la lista de anomalías abiertas filtradas por yards a los que tiene acceso, ordenadas por severidad y antigüedad.

**Endpoint:** `GET /api/v1/anomalies?status=Open&page=...`

##### LINQ

```csharp
public async Task<PagedResult<AnomalyListItemDto>> GetAnomaliesAsync(
    AnomalyFilter filter, CancellationToken ct)
{
    var accessible = await _currentUser.GetAccessibleYardIdsAsync(ct);

    var q = _db.Anomalies
        .AsNoTracking()
        .Where(a => accessible.Contains(a.YardId));

    if (filter.Status is AnomalyStatus status)
        q = q.Where(a => a.Status == status);

    if (filter.YardId is Guid yardId)
        q = q.Where(a => a.YardId == yardId);

    if (filter.MinSeverity is AnomalySeverity sev)
        q = q.Where(a => a.Severity >= sev);

    var totalCount = await q.CountAsync(ct);

    var items = await q
        .OrderByDescending(a => a.Severity)
        .ThenByDescending(a => a.DetectedAt)
        .Skip(filter.Page * filter.PageSize)
        .Take(filter.PageSize)
        .Select(a => new AnomalyListItemDto(
            a.Id, a.YardId, a.TrailerId,
            _db.Trailers.Where(t => t.Id == a.TrailerId).Select(t => t.Number).FirstOrDefault(),
            a.Type.ToString(), a.Severity.ToString(), a.Status.ToString(),
            a.DetectedAt, a.Notes))
        .ToListAsync(ct);

    return new PagedResult<AnomalyListItemDto>(items, totalCount, filter.Page, filter.PageSize);
}
```

##### Índices clave

```sql
CREATE INDEX IX_Anomaly_StatusDetected
ON [Anomaly]([Status], [DetectedAt] DESC)
INCLUDE ([YardId], [TrailerId], [Type], [Severity], [Notes]);

CREATE INDEX IX_Anomaly_YardStatus
ON [Anomaly]([YardId], [Status])
INCLUDE ([Severity], [DetectedAt]);
```

##### Performance objetivo

| Volumen | P95 |
|---|---|
| 1k anomalías, page 0 | < 50 ms |
| 10k anomalías, page 5 | < 100 ms |

##### Casos límite

- Usuario sin yards accesibles: `accessible` lista vacía → `Where(a => false)` → 0 resultados. Correcto.

---

#### 14.7.11. Q11: KPI de ocupación por zona (dashboard agregado)

**Objetivo:** porcentaje de ocupación por zona del yard activo, en tiempo real. Mostrado en el dashboard del yard (visible para todos los roles).

**Endpoint:** `GET /api/v1/yards/{yardId}/kpis/zone-occupancy`

##### LINQ

```csharp
public async Task<List<ZoneOccupancyDto>> GetZoneOccupancyAsync(Guid yardId, CancellationToken ct)
{
    var versionId = await _layout.GetActiveVersionIdAsync(yardId, ct);

    return await _db.Zones
        .AsNoTracking()
        .Where(z => z.LayoutVersionId == versionId)
        .Select(z => new ZoneOccupancyDto(
            z.Id, z.Code, z.Name,
            TotalZones: _db.Zones.Count(s => s.ZoneId == z.Id),
            OccupiedZones: _db.Zones.Count(s => s.ZoneId == z.Id && s.Status == ZoneStatus.Occupied),
            ReservedZones: _db.Zones.Count(s => s.ZoneId == z.Id && s.Status == ZoneStatus.Reserved),
            AvailableZones: _db.Zones.Count(s => s.ZoneId == z.Id && s.Status == ZoneStatus.Available)
        ))
        .OrderBy(z => z.Code)
        .ToListAsync(ct);
}
```

##### SQL equivalente (versión optimizada con un solo seek)

```sql
SELECT z.Id, z.Code, z.Name,
       COUNT(s.Id) AS TotalZones,
       SUM(CASE WHEN s.Status = 'Occupied' THEN 1 ELSE 0 END) AS Occupied,
       SUM(CASE WHEN s.Status = 'Reserved' THEN 1 ELSE 0 END) AS Reserved,
       SUM(CASE WHEN s.Status = 'Available' THEN 1 ELSE 0 END) AS Available
FROM Zone z
LEFT JOIN Zone s ON s.ZoneId = z.Id
WHERE z.LayoutVersionId = @versionId
GROUP BY z.Id, z.Code, z.Name
ORDER BY z.Code;
```

> **Nota:** el LINQ con N subqueries es más legible pero EF Core puede traducirlo a N seeks. La versión SQL con `GROUP BY` es más eficiente. **Recomendación:** usar `FromSqlRaw` con la versión SQL si el dashboard recarga frecuente, o usar el LINQ y aceptar el costo si recarga poco.

##### Índices clave

```sql
CREATE INDEX IX_Zone_Status
ON [Zone]([ZoneId], [Status])
WHERE [EffectiveTo] IS NULL;
```

##### Performance objetivo

| Volumen | P95 |
|---|---|
| 10 zonas, 100 zonas cada una | < 30 ms |
| 50 zonas, 500 zonas cada una | < 100 ms |

---

#### 14.7.12. Q12: Sync de cliente offline — eventos posteriores a un timestamp

**Objetivo:** cuando la PWA recupera red, pide cambios del tablero desde la última sync. Es la query que minimiza datos transferidos.

**Endpoint:** `GET /api/v1/yards/{yardId}/board/changes?since=...`

##### LINQ

```csharp
public async Task<BoardChangesDto> GetBoardChangesAsync(
    Guid yardId, DateTime since, CancellationToken ct)
{
    var versionId = await _layout.GetActiveVersionIdAsync(yardId, ct);

    // Zones cuyo CurrentAssignmentId cambió, o cuya Status cambió
    var changedZones = await _db.Zones
        .AsNoTracking()
        .Where(s => s.LayoutVersionId == versionId
                  && s.UpdatedAt > since)
        .Select(s => new ZoneChangeDto(
            s.Id, s.Code, s.Status.ToString(), s.CurrentAssignmentId, s.UpdatedAt))
        .ToListAsync(ct);

    // Asignaciones nuevas o liberadas
    var changedAssignments = await _db.Assignments
        .AsNoTracking()
        .Where(a => a.YardId == yardId
                  && (a.AssignedAt > since || (a.ReleasedAt != null && a.ReleasedAt > since)))
        .Select(a => new AssignmentChangeDto(
            a.Id, a.ZoneId, a.TrailerId,
            _db.Trailers.Where(t => t.Id == a.TrailerId).Select(t => t.Number).FirstOrDefault()!,
            a.Status.ToString(), a.AssignedAt, a.ReleasedAt))
        .ToListAsync(ct);

    return new BoardChangesDto(yardId, since, DateTime.UtcNow, changedZones, changedAssignments);
}
```

##### Índices clave

```sql
CREATE INDEX IX_Zone_LayoutVersionUpdated
ON [Zone]([LayoutVersionId], [UpdatedAt])
INCLUDE ([Code], [Status], [CurrentAssignmentId]);

CREATE INDEX IX_Assignment_YardAssigned
ON [Assignment]([YardId], [AssignedAt])
INCLUDE ([ZoneId], [TrailerId], [Status], [ReleasedAt]);

CREATE INDEX IX_Assignment_YardReleased
ON [Assignment]([YardId], [ReleasedAt])
WHERE [ReleasedAt] IS NOT NULL;
```

##### Performance objetivo

| Volumen | P95 |
|---|---|
| Yard 500 zonas, since=hace 1 hora | < 50 ms |
| Yard un yard típico, since=hace 1 día | < 200 ms |

##### Casos límite

- `since` muy viejo (>8h): el cliente ya está en cache stale (sección 14.11.11) y debería pedir un full refresh, no changes. **Mitigación:** el handler valida `since > UtcNow - 8h`; si no, devuelve 410 Gone con instrucción de full refresh.

---

#### Parte B — Catálogo compacto de queries CRUD restantes

> Para queries triviales o de soporte, formato breve: handler, query LINQ resumida, índice usado, nota si aplica.

#### 14.7.13. Catálogo CRUD

##### Identidad y autenticación (sección 14.12)

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `Login` lookup user | `Users.Where(u => u.Username == @username)` | `UX_User_Username` | Username normalizado lowercase. |
| `Refresh` lookup token | `RefreshTokens.Where(t => t.TokenHash == @hash)` | `UX_RefreshToken_TokenHash` | Sólo SHA-256, nunca plaintext. |
| `RevokeAllForUser` | `RefreshTokens.Where(t => t.UserId == @id && t.RevokedAt == null && t.UsedAt == null)` | `IX_RefreshToken_UserId` | Llamado al cambiar password. |
| `ExpiredRefreshTokenCleanupJob` | `RefreshTokens.Where(t => t.ExpiresAt < @threshold).ExecuteDeleteAsync()` | `IX_RefreshToken_ExpiresAt` | Job nocturno; bulk delete. |

##### Usuarios y permisos por yard (sección 14.4)

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `GetAccessibleYardIds` (Operator/Viewer) | `UserYardAccess.Where(a => a.UserId == @id && a.RevokedAt == null).Select(a => a.YardId)` | `UX_UserYardAccess_OneActivePerUserYard` | Cache en memoria 5 min. |
| `GetAccessibleYardIds` (Admin) | `Yards.Select(y => y.Id)` | Clustered scan | Admin tiene todo; sin filtro. |
| `HasYardRoleAsync` | `UserYardAccess.Where(a => a.UserId == @id && a.YardId == @yard && a.RevokedAt == null).Select(a => a.YardRole).FirstOrDefault()` | `UX_UserYardAccess_OneActivePerUserYard` | Cache 5 min. |
| `GrantYardAccess` | Add + SaveChanges | — | Audit log obligatorio. |
| `RevokeYardAccess` | Update single row | PK | Audit log. Invalida cache. |

##### CRUD de Trailers

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `GetTrailerById` | `Trailers.FirstAsync(t => t.Id == @id && !t.IsDeleted)` | PK + filtered index | Soft-delete respeted. |
| `GetTrailerByNumber` | `Trailers.FirstOrDefaultAsync(t => t.Number == @num && !t.IsDeleted)` | `UX_Trailer_Number` | |
| `CreateTrailer` | Add + SaveChanges | — | Validación de unicidad de Number. |
| `UpdateTrailer` | Update + RowVersion check | PK | Optimistic concurrency. |
| `SoftDeleteTrailer` | Set IsDeleted=1 | PK | Audit log. |

##### CRUD de Yard

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `GetYardById` | `Yards.FirstAsync(y => y.Id == @id)` | PK | |
| `GetYardByCode` | `Yards.FirstOrDefaultAsync(y => y.Code == @code)` | `UX_Yard_Code` | |
| `ListAccessibleYards` | `Yards.Where(y => accessible.Contains(y.Id))` | PK seek múltiple | Admin: sin filtro. |
| `CreateYard` | Add + SaveChanges | — | Solo Admin. |

##### CRUD de Layout (sección 14.5)

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `GetActiveLayoutVersion` | `LayoutVersions.Where(v => v.YardId == @id && v.Status == 'Published').First()` | `UX_LayoutVersion_OnePublishedPerYard` | |
| `GetLayoutHistory` | `LayoutVersions.Where(v => v.YardId == @id).OrderByDescending(v => v.VersionNumber)` | `UX_LayoutVersion_YardVersion` | Paginar si >50. |
| `GetLayoutSnapshots` | `LayoutSnapshots.Where(s => s.YardId == @id).OrderByDescending(s => s.CapturedAt)` | `IX_LayoutSnapshot_YardCapturedAt` | |

##### CRUD de Asignaciones

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `GetActiveAssignmentForTrailer` | `Assignments.Where(a => a.TrailerId == @id && a.Status != 'Released').FirstOrDefault()` | `UX_Assignment_OneActivePerTrailer` | |
| `GetActiveAssignmentForZone` | `Assignments.Where(a => a.ZoneId == @id && a.Status != 'Released').FirstOrDefault()` | `UX_Assignment_OneActivePerZone` | |
| `CountActiveByYard` | `Assignments.Count(a => a.YardId == @id && a.Status != 'Released')` | `IX_Assignment_YardStatus` | Usado en publicación de layout. |
| `GetAssignmentsForTrailer` (histórico) | `Assignments.Where(a => a.TrailerId == @id).OrderByDescending(a => a.AssignedAt)` | `IX_Assignment_TrailerAssigned` | Paginar. |

##### Reservas

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `GetActiveReservationForZone` | `ShipmentDocuments.Where(r => r.ZoneId == @id && r.Status == 'Active').FirstOrDefault()` | `UX_ShipmentDocument_ActivePerZone` | |
| `GetExpiredReservations` | `ShipmentDocuments.Where(r => r.Status == 'Active' && r.ExpiresAt < UtcNow)` | `IX_ShipmentDocument_Expires` (filtered) | Job de expiración. |
| `GetUpcomingReservations` | `ShipmentDocuments.Where(r => r.YardId == @id && r.Status == 'Active').OrderBy(r => r.ExpectedArrivalAt)` | `IX_ShipmentDocument_YardExpected` | Dashboard. |

##### Movimientos y eventos

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `GetMovementsByYardInRange` | `MovementEvents.Where(m => m.YardId == @id && m.OccurredAt >= @from && m.OccurredAt <= @to)` | `IX_MovementEvent_YardOccurred` | Particionamiento ayuda. |
| `GetMovementsByEventType` | `MovementEvents.Where(m => m.EventType == @type && m.OccurredAt >= @from)` | `IX_MovementEvent_TypeOccurred` | Auditoría. |
| `CountMovementsLastHour` | `MovementEvents.Count(m => m.OccurredAt > UtcNow.AddHours(-1))` | Particionamiento por mes | KPI dashboard. |

##### Anomalías

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `GetAnomalyById` | `Anomalies.FirstAsync(a => a.Id == @id)` | PK | |
| `ResolveAnomaly` | Update Status='Resolved' + RowVersion | PK | Audit log. |
| `CountOpenByYard` | `Anomalies.Count(a => a.YardId == @id && a.Status == 'Open')` | `IX_Anomaly_YardStatus` | KPI. |

##### Integraciones (sección 14.6)

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `GetActiveCredentials` | `IntegrationCredentials.Where(c => c.IsEnabled).ToList()` | Clustered scan | Pocas filas (1-3); aceptable. |
| `GetActiveWebhookSubscriptions` | `WebhookSubscriptions.Where(s => s.IsActive).ToList()` | `IX_WebhookSubscription_IsActive` | |
| `RecordWebhookDelivery` | Add | — | High-volume; particionar si crece. |
| `GetWebhookDeliveriesForSubscription` | `WebhookDeliveries.Where(d => d.SubscriptionId == @id).OrderByDescending(d => d.RequestedAt)` | `IX_WebhookDelivery_SubRequestedAt` | Paginar. |
| `OutboxCleanupJob` | `IntegrationOutbox.Where(e => e.Status == 'Completed' && e.OccurredAt < @threshold).ExecuteDeleteAsync()` | `IX_IntegrationOutbox_OccurredAt` | Bulk delete nocturno. |

##### Identidades externas

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `ResolveByExternalId` | `ExternalIdentities.FirstOrDefaultAsync(m => m.ExternalSystem == @sys && m.EntityType == @t && m.ExternalId == @id)` | `UX_ExternalIdentity_SystemTypeId` | |
| `GetExternalIdsForEntity` | `ExternalIdentities.Where(m => m.EntityType == @t && m.InternalId == @id)` | `IX_ExternalIdentity_TypeInternalId` | |

##### Idempotencia (sección 14.2.10)

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `LookupIdempotencyKey` | `IdempotencyKeys.FirstOrDefaultAsync(k => k.Key == @key)` | PK (Key como PK) | Debe ser <5 ms. |
| `IdempotencyCleanupJob` | `IdempotencyKeys.Where(k => k.ExpiresAt < UtcNow).ExecuteDeleteAsync()` | `IX_IdempotencyKey_Expires` | Bulk delete nocturno. |

##### PendingOperationLog (sección 14.11)

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `GetByClientUuid` | `PendingOperationLogs.FirstOrDefaultAsync(p => p.ClientUuid == @uuid)` | `UX_PendingOperationLog_ClientUuid` | Sólo append, no update. |
| `GetUserOperationsRecent` | `PendingOperationLogs.Where(p => p.UserId == @id && p.ReceivedAt > @since)` | `IX_PendingOperationLog_UserReceived` | Auditoría offline. |

##### Auditoría

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `GetAuditLog` | `AuditLogs.Where(a => a.OccurredAt >= @from).OrderByDescending(a => a.OccurredAt)` | `IX_AuditLog_OccurredAt` | Paginar. |
| `GetAuditLogForEntity` | `AuditLogs.Where(a => a.TargetEntity == @t && a.TargetId == @id)` | `IX_AuditLog_TargetEntityId` | |
| `GetAuditLogForUser` | `AuditLogs.Where(a => a.UserId == @id)` | `IX_AuditLog_UserId` | |

##### Worker de Samsara (sección 14.9)

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `ClaimNextBatch` | `SamsaraIngestionQueue.Where(e => Status in (Pending,Failed) && NextAttemptAt <= UtcNow).Take(100)` | `IX_SamsaraIngestionQueue_StatusNextAttempt` | Procesamiento serial por DeviceId. |
| `IngestionQueueCleanupJob` | `SamsaraIngestionQueue.Where(e => Status == 'Completed' && ProcessedAt < @threshold).ExecuteDeleteAsync()` | `IX_SamsaraIngestionQueue_Cleanup` | Bulk delete nocturno. |

##### Editor de layout (sección 14.10)

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `GetActiveDraftForYard` | `LayoutDrafts.FirstOrDefaultAsync(d => d.YardId == @id && d.PublishedAt == null)` | `UX_LayoutDraft_OneActivePerYard` | Lock pesimista por índice único. |
| `GetUserDrafts` | `LayoutDrafts.Where(d => d.OwnerUserId == @id && d.PublishedAt == null)` | `IX_LayoutDraft_OwnerUserId` | Recovery al login. |
| `StaleLayoutDraftCleanupJob` | `LayoutDrafts.Where(d => d.PublishedAt == null && d.LastSavedAt < @threshold)` | `IX_LayoutDraft_LastSavedAt` | Logging only; no delete automático. |

##### Settings y configuración

| Endpoint / Handler | LINQ resumido | Índice usado | Notas |
|---|---|---|---|
| `GetSetting` | `Settings.FirstOrDefaultAsync(s => s.Key == @key)` | `UX_Setting_Key` | Cache 5 min. |
| `UpsertSetting` | Update or Add | — | Audit log. Invalida cache. |

---

#### Parte C — Patrones generales y reglas

#### 14.7.14. Reglas universales que aplican a todas las queries

##### Regla 1: `AsNoTracking()` por defecto en queries de lectura

Toda query que **no va a actualizar** entidades debe usar `AsNoTracking()`.

```csharp
// ✅ Correcto
var trailer = await _db.Trailers.AsNoTracking()
    .FirstAsync(t => t.Id == id, ct);

// ❌ Incorrecto (carga al ChangeTracker, ralentiza y consume memoria)
var trailer = await _db.Trailers.FirstAsync(t => t.Id == id, ct);
```

**Excepción:** comandos que cargan la entidad para modificarla. En esos casos, **no usar** `AsNoTracking()`.

##### Regla 2: proyectar a DTO directamente, no cargar entidad completa

```csharp
// ✅ Correcto: solo lee las columnas necesarias
var dto = await _db.Trailers.AsNoTracking()
    .Where(t => t.Id == id)
    .Select(t => new TrailerDto(t.Id, t.Number, t.Status))
    .FirstAsync(ct);

// ❌ Incorrecto: lee TODAS las columnas, incluso las que no usas
var trailer = await _db.Trailers.AsNoTracking()
    .FirstAsync(t => t.Id == id, ct);
return new TrailerDto(trailer.Id, trailer.Number, trailer.Status);
```

##### Regla 3: filtros de autorización por yard explícitos en handlers

```csharp
// ✅ Correcto
var accessible = await _currentUser.GetAccessibleYardIdsAsync(ct);
var trailers = await _db.Trailers.AsNoTracking()
    .Where(t => t.CurrentYardId == null || accessible.Contains(t.CurrentYardId.Value))
    .ToListAsync(ct);

// ❌ Incorrecto: confiar en filtros globales que no existen en este sistema
var trailers = await _db.Trailers.AsNoTracking().ToListAsync(ct);
```

> Como el sistema **no usa** filtros globales EF Core (sección 14.4.5), todo filtro de autorización es responsabilidad del handler. Code review obligatorio.

##### Regla 4: paginación con `Skip/Take` solo hasta cierto umbral

`OFFSET` grande es ineficiente. Para paginación profunda, usar **keyset pagination** (cursor-based):

```csharp
// ❌ Para page > 100, esto es lento
.Skip(page * pageSize).Take(pageSize)

// ✅ Mejor para listas largas
.Where(t => t.Id < lastSeenId)
.OrderByDescending(t => t.Id)
.Take(pageSize)
```

**Regla práctica:** UI no permite navegar más de 100 páginas. Si el usuario necesita más, debe filtrar.

##### Regla 5: `Include` solo cuando se necesitan navegaciones cargadas

```csharp
// ✅ Correcto si necesitas navegar zona.Zone después
var zona = await _db.Zones.Include(s => s.Zone).FirstAsync(s => s.Id == id);

// ❌ Incorrecto si solo necesitas el código de la zona
var zona = await _db.Zones.Include(s => s.Zone).FirstAsync(s => s.Id == id);
return zona.Zone.Code;   // mejor: proyectar directo en Select
```

##### Regla 6: cancellation token en TODAS las queries async

Sin `CancellationToken`, queries lentas no pueden cancelarse cuando el cliente cierra la conexión. Esto consume recursos del servidor inútilmente.

```csharp
// ✅ Correcto
public async Task<List<X>> GetAsync(CancellationToken ct)
    => await _db.Xs.ToListAsync(ct);

// ❌ Incorrecto
public async Task<List<X>> GetAsync()
    => await _db.Xs.ToListAsync();
```

##### Regla 7: bulk operations con `ExecuteUpdate` / `ExecuteDelete`

Para actualizaciones o eliminaciones masivas, usar las APIs de EF Core 7+ que generan SQL `UPDATE`/`DELETE` directos sin cargar entidades.

```csharp
// ✅ Correcto: un solo SQL DELETE
await _db.RefreshTokens
    .Where(t => t.ExpiresAt < threshold)
    .ExecuteDeleteAsync(ct);

// ❌ Incorrecto: carga 10k entidades, las marca para eliminar, hace 10k DELETE
var tokens = await _db.RefreshTokens.Where(t => t.ExpiresAt < threshold).ToListAsync();
_db.RefreshTokens.RemoveRange(tokens);
await _db.SaveChangesAsync();
```

##### Regla 8: spatial queries con índice

NetTopologySuite + SQL Server requiere índices `GEOGRAPHY_AUTO_GRID` (sección 7.4) para que `Distance`, `Contains`, `Intersects` sean rápidos. Sin índice, son full scans.

##### Regla 9: queries con `ORDER BY` necesitan índice ordenado

Si la query tiene `OrderBy` y el resultado es grande, el índice debe incluir las columnas de ordenamiento en el orden correcto, sino SQL Server hace `Sort` operator que es costoso.

##### Regla 10: validación de performance pre-producción

Cada query crítica (Q1-Q12) tiene un test de performance bloqueante en CI:

```csharp
[Test]
[Category("Performance")]
public async Task Q1_BoardOf20Zones_ShouldReturnUnder100Ms()
{
    using var db = TestFixture.CreateDbWith20Zones();
    var sw = Stopwatch.StartNew();
    var board = await _service.GetBoardAsync(yardId, default);
    sw.Stop();
    Assert.That(sw.ElapsedMilliseconds, Is.LessThan(100));
}
```

##### Regla 11: monitoreo de queries lentas en producción

OpenTelemetry registra spans para cada query EF Core. Alertas:
- Query > 1s: warning, log con SQL.
- Query > 5s: critical.
- Más de 100 queries/request (N+1): warning.

#### 14.7.15. Anti-patrones que el equipo debe evitar

| Anti-patrón | Síntoma | Solución |
|---|---|---|
| **N+1 queries** | Loop que ejecuta query dentro | Usar `Include` o proyección con sub-select |
| **Cargar entidad completa para leer 2 campos** | Memory churn, slow | `Select` directo a DTO |
| **Olvidar `AsNoTracking`** | Queries lentas en handlers de lectura | Lint rule en code review |
| **Filtrar en memoria con `.ToList().Where()`** | Trae miles de filas y filtra en cliente | Mover el `Where` al lado del `IQueryable` |
| **Olvidar autorización por yard** | Leak de datos entre yards | Code review obligatorio + tests |
| **`Include` excesivo** | Trae grafos enormes | Proyección con `Select` |
| **Paginación con OFFSET grande** | Páginas profundas lentas | Keyset pagination o limitar UI |

#### 14.7.16. Decisiones arquitectónicas registradas

| # | Decisión | Razón | Trade-off aceptado |
|---|---|---|---|
| 1 | `AsNoTracking()` por defecto en lecturas | Performance significativa; memoria. | El equipo debe recordar; mitigado con code review. |
| 2 | Proyección directa a DTO (no cargar entidades) | Menos columnas, menos memoria, queries más rápidas. | DTOs duplican shape; aceptable. |
| 3 | Filtros de autorización explícitos en handlers (sin global query filters) | Más predecible que filtros condicionales con superusers. | Olvidar el filtro es un bug; mitigado con tests y code review. |
| 4 | SQL crudo solo para casos donde EF Core no puede generar (claim atómico, particionamiento) | Mantenibilidad: la mayoría del código es LINQ. | El equipo debe saber distinguir cuándo bajar a SQL. |
| 5 | Particionamiento de `MovementEvent` desde el inicio | Performance escalable a años. | Mantenimiento mensual de particiones (job automatizado). |
| 6 | Tests de performance bloqueantes en CI para Q1-Q12 | Detectar regresiones temprano. | Builds más lentos por tests de carga ligera. |
| 7 | Monitoreo OpenTelemetry de queries en producción | Detección activa de N+1 y slow queries. | Pequeña sobrecarga de telemetría. |

#### 14.7.17. Criterios de aceptación

- [ ] Las 12 queries críticas (Q1-Q12) tienen tests de performance bloqueantes en CI con thresholds documentados.
- [ ] Todos los índices listados en esta sección están creados en el schema inicial.
- [ ] Spatial indexes con `GEOGRAPHY_AUTO_GRID` activos en `Zone.Centroid`, `Yard.Boundary`, `Zone.Polygon`.
- [ ] Particionamiento de `MovementEvent` por mes activo desde InitialSchema.
- [ ] Code review verifica las 11 reglas universales en cada PR que toca queries.
- [ ] OpenTelemetry registra spans de queries con threshold de alerta a 1s.
- [ ] Tests de N+1 detection corren en CI.

### ✅ 14.8. Plan detallado del MVP

> Esta sección define **el plan de ejecución honesto del MVP** dadas las decisiones tomadas: 1 desarrollador fullstack, sprints de 2 semanas, alcance completo (los 4 pilares + editor visual + offline + integraciones + acciones del YardManager + registro manual de trailers).
>
> **Calendario realista: ~46 sprints = ~92 semanas = ~22-23 meses calendario** (post-auditoría funcional + validación operativa + auditoría multi-agente). Plan original eran 39 sprints; se agregaron Sprint 11.5 (registro de trailer en campo), Sprint 14.5 (sync de catálogo de trailers con Samsara), Sprint 18.5 (acciones especiales del YardManager), Sprint 21.5 (Modo caseta — vista para personal de vigilancia), **Sprint 4.5 (UI de gestión de usuarios y permisos — auditoría H5)**, **Sprint 33.5 (Panel de configuración del sistema — auditoría H6)**; se eliminó pre-registros de Sprint 31 y simplificó Sprint 36 (sin restricciones legales estrictas). Esta cifra ya incluye buffer para imprevistos, deuda técnica acumulada y la realidad operativa de un equipo de un solo recurso.
>
> Esta sección **no inventa precisión que no existe**. Las estimaciones son en sprints, no en horas. Las dependencias son explícitas. Los hitos son verificables.

#### 14.8.1. Filosofía del plan

##### Principios

1. **Sprints como unidad atómica.** Si una tarea cabe en menos de un sprint, se agrupa con otras. Si requiere más de un sprint, se desglosa.
2. **Dependencias explícitas.** Cada sprint declara qué necesita estar terminado antes para arrancar.
3. **Hitos de validación cada 4 sprints.** Cada 8 semanas hay un punto de control donde se valida progreso real vs plan, y se ajusta si necesario.
4. **Buffer del 15% incluido en cada fase.** No es lujo: es realidad. Cubrirá enfermedades, imprevistos, refactors necesarios, bugs raros.
5. **No asumir que el cliente está pasivo.** Habrá ajustes de requisitos durante el desarrollo. El plan deja espacio para eso.
6. **Calidad sostenida vs velocidad.** Mejor terminar el sprint con menos features bien hechas que con más features con bugs.

##### Lo que NO está en este plan

- Tiempo de descubrimiento de requisitos del cliente (asumido como ya hecho).
- Tiempo de diseño UX detallado (se asume que el desarrollador hace UX funcional, no profesional).
- Tiempo de diseño gráfico (los logos, branding, paleta de colores son decisiones aparte).
- Hardware del cliente (servidores, dispositivos GPS Samsara, dispositivos móviles para el personal de patio).
- Capacitación del personal del cliente.
- Migración de datos legacy si los hay.
- Soporte post-Go-Live (eso es operación continua, no MVP).

#### 14.8.2. Calendario macro: 4 fases en ~46 sprints

```
┌─────────────────────────────────────────────────────────────────────┐
│                                                                       │
│  Fase 1: Cimientos        Fase 2: Operación      Fase 3: Avanzado   │
│  Sprints 1-9              Sprints 10-22          Sprints 23-31       │
│  (~4 meses)               (~7 meses)             (~4.5 meses)        │
│                                                                       │
│  ┌──────────┐             ┌────────────────┐     ┌──────────────┐  │
│  │ Setup    │             │ Asignación QR  │     │ Editor visual│  │
│  │ Auth     │  ─────►     │ Registro manual│ ──► │ Outbox       │  │
│  │ Tablero  │             │ Samsara        │     │ offline PWA  │  │
│  │ Layout   │             │ Anomalías      │     │ Integraciones│  │
│  │          │             │ YardManager    │     │              │  │
│  └──────────┘             └────────────────┘     └──────────────┘  │
│                                                                       │
│                              Fase 4: Estabilización                  │
│                              Sprints 32-41                            │
│                              (~5 meses)                               │
│                                                                       │
│                              ┌────────────────────────┐              │
│                              │ Testing E2E exhaustivo │              │
│                              │ Performance budget     │              │
│                              │ DR + LFPDPPP           │              │
│                              │ Documentación          │              │
│                              │ Bug fixes              │              │
│                              │ Pre-Go-Live            │              │
│                              └────────────────────────┘              │
└─────────────────────────────────────────────────────────────────────┘
```

| Fase | Sprints | Semanas | Meses | Entrega al final |
|---|---|---|---|---|
| **1. Cimientos** | 1-9 | 18 | ~4 | Backend funcional, PWA básica con login, primer tablero estático, layout cargado vía JSON |
| **2. Operación** | 10-22 | 28 | ~7 | Asignación con QR + registro manual de trailers, ingesta Samsara, anomalías (auto y manuales con fotos), dashboard, acciones del YardManager |
| **3. Avanzado** | 23-31 | 18 | ~4.5 | Editor visual completo, offline funcional, integraciones con TMS/WMS del cliente |
| **4. Estabilización** | 32-41 | 20 | ~5 | Sistema listo para Go-Live: testing exhaustivo, observabilidad, runbooks |
| **Total** | **~41** | **~84** | **~20** | Sistema operativo completo en producción |

#### 14.8.3. Fase 1 — Cimientos (Sprints 1-9, ~4 meses)

> **Objetivo:** dejar listas las bases técnicas. Al final el sistema corre, autentica usuarios, muestra un yard con su layout en un tablero estático.

##### Sprint 1: Setup del proyecto + coordinación con TI del cliente

**Dependencias:** ninguna (pero requiere haberse completado Fase 0 — visita al patio + reunión con TI del cliente, ver sección 1.1).

**Entregables:**

**Setup técnico del repositorio:**
- Repositorio Git con monorepo (backend .NET + frontend Nx).
- Estructura de proyectos (sección 14.1.1) creada.
- Conexión a SQL Server local funcionando (ambiente de desarrollo).
- Pipeline CI básico (build + test).
- README con instrucciones de bootstrap.

**Coordinación con TI del cliente (post-validación operativa):**
- Reunión técnica formal con equipo TI de Hg Transportaciones para validar:
  - Stack confirmado: .NET 9 + Angular 18 + SQL Server 2022 + Samsara.
  - Hosting on-premise: servidores disponibles, especificaciones, sistema operativo.
  - Conectividad: VPN para acceso del equipo de desarrollo, firewall, puertos requeridos.
  - Backups: NAS interno o solución dedicada del cliente.
  - Política de despliegues: ventanas, autorizaciones, responsables.
  - Credenciales y acceso administrativo a Samsara.
- Documento "Acuerdos técnicos con TI" firmado o confirmado por correo.
- Identificación de contacto principal de TI para todo el proyecto.

**Setup de ambiente on-premise (preparación inicial):**
- Servidor de desarrollo provisionado en infraestructura del cliente (o cloud temporal hasta on-premise listo).
- Acceso VPN del equipo de desarrollo confirmado.
- Acceso administrativo a Samsara confirmado y documentado en gestor de secretos.

**Configuración inicial de Samsara (sección 14.9.2.5):**
- Configuración de webhook de `VehicleLocations` en Samsara apuntando al endpoint del YMS (URL temporal de desarrollo, se actualiza al producción cuando esté listo).
- Generación de signing secret HMAC y almacenamiento en `IntegrationCredential` cifrado.
- Aplicación de tag de filtrado a vehículos del YMS en Samsara para que sus posiciones lleguen al webhook.
- Validación end-to-end: trailer físico se mueve dentro del patio → posición GPS llega al webhook del YMS → log confirma recepción y procesamiento espacial.

> **Nota arquitectónica:** NO se requiere subir el polígono del patio a Samsara como geofence. El polígono vive solo en el YMS (`Yard.Boundary`) y el procesamiento de transiciones se hace localmente con SQL Server spatial. Esto simplifica el setup y elimina sincronización dual.

**"Done" verificable:**
- Un dev nuevo puede clonar el repo, correr `dotnet run` y `nx serve` y ver "Hola Mundo" en localhost.
- TI del cliente firmó acuerdo técnico.
- VPN funciona para conectarse al servidor de desarrollo en infraestructura del cliente.
- Credenciales de Samsara verificadas con prueba de llamada API.
- Webhook de `VehicleLocations` configurado y validado: posiciones GPS llegan al endpoint del YMS al menos cada 30 segundos por vehículo activo.
- Tag de filtrado aplicado correctamente: solo posiciones de vehículos del YMS llegan al webhook.

**Riesgos:**
- **Coordinación con TI del cliente puede tardar más de un sprint.** Mitigación: iniciar gestión de TI **durante Fase 0**, no al inicio de Sprint 1.
- **Decisiones de naming, estructura, CI tooling.** Mitigación: usar la sección 14.1 como guía y NO desviarse.
- **TI del cliente puede pedir cambios al stack en última instancia.** Mitigación: acuerdos firmados antes de invertir tiempo de desarrollo significativo.
- **Configuración de Samsara puede tener fricciones** (políticas internas, permisos del API token). Mitigación: incluir personal interno de Samsara del cliente en kickoff.

> **Nota post-validación operativa:** este sprint creció en alcance al incorporar coordinación con TI del cliente y configuración inicial de Samsara. Originalmente era solo setup técnico interno. Tras validar que TI tiene voz importante (pregunta 7.2), hosting es on-premise (pregunta 2.3) y acceso a Samsara está confirmado (pregunta 5.2), se requieren múltiples coordinaciones formales antes del desarrollo. Si la coordinación excede el sprint, dividir en Sprint 1A (coordinación TI + Samsara) y Sprint 1B (setup técnico), absorbiendo el desfase en Sprint 2.

---

##### Sprint 2: Modelo de datos y migración inicial

**Dependencias:** Sprint 1.
**Entregables:**
- Todas las entidades de la sección 8.2 implementadas (sin handlers, sin lógica).
- `InitialSchema` migration creada y aplicable a BD vacía.
- Configuraciones EF Core completas.
- Tests de integración con Testcontainers que crean BD desde cero y validan schema.
- Seeder de desarrollo con 1 yard, 1 usuario admin, layout demo.

**"Done" verificable:** `dotnet ef database update` crea schema completo. Seeder genera datos visibles vía `SELECT * FROM Yard, User, LayoutVersion, Zone`.

**Riesgos:** spatial types, particionamiento de MovementEvent. **Mitigación:** validar con queries reales antes de cerrar el sprint.

---

##### Sprint 2.5: Patterns transversales y observabilidad

**Dependencias:** Sprint 2.

> **Sprint nuevo agregado tras revisión arquitectónica.** Establece los patterns que TODOS los sprints siguientes deben respetar. Sin este sprint, los patterns se establecen "sobre la marcha" durante los primeros 5-10 sprints, generando inconsistencias y deuda técnica temprana costosa de refactorizar. Inversión de 1 sprint upfront que paga dividendos en todo el proyecto.

**Entregables:**

**Pattern CQRS con MediatR (sección 14.2.4):**
- MediatR registrado con auto-discovery de handlers.
- Pipeline behaviors implementados:
  - `ValidationBehavior` (FluentValidation antes del handler).
  - `LoggingBehavior` (logs estructurados de cada comando/query).
  - `TransactionBehavior` (commands envueltos en transacción).
  - `IdempotencyBehavior` (commands con `IIdempotencyKey` consultan tabla antes).
- Convención: `Commands/{Feature}/{Action}Command.cs` y `Queries/{Feature}/{Query}Query.cs`.
- 1 comando de ejemplo end-to-end (ej. `CreateUserCommand`) que sirve de referencia para los siguientes sprints.

**Pattern de logging estructurado con Serilog:**
- Serilog configurado con sinks: console (desarrollo) + archivo rotativo (producción).
- Enrichers globales: `UserId`, `YardId`, `RequestId`, `Environment`.
- Convención: NUNCA `_logger.LogInformation("Texto")`, SIEMPRE con structured properties.
- Niveles: Debug (dev only), Information (eventos clave), Warning (situaciones inesperadas), Error (excepciones), Critical (sistema afectado).
- Configuración por categoría: `Microsoft.EntityFrameworkCore.Database.Command` en Warning para no saturar.

**Pattern de manejo de errores (Problem Details RFC 7807):**
- `GlobalExceptionMiddleware` que captura todas las excepciones no manejadas.
- Custom exceptions del dominio: `DomainException`, `NotFoundException`, `ConflictException`, `UnauthorizedException`, `ValidationException`.
- Mapping a HTTP status codes consistente:
  - `DomainException` → 400 Bad Request.
  - `NotFoundException` → 404 Not Found.
  - `ConflictException` → 409 Conflict (RowVersion mismatch, duplicates, etc.).
  - `UnauthorizedException` → 401/403 según contexto.
  - `ValidationException` → 422 Unprocessable Entity.
  - Cualquier otra → 500 Internal Server Error con correlation id.
- Estructura JSON estándar de error:
  ```json
  {
    "type": "https://yms/errors/ZoneNotAvailable",
    "title": "Zone not available",
    "status": 409,
    "detail": "Zona Z3 ya tiene un trailer asignado.",
    "errorCode": "Zone.NotAvailable",
    "correlationId": "abc-123",
    "errors": { "field": ["mensaje"] }
  }
  ```

**Pattern de idempotencia:**
- Middleware `IdempotencyMiddleware` que intercepta requests con header `X-Idempotency-Key`.
- Tabla `IdempotencyKey` (entidad ya definida en sección 14.5.4.1) almacena requests + respuestas con TTL configurable (default 24h).
- Comportamiento: si llega request con key conocida, devolver respuesta cached. Si llega request con key conocida + body distinto, devolver 422 con error específico.
- Aplicable a: todos los endpoints POST/PUT/PATCH críticos. Headers requeridos en endpoints de comandos: documentar en Swagger.

**Pattern de validación con FluentValidation:**
- `IValidator<T>` registrado para cada Command/Query input.
- Validators auto-discovery con `services.AddValidatorsFromAssembly()`.
- Convención: validators viven junto al command (`CreateUserCommand.cs` + `CreateUserCommandValidator.cs`).
- Mensajes de error en español con i18n configurado.

**Pattern de health checks:**
- `/health` (público): devuelve 200 OK rápido sin detalles.
- `/health/ready` (admin only): incluye DB, Samsara API, dependencias.
- `/health/live` (público): devuelve 200 si el proceso responde.
- Cada health check con timeout y graceful degradation.

**Setup de observabilidad básica:**
- Logs estructurados a archivo con rotación diaria + 30 días de retención.
- Métricas básicas con `prometheus-net` (request count, response time, errors).
- Endpoint `/metrics` (admin only) para scraping futuro.

**Documentación de patterns:**
- Crear `/docs/architecture-patterns.md` con ejemplos de cada pattern.
- Incluir guía "Cómo escribir un nuevo Command/Query" con checklist.
- Incluir convenciones de naming, estructura de carpetas, qué validar.

**"Done" verificable:**
- Comando de ejemplo (`CreateUserCommand`) corre end-to-end:
  1. Request con header `X-Idempotency-Key`.
  2. Pasa por validation behavior (FluentValidation).
  3. Pasa por logging behavior (logs estructurados aparecen).
  4. Ejecuta dentro de transacción.
  5. Si se repite el request: respuesta cached.
- Excepción no manejada en cualquier endpoint devuelve Problem Details JSON estándar.
- Logs en archivo muestran estructura JSON con UserId, YardId, RequestId, Timestamp.
- `GET /health/ready` responde con detalle de DB + Samsara reachability.
- `GET /metrics` expone métricas Prometheus básicas.
- Documento `architecture-patterns.md` accesible al equipo.

**Riesgos:**
- **Sobrediseño temprano:** los patterns deben ser pragmáticos, no perfectos. Mitigación: implementar versiones simples primero, refinar en Sprint 33 (auth completa) y Sprint 35 (observabilidad).
- **Curva de aprendizaje del equipo con MediatR:** asignar tiempo a explorar el comando de ejemplo antes de Sprint 3 y siguientes.

> **Por qué este sprint existe:** sin patterns establecidos al inicio, cada handler que se escriba después puede divergir. He visto proyectos donde refactorizar a CQRS bien hecho después de 10 sprints toma 1-2 sprints adicionales. Invertir 1 sprint al inicio es ROI alto.

---

##### Sprint 3: Auth básica (login + JWT)

**Dependencias:** Sprint 2.5.
**Entregables (subset de sección 14.12):**
- `User` con `PasswordHash` (Argon2id).
- `JwtTokenService` con access tokens de 15 min.
- `RefreshToken` con rotación.
- Endpoints `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`.
- Middleware `JwtBearer` configurado.
- Headers de seguridad básicos.

**"Done" verificable:** Postman puede login con seeder admin y recibir JWT. Llamada a endpoint protegido falla sin token, funciona con token.

**Lo que NO entra:** lockout, rate limiting, MFA, password policy. Eso queda para Fase 4.

---

##### Sprint 4: Autorización por yard

**Dependencias:** Sprint 3.

> Sprint actualizado tras validación del modelo de roles (ver `00-vision-general/roles-permisos.md`). Incluye las invariantes de negocio críticas (sección 14.4.8.1) que protegen contra estados inconsistentes en la gestión de permisos.

**Entregables (sección 14.4):**
- `UserYardAccess` con `GrantedBy` / `RevokedBy`.
- `ICurrentUser` con cache de 5 min.
- `[RequireYardRole]` attribute.
- Tests unitarios de combinaciones de roles.
- 3 comandos CRUD de gestión:
  - `GrantUserYardAccessCommand` (`POST /users/{id}/yard-access`).
  - `RevokeUserYardAccessCommand` (`DELETE /users/{id}/yard-access/{yardId}`).
  - `ChangeUserYardRoleCommand` (`PATCH /users/{id}/yard-access/{yardId}`).

**Invariantes de negocio enforced (sección 14.4.8.1):**
- **Invariante 1:** auto-degradación bloqueada del último YardManager activo del yard. Tests: usuario YardManager único intenta degradarse → rechazo con error `LastYardManagerSelfDowngrade`.
- **Invariante 2:** revocación del último YardManager bloqueada salvo Admin. Tests: YardManager A intenta revocar a YardManager B siendo B el último → rechazo. Admin global puede hacerlo → permitido.
- **Invariante 3:** YardManager solo puede gestionar permisos de yards donde es manager. Tests: YardManager de yard A intenta otorgar acceso en yard B → rechazo.
- **Invariante 4:** operaciones sobre `User` (crear/desactivar/cambiar GlobalRole) son exclusivas de Admin global. Tests: YardManager intenta crear usuario → 403 Forbidden.
- **Invariante 5:** AuditLog append-only sin borrado posible. Tests: cualquier intento de `Remove` sobre `AuditLog` lanza `InvalidOperationException`.

**"Done" verificable:**
- Un usuario `Operator` con acceso a yard A no puede acceder a yard B. Admin global accede a ambos.
- Las 5 invariantes pasan tests unitarios y de integración.
- Endpoints rechazan correctamente cuando se viola una invariante con código de error apropiado.

---

##### Sprint 4.5: UI de gestión de usuarios y permisos por yard

**Dependencias:** Sprint 4.

> Sprint nuevo agregado post-auditoría (hallazgo H5). Implementa la UI completa para que `Admin` y `YardManager` gestionen usuarios desde yms-web sin tocar la BD directamente. Sin esta UI, el cliente NO puede operar el sistema (no puede dar de alta personal de patio nuevo, asignar accesos, cambiar roles, etc.).

**Entregables (yms-web — sección Admin):**

**Catálogo de usuarios (Admin global only):**
- Lista paginada con filtros: GlobalRole, estado activo/inactivo, búsqueda por nombre/email.
- Botón "+ Nuevo usuario" (modal):
  - Email, nombre completo, GlobalRole.
  - Contraseña inicial autogenerada (forzar cambio en primer login).
  - Confirmación destructiva al crear con `GlobalRole = Admin`.
- Detalle de usuario:
  - Información general editable (nombre, email).
  - Cambio de `GlobalRole` (con confirmación destructiva si promueve a Admin).
  - Activar/Desactivar usuario (con razón obligatoria).
  - Lista de yards a los que tiene acceso con su rol en cada uno.
  - Botón "Reset password" (genera contraseña nueva + email).
  - Botón "Forzar logout de todos los dispositivos" (revoca todos los `RefreshToken`).
  - Bitácora de acciones del usuario (linkea a Sprint 18.5).

**Gestión de permisos por yard (Admin + YardManager del yard):**
- Vista "Usuarios de este yard" en la sección del yard:
  - Lista de usuarios con `UserYardAccess` activa.
  - Botón "+ Otorgar acceso" (modal):
    - Autocomplete de email (busca usuarios existentes).
    - Selector de YardRole (YardManager / Operator / Viewer).
    - Razón opcional.
  - Por cada usuario en la lista:
    - Cambiar rol (con razón obligatoria).
    - Revocar acceso (con razón obligatoria).
- Modal específico de "Cambio de rol" muestra warning si afectaría las invariantes (ej. "Eres el único YardManager activo de este yard. Esta acción se bloqueará. Pide al Admin global que asigne otro YardManager primero.").

**Endpoints adicionales (backend):**

```csharp
// Sprint 4 ya implementó los comandos básicos (Grant/Revoke/ChangeRole).
// Sprint 4.5 agrega los endpoints de soporte para la UI:

POST   /api/v1/users                                  // Admin only
PATCH  /api/v1/users/{id}                              // Admin only
PATCH  /api/v1/users/{id}/role                         // Admin only
PATCH  /api/v1/users/{id}/active                       // Admin only
POST   /api/v1/users/{id}/reset-password               // Admin only
POST   /api/v1/users/{id}/force-logout                 // Admin only
GET    /api/v1/users                                   // Admin: todos; otros: solo de sus yards
GET    /api/v1/users/{id}                              // según permisos
GET    /api/v1/yards/{yardId}/users                    // YardManager+ del yard
```

**Validaciones reforzadas (sección 14.4.8.1 invariantes):**
- POST `/api/v1/users` con `GlobalRole = Admin`: requiere campo de confirmación adicional.
- PATCH role: aplica las 5 invariantes de negocio (auto-degradación, cross-yard, etc.).
- Reset password: bloquea si el usuario afectado es el único Admin global activo.

**"Done" verificable:**
- Admin puede crear usuario nuevo desde yms-web sin tocar BD.
- Admin puede dar de baja un usuario y este pierde acceso inmediatamente.
- YardManager puede otorgar acceso de Operator a un usuario para su yard sin pasar por Admin.
- Modal de cambio de rol muestra warning visible cuando afectaría invariantes (no solo error 400).
- Auditoría refleja todas las operaciones con usuario actor + razón.

---

##### Sprint 5: API base de Yard, Zona, Trailer

**Dependencias:** Sprint 4.5.

> Sprint actualizado post-auditoría (hallazgo H11): clarifica los permisos por entidad para evitar ambigüedad con la matriz de roles.

**Entregables:**
- CRUD de Yard:
  - **Crear / Eliminar:** Admin global only.
  - **Editar metadata (nombre, código):** Admin only.
  - **Ver:** según `UserYardAccess` (Viewer+ del yard).
- CRUD de Trailer:
  - **Crear / Editar / Eliminar trailer del catálogo (propio):** Admin only.
  - **Registrar trailer visitante en campo:** Operator+ del yard (Sprint 11.5 cubre el flujo completo).
  - **Ver:** según `UserYardAccess`.
  - **Desactivar trailer (baja por destrucción/venta):** Admin only, con razón obligatoria.
- Listado de Zonas y zonas del yard activo (sin edición; layout se carga vía seeder; edición visual viene en Sprint 23-26): Viewer+.
- Tests de integración por endpoint con cada combinación de rol.

**"Done" verificable:**
- Postman puede crear yards (como Admin) y verificar 403 con otros roles.
- Operator NO puede crear trailers desde el endpoint de catálogo (debe usar el flujo de visitante de Sprint 11.5).
- Admin puede dar de baja un trailer con razón documentada y auditada.
- Trailers desactivados no aparecen en listados activos pero sí en histórico.

---

##### Sprint 6: Frontend bootstrap

**Dependencias:** Sprint 5.
**Entregables:**
- App `yms-web` corriendo (Angular standalone).
- App `yms-mobile` corriendo (Angular + PWA basics).
- Login funcional (consume API del Sprint 3).
- Routing con auth guards.
- Layout shell con header, sidebar, theme básico (Tailwind).
- libs/data-access/auth.

**"Done" verificable:** un usuario puede entrar a la web, hacer login, y ver una pantalla de "Bienvenido [usuario]".

---

##### Sprint 7: Tablero estático del yard (sin asignaciones)

**Dependencias:** Sprint 6.

**Entregables:**

- Componente de tablero SVG con todos las zonas del layout activo.
- Polígonos de zonas dibujados con colores diferenciados.
- Zonas como polígonos clickeables con su `Code`.
- Click en zona muestra panel lateral con detalles.
- Query Q1 implementada (sección 14.7.1).
- **Prueba de carga temprana del tablero** (post-auditoría con datos reales del patio piloto):
  - Generar layout de prueba con 700 zonas distribuidos en 6 zonas.
  - Medir tiempo de render inicial (P95) y FPS al hacer pan/zoom.
  - **Criterio bloqueante:** render inicial <500ms, FPS >30 en pan/zoom.
  - **Si NO cumple:** pre-evaluación para migrar a Canvas/WebGL antes de continuar (decisión que hoy se contempla solo si el patio supera 1,000 zonas, pero el patio piloto está cerca del threshold).
  - Resultados documentados como ADR (Architecture Decision Record).

**"Done" verificable:**

- Entrar a la app, seleccionar yard demo, ver el patio con sus zonas y zonas.
- Click en zona muestra detalles.
- Tablero con 700 zonas renderiza en <500ms y permite pan/zoom fluido (>30 FPS).

**Riesgos:**

- **Performance del tablero con ~10-20 zonas** (capacidad real del patio piloto). **Mitigación principal:** prueba de carga temprana descrita arriba. Si no cumple, decisión documentada de cambiar tecnología de render antes de invertir más en SVG.

> **Por qué se introduce esta prueba temprano:** el tablero SVG renderiza ~10-20 zonas como polígonos con contadores agregados de trailers por zona (no slots individuales). El volumen es trivial; la prueba de carga garantiza que la interactividad y los redibujos en tiempo real respondan dentro del presupuesto incluso con eventos SignalR concurrentes.

---

##### Sprint 8: Layout versionado (backend completo, sin UI editor)

**Dependencias:** Sprint 7.
**Entregables (sección 14.5 backend):**
- `LayoutVersion`, `Zone.LogicalZoneId`, `Zone.LogicalZoneId` con SCD2.
- `PublishLayoutVersionCommand` con validación.
- Endpoint `POST /api/v1/yards/{id}/layout-versions` que recibe JSON.
- `LayoutSnapshot` antes/después de cada publish.
- Queries Q3 (geofencing) y Q6 (zona histórica) implementadas.

**"Done" verificable:** se puede publicar una nueva versión vía POST de JSON. La versión anterior queda archivada con `EffectiveTo`. Los `MovementEvent`s viejos siguen funcionando con sus `LayoutVersionId` originales.

**Lo que NO entra:** editor visual UI. Eso es Fase 3.

---

##### Sprint 9: Hito 1 — Validación de cimientos

**Dependencias:** Sprints 1-8.
**Entregables:**
- Tests E2E de los flujos básicos (login → ver tablero → CRUD trailers).
- Documentación operativa actualizada (deployment, configuración, troubleshooting).
- Performance baseline establecido (cuánto tarda hoy cada operación clave).
- Reunión de revisión con cliente: demo del estado actual.
- **UX testing inicial (auditoría H13):** 1 día con 1-2 personas del cliente probando el tablero del yard. Aún sin móvil ni operación real, solo validar que la información se entiende visualmente. Feedback documentado.

**"Done" verificable:** se puede mostrar al cliente: "esto es lo que tenemos hasta ahora, ¿vamos por buen camino?". Feedback recogido y categorizado (bloqueante / mejora / nice-to-have).

**Validación de plan:**
- ¿Llegamos al sprint 9 a tiempo?
- ¿La calidad es la esperada?
- ¿Hay deuda técnica acumulada que requiere refactor antes de continuar?

> **Si llegamos al sprint 11 en lugar del 9** (retraso de 4 semanas en una fase de 18): es señal de alerta. Reevaluar alcance de Fase 2 antes de seguir.

---

#### 14.8.4. Fase 2 — Operación (Sprints 10-22, ~6 meses)

> **Objetivo:** los flujos operativos críticos funcionan. Al final, un integrante del personal de patio puede registrar entrada en zonas con QR, los GPS de Samsara automatizan eventos, las anomalías se detectan y notifican.

##### Sprint 10: Asignación manual de zona a trailer

**Dependencias:** Sprint 9.
**Entregables:**
- `RegisterEntryCommand` con validación (zona disponible, trailer sin asignación activa).
- `Assignment` entity con estados Confirmed/Released/ForceClosed (sin Pending — pre-asignación es post-MVP, ver sección 15.5).
- Endpoint `POST /api/v1/yards/{id}/assignments`.
- UI en yms-web: click en zona disponible → modal "Asignar trailer" → seleccionar trailer → confirmar.
- Tests de integración para casos felices y errores 409.

**"Done" verificable:** personal de patio puede asignar trailer ABC-1234 a la zona Z3, ve el cambio en el tablero, no puede registrar en zona ya ocupado.

---

##### Sprint 11: Asignación con QR — flujo canónico (F1)

**Dependencias:** Sprint 10.

> Reescrito tras la auditoría funcional + validación con cliente. Implementa el flujo canónico de F1 con dos puntos de entrada (desde tarea pendiente + desde FAB) y **dos métodos de identificación de la zona** (QR preferido + ID textual con autocomplete como fallback).

**Entregables:**

**Backend:**
- Generación de QR codes únicos por zona al crearse el layout.
  - Token incluye `zoneId`, `yardId`, expiración 24h, firma HMAC con secreto del yard.
  - QR contiene URL absoluta tipo `https://<host>/scan?token=<token>` para evitar colisiones con apps de terceros.
- `RegisterEntryCommand` con campos completos (sección 14.3.19):
  ```csharp
  public sealed record RegisterEntryCommand(
      Guid TrailerId,
      Guid ZoneId,
      AssignmentSource Source,         // QrScan | ManualId | WebClick | LegacyManual
      string? QrToken,
      string IdempotencyKey
  );
  ```
- Endpoint `POST /api/v1/assignments` que valida QR token si `Source == QrScan`.
- Para `Source == ManualId`: validación estricta de permiso del usuario sobre el yard de la zona (sin QrToken pero con check de yard).
- Endpoint adicional para web: misma firma pero `Source == WebClick`.
- Endpoint de búsqueda de zonas: `GET /api/v1/yards/{yardId}/zones/search?q=<texto>` con autocomplete por código de la zona.

**Frontend (yms-mobile):**
- **Punto de entrada A** (desde home): tap en tarea pendiente → modal asignación → **dos opciones: [Escanear QR] o [Buscar por ID]** → confirmación.
- **Punto de entrada B** (desde FAB): tap FAB → bottom sheet "Registrar entrada en zona" → identificar trailer (autocomplete + lista de recientes) → **dos opciones: [Escanear QR] o [Buscar por ID]** → confirmación.
- `QrScannerComponent` con `getUserMedia` y librería `@zxing/browser`.
- `ZoneSearchComponent` (nuevo): campo de búsqueda con autocomplete que consulta `GET /api/v1/yards/{yardId}/zones/search?q=` con debounce de 300ms. Muestra coincidencias filtradas por código de zona (ej. tipear "S07" muestra "Z3", "Z4-S07", etc.).
- Feedback visual cuando QR escaneado válido (vibración háptica + toast).
- Feedback visual cuando ID seleccionado (highlight verde en el campo).
- Manejo de errores: QR expirado, QR de otro yard, zona ya ocupado, zona inexistente para `ManualId`.

**Frontend (yms-web):**
- **Punto de entrada C** (variante secundaria): click en zona vacío del tablero SVG → modal asignación → identificar trailer → confirmación. Marcar visualmente como flujo secundario en la UI con tooltip explicativo.

**"Done" verificable:**
- En yms-mobile: `Operator` ve tarea "ABC-1234 detectado" → tap → escanea QR de hoja de salida Z3 → asignación creada en <15 segundos. Source registrada: `QrScan`.
- En yms-mobile: `Operator` ve tarea "ABC-1234 detectado" → tap → toca [Buscar por ID] → tipea "Z3" → autocomplete sugiere → selecciona → asignación creada en <20 segundos. Source registrada: `ManualId`.
- En yms-mobile: `Operator` toca FAB → busca "XYZ" → encuentra trailer → escanea QR → asignación creada.
- En yms-mobile: `Operator` toca FAB → busca "XYZ" → encuentra trailer → busca zona por ID → asignación creada.
- En yms-web: `Operator` hace click en zona Z3 vacío → busca trailer → confirma. Source registrada: `WebClick`.
- Si trailer tiene GPS y la posición está en una **zona DISTINTA** a la identificada (independientemente de QR o ID), se crea anomalía `GpsZoneMismatch` automáticamente. La validación a nivel de zona exacta NO se realiza por imprecisión inherente del GPS (ver sección 14.9.8).
- Tests unitarios verifican que `ManualId` valida permiso de yard correctamente.

> **Nota de hardware:** este sprint asume que cada zona físico tiene **AND** un QR pegado AND un ID textual visible (pintado/impreso en grande). La instalación física de QR + ID es una actividad de Fase 0 / Sprint 1 que precede a este sprint. Los códigos de zona (ej. `Z3`) se generan en Sprint 8 (layout versionado).

---

##### Sprint 11.5: Registro de trailer en campo (F8)

**Dependencias:** Sprint 11.

> Sprint nuevo agregado tras la auditoría funcional. Cubre el caso de visitantes y trailers sin GPS que llegan al patio sin estar pre-registrados ni detectados por Samsara.

**Entregables:**

**Backend:**
- `RegisterTrailerInPersonCommand`:
  ```csharp
  public sealed record RegisterTrailerInPersonCommand(
      string Number,                   // requerido
      TrailerType Type,                // DryBox | Reefer | Tank | Flatbed | Other
      TrailerOwnership Ownership,      // Visitor | Vendor | Own
      Guid YardId,                     // yard donde se registra
      Guid? PhotoId,                   // foto opcional
      string? Notes
  ) : IRequest<Result<TrailerDto>>;
  ```
- Validador:
  - `Number` no vacío, max 50 caracteres.
  - Si `Number` ya existe en sistema y trailer está activo: warning suave "Existe otro trailer con este número, ¿es el mismo?". El personal de patio puede proceder o cancelar.
  - Foto opcional pero si se sube, se vincula al trailer creado.
- `Trailer` se crea con `SamsaraDeviceId = null`, `IsManuallyRegistered = true`, `Status = InYard`, `CurrentYardId = req.YardId`.
- Audit log con foto si se adjuntó.

**Frontend (yms-mobile):**
- Acción accesible desde:
  - FAB "+ Acciones" → "Registrar trailer nuevo".
  - Bottom sheet de asignación → opción "+ Trailer nuevo" (cuando no encuentra el trailer en autocomplete).
- Formulario con:
  - Campo número (validación on-blur contra duplicados).
  - Selector de tipo (radio buttons o select).
  - Selector de ownership (radio buttons).
  - Botón "📷 Adjuntar foto" (opcional, usa `PhotoCaptureService`).
  - Campo notas opcional.
  - Botón principal "Registrar y registrar entrada en zona" (lleva al flujo de asignación con este trailer ya seleccionado).
  - Botón secundario "Solo registrar" (vuelve al home, trailer queda disponible para asignar después).

**Frontend (yms-web):**
- Misma funcionalidad accesible desde "Trailers" → "Nuevo".

**"Done" verificable:**
- `Operator` en yms-mobile registra trailer "VIS-001" tipo DryBox como Visitor con foto.
- Trailer aparece en el yard como sin zona asignado.
- Tras tocar "Solo registrar", aparece en home como tarea pendiente.
- Al intentar registrar otro "VIS-001" (mismo número), warning aparece pero no bloquea.

---

##### Sprint 12: Registro de salida (cierre de asignaciones) (con razones y captura)

**Dependencias:** Sprint 11.

**Entregables:**

**Backend:**
- `RegisterExitCommand` con campos completos:
  ```csharp
  public sealed record RegisterExitCommand(
      Guid AssignmentId,
      ReleaseReason Reason,            // requerida
      string? Notes,                   // texto libre opcional
      Guid? PhotoId,                   // referencia a foto subida (solo si Reason == Damaged)
      Guid? MoveToZoneId               // requerido si Reason == InternalMove
  ) : IRequest<Result>;

  public enum ReleaseReason
  {
      NormalDeparture = 1,    // Trailer salió en ruta normal
      InternalMove = 2,       // Movimiento a otro zona dentro del yard
      ForceClosed = 3,      // Cierre forzado (corregir error de asignación)
      Damaged = 4             // Trailer con daños reportados
  }
  ```
- Validador: si `Reason == Damaged`, **opcionalmente** se puede adjuntar `PhotoId`. Si `Reason == InternalMove`, `MoveToZoneId` es obligatorio.
- Si `Reason == Damaged`: se crea automáticamente una `Anomaly` con `Type = TrailerDamage` para revisión.
- Audit log de liberaciones con `Reason`.
- SignalR: notifica el registro de salida a otros usuarios.

**Frontend (yms-mobile + yms-web):**
- Modal de salida con:
  - Selector de razón (radio buttons o dropdown).
  - Campo de texto libre opcional.
  - Si "Trailer dañado" seleccionado: botón "📷 Adjuntar foto" usando `PhotoCaptureService` (sección 14.3.24).
  - Si "Movimiento interno" seleccionado: selector del nueva zona (con escaneo QR opcional en móvil).
- Confirmación con resumen antes de ejecutar.

**"Done" verificable:**
- Dos navegadores abiertos, uno libera con razón "Salida normal", el otro ve el cambio en tiempo real.
- Salida con daño con foto: la `Anomaly` se crea automáticamente y aparece en dashboard.
- Movimiento interno: la zona anterior queda libre, el nuevo se asigna al mismo trailer sin re-escaneo de QR del trailer.

---

##### Sprint 13: SignalR completo + notificaciones operativas (F9)

**Dependencias:** Sprint 12.

> **Nota post-validación operativa:** la pregunta 4.2 reveló que la **comunicación actual del cliente es por radio** (frecuencia compartida). Esto **revaloriza este sprint** significativamente. Las notificaciones in-app del sistema NO sustituyen al radio, pero **resuelven 3 limitaciones operativas** del radio que el cliente no puede solucionar:
>
> 1. **Persistencia:** el radio es transitorio (si no escuchas, perdiste). Las notificaciones del sistema persisten hasta atender.
> 2. **Dirigidas:** el radio es 1-a-todos saturando a personal no involucrado. El sistema permite notificar al personal de patio específico afectado.
> 3. **Trazabilidad:** el radio no deja registro. El sistema mantiene histórico verificable de cada notificación.
>
> En venta y capacitación, este sprint puede demostrarse con valor concreto: "antes esto se gritaba por radio y se perdía; ahora queda en el sistema y el personal de patio correcto lo ve cuando puede".

**Entregables:**

**Backend:**
- `YardHub` con grupos por yard activo (sección 14.4.7) — implementación post-auditoría técnica con `SubscribeToYard()`.
- Grupos personales: `user:{userId}` para notificaciones cross-yard al usuario específico.
- Eventos por yard: `EntryRegistered`, `ZoneConfirmed`, `ExitRegistered`, `TrailerEntered`, `TrailerLeft`.
- Eventos por usuario (notificaciones operativas dirigidas, F9):
  - `YourAssignmentForceClosed`: tu asignación fue liberada por un manager.
  - `YourAssignmentForceReassigned`: tu trailer fue reasignado a otro zona.
  - `HighSeverityAnomalyOnYourTrailer`: anomalía High en un trailer que tú asignaste.
  - `YourYardShiftChange`: cambio de turno relevante (configurable por yard).

**Frontend (Angular, ambas apps):**
- Cliente con `@microsoft/signalr` y reconexión automática.
- `RealtimeService` con `setActiveYard()` (sección 14.3.22).
- Indicador de "conexión en vivo" en header.
- Tres tipos de notificaciones operativas:
  - **Banner persistente** en header: estado de sync (online/offline/pendientes/conflictos).
  - **Toast efímero** (3-5 segundos): confirmaciones operativas exitosas.
  - **Centro de notificaciones** (icono campana con badge en header):
    - Eventos críticos no leídos (anomalías High, asignaciones liberadas).
    - Persistencia local en IndexedDB.
    - Tap abre detalle del evento o lleva a la pantalla relevante.

**Política de qué notificar:**

| Tipo de evento | Banner | Toast | Centro de notif | Notificación push (futuro) |
|---|---|---|---|---|
| Sync offline / pendientes | ✅ | ❌ | ❌ | ❌ |
| Asignación creada exitosamente (mi acción) | ❌ | ✅ | ❌ | ❌ |
| Asignación liberada por manager | ❌ | ❌ | ✅ | Post-MVP |
| Asignación reasignada por manager | ❌ | ❌ | ✅ | Post-MVP |
| Anomalía High en mi trailer | ❌ | ❌ | ✅ | Post-MVP |
| Cambio de turno relevante | ❌ | ❌ | ✅ | Post-MVP |
| Otro personal de patio que asignó en mi yard | ❌ | ❌ | ❌ | ❌ (no notificar) |

**"Done" verificable:**
- Dos miembros del personal de patio en mismo yard ven cambios sincronizados en <2s.
- Si un integrante del personal de patio se desconecta y reconecta, recupera estado correcto.
- `YardManager` fuerza el cierre de la asignación creada por `Operator` Juan; Juan recibe notificación en centro de notificaciones.
- `Operator` Juan asigna trailer ABC-1234; el `YardManager` ve toast "ABC-1234 asignado a Z3" pero NO notificación persistente (el `YardManager` no estaba esperando esa acción).

---

##### Sprint 14: Worker Samsara — webhook receiver

**Dependencias:** Sprint 13.
**Entregables (sección 14.9 parcial):**
- Endpoint `POST /api/integrations/samsara/webhook` con validación HMAC.
- `SamsaraIngestionQueue` entidad y storage.
- Deduplicación con cache + UNIQUE en BD.
- Mock de Samsara para testing local (script que envía webhooks simulados).

**"Done" verificable:** mock envía 100 eventos GPS, todos quedan en queue sin duplicados.

---

##### Sprint 14.5: Sync de catálogo de trailers con Samsara (post-validación)

**Dependencias:** Sprint 14.

> Sprint nuevo agregado tras validación operativa con cliente. Cubre el vacío detectado de "¿cómo se popula la tabla `Trailer` con sus `SamsaraDeviceId`?". Implementa la estrategia híbrida de la sección 14.9.17.5.

**Entregables:**

**Backend:**
- `ISamsaraVehiclesClient` — cliente HTTP para consumir endpoint `GET /fleet/vehicles` de Samsara con paginación.
- `SamsaraTrailerInitialSyncService` — sync masivo inicial con filtros configurables.
- `SamsaraTrailerDailySyncJob` — Hangfire job nocturno (3am) para detectar nuevos/renombrados/desaparecidos.
- Auto-discovery de trailers desconocidos en pipeline de procesamiento (sección 14.9.17.5).
- Configuración de filtros `TrailerFilters` (vehicle types, tags, name patterns) editable desde yms-web.
- Eventos de dominio:
  - `TrailerDiscoveredFromSamsaraEvent` — sync detectó trailer nuevo.
  - `TrailerMissingFromSamsaraEvent` — sync detectó que trailer ya no está en Samsara.
  - `TrailerAutoDiscoveredEvent` — pipeline procesó evento de trailer desconocido y lo creó.

**Frontend (yms-web admin):**
- Vista "Catálogo de trailers" con:
  - Lista paginada de trailers con filtros (Active/Inactive, con/sin Samsara, ownership).
  - Detalle del trailer con campos editables (`Type`, `Ownership`, `Notes`, `IsActive`).
  - Indicador visual de origen del trailer (auto-creado vs editado manualmente).
- Vista "Notificaciones de catálogo":
  - Lista de eventos pendientes de revisión (trailers nuevos, desaparecidos, auto-creados).
  - Acción de "Confirmar revisión" que limpia la notificación.
- Vista "Configuración de Samsara":
  - Editor de `TrailerFilters` (vehicle types, tags incluidos/excluidos, name patterns).
  - Botón "Ejecutar sync ahora" para forzar sync manual.
  - Estado del último sync (timestamp, contadores).

**Testing:**
- Test unitario: filtros distinguen trailers de tractores correctamente.
- Test de integración: sync masivo con 500 vehículos mock procesa en <30s.
- Test E2E: agregar trailer nuevo en mock Samsara → next sync diario lo detecta y crea en YMS.
- Test E2E: enviar evento GPS de DeviceId desconocido → auto-discovery crea trailer + notifica.

**"Done" verificable:**
- Sync inicial con mock de 500 vehículos importa correctamente, aplicando filtros configurados.
- Job diario detecta cambios: trailer nuevo aparece, trailer existente cambia nombre, trailer desaparece.
- Evento GPS de trailer desconocido auto-crea entry y dispara notificación al Admin.
- Admin puede editar `Type` y `Ownership`; sync diario NO sobrescribe estos valores.
- Cambio de `Number` en Samsara → sync siguiente actualiza en YMS con audit log.

> **Nota operativa:** este sprint ejecuta el sync inicial usando datos del cliente real (Samsara de Hg Transportaciones). Coordinar con TI del cliente para acceso administrativo y con personal interno que conoce los criterios de filtrado de trailers.

---

##### Sprint 15: Worker Samsara — pipeline de procesamiento

**Dependencias:** Sprint 14.
**Entregables (sección 14.9):**
- `SamsaraEventPipeline` con detección de transiciones.
- Generación de `MovementEvent` para EnteredYard/LeftYard/MovedToZone (a nivel de zona, NO de zona — ver sección 14.9.8 para justificación). Los eventos `EntryRegistered` y `ExitRegistered` se generan en Sprints 10-11 cuando el personal de patio confirma asignaciones humanamente.
- Heartbeats actualizan solo `LastKnownPosition` (no generan MovementEvent).
- `SamsaraIngestionWorker` (BackgroundService) procesando la queue.
- Backoff exponencial con dead-letter después de 5 reintentos.

**"Done" verificable:** mock envía evento de "trailer entró al yard", aparece en `MovementEvent`, `Trailer.CurrentYardId` se actualiza, SignalR notifica al tablero.

---

##### Sprint 16: Worker Samsara — polling de seguridad

**Dependencias:** Sprint 15.
**Entregables (sección 14.9.4):**
- `SamsaraPollingJob` Hangfire cada 5 min con cursor.
- Cliente HTTP de Samsara con Polly retries.
- Idempotencia entre webhook y polling.
- Métricas OpenTelemetry de ingesta.

**"Done" verificable:** desactivar webhooks por 30 min, el polling reconcilia los eventos perdidos.

---

##### Sprint 17: Geofencing y anomalías (automáticas y manuales con fotos)

**Dependencias:** Sprint 16.

**Entregables:**

**Backend (anomalías automáticas):**
- `GeofenceResolver` con SQL Server spatial — devuelve `(YardId, ZoneId)` sin zoneId (ver sección 14.9.8).
- `AnomalyDetector` con dos detectores:
  - `CheckGpsZoneMismatchAsync`: compara zona del GPS contra zona confirmada por el personal de patio, usando `Zone.GpsToleranceMeters` (calculado automáticamente al publicar layout: `sqrt(area/π) + 15m`).
  - `CheckUnexpectedMovementAsync`: detecta trailers con asignación activa que reportan ≥3 posiciones consecutivas fuera del yard.
- Settings: `samsara.anomaly.unexpectedMovementThreshold` (default 3), `samsara.anomaly.adjacentZoneSeverity` (default Low).
- Override por zona: `gpsToleranceMeters:zone:{zoneId}` (sobreescribe el cálculo automático).
- Cache de tolerancias (10 min TTL).
- Anti-duplicación de anomalías abiertas (una sola por trailer + tipo).

**Backend (anomalías manuales reportadas por personal de patio, F15):**
- `ReportAnomalyCommand`:
  ```csharp
  public sealed record ReportAnomalyCommand(
      Guid YardId,
      Guid? TrailerId,                // opcional: si es sobre un trailer específico
      Guid? ZoneId,                   // opcional: si es sobre una zona específico
      AnomalyType Type,               // TrailerDamage | ZoneIssue | OperationalIssue | Other
      AnomalySeverity Severity,
      string Description,             // requerida
      List<Guid> PhotoIds             // 0-10 fotos opcionales
  ) : IRequest<Result<AnomalyDto>>;
  ```
- Validador: al menos `Description` o `PhotoIds.Any()` debe estar presente.
- Crear `Anomaly` con `Source = ManualReport`, `ReportedByUserId = currentUser`, `Status = Open`.
- Asociar fotos a la anomalía vía tabla `AnomalyPhoto` (many-to-many).

**Frontend (yms-mobile + yms-web):**
- Acción "Reportar anomalía" accesible desde:
  - FAB de yms-mobile → "Reportar anomalía".
  - Detalle del trailer → botón "Reportar anomalía con este trailer".
  - Detalle de la zona → botón "Reportar anomalía con esta zona".
- Formulario de reporte:
  - Selector de tipo (radio buttons).
  - Selector de severidad (Low/Medium/High).
  - Campo descripción multiline (requerida).
  - Botón "📷 Adjuntar foto" (hasta 10 fotos, usa `PhotoCaptureService`).
  - Preview de fotos adjuntadas con opción de eliminar.

**"Done" verificable:**
- **Anomalía automática:** mock simula trailer confirmado en Z3 pero GPS reporta posición a 30m; sistema genera `Anomaly` automática.
- **Anomalía manual:** integrante del personal de patio en yms-mobile reporta "Zona Z3 con poste dañado" tipo `ZoneIssue` severidad `Medium` con 2 fotos. La anomalía aparece en dashboard con las fotos visibles.
- Si GPS reporta a 5m confirmada por el personal de patio, NO genera anomalía (dentro de tolerancia).

---

##### Sprint 18: Dashboard de anomalías con workflow completo (F11)

**Dependencias:** Sprint 17.

**Entregables:**

**Backend:**
- Lista paginada de anomalías abiertas (Q10).
- Estados de Anomalía con transiciones explícitas (F11 de auditoría funcional):
  ```
  Open → InProgress (asigna a usuario)
  Open → Resolved (con razón)
  Open → Dismissed (con razón)
  InProgress → Resolved (con razón)
  InProgress → Dismissed (con razón)
  ```
- Comandos:
  - `StartInvestigatingAnomalyCommand` (asigna `InvestigatingUserId`).
  - `ResolveAnomalyCommand` con razón obligatoria de un enum:
    - `OnSiteVerification` — Personal de patio verificó físicamente.
    - `ZoneCorrected` — Acción correctiva tomada.
    - `FalsePositive` — Datos no concluyentes (GPS impreciso, etc.).
    - `EquipmentFailure` — Problema externo (Samsara, GPS averiado).
    - `Other` — Razón en texto libre.
  - `DismissAnomalyCommand` con razón.
- Audit log de cada cambio de estado.
- Solo `YardManager` puede resolver/descartar; `Operator` puede iniciar investigación.

**Frontend (yms-web principalmente):**
- Lista paginada de anomalías con filtros por severidad, yard, tipo, estado, fecha.
- Detalle de anomalía con timeline de cambios de estado.
- Acciones disponibles según rol y estado actual.
- Notificaciones en tiempo real cuando aparece nueva anomalía (SignalR).

**"Done" verificable:**
- `YardManager` ve dashboard con anomalías filtradas por sus yards.
- Puede iniciar investigación, resolver con razón estructurada, descartar con razón.
- `Operator` puede ver anomalías y reportarlas, pero no resolverlas.
- Audit log refleja todas las transiciones de estado con usuario y timestamp.

---

##### Sprint 18.5: Acciones especiales del YardManager (F5)

**Dependencias:** Sprint 18.

> Sprint nuevo agregado tras la auditoría funcional. Implementa las acciones que distinguen al rol `YardManager` del `Operator`. Sin estas acciones, el rol manager queda sin valor agregado real.

**Entregables:**

**Backend:**
- `ForceRegisterExitCommand` (similar a `RegisterExitCommand` pero con autorización elevada):
  - Solo `YardManager` o `Admin`.
  - `Reason` obligatoria con valores específicos: `OperatorUnavailable`, `WrongAssignment`, `EmergencyOperation`, `AdministrativeCorrection`.
  - Audit log con razón y referencia al usuario del personal de patio original (si lo hubo).
  - Notificación SignalR al personal de patio original (canal `user:{userId}`) que su asignación fue liberada.

- `ReassignWithoutQrCommand`:
  - Solo `YardManager` o `Admin`.
  - Permite mover trailer de una zona a otro sin escaneo físico del QR.
  - Útil para corregir errores rápidamente desde yms-web.
  - Crea `MovementEvent` de tipo `InternalMove` con `Source = ManagerReassignment`.
  - Audit log con razón obligatoria.

- Query: bitácora de operaciones por usuario y rango de fechas:
  ```csharp
  public sealed record OperatorActivityLogQuery(
      Guid UserId,
      Guid YardId,
      DateTime From,
      DateTime To,
      int Page = 1,
      int PageSize = 50
  ) : IRequest<PagedResult<OperatorActivityDto>>;

  public record OperatorActivityDto(
      DateTime Timestamp,
      string Action,             // "RegisterEntry" | "RegisterExit" | "ReportAnomaly" | etc.
      string EntityType,
      Guid EntityId,
      string EntityDisplay,      // ej. "Trailer ABC-1234 → Zona Z3"
      string? Notes
  );
  ```

**Frontend (yms-web principalmente):**
- Sección "Gestión del yard" visible solo para `YardManager`+:
  - Tablero con botón "Forzar cierre" en zonas ocupados.
  - Modal de confirmación destructiva tipo GitHub (sección 14.3.22) requiere tipear código de la zona.
  - Vista "Cambiar zona del trailer" desde detalle del trailer.
- Vista "Bitácora de operaciones":
  - Selector de usuario (lista de usuarios con rol `Operator` en el yard).
  - Filtro de rango de fechas (default: hoy).
  - Tabla con timeline de acciones del personal de patio.
  - Exportación a CSV opcional.

**"Done" verificable:**
- `YardManager` puede forzar cierre con razón obligatoria; `Operator` ve botón deshabilitado.
- `YardManager` reasigna trailer de zona Z3 a Z4-S12 sin escaneo, ambos zonas se actualizan correctamente, `MovementEvent` registra el cambio.
- `YardManager` consulta bitácora del personal de patio "Juan" del día anterior, ve sus 23 asignaciones cronológicamente.

---

##### Sprint 19: Histórico de movimientos por trailer

**Dependencias:** Sprint 18.
**Entregables:**
- Query Q4 (histórico de trailer) implementada.
- Vista en yms-web: detalle de trailer → tab "Histórico" con timeline.
- Paginación con keyset.
- Resolución de zona cross-version (Q6).

**"Done" verificable:** consultar trailer ABC-1234, ver timeline de últimos 30 días con yards, zonas, eventos.

---

##### Sprint 20: Dashboard de KPIs (F6)

**Dependencias:** Sprint 19.

> Reescrito tras la auditoría funcional. Define el dashboard fijo con KPIs principales + links a vistas detalladas separadas (decisión confirmada en F6).

**Entregables:**

**Backend:**
- Query Q11 (ocupación por zona).
- Endpoint `GET /api/v1/yards/{yardId}/dashboard/summary` que retorna en una sola llamada:
  ```csharp
  public record YardDashboardSummaryDto(
      int OccupancyCurrent,           // zonas ocupados
      int OccupancyTotal,             // zonas totales
      decimal OccupancyPercent,       // %
      int OpenAnomaliesHigh,
      int OpenAnomaliesMedium,
      int OpenAnomaliesLow,
      int RotationToday,              // assignments creadas hoy
      int RotationYesterday,          // para comparación
      double AverageStayHours,        // tiempo promedio de estadía
      List<ZoneOccupancyDto> ByZone,
      List<RecentEventDto> RecentEvents  // últimos 10 eventos
  );
  ```
- Cache server-side de 30s para reducir carga BD.
- Refresco automático del cliente cada 30s vía SignalR push (no polling).

**Frontend (yms-web — vista principal del Operator/YardManager al abrir la app):**

Wireframe del dashboard fijo:

```
┌────────────────────────────────────────────────────────┐
│ Dashboard — Yard Norte                  [Hoy ▼] [⟳]   │
├────────────────────────────────────────────────────────┤
│                                                        │
│  Ocupación actual          Anomalías abiertas         │
│  ┌──────────────┐          ┌──────────────┐          │
│  │   78%        │          │  3            │          │
│  │ ▆▆▆▆▆▆▆░░    │          │ 1 alta        │          │
│  │ 156/200      │          │ 2 medias      │          │
│  └──────────────┘          └──────────────┘          │
│  [Ver tablero →]           [Ver anomalías →]          │
│                                                        │
│  Rotación hoy              Tiempo promedio            │
│  ┌──────────────┐          ┌──────────────┐          │
│  │ 47 / 65      │          │ 4.2 hrs      │          │
│  │ ▲ +12% ayer  │          │ ▼ -8% ayer   │          │
│  └──────────────┘          └──────────────┘          │
│  [Ver movimientos →]       [Ver detalle →]           │
│                                                        │
│  Ocupación por zona                                    │
│  Z1 ▆▆▆▆▆▆▆▆░ 89% (40/45)                            │
│  Z2 ▆▆▆▆▆░░░░ 62% (31/50)                            │
│  Z3 ▆▆▆▆▆▆▆░░ 78% (47/60)                            │
│  Z4 ▆▆░░░░░░░ 23% (10/45)                            │
│                                                        │
│  Eventos en vivo (últimos 30 min)                     │
│  10:42  ABC-1234 asignado a Z3     [Ver →]        │
│  10:38  XYZ-9999 anomalía: GPS mismatch [Ver →]       │
│  10:32  DEF-5678 entró al yard          [Ver →]       │
│  ...                                                   │
│  [Ver feed completo →]                                 │
└────────────────────────────────────────────────────────┘
```

**Comportamiento:**
- Cards fijas con KPIs principales arriba.
- Cada card es **clickable** y lleva a la vista detallada correspondiente.
- Feed de eventos en vivo abajo, con SignalR push para nuevos eventos.
- Filtro de período (Hoy, Ayer, Esta semana) en header.
- Botón refresh manual.

**Vistas detalladas separadas (linkeadas desde el dashboard):**
- `[Ver tablero →]` → vista SVG del patio (ya existe desde Sprint 9).
- `[Ver anomalías →]` → lista paginada de anomalías (Sprint 18).
- `[Ver movimientos →]` → histórico de movimientos del día (Sprint 19 ampliado).
- `[Ver feed completo →]` → feed cronológico de todos los eventos.
- `[Modo verificación →]` → vista nueva para inventarios físicos ocasionales (ver sub-sección abajo).

**Modo verificación (post-validación operativa):**

> **Por qué se introduce:** la pregunta 4.5 reveló que el cliente hace **inventarios ocasionales cuando hay duda específica** (ej. "creo que perdí un trailer"). Hoy esto requiere recorrer el patio físicamente sin referencia. El sistema convierte esto en consulta digital + recorrido focalizado.

Vista accesible desde el dashboard que muestra:

- Lista completa de zonas ocupados con sus trailers asignados al momento.
- Filtros por zona (verificar solo zona específica).
- Botón "Generar PDF para impresión" que produce un documento con:
  - Encabezado: yard, fecha, hora, responsable.
  - Tabla por zona: zona, trailer asignado, hora de asignación.
  - Espacio para anotaciones manuales del personal de patio.
  - Casilla "✓ Verificado" / "✗ Discrepancia" por cada zona.
- Botón "Generar Excel" con la misma información para revisión digital.

**Flujo operativo:**
1. Jefe de patio detecta duda (ej. cliente pregunta por trailer).
2. Genera PDF "Modo verificación" filtrado a zona o yard completo.
3. Imprime y entrega al personal de patio para recorrido físico.
4. Personal de patio recorre y marca discrepancias.
5. Jefe de patio captura discrepancias en sistema (libera asignaciones erróneas, crea anomalías para revisión).

**"Done" verificable:**
- `YardManager` abre yms-web, ve el dashboard de su yard como pantalla principal.
- KPIs cargan en <300ms (cache 30s).
- Click en cualquier card lleva a vista detallada correspondiente.
- Feed de eventos en vivo se actualiza solo (SignalR), sin recarga de página.
- Filtro de período (Hoy/Ayer/Semana) recalcula KPIs correctamente.
- `YardManager` genera PDF de modo verificación filtrado a Zona Norte en <5 segundos.

---

##### Sprint 21: Búsqueda y listados (yms-web + yms-mobile)

**Dependencias:** Sprint 20.
**Entregables:**

**Backend:**
- Query Q5 (búsqueda paginada de trailers para listados).
- Endpoint `GET /api/v1/trailers/quick-search?q=...&yardScope=...` optimizado para móvil (no paginado, top 10 resultados con datos esenciales).
- Endpoint para listado paginado de trailers con filtros (web).
- Listado de yards.
- Listado de usuarios y sus accesos por yard (admin).

**yms-web:**
- Listado de trailers con filtros, paginación, ordenamiento.
- Vista detallada del trailer con timeline.

**yms-mobile (nuevo, F7 de auditoría funcional):**
- Tab "Buscar" en bottom navigation siempre accesible (un toque).
- Campo de búsqueda con autocomplete debounced.
- Resultados con: número, estado actual, zona/yard si aplica, último GPS.
- Tap en resultado → detalle del trailer.
- Cache local de últimas 20 búsquedas para uso offline.

**"Done" verificable:**
- En yms-web: se puede buscar "ABC" y ver todos los trailers que contengan "ABC" en su número paginadamente.
- En yms-mobile: tocando tab "Buscar", tipear "ABC" muestra resultados en <300ms con su ubicación actual.

---

##### Sprint 21.5: Modo caseta — vista especializada para personal de vigilancia (post-validación)

**Dependencias:** Sprint 21.

> Sprint nuevo agregado tras validación operativa con cliente. La pregunta 2.4 reveló que existe **caseta de control con PC y monitor + personal de vigilancia permanente** en la puerta P1. Esto abre un caso de uso especializado que el sistema debe atender sin crear un quinto rol formal (se mantienen los 4 roles canónicos de sección 5.0).

**Entregables:**

**Backend:**
- Endpoint `GET /api/v1/yards/{yardId}/gate-view/incoming` — trailers en tránsito hacia el patio detectados por GPS Samsara aproximándose al geofence (últimos 30 minutos).
- Endpoint `GET /api/v1/yards/{yardId}/gate-view/recent-departures` — trailers que cruzaron el geofence saliendo (últimos 60 minutos).
- Endpoint `GET /api/v1/yards/{yardId}/gate-view/recent-arrivals-pending` — trailers que cruzaron entrando pero aún sin asignación de zona.
- Cache server-side de 30s para minimizar carga en BD durante uso continuo de caseta.

**Frontend (yms-web — Modo caseta):**

Vista nueva accesible desde menú lateral para usuarios con rol `Operator` o superior, optimizada para uso continuo en monitor:

```
┌─────────────────────────────────────────────────────────┐
│ Yard Norte — Modo Caseta P1                  [Hoy ▼]    │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  Aproximándose (3)                                      │
│  ┌───────────────────────────────────────────────┐     │
│  │ ABC-1234   Distancia: 800m   ETA: ~5 min      │     │
│  │ XYZ-9999   Distancia: 1.2km  ETA: ~8 min      │     │
│  │ DEF-5678   Distancia: 2.1km  ETA: ~12 min     │     │
│  └───────────────────────────────────────────────┘     │
│                                                         │
│  Acaba de entrar (sin asignación) (2)                   │
│  ┌───────────────────────────────────────────────┐     │
│  │ GHI-1111   Entró hace 2 min   [Notificar →]   │     │
│  │ JKL-2222   Entró hace 5 min   [Notificar →]   │     │
│  └───────────────────────────────────────────────┘     │
│                                                         │
│  Acción rápida                                          │
│  ┌───────────────────────────────────────────────┐     │
│  │ [+ Registrar trailer visitante]               │     │
│  └───────────────────────────────────────────────┘     │
│                                                         │
│  Acaba de salir (5)                                     │
│  ┌───────────────────────────────────────────────┐     │
│  │ MNO-3333   Salió hace 4 min   ✓ Liberado      │     │
│  │ PQR-4444   Salió hace 8 min   ✓ Liberado      │     │
│  │ STU-5555   Salió hace 11 min  ⚠ NO liberado   │     │
│  │ VWX-6666   Salió hace 15 min  ✓ Liberado      │     │
│  │ YZA-7777   Salió hace 19 min  ✓ Liberado      │     │
│  └───────────────────────────────────────────────┘     │
│                                                         │
└─────────────────────────────────────────────────────────┘
```

**Comportamiento:**
- Vista refrescada cada 30s automáticamente (SignalR push de eventos relevantes).
- Sección "Acaba de salir" marca con ⚠ los trailers que cruzaron el geofence saliendo pero su asignación NO fue liberada en sistema (alerta de inconsistencia).
- Botón rápido para registrar trailer visitante (reutiliza flujo de Sprint 11.5 pero con UX simplificado para caseta).
- Botón "Notificar →" envía mensaje al personal de patio del yard que el trailer entró y necesita asignación.
- Tipografía grande, alto contraste para visibilidad desde lejos en monitor de caseta.

**Permisos:**
- Cualquier rol (`Operator`+) puede acceder a Modo caseta.
- Usuario en caseta típicamente tiene rol `Operator` para poder registrar visitantes.

**"Done" verificable:**
- Personal de caseta abre yms-web, va a "Modo caseta", ve trailers aproximándose en tiempo real.
- Cuando un trailer cruza el geofence saliendo sin registro manual de salida, aparece marcado en rojo.
- Personal de caseta registra trailer visitante "VIS-001" desde la PC en menos de 30 segundos.
- Vista refresca sola sin recarga manual.

> **Nota:** este sprint NO crea un rol nuevo. La vista "Modo caseta" es una pantalla más de yms-web accesible para roles `Operator` o superior. Mantenemos los 4 roles canónicos del sistema (Admin, YardManager, Operator, Viewer) sin alterar el modelo de permisos.

---

##### Sprint 22: Hito 2 — Validación operación

**Dependencias:** Sprints 10-21.
**Entregables:**
- Demo end-to-end para el cliente: `Operator` escanea QR, asigna, libera; `YardManager` ve dashboard, anomalía detectada por GPS.
- Tests E2E con Playwright cubriendo todos los flujos críticos.
- Performance baseline actualizado.
- Documentación operativa actualizada.
- **UX testing intensivo en campo (auditoría H13):** 2-3 días con 2-3 miembros reales del personal de patio del cliente probando yms-mobile en condiciones reales del patio:
  - Escaneo de QR con sol directo, polvo, sombra, lluvia.
  - ID textual con autocomplete cuando el QR falla.
  - Registro de entrada, registro de salida, reporte de anomalía con foto.
  - Velocidad de operación real (no en demo). Métrica objetivo: <20 segundos por asignación QR.
  - Feedback documentado en categorías: bloqueante / mejora / nice-to-have.
- **UX testing del jefe de patio:** 1 día con el YardManager operando dashboard, resolviendo anomalías, forzando liberaciones.
- **UX testing del personal de caseta:** 0.5 día con personal de vigilancia operando el Modo Caseta.

**Validación de plan:**
- ¿El cliente está cómodo con la operación cotidiana?
- ¿Hay funcionalidades que faltan que NO estaban en el plan? (señal de mal scoping)
- ¿La deuda técnica acumulada es manejable?
- ¿El UX testing reveló cambios bloqueantes? (si sí, replanear Fase 3 con buffer)

> **Punto de no retorno técnico:** si en este punto el modelo SCD2 o el worker de Samsara muestran problemas estructurales, hay que pararse y refactorizar antes de la Fase 3. Después es más caro.

---

#### 14.8.5. Fase 3 — Avanzado (Sprints 23-32, ~5 meses)

> **Objetivo:** las funcionalidades sofisticadas. Al final, hay editor visual de layout, el personal de patio trabaja offline, y el sistema se integra con TMS/WMS del cliente.

##### Sprint 23: Editor de Zonas — base (Leaflet + drawing)

**Dependencias:** Sprint 22.
**Entregables:**
- `LayoutDraft` entidad con lock pesimista por usuario+yard.
- Endpoints REST: `POST /api/v1/yards/{id}/layout-drafts`, `PUT .../zones`, `DELETE .../zones/{zoneId}`.
- Mapa Leaflet con tiles base, herramientas de polígono (`L.Polygon.editing`).
- Validación geométrica (polígono cerrado, ≥3 vértices, sin auto-intersección, sin solapamiento entre zonas).
- Auto-save cada 30s con `RowVersion` para concurrencia optimista.
- Undo/redo (~5 operaciones) via command pattern.
- Cleanup de drafts stale (>2h sin actividad).

**"Done" verificable:** YardManager dibuja una zona nueva como polígono, mueve sus vértices, aplica undo/redo, cierra el navegador y recupera el draft al reabrir.

---

##### Sprint 24: Versionado y publicación de zonas

**Dependencias:** Sprint 23.
**Entregables:**
- Endpoint `GET .../layout-drafts/{id}/diff` (zonas añadidas, eliminadas, modificadas).
- Pantalla "Comparar con versión activa" con diff visual.
- Modal de publicación con `ChangeNotes` obligatorias.
- Confirmación destructiva (tipear nombre del yard).
- Endpoint `POST .../layout-drafts/{id}/publish` transaccional: crea nueva `LayoutVersion`, archiva la previa, genera `LayoutSnapshot`, dispara evento `LayoutVersionPublished`.
- Re-mapeo de assignments activos a la nueva versión de zona si la zona se renombró/movió.
- Notificación SignalR al yard para refrescar tableros y caches.

**"Done" verificable:** YardManager publica una nueva versión con 3 zonas nuevas; los layouts anteriores quedan archivados con `EffectiveTo`; los clientes web/mobile refrescan automáticamente.

---

##### Sprint 27: Outbox offline — IndexedDB y servicios

**Dependencias:** Sprint 24.
**Entregables (sección 14.11):**
- `OfflineDatabase` con Dexie (4 stores).
- `OutboxService` con `enqueue`, `syncNow`, `dispatchOne`.
- `NetworkStatusService` con detección activa.
- Tests unitarios del OutboxService.

**"Done" verificable:** llamar `outbox.enqueue()` con Chrome DevTools, ver registro en IndexedDB.

---

##### Sprint 28: Outbox offline — integración con flujos

**Dependencias:** Sprint 27.
**Entregables:**
- AssignmentService usa outbox.
- Update optimista en BoardStore.
- Cache local del tablero con TTL 8h.
- Banner persistente de estado de sync.

**"Done" verificable:** integrante del personal de patio asigna zona offline, ve cambio inmediato en UI, al reconectar sincroniza con servidor.

---

##### Sprint 29: Outbox offline — manejo de conflictos

**Dependencias:** Sprint 28.
**Entregables:**
- Detección de respuestas 409 del servidor.
- Página `/conflicts` con cards específicas por tipo.
- `retryConflict` y `discardConflict`.
- Tests E2E con simulación de red intermitente.

**"Done" verificable:** dos miembros del personal de patio asignan misma zona offline, al reconectar uno ve conflicto y resuelve.

---

##### Sprint 30: Integraciones — webhooks salientes

**Dependencias:** Sprint 29.

> **Nota sobre Hg Transportaciones (auditoría H19):** el cliente piloto Hg NO tiene TMS con integraciones disponibles actualmente. Este sprint construye la **capacidad técnica** del sistema, pero para Hg los webhooks salientes quedan **preparados sin destinatario activo** en MVP. Se valida con un mock receiver (webhook.site) durante desarrollo. Cuando Hg adquiera TMS o integre con otro sistema, los webhooks ya estarán listos para usarse.

**Entregables (sección 14.6 parcial):**
- `IntegrationOutbox` con pattern transaccional.
- `WebhookSubscription` y configuración admin.
- `WebhookDispatcherJob` con claim atómico.
- Firma HMAC + retries con backoff.
- 4-5 eventos publicables (assigned, confirmed, released, anomaly).

**"Done" verificable:** configurar webhook a webhook.site, registrar entrada en zona, ver POST firmado en webhook.site.

---

##### Sprint 31: Integraciones — API de entrada (consultas + operaciones manuales)

**Dependencias:** Sprint 30.

> **Nota sobre Hg Transportaciones (auditoría H19):** mismo caso que Sprint 30 — la capacidad técnica se construye pero queda preparada sin consumidor activo en MVP. Para Hg, las pruebas se hacen con TMS simulado vía MockServer.

**Entregables (sección 14.6.3):**
- Auth con secreto compartido (`IntegrationSecretAuthenticationHandler`).
- Mapeo `ExternalIdentity` (vinculación de IDs internos ↔ IDs externos del TMS/WMS).
- Endpoints de consulta:
  - `GET /api/integrations/yards/{yardId}/board` — Estado actual del tablero.
  - `GET /api/integrations/trailers/{externalId}` — Estado del trailer.
  - `GET /api/integrations/trailers/{externalId}/history` — Histórico de movimientos.
- Endpoints de operaciones manuales (caso especial):
  - `POST /api/integrations/assignments` — Crear asignación desde TMS.
  - `DELETE /api/integrations/assignments/{id}` — Liberar desde TMS.
- Rate limiting (default 1000 req/min).
- Tests con TMS simulado vía MockServer.

**"Done" verificable:** TMS simulado consulta estado de yard via REST, respuesta correcta. TMS simulado crea asignación manual (caso especial), aparece en tablero. Asignación creada por TMS dispara webhook saliente a otros subscribers.

> **Nota post-auditoría funcional:** este sprint NO incluye pre-registros (`POST /api/integrations/preregister`). Esa feature se eliminó del MVP; ver sección 15.5 para activación post-MVP.

---

##### Sprint 32: Hito 3 — Validación funcional

**Dependencias:** Sprints 23-31.
**Entregables:**
- Demo completa: editor visual, offline, integraciones.
- Tests E2E de flujos avanzados.
- Validación con cliente: ¿se siente "completo" funcionalmente?
- Lista de cosas a pulir en Fase 4.
- **UX testing del editor visual (auditoría H13):** 1-2 días con el YardManager modificando el layout real del patio Dulces Nombres. Probar las 3 plantillas masivas, edición individual, publicación con diff visual.
- **UX testing del modo offline:** 1 día con personal de patio en condiciones de cobertura intermitente. Validar que el outbox funciona correctamente, que los conflictos se resuelven sin pérdida de datos.

**Validación de plan:**
- ¿Falta alguna funcionalidad core que el cliente espera?
- ¿Algún bug recurrente que requiere refactor?
- ¿UX testing del editor reveló problemas con plantillas masivas que requieran ajuste?

---

#### 14.8.6. Fase 4 — Estabilización (Sprints 33-39, ~3 meses)

> **Objetivo:** dejar el sistema listo para Go-Live. No es "agregar features"; es "consolidar lo que existe para producción".

##### Sprint 33: Auth completa — polish

**Dependencias:** Sprint 32.
**Entregables (sección 14.12 completa):**
- Lockout después de 5 intentos.
- Rate limiting de login/refresh.
- Política de password (NIST SP 800-63B).
- Cambio de password (autoservicio + admin reset).
- Reuse detection en refresh tokens.
- Headers CSP completos.

**"Done" verificable:** después de 5 intentos fallidos, cuenta bloqueada 15 min. Cambiar password revoca todos los refresh tokens.

---

##### Sprint 33.5: Panel de configuración del sistema (Settings UI)

**Dependencias:** Sprint 33.

> Sprint nuevo agregado post-auditoría (hallazgo H6). El sistema tiene decenas de Settings configurables (`samsara.anomaly.unexpectedMovementThreshold`, tolerancias por zona, intervalos de polling, etc.) pero sin UI requeriría tocar la BD directamente. Este sprint cubre la gestión visual.

**Entregables (yms-web — sección Admin):**

**Vista "Configuración del sistema" (Admin only):**
- Lista de Settings agrupados por categoría:
  - `samsara.*` — integración con Samsara (intervalos polling, batch sizes, thresholds).
  - `anomaly.*` — comportamiento de detectores de anomalías.
  - `ui.*` — preferencias visuales del tablero.
  - `email.*` — notificaciones por email (post-MVP).
  - `general.*` — settings globales del sistema.
- Por cada Setting:
  - Key (read-only).
  - Value editable (input según tipo: number, string, boolean, JSON).
  - Description (read-only — explica qué hace el setting).
  - Default (referencia visual).
  - Botón "Reset to default".
  - Última modificación (timestamp + usuario).
- Validación de tipo y rango por Setting (ej. `unexpectedMovementThreshold` debe ser entero ≥ 1 y ≤ 10).

**Vista "Configuración por zona" (Admin + YardManager):**
- Por cada zona del yard, mostrar:
  - `Zone.GpsToleranceMeters` calculado automáticamente.
  - Override actual (si existe Setting `gpsToleranceMeters:zone:{zoneId}`).
  - Botón "Override" (modal con razón obligatoria).
  - Botón "Revert to calculated" si tiene override.

**Confirmaciones destructivas:**
- Cambios en settings críticos (`samsara.*`, `anomaly.*`) requieren confirmación destructiva tipo GitHub.
- Cambios quedan auditados con `Setting.Updated` (action en AuditLog).
- Algunos settings (marcados como "requiere reinicio") muestran warning de que requiere restart del worker.

**Endpoints:**

```csharp
GET    /api/v1/settings                             // Admin only
GET    /api/v1/settings/{key}                        // Admin only
PATCH  /api/v1/settings/{key}                        // Admin only — body: { value, reason }
POST   /api/v1/settings/{key}/reset                 // Admin only — vuelve al default
GET    /api/v1/yards/{yardId}/zones/{zoneId}/gps-tolerance   // YardManager+
PATCH  /api/v1/yards/{yardId}/zones/{zoneId}/gps-tolerance   // YardManager+
```

**"Done" verificable:**
- Admin puede cambiar `samsara.anomaly.unexpectedMovementThreshold` de 3 a 5 sin tocar BD.
- Cambio se aplica sin reiniciar worker (cache de settings invalidada).
- Auditoría refleja el cambio con usuario, valor anterior, valor nuevo, razón.
- YardManager puede sobreescribir `Zone.GpsToleranceMeters` para una zona específica.
- Settings críticos requieren confirmación destructiva.

---

##### Sprint 34: Performance budget y queries optimizadas

**Dependencias:** Sprint 33.
**Entregables (sección 14.7):**
- Tests bloqueantes de performance para Q1-Q12.
- Validación de índices con SET STATISTICS IO ON.
- N+1 detection en CI.
- Optimizaciones específicas de queries lentas detectadas.

**"Done" verificable:** todos los tests de performance pasan con datos realistas (1k trailers, 5k zonas, 100k movements).

---

##### Sprint 35: Observabilidad y métricas

**Dependencias:** Sprint 34.
**Entregables:**
- OpenTelemetry traces, metrics y logs estructurados.
- Dashboard de métricas (cualquier herramienta de monitoring).
- Alertas básicas (sección 14.6.10, 14.9.15).
- Logging policy (qué se loggea, qué se redacta).

**"Done" verificable:** se puede ver gráfico de "anomalías detectadas por hora" y "queue depth de Samsara". Alertas configuradas.

---

##### Sprint 36: DR + buenas prácticas de seguridad (simplificado post-validación)

**Dependencias:** Sprint 35.

> **Nota post-validación operativa:** este sprint se **simplificó** tras la pregunta 6.4 que reveló que el cliente **no tiene restricciones legales/regulatorias significativas**. Sin embargo, mantenemos las **buenas prácticas de seguridad** porque (a) son baratas de implementar bien desde el inicio, (b) el cliente puede activar compliance estricto en el futuro sin re-arquitectura, (c) protegen al cliente y al proveedor.
>
> Lo eliminado del alcance original: endpoints ARCO automatizados (post-MVP en sección 15.4), políticas de retención formalizadas según LFPDPPP estricta, certificaciones formales.

**Entregables (versión simplificada):**

**Backups y DR (mantenido completo — operación 24/7 lo exige):**
- Backups automatizados a NAS interno del cliente (Full diario + Diff cada 6h + TLog cada 15 min).
- Backups con `BACKUP DATABASE ... WITH COPY_ONLY` que NO bloquean operación 24/7.
- Test de restore en staging documentado y validado.
- Plan de DR documentado: RTO <4h, RPO <15min.
- Standby probable en otro servidor on-premise o cloud (a coordinar con TI del cliente).

**Buenas prácticas de seguridad (mantenidas):**
- Cifrado en reposo a nivel SQL Server (TDE) — buena práctica, no compliance.
- Audit log completo de acciones del sistema — útil para auditoría interna del cliente.
- Política de retención decidida por el cliente, no por regulación, configurable vía Settings UI (ADR-034). Defaults: 5 años para `AuditLog` (compliance LFPDPPP), 5 años para fotos de daños (compliance + disputas), 1 año para fotos generales/anomalías informativas.
- Aviso de privacidad básico configurable.

**Eliminado del MVP (movido a sección 15.4):**
- Endpoints ARCO formales (acceso, rectificación, cancelación, oposición automáticos).
- Export de datos personales con formato compliance.
- Anonimización automática de datos antiguos.

**"Done" verificable:**
- Ejercicio de DR: borrar BD en staging, restaurar desde backup, sistema funciona en <4h con datos íntegros.
- Backups corren sin bloquear operación 24/7 (validar con métricas de SQL Server).
- Cifrado TDE activo, verificable con query.
- Audit log captura asignaciones, liberaciones, cambios de layout, gestión de usuarios.

> **Nota:** este sprint pasa de ~1 sprint completo a ~0.6-0.7 sprint efectivo. El tiempo liberado se dedica a buffer para Sprint 37 (testing E2E) o ajustes de imprevistos.

---

##### Sprint 37: Testing E2E exhaustivo y bug fixes

**Dependencias:** Sprint 36.
**Entregables:**
- Suite Playwright completa cubriendo los 8-10 flujos críticos.
- Smoke tests en CI bloqueantes.
- Lista de bugs encontrados con priorización.
- Fix de los críticos (todos antes de Sprint 38).

**"Done" verificable:** suite E2E pasa al 100% en CI. Cero bugs críticos abiertos.

---

##### Sprint 38: Documentación y runbooks

**Dependencias:** Sprint 37.
**Entregables:**
- Manual de operación para el admin del cliente.
- Runbooks de incidentes (sección 14.13.1).
- Documentación API para el equipo del cliente que integra TMS.
- Diagramas de arquitectura actualizados.
- README de proyecto actualizado.

**"Done" verificable:** un integrante del personal de patio del cliente puede leer el manual y arrancar a usar el sistema sin necesitar al desarrollador.

---

##### Sprint 39: Pre-Go-Live y cierre del MVP

**Dependencias:** Sprint 38.
**Entregables:**
- Despliegue en infraestructura de producción del cliente.
- Smoke tests en producción.
- Capacitación al admin del cliente.
- Plan de soporte post-Go-Live (siguiente fase).
- Retrospectiva del proyecto.

**Estrategia de Shadow Mode (auditoría H22):**

> Para reducir el riesgo de Go-Live abrupto, este sprint incluye 1-2 semanas de operación en "Shadow Mode" donde el sistema corre **paralelo** al método anterior (radio + Excel/pizarrón) sin reemplazarlo aún.

```
SEMANA 1 — Shadow mode pasivo (solo observación):
- Sistema en producción, datos reales fluyendo.
- Personal de patio sigue usando radio + Excel como método principal.
- 2-3 miembros del personal de patio designados TAMBIÉN usan el sistema en paralelo.
- Comparar al final del día:
  - Asignaciones registradas en sistema vs Excel.
  - Discrepancias → investigar causa.
  - Tiempo promedio por asignación en cada método.

SEMANA 2 — Shadow mode activo (sistema como autoridad):
- Sistema es la fuente de verdad oficial.
- Excel se mantiene como respaldo / referencia.
- TODOS el personal de patio usan el sistema.
- Equipo de desarrollo presente para resolver problemas en tiempo real.

CRITERIO DE SWITCH definitivo:
- ✅ <2 anomalías falsas/día (después de calibración inicial).
- ✅ Tiempo promedio asignación QR <20 segundos.
- ✅ Sin pérdidas de asignaciones por bugs.
- ✅ Equipo operativo confirma confianza con el sistema.

Si TODOS los criterios se cumplen → Go-Live oficial.
Si alguno falla → extender shadow mode 1 semana adicional.
```

**Plan de soporte post-Go-Live:**
- Soporte ad-hoc del equipo de desarrollo durante las primeras 4 semanas post-Go-Live.
- Monitoreo activo de métricas y alertas.
- Reuniones semanales con cliente las primeras 4 semanas, luego quincenales por 2 meses.

**"Done" verificable:** sistema en producción, accesible al cliente, datos reales fluyendo, shadow mode completado exitosamente. Reunión de cierre de MVP con criterios de éxito documentados.

---

#### 14.8.7. Calendario detallado por mes

> Asumiendo Sprint 1 inicia en **mes 1, semana 1**. Cada sprint = 2 semanas. Considerar 2 semanas de vacaciones acumuladas en el año (no incluidas en cómputo de sprints; alargan calendario calendario, no esfuerzo).

| Mes | Sprints | Hito principal |
|---|---|---|
| 1 | 1, 2 | Setup + modelo de datos |
| 2 | 3, 4 | Auth + autorización por yard |
| 3 | 5, 6 | API base + frontend bootstrap |
| 4 | 7, 8, 9 | **Hito 1: cimientos validados** |
| 5 | 10, 11 | Asignación + QR |
| 6 | 12, 13 | Registro de salida + SignalR |
| 7 | 14, 15 | Webhook + pipeline Samsara |
| 8 | 16, 17 | Polling + anomalías |
| 9 | 18, 19, 20 | Dashboard + histórico + KPIs |
| 10 | 21, 22 | **Hito 2: operación validada** |
| 11 | 23, 24 | Editor visual base + drawing |
| 12 | 25, 26 | Editor zonas + diff/publicación |
| 13 | 27, 28 | Outbox offline base + integración |
| 14 | 29, 30 | Conflictos + webhooks salientes |
| 15 | 31, 32 | API entrada + **Hito 3: funcional validado** |
| 16 | 33, 34 | Auth polish + performance |
| 17 | 35, 36 | Observabilidad + DR/LFPDPPP |
| 18 | 37, 38, 39 | Testing + docs + **Go-Live** |

#### 14.8.8. Análisis de riesgos del plan

##### Riesgos altos (probabilidad × impacto)

| Riesgo | Probabilidad | Impacto | Plan de mitigación |
|---|---|---|---|
| **Burnout del único desarrollador** | Alta | Crítico | Vacaciones reales obligatorias, sin "trabajo de fin de semana", parar si hay señales |
| **Cambio de prioridades del cliente mid-proyecto** | Alta | Alto | Hitos cada 4 sprints, conversaciones explícitas sobre alcance vs tiempo |
| **Bug estructural en SCD2 o particionamiento** | Media | Crítico | Validación con datos reales en Hito 1, no esperar al Hito 3 |
| **Samsara cambia su API** | Baja | Alto | Anti-corruption layer (sección 14.6.7); cliente HTTP aislado |
| **Hardware del cliente no funciona como esperado** | Media | Alto | Pruebas con dispositivos reales en Sprint 11, no en Sprint 39 |
| **Volumen de datos real supera estimaciones** | Media | Medio | Particionamiento desde Sprint 2; performance budget en CI desde Sprint 34 |
| **Ausencia del desarrollador (enfermedad, emergencia)** | Media | Crítico (sin equipo) | Documentación al día, código limpio para que un sustituto pueda continuar |

##### Riesgos medios

| Riesgo | Plan |
|---|---|
| Ajustes de UX múltiples basados en feedback del cliente | Reservar tiempo en Hitos para refinamientos |
| Integración con TMS del cliente más compleja de lo previsto | Sprint 31 dedicado completo; si no alcanza, replantear |
| Performance de spatial queries no escalable | Validación con 10x volumen en Sprint 34 |
| Editor de Zonas con bugs sutiles | Tests E2E desde Sprint 24 |

#### 14.8.9. Criterios de "Done" del MVP global

El MVP se considera **terminado y listo para Go-Live** cuando:

##### Funcionalidad

- [ ] Personal de patio puede registrar entrada en zona a trailer (manual o vía QR).
- [ ] Personal de patio puede confirmar asignación con QR scan.
- [ ] Personal de patio puede liberar asignación.
- [ ] `Operator` puede trabajar offline al menos 8h con sync automático al reconectar.
- [ ] Conflictos offline se resuelven con UI clara.
- [ ] `YardManager` puede ver dashboard con KPIs del yard.
- [ ] `YardManager` puede ver y resolver anomalías, forzar cierres, reasignar sin re-escaneo, consultar bitácora del personal de patio.
- [ ] `Admin` puede gestionar usuarios y permisos por yard.
- [ ] `Admin` puede editar layout visualmente y publicar nueva versión.
- [ ] Sistema ingiere eventos GPS de Samsara automáticamente.
- [ ] Sistema detecta anomalías GPS↔zona con tolerancia configurable.
- [ ] Sistema notifica eventos relevantes al TMS/WMS del cliente vía webhooks.
- [ ] Histórico de cualquier trailer es consultable cross-version.

##### Calidad

- [ ] Cobertura de tests > 70% en proyectos de dominio y aplicación.
- [ ] Suite E2E Playwright pasa al 100% en CI.
- [ ] Tests de performance pasan con thresholds documentados.
- [ ] Cero bugs críticos abiertos.
- [ ] Cero vulnerabilidades de seguridad altas (SAST + DAST).

##### Operación

- [ ] Backups automatizados con test mensual de restore validado.
- [ ] Observabilidad: traces, metrics, logs estructurados con dashboards.
- [ ] Alertas configuradas para incidentes operacionales.
- [ ] Runbooks de DR y de incidentes documentados.

##### Compliance

- [ ] LFPDPPP: aviso de privacidad, derechos ARCO, audit log con retention 5 años.
- [ ] TLS 1.3 obligatorio, TDE en SQL Server.

##### Documentación

- [ ] Manual de operación para admin del cliente.
- [ ] Documentación de API para integraciones.
- [ ] Diagramas de arquitectura actualizados.
- [ ] README del repositorio actualizado.

#### 14.8.10. Lo que queda explícitamente fuera del MVP

> Estas son funcionalidades que **podrían** ser interesantes pero NO entran en el MVP. Documentadas aquí para que no haya ambigüedad.

| Funcionalidad | Razón de exclusión |
|---|---|
| **Editor visual de layout para usuario no-admin** | Solo Admin/YardManager edita |
| **Reservas de zonas con planificación** | Modelo `ShipmentDocument` está en BD pero handlers/UI son post-MVP |
| **Detección de "long dwell time" como anomalía** | Patrón de oportunidad O1; no es crítico para Go-Live |
| **Dashboard predictivo de ocupación** | O3; requiere histórico de 30+ días |
| **Modo gate operations en PWA** | O4; segunda app o módulo separado |
| **Sensores IoT (temperatura, etc.)** | O5; mercado nicho |
| **Multi-idioma (en-US)** | Default es-MX en MVP; en-US después |
| **MFA / SSO empresarial** | Decisión: no en MVP |
| **Email recovery** | Admin resetea passwords |
| **Notificaciones push al móvil** | Solo SignalR en MVP |
| **Reportes ejecutivos en PDF** | Solo dashboards web en MVP |
| **App nativa iOS/Android** | Solo PWA |

#### 14.8.11. Política de cambios al alcance durante la ejecución

Inevitablemente, durante 18 meses van a aparecer pedidos de cambio del cliente. La política propuesta:

##### Cambios menores (sin impacto en calendario)

- Bugs descubiertos: se corrigen en el sprint corriente (max 1-2 días de buffer).
- Refinamientos de UX: se acumulan y se aplican en los hitos.

##### Cambios moderados (1-2 sprints adicionales)

- Conversación explícita con cliente: "esto agrega 2-4 semanas al calendario, ¿está OK?".
- Documentar la decisión por escrito.
- Ajustar fecha de Go-Live esperada.

##### Cambios mayores (más de 2 sprints)

- Replanteamiento del alcance del MVP.
- Conversación: "podemos sacar X y meter Y, o agregar 6 semanas al final".
- Decisión documentada.

> **Lo que NO hacer:** aceptar cambios sin ajustar calendario. Es la receta para Go-Live tardío con sistema a medio terminar.

#### 14.8.12. Métricas de progreso recomendadas

Cada sprint termina con un retrospectiva ligera de 30 min donde se mide:

| Métrica | Target |
|---|---|
| Sprints terminados a tiempo | > 80% |
| Hitos terminados a tiempo | 100% (si fallan, alarma roja) |
| Bugs introducidos por sprint | < 3 críticos |
| Deuda técnica acumulada (líneas TODO + FIXME) | Tendencia decreciente o estable |
| Cobertura de tests | > 70% al final del MVP |
| Velocidad relativa (story points completados / planeados) | Tendencia estable |

#### 14.8.13. Decisiones arquitectónicas registradas

| # | Decisión | Razón | Trade-off aceptado |
|---|---|---|---|
| 1 | 18 meses calendario para 1 dev fullstack con alcance completo | Honestidad: las matemáticas no mienten, el alcance es real | Compromiso largo, riesgo de burnout, riesgo de mercado cambiante |
| 2 | 4 fases con hitos cada ~9 sprints | Permite validar progreso real vs plan a tiempo de corregir | Si los hitos se relajan, el plan se vuelve aspiracional |
| 3 | Buffer del 15% incluido en estimaciones | Realidad de un solo dev; lo invisible (deuda técnica, refactors, imprevistos) | Calendario más largo en papel; honesto en práctica |
| 4 | Estimación en sprints (no horas) | La precisión por hora es ficción para tareas complejas | Menos detalle granular |
| 5 | Hito 2 como "punto de no retorno técnico" | Refactorizar SCD2 o Samsara después de Hito 2 cuesta el doble | Presión para validar profundamente en Hito 2 |
| 6 | Funcionalidades fuera del MVP documentadas explícitamente | Evita scope creep silencioso | Cliente puede sentir frustración si pide algo "obvio" excluido; mitigado con conversación temprana |
| 7 | Política de cambios formalizada | Cambios sin negociación → Go-Live tardío y/o sistema incompleto | Requiere disciplina del desarrollador para no aceptar todo |

#### 14.8.14. Resumen ejecutivo del plan

| Aspecto | Valor |
|---|---|
| **Equipo** | 1 desarrollador fullstack |
| **Cadencia** | Sprints de 2 semanas |
| **Alcance** | MVP completo: los 4 pilares + editor visual + offline + integraciones |
| **Sprints totales** | 39 |
| **Calendario** | ~78 semanas = ~18 meses |
| **Hitos de validación** | 4 (Sprint 9, 22, 32, 39) |
| **Riesgo principal** | Burnout del recurso único / cambios de alcance del cliente |
| **Punto de no retorno** | Sprint 22 (validación operación) |
| **Go-Live esperado** | Mes 18 |

> Este plan es **honesto**, no aspiracional. Si en Sprint 9 vas atrasado, el plan se ajusta. Si en Sprint 22 hay un bug estructural, se refactoriza antes de continuar. La métrica de éxito no es "llegar al Sprint 41", es "tener un sistema operativo que sirva al cliente y el desarrollador no esté quemado".

### ✅ 14.9. Worker de ingesta de Samsara

> Esta sección define **cómo el sistema ingiere posiciones GPS desde Samsara y las convierte en `MovementEvent`s del dominio**. Es la pieza que materializa el pilar #3 del producto: ingesta automática de localización.
>
> **Decisiones tomadas (post-revisión arquitectónica):**
> - **Geocerca solo en YMS** (única fuente de verdad). Samsara NO mantiene geocercas del YMS.
> - **Ingesta de posiciones GPS**, no de eventos pre-procesados. El YMS calcula transiciones localmente con SQL Server spatial.
> - **Mecanismo:** híbrido webhooks de location (push primario) + polling cada 5 min de VehicleLocations (red de seguridad).
> - **Filtro espacial en dos pasos:** bounding box rápido + `STContains` preciso para minimizar costo.
> - **Errores:** continuar procesando, marcar evento problemático como `Failed` y reintentar con backoff.
> - **Anomalías:** detectar automáticamente con tolerancia variable **por zona**, calculada al publicar el layout con la fórmula `sqrt(area/π) + 15m`. La validación es a nivel de zona (no zona) por la imprecisión inherente del GPS comercial — ver sección 14.9.8.
> - **Retención:** mantener todos los `MovementEvent` indefinidamente, particionados por mes para mantener performance.

#### 14.9.1. Estrategia de ingesta y arquitectura

> **Decisión arquitectónica clave (post-revisión):** la geocerca del patio existe **solo en el YMS**, no se duplica en Samsara. El YMS recibe el stream de posiciones GPS de cada trailer y calcula localmente si está dentro/fuera del polígono usando SQL Server spatial. Esto evita sincronización dual de geocercas, mantiene al YMS como fuente única de verdad, y simplifica mantenimiento operativo cuando el patio se modifica.

##### Diagrama de arquitectura

```
┌─────────────────────────────────────────────────────────────────────┐
│  Samsara Cloud (telemetría de los GPS instalados)                   │
│  - NO mantiene geocercas del YMS                                     │
│  - Solo expone posiciones GPS de cada trailer                        │
└─────────────────────────────────────────────────────────────────────┘
        │                                          ▲
        │  webhooks (push, latencia <5s)           │  REST polling
        │  VehicleLocations event                  │  /fleet/vehicles/locations
        │  POST /api/integrations/samsara/webhook  │  (cada 5 min, cursor)
        │                                          │
        ▼                                          │
┌─────────────────────────────────────────────────────────────────────┐
│  YMS Backend                                                         │
│                                                                      │
│  ┌──────────────────────────┐    ┌──────────────────────────────┐ │
│  │ SamsaraWebhookController │    │ SamsaraPollingJob (Hangfire) │ │
│  │ - Valida firma HMAC      │    │ - Cursor por device          │ │
│  │ - Deduplica vía cache    │    │ - Cada 5 minutos             │ │
│  └────────────┬─────────────┘    └─────────────┬────────────────┘ │
│               │                                │                    │
│               ▼                                ▼                    │
│  ┌─────────────────────────────────────────────────────────────┐  │
│  │  SamsaraIngestionQueue (tabla SQL)                           │  │
│  │  - Posiciones GPS pendientes de procesar                     │  │
│  │  - Idempotencia por (DeviceId, OccurredAt)                   │  │
│  └────────────────────────┬────────────────────────────────────┘  │
│                           │                                          │
│                           ▼                                          │
│  ┌─────────────────────────────────────────────────────────────┐  │
│  │  SamsaraIngestionWorker (BackgroundService)                  │  │
│  │                                                              │  │
│  │  PASO 1: Filtro rápido por bounding box                      │  │
│  │  ¿Posición está cerca de algún yard?                         │  │
│  │  position.STIntersects(yard.BoundingBox) → microsegundos     │  │
│  │                                                              │  │
│  │  PASO 2: Si pasa filtro, verificación precisa                │  │
│  │  yard.Boundary.STContains(position) → milisegundos           │  │
│  │                                                              │  │
│  │  PASO 3: Comparar con estado anterior del trailer            │  │
│  │  Trailer.IsInsideYard(t-1) vs Trailer.IsInsideYard(t)        │  │
│  │  → Detectar transición Inside/Outside                        │  │
│  │                                                              │  │
│  │  PASO 4: Generar MovementEvent si hubo transición            │  │
│  │  - EnteredYard: Outside → Inside                             │  │
│  │  - LeftYard: Inside → Outside                                │  │
│  │  - MovedToZone: cambio de zona dentro del mismo yard          │  │
│  │  Si solo es heartbeat: actualizar LastKnownPosition          │  │
│  │                                                              │  │
│  │  PASO 5: Detección de anomalías GPS↔zona confirmado          │  │
│  │  PASO 6: Emitir eventos de dominio (outbox)                  │  │
│  └─────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────┘
```

##### Por qué geocerca solo en YMS (decisión clave)

Esta decisión se tomó después de evaluar dos arquitecturas alternativas. La elegida tiene ventajas operativas significativas a largo plazo:

| Aspecto | Geocerca duplicada en Samsara (descartada) | Geocerca solo en YMS (elegida) |
|---|---|---|
| **Fuente de verdad del polígono** | Dual: YMS + Samsara | Única: YMS |
| **Mantenimiento al modificar patio** | Sincronizar ambos sistemas | Solo YMS |
| **Portabilidad de proveedor GPS** | Cambiar proveedor requiere reconfigurar geocercas | Cambiar proveedor solo afecta el ingestor de posiciones |
| **Independencia operativa** | Si Samsara falla geofencing, no llegan eventos | Si Samsara falla geofencing pero envía posiciones, YMS sigue funcionando |
| **Flexibilidad para nuevas zonas** | Cada zona requiere geocerca en Samsara | Agregar polígono al YMS y listo |
| **Volumen procesado por YMS** | Bajo (~90K eventos/día) | Alto (~1.8M posiciones/día) |
| **Carga computacional** | Mínima | Manejable: ~207 pos/seg pico, trivial para SQL Server moderno |
| **Complejidad del ingestor** | Solo validar webhooks pre-procesados | Procesar posiciones + ST_Contains + comparar estado |

**Conclusión de la decisión:** la complejidad adicional del procesamiento es **trivial** comparada con la deuda operativa permanente de mantener geocercas duplicadas. El YMS es la fuente única de verdad del modelo del patio, y el ingestor de Samsara solo consume posiciones GPS.

##### Por qué híbrido webhooks + polling (sigue siendo válido)

| Mecanismo | Fortaleza | Debilidad |
|---|---|---|
| **Webhooks de VehicleLocations (Samsara push)** | Latencia <5s, bajo overhead. | Frágiles: si endpoint cae, Samsara los retira tras N fallos. Posiciones pueden perderse. |
| **Polling REST de /fleet/vehicles/locations** | Confiable: si fallo temporal, simplemente reintenta en próximo ciclo. | Latencia ~5min, más cuota de API consumida. |
| **Híbrido (elegido)** | Webhooks para low-latency + polling como red de seguridad para reconciliar pérdidas. | Más complejidad operativa. Requiere deduplicación robusta. |

##### Performance esperada con filtro espacial en dos pasos

El procesamiento de 1.8M posiciones/día parece intimidante pero es manejable:

- **Paso 1 (bounding box check):** microsegundos por posición. >95% de posiciones se descartan aquí (vehículos lejos del patio, en ruta).
- **Paso 2 (`STContains`):** solo se ejecuta para posiciones que pasaron Paso 1. ~5% del total.
- **Paso 3-6:** solo se ejecuta para transiciones reales detectadas (~5% de las que pasan Paso 2).

**Estimación con índices spatial bien hechos:**
- 1.8M posiciones/día = ~21 pos/seg en promedio.
- En pico (entrada/salida de turno): ~207 pos/seg.
- 95% descartadas en Paso 1 (bounding box) en microsegundos.
- ~10 pos/seg pasan a `STContains` (manejable).
- ~0.5 transiciones reales/seg generan `MovementEvent`.

**Carga total estimada en BD:** equivalente a ~5% de un core de SQL Server moderno. Sin problema.

#### 14.9.2. Configuración de la integración con Samsara

##### Credenciales

Almacenadas en `IntegrationCredential` (sección 8.2) con `TargetSystem = "Samsara"`:

```json
{
  "ApiToken": "samsara_api_token_aqui",
  "WebhookSecret": "secreto_para_firmar_HMAC",
  "BaseUrl": "https://api.samsara.com",
  "WebhookEndpoint": "https://yms-acme.example.com/api/integrations/samsara/webhook",
  "DeviceTagFilter": "yms-tracked"
}
```

> **`DeviceTagFilter`:** etiqueta en Samsara que marca qué dispositivos pertenecen a este sistema (vs flota completa del cliente). Solo se ingieren posiciones de dispositivos con esa tag.

##### `Setting`s globales relevantes

| Key | Default | Significado |
|---|---|---|
| `samsara.polling.intervalSeconds` | 300 | Intervalo del polling de seguridad (5 min). |
| `samsara.polling.batchSize` | 1000 | Posiciones por request al polling. |
| `samsara.webhook.deduplicationCacheMinutes` | 30 | Cuánto tiempo cachear `(DeviceId, OccurredAt)` para detectar duplicados. |
| `samsara.processing.maxRetryAttempts` | 5 | Reintentos antes de dead-letter. |
| `samsara.processing.batchSize` | 100 | Posiciones por iteración del worker. |
| `samsara.anomaly.unexpectedMovementThreshold` | 3 | Posiciones GPS consecutivas fuera del yard (con asignación activa) antes de generar anomalía `UnexpectedMovement`. |
| `samsara.anomaly.adjacentZoneSeverity` | "Low" | Severidad para `GpsZoneMismatch` cuando la zona reportada por GPS es adyacente a la confirmada. |
| `samsara.staleEventThresholdMinutes` | 60 | Posiciones más viejas que esto se descartan al ingerir. |
| `samsara.spatial.bboxBufferMeters` | 100 | Buffer alrededor del bounding box del yard para Paso 1 (filtro rápido). |

> **Eliminado en revisión arquitectónica:** el setting `samsara.anomaly.gpsToleranceMeters` (era 15m global para validar GPS contra zona) ya no aplica porque GPS solo valida contra zona. La tolerancia por zona se calcula automáticamente al publicar el layout (`Zone.GpsToleranceMeters`) con la fórmula `sqrt(area / pi) + 15`. Sobreescribible por zona vía `gpsToleranceMeters:zone:{zoneId}`.

##### `Setting`s por zona (sobreescriben el cálculo automático)

Permiten ajustar tolerancia GPS por zona específica cuando hay condiciones particulares (ej. cobertura GPS degradada cerca de edificios altos):

```
gpsToleranceMeters:zone:{zoneId} = 25.0   (override del cálculo automático)
```

#### 14.9.2.5. Configuración inicial de Samsara (setup pre-Go-Live)

> **Sección agregada post-validación operativa, refinada con decisión arquitectónica de geocerca solo en YMS.** Antes de que el sistema pueda recibir posiciones de Samsara, hay configuración manual que debe realizarse en la cuenta Samsara del cliente. Esta sección documenta el setup inicial que NO es código sino coordinación humana, requerida en Sprint 1 antes de que Sprint 14 pueda probarse.
>
> **Importante:** dado que la geocerca del patio vive **solo en el YMS** (sección 14.9.1), Samsara **NO necesita tener configurado el polígono del patio**. El setup en Samsara se reduce a configurar el webhook de posiciones GPS y validar acceso al API.

##### Pre-requisitos del lado del cliente

Antes de iniciar Sprint 14, el cliente debe proporcionar:

- **Acceso administrativo a Samsara** (validado en pregunta 5.2 de validación operativa: ✅ confirmado para Hg Transportaciones).
- **API Token** con permisos: `Vehicles.Read`, `VehicleLocations.Read`, `Webhooks.Write`, `VehicleStats.Read`.
- **Identificación del personal interno** que conoce Samsara y puede coordinar la configuración.

> **Cambio respecto a versión previa:** los permisos `Geofences.Read` y `Geofences.Write` **ya no son necesarios** porque el YMS no crea ni mantiene geocercas en Samsara.

##### Setup paso a paso

###### Paso 1: Configurar webhook saliente de VehicleLocations en Samsara

Samsara necesita estar configurado para enviar el stream de posiciones GPS al endpoint del YMS. Esto es la única configuración estructural en Samsara.

**Configuración en panel de Samsara:**

| Campo | Valor |
|---|---|
| **URL** | `https://yms-{cliente}.{dominio}/api/integrations/samsara/webhook` |
| **HTTP Method** | POST |
| **Signing Secret** | Generar secreto de 64 chars, guardar en `IntegrationCredential` del YMS |
| **Eventos suscritos** | `VehicleLocations` (stream de posiciones GPS continuo) |
| **Filtros (opcional)** | Solo vehículos con tag configurado en `DeviceTagFilter` para evitar ruido de otros vehículos del cliente que no son del YMS |

**El YMS valida cada webhook con HMAC-SHA256** del signing secret (sección 14.9.3). Si la firma no valida, el webhook se rechaza con 401.

**Lo que NO se hace en Samsara:**
- ❌ Crear geocercas con el polígono del patio.
- ❌ Configurar eventos de tipo `VehicleEnteredGeofence` o `VehicleExitedGeofence`.
- ❌ Mantener mapping entre yards del YMS y geofences de Samsara.

Toda la lógica de geofencing reside en el YMS (sección 14.9.8).

###### Paso 2: Validar configuración end-to-end

Antes de declarar el setup completo:

- Verificar que el API Token funciona con una llamada de prueba: `GET /fleet/vehicles` debe devolver vehículos del cliente.
- Verificar que el webhook está activo: hacer pasar un trailer físico por el patio (con conductor coordinando) y validar que llegan posiciones GPS al endpoint del YMS.
- Verificar que el YMS procesa correctamente: la posición pasa el filtro de bounding box → `STContains` detecta dentro del polígono → genera `MovementEvent` tipo `EnteredYard`.
- Verificar que el dashboard del YardManager muestra el evento en tiempo real (SignalR).

##### Operación continua

Una vez configurado, no se requiere intervención humana en Samsara salvo:

- **Rotación del signing secret** (cada 12 meses por buenas prácticas): coordinar ventana con cliente para actualizar tanto en Samsara como en YMS.
- **Adición de nuevos vehículos al sistema YMS**: aplicar tag de filtrado a los vehículos correspondientes en Samsara para que sus posiciones lleguen al webhook.

> **Beneficio operativo de geocerca solo en YMS:** si el patio se modifica (cambio de polígono, expansión, nueva versión de layout), **NO se requiere ningún cambio en Samsara**. El YMS aplica el nuevo polígono inmediatamente y empieza a usarlo en el procesamiento.

##### Criterios de aceptación del setup inicial

- [ ] API Token configurado en `IntegrationCredential` con permisos correctos.
- [ ] Webhook de `VehicleLocations` configurado en Samsara apuntando al endpoint del YMS.
- [ ] Signing secret almacenado en `IntegrationCredential` cifrado.
- [ ] Tag de filtrado aplicado a vehículos del YMS en Samsara.
- [ ] Prueba end-to-end con trailer real exitosa: posición → filtro espacial → `MovementEvent`.
- [ ] Documentación en gestor de secretos del cliente: API token, signing secret.

#### 14.9.3. Recepción vía webhook

> **Nota post-revisión arquitectónica:** el `EventType` que el webhook recibe ahora es `vehicleLocation` (stream de posiciones GPS). El controller en sí es agnóstico al tipo de evento — solo valida firma, deduplica y encola. El procesamiento del tipo de evento ocurre en el worker (sección 14.9.7). El flujo del controller no cambia; lo que cambia es qué eventos suscribimos en Samsara y cómo el worker los interpreta.

##### Controller

```csharp
[ApiController]
[Route("api/integrations/samsara")]
[AllowAnonymous]
public class SamsaraWebhookController : ControllerBase
{
    private readonly ISamsaraWebhookValidator _validator;
    private readonly IApplicationDbContext _db;
    private readonly IMemoryCache _cache;
    private readonly ILogger<SamsaraWebhookController> _log;

    [HttpPost("webhook")]
    public async Task<IActionResult> ReceiveWebhook(CancellationToken ct)
    {
        // 1. Leer body bruto (necesario para validar firma)
        Request.EnableBuffering();
        using var reader = new StreamReader(Request.Body, Encoding.UTF8, leaveOpen: true);
        var rawBody = await reader.ReadToEndAsync(ct);
        Request.Body.Position = 0;

        // 2. Validar firma HMAC
        var signature = Request.Headers["X-Samsara-Signature"].ToString();
        if (string.IsNullOrEmpty(signature) || !await _validator.ValidateAsync(rawBody, signature, ct))
        {
            _log.LogWarning("Samsara webhook with invalid signature received from {Ip}",
                HttpContext.Connection.RemoteIpAddress);
            return Unauthorized();
        }

        // 3. Parsear payload
        SamsaraWebhookPayload payload;
        try
        {
            payload = JsonSerializer.Deserialize<SamsaraWebhookPayload>(rawBody)!;
        }
        catch (JsonException ex)
        {
            _log.LogError(ex, "Failed to parse Samsara webhook payload");
            return BadRequest(new ProblemDetails { Title = "Invalid payload" });
        }

        // 4. Deduplicación rápida vía MemoryCache
        var dedupKey = $"samsara-event:{payload.EventId}";
        if (_cache.TryGetValue(dedupKey, out _))
        {
            _log.LogDebug("Duplicate Samsara event {EventId} ignored", payload.EventId);
            return Ok(new { status = "duplicate" });
        }
        _cache.Set(dedupKey, true, TimeSpan.FromMinutes(30));

        // 5. Encolar en SamsaraIngestionQueue
        foreach (var ev in payload.Events)
        {
            var queued = SamsaraIngestionQueueEntry.Create(
                deviceId: ev.AssetReference?.SerialNumber ?? ev.AssetId,
                eventType: ev.EventType,
                occurredAt: ev.HappenedAtTime,
                payload: JsonSerializer.Serialize(ev),
                source: SamsaraEventSource.Webhook,
                samsaraEventId: payload.EventId
            );

            // El UNIQUE en (DeviceId, OccurredAt) en BD evita duplicados aún si el cache falla
            try
            {
                _db.SamsaraIngestionQueue.Add(queued);
                await _db.SaveChangesAsync(ct);
            }
            catch (DbUpdateException ex) when (IsUniqueViolation(ex))
            {
                // Ya existe: duplicado verdadero, ignorar
                _log.LogDebug("Samsara event already queued for device {DeviceId} at {OccurredAt}",
                    queued.DeviceId, queued.OccurredAt);
            }
        }

        // 6. Responder rápido (<200ms): el procesamiento real es asíncrono
        return Ok(new { status = "queued", eventCount = payload.Events.Count });
    }
}

public record SamsaraWebhookPayload(string EventId, string EventType, List<SamsaraEvent> Events);

public record SamsaraEvent(
    string AssetId,
    AssetReference? AssetReference,
    string EventType,
    DateTime HappenedAtTime,
    Location? Location,
    Dictionary<string, object>? Data
);

public record AssetReference(string SerialNumber, string Name);

// Para eventos vehicleLocation, Location SIEMPRE está presente (es el stream de posiciones).
// Para otros eventos puede ser null.
public record Location(double Latitude, double Longitude, double? Speed, double? Heading);
```

##### Validador de firma

```csharp
public interface ISamsaraWebhookValidator
{
    Task<bool> ValidateAsync(string rawBody, string signatureHeader, CancellationToken ct);
}

public class SamsaraWebhookValidator : ISamsaraWebhookValidator
{
    private readonly IApplicationDbContext _db;
    private readonly ISecretEncryptor _encryptor;
    private readonly IMemoryCache _cache;

    public async Task<bool> ValidateAsync(string rawBody, string signatureHeader, CancellationToken ct)
    {
        var cacheKey = "samsara-webhook-secret";
        if (!_cache.TryGetValue<string>(cacheKey, out var secret))
        {
            var cred = await _db.IntegrationCredentials
                .FirstOrDefaultAsync(c => c.TargetSystem == "Samsara" && c.IsEnabled, ct);
            if (cred is null) return false;

            var configJson = await _encryptor.DecryptAsync(cred.ConfigCipher, ct);
            var config = JsonSerializer.Deserialize<SamsaraConfig>(configJson)!;
            secret = config.WebhookSecret;
            _cache.Set(cacheKey, secret, TimeSpan.FromMinutes(15));
        }

        // Samsara usa HMAC-SHA256 sobre el body
        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(secret!));
        var computedHash = hmac.ComputeHash(Encoding.UTF8.GetBytes(rawBody));
        var computedHex = Convert.ToHexString(computedHash).ToLowerInvariant();

        // Constant-time comparison
        return CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(computedHex),
            Encoding.UTF8.GetBytes(signatureHeader.ToLowerInvariant()));
    }
}
```

#### 14.9.4. Polling de seguridad

> **Nota post-revisión arquitectónica:** el polling ahora consulta el endpoint `/fleet/vehicles/locations` de Samsara (stream de posiciones GPS) en lugar del endpoint genérico de eventos. Esto es coherente con la decisión de procesar posiciones localmente y calcular transiciones con SQL Server spatial. La estructura del job es muy similar; solo cambia el método del cliente API y el cursor.

```csharp
// src/YMS.Infrastructure/BackgroundJobs/SamsaraPollingJob.cs
public class SamsaraPollingJob
{
    private readonly IApplicationDbContext _db;
    private readonly ISamsaraApiClient _client;
    private readonly ISecretEncryptor _encryptor;
    private readonly ILogger<SamsaraPollingJob> _log;

    /// <summary>
    /// Ejecutado cada 5 minutos por Hangfire RecurringJob.
    /// Consulta el endpoint /fleet/vehicles/locations para obtener
    /// posiciones GPS recientes y encolarlas en SamsaraIngestionQueue.
    /// </summary>
    public async Task ExecuteAsync(CancellationToken ct)
    {
        var cred = await _db.IntegrationCredentials
            .FirstOrDefaultAsync(c => c.TargetSystem == "Samsara" && c.IsEnabled, ct);
        if (cred is null)
        {
            _log.LogInformation("No Samsara credential configured; polling skipped");
            return;
        }

        var config = JsonSerializer.Deserialize<SamsaraConfig>(
            await _encryptor.DecryptAsync(cred.ConfigCipher, ct))!;

        var cursor = await GetCursorAsync(ct);

        try
        {
            // Pedir posiciones GPS recientes desde Samsara
            // (no eventos pre-procesados de geofence)
            var page = await _client.GetVehicleLocationsAsync(
                apiToken: config.ApiToken,
                deviceTag: config.DeviceTagFilter,
                after: cursor,
                limit: 1000,
                ct);

            foreach (var location in page.Locations)
            {
                var queued = SamsaraIngestionQueueEntry.Create(
                    deviceId: location.VehicleId,
                    eventType: "vehicleLocation",
                    occurredAt: location.RecordedAt,
                    payload: JsonSerializer.Serialize(location),
                    source: SamsaraEventSource.Polling,
                    samsaraEventId: location.RecordId
                );

                try
                {
                    _db.SamsaraIngestionQueue.Add(queued);
                    await _db.SaveChangesAsync(ct);
                }
                catch (DbUpdateException ex) when (IsUniqueViolation(ex))
                {
                    // Duplicado del webhook: esperado y deseado en el modelo híbrido
                }
            }

            // Avanzar cursor solo si todo el batch se procesó
            if (page.Locations.Count > 0)
            {
                cursor = page.Locations.Max(l => l.RecordedAt);
                await SetCursorAsync(cursor, ct);
            }

            _log.LogInformation("Samsara polling: ingested {Count} locations, cursor at {Cursor}",
                page.Locations.Count, cursor);
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "Samsara polling failed");
            // No avanzar cursor: próximo ciclo reintenta desde el mismo punto
        }
    }

    private async Task<DateTime> GetCursorAsync(CancellationToken ct)
    {
        var setting = await _db.Settings.FirstOrDefaultAsync(s => s.Key == "samsara.polling.cursor", ct);
        if (setting is null) return DateTime.UtcNow.AddMinutes(-30);
        return JsonSerializer.Deserialize<DateTime>(setting.Value);
    }

    private async Task SetCursorAsync(DateTime cursor, CancellationToken ct)
    {
        var json = JsonSerializer.Serialize(cursor);
        var setting = await _db.Settings.FirstOrDefaultAsync(s => s.Key == "samsara.polling.cursor", ct);
        if (setting is null)
        {
            _db.Settings.Add(new Setting("samsara.polling.cursor", json, "Cursor del polling de Samsara"));
        }
        else
        {
            setting.UpdateValue(json);
        }
        await _db.SaveChangesAsync(ct);
    }
}
```

##### Registro en Hangfire

```csharp
// Program.cs
RecurringJob.AddOrUpdate<SamsaraPollingJob>(
    recurringJobId: "samsara-polling",
    methodCall: job => job.ExecuteAsync(CancellationToken.None),
    cronExpression: "*/5 * * * *",   // cada 5 minutos
    options: new RecurringJobOptions { TimeZone = TimeZoneInfo.Utc }
);
```

##### Consideraciones de volumen del polling

Con ~620 trailers reportando cada 30s, en 5 minutos se acumulan ~6,200 posiciones. El polling pide las posiciones desde el último cursor:

- **En operación normal** (webhook funciona): el webhook ya encoló las posiciones; el polling intenta encolar las mismas pero la UNIQUE constraint las rechaza silenciosamente. Bajo overhead.
- **Cuando webhook falla** (red caída, endpoint inaccesible): el polling es la red de seguridad. Un ciclo de 5 minutos puede recibir hasta ~6,200 posiciones a procesar.
- **Recovery tras falla larga** (>30 min): el cursor avanza desde donde quedó; el sistema reconcilia gradualmente.

#### 14.9.5. Cola de ingesta `SamsaraIngestionQueue`

##### Entidad

```csharp
public class SamsaraIngestionQueueEntry : AuditableEntity
{
    public string DeviceId { get; private set; } = null!;
    public string EventType { get; private set; } = null!;
    public DateTime OccurredAt { get; private set; }
    public string Payload { get; private set; } = null!;
    public SamsaraEventSource Source { get; private set; }
    public string SamsaraEventId { get; private set; } = null!;

    public SamsaraIngestionStatus Status { get; private set; }
    public int Attempts { get; private set; }
    public DateTime? LastAttemptAt { get; private set; }
    public DateTime? NextAttemptAt { get; private set; }
    public string? LastError { get; private set; }
    public DateTime? ProcessedAt { get; private set; }

    private SamsaraIngestionQueueEntry() { }

    public static SamsaraIngestionQueueEntry Create(
        string deviceId, string eventType, DateTime occurredAt,
        string payload, SamsaraEventSource source, string samsaraEventId)
    {
        return new SamsaraIngestionQueueEntry
        {
            DeviceId = deviceId,
            EventType = eventType,
            OccurredAt = occurredAt,
            Payload = payload,
            Source = source,
            SamsaraEventId = samsaraEventId,
            Status = SamsaraIngestionStatus.Pending,
            NextAttemptAt = DateTime.UtcNow
        };
    }

    public void MarkProcessing() { Status = SamsaraIngestionStatus.Processing; LastAttemptAt = DateTime.UtcNow; Attempts++; }
    public void MarkCompleted() { Status = SamsaraIngestionStatus.Completed; ProcessedAt = DateTime.UtcNow; LastError = null; }
    public void MarkFailed(string error, DateTime nextAttempt) { Status = SamsaraIngestionStatus.Failed; LastError = error; NextAttemptAt = nextAttempt; }
    public void MarkDeadLetter(string error) { Status = SamsaraIngestionStatus.DeadLetter; LastError = error; }
}

public enum SamsaraEventSource { Webhook, Polling }
public enum SamsaraIngestionStatus { Pending, Processing, Completed, Failed, DeadLetter }
```

##### Configuración EF Core

```csharp
public class SamsaraIngestionQueueEntryConfiguration : IEntityTypeConfiguration<SamsaraIngestionQueueEntry>
{
    public void Configure(EntityTypeBuilder<SamsaraIngestionQueueEntry> b)
    {
        b.ToTable("SamsaraIngestionQueue");
        b.HasKey(x => x.Id);
        b.Property(x => x.DeviceId).HasMaxLength(80).IsRequired();
        b.Property(x => x.EventType).HasMaxLength(80).IsRequired();
        b.Property(x => x.SamsaraEventId).HasMaxLength(100).IsRequired();
        b.Property(x => x.Status).HasConversion<string>().HasMaxLength(20);
        b.Property(x => x.Source).HasConversion<string>().HasMaxLength(20);
        b.Property(x => x.Payload).HasColumnType("nvarchar(max)").IsRequired();
        b.Property(x => x.LastError).HasMaxLength(4000);

        // Idempotencia: mismo evento (mismo device + mismo timestamp) solo se inserta una vez
        b.HasIndex(x => new { x.DeviceId, x.OccurredAt }).IsUnique();

        // Worker consume con este índice
        b.HasIndex(x => new { x.Status, x.NextAttemptAt })
            .HasFilter("[Status] IN ('Pending','Failed')");

        // Limpieza periódica
        b.HasIndex(x => x.ProcessedAt)
            .HasFilter("[Status] = 'Completed'");
    }
}
```

#### 14.9.6. Worker de procesamiento

> **Nota post-revisión arquitectónica:** la estructura del worker (BackgroundService, batch claim, agrupación por DeviceId, manejo de errores con backoff) es agnóstica al tipo de evento procesado. El worker solo orquesta — la lógica específica de procesar posiciones GPS y detectar transiciones espaciales vive en el pipeline (sección 14.9.7).

##### Pipeline conceptual

```
Para cada posición GPS de la cola:
  1. Cargar entry + Trailer (por DeviceId)
  2. Si no existe trailer: auto-discovery (sección 14.9.17.5)
  3. Filtro Paso 1: ¿posición intersecta bounding box de algún yard?
     - Si NO: actualizar LastKnownPosition, evaluar si trailer salió de yard previo
     - Si SÍ: continuar al Paso 2
  4. Filtro Paso 2: ¿posición está dentro del polígono del yard? (STContains)
  5. Comparar con estado anterior del trailer (CurrentYardId)
  6. Detectar transiciones (entered/left yard)
  7. Generar MovementEvent(s) apropiados
  8. Detectar anomalías GPS↔zona confirmado (si hay assignment activo)
  9. Actualizar Trailer.LastKnownPosition / CurrentYardId / LastPositionAt
  10. Si surgieron eventos de dominio relevantes, emitirlos (vía MediatR)
  11. Marcar el entry como Completed
```

##### Implementación

```csharp
// src/YMS.Infrastructure/BackgroundJobs/SamsaraIngestionWorker.cs
public class SamsaraIngestionWorker : BackgroundService
{
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<SamsaraIngestionWorker> _log;

    private const int BatchSize = 100;
    private static readonly TimeSpan IdleDelay = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan[] BackoffSchedule = {
        TimeSpan.FromSeconds(30),
        TimeSpan.FromMinutes(2),
        TimeSpan.FromMinutes(10),
        TimeSpan.FromMinutes(60),
        TimeSpan.FromHours(6),
    };

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        _log.LogInformation("SamsaraIngestionWorker started");

        while (!ct.IsCancellationRequested)
        {
            try
            {
                int processed = await ProcessBatchAsync(ct);
                if (processed == 0)
                {
                    await Task.Delay(IdleDelay, ct);
                }
            }
            catch (OperationCanceledException) { break; }
            catch (Exception ex)
            {
                _log.LogError(ex, "Error in SamsaraIngestionWorker main loop");
                await Task.Delay(IdleDelay, ct);
            }
        }
    }

    private async Task<int> ProcessBatchAsync(CancellationToken ct)
    {
        // PRECONDICIÓN: este worker asume un único proceso ejecutándose por instancia
        // (deployment-per-customer + AddHostedService<SamsaraIngestionWorker> registrado una vez).
        //
        // Si en el futuro se escala a múltiples workers concurrentes, el batch debe
        // particionar por DeviceId antes del claim para preservar el orden cronológico
        // por trailer. Ver "Escalado horizontal" en decisiones arquitectónicas (14.9.18).
        using var scope = _scopeFactory.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<YardDbContext>();
        var pipeline = scope.ServiceProvider.GetRequiredService<ISamsaraEventPipeline>();

        var batch = await db.SamsaraIngestionQueue
            .Where(e => (e.Status == SamsaraIngestionStatus.Pending ||
                          e.Status == SamsaraIngestionStatus.Failed) &&
                         e.NextAttemptAt <= DateTime.UtcNow)
            .OrderBy(e => e.OccurredAt)
            .Take(BatchSize)
            .ToListAsync(ct);

        if (batch.Count == 0) return 0;

        // Agrupar por DeviceId para procesamiento serial por trailer
        // (importante para que las transiciones se detecten en orden)
        var groups = batch.GroupBy(e => e.DeviceId).ToList();

        await Task.WhenAll(groups.Select(g => ProcessGroupAsync(g.OrderBy(e => e.OccurredAt).ToList(), ct)));

        return batch.Count;
    }

    private async Task ProcessGroupAsync(List<SamsaraIngestionQueueEntry> events, CancellationToken ct)
    {
        using var scope = _scopeFactory.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<YardDbContext>();
        var pipeline = scope.ServiceProvider.GetRequiredService<ISamsaraEventPipeline>();

        foreach (var entry in events)
        {
            db.SamsaraIngestionQueue.Attach(entry);
            entry.MarkProcessing();
            await db.SaveChangesAsync(ct);

            try
            {
                await pipeline.ProcessAsync(entry, ct);
                entry.MarkCompleted();
                await db.SaveChangesAsync(ct);
            }
            catch (TransientIngestionException ex)
            {
                var nextAttempt = ComputeNextAttempt(entry.Attempts);
                if (entry.Attempts >= 5)
                {
                    entry.MarkDeadLetter($"Max attempts: {ex.Message}");
                }
                else
                {
                    entry.MarkFailed(ex.Message, nextAttempt);
                }
                await db.SaveChangesAsync(ct);
            }
            catch (PermanentIngestionException ex)
            {
                entry.MarkDeadLetter(ex.Message);
                await db.SaveChangesAsync(ct);
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "Unexpected error processing Samsara event {EntryId}", entry.Id);
                var nextAttempt = ComputeNextAttempt(entry.Attempts);
                if (entry.Attempts >= 5)
                {
                    entry.MarkDeadLetter($"Unexpected: {ex.Message}");
                }
                else
                {
                    entry.MarkFailed(ex.Message, nextAttempt);
                }
                await db.SaveChangesAsync(ct);
            }
        }
    }

    private DateTime ComputeNextAttempt(int currentAttempts)
    {
        var idx = Math.Min(currentAttempts, BackoffSchedule.Length - 1);
        var jitter = TimeSpan.FromSeconds(Random.Shared.Next(0, 30));
        return DateTime.UtcNow.Add(BackoffSchedule[idx]).Add(jitter);
    }
}

public class TransientIngestionException : Exception
{
    public TransientIngestionException(string message) : base(message) { }
    public TransientIngestionException(string message, Exception inner) : base(message, inner) { }
}

public class PermanentIngestionException : Exception
{
    public PermanentIngestionException(string message) : base(message) { }
}
```

##### Registro

```csharp
// Program.cs
builder.Services.AddHostedService<SamsaraIngestionWorker>();
builder.Services.AddScoped<ISamsaraEventPipeline, SamsaraEventPipeline>();
```

#### 14.9.7. Pipeline de procesamiento

> **Nota post-revisión arquitectónica:** el pipeline procesa el stream de posiciones GPS de Samsara (`vehicleLocation`). El paso clave es la resolución del yard mediante geofencing local (sección 14.9.8) usando el filtro espacial en dos pasos. La detección de transiciones se hace comparando el yard actual con el `Trailer.CurrentYardId` previo. Si el trailer no existe en el catálogo, se invoca auto-discovery (sección 14.9.17.5).
>
> **Cambios respecto a versión previa:**
> - El `EventType` recibido es siempre `vehicleLocation` (no `geofenceEntered`/`geofenceExited`).
> - La transición se calcula puramente con geofencing local, sin depender del tipo de evento de Samsara.
> - Se invoca auto-discovery cuando el trailer no existe en el catálogo (antes simplemente se descartaba).
> - Posiciones sin transición real NO generan `MovementEvent` (solo actualizan `LastKnownPosition`).

##### Interfaz

```csharp
public interface ISamsaraEventPipeline
{
    Task ProcessAsync(SamsaraIngestionQueueEntry entry, CancellationToken ct);
}
```

##### Implementación

```csharp
public class SamsaraEventPipeline : ISamsaraEventPipeline
{
    private readonly IApplicationDbContext _db;
    private readonly IGeofenceResolver _geofence;
    private readonly IAnomalyDetector _anomalyDetector;
    private readonly IMediator _mediator;
    private readonly ILogger<SamsaraEventPipeline> _log;

    public async Task ProcessAsync(SamsaraIngestionQueueEntry entry, CancellationToken ct)
    {
        // 1. Parsear payload
        SamsaraEvent samsaraEvent;
        try { samsaraEvent = JsonSerializer.Deserialize<SamsaraEvent>(entry.Payload)!; }
        catch (JsonException ex) { throw new PermanentIngestionException($"Malformed payload: {ex.Message}"); }

        // 2. Descartar eventos muy viejos (probablemente backfill que ya se procesó)
        var staleThresholdMin = await GetStaleEventThresholdMinutesAsync(ct);
        if (entry.OccurredAt < DateTime.UtcNow.AddMinutes(-staleThresholdMin))
        {
            _log.LogInformation("Skipping stale event {EventId} from {OccurredAt}",
                entry.SamsaraEventId, entry.OccurredAt);
            return;   // marcar como Completed sin hacer nada
        }

        // 3. Resolver Trailer por DeviceId (auto-discovery si no existe)
        var trailer = await _db.Trailers
            .FirstOrDefaultAsync(t => t.SamsaraDeviceId == entry.DeviceId && !t.IsDeleted, ct);

        if (trailer is null)
        {
            // Auto-discovery: el sync diario aún no detectó este trailer pero ya hay
            // posiciones GPS llegando. Crear entry mínimo y notificar al Admin.
            // (Sección 14.9.17.5 — Sincronización del catálogo de trailers).
            trailer = await _autoDiscovery.DiscoverFromSamsaraEventAsync(entry, ct);
            if (trailer is null)
            {
                _log.LogWarning("Could not auto-discover trailer for device {DeviceId}; skipping",
                    entry.DeviceId);
                return;
            }
        }

        // 4. Si no hay GPS válido, registrar igual (algunos eventos no traen ubicación)
        Point? position = null;
        if (samsaraEvent.Location is { Latitude: var lat, Longitude: var lng })
        {
            if (Math.Abs(lat) > 90 || Math.Abs(lng) > 180)
                throw new PermanentIngestionException($"Invalid GPS coordinates: {lat},{lng}");

            position = new Point(lng, lat) { SRID = 4326 };
        }

        // 5. Resolver yard y zona por geofencing (si hay GPS)
        GeofenceResolution? geo = null;
        if (position is not null)
        {
            geo = await _geofence.ResolveAsync(position, ct);
        }

        // 6. Detectar transición usando geofencing local (puramente espacial)
        var transition = DetectTransition(trailer, geo, samsaraEvent.EventType);

        // 7. Generar MovementEvent SOLO si hubo transición real
        // (NoChange = heartbeat sin cambio relevante, no genera evento persistente)
        if (transition.Type != TransitionType.NoChange)
        {
            await CreateMovementEventAsync(trailer, transition, position,
                                           samsaraEvent, entry.OccurredAt, ct);
        }

        // 8. Detectar anomalías:
        //    - Detector 1: GpsZoneMismatch (si está dentro de un yard)
        //    - Detector 2: UnexpectedMovement (siempre, para trailers con asignación activa)
        if (position is not null)
        {
            if (geo?.YardId is Guid yardId)
            {
                await _anomalyDetector.CheckGpsZoneMismatchAsync(trailer, position, yardId, geo.ZoneId, ct);
            }
            await _anomalyDetector.CheckUnexpectedMovementAsync(trailer, position, isInsideAnyYard: geo is not null, ct);
        }

        // 9. Actualizar Trailer.LastKnownPosition (siempre, aunque no haya transición persistida)
        if (position is not null)
        {
            trailer.UpdateLastKnownPosition(position, entry.OccurredAt, geo?.YardId);
        }

        // 10. Persistir todo (en una transacción)
        await _db.SaveChangesAsync(ct);

        // (Los eventos de dominio se publican vía DispatchDomainEventsInterceptor)
    }

    private async Task<int> GetStaleEventThresholdMinutesAsync(CancellationToken ct)
    {
        var s = await _db.Settings.FirstOrDefaultAsync(x => x.Key == "samsara.staleEventThresholdMinutes", ct);
        if (s is null) return 60;
        return JsonSerializer.Deserialize<int>(s.Value);
    }

    private SamsaraTransition DetectTransition(Trailer trailer, GeofenceResolution? geo, string samsaraEventType)
    {
        // Comparar yard previo con yard actual detectado por geofencing local
        // (la lógica ya no depende del samsaraEventType — puramente espacial)
        var previousYardId = trailer.CurrentYardId;
        var newYardId = geo?.YardId;

        // CASE 1: Outside → Inside (entró al yard)
        if (previousYardId is null && newYardId is not null)
            return SamsaraTransition.EnteredYard(newYardId.Value, geo!.ZoneId);

        // CASE 2: Inside → Outside (salió del yard)
        if (previousYardId is not null && newYardId is null)
            return SamsaraTransition.LeftYard(previousYardId.Value);

        // CASE 3: Inside yard A → Inside yard B (cambio entre yards adyacentes, raro)
        if (previousYardId is not null && newYardId is not null && previousYardId != newYardId)
            return SamsaraTransition.YardChanged(previousYardId.Value, newYardId.Value, geo!.ZoneId);

        // CASE 4: Inside yard X, posible cambio de zona dentro del yard
        if (previousYardId == newYardId && previousYardId is not null && geo?.ZoneId is not null
            && trailer.CurrentZoneId != geo.ZoneId)
        {
            return SamsaraTransition.MovedToZone(newYardId!.Value, geo.ZoneId.Value);
        }

        // Sin cambio relevante (heartbeat dentro del yard sin cambio de zona)
        return SamsaraTransition.NoChange();
    }

    private async Task<MovementEvent> CreateMovementEventAsync(
        Trailer trailer, SamsaraTransition transition, Point? position,
        SamsaraEvent samsaraEvent, DateTime occurredAt, CancellationToken ct)
    {
        var (eventType, yardId, zoneId, layoutVersionId) = transition switch
        {
            { Type: TransitionType.EnteredYard } t => (
                MovementEventType.EnteredYard, (Guid?)t.YardId, t.ZoneId,
                await _db.Yards.Where(y => y.Id == t.YardId).Select(y => y.ActiveLayoutVersionId).FirstAsync(ct)),

            { Type: TransitionType.LeftYard } t => (
                MovementEventType.LeftYard, (Guid?)t.YardId, (Guid?)null, (Guid?)null),

            { Type: TransitionType.YardChanged } t => (
                MovementEventType.EnteredYard, (Guid?)t.YardId, t.ZoneId,
                await _db.Yards.Where(y => y.Id == t.YardId).Select(y => y.ActiveLayoutVersionId).FirstAsync(ct)),

            { Type: TransitionType.MovedToZone } t => (
                MovementEventType.MovedToZone, (Guid?)t.YardId, t.ZoneId,
                await _db.Yards.Where(y => y.Id == t.YardId).Select(y => y.ActiveLayoutVersionId).FirstAsync(ct)),

            _ => throw new InvalidOperationException("NoChange transitions should not reach CreateMovementEventAsync")
        };

        var movement = MovementEvent.Create(
            trailerId: trailer.Id,
            yardId: yardId,
            eventType: eventType,
            occurredAt: occurredAt,
            source: MovementEventSource.Samsara,
            previousZoneId: trailer.CurrentZoneId,
            newZoneId: zoneId,
            layoutVersionId: layoutVersionId,
            position: position,
            payloadJson: JsonSerializer.Serialize(new {
                samsaraEvent.EventType,
                samsaraEvent.Location?.Speed,
                samsaraEvent.Location?.Heading
            }));

        _db.MovementEvents.Add(movement);
        return movement;
    }
}
```

> **Nota crítica sobre zona vs zona en `MovementEvent`:** los movimientos detectados por GPS (Samsara) registran **zona**, NO zona. La zona exacta solo se registra en `MovementEvent` cuando hay una asignación confirmada por el personal de patio (eventos tipo `EntryRegistered` o `ExitRegistered`, generados desde el dominio cuando se crea/libera una `Assignment`). Esto refleja la realidad operativa: el GPS detecta zona, el humano confirma zona.

##### `SamsaraTransition` (record)

```csharp
public record SamsaraTransition(TransitionType Type, Guid YardId, Guid? PreviousYardId, Guid? ZoneId)
{
    public static SamsaraTransition EnteredYard(Guid yardId, Guid? zoneId)
        => new(TransitionType.EnteredYard, yardId, null, zoneId);

    public static SamsaraTransition LeftYard(Guid yardId)
        => new(TransitionType.LeftYard, yardId, null, null);

    public static SamsaraTransition YardChanged(Guid previousYardId, Guid newYardId, Guid? zoneId)
        => new(TransitionType.YardChanged, newYardId, previousYardId, zoneId);

    public static SamsaraTransition MovedToZone(Guid yardId, Guid zoneId)
        => new(TransitionType.MovedToZone, yardId, null, zoneId);

    public static SamsaraTransition NoChange()
        => new(TransitionType.NoChange, Guid.Empty, null, null);
}

public enum TransitionType { EnteredYard, LeftYard, YardChanged, MovedToZone, NoChange }
```

> **Cambios respecto a versión previa:**
> - Eliminado `RoutineUpdate` — ahora se llama `NoChange` y NO genera `MovementEvent`.
> - Agregado `YardChanged` para casos de cambio entre yards adyacentes (operación multi-yard futura).
> - **`StoppedInZone` reemplazado por `MovedToZone`**: el GPS no puede detectar llegada a zona exacta, solo cambios de zona. La llegada a zona exacta requiere confirmación humana (registro de entrada con QR de hoja de salida).
> - Agregado `PreviousYardId` para contexto en transiciones de cambio de yard.

#### 14.9.8. Geofencing

> **Nota arquitectónica crítica (post-validación operativa):** este componente resuelve **YardId y ZoneId** a partir de una posición GPS, pero **NO intenta determinar el ZoneId**. La precisión del GPS comercial (Samsara: ±5-15m) combinada con el offset físico no homologado del dispositivo en el trailer (puede estar al frente, centro, lado o atrás, lo cual añade ±5-15m adicionales) hace que el error total típico sea de **±15-30 metros**. Dado que las zonas típicos miden 16m × 4m y pueden estar adyacentes con 0m de separación, **es matemáticamente imposible identificar zonas individuales con GPS de forma confiable**. El sistema usa GPS solo a nivel de zona (zonas son grandes, decenas de metros), y delega la identificación exacta de zona a la **confirmación humana** del personal de patio (vía QR físico o ID textual con autocomplete; ver sección 14.3.19).

##### Por qué GPS no puede identificar zonas (justificación matemática)

| Fuente de error | Magnitud típica |
|---|---|
| Precisión inherente del GPS comercial (Samsara) | ±5-15 m |
| Offset físico no homologado del dispositivo en trailer | ±5-15 m |
| **Error total típico combinado** | **±15-30 m** |

Comparación con tamaños del patio:

| Elemento | Tamaño |
|---|---|
| Zone individual | 16 × 4 m |
| Zonas adyacentes (separación lateral) | 0 m |
| Pasillo central entre filas | 8 m |
| Distancia entre zonas de filas opuestas | ~40 m |
| Zona típica (decenas de zonas agrupados) | 30-100 m de lado |

**Conclusión:** GPS NO puede distinguir zonas adyacentes (4m vs error de 15-30m). SÍ puede distinguir entre zonas distintas (30-100m). Por eso este componente devuelve solo `(YardId, ZoneId)` sin intentar resolver zona.

##### Interfaz

```csharp
public interface IGeofenceResolver
{
    Task<GeofenceResolution?> ResolveAsync(Point position, CancellationToken ct);
}

/// <summary>
/// Resolución de geofencing a partir de una posición GPS.
/// Solo identifica yard y zona — la zona exacta requiere confirmación humana.
/// </summary>
public record GeofenceResolution(
    Guid YardId,
    Guid? ZoneId,
    double DistanceToZoneCenterM     // distancia al centroide de la zona (informativo)
);
```

> **Cambio respecto a versión previa:** se eliminó `ZoneId` del record. La identificación de zona exacta NO es responsabilidad de este componente — vive en el dominio de confirmación humana del personal de patio.

##### Implementación con SQL Server spatial (filtro en dos pasos)

```csharp
public class GeofenceResolver : IGeofenceResolver
{
    private readonly IApplicationDbContext _db;
    private readonly IMemoryCache _cache;

    public async Task<GeofenceResolution?> ResolveAsync(Point position, CancellationToken ct)
    {
        // ============================================================
        // PASO 1: Filtro rápido por bounding box del yard (microsegundos)
        // ============================================================
        // Cada yard tiene su BoundingBox pre-calculado (rectángulo simplificado del polígono).
        // STIntersects con un rectángulo es órdenes de magnitud más rápido que STContains
        // con un polígono de 22 vértices. >95% de posiciones se descartan aquí.
        var candidateYards = await _db.Yards
            .Where(y => y.IsActive && y.BoundingBox.STIntersects(position) == 1)
            .Select(y => new { y.Id, y.Boundary, y.ActiveLayoutVersionId })
            .ToListAsync(ct);

        if (candidateYards.Count == 0) return null;

        // ============================================================
        // PASO 2: Verificación precisa con STContains contra polígono del yard
        // ============================================================
        var matchingYard = candidateYards
            .FirstOrDefault(y => y.Boundary.STContains(position).Value);

        if (matchingYard?.ActiveLayoutVersionId is null) return null;

        // ============================================================
        // PASO 3: Determinar ZONA dentro del yard (NO zona)
        // ============================================================
        // Buscar la zona cuyo polígono contenga la posición GPS.
        // Si la posición no está dentro de ninguna zona específica
        // (ej. está en pasillo entre zonas), devolver YardId sin ZoneId.
        var matchingZone = await _db.Zones
            .Where(z => z.LayoutVersionId == matchingYard.ActiveLayoutVersionId.Value
                     && z.EffectiveTo == null
                     && z.Polygon.STContains(position) == 1)
            .Select(z => new {
                z.Id,
                DistanceM = z.Polygon.STCentroid().Distance(position)
            })
            .FirstOrDefaultAsync(ct);

        return new GeofenceResolution(
            matchingYard.Id,
            matchingZone?.Id,
            matchingZone?.DistanceM ?? double.MaxValue);
    }
}
```

> **Nota sobre `Distance`:** SQL Server con tipo `geography` calcula distancia en metros. Las queries usan los índices `GEOGRAPHY_AUTO_GRID` (sección 7.4) para performance.

##### Tolerancia GPS calculada por zona

Cada `Zone` tiene un campo `GpsToleranceMeters` calculado automáticamente al publicar el layout. La fórmula usa el área de la zona + el error típico del GPS:

```csharp
// Cuando se publica un layout, para cada zona:
public static double CalculateZoneTolerance(Polygon zonePolygon)
{
    var areaM2 = zonePolygon.Area;
    var radiusM = Math.Sqrt(areaM2 / Math.PI);          // radio equivalente
    var gpsErrorBufferM = 15.0;                          // error típico GPS
    return radiusM + gpsErrorBufferM;
}
```

**Ejemplos de cálculo automático:**

| Zona | Área (m²) | Radio equivalente (m) | + Buffer GPS | Tolerancia final |
|---|---|---|---|---|
| Zona pequeña (mantenimiento, 30×30) | 900 | 17 | 15 | **32 m** |
| Zona mediana (carga, 50×40) | 2,000 | 25 | 15 | **40 m** |
| Zona grande (staging, 100×80) | 8,000 | 50 | 15 | **65 m** |

> **Override manual:** un Admin puede sobrescribir la tolerancia calculada vía Setting `gpsToleranceMeters:zone:{zoneId}`. Útil si una zona tiene cobertura GPS degradada (cerca de edificios altos, etc.).

#### 14.9.9. Detección de anomalías GPS↔Zona confirmada

> **Sección reescrita post-validación operativa.** El detector previo comparaba GPS contra la zona confirmado, lo cual era inviable por la precisión del GPS. El nuevo detector compara GPS contra la **zona confirmada por el personal de patio**, lo cual SÍ funciona porque las zonas son lo suficientemente grandes para que el GPS las distinga confiablemente.

##### Detector 1 — `GpsZoneMismatch`

**Qué detecta:** el personal de patio confirmó un trailer en una zona de una zona específica, pero el GPS coloca al trailer en una zona DISTINTA.

**Cuándo se genera:**
- Trailer ABC-1234 confirmado en zona Z3 (que pertenece a Zona Roja).
- GPS reporta posición que cae dentro del polígono de Zona Verde.
- → Genera anomalía `GpsZoneMismatch`.

**Cuándo NO se genera:**
- GPS está dentro de la misma zona confirmada por el personal de patio (caso normal, dentro de tolerancia).
- GPS está en pasillo entre zonas pero dentro de la tolerancia de la zona confirmada.
- Ya existe anomalía abierta del mismo tipo para el mismo trailer (anti-duplicación).

##### Detector 2 — `UnexpectedMovement`

**Qué detecta:** trailer con asignación activa pero GPS lo coloca FUERA del polígono del yard (probablemente salió sin que nadie liberó la asignación).

**Cuándo se genera:**
- Trailer ABC-1234 tiene asignación activa en yard Dulces Nombres.
- GPS reporta posición fuera del polígono del yard.
- Posición no ha vuelto al yard en N posiciones consecutivas (default 3).
- → Genera anomalía `UnexpectedMovement`.

**Por qué N posiciones consecutivas:** evita falsos positivos por GPS impreciso momentáneo (a veces una sola posición puede estar mal por multipath; tres consecutivas indican salida real).

##### Interfaz

```csharp
public interface IAnomalyDetector
{
    /// <summary>
    /// Detector 1: verifica si la posición GPS coincide con la zona confirmada por el personal de patio.
    /// Solo genera anomalía si la zona del GPS es DISTINTA a la zona confirmada por el personal de patio.
    /// </summary>
    Task CheckGpsZoneMismatchAsync(
        Trailer trailer, Point gpsPosition, Guid yardId, Guid? gpsResolvedZoneId,
        CancellationToken ct);

    /// <summary>
    /// Detector 2: verifica si el trailer tiene asignación activa pero está fuera del yard.
    /// Solo genera anomalía tras N posiciones consecutivas fuera (anti-falsos-positivos).
    /// </summary>
    Task CheckUnexpectedMovementAsync(
        Trailer trailer, Point gpsPosition, bool isInsideAnyYard,
        CancellationToken ct);
}
```

##### Implementación del Detector 1: GpsZoneMismatch

```csharp
public class AnomalyDetector : IAnomalyDetector
{
    private readonly IApplicationDbContext _db;
    private readonly IMemoryCache _cache;
    private readonly ILogger<AnomalyDetector> _log;

    public async Task CheckGpsZoneMismatchAsync(
        Trailer trailer, Point gpsPosition, Guid yardId, Guid? gpsResolvedZoneId,
        CancellationToken ct)
    {
        // 1. Buscar assignment activo confirmado del trailer en este yard
        var assignment = await _db.Assignments
            .Include(a => a.Zone)
            .ThenInclude(s => s.Zone)
            .Where(a => a.TrailerId == trailer.Id
                     && a.YardId == yardId
                     && a.Status == AssignmentStatus.Confirmed)
            .FirstOrDefaultAsync(ct);

        if (assignment is null) return;   // no hay nada que comparar

        var confirmedZoneId = assignment.ZoneId;

        // 2. Si el GPS coincide con la zona confirmada por el personal de patio, todo OK
        if (gpsResolvedZoneId == confirmedZoneId) return;

        // 3. Si el GPS no resolvió ninguna zona específica (pasillo, etc.),
        //    verificar si está dentro de la tolerancia de la zona confirmada
        if (gpsResolvedZoneId is null)
        {
            var confirmedZone = assignment.Zone;
            var distanceToZoneCenter = confirmedZone.Polygon.STCentroid().Distance(gpsPosition);

            if (distanceToZoneCenter <= confirmedZone.GpsToleranceMeters)
                return;   // dentro de tolerancia; aceptable
        }

        // 4. Si caemos aquí: GPS coloca al trailer en zona distinta a la confirmada
        //    Verificar anti-duplicación
        var existingOpen = await _db.Anomalies
            .AnyAsync(a => a.TrailerId == trailer.Id
                        && a.YardId == yardId
                        && a.Type == AnomalyType.GpsZoneMismatch
                        && a.Status == AnomalyStatus.Open, ct);

        if (existingOpen) return;   // no duplicar

        // 5. Determinar severidad
        // - Low: la zona reportada por GPS es adyacente a la confirmada
        // - Medium: zonas no adyacentes pero ambas en el mismo yard
        // - High: GPS reporta zona muy lejos (>2 zonas de distancia)
        var severity = await DetermineGpsZoneMismatchSeverityAsync(
            confirmedZoneId, gpsResolvedZoneId, ct);

        var anomaly = Anomaly.Create(
            yardId: yardId,
            trailerId: trailer.Id,
            type: AnomalyType.GpsZoneMismatch,
            severity: severity,
            notes: BuildMismatchNotes(assignment, gpsResolvedZoneId));

        _db.Anomalies.Add(anomaly);

        _log.LogWarning(
            "GpsZoneMismatch detected for trailer {TrailerId}: confirmed in zone {ConfirmedZone} but GPS in zone {GpsZone}",
            trailer.Id, confirmedZoneId, gpsResolvedZoneId);
    }
}
```

##### Implementación del Detector 2: UnexpectedMovement

```csharp
public async Task CheckUnexpectedMovementAsync(
    Trailer trailer, Point gpsPosition, bool isInsideAnyYard, CancellationToken ct)
{
    // Solo aplica si el trailer tiene asignación activa
    var hasActiveAssignment = await _db.Assignments
        .AnyAsync(a => a.TrailerId == trailer.Id
                    && a.Status == AssignmentStatus.Confirmed, ct);

    if (!hasActiveAssignment) return;

    // Si está dentro de un yard, todo OK
    if (isInsideAnyYard)
    {
        // Reset del contador de posiciones consecutivas fuera
        trailer.ResetOutsideYardCounter();
        return;
    }

    // Está fuera de cualquier yard. Incrementar contador.
    trailer.IncrementOutsideYardCounter();

    // Si lleva N posiciones consecutivas fuera, generar anomalía
    var threshold = await GetUnexpectedMovementThresholdAsync(ct);
    if (trailer.OutsideYardConsecutiveCount < threshold) return;

    // Verificar anti-duplicación
    var existingOpen = await _db.Anomalies
        .AnyAsync(a => a.TrailerId == trailer.Id
                    && a.Type == AnomalyType.UnexpectedMovement
                    && a.Status == AnomalyStatus.Open, ct);

    if (existingOpen) return;

    // Generar anomalía
    var assignment = await _db.Assignments
        .FirstAsync(a => a.TrailerId == trailer.Id
                      && a.Status == AssignmentStatus.Confirmed, ct);

    var anomaly = Anomaly.Create(
        yardId: assignment.YardId,
        trailerId: trailer.Id,
        type: AnomalyType.UnexpectedMovement,
        severity: AnomalySeverity.Medium,
        notes: $"Trailer con asignación activa reportó {threshold} posiciones GPS consecutivas fuera del yard. Posible salida sin registrar.");

    _db.Anomalies.Add(anomaly);

    _log.LogWarning(
        "UnexpectedMovement detected for trailer {TrailerId}: {Count} positions outside yard while assigned",
        trailer.Id, trailer.OutsideYardConsecutiveCount);
}

private async Task<int> GetUnexpectedMovementThresholdAsync(CancellationToken ct)
{
    var setting = await _db.Settings
        .FirstOrDefaultAsync(s => s.Key == "samsara.anomaly.unexpectedMovementThreshold", ct);
    return setting is null ? 3 : JsonSerializer.Deserialize<int>(setting.Value);
}
```

##### Cambios al modelo `Trailer`

Agregar contador para anti-falsos-positivos del Detector 2 (los campos ya están definidos en `Trailer` completo en sección 14.5.4.1):

- `Trailer.OutsideYardConsecutiveCount` (incrementa cuando llega posición GPS fuera del yard).
- `Trailer.IncrementOutsideYardCounter()` y `Trailer.ResetOutsideYardCounter()` métodos del dominio.

Ver definición completa en sección 14.5.4.1.

##### Settings relevantes

| Key | Default | Significado |
|---|---|---|
| `samsara.anomaly.unexpectedMovementThreshold` | 3 | Posiciones consecutivas fuera del yard antes de generar anomalía |
| `gpsToleranceMeters:zone:{zoneId}` | (calculado) | Override de tolerancia de zona específica |
| `samsara.anomaly.adjacentZoneSeverity` | Low | Severidad cuando GPS reporta zona adyacente a la confirmada |

> **Nota:** se eliminó el setting `samsara.anomaly.gpsToleranceMeters` (era a nivel global con valor 15m). Ahora la tolerancia es por zona, calculada al publicar el layout.

#### 14.9.10. Particionamiento de `MovementEvent`

##### Por qué particionar

Volumen estimado para el patio piloto Dulces Nombres (~620 trailers operativos):

```
620 trailers × 1 evento cada 30s × 60s × 60min × 24h = 1.8M eventos/día (recibidos por webhook)

De los cuales solo se persisten transiciones reales (~5%):
~90K eventos/día × 365 días = ~33M filas/año en MovementEvent
× ~200 bytes/fila + índices = ~12-15 GB/año
```

A 3 años: ~45 GB con histórico completo. SQL Server lo soporta sin problema, pero las queries del histórico se vuelven lentas si no hay particionamiento.

##### Estrategia

Particionar por mes sobre `OccurredAt` con auto-creación de particiones nuevas. **No se elimina nada**; solo se organiza para que queries de "este mes" sean rápidas y queries del histórico (varios meses) sean predecibles.

##### Migración EF Core

```csharp
// Migración: agregar particionamiento a MovementEvent

protected override void Up(MigrationBuilder mb)
{
    // 1. Función de partición (rangos por mes)
    mb.Sql(@"
        CREATE PARTITION FUNCTION PF_MovementEvent_ByMonth (DATETIME2)
        AS RANGE RIGHT FOR VALUES (
            '2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01',
            '2026-05-01', '2026-06-01', '2026-07-01', '2026-08-01',
            '2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01'
        );
    ");

    mb.Sql(@"
        CREATE PARTITION SCHEME PS_MovementEvent_ByMonth
        AS PARTITION PF_MovementEvent_ByMonth
        ALL TO ([PRIMARY]);
    ");

    // 2. Recrear MovementEvent particionada por OccurredAt
    // (Si la tabla ya existe sin particionar, esto requiere DROP+CREATE en Initial,
    // o ALTER si ya hay datos. Para Fase 1, viene desde el InitialSchema particionada.)

    // 3. Job mensual que crea la partición del próximo mes
    //    (registrado en Hangfire)
}

protected override void Down(MigrationBuilder mb)
{
    mb.Sql("DROP PARTITION SCHEME PS_MovementEvent_ByMonth;");
    mb.Sql("DROP PARTITION FUNCTION PF_MovementEvent_ByMonth;");
}
```

##### Job de mantenimiento de particiones

```csharp
public class MovementEventPartitionMaintenanceJob
{
    /// <summary>
    /// Ejecutado el día 25 de cada mes vía Hangfire RecurringJob.
    /// Crea la partición para 2 meses adelante.
    /// </summary>
    public async Task ExecuteAsync(CancellationToken ct)
    {
        var nextNextMonth = new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1)
            .AddMonths(2);

        var sql = $@"
            ALTER PARTITION SCHEME PS_MovementEvent_ByMonth
            NEXT USED [PRIMARY];

            ALTER PARTITION FUNCTION PF_MovementEvent_ByMonth ()
            SPLIT RANGE ('{nextNextMonth:yyyy-MM-dd}');
        ";

        await _db.Database.ExecuteSqlRawAsync(sql, ct);
        _log.LogInformation("Created MovementEvent partition for {NextMonth}", nextNextMonth);
    }
}
```

#### 14.9.11. Limpieza de `SamsaraIngestionQueue`

A diferencia de `MovementEvent`, la cola de ingesta no necesita conservarse a largo plazo: una vez procesado el evento, el `MovementEvent` resultante ya tiene la información útil.

```csharp
public class SamsaraIngestionQueueCleanupJob
{
    /// <summary>Ejecutado cada noche a las 3am.</summary>
    public async Task ExecuteAsync(CancellationToken ct)
    {
        // Eliminar Completed de hace más de 7 días
        var threshold = DateTime.UtcNow.AddDays(-7);
        await _db.SamsaraIngestionQueue
            .Where(e => e.Status == SamsaraIngestionStatus.Completed && e.ProcessedAt < threshold)
            .ExecuteDeleteAsync(ct);

        // Mantener DeadLetter indefinidamente (para investigar problemas).
    }
}
```

#### 14.9.12. Tipos de evento de Samsara que procesamos

> **Actualizado post-decisión arquitectónica (geocerca solo en YMS):** ya no procesamos eventos `geofenceEntered`/`geofenceExited` de Samsara porque NO mantenemos geocercas en su plataforma. En su lugar, procesamos el stream de posiciones GPS (`vehicleLocation`) y calculamos las transiciones localmente.

Samsara envía muchos tipos de eventos; ingerimos solo los relevantes:

| Samsara EventType | Mapping interno | Acción |
|---|---|---|
| `vehicleLocation` (webhook stream) | Posición GPS para procesamiento espacial | **Vía principal:** filtro bbox + STContains + detección de transición. |
| `vehicleStopped` | Indicador de detención en posición actual | Si dentro de yard, evaluar si está en zona (anomalía detection). |
| `vehicleStartedMoving` | Indicador de inicio de movimiento | Solo metadato; útil para detectar maniobras dentro del yard. |
| Otros (`engineStateChanged`, `temperatureAlert`, etc.) | — | Ignorar en Fase 1. |

> **Cambio respecto a versión previa:** los eventos `geofenceEntered`/`geofenceExited` ya NO se reciben de Samsara (no hay geocercas configuradas allá). Las transiciones `EnteredYard`/`LeftYard` se calculan localmente comparando `position.STIntersects(yard.Boundary)` con el estado anterior del trailer.

##### Generación de `MovementEvent` por transición detectada

| Transición detectada (estado previo → estado actual) | Tipo de `MovementEvent` generado |
|---|---|
| Outside any yard → Inside yard X | `EnteredYard` (yardId = X, zoneId si aplica) |
| Inside yard X → Outside any yard | `LeftYard` (yardId = X) |
| Inside yard X, zona A → Inside yard X, zona B | `MovedToZone` (yardId = X, zoneId = B) |
| Posición sin cambio de zona/yard | NO genera `MovementEvent`, solo actualiza `Trailer.LastKnownPosition` |

> **Nota:** los eventos `EntryRegistered` y `ExitRegistered` (a nivel de zona exacta) son generados por el dominio cuando un integrante del personal de patio confirma una asignación humanamente (sección 14.3.19), NO por el pipeline de Samsara. Esto refleja la realidad operativa: el GPS detecta zona, el humano confirma zona.

##### Lógica del pipeline (post-decisión arquitectónica)

```csharp
public async Task ProcessAsync(SamsaraIngestionQueueEntry entry, CancellationToken ct)
{
    var trailer = await _db.Trailers
        .FirstOrDefaultAsync(t => t.SamsaraDeviceId == entry.DeviceId, ct);

    if (trailer is null)
    {
        // Auto-discovery (sección 14.9.17.5)
        trailer = await AutoDiscoverTrailerAsync(entry, ct);
    }

    var position = entry.Position;  // Point con SRID 4326

    // PASO 1: Filtro rápido por bounding box
    var nearbyYards = await _db.Yards
        .Where(y => y.IsActive && position.STIntersects(y.BoundingBox) == 1)
        .ToListAsync(ct);

    if (!nearbyYards.Any())
    {
        // Posición lejos de cualquier yard → solo actualizar LastKnownPosition
        trailer.UpdateLastKnownPosition(position, entry.OccurredAt, currentYardId: null);

        // Si trailer estaba dentro de un yard previamente, detectar salida
        if (trailer.CurrentYardId != null)
        {
            await GenerateMovementEventAsync(trailer, MovementEventType.LeftYard,
                trailer.CurrentYardId.Value, position, entry.OccurredAt, ct);
            trailer.SetCurrentYardId(null);
        }
        return;
    }

    // PASO 2: Verificación precisa con STContains
    Guid? newYardId = null;
    foreach (var yard in nearbyYards)
    {
        if (yard.Boundary.STContains(position) == 1)
        {
            newYardId = yard.Id;
            break;
        }
    }

    // PASO 3: Comparar con estado previo y generar transición
    var previousYardId = trailer.CurrentYardId;

    if (previousYardId != newYardId)
    {
        if (previousYardId == null && newYardId != null)
        {
            // Outside → Inside (entró al yard)
            await GenerateMovementEventAsync(trailer, MovementEventType.EnteredYard,
                newYardId.Value, position, entry.OccurredAt, ct);
        }
        else if (previousYardId != null && newYardId == null)
        {
            // Inside → Outside (salió del yard)
            await GenerateMovementEventAsync(trailer, MovementEventType.LeftYard,
                previousYardId.Value, position, entry.OccurredAt, ct);
        }
        else if (previousYardId != null && newYardId != null && previousYardId != newYardId)
        {
            // Inside yard A → Inside yard B (cambio entre yards adyacentes, raro)
            await GenerateMovementEventAsync(trailer, MovementEventType.LeftYard,
                previousYardId.Value, position, entry.OccurredAt, ct);
            await GenerateMovementEventAsync(trailer, MovementEventType.EnteredYard,
                newYardId.Value, position, entry.OccurredAt, ct);
        }

        trailer.SetCurrentYardId(newYardId);
    }
    else
    {
        // No hubo transición de yard. Si está parado dentro de un yard, evaluar StoppedAtYard.
        if (newYardId != null && entry.IsStopped && !trailer.WasStopped)
        {
            await GenerateMovementEventAsync(trailer, MovementEventType.StoppedAtYard,
                newYardId.Value, position, entry.OccurredAt, ct);
        }
    }

    // Siempre actualizar LastKnownPosition (cheap, en memoria)
    trailer.UpdateLastKnownPosition(position, entry.OccurredAt, newYardId);
    trailer.WasStopped = entry.IsStopped;
}
```

> **Volumen reducido a `MovementEvent`:** del ~1.8M posiciones recibidas/día, solo ~5% pasan el filtro de bbox, y de esas, solo las transiciones reales (~5%) generan `MovementEvent`. Total: **~25-45M filas/año** en `MovementEvent`, ~12 GB/año (sección 7.8 actualizada).

#### 14.9.13. Eventos de dominio publicados

| Evento | Disparado por | Consumidores |
|---|---|---|
| `TrailerEnteredYardEvent` | Pipeline al detectar `EnteredYard` | Outbox de integraciones (notifica al TMS), SignalR (actualiza tablero). |
| `TrailerLeftYardEvent` | Pipeline al detectar `LeftYard` | Idem. |
| `TrailerMovedToZoneEvent` | Pipeline al detectar `MovedToZone` | SignalR. |
| `GpsZoneMismatchAnomalyRaisedEvent` | AnomalyDetector | Outbox (alerta al `YardManager`), SignalR. |
| `UnexpectedMovementAnomalyRaisedEvent` | AnomalyDetector | Outbox (alerta al `YardManager`), SignalR. |

#### 14.9.14. Cliente de Samsara API (REST)

```csharp
public interface ISamsaraApiClient
{
    /// <summary>
    /// Obtiene posiciones GPS de los vehículos del cliente desde Samsara
    /// (endpoint /fleet/vehicles/locations).
    /// Usado por el polling de seguridad (sección 14.9.4).
    /// </summary>
    Task<SamsaraLocationsPage> GetVehicleLocationsAsync(
        string apiToken, string deviceTag, DateTime after, int limit, CancellationToken ct);

    /// <summary>
    /// Obtiene el catálogo de vehículos del cliente desde Samsara
    /// (endpoint /fleet/vehicles).
    /// Usado por el sync de catálogo de trailers (sección 14.9.17.5).
    /// </summary>
    Task<List<SamsaraVehicle>> GetAllVehiclesAsync(CancellationToken ct);

    /// <summary>
    /// Obtiene un vehículo específico desde Samsara.
    /// Usado por el auto-discovery cuando llega evento de DeviceId desconocido.
    /// </summary>
    Task<SamsaraVehicle?> GetVehicleAsync(string deviceId, CancellationToken ct);
}

public class SamsaraApiClient : ISamsaraApiClient
{
    private readonly HttpClient _http;

    public SamsaraApiClient(HttpClient http) { _http = http; }

    public async Task<SamsaraLocationsPage> GetVehicleLocationsAsync(
        string apiToken, string deviceTag, DateTime after, int limit, CancellationToken ct)
    {
        var url = $"/fleet/vehicles/locations?after={after:O}&tag={deviceTag}&limit={limit}";
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiToken);

        var resp = await _http.SendAsync(req, ct);

        if (resp.StatusCode == HttpStatusCode.TooManyRequests)
            throw new TransientIngestionException("Samsara rate limit reached");

        resp.EnsureSuccessStatusCode();
        var content = await resp.Content.ReadAsStringAsync(ct);
        return JsonSerializer.Deserialize<SamsaraLocationsPage>(content)!;
    }

    public async Task<List<SamsaraVehicle>> GetAllVehiclesAsync(CancellationToken ct)
    {
        // Implementación con paginación (Samsara devuelve cursor para siguiente página)
        var all = new List<SamsaraVehicle>();
        string? cursor = null;
        do
        {
            var url = cursor is null
                ? "/fleet/vehicles?limit=100"
                : $"/fleet/vehicles?limit=100&after={cursor}";
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            // ... auth + send + parse
            // ... append result.Vehicles to all
            // ... cursor = result.Pagination.EndCursor
        } while (cursor is not null);
        return all;
    }

    public async Task<SamsaraVehicle?> GetVehicleAsync(string deviceId, CancellationToken ct)
    {
        var url = $"/fleet/vehicles/{deviceId}";
        // ... implementación estándar GET con manejo de 404
        return null; // simplified
    }
}

public record SamsaraLocationsPage(List<SamsaraLocation> Locations, string? NextCursor);

public record SamsaraLocation(
    string VehicleId,
    string RecordId,
    DateTime RecordedAt,
    double Latitude,
    double Longitude,
    double? Speed,
    double? Heading,
    bool IsStopped
);

public record SamsaraVehicle(string Id, string Name, string? VehicleType, List<string> Tags);
```

##### Registro con Polly para retries

```csharp
builder.Services.AddHttpClient<ISamsaraApiClient, SamsaraApiClient>(c =>
{
    c.BaseAddress = new Uri("https://api.samsara.com");
    c.Timeout = TimeSpan.FromSeconds(30);
})
.AddPolicyHandler(GetRetryPolicy());

static IAsyncPolicy<HttpResponseMessage> GetRetryPolicy()
{
    return HttpPolicyExtensions
        .HandleTransientHttpError()
        .OrResult(msg => msg.StatusCode == HttpStatusCode.TooManyRequests)
        .WaitAndRetryAsync(3, retryAttempt =>
            TimeSpan.FromSeconds(Math.Pow(2, retryAttempt)));
}
```

#### 14.9.15. Métricas y observabilidad

OpenTelemetry traces y metrics específicos del worker:

```csharp
public static class SamsaraMetrics
{
    public static readonly Meter Meter = new("YMS.Samsara", "1.0.0");

    public static readonly Counter<long> EventsIngested = Meter.CreateCounter<long>(
        "yms_samsara_events_ingested_total", description: "Total events ingested into queue");

    public static readonly Counter<long> EventsProcessed = Meter.CreateCounter<long>(
        "yms_samsara_events_processed_total", description: "Total events processed by worker");

    public static readonly Counter<long> EventsFailed = Meter.CreateCounter<long>(
        "yms_samsara_events_failed_total", description: "Events that failed processing");

    public static readonly Histogram<double> ProcessingDurationMs = Meter.CreateHistogram<double>(
        "yms_samsara_processing_duration_ms", description: "Time to process one event");

    public static readonly UpDownCounter<long> QueueDepth = Meter.CreateUpDownCounter<long>(
        "yms_samsara_queue_depth", description: "Pending events in ingestion queue");
}
```

##### Alertas sugeridas

| Métrica | Umbral | Severidad |
|---|---|---|
| `yms_samsara_queue_depth > 5000` durante 10 min | warning | Backlog creciendo. |
| `yms_samsara_events_failed_total / yms_samsara_events_processed_total > 0.05` | warning | >5% de eventos fallan. |
| `yms_samsara_dead_letter_count_24h_increase > 100` | critical | Muchos eventos a dead letter. |
| Sin webhooks recibidos en 30 min | warning | Posible problema de conectividad con Samsara. |
| Polling job falla 3 veces consecutivas | critical | Credenciales o conectividad rota. |

#### 14.9.16. Tests recomendados

##### Unit tests del Pipeline

| Test | Verificar |
|---|---|
| `Pipeline_UnknownTrailer_SkipsEvent` | Eventos de dispositivos no registrados se descartan sin error. |
| `Pipeline_StaleEvent_SkipsEvent` | Eventos viejos se descartan. |
| `Pipeline_InvalidGps_ThrowsPermanent` | Coordenadas imposibles → PermanentIngestionException. |
| `Pipeline_DetectsEnteredYard_CreatesMovementEvent` | Trailer fuera → dentro genera MovementEvent. |
| `Pipeline_DetectsMovedToZone_CreatesMovementEvent` | Mismo yard + nueva zona. |
| `Pipeline_HeartbeatNoTransition_OnlyUpdatesLastPosition` | No genera MovementEvent. |
| `Pipeline_GpsMismatchOutsideTolerance_RaisesAnomaly` | Confirmado en zona A + GPS en zona B (>15m) = anomalía. |
| `Pipeline_GpsMismatchInsideTolerance_NoAnomaly` | Misma situación pero <15m = ignorar. |
| `Pipeline_ExistingOpenAnomaly_DoesNotDuplicate` | Una anomalía abierta no se duplica. |

##### Integration tests del Worker

| Test | Verificar |
|---|---|
| `Worker_ProcessesPendingEvents_InOrderByDevice` | Eventos del mismo device en orden cronológico. |
| `Worker_TransientFailure_MarksFailedWithBackoff` | NextAttemptAt aumenta tras error. |
| `Worker_PermanentFailure_MarksDeadLetter` | PermanentIngestionException → DeadLetter inmediato. |
| `Worker_5Failures_MarksDeadLetter` | Después de 5 reintentos transitorios. |

##### Tests del Webhook controller

| Test | Verificar |
|---|---|
| `Webhook_InvalidSignature_Returns401` | HMAC verificado correctamente. |
| `Webhook_DuplicateEventId_Returns200WithoutQueueing` | Cache de deduplicación funciona. |
| `Webhook_ValidEvent_QueuesAndReturns200Fast` | Latencia <200ms. |
| `Webhook_RaceCondition_DuplicatesHandledByDb` | Si dos requests simultáneos, UNIQUE en BD evita duplicados. |

##### Tests de Geofencing

| Test | Verificar |
|---|---|
| `Geofence_PointInsideYard_ReturnsYard` | Yard.Boundary.Contains funciona. |
| `Geofence_PointOutsideAllYards_ReturnsNull` | Sin yard. |
| `Geofence_FindsNearestZoneWithinTolerance` | OrderBy(Distance).First. |
| `Geofence_PointTooFarFromAnyZone_ReturnsNoZone` | Más allá de tolerancia. |

#### 14.9.17. Migración EF Core

```csharp
// Agregar a InitialSchema:

mb.CreateTable("SamsaraIngestionQueue", cols => new {
    Id = cols.Column<Guid>(),
    DeviceId = cols.Column<string>(maxLength: 80),
    EventType = cols.Column<string>(maxLength: 80),
    OccurredAt = cols.Column<DateTime>(),
    Payload = cols.Column<string>(type: "nvarchar(max)"),
    Source = cols.Column<string>(maxLength: 20),
    SamsaraEventId = cols.Column<string>(maxLength: 100),
    Status = cols.Column<string>(maxLength: 20),
    Attempts = cols.Column<int>(),
    LastAttemptAt = cols.Column<DateTime>(nullable: true),
    NextAttemptAt = cols.Column<DateTime>(nullable: true),
    LastError = cols.Column<string>(maxLength: 4000, nullable: true),
    ProcessedAt = cols.Column<DateTime>(nullable: true),
    // ... CreatedAt, UpdatedAt de AuditableEntity
});
mb.CreateIndex("UX_SamsaraIngestionQueue_DeviceOccurred",
    "SamsaraIngestionQueue", new[] { "DeviceId", "OccurredAt" }, unique: true);
mb.CreateIndex("IX_SamsaraIngestionQueue_StatusNextAttempt",
    "SamsaraIngestionQueue", new[] { "Status", "NextAttemptAt" },
    filter: "[Status] IN ('Pending','Failed')");
mb.CreateIndex("IX_SamsaraIngestionQueue_Cleanup",
    "SamsaraIngestionQueue", "ProcessedAt",
    filter: "[Status] = 'Completed'");

// Particionamiento de MovementEvent (sección 14.9.10 ya cubre el SQL)
```

##### Agregar a tabla 14.1.4 (orden de creación)

```
... (existentes)
24. SamsaraIngestionQueue            (sin FKs, idempotencia por UNIQUE)
```

#### 14.9.17.5. Sincronización del catálogo de trailers con Samsara

> **Sección agregada post-validación operativa.** El documento técnico previo asumía implícitamente que la tabla `Trailer` existía con su `SamsaraDeviceId` poblado, pero NO documentaba cómo se popula. Esta sección cubre el vacío con la estrategia híbrida elegida (sync masivo inicial + sync diario + edición manual).

##### Por qué se necesita esta sección

Cuando el sistema recibe un evento GPS de Samsara, busca el trailer correspondiente:

```csharp
var trailer = await _db.Trailers
    .FirstOrDefaultAsync(t => t.SamsaraDeviceId == entry.DeviceId, ct);
```

**¿Qué pasa si Samsara envía un evento de un device que NO existe en la tabla `Trailer` del YMS?** Sin esta sección, el sistema falla silenciosamente o crea ruido en logs. La estrategia híbrida documentada aquí resuelve este problema.

##### Estrategia híbrida (decisión post-validación)

El catálogo de trailers se mantiene con tres mecanismos complementarios:

1. **Sync masivo inicial** desde Samsara API (Sprint 14.5).
2. **Sync diario continuo** vía Hangfire job nocturno.
3. **Edición manual** desde yms-web por el rol Admin para atributos que Samsara no tiene.

##### Mecanismo 1: Sync masivo inicial

Una sola vez, durante Sprint 14.5 (ver 14.8 plan detallado), se ejecuta un import masivo desde Samsara:

```csharp
public class SamsaraTrailerInitialSyncService
{
    public async Task<InitialSyncReport> ExecuteAsync(
        SamsaraSyncOptions options, CancellationToken ct)
    {
        var report = new InitialSyncReport();

        // 1. Pedir todos los vehicles del cliente desde Samsara API
        var samsaraVehicles = await _samsara.GetAllVehiclesAsync(ct);
        report.TotalFromSamsara = samsaraVehicles.Count;

        // 2. Filtrar solo los que son trailers (no tractores, no autos)
        // Samsara distingue por vehicleType o tags configurados por el cliente
        var trailerCandidates = samsaraVehicles
            .Where(v => IsTrailer(v, options.TrailerFilters))
            .ToList();
        report.TrailersIdentified = trailerCandidates.Count;

        // 3. Para cada candidato, crear o actualizar en YMS
        foreach (var samsaraTrailer in trailerCandidates)
        {
            var existing = await _db.Trailers
                .FirstOrDefaultAsync(t => t.SamsaraDeviceId == samsaraTrailer.Id, ct);

            if (existing is null)
            {
                var newTrailer = Trailer.Create(
                    number: samsaraTrailer.Name,                    // ej. "ABC-1234"
                    samsaraDeviceId: samsaraTrailer.Id,
                    type: InferTypeFromTags(samsaraTrailer.Tags),
                    ownership: TrailerOwnership.Own,                 // los de Samsara son propios
                    isManuallyRegistered: false
                );
                _db.Trailers.Add(newTrailer);
                report.Created++;
            }
            else
            {
                // Update solo si cambió Name en Samsara
                if (existing.Number != samsaraTrailer.Name)
                {
                    existing.UpdateNumberFromSamsara(samsaraTrailer.Name);
                    report.Updated++;
                }
            }
        }

        await _db.SaveChangesAsync(ct);
        return report;
    }

    private bool IsTrailer(SamsaraVehicle v, TrailerFilters filters)
    {
        // Filtros configurables por cliente — opciones típicas:
        // - vehicleType == "trailer"
        // - tags incluye "trailer" o "remolque"
        // - name comienza con prefijo configurado (ej. "TRL-")
        // - Excluir tags como "tractor", "vehículo administrativo"
        return filters.IsMatch(v);
    }
}
```

**Filtros configurables (`TrailerFilters`):** importante porque Samsara puede tener vehículos que NO son trailers (tractores, autos administrativos, equipos de servicio). El cliente debe identificar el criterio para distinguir trailers en su flota:

```yaml
# appsettings.SamsaraSyncOptions
TrailerFilters:
  IncludeVehicleTypes: ["trailer"]      # null = no filtrar por tipo
  RequiredTags: []                       # tags que DEBE tener
  ExcludedTags: ["tractor", "company-car"] # tags que NO debe tener
  NamePrefix: null                       # ej. "TRL-" si aplica
  NameRegex: null                        # patrón complejo si aplica
```

##### Mecanismo 2: Sync diario continuo

Un job Hangfire nocturno (3am) detecta cambios:

```csharp
[Cron("0 3 * * *")]   // diario a las 3am
public class SamsaraTrailerDailySyncJob
{
    public async Task ExecuteAsync(CancellationToken ct)
    {
        var samsaraVehicles = await _samsara.GetAllVehiclesAsync(ct);
        var trailers = samsaraVehicles.Where(v => IsTrailer(v, _options.TrailerFilters));

        foreach (var samsaraTrailer in trailers)
        {
            var existing = await _db.Trailers
                .FirstOrDefaultAsync(t => t.SamsaraDeviceId == samsaraTrailer.Id, ct);

            if (existing is null)
            {
                // Trailer nuevo en Samsara → crear en YMS
                var newTrailer = Trailer.Create(
                    samsaraTrailer.Name, samsaraTrailer.Id,
                    InferTypeFromTags(samsaraTrailer.Tags),
                    TrailerOwnership.Own, false);
                _db.Trailers.Add(newTrailer);
                await _eventBus.PublishAsync(new TrailerDiscoveredFromSamsaraEvent(newTrailer.Id), ct);
            }
            else if (existing.Number != samsaraTrailer.Name)
            {
                // Cambió el nombre en Samsara → actualizar
                existing.UpdateNumberFromSamsara(samsaraTrailer.Name);
            }
        }

        // Detectar trailers que ya NO están en Samsara (baja)
        var samsaraIds = samsaraVehicles.Select(v => v.Id).ToHashSet();
        var ymsTrailersWithSamsara = await _db.Trailers
            .Where(t => t.SamsaraDeviceId != null && !t.IsDeleted)
            .ToListAsync(ct);

        foreach (var ymsTrailer in ymsTrailersWithSamsara)
        {
            if (!samsaraIds.Contains(ymsTrailer.SamsaraDeviceId!))
            {
                // Marcar como inactivo, NO eliminar (preservar histórico)
                ymsTrailer.MarkInactive("Trailer no encontrado en Samsara durante sync diario");
                await _eventBus.PublishAsync(
                    new TrailerMissingFromSamsaraEvent(ymsTrailer.Id), ct);
            }
        }

        await _db.SaveChangesAsync(ct);
    }
}
```

**¿Qué pasa cuando se detecta cambio?**

| Cambio detectado en Samsara | Acción en YMS |
|---|---|
| Trailer nuevo aparece | Crear `Trailer` con `IsManuallyRegistered = false`. Generar evento `TrailerDiscoveredFromSamsaraEvent` para que el Admin pueda revisarlo y completar atributos como `Type`. |
| Trailer existente cambió de nombre | Actualizar `Trailer.Number`. Audit log del cambio. |
| Trailer ya no aparece en Samsara | Marcar como **Inactivo** (NO eliminar para preservar histórico). Generar evento `TrailerMissingFromSamsaraEvent` para revisión humana. |
| Trailer YMS sin `SamsaraDeviceId` (manualmente registrado) | Sin acción — son visitantes sin GPS. |

##### Mecanismo 3: Edición manual desde yms-web

El Admin puede editar atributos del trailer que Samsara no provee directamente:

- `Type` (DryBox, Reefer, Flatbed, Tank, Other) — Samsara puede tener tags pero el cliente puede querer override.
- `Ownership` (Own, Vendor, Visitor) — clasificación operativa.
- `Notes` — observaciones del Admin.
- `IsActive` — desactivación manual de un trailer (ej. en mantenimiento prolongado).

**Lo que NO se puede editar manualmente** (es propiedad de Samsara):

- `SamsaraDeviceId` — viene de Samsara y es la llave de vinculación.
- `Number` — viene de Samsara como `Name` (porque Samsara es la fuente de verdad para identificación).

##### Manejo de eventos GPS de trailers no encontrados

Si llega un evento de Samsara con un `DeviceId` que NO existe en la tabla `Trailer` del YMS (ej. trailer recién comprado, sync diario aún no corrió):

```csharp
public async Task ProcessAsync(SamsaraIngestionQueueEntry entry, CancellationToken ct)
{
    var trailer = await _db.Trailers
        .FirstOrDefaultAsync(t => t.SamsaraDeviceId == entry.DeviceId, ct);

    if (trailer is null)
    {
        // Auto-discovery: crear trailer mínimo on-the-fly
        _logger.LogWarning(
            "Evento GPS de trailer no encontrado en catálogo. DeviceId: {DeviceId}. " +
            "Auto-creando entry. El sync diario completará atributos.", entry.DeviceId);

        // Crear trailer mínimo con datos básicos del evento Samsara
        // (DeviceId siempre disponible; Name puede no estar en el evento)
        var samsaraVehicle = await _samsara.GetVehicleAsync(entry.DeviceId, ct);

        trailer = Trailer.Create(
            number: samsaraVehicle?.Name ?? $"UNKNOWN-{entry.DeviceId}",
            samsaraDeviceId: entry.DeviceId,
            type: TrailerType.Other,           // default genérico
            ownership: TrailerOwnership.Own,
            isManuallyRegistered: false
        );
        _db.Trailers.Add(trailer);
        await _db.SaveChangesAsync(ct);

        // Notificar al Admin para que revise y complete atributos
        await _eventBus.PublishAsync(
            new TrailerAutoDiscoveredEvent(trailer.Id, entry.DeviceId), ct);
    }

    // Continuar procesamiento normal del evento
    await ProcessTransitionAsync(trailer, entry, ct);
}
```

**Beneficio:** el sistema nunca pierde eventos GPS por trailers desconocidos. El histórico se preserva incluso si hay desfase entre el sync diario y la realidad de Samsara.

##### Configuración inicial del cliente

Antes de Sprint 14.5 (sync inicial), el Admin debe definir:

1. **TrailerFilters** — criterios para distinguir trailers de otros vehículos en Samsara.
2. **Mapeo opcional de tags Samsara → TrailerType** del YMS (ej. tag "refrigerado" → Reefer).
3. **Política de auto-discovery** — ¿se crean trailers automáticamente al recibir eventos? (default: sí, con notificación al Admin).

Estas configuraciones viven en `appsettings.SamsaraSync.json` o tabla `SystemSetting` configurable desde yms-web.

##### Criterios de aceptación

- [ ] Sync inicial importa todos los trailers de Samsara aplicando filtros configurados.
- [ ] Sync diario detecta trailers nuevos, renombrados y desaparecidos.
- [ ] Eventos GPS de trailers desconocidos se manejan con auto-discovery (no se pierden).
- [ ] Admin recibe notificación cuando aparece trailer nuevo o desaparece trailer existente.
- [ ] Atributos editables manualmente (`Type`, `Ownership`, `Notes`) NO se sobreescriben con sync.
- [ ] Atributos de Samsara (`Number`, `SamsaraDeviceId`) NO se editan manualmente.

#### 14.9.18. Decisiones arquitectónicas registradas

| # | Decisión | Razón | Trade-off aceptado |
|---|---|---|---|
| 1 | **Geocerca solo en YMS, NO duplicada en Samsara (post-revisión)** | YMS es fuente única de verdad; mantenimiento simplificado; portabilidad de proveedor GPS; independencia operativa. | YMS procesa ~20x más mensajes que con eventos pre-procesados de Samsara; aceptable porque ~207 pos/seg en pico es trivial para SQL Server moderno. |
| 2 | Híbrido webhooks de VehicleLocations + polling | Webhooks dan baja latencia; polling cubre fallos. | Más complejidad operativa que cualquiera por separado. |
| 3 | Filtro espacial en dos pasos (bbox + STContains) | Bounding box descarta >95% de posiciones en microsegundos antes de hacer STContains preciso. | Requiere mantener bounding box pre-calculado por yard (recomputable on-publish de layout). |
| 4 | Cola intermedia `SamsaraIngestionQueue` | Desacopla recepción de procesamiento; webhook responde rápido (<200ms); worker procesa con sus propios tiempos. | Una tabla más; complejidad pequeña. |
| 5 | Idempotencia por `(DeviceId, OccurredAt)` UNIQUE | Webhooks pueden duplicarse, polling puede reenviar. UNIQUE en BD garantiza no duplicación. | Si dos posiciones genuinas del mismo device tienen el mismo timestamp exacto, una se descarta (rarísimo en GPS). |
| 6 | Worker como `BackgroundService` (no Hangfire) | Loop continuo más eficiente que jobs para ingestion de alta frecuencia. | Ocupa una zona de hosted service del proceso. |
| 7 | Procesamiento serial por device | Las transiciones de un trailer deben procesarse en orden cronológico. | No paralelización dentro del mismo device; aceptable. |
| 8 | Heartbeats no generan MovementEvent | Solo actualizar LastKnownPosition; reduce volumen ~95%. | Histórico de posición exacta solo en transiciones; aceptable porque el negocio se preocupa por transiciones. |
| 9 | Anomaly detection automática con tolerancia configurable | GPS comerciales tienen 2-15m de imprecisión; tolerancia evita falsos positivos. | Si la tolerancia se configura mal, se pierden anomalías reales o se generan falsas. |
| 10 | Particionamiento de `MovementEvent` por mes | Performance escalable a años de datos. | Mantenimiento mensual de particiones (job automatizado). |
| 11 | Mantener `MovementEvent` indefinidamente | Requisito explícito de auditoría. | Crecimiento de BD; mitigado con particionamiento. |
| 12 | Backoff exponencial con dead-letter tras 5 reintentos | Estándar para colas. | Eventos en DeadLetter requieren intervención manual; aceptable. |
| 13 | Tolerancia GPS sobreescribible por yard | Patios distintos tienen densidades de zona distintas. | Configuración adicional; documentado. |
| 14 | Cache de tolerancia GPS por yard (10 min TTL) | Evita query a Setting en cada anomaly check. | Cambios de tolerancia tardan hasta 10 min en aplicarse. |
| 15 | Cliente HTTP de Samsara con Polly retries | Robustez automática contra fallos transitorios. | Dependencia adicional; estándar. |

#### 14.9.19. Criterios de aceptación

- [ ] Webhook controller valida HMAC correctamente y rechaza firmas inválidas con 401.
- [ ] Webhook responde en <200ms (encola y devuelve sin procesar).
- [ ] Deduplicación funciona: webhook duplicado no genera segundo registro.
- [ ] Polling cada 5 min funciona aunque webhook esté caído.
- [ ] Worker procesa eventos en orden cronológico por device.
- [ ] **Filtro espacial en dos pasos funciona:** posiciones lejos del yard se descartan en microsegundos por bbox; solo cercanas pasan a STContains.
- [ ] **Detección local de transiciones funciona:** outside → inside genera EnteredYard; inside → outside genera LeftYard.
- [ ] Heartbeats (posiciones sin transición) actualizan `LastKnownPosition` sin generar MovementEvent.
- [ ] Anomalías GPS↔zona se generan solo fuera de tolerancia.
- [ ] No se duplican anomalías abiertas para el mismo trailer.
- [ ] Reintentos con backoff funcionan (30s, 2min, 10min, 1h, 6h).
- [ ] Tras 5 reintentos, evento va a DeadLetter y se alerta.
- [ ] Particionamiento de MovementEvent activo desde InitialSchema.
- [ ] Job de mantenimiento mensual de particiones registrado en Hangfire.
- [ ] Cleanup nocturno de queue Completed (>7d) funciona.
- [ ] Métricas OpenTelemetry expuestas y consumibles.
- [ ] Tests E2E con Samsara mock pasan en CI.

### ✅ 14.11. Outbox offline del cliente (PWA móvil)

> Esta sección define **cómo la PWA del personal de patio opera cuando no hay red**, garantizando que ninguna operación crítica se pierda y que la sincronización con el servidor sea confiable.
>
> **Decisiones tomadas:**
> - **Alcance:** solo operaciones críticas (registrar entrada en zona, confirmar zona, registrar salida) funcionan offline. El resto requiere red.
> - **Conflictos:** cuando una operación encolada choca con el estado del servidor, se muestra al personal de patio con información actualizada y dos opciones (re-asignar o descartar).
> - **Caducidad del cache:** 8 horas. Tras ese tiempo sin sincronizar, el personal de patio no puede hacer operaciones críticas hasta reconectar.

#### 14.11.1. El problema y la estrategia

El personal de patio en campo tiene cortes de red esporádicos. Si la app se bloquea cada vez que pierde señal, el personal de patio deja de usarla y vuelve a métodos manuales. El sistema falla.

**Estrategia: outbox local + idempotencia + sincronización en background.**

```
┌────────────────────────────────────────────────────────────────────┐
│  PWA Móvil (Angular + Service Worker)                               │
│                                                                     │
│  ┌─────────────────────┐  ┌──────────────────────────────────────┐│
│  │  UI (componentes)   │  │  IndexedDB (Dexie)                   ││
│  │                     │  │  - pendingOperations (cola)          ││
│  │  - Tablero         │  │  - cachedTrailers (read cache)       ││
│  │  - Detalle zona    │  │  - cachedZones (read cache)          ││
│  │  - Confirmar QR    │  │  - syncMetadata (last sync, status)  ││
│  └──────────┬──────────┘  └──────────────────────────────────────┘│
│             │                            ▲                          │
│             ▼                            │                          │
│  ┌────────────────────────────────────────────────────────────────┐│
│  │  OutboxService                                                  ││
│  │  - enqueue(op): guarda en IndexedDB con Idempotency-Key        ││
│  │  - syncNow(): intenta drenar la cola                           ││
│  │  - reconcile(): resuelve conflictos del servidor                ││
│  └────────────────────────────────────────────────────────────────┘│
│             │                                                        │
└─────────────┼────────────────────────────────────────────────────────┘
              │
              │ POST con Idempotency-Key
              ▼
┌────────────────────────────────────────────────────────────────────┐
│  Servidor                                                           │
│  - Idempotency middleware (sección 14.2.10) rechaza duplicados     │
│  - Domain handlers procesan o devuelven conflicto                   │
│  - Response: 200 (éxito) | 409 (conflicto) | 422 (validación)      │
└────────────────────────────────────────────────────────────────────┘
```

#### 14.11.2. Operaciones que funcionan offline

| Operación | Endpoint | Comportamiento offline |
|---|---|---|
| **Registrar entrada en zona a remolque** | `POST /api/v1/yards/{id}/assignments` | Encola; UI marca zona como "asignado (pendiente de sincronizar)" |
| **Confirmar asignación con QR** | `POST /api/v1/assignments/{id}/confirm` | Encola; UI marca como "confirmado (pendiente)" |
| **Liberar asignación** | `POST /api/v1/assignments/{id}/release` | Encola; UI marca zona como "liberado (pendiente)" |
| **Reportar anomalía simple** | `POST /api/v1/anomalies` | Encola; UI marca como "reportada (pendiente)" |

##### Operaciones que NO funcionan offline

Si el personal de patio intenta una de las siguientes sin red, la UI muestra "Esta operación requiere conexión":

- Login / cambio de password.
- Búsqueda de remolques (depende de cache; ver 14.11.4).
- Ver histórico de un remolque.
- Resolver anomalía existente (puede haber detalles en servidor que el personal de patio no tiene).
- Ver dashboards o KPIs.

> **Por qué excluir "Reportar anomalía simple" no fue trivial:** considerada al final como crítica porque el personal de patio puede detectar un trailer dañado o una zona bloqueado y necesita registrarlo en el momento. Si esperara a tener red, lo olvidaría.

#### 14.11.3. Modelo de IndexedDB

##### Schema con Dexie.js

```typescript
// libs/data-access/offline/database.ts
import Dexie, { Table } from 'dexie';

export interface PendingOperation {
  id: string;                       // UUID generado en cliente
  clientUuid: string;               // Idempotency-Key (mismo que id)
  operationType: 'RegisterEntry' | 'ConfirmAssignment' | 'RegisterExit' | 'ReportAnomaly';
  endpoint: string;                 // ruta del endpoint
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  payload: any;                     // body de la request
  createdAt: number;                // timestamp ms
  attempts: number;
  lastAttemptAt?: number;
  lastError?: string;
  status: 'Pending' | 'Syncing' | 'Failed' | 'Conflict' | 'Synced';
  conflictDetails?: ConflictDetails;
  userId: string;                   // quién la creó (para multi-usuario en mismo dispositivo)
}

export interface ConflictDetails {
  serverStatus: number;             // 409, 422
  errorCode: string;                // ej. 'Zone.AlreadyOccupied'
  errorMessage: string;
  serverState?: any;                // estado actual del recurso según servidor
  detectedAt: number;
}

export interface CachedTrailer {
  id: string;
  number: string;
  status: string;
  currentYardId?: string;
  currentZoneCode?: string;
  type: string;
  ownership: string;
  cachedAt: number;
}

export interface CachedZone {
  id: string;
  code: string;
  zoneCode: string;
  status: string;
  yardId: string;
  layoutVersionId: string;
  currentAssignmentId?: string;
  currentTrailerNumber?: string;    // denormalización para mostrar en tablero offline
  cachedAt: number;
}

export interface SyncMetadata {
  key: string;                      // 'lastFullSync', 'lastBoardSync', 'cacheVersion'
  value: any;
  updatedAt: number;
}

export class OfflineDatabase extends Dexie {
  pendingOperations!: Table<PendingOperation, string>;
  cachedTrailers!: Table<CachedTrailer, string>;
  cachedZones!: Table<CachedZone, string>;
  syncMetadata!: Table<SyncMetadata, string>;

  constructor() {
    super('YmsOfflineDb');
    this.version(1).stores({
      pendingOperations: 'id, status, createdAt, userId, [status+createdAt]',
      cachedTrailers: 'id, number, currentYardId, cachedAt',
      cachedZones: 'id, [yardId+code], status, cachedAt',
      syncMetadata: 'key'
    });
  }
}

export const db = new OfflineDatabase();
```

> **Sobre los índices compuestos:**
> - `[status+createdAt]` en `pendingOperations`: permite query rápida "siguiente operación pending ordenada por antigüedad".
> - `[yardId+code]` en `cachedZones`: lookup por código de zona dentro de un yard (común en escaneo QR).

#### 14.11.4. Cache local de lectura

##### Qué se cachea

| Datos | Cuándo se actualiza | TTL antes de stale |
|---|---|---|
| **Tablero del yard activo** (todos las zonas con sus asignaciones) | Al abrir la app, al cambiar de yard, cada 60s mientras hay red | 8 horas |
| **Lista de remolques en yard activo** | Junto al tablero | 8 horas |
| **Layout activo** (zonas + zonas con polígonos) | Al cambiar de yard, al detectar nueva versión publicada | Ilimitado mientras la versión sea la activa |

##### Servicio de cache

```typescript
// libs/data-access/offline/cache.service.ts
@Injectable({ providedIn: 'root' })
export class OfflineCacheService {
  private readonly STALE_THRESHOLD_MS = 8 * 60 * 60 * 1000;

  async cacheBoardSnapshot(yardId: string, zones: ZoneDto[], trailers: TrailerDto[]): Promise<void> {
    const now = Date.now();
    await db.transaction('rw', [db.cachedZones, db.cachedTrailers, db.syncMetadata], async () => {
      // Reemplazar zonas de este yard
      await db.cachedZones.where('yardId').equals(yardId).delete();
      await db.cachedZones.bulkAdd(zones.map(s => ({ ...s, cachedAt: now })));

      // Reemplazar trailers de este yard
      await db.cachedTrailers.where('currentYardId').equals(yardId).delete();
      await db.cachedTrailers.bulkAdd(trailers.map(t => ({ ...t, cachedAt: now })));

      await db.syncMetadata.put({
        key: `lastBoardSync:${yardId}`,
        value: now,
        updatedAt: now
      });
    });
  }

  async getCachedBoard(yardId: string): Promise<{ zones: CachedZone[]; trailers: CachedTrailer[]; isStale: boolean } | null> {
    const meta = await db.syncMetadata.get(`lastBoardSync:${yardId}`);
    if (!meta) return null;

    const lastSync = meta.value as number;
    const isStale = Date.now() - lastSync > this.STALE_THRESHOLD_MS;

    const [zones, trailers] = await Promise.all([
      db.cachedZones.where('yardId').equals(yardId).toArray(),
      db.cachedTrailers.where('currentYardId').equals(yardId).toArray()
    ]);

    return { zonas, trailers, isStale };
  }

  async clearStaleCache(): Promise<void> {
    const threshold = Date.now() - this.STALE_THRESHOLD_MS;
    await db.cachedTrailers.where('cachedAt').below(threshold).delete();
    await db.cachedZones.where('cachedAt').below(threshold).delete();
  }

  async invalidateCacheForYard(yardId: string): Promise<void> {
    await db.transaction('rw', [db.cachedZones, db.cachedTrailers, db.syncMetadata], async () => {
      await db.cachedZones.where('yardId').equals(yardId).delete();
      await db.cachedTrailers.where('currentYardId').equals(yardId).delete();
      await db.syncMetadata.delete(`lastBoardSync:${yardId}`);
    });
  }
}
```

#### 14.11.5. Servicio de outbox

```typescript
// libs/data-access/offline/outbox.service.ts
import { v7 as uuidv7 } from 'uuid';

@Injectable({ providedIn: 'root' })
export class OutboxService {
  private readonly _pendingCount = signal(0);
  private readonly _conflictCount = signal(0);
  private readonly _syncing = signal(false);

  readonly pendingCount = this._pendingCount.asReadonly();
  readonly conflictCount = this._conflictCount.asReadonly();
  readonly syncing = this._syncing.asReadonly();

  constructor(
    private http: HttpClient,
    private auth: AuthService,
    private cache: OfflineCacheService,
    private network: NetworkStatusService
  ) {
    this.refreshCounts();
    // Sync automático cuando recupere conexión
    this.network.online$.pipe(filter(o => o)).subscribe(() => this.syncNow());
    // Sync periódico cada 30s mientras hay conexión
    interval(30_000).pipe(filter(() => this.network.isOnline())).subscribe(() => this.syncNow());
  }

  /**
   * Encola una operación. La UI debe asumir éxito optimista.
   * Si después rebota, OutboxService notifica al personal de patio (ver reconcile).
   */
  async enqueue(params: {
    operationType: PendingOperation['operationType'];
    endpoint: string;
    method: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    payload: any;
  }): Promise<string> {
    const id = uuidv7();
    const userId = this.auth.user()?.id ?? 'unknown';

    const op: PendingOperation = {
      id,
      clientUuid: id,
      operationType: params.operationType,
      endpoint: params.endpoint,
      method: params.method,
      payload: params.payload,
      createdAt: Date.now(),
      attempts: 0,
      status: 'Pending',
      userId
    };

    await db.pendingOperations.add(op);
    this.refreshCounts();

    // Intento de sync inmediato si hay red
    if (this.network.isOnline()) {
      this.syncNow();   // fire-and-forget
    }

    return id;
  }

  /**
   * Intenta drenar la cola. No falla si está syncing en paralelo (mutex).
   */
  async syncNow(): Promise<void> {
    if (this._syncing()) return;
    if (!this.network.isOnline()) return;

    this._syncing.set(true);
    try {
      // Obtener operaciones Pending o Failed (reintentos)
      const ops = await db.pendingOperations
        .where('status').anyOf(['Pending', 'Failed'])
        .sortBy('createdAt');

      for (const op of ops) {
        if (!this.network.isOnline()) break;   // perdimos red en medio

        await this.dispatchOne(op);
      }
    } finally {
      this._syncing.set(false);
      this.refreshCounts();
    }
  }

  private async dispatchOne(op: PendingOperation): Promise<void> {
    await db.pendingOperations.update(op.id, {
      status: 'Syncing',
      attempts: op.attempts + 1,
      lastAttemptAt: Date.now()
    });

    try {
      const resp = await firstValueFrom(this.http.request(op.method, op.endpoint, {
        body: op.payload,
        headers: {
          'Idempotency-Key': op.clientUuid,
          'X-Client-Operation-Type': op.operationType
        },
        observe: 'response'
      }));

      // Éxito: marcar como Synced y eliminar del IndexedDB tras unos segundos
      await db.pendingOperations.update(op.id, { status: 'Synced' });
      // Cleanup tras delay para que la UI alcance a mostrar el cambio
      setTimeout(() => db.pendingOperations.delete(op.id), 5000);

    } catch (err) {
      const httpErr = err as HttpErrorResponse;

      if (httpErr.status === 409) {
        // Conflicto: marcar y notificar al personal de patio
        await db.pendingOperations.update(op.id, {
          status: 'Conflict',
          conflictDetails: {
            serverStatus: 409,
            errorCode: httpErr.error?.title ?? 'Conflict',
            errorMessage: httpErr.error?.detail ?? 'La operación entró en conflicto.',
            serverState: httpErr.error?.metadata,
            detectedAt: Date.now()
          },
          lastError: `409: ${httpErr.error?.detail}`
        });
      } else if (httpErr.status === 422) {
        // Validación falló: error permanente, marcar Failed con detalle
        await db.pendingOperations.update(op.id, {
          status: 'Failed',
          lastError: `422: ${httpErr.error?.detail}`
        });
      } else if (httpErr.status === 401) {
        // Auth falló: detener todo el sync, AuthService manejará el refresh
        await db.pendingOperations.update(op.id, {
          status: 'Pending',
          lastError: '401: token expirado, reintentar tras refresh'
        });
        throw err;   // sale del loop de sync
      } else if (httpErr.status === 0 || httpErr.status >= 500) {
        // Red caída o error servidor: dejar Pending para reintento
        await db.pendingOperations.update(op.id, {
          status: 'Pending',
          lastError: `${httpErr.status}: ${httpErr.message}`
        });
      } else {
        // Otro 4xx (400, 403, 404): permanente
        await db.pendingOperations.update(op.id, {
          status: 'Failed',
          lastError: `${httpErr.status}: ${httpErr.error?.detail ?? httpErr.message}`
        });
      }
    }
  }

  /**
   * Operaciones en conflicto que requieren atención del personal de patio.
   */
  async getConflicts(): Promise<PendingOperation[]> {
    return db.pendingOperations.where('status').equals('Conflict').toArray();
  }

  /**
   * El personal de patio eligió reintentar la operación tras ver el conflicto.
   * Se requeue con un nuevo Idempotency-Key (es operación distinta lógicamente).
   */
  async retryConflict(opId: string, newPayload?: any): Promise<void> {
    const op = await db.pendingOperations.get(opId);
    if (!op) return;

    const newId = uuidv7();
    await db.transaction('rw', db.pendingOperations, async () => {
      await db.pendingOperations.add({
        ...op,
        id: newId,
        clientUuid: newId,
        payload: newPayload ?? op.payload,
        createdAt: Date.now(),
        attempts: 0,
        status: 'Pending',
        conflictDetails: undefined,
        lastError: undefined
      });
      await db.pendingOperations.delete(opId);
    });

    this.refreshCounts();
    this.syncNow();
  }

  /**
   * El personal de patio eligió descartar la operación tras ver el conflicto.
   */
  async discardConflict(opId: string): Promise<void> {
    await db.pendingOperations.delete(opId);
    this.refreshCounts();
  }

  /**
   * Para debugging y vista de admin: lista todas las pendientes/fallidas/conflicto.
   */
  async getAll(): Promise<PendingOperation[]> {
    return db.pendingOperations
      .where('status').anyOf(['Pending', 'Failed', 'Conflict'])
      .reverse().sortBy('createdAt');
  }

  private async refreshCounts(): Promise<void> {
    const [pending, conflict] = await Promise.all([
      db.pendingOperations.where('status').anyOf(['Pending', 'Failed']).count(),
      db.pendingOperations.where('status').equals('Conflict').count()
    ]);
    this._pendingCount.set(pending);
    this._conflictCount.set(conflict);
  }
}
```

#### 14.11.6. Servicio de estado de red

```typescript
// libs/data-access/offline/network-status.service.ts
@Injectable({ providedIn: 'root' })
export class NetworkStatusService {
  private readonly _online = signal(navigator.onLine);
  readonly online = this._online.asReadonly();
  readonly online$ = toObservable(this._online);

  isOnline(): boolean { return this._online(); }

  constructor() {
    fromEvent(window, 'online').subscribe(() => {
      this._online.set(true);
    });
    fromEvent(window, 'offline').subscribe(() => {
      this._online.set(false);
    });

    // Detección activa: ping ligero al servidor cada 30s para detectar
    // "internet aparente" (WiFi conectado pero sin acceso real)
    interval(30_000).pipe(
      switchMap(() => this.pingServer()),
    ).subscribe(reachable => this._online.set(reachable));
  }

  private async pingServer(): Promise<boolean> {
    try {
      // Endpoint ligero del propio backend
      await fetch('/api/v1/health', { method: 'HEAD', cache: 'no-store' });
      return true;
    } catch {
      return false;
    }
  }
}
```

> **Por qué `navigator.onLine` no basta:** indica si hay red local (WiFi/celular conectado), pero no si el servidor es alcanzable. El ping cada 30s detecta cuando hay WiFi sin internet real.

#### 14.11.7. Service Worker y Background Sync

##### Registro del Service Worker

```typescript
// apps/yms-mobile/src/main.ts
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js')
    .then(reg => console.log('SW registered:', reg))
    .catch(err => console.error('SW registration failed:', err));
}
```

##### Service Worker (con Workbox)

```typescript
// apps/yms-mobile/src/sw.ts
import { precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { NetworkFirst, CacheFirst } from 'workbox-strategies';
import { Queue } from 'workbox-background-sync';

declare const self: ServiceWorkerGlobalScope;

precacheAndRoute(self.__WB_MANIFEST);   // assets de la app

// Background Sync para operaciones críticas que no pudieron enviarse
const outboxQueue = new Queue('yms-outbox-queue', {
  maxRetentionTime: 24 * 60,   // 24 horas en minutos
  onSync: async ({ queue }) => {
    let entry;
    while ((entry = await queue.shiftRequest())) {
      try {
        await fetch(entry.request);
      } catch (err) {
        await queue.unshiftRequest(entry);
        throw err;   // workbox reintentará después
      }
    }
  }
});

// Cache de assets de Esri tiles (pesados, raramente cambian)
registerRoute(
  ({ url }) => url.hostname === 'server.arcgisonline.com',
  new CacheFirst({
    cacheName: 'esri-tiles',
    plugins: [{
      cacheWillUpdate: async ({ response }) =>
        response.status === 200 ? response : null
    }]
  })
);

// Network First para datos de la API (con fallback a IndexedDB manejado en cliente)
registerRoute(
  ({ url }) => url.pathname.startsWith('/api/v1/yards/') && url.pathname.endsWith('/board'),
  new NetworkFirst({
    cacheName: 'api-board',
    networkTimeoutSeconds: 5
  })
);
```

> **Nota sobre la decisión de no usar Background Sync API directamente:** Workbox la usa internamente cuando aplica. La estrategia principal de outbox sigue siendo en el hilo principal (servicio Angular) porque permite mostrar UI rica de conflictos. El SW es complemento para escenarios donde el browser está cerrado.

#### 14.11.8. UI: indicadores y resolución de conflictos

##### Banner persistente de estado

```typescript
// libs/features/mobile-shell/components/sync-status-banner.component.ts
@Component({
  selector: 'yms-sync-status-banner',
  standalone: true,
  template: `
    <div class="banner" [class.offline]="!online()" [class.conflict]="conflicts() > 0"
         *ngIf="!online() || pending() > 0 || conflicts() > 0">
      @if (!online()) {
        <yms-icon name="wifi-off"/>
        <span>Sin conexión · {{ pending() }} pendiente(s)</span>
      } @else if (syncing()) {
        <yms-icon name="sync" class="spin"/>
        <span>Sincronizando {{ pending() }}...</span>
      } @else if (conflicts() > 0) {
        <yms-icon name="alert-triangle"/>
        <span>{{ conflicts() }} conflicto(s) requieren tu atención</span>
        <button (click)="openConflicts()">Resolver</button>
      } @else if (pending() > 0) {
        <yms-icon name="cloud-upload"/>
        <span>{{ pending() }} pendiente(s) por sincronizar</span>
      }
    </div>
  `
})
export class SyncStatusBannerComponent {
  online = inject(NetworkStatusService).online;
  outbox = inject(OutboxService);
  pending = this.outbox.pendingCount;
  conflicts = this.outbox.conflictCount;
  syncing = this.outbox.syncing;

  openConflicts() {
    this.router.navigate(['/conflicts']);
  }
}
```

##### Página de resolución de conflictos

```typescript
@Component({
  selector: 'yms-conflicts-page',
  standalone: true,
  template: `
    <yms-page-header title="Conflictos pendientes"/>

    @if (conflicts().length === 0) {
      <yms-empty-state icon="check-circle" message="No hay conflictos pendientes"/>
    }

    @for (op of conflicts(); track op.id) {
      <yms-conflict-card [operation]="op"
                         (retry)="onRetry(op, $event)"
                         (discard)="onDiscard(op)"/>
    }
  `
})
export class ConflictsPageComponent {
  outbox = inject(OutboxService);
  conflicts = signal<PendingOperation[]>([]);

  async ngOnInit() {
    this.conflicts.set(await this.outbox.getConflicts());
  }

  async onRetry(op: PendingOperation, newPayload: any) {
    await this.outbox.retryConflict(op.id, newPayload);
    this.conflicts.set(await this.outbox.getConflicts());
  }

  async onDiscard(op: PendingOperation) {
    if (await this.confirm.show('¿Descartar esta operación? No se enviará al servidor.')) {
      await this.outbox.discardConflict(op.id);
      this.conflicts.set(await this.outbox.getConflicts());
    }
  }
}
```

##### Card de conflicto específico

```typescript
@Component({
  selector: 'yms-conflict-card',
  standalone: true,
  template: `
    <article class="conflict-card">
      <header>
        <yms-icon name="alert-triangle"/>
        <h3>{{ titleFor(operation.operationType) }}</h3>
        <time>{{ operation.createdAt | dateAgo }}</time>
      </header>

      <p class="error-message">{{ operation.conflictDetails?.errorMessage }}</p>

      @switch (operation.conflictDetails?.errorCode) {
        @case ('Zone.AlreadyOccupied') {
          <div class="server-state">
            <strong>Estado actual de la zona:</strong>
            <p>{{ zoneCode() }} está asignado a {{ currentTrailer() }} desde {{ assignedAt() | datetime }}.</p>
          </div>
          <div class="actions">
            <button (click)="retryWithDifferentZone()" type="primary">
              Asignar a otro zona
            </button>
            <button (click)="discard.emit()" type="secondary">
              Descartar mi asignación
            </button>
          </div>
        }
        @case ('Assignment.AlreadyConfirmed') {
          <p>Otro miembro del personal de patio ya confirmó esta asignación.</p>
          <button (click)="discard.emit()">Entendido</button>
        }
        @case ('Assignment.NotFound') {
          <p>La asignación fue liberada por otro miembro del personal de patio antes de tu confirmación.</p>
          <button (click)="discard.emit()">Entendido</button>
        }
        @default {
          <details>
            <summary>Detalles técnicos</summary>
            <pre>{{ operation | json }}</pre>
          </details>
          <button (click)="discard.emit()">Descartar</button>
        }
      }
    </article>
  `
})
export class ConflictCardComponent {
  @Input({ required: true }) operation!: PendingOperation;
  @Output() retry = new EventEmitter<any>();
  @Output() discard = new EventEmitter<void>();

  // ... helpers para mostrar estado del servidor ...
}
```

#### 14.11.9. Integración con flujos existentes

##### Registrar entrada en zona (flujo del personal de patio)

```typescript
// libs/features/yard-board/services/assignment.service.ts
@Injectable({ providedIn: 'root' })
export class AssignmentService {
  constructor(
    private outbox: OutboxService,
    private cache: OfflineCacheService,
    private network: NetworkStatusService,
    private store: BoardStore
  ) {}

  async registerEntry(yardId: string, trailerId: string, zoneId: string): Promise<void> {
    const operationId = uuidv7();

    // 1. Update optimista del store (UI muestra cambio inmediato)
    this.store.applyOptimisticAssignment({
      operationId,
      yardId, trailerId, zoneId,
      pending: true
    });

    // 2. Encolar en outbox
    await this.outbox.enqueue({
      operationType: 'RegisterEntry',
      endpoint: `/api/v1/yards/${yardId}/assignments`,
      method: 'POST',
      payload: { trailerId, zoneId, source: 'Manual' }
    });

    // 3. Si hay red, OutboxService.syncNow() ya se disparó automáticamente
    //    En cualquier caso, el banner de estado refleja el pendiente
  }

  async confirmAssignment(assignmentId: string, qrToken: string): Promise<void> {
    this.store.markAssignmentConfirming(assignmentId);

    await this.outbox.enqueue({
      operationType: 'ConfirmAssignment',
      endpoint: `/api/v1/assignments/${assignmentId}/confirm`,
      method: 'POST',
      payload: { qrToken }
    });
  }

  async releaseAssignment(assignmentId: string, reason?: string): Promise<void> {
    this.store.markAssignmentReleasing(assignmentId);

    await this.outbox.enqueue({
      operationType: 'RegisterExit',
      endpoint: `/api/v1/assignments/${assignmentId}/release`,
      method: 'POST',
      payload: { reason }
    });
  }
}
```

##### Tablero del personal de patio con cache

```typescript
@Injectable({ providedIn: 'root' })
export class BoardLoaderService {
  constructor(
    private http: HttpClient,
    private cache: OfflineCacheService,
    private network: NetworkStatusService
  ) {}

  /**
   * Carga el tablero. Si hay red, intenta primero el servidor con timeout corto.
   * Si falla o no hay red, cae a cache.
   */
  async loadBoard(yardId: string): Promise<{ data: BoardData; isFromCache: boolean; isStale: boolean }> {
    if (this.network.isOnline()) {
      try {
        const data = await firstValueFrom(
          this.http.get<BoardData>(`/api/v1/yards/${yardId}/board`).pipe(timeout(5000))
        );
        // Actualizar cache para el siguiente offline
        await this.cache.cacheBoardSnapshot(yardId, data.zones, data.trailers);
        return { data, isFromCache: false, isStale: false };
      } catch {
        // Fall through to cache
      }
    }

    const cached = await this.cache.getCachedBoard(yardId);
    if (cached) {
      return {
        data: { zones: cached.zones, trailers: cached.trailers } as any,
        isFromCache: true,
        isStale: cached.isStale
      };
    }

    throw new Error('No hay datos disponibles ni en servidor ni en cache.');
  }
}
```

#### 14.11.10. Integración con el servidor

El servidor procesa requests con `Idempotency-Key` (sección 14.2.10) lo cual permite que retries no dupliquen efectos. La sección 14.11 confía en que ese middleware funciona correctamente.

##### Códigos de error que el servidor debe devolver

| Situación | HTTP | Body |
|---|---|---|
| Asignación creada con éxito | 201 | `{ id, ... }` |
| Zone ya asignado a otro trailer | 409 | `{ title: "Zone.AlreadyOccupied", detail: "...", metadata: { currentTrailerNumber, assignedAt, ... } }` |
| Trailer ya asignado a otro zona | 409 | `{ title: "Trailer.AlreadyAssigned", ... }` |
| Idempotency-Key duplicada con misma operación | 200 (idem) | mismo body que el original |
| Idempotency-Key duplicada con operación diferente | 409 | `{ title: "Idempotency.Conflict", ... }` |
| Validación de payload falla | 422 | `{ title: "Validation.Failed", errors: [...] }` |
| Token expirado | 401 | (vacío) |

##### Validación pre-encolar en cliente

Para evitar encolar operaciones que claramente fallarán, hacemos validación local básica antes de `outbox.enqueue()`:

```typescript
async registerEntry(yardId: string, trailerId: string, zoneId: string): Promise<void> {
  // Validación pre-encolar contra cache local
  const cachedZone = await db.cachedZones.get(zoneId);
  if (cachedZone && cachedZone.status !== 'Available') {
    // Avisar inmediatamente al personal de patio, no encolar
    throw new ZoneNotAvailableError(cachedZone.code, cachedZone.status);
  }

  const cachedTrailer = await db.cachedTrailers.get(trailerId);
  if (cachedTrailer && cachedTrailer.currentZoneCode) {
    throw new TrailerAlreadyAssignedError(cachedTrailer.number, cachedTrailer.currentZoneCode);
  }

  // OK: encolar
  // ...
}
```

> Esta validación es **best-effort** (los datos del cache pueden estar desactualizados). El servidor sigue siendo la línea de defensa final.

#### 14.11.11. Manejo de cache stale

Cuando el personal de patio intenta hacer una operación crítica con cache stale (>8h sin sincronizar):

```typescript
async checkBeforeOperation(operation: 'RegisterEntry' | 'ConfirmAssignment' | 'RegisterExit'): Promise<void> {
  const yardId = this.currentYardId();
  const cached = await this.cache.getCachedBoard(yardId);

  if (cached?.isStale && !this.network.isOnline()) {
    throw new CacheStaleError(
      'Tus datos tienen más de 8 horas sin sincronizar. ' +
      'Conéctate a internet antes de hacer esta operación.'
    );
  }
}
```

UI muestra un dialog bloqueante con instrucciones para reconectar. La operación no se permite.

#### 14.11.12. Flujo completo de un caso típico

##### Escenario: personal de patio asigna zona offline, vuelve la red, conflicto, resolución

```
T+0   Personal de patio escanea QR del trailer ABC-1234, selecciona zona Z3
T+0   AssignmentService.registerEntry()
        → Update optimista: tablero muestra zona Z3 con ABC-1234 (badge "pendiente")
        → outbox.enqueue() → IndexedDB (Pending)
        → No hay red, queda en cola

T+5min Personal de patio continúa trabajando, registra otras 3 entradas
        → 4 operaciones en cola

T+12min Vuelve la red (NetworkStatusService detecta)
        → online$ emite true → outbox.syncNow() automático

T+12min outbox.syncNow():
        → Toma op1 (RegisterEntry Z3): POST /api/v1/yards/X/assignments
          Header: Idempotency-Key: <uuid1>
        → Servidor responde 409 Zone.AlreadyOccupied (otro miembro del personal de patio asignó esta zona offline también)
        → op1 marcada como Conflict con metadata
        → Toma op2 (RegisterEntry Z3): éxito 201
        → Continúa con op3, op4...

T+12min Banner muestra "1 conflicto requiere tu atención" + botón Resolver

T+13min Personal de patio click Resolver → ConflictsPage
        → Muestra: "Zona Z3 ya está asignado a XYZ-9999 desde 11:08."
        → Botones: [Cambiar de zona] [Descartar mi asignación]

T+13min Personal de patio click "Cambiar de zona"
        → UI vuelve al tablero con el trailer ABC-1234 sin zona
        → Personal de patio selecciona Z3-S09 → registerEntry() → encola → sync inmediato → 201 OK
```

#### 14.11.13. Migración EF Core (servidor)

La tabla `PendingOperationLog` ya existe en sección 8.2 y se crea en migración inicial. Esta tabla almacena el log auditado de operaciones offline procesadas.

```csharp
public class PendingOperationLogConfiguration : IEntityTypeConfiguration<PendingOperationLog>
{
    public void Configure(EntityTypeBuilder<PendingOperationLog> b)
    {
        b.ToTable("PendingOperationLog");
        b.HasKey(x => x.Id);
        b.Property(x => x.ClientUuid).HasMaxLength(64).IsRequired();
        b.Property(x => x.OperationType).HasMaxLength(50).IsRequired();
        b.Property(x => x.Payload).HasColumnType("nvarchar(max)").IsRequired();
        b.Property(x => x.Status).HasConversion<string>().HasMaxLength(20);
        b.Property(x => x.ErrorMessage).HasMaxLength(2000);

        b.HasIndex(x => x.ClientUuid).IsUnique();
        b.HasIndex(x => new { x.UserId, x.ReceivedAt });
        b.HasIndex(x => x.Status);
    }
}
```

#### 14.11.14. Limpieza periódica del IndexedDB local

```typescript
// Worker que corre al arrancar la app y cada hora
@Injectable({ providedIn: 'root' })
export class OfflineCleanupService {
  async runCleanup(): Promise<void> {
    // 1. Eliminar operaciones Synced de más de 1 día (audit trail local opcional)
    const oldThreshold = Date.now() - 24 * 60 * 60 * 1000;
    await db.pendingOperations
      .where('status').equals('Synced')
      .and(op => op.createdAt < oldThreshold)
      .delete();

    // 2. Eliminar Failed antiguos (>7 días: probablemente irrecuperables)
    const failedThreshold = Date.now() - 7 * 24 * 60 * 60 * 1000;
    await db.pendingOperations
      .where('status').equals('Failed')
      .and(op => op.createdAt < failedThreshold)
      .delete();

    // 3. Limpiar cache stale (>8h)
    await this.cache.clearStaleCache();
  }
}
```

#### 14.11.15. Tests recomendados

##### Unit tests del OutboxService

| Test | Verificar |
|---|---|
| `enqueue_AddsOperationToIndexedDB` | Operación queda persistida con estado Pending. |
| `syncNow_WithNoNetwork_DoesNothing` | No intenta requests sin red. |
| `syncNow_OnSuccess_MarksAsSynced` | Operación pasa a Synced y se elimina tras delay. |
| `syncNow_On409_MarksAsConflict` | Conflicto se persiste con metadata. |
| `syncNow_On500_KeepsAsPending` | Reintento posible. |
| `syncNow_On422_MarksAsFailed` | Validación falla → no reintentar. |
| `syncNow_On401_StopsLoop` | Para esperar refresh de auth. |
| `retryConflict_GeneratesNewIdempotencyKey` | Reintento es operación lógicamente nueva. |

##### Integration tests con Dexie

| Test | Verificar |
|---|---|
| `Dexie_AddAndQuery_Operations` | Schema funciona end-to-end. |
| `Dexie_IndexedQueries_Performance` | Query de pending<1000 ops <50ms. |

##### E2E tests con Playwright

| Test | Verificar |
|---|---|
| Personal de patio asigna zona offline, vuelve red, sync exitoso | Flujo feliz completo. |
| Personal de patio asigna zona offline, conflicto, resolución manual | UX de conflicto. |
| Cache stale (>8h) bloquea operación crítica | Política de caducidad funciona. |
| Cierre y reapertura del browser preserva la cola | Persistencia funciona. |
| Service Worker activa Background Sync al cerrar app | (donde aplique). |

#### 14.11.16. Decisiones arquitectónicas registradas

| # | Decisión | Razón | Trade-off aceptado |
|---|---|---|---|
| 1 | IndexedDB vía Dexie.js | Storage offline robusto en navegadores modernos; Dexie ofrece API ergonómica. | Una librería más; trivial. |
| 2 | UUIDv7 como Idempotency-Key | Ordenable temporalmente, generación local sin coordinación. | Ninguno. |
| 3 | Solo operaciones críticas funcionan offline | Evita expandir superficie de testing y edge cases para operaciones que pueden esperar red. | Si el personal de patio necesita ver histórico sin red, no puede. |
| 4 | Conflicto mostrado al personal de patio (no auto-resolver) | Conflictos suelen indicar algo real que el personal de patio debe ver y decidir. | Más UI a construir; mantener la decisión consciente. |
| 5 | Cache stale >8h bloquea operaciones críticas | Datos viejos pueden llevar a decisiones malas. | Si el personal de patio opera todo el día sin red, queda bloqueado al final del turno. |
| 6 | Update optimista en UI antes de confirmar servidor | UX inmediata, percepción de app rápida. | Si rebota, hay que revertir; manejado en BoardStore con `pending` flag. |
| 7 | Servicio en hilo principal (no Service Worker exclusivo) | Permite UI rica de conflictos. SW es complemento. | Si la app está cerrada, sync depende de Background Sync API; aceptable. |
| 8 | Validación pre-encolar contra cache local | Evita encolar operaciones que claramente fallarán. | Validación es best-effort (cache puede estar viejo); servidor es defensa final. |
| 9 | Network status con ping activo cada 30s | Detecta WiFi sin internet real. | Tráfico extra muy pequeño (HEAD a /health). |
| 10 | Limpieza de Synced tras 24h, Failed tras 7 días | Audit trail local útil sin crecer indefinidamente. | Pequeño costo de storage; despreciable. |
| 11 | Sin sincronización entre dispositivos del mismo miembro del personal de patio | Cada dispositivo tiene su propia cola; operaciones de un dispositivo no aparecen en otro hasta llegar al servidor. | Aceptable; los conflictos cross-device son extremadamente raros. |
| 12 | Workbox para Service Worker | Maduro, mantenido, integra bien con Angular. | Una dependencia; estándar de la industria. |

#### 14.11.17. Criterios de aceptación

- [ ] Personal de patio puede asignar/confirmar/registrar salidas sin red.
- [ ] Operaciones quedan persistidas en IndexedDB con `Idempotency-Key` único.
- [ ] Banner de estado siempre visible cuando hay pendientes/conflictos/sin red.
- [ ] Sync automático al detectar reconexión.
- [ ] Conflictos 409 se muestran al personal de patio con información del estado actual del servidor.
- [ ] Personal de patio puede reintentar (con nuevo Idempotency-Key) o descartar.
- [ ] Cache local del tablero refresca cada 60s con red, persiste hasta 8h.
- [ ] Después de 8h sin sync, operaciones críticas quedan bloqueadas con mensaje claro.
- [ ] Cierre y reapertura del browser preservan la cola.
- [ ] Service Worker cachea assets estáticos y tiles de Esri.
- [ ] Limpieza periódica elimina Synced viejos (>24h) y Failed viejos (>7d).
- [ ] Tests E2E pasan en CI con simulación de red intermitente.

### ✅ 14.12. Modelo de seguridad y autenticación

> Esta sección define **cómo se autentican los usuarios y cómo se autorizan las requests**. Es la base sobre la que se construye la autorización por yard (sección 14.4) y el outbox offline (sección 14.11).
>
> **Decisiones tomadas:** JWT custom (con componentes oficiales de Microsoft, sin proveedor externo); sin MFA; mismo flujo de login para web y móvil.

#### 14.12.0. ⚠️ Aclaración crítica: qué significa "JWT custom"

> **Esta aclaración debe leerse antes de implementar.** El término "JWT custom" puede malinterpretarse y llevar a vulnerabilidades de seguridad graves.

**"JWT custom" significa "nuestro contenido y nuestra lógica de negocio". NO significa "construir criptografía desde cero".**

| ✅ Sí hacer | ❌ NO hacer |
|---|---|
| Usar `Microsoft.AspNetCore.Identity.PasswordHasher<T>` para hashes Argon2id | Implementar nuestro propio password hasher |
| Usar `JwtSecurityTokenHandler` (Microsoft) para emitir tokens | Construir JWT manualmente con `Convert.ToBase64String` y concatenación |
| Usar `Microsoft.AspNetCore.Authentication.JwtBearer` middleware para validar | Validar firma JWT con código manual |
| Usar `CryptographicOperations.FixedTimeEquals` para comparar tokens/hashes | Comparar con `==` (vulnerable a timing attacks) |
| Definir nuestros claims, lifetime, refresh logic, lockout, rate limiting | Reescribir HMAC, AES o cualquier primitiva criptográfica |

**Justificación:** Microsoft ya resolvió las primitivas criptográficas y la validación de tokens. Implementar esto desde cero introduce vulnerabilidades sutiles documentadas extensivamente en la industria (timing attacks, padding oracles, key reuse, etc.). Lo "custom" en este sistema es la **lógica de negocio que envuelve esas primitivas**: qué claims incluir, cómo manejar refresh tokens en BD, política de lockout, rate limiting, etc.

> **Para code review:** rechazar cualquier PR que implemente HMAC, JWT signing, password hashing o token comparison sin usar APIs oficiales de Microsoft o `System.Security.Cryptography`. La regla es **"no rolling your own crypto"**, sin excepciones.

#### 14.12.1. Componentes técnicos

| Componente | Implementación | Justificación |
|---|---|---|
| **Password hashing** | `Microsoft.AspNetCore.Identity.PasswordHasher<T>` (clase pública, sin usar todo Identity) | Argon2id moderno, battle-tested, oficial. |
| **JWT issuance** | `System.IdentityModel.Tokens.Jwt` + clase propia `JwtTokenService` | Componente oficial de Microsoft. Nosotros controlamos contenido y duración. |
| **JWT validation** | `Microsoft.AspNetCore.Authentication.JwtBearer` middleware | Estándar de la industria. No reinventar la validación criptográfica. |
| **Refresh tokens** | Tabla `RefreshToken` en BD con rotación | Control total sobre revocación, sin dependencias. |
| **HTTPS / TLS** | TLS 1.3 obligatorio, HSTS habilitado | Sin negociación; el sistema rechaza HTTP plano. |

#### 14.12.2. Flujo de autenticación

##### Login completo

```
Cliente (web o móvil)                Servidor
        │                                  │
        │ POST /api/v1/auth/login          │
        │ { username, password }           │
        ├─────────────────────────────────►│
        │                                  │ Buscar User por username
        │                                  │ Verificar password (PasswordHasher)
        │                                  │ Verificar IsActive == true
        │                                  │ Cargar GlobalRole, accessible YardIds
        │                                  │ Generar AccessToken (JWT, 15 min)
        │                                  │ Generar RefreshToken (random 64 bytes, 30 días)
        │                                  │ Persistir RefreshToken hasheado en BD
        │                                  │
        │ ◄─ 200 OK ───────────────────────│
        │ { accessToken, expiresAt }       │
        │ Set-Cookie: refresh_token=...    │  (httpOnly, Secure, SameSite=Strict)
        │                                  │
```

##### Refresh

```
Cliente                               Servidor
        │                                  │
        │ POST /api/v1/auth/refresh        │
        │ Cookie: refresh_token=...        │
        ├─────────────────────────────────►│
        │                                  │ Hash del cookie value
        │                                  │ Buscar RefreshToken en BD
        │                                  │ Validar: no expirado, no revocado, no usado
        │                                  │ Marcar token como Used (rotación)
        │                                  │ Generar nuevo AccessToken
        │                                  │ Generar nuevo RefreshToken (rotación)
        │                                  │
        │ ◄─ 200 OK ───────────────────────│
        │ { accessToken, expiresAt }       │
        │ Set-Cookie: refresh_token=NEW... │
        │                                  │
```

##### Logout

```
Cliente                               Servidor
        │                                  │
        │ POST /api/v1/auth/logout         │
        │ Cookie: refresh_token=...        │
        ├─────────────────────────────────►│
        │                                  │ Marcar RefreshToken como Revoked
        │                                  │
        │ ◄─ 204 No Content ───────────────│
        │ Set-Cookie: refresh_token=       │  (clear)
        │                                  │
```

#### 14.12.3. Estructura del JWT

##### Claims del Access Token

```json
{
  "sub": "01950abc-1234-7891-89ab-cdef01234567",
  "preferred_username": "patiero1",
  "name": "Juan Pérez",
  "global_role": "Operator",
  "iat": 1714316931,
  "exp": 1714317831,
  "iss": "yms-acme",
  "aud": "yms-api"
}
```

##### Notas importantes

- **El JWT NO incluye los `accessibleYardIds`** porque pueden ser muchos y cambiar mid-session. Se resuelven server-side vía `ICurrentUser.GetAccessibleYardIdsAsync()` con cache de 5 min (sección 14.4.3).
- **`iss` es específico de la instancia** (`yms-acme` para el cliente ACME). Permite que un mismo cliente que tenga futuras instancias separadas no acepte tokens cruzados.
- **Vida corta (15 min)**: si un token se filtra (logs, screenshots, network), su ventana de uso es muy corta.
- **No incluye email**: minimiza datos personales en el JWT (LFPDPPP).

#### 14.12.4. Entidades

##### `User` (extensión a la entidad de sección 8.2)

```csharp
public class User : AuditableEntity
{
    public string Username { get; private set; } = null!;
    public string Email { get; private set; } = null!;
    public string PasswordHash { get; private set; } = null!;
    public string FullName { get; private set; } = null!;
    public GlobalRole GlobalRole { get; private set; }
    public bool IsActive { get; private set; }
    public DateTime? LastLoginAt { get; private set; }
    public DateTime? PasswordChangedAt { get; private set; }
    public bool MustChangePasswordOnNextLogin { get; private set; }
    public int FailedLoginAttempts { get; private set; }
    public DateTime? LockedOutUntil { get; private set; }

    private User() { }

    public User(string username, string email, string passwordHash,
                string fullName, GlobalRole role)
    {
        Username = username.Trim().ToLowerInvariant();
        Email = email.Trim().ToLowerInvariant();
        PasswordHash = passwordHash;
        FullName = fullName;
        GlobalRole = role;
        IsActive = true;
        MustChangePasswordOnNextLogin = true;  // primer login fuerza cambio
        PasswordChangedAt = DateTime.UtcNow;
    }

    public void ChangePassword(string newPasswordHash)
    {
        PasswordHash = newPasswordHash;
        PasswordChangedAt = DateTime.UtcNow;
        MustChangePasswordOnNextLogin = false;
        FailedLoginAttempts = 0;
        LockedOutUntil = null;
    }

    public void RecordSuccessfulLogin()
    {
        LastLoginAt = DateTime.UtcNow;
        FailedLoginAttempts = 0;
        LockedOutUntil = null;
    }

    public void RecordFailedLogin()
    {
        FailedLoginAttempts++;
        if (FailedLoginAttempts >= 5)
        {
            LockedOutUntil = DateTime.UtcNow.AddMinutes(15);
        }
    }

    public bool IsLockedOut() =>
        LockedOutUntil is DateTime until && until > DateTime.UtcNow;

    public void Deactivate() => IsActive = false;
    public void Reactivate() { IsActive = true; FailedLoginAttempts = 0; LockedOutUntil = null; }
}
```

##### `RefreshToken`

```csharp
public class RefreshToken : AuditableEntity
{
    public Guid UserId { get; private set; }
    public string TokenHash { get; private set; } = null!;  // SHA-256 del token
    public DateTime IssuedAt { get; private set; }
    public DateTime ExpiresAt { get; private set; }
    public DateTime? UsedAt { get; private set; }
    public DateTime? RevokedAt { get; private set; }
    public string? RevokedReason { get; private set; }
    public string? IpAddress { get; private set; }
    public string? UserAgent { get; private set; }
    public Guid? ReplacedByTokenId { get; private set; }   // rotación

    private RefreshToken() { }

    public static RefreshToken Issue(Guid userId, string tokenHash,
                                      TimeSpan lifetime, string? ipAddress, string? userAgent)
    {
        return new RefreshToken
        {
            UserId = userId,
            TokenHash = tokenHash,
            IssuedAt = DateTime.UtcNow,
            ExpiresAt = DateTime.UtcNow.Add(lifetime),
            IpAddress = ipAddress,
            UserAgent = userAgent
        };
    }

    public bool IsActive() => UsedAt is null && RevokedAt is null && DateTime.UtcNow < ExpiresAt;

    public void MarkUsed(Guid replacedById)
    {
        UsedAt = DateTime.UtcNow;
        ReplacedByTokenId = replacedById;
    }

    public void Revoke(string reason)
    {
        if (RevokedAt is not null) return;
        RevokedAt = DateTime.UtcNow;
        RevokedReason = reason;
    }
}
```

##### Configuración EF Core

```csharp
public class RefreshTokenConfiguration : IEntityTypeConfiguration<RefreshToken>
{
    public void Configure(EntityTypeBuilder<RefreshToken> b)
    {
        b.ToTable("RefreshToken");
        b.HasKey(x => x.Id);
        b.Property(x => x.TokenHash).HasMaxLength(64).IsRequired();
        b.Property(x => x.IpAddress).HasMaxLength(45);
        b.Property(x => x.UserAgent).HasMaxLength(500);
        b.Property(x => x.RevokedReason).HasMaxLength(200);

        b.HasIndex(x => x.TokenHash).IsUnique();
        b.HasIndex(x => x.UserId);
        b.HasIndex(x => x.ExpiresAt);
    }
}
```

#### 14.12.5. Servicios

##### `IPasswordHasher`

```csharp
public interface IPasswordHasher
{
    string Hash(string password);
    bool Verify(string password, string hash);
}

public class PasswordHasher : IPasswordHasher
{
    private readonly Microsoft.AspNetCore.Identity.PasswordHasher<object> _inner = new();

    public string Hash(string password)
    {
        ArgumentException.ThrowIfNullOrEmpty(password);
        return _inner.HashPassword(default!, password);
    }

    public bool Verify(string password, string hash)
    {
        var result = _inner.VerifyHashedPassword(default!, hash, password);
        return result == PasswordVerificationResult.Success
            || result == PasswordVerificationResult.SuccessRehashNeeded;
    }
}
```

> **Sobre `SuccessRehashNeeded`:** indica que el hash usa un algoritmo más viejo (Microsoft puede actualizar internals). En esos casos hay que rehashear el password al siguiente login exitoso. Para la fase 1 lo aceptamos como éxito; rehash automático es un refinamiento posterior.

##### `IJwtTokenService`

```csharp
public interface IJwtTokenService
{
    AccessTokenResult IssueAccessToken(User user);
}

public record AccessTokenResult(string Token, DateTime ExpiresAt);

public class JwtTokenService : IJwtTokenService
{
    private readonly JwtSettings _settings;

    public AccessTokenResult IssueAccessToken(User user)
    {
        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, user.Id.ToString()),
            new("preferred_username", user.Username),
            new("name", user.FullName),
            new("global_role", user.GlobalRole.ToString()),
        };

        var key = new SymmetricSecurityKey(Convert.FromBase64String(_settings.SigningKey));
        var creds = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);

        var expiresAt = DateTime.UtcNow.AddMinutes(_settings.AccessTokenLifetimeMinutes);

        var token = new JwtSecurityToken(
            issuer: _settings.Issuer,
            audience: _settings.Audience,
            claims: claims,
            notBefore: DateTime.UtcNow,
            expires: expiresAt,
            signingCredentials: creds);

        var jwt = new JwtSecurityTokenHandler().WriteToken(token);
        return new AccessTokenResult(jwt, expiresAt);
    }
}

public class JwtSettings
{
    public string Issuer { get; init; } = null!;
    public string Audience { get; init; } = null!;
    public string SigningKey { get; init; } = null!;       // base64 32 bytes mínimo
    public int AccessTokenLifetimeMinutes { get; init; } = 15;
    public int RefreshTokenLifetimeDays { get; init; } = 30;
}
```

##### `IRefreshTokenService`

```csharp
public interface IRefreshTokenService
{
    Task<(RefreshToken entity, string plaintextToken)> IssueAsync(
        Guid userId, string? ipAddress, string? userAgent, CancellationToken ct);

    Task<RefreshToken?> ValidateAsync(string plaintextToken, CancellationToken ct);

    Task RevokeAsync(string plaintextToken, string reason, CancellationToken ct);

    Task RevokeAllForUserAsync(Guid userId, string reason, CancellationToken ct);
}

public class RefreshTokenService : IRefreshTokenService
{
    private readonly IApplicationDbContext _db;
    private readonly JwtSettings _settings;

    public async Task<(RefreshToken, string)> IssueAsync(
        Guid userId, string? ipAddress, string? userAgent, CancellationToken ct)
    {
        // Genera 64 bytes random, codifica en base64url
        var tokenBytes = RandomNumberGenerator.GetBytes(64);
        var plaintextToken = Base64UrlEncoder.Encode(tokenBytes);
        var hash = ComputeHash(plaintextToken);

        var entity = RefreshToken.Issue(
            userId, hash,
            TimeSpan.FromDays(_settings.RefreshTokenLifetimeDays),
            ipAddress, userAgent);

        _db.RefreshTokens.Add(entity);
        await _db.SaveChangesAsync(ct);

        return (entity, plaintextToken);
    }

    public async Task<RefreshToken?> ValidateAsync(string plaintextToken, CancellationToken ct)
    {
        var hash = ComputeHash(plaintextToken);
        var token = await _db.RefreshTokens.FirstOrDefaultAsync(t => t.TokenHash == hash, ct);
        if (token is null || !token.IsActive()) return null;
        return token;
    }

    public async Task RevokeAsync(string plaintextToken, string reason, CancellationToken ct)
    {
        var hash = ComputeHash(plaintextToken);
        var token = await _db.RefreshTokens.FirstOrDefaultAsync(t => t.TokenHash == hash, ct);
        token?.Revoke(reason);
        await _db.SaveChangesAsync(ct);
    }

    public async Task RevokeAllForUserAsync(Guid userId, string reason, CancellationToken ct)
    {
        var tokens = await _db.RefreshTokens
            .Where(t => t.UserId == userId && t.RevokedAt == null && t.UsedAt == null)
            .ToListAsync(ct);
        foreach (var t in tokens) t.Revoke(reason);
        await _db.SaveChangesAsync(ct);
    }

    private static string ComputeHash(string plaintext)
    {
        var bytes = Encoding.UTF8.GetBytes(plaintext);
        var hash = SHA256.HashData(bytes);
        return Convert.ToHexString(hash);
    }
}
```

> **Por qué el plaintext del refresh token va por cookie httpOnly y el hash en BD:**
> - **Cookie httpOnly:** el JS del cliente no puede leerlo (mitigación XSS). Solo se manda automáticamente en requests al backend.
> - **Hash en BD:** si la BD se filtra, los tokens no se pueden usar (es como passwords).

#### 14.12.6. Endpoints de autenticación

##### Login

```csharp
[ApiController]
[Route("api/v1/auth")]
[AllowAnonymous]
public class AuthController : ControllerBase
{
    [HttpPost("login")]
    [EnableRateLimiting("login")]
    public async Task<IActionResult> Login([FromBody] LoginRequest req, CancellationToken ct)
    {
        var result = await _mediator.Send(new LoginCommand(req.Username, req.Password,
            HttpContext.Connection.RemoteIpAddress?.ToString(),
            HttpContext.Request.Headers.UserAgent.ToString()), ct);

        if (result.IsFailure)
        {
            // Mensaje genérico para no leak información
            return Unauthorized(new ProblemDetails
            {
                Title = "Authentication.Failed",
                Detail = "Credenciales inválidas o cuenta inactiva."
            });
        }

        Response.Cookies.Append("refresh_token", result.Value.RefreshToken, new CookieOptions
        {
            HttpOnly = true, Secure = true, SameSite = SameSiteMode.Strict,
            Expires = DateTimeOffset.UtcNow.AddDays(30),
            Path = "/api/v1/auth"
        });

        return Ok(new
        {
            accessToken = result.Value.AccessToken,
            expiresAt = result.Value.ExpiresAt,
            user = new
            {
                id = result.Value.User.Id,
                username = result.Value.User.Username,
                fullName = result.Value.User.FullName,
                globalRole = result.Value.User.GlobalRole.ToString(),
                mustChangePassword = result.Value.User.MustChangePasswordOnNextLogin
            }
        });
    }

    [HttpPost("refresh")]
    [EnableRateLimiting("refresh")]
    public async Task<IActionResult> Refresh(CancellationToken ct)
    {
        if (!Request.Cookies.TryGetValue("refresh_token", out var token))
            return Unauthorized();

        var result = await _mediator.Send(new RefreshTokenCommand(token,
            HttpContext.Connection.RemoteIpAddress?.ToString(),
            HttpContext.Request.Headers.UserAgent.ToString()), ct);

        if (result.IsFailure)
        {
            // Si refresh inválido/revocado, limpiar cookie
            Response.Cookies.Delete("refresh_token");
            return Unauthorized();
        }

        Response.Cookies.Append("refresh_token", result.Value.RefreshToken, new CookieOptions
        {
            HttpOnly = true, Secure = true, SameSite = SameSiteMode.Strict,
            Expires = DateTimeOffset.UtcNow.AddDays(30),
            Path = "/api/v1/auth"
        });

        return Ok(new
        {
            accessToken = result.Value.AccessToken,
            expiresAt = result.Value.ExpiresAt
        });
    }

    [HttpPost("logout")]
    [Authorize]
    public async Task<IActionResult> Logout(CancellationToken ct)
    {
        if (Request.Cookies.TryGetValue("refresh_token", out var token))
        {
            await _mediator.Send(new RevokeRefreshTokenCommand(token, "User logout"), ct);
        }
        Response.Cookies.Delete("refresh_token");
        return NoContent();
    }

    [HttpPost("change-password")]
    [Authorize]
    public async Task<IActionResult> ChangePassword(
        [FromBody] ChangePasswordRequest req, CancellationToken ct)
    {
        var result = await _mediator.Send(new ChangePasswordCommand(
            req.CurrentPassword, req.NewPassword), ct);
        return result.IsSuccess ? NoContent() : BadRequest(result.Error);
    }
}

public record LoginRequest(string Username, string Password);
public record ChangePasswordRequest(string CurrentPassword, string NewPassword);
```

##### `LoginCommand` handler

```csharp
public sealed record LoginCommand(
    string Username, string Password, string? IpAddress, string? UserAgent
) : IRequest<Result<LoginResult>>;

public record LoginResult(User User, string AccessToken, DateTime ExpiresAt, string RefreshToken);

public class LoginCommandHandler : IRequestHandler<LoginCommand, Result<LoginResult>>
{
    private readonly IApplicationDbContext _db;
    private readonly IPasswordHasher _hasher;
    private readonly IJwtTokenService _jwt;
    private readonly IRefreshTokenService _refresh;

    public async Task<Result<LoginResult>> Handle(LoginCommand req, CancellationToken ct)
    {
        var user = await _db.Users
            .FirstOrDefaultAsync(u => u.Username == req.Username.Trim().ToLower(), ct);

        if (user is null)
        {
            // Verificar password de todos modos para evitar timing attacks
            _hasher.Verify(req.Password, "$argon2id$v=19$m=65536,t=3,p=1$dummyhashfortimingsafety");
            return Result.Failure<LoginResult>(AuthErrors.InvalidCredentials);
        }

        if (!user.IsActive) return Result.Failure<LoginResult>(AuthErrors.AccountInactive);

        if (user.IsLockedOut())
            return Result.Failure<LoginResult>(AuthErrors.AccountLockedOut(user.LockedOutUntil!.Value));

        if (!_hasher.Verify(req.Password, user.PasswordHash))
        {
            user.RecordFailedLogin();
            await _db.SaveChangesAsync(ct);
            return Result.Failure<LoginResult>(AuthErrors.InvalidCredentials);
        }

        user.RecordSuccessfulLogin();

        var (accessToken, expiresAt) = _jwt.IssueAccessToken(user);
        var (_, refreshTokenPlaintext) = await _refresh.IssueAsync(
            user.Id, req.IpAddress, req.UserAgent, ct);

        await _db.SaveChangesAsync(ct);

        return Result.Success(new LoginResult(user, accessToken, expiresAt, refreshTokenPlaintext));
    }
}
```

> **Mitigación de timing attacks:** si el username no existe, ejecutamos el `Verify` con un hash dummy. Sin esto, un atacante puede saber qué usernames existen midiendo el tiempo de respuesta (ms diferentes entre "no existe" y "existe pero password mal").

#### 14.12.7. Configuración del middleware

```csharp
// Program.cs

// Configuración JWT
var jwtSettings = builder.Configuration.GetSection("Jwt").Get<JwtSettings>()!;
builder.Services.Configure<JwtSettings>(builder.Configuration.GetSection("Jwt"));

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.RequireHttpsMetadata = true;
        options.SaveToken = false;  // no guardar token en HttpContext.User (no lo necesitamos)
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidIssuer = jwtSettings.Issuer,
            ValidateAudience = true,
            ValidAudience = jwtSettings.Audience,
            ValidateLifetime = true,
            ClockSkew = TimeSpan.FromSeconds(30),  // tolerancia mínima
            ValidateIssuerSigningKey = true,
            IssuerSigningKey = new SymmetricSecurityKey(
                Convert.FromBase64String(jwtSettings.SigningKey)),
            NameClaimType = "preferred_username",
            RoleClaimType = "global_role"
        };
        options.MapInboundClaims = false;   // no transformar claims (sub queda como sub)
    });

builder.Services.AddAuthorization();

// Servicios
builder.Services.AddScoped<IPasswordHasher, PasswordHasher>();
builder.Services.AddScoped<IJwtTokenService, JwtTokenService>();
builder.Services.AddScoped<IRefreshTokenService, RefreshTokenService>();

// Pipeline
app.UseAuthentication();
app.UseAuthorization();
```

#### 14.12.8. Política de passwords

##### Requisitos mínimos

| Regla | Valor |
|---|---|
| Longitud mínima | 12 caracteres |
| Diversidad | mínimo 3 de: mayúscula, minúscula, dígito, símbolo |
| Lista negra | top 1000 passwords más comunes (cargada desde archivo) |
| Sin repetición de partes del username | `username = "juan"` → `"juan2026"` rechazado |
| Cambio obligatorio en primer login | Sí (campo `MustChangePasswordOnNextLogin`) |
| Expiración periódica | **No** (NIST SP 800-63B desaconseja expiración periódica) |
| Diferencia con password anterior | Sí, debe ser distinto al PasswordHash actual |

##### Validador

```csharp
public interface IPasswordPolicy
{
    PasswordValidationResult Validate(string password, string username);
}

public record PasswordValidationResult(bool IsValid, IReadOnlyList<string> Errors);

public class PasswordPolicy : IPasswordPolicy
{
    private readonly HashSet<string> _commonPasswords;

    public PasswordPolicy(IConfiguration config)
    {
        var path = config["PasswordPolicy:CommonPasswordsFile"] ?? "common-passwords-1k.txt";
        _commonPasswords = File.ReadAllLines(path).ToHashSet(StringComparer.OrdinalIgnoreCase);
    }

    public PasswordValidationResult Validate(string password, string username)
    {
        var errors = new List<string>();

        if (password.Length < 12)
            errors.Add("La contraseña debe tener al menos 12 caracteres.");

        var diversity = 0;
        if (password.Any(char.IsUpper)) diversity++;
        if (password.Any(char.IsLower)) diversity++;
        if (password.Any(char.IsDigit)) diversity++;
        if (password.Any(c => !char.IsLetterOrDigit(c))) diversity++;
        if (diversity < 3)
            errors.Add("La contraseña debe combinar al menos 3 tipos: mayúsculas, minúsculas, dígitos, símbolos.");

        if (_commonPasswords.Contains(password))
            errors.Add("La contraseña aparece en listas de contraseñas comunes.");

        if (password.Contains(username, StringComparison.OrdinalIgnoreCase))
            errors.Add("La contraseña no debe contener el nombre de usuario.");

        return new PasswordValidationResult(errors.Count == 0, errors);
    }
}
```

#### 14.12.9. Lockout y rate limiting

##### Lockout por intentos fallidos

| Configuración | Valor |
|---|---|
| Intentos antes de lockout | 5 |
| Duración del lockout | 15 minutos |
| Reset del contador | Login exitoso o cambio manual de password |

Implementado en `User.RecordFailedLogin()` (ya mostrado en 14.12.4).

##### Rate limiting de endpoints sensibles

```csharp
builder.Services.AddRateLimiter(options =>
{
    options.AddPolicy("login", context =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 10,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));

    options.AddPolicy("refresh", context =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 30,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));

    options.RejectionStatusCode = 429;
});
```

#### 14.12.10. Headers de seguridad

```csharp
app.Use(async (ctx, next) =>
{
    ctx.Response.Headers["X-Content-Type-Options"] = "nosniff";
    ctx.Response.Headers["X-Frame-Options"] = "DENY";
    ctx.Response.Headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
    ctx.Response.Headers["Permissions-Policy"] = "geolocation=(self), camera=(self), microphone=()";
    ctx.Response.Headers["Strict-Transport-Security"] =
        "max-age=31536000; includeSubDomains";

    // CSP
    ctx.Response.Headers["Content-Security-Policy"] =
        "default-src 'self'; " +
        "script-src 'self'; " +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: https://server.arcgisonline.com; " +  // tiles Esri
        "connect-src 'self' wss://*; " +
        "font-src 'self'; " +
        "frame-ancestors 'none'; " +
        "form-action 'self'";

    await next();
});
```

#### 14.12.11. CORS

```csharp
builder.Services.AddCors(options =>
{
    options.AddPolicy("AppCors", policy => policy
        .WithOrigins(
            builder.Configuration["Cors:WebOrigin"]!,        // https://yms-acme.example.com
            builder.Configuration["Cors:MobileOrigin"]!)     // https://yms-acme-mobile.example.com
        .AllowAnyMethod()
        .AllowAnyHeader()
        .AllowCredentials()                                  // necesario para cookie de refresh
        .WithExposedHeaders("X-Idempotency-Replayed"));
});

app.UseCors("AppCors");
```

> **CORS para `/api/integrations/*`** está cerrado (sección 14.6.3). Los sistemas externos no llaman desde browser.

#### 14.12.12. Cliente Angular: integración

##### `AuthService`

```typescript
// libs/data-access/auth/auth.service.ts
import { signal } from '@angular/core';

export interface CurrentUser {
  id: string;
  username: string;
  fullName: string;
  globalRole: 'Admin' | 'Operator' | 'Viewer';
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly _accessToken = signal<string | null>(null);
  private readonly _accessTokenExpiresAt = signal<Date | null>(null);
  private readonly _user = signal<CurrentUser | null>(null);

  readonly accessToken = this._accessToken.asReadonly();
  readonly user = this._user.asReadonly();
  readonly isAuthenticated = computed(() => this._accessToken() !== null);

  private refreshTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private http: HttpClient) {
    this.tryRestoreSession();   // intenta refresh al arrancar (si hay cookie)
  }

  async login(username: string, password: string): Promise<void> {
    const resp = await firstValueFrom(this.http.post<LoginResponse>(
      '/api/v1/auth/login',
      { username, password },
      { withCredentials: true }
    ));
    this.applyTokens(resp);
  }

  async logout(): Promise<void> {
    try {
      await firstValueFrom(this.http.post('/api/v1/auth/logout', {}, { withCredentials: true }));
    } finally {
      this.clearSession();
    }
  }

  async refresh(): Promise<boolean> {
    try {
      const resp = await firstValueFrom(this.http.post<RefreshResponse>(
        '/api/v1/auth/refresh', {}, { withCredentials: true }
      ));
      this.applyTokens(resp);
      return true;
    } catch {
      this.clearSession();
      return false;
    }
  }

  private async tryRestoreSession() {
    await this.refresh();   // cookie httpOnly llevará el refresh token si existe
  }

  private applyTokens(resp: LoginResponse | RefreshResponse) {
    this._accessToken.set(resp.accessToken);
    this._accessTokenExpiresAt.set(new Date(resp.expiresAt));
    if ('user' in resp) this._user.set(resp.user);
    this.scheduleRefresh();
  }

  private scheduleRefresh() {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    const expiresAt = this._accessTokenExpiresAt();
    if (!expiresAt) return;
    const refreshAt = expiresAt.getTime() - 60_000;   // 1 min antes
    const delay = Math.max(refreshAt - Date.now(), 5000);
    this.refreshTimer = setTimeout(() => this.refresh(), delay);
  }

  private clearSession() {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this._accessToken.set(null);
    this._accessTokenExpiresAt.set(null);
    this._user.set(null);
  }
}

interface LoginResponse {
  accessToken: string;
  expiresAt: string;
  user: CurrentUser;
}

interface RefreshResponse {
  accessToken: string;
  expiresAt: string;
}
```

##### Interceptor HTTP

```typescript
// libs/data-access/auth/auth.interceptor.ts
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  // Endpoints de auth no requieren token
  if (req.url.includes('/api/v1/auth/login') ||
      req.url.includes('/api/v1/auth/refresh')) {
    return next(req);
  }

  const token = auth.accessToken();
  const authReq = token
    ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } })
    : req;

  return next(authReq).pipe(
    catchError(async (err: HttpErrorResponse) => {
      if (err.status === 401 && token) {
        // intento de refresh transparente
        const refreshed = await auth.refresh();
        if (refreshed) {
          // reintentar con nuevo token
          const newToken = auth.accessToken();
          const retryReq = req.clone({ setHeaders: { Authorization: `Bearer ${newToken}` } });
          return await firstValueFrom(next(retryReq));
        }
      }
      throw err;
    })
  );
};
```

##### Guards

```typescript
// libs/data-access/auth/auth.guard.ts
export const authGuard: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (auth.isAuthenticated()) return true;
  router.navigate(['/login'], { queryParams: { returnUrl: state.url } });
  return false;
};

export const adminGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (auth.user()?.globalRole === 'Admin') return true;
  router.navigate(['/forbidden']);
  return false;
};
```

#### 14.12.13. Auditoría de seguridad

Todas las acciones sensibles van a `AuditLog`:

| Acción | Cuándo |
|---|---|
| `Auth.LoginSuccess` | Login exitoso |
| `Auth.LoginFailed` | Cada intento fallido (con username y razón: contraseña inválida, cuenta inactiva, lockout) |
| `Auth.AccountLockedOut` | Cuando se alcanzan 5 intentos fallidos |
| `Auth.PasswordChanged` | Cambio de password (autoservicio) |
| `Auth.PasswordReset` | Admin reseteó password de otro user |
| `Auth.RefreshTokenRevoked` | Refresh token revocado (logout o admin) |
| `Auth.UserActivated` / `Auth.UserDeactivated` | Cambios de estado de usuario |
| `Auth.RoleChanged` | Cambio de `GlobalRole` |
| `User.YardAccessGranted` / `User.YardAccessRevoked` | Cambios de `UserYardAccess` (sección 14.4) |

#### 14.12.14. Flujo de cambio de password

##### Autoservicio (usuario logueado)

```
POST /api/v1/auth/change-password
Authorization: Bearer <jwt>
{ currentPassword, newPassword }

→ Verificar currentPassword
→ Validar newPassword contra PasswordPolicy
→ Verificar newPassword != currentPassword
→ Hash + persistir + RevokeAllRefreshTokensForUser (forzar re-login en otros dispositivos)
→ AuditLog: Auth.PasswordChanged
→ 204
```

##### Reset por admin

```
POST /api/v1/users/{userId}/reset-password
Authorization: Bearer <jwt admin>

→ Verificar admin
→ Generar password aleatorio (16 caracteres) o pedir uno
→ Hash + persistir + Set MustChangePasswordOnNextLogin = true
→ RevokeAllRefreshTokensForUser
→ Mostrar el nuevo password al admin UNA SOLA VEZ (no se almacena plaintext)
→ AuditLog: Auth.PasswordReset
```

> **Sin email recovery en MVP:** la red corporativa interna no necesariamente tiene servidor SMTP confiable, y agregar dependencia de email/SMS abre un nuevo vector. Si un usuario olvida su password, el admin lo resetea.

#### 14.12.15. Migración EF Core

```csharp
// Agregar a InitialSchema:

mb.CreateTable("RefreshToken", cols => new {
    Id = cols.Column<Guid>(),
    UserId = cols.Column<Guid>(),
    TokenHash = cols.Column<string>(maxLength: 64),
    IssuedAt = cols.Column<DateTime>(),
    ExpiresAt = cols.Column<DateTime>(),
    UsedAt = cols.Column<DateTime>(nullable: true),
    RevokedAt = cols.Column<DateTime>(nullable: true),
    RevokedReason = cols.Column<string>(maxLength: 200, nullable: true),
    IpAddress = cols.Column<string>(maxLength: 45, nullable: true),
    UserAgent = cols.Column<string>(maxLength: 500, nullable: true),
    ReplacedByTokenId = cols.Column<Guid>(nullable: true),
    // ... CreatedAt, UpdatedAt, etc. de AuditableEntity
});
mb.CreateIndex("UX_RefreshToken_TokenHash", "RefreshToken", "TokenHash", unique: true);
mb.CreateIndex("IX_RefreshToken_UserId", "RefreshToken", "UserId");
mb.CreateIndex("IX_RefreshToken_ExpiresAt", "RefreshToken", "ExpiresAt");
mb.AddForeignKey("FK_RefreshToken_User", "RefreshToken", "UserId", "User", "Id");

// Columnas adicionales en User (según sección 14.12.4):
mb.AddColumn<DateTime>("PasswordChangedAt", "User", nullable: true);
mb.AddColumn<bool>("MustChangePasswordOnNextLogin", "User", defaultValue: true);
mb.AddColumn<int>("FailedLoginAttempts", "User", defaultValue: 0);
mb.AddColumn<DateTime>("LockedOutUntil", "User", nullable: true);
```

##### Job de limpieza

```csharp
// Hangfire recurring job: cada noche a las 2am
public class ExpiredRefreshTokenCleanupJob
{
    public async Task ExecuteAsync(CancellationToken ct)
    {
        var threshold = DateTime.UtcNow.AddDays(-7);  // limpiar 7 días después de expirar
        await _db.RefreshTokens
            .Where(t => t.ExpiresAt < threshold)
            .ExecuteDeleteAsync(ct);
    }
}
```

#### 14.12.16. Tests recomendados

##### Tests de dominio

| Test | Verificar |
|---|---|
| `User_RecordFailedLogin_5Times_LocksOut` | Lockout tras 5 intentos. |
| `User_SuccessfulLogin_ResetsFailedAttempts` | Login exitoso resetea contador. |
| `User_ChangePassword_ResetsLockout` | Cambio de password limpia lockout. |
| `RefreshToken_IsActive_WhenNotUsedNotRevokedNotExpired` | Cubre los 4 casos. |

##### Tests de integración

| Test | Verificar |
|---|---|
| `Login_ValidCredentials_Returns200WithJwt` | Flujo feliz. |
| `Login_InvalidCredentials_Returns401WithGenericMessage` | No filtra info. |
| `Login_LockedAccount_Returns401` | Lockout funciona. |
| `Refresh_ValidToken_RotatesAndIssuesNew` | Rotación correcta. |
| `Refresh_UsedToken_Revokes_AllForUser` | Detección de reuse (posible robo). |
| `ChangePassword_RevokesAllRefreshTokens` | Forzar re-login. |
| `Login_TimingDifference_BetweenExistingAndNonExistingUser_LessThan10ms` | Anti-timing-attack. |
| `MultipleLogins_FromSameIp_RateLimitedAfter10` | Rate limit funciona. |

##### Tests E2E

| Test | Verificar |
|---|---|
| Login + navegación + logout | Flujo completo de UI. |
| Token expira → refresh transparente | Usuario no nota. |
| Refresh falla (cookie expirada) → redirect a login | UX correcta. |
| Cambio de password en otro dispositivo → este dispositivo se desloguea | Multi-device. |

#### 14.12.17. Detección de token reuse (defensa contra robo)

Cuando un refresh token marcado como `Used` se intenta usar otra vez, es **señal fuerte** de que el cookie fue robado. Política:

```csharp
// En RefreshTokenService.ValidateAsync, detectar uso de token Used:
var token = await _db.RefreshTokens.FirstOrDefaultAsync(t => t.TokenHash == hash, ct);
if (token is null) return null;

if (token.UsedAt is not null)
{
    // Token reuse detectado: revocar TODOS los tokens del usuario
    await RevokeAllForUserAsync(token.UserId, "Token reuse detected (possible theft)", ct);
    _logger.LogWarning("Refresh token reuse detected for user {UserId}", token.UserId);
    return null;
}

if (!token.IsActive()) return null;
return token;
```

> Esto es el **patrón de "rotation with reuse detection"** recomendado por OAuth 2.1. Si alguien roba el cookie, en cuanto el legítimo usuario haga refresh, el atacante queda fuera (o viceversa); pero la detección activa fuerza re-login en TODOS los dispositivos del usuario, cerrando completamente la brecha.

#### 14.12.18. Decisiones arquitectónicas registradas

| # | Decisión | Razón | Trade-off aceptado |
|---|---|---|---|
| 1 | JWT custom (con componentes oficiales de Microsoft, no providers externos) | Sistema interno con usuarios gestionados directamente; no necesita SSO. Simplicidad operativa. | Sin SSO empresarial; si el cliente lo pide en el futuro, hay que migrar. |
| 2 | Sin MFA | Sistema interno con red corporativa controlada. El personal de patio en campo no debe pelear con códigos extras. | Si se roba password, no hay segunda barrera; mitigado con lockout + auditoría. |
| 3 | Mismo flujo de auth para web y móvil | Un solo `AuthService`, un solo conjunto de tests. | Personal de patio en móvil tipea password completo (mitigado con sesión refresh largo). |
| 4 | Access token corto (15 min) + refresh token largo (30 días) | Balance entre UX y seguridad. Si access token se filtra, ventana de uso es corta. | Refresh transparente requiere lógica adicional. |
| 5 | Refresh token en cookie httpOnly Secure SameSite=Strict | XSS no puede robar el token; CSRF mitigado por SameSite. | Solo funciona si web y API están en mismo domain o subdomain. |
| 6 | TokenHash en BD (no plaintext) | Filtración de BD no compromete tokens. | Ligera sobrecarga al validar; despreciable. |
| 7 | Rotation con reuse detection | Defense-in-depth contra robo de cookie. | Más lógica en validate; vale la pena. |
| 8 | Lockout después de 5 intentos por 15 min | Estándar conservador. Defense contra brute force. | Si un usuario olvida password, queda 15 min bloqueado. |
| 9 | Rate limiting por IP en login/refresh | Defense contra brute force distribuido. | IPs compartidas (NAT) pueden bloquearse mutuamente; aceptable. |
| 10 | Sin email recovery en MVP | No depende de SMTP. Admin resetea passwords. | Más carga al admin; aceptable con base de usuarios chica. |
| 11 | NIST SP 800-63B (sin expiración periódica de password) | Recomendación moderna; expiración periódica deteriora la calidad de passwords. | Cambia paradigma para usuarios acostumbrados a expiración. |
| 12 | Anti-timing-attack en login (verificar password aunque user no exista) | Evita enumeración de usernames. | ~30ms extra de CPU en intentos fallidos; despreciable. |

#### 14.12.19. Criterios de aceptación

- [ ] `Login` con credenciales válidas devuelve 200 + JWT + cookie de refresh.
- [ ] `Login` con credenciales inválidas devuelve 401 con mensaje genérico.
- [ ] Tras 5 intentos fallidos, cuenta se bloquea 15 minutos.
- [ ] `Refresh` rota el token (uno usado se invalida).
- [ ] Reuse de refresh token marcado como `Used` revoca todos los tokens del usuario.
- [ ] `Logout` revoca el refresh token actual.
- [ ] Cambio de password revoca todos los refresh tokens del usuario.
- [ ] `Authorize` falla si JWT está expirado, mal firmado, o con issuer/audience incorrectos.
- [ ] Rate limit de 10 logins/min por IP funciona.
- [ ] Headers de seguridad presentes en todas las respuestas (CSP, X-Frame-Options, HSTS, etc.).
- [ ] Cliente Angular hace refresh transparente cuando JWT expira.
- [ ] AuditLog registra todos los eventos de seguridad listados en 14.12.13.
- [ ] Tests de seguridad pasan en CI.

### ✅ 14.13. Operación: backup, restore y compliance básico

> Esta sección define los aspectos operativos esenciales del sistema. **No es un plan SaaS multi-tier**: es lo mínimo necesario para que el sistema esté listo para producción con el cliente actual y sea defensible ante auditoría LFPDPPP.

#### 14.13.1. Backup y restore

##### Backups automáticos

| Tipo | Frecuencia | Retención |
|---|---|---|
| **Full backup** | Diario | 30 días |
| **Differential** | Cada 6 horas | 7 días |
| **Transaction log** | Cada 15 minutos | 7 días |
| **Backup de Azure Key Vault** | Soft-delete + purge protection (90 días) | Permanente con custodia |
| **Blob storage** (logos, exports si aplica) | Geo-redundant + versioning | Lifecycle a cool storage tras 90 días |

##### Test mensual de restore (automatizado)

Un Hangfire `RecurringJob` ejecuta el test de restore automáticamente cada mes en ambiente de staging:

```csharp
// src/YMS.Infrastructure/BackgroundJobs/BackupRestoreVerificationJob.cs
public class BackupRestoreVerificationJob
{
    private readonly IBackupOrchestrator _backup;
    private readonly INotificationService _notifications;
    private readonly ILogger<BackupRestoreVerificationJob> _log;

    /// <summary>
    /// Ejecutado el día 5 de cada mes a las 3am. Verifica que los backups
    /// son restaurables sin intervención manual.
    /// </summary>
    public async Task ExecuteAsync(CancellationToken ct)
    {
        var report = new RestoreVerificationReport
        {
            StartedAt = DateTime.UtcNow,
            BackupId = await _backup.GetLatestFullBackupIdAsync(ct)
        };

        try
        {
            // 1. Restaurar último Full backup en BD temporal de staging
            var stagingDb = $"YMS_Restore_Test_{DateTime.UtcNow:yyyyMMdd}";
            await _backup.RestoreToTemporaryAsync(report.BackupId, stagingDb, ct);

            // 2. Aplicar transaction logs hasta el más reciente
            await _backup.ApplyLogsAsync(stagingDb, ct);

            // 3. Verificaciones funcionales básicas
            await VerifyDataIntegrityAsync(stagingDb, report, ct);

            // 4. Drop la BD temporal
            await _backup.DropTemporaryAsync(stagingDb, ct);

            report.CompletedAt = DateTime.UtcNow;
            report.Status = RestoreVerificationStatus.Success;
            report.DurationMinutes = (report.CompletedAt - report.StartedAt).TotalMinutes;

            _log.LogInformation("Backup restore verification successful in {Duration} min",
                report.DurationMinutes);
        }
        catch (Exception ex)
        {
            report.Status = RestoreVerificationStatus.Failed;
            report.ErrorMessage = ex.Message;
            _log.LogCritical(ex, "Backup restore verification FAILED");

            // Alerta a admin del cliente y a soporte
            await _notifications.SendCriticalAlertAsync(
                title: "Restore verification failed",
                body: $"El test mensual de restore falló: {ex.Message}. " +
                      "Backups pueden estar corruptos. Intervención inmediata requerida.",
                ct);
        }
        finally
        {
            await PersistReportAsync(report, ct);
        }
    }

    private async Task VerifyDataIntegrityAsync(string dbName, RestoreVerificationReport report, CancellationToken ct)
    {
        // Verificaciones bloqueantes:
        var checks = new[]
        {
            ("Users count > 0", $"SELECT COUNT(*) FROM [{dbName}].dbo.[User]"),
            ("Yards count >= 1", $"SELECT COUNT(*) FROM [{dbName}].dbo.[Yard]"),
            ("LayoutVersions exists", $"SELECT COUNT(*) FROM [{dbName}].dbo.[LayoutVersion]"),
            ("Spatial index Yard.Boundary exists",
                $"SELECT COUNT(*) FROM [{dbName}].sys.indexes " +
                $"WHERE type_desc = 'SPATIAL' AND name = 'SIX_Yard_Boundary'"),
        };

        foreach (var (name, sql) in checks)
        {
            var count = await _backup.ExecuteScalarAsync<int>(sql, ct);
            if (count == 0)
                throw new InvalidOperationException($"Verification failed: {name} returned 0");
            report.ChecksPerformed.Add(new(name, count));
        }
    }
}

public enum RestoreVerificationStatus { Success, Failed }

public class RestoreVerificationReport
{
    public Guid Id { get; set; } = Guid.CreateVersion7();
    public DateTime StartedAt { get; set; }
    public DateTime CompletedAt { get; set; }
    public double DurationMinutes { get; set; }
    public RestoreVerificationStatus Status { get; set; }
    public string? BackupId { get; set; }
    public string? ErrorMessage { get; set; }
    public List<RestoreCheckResult> ChecksPerformed { get; set; } = new();
}

public record RestoreCheckResult(string Name, int Result);
```

##### Registro en Hangfire

```csharp
// Program.cs
RecurringJob.AddOrUpdate<BackupRestoreVerificationJob>(
    recurringJobId: "backup-restore-verification",
    methodCall: job => job.ExecuteAsync(CancellationToken.None),
    cronExpression: "0 3 5 * *",   // día 5 de cada mes, 3 am
    options: new RecurringJobOptions { TimeZone = TimeZoneInfo.Utc });
```

##### Política

- **Si el job falla:** alerta crítica inmediata a admin + soporte. El sistema NO se considera operativo hasta resolver.
- **Si falla 2 veces seguidas:** escalation automático a líder técnico.
- **Tendencia de duración:** si el tiempo de restore crece progresivamente (>20% mes a mes), se investiga; puede indicar fragmentación o crecimiento descontrolado.

> **Regla:** un backup que no se prueba **no es backup**. Esta automatización elimina el riesgo de "olvido" y garantiza que la evidencia de restore queda registrada en `RestoreVerificationReport`.

##### Objetivos

| Métrica | Objetivo |
|---|---|
| **RPO** (datos máximos a perder) | 15 minutos (gracias a transaction logs) |
| **RTO** (tiempo a estar arriba después de falla) | 4 horas |
| **Disponibilidad esperada** | 99.5% (menos de 4 horas/mes de caída) |

##### Runbook de DR (esquema)

| Escenario | Acción |
|---|---|
| Falla puntual del servicio | Auto-restart por App Service / Health checks |
| Corrupción de BD por bug | Point-in-time restore (RPO 15 min) |
| Falla de instancia SQL Server | Restore desde backup más reciente |
| Pérdida de Key Vault | Activar replica geográfica + rotar secretos |
| Ataque ransomware | Aislar + restore desde backup limpio (>1 día atrás) |

#### 14.13.2. Compliance LFPDPPP (México)

##### Marco regulatorio aplicable

- **LFPDPPP** — Ley Federal de Protección de Datos Personales en Posesión de los Particulares.
- **Reglamento de la LFPDPPP**.
- **Lineamientos del Aviso de Privacidad** (INAI).

> **Nota legal:** los textos legales y políticas concretas requieren validación con abogado especializado. Lo siguiente es **el plan técnico** que respalda el cumplimiento.

##### Datos personales identificados

| Dato | Categoría | Tratamiento |
|---|---|---|
| Nombre completo de usuario (`User.FullName`) | Personal | Almacenado mientras user activo + audit log permanente |
| Email (`User.Email`) | Personal | Cifrado en reposo (TDE) |
| Hash de password | Sensible | Argon2 con salt; nunca plaintext |
| Nombre de chofer (cuando aplique) | Personal | Vinculado a remolque visitante; retention configurable |
| IP address (`AuditLog.IpAddress`) | Personal | Auditoría; retention 365 días |
| Geolocalización GPS de remolques | Operativo | Histórico mantenido; no es dato personal directo |

##### Aviso de privacidad

El cliente debe proporcionar **su propio aviso de privacidad** (es controlador de los datos de sus usuarios). El YMS facilita:

- Plantilla configurable por instancia en `Setting["privacy.notice.html"]`.
- Endpoint público `/api/v1/privacy` para mostrar el aviso vigente.

##### Derechos ARCO (Acceso, Rectificación, Cancelación, Oposición)

Endpoints implementados:

```
GET    /api/v1/me/data-export              → Acceso (descarga ZIP con datos del usuario)
PATCH  /api/v1/me                          → Rectificación
DELETE /api/v1/me                          → Cancelación (soft-delete + tarea de borrado)
POST   /api/v1/me/restrict-processing      → Oposición
```

##### Flujo de cancelación

1. Usuario solicita cancelación.
2. `User.IsActive = false` inmediato (no puede acceder).
3. Job programado a 30 días: hard-delete del `User` y anonymización de referencias en `AuditLog` (FullName/Email a `[deleted]`).
4. Datos operacionales (`Assignment`, `MovementEvent` que el user creó) se mantienen pero `CreatedByUserId` se anonimiza.
5. Email de confirmación al user antes y después.

##### Cifrado y mascarado

- **TDE (Transparent Data Encryption)** habilitado en SQL Server (cifrado en reposo).
- **Connection encryption** TLS 1.3 entre app y BD.
- **Mascarado dinámico** para roles no privilegiados:

```sql
ALTER TABLE [User] ALTER COLUMN Email
ADD MASKED WITH (FUNCTION = 'email()');
```

##### Audit trail para LFPDPPP

`AuditLog` registra:
- Acceso a datos personales por administradores (con razón documentada cuando aplique).
- Exportaciones de datos.
- Eliminaciones de datos personales.
- Cambios al aviso de privacidad.

Retention de `AuditLog`: **mínimo 5 años** (recomendación INAI).

#### 14.13.3. Performance — objetivos del sistema

Métricas a alcanzar antes de Go-Live:

| Operación | P50 | P95 | P99 |
|---|---|---|---|
| Tablero del yard (un yard típico) | <100ms | <300ms | <500ms |
| Crear asignación | <150ms | <400ms | <800ms |
| Confirmar asignación (QR scan) | <200ms | <500ms | <1s |
| Detalle de remolque con histórico | <250ms | <600ms | <1.2s |
| Lista trailers (paginada) | <150ms | <400ms | <800ms |
| Webhook delivery | <500ms | <2s | <5s |
| API integración (auth con cache hit) | <50ms | <150ms | <300ms |

##### Capacidad objetivo

Para Go-Live con el cliente actual (Hg Transportaciones — patio Dulces Nombres):

- 1 cliente × 1 yard inicial × ~620 trailers operativos = **~620 trailers en sistema** (con margen hasta ~700 con buffer de cola/staging).
- Concurrencia esperada: **20-30 usuarios concurrentes** (`Operator` en oficina + `YardManager` + `Viewer`) + **5-10 móviles** simultáneos en campo (el patio de 17.4 ha requiere múltiples miembros del personal de patio en paralelo).
- Eventos GPS: 620 trailers × 1 lectura cada 30s = **~20 eventos/s** en steady state.
- SignalR: 30-40 conexiones simultáneas.

Para crecimiento esperado a 12 meses (2-3 clientes adicionales):

- 3-4 instancias separadas, cada una con su propio stack.
- Cada cliente nuevo puede tener escala distinta (entre 100 y 1,500 trailers según su patio).

##### Estrategia de testing

**Herramientas:**
- **k6** para tests de carga HTTP.
- Tests automatizados que corran en CI con thresholds bloqueantes para PRs que regresen performance.

**Tipos de test:**

| Test | Propósito | Frecuencia |
|---|---|---|
| **Smoke** | Validar endpoints básicos responden | Cada PR (CI) |
| **Load** | Verificar performance bajo carga esperada | Pre-release |
| **Soak** | Detectar memory leaks (4 horas continuas) | Antes de major release |

#### 14.13.4. Runbooks operativos

> Procedimientos paso a paso para escenarios operativos comunes. El equipo de soporte del cliente y el DevOps de Anthropic deben tenerlos al alcance.

##### Runbook R1: Eventos de Samsara en DeadLetter

**Síntoma observado:**
- Métrica `yms_samsara_dead_letter_count_24h_increase > 100` dispara alerta crítica.
- Dashboard muestra entradas en `SamsaraIngestionQueue` con `Status = 'DeadLetter'`.

**Procedimiento de investigación:**

```sql
-- 1. Ver patrón de errores recientes
SELECT TOP 100 LastError, COUNT(*) AS Frecuencia, MIN(OccurredAt) AS Desde, MAX(OccurredAt) AS Hasta
FROM SamsaraIngestionQueue
WHERE Status = 'DeadLetter'
  AND ProcessedAt > DATEADD(DAY, -7, GETUTCDATE())
GROUP BY LastError
ORDER BY Frecuencia DESC;

-- 2. Ver detalle de un evento específico
SELECT Id, DeviceId, EventType, OccurredAt, Attempts, LastError, Payload
FROM SamsaraIngestionQueue
WHERE Status = 'DeadLetter' AND DeviceId = '<deviceId>'
ORDER BY OccurredAt DESC;
```

**Causas comunes y acciones:**

| Causa raíz (en `LastError`) | Acción |
|---|---|
| `Trailer with SamsaraDeviceId X not found` | Trailer no registrado en YMS. Acción: registrar trailer (UI Admin) o vincular `SamsaraDeviceId` si existe. Re-encolar evento (ver abajo). |
| `Invalid GPS coordinates: lat=..., lng=...` | Payload corrupto de Samsara. Acción: descartar (no re-encolar). Reportar a soporte de Samsara si recurrente. |
| `Yard polygon orientation invalid (CW)` | Bug de creación de yard (ver B2 en auditoría). Acción: corregir Boundary del yard con `ReorientObject()`. Re-encolar. |
| `Permanent: Malformed payload: ...` | JSON inválido. Descartar. |

**Re-encolado (cuando aplica):**

```sql
-- Re-encolar un evento específico tras corregir la causa raíz
UPDATE SamsaraIngestionQueue
SET Status = 'Pending',
    NextAttemptAt = GETUTCDATE(),
    Attempts = 0,
    LastError = NULL,
    LastAttemptAt = NULL
WHERE Id = '<eventId>';
```

**Acción defensiva:** si el patrón es recurrente, **NO ignorar**; abrir ticket técnico para revisión arquitectónica.

---

##### Runbook R2: Worker Samsara con backlog creciente

**Síntoma observado:**
- Métrica `yms_samsara_queue_depth > 5000` durante más de 10 minutos.
- Latencia de eventos GPS aparece desactualizada en el tablero.

**Procedimiento:**

1. Verificar que el `SamsaraIngestionWorker` está corriendo:
   ```bash
   # En el host de producción
   systemctl status yms-backend
   journalctl -u yms-backend -n 200 | grep "SamsaraIngestionWorker"
   ```

2. Verificar tasa de procesamiento:
   ```sql
   SELECT
     COUNT(*) FILTER (WHERE Status = 'Pending') AS Pendientes,
     COUNT(*) FILTER (WHERE Status = 'Processing') AS Procesando,
     COUNT(*) FILTER (WHERE Status = 'Failed') AS FallidosReintentables,
     COUNT(*) FILTER (WHERE Status = 'Completed' AND ProcessedAt > DATEADD(MINUTE, -5, GETUTCDATE())) AS CompletadosUltimos5Min
   FROM SamsaraIngestionQueue;
   ```

3. Si `CompletadosUltimos5Min` es 0 con `Pendientes > 0`: el worker está bloqueado. Reiniciar servicio.

4. Si la tasa de procesamiento es positiva pero menor que la tasa de ingreso: se necesita más capacidad. Opciones (en orden de costo):
   - Aumentar `samsara.processing.batchSize` de 100 a 200 o 500.
   - Escalar verticalmente la BD (más CPU/RAM).
   - Agregar segundo worker (requiere implementar claim por device, ver B21).

**Métrica de salud objetivo:** `queue_depth < 1000` durante el 99% del tiempo.

---

##### Runbook R3: Webhooks salientes en falla recurrente

**Síntoma observado:**
- Subscriber del cliente reporta no recibir eventos.
- Tabla `WebhookSubscription` muestra `ConsecutiveFailures > 0` para ese subscriber.
- O bien: `IsActive = 0` y `DisabledReason = "Demasiados fallos consecutivos"`.

**Procedimiento:**

1. Diagnosticar el último intento:
   ```sql
   SELECT TOP 20 wd.RequestedAt, wd.ResponseStatusCode, wd.ResponseBody, wd.DurationMs, wd.Status, wd.Attempt
   FROM WebhookDelivery wd
   INNER JOIN WebhookSubscription ws ON ws.Id = wd.SubscriptionId
   WHERE ws.Name = '<subscriber-name>'
   ORDER BY wd.RequestedAt DESC;
   ```

2. Causas comunes:

| Patrón | Causa probable | Acción |
|---|---|---|
| `ResponseStatusCode = 401` | Secret rotado en cliente sin avisar | Coordinar con cliente, actualizar `SecretCipher`. |
| `ResponseStatusCode = 410 Gone` | URL deprecated por cliente | Coordinar nueva URL, actualizar subscription. |
| Timeouts (`Status = 'Timeout'`) | Endpoint del cliente lento o caído | Verificar con cliente. Considerar aumentar timeout si es legítimo. |
| `5xx` consecutivos | Bug en endpoint del cliente | Reportar al cliente con ejemplos del payload. |

3. Re-habilitar suscripción tras fix:
   ```sql
   UPDATE WebhookSubscription
   SET IsActive = 1, ConsecutiveFailures = 0, DisabledAt = NULL, DisabledReason = NULL
   WHERE Id = '<subscriptionId>';
   ```

4. Re-procesar eventos perdidos durante el outage:
   ```sql
   UPDATE IntegrationOutbox
   SET Status = 'Pending', NextAttemptAt = GETUTCDATE(), Attempts = 0
   WHERE Status = 'Failed'
     AND OccurredAt > '<outage-start-time>'
     AND EventType IN (<eventos del subscriber>);
   ```

---

##### Runbook R4: Geofencing aparenta fallar para un yard

**Síntoma observado:**
- Trailers físicamente en el yard NO aparecen en el tablero.
- O bien: trailers en otra ubicación "aparecen" en el yard.

**Procedimiento de diagnóstico:**

1. Verificar orientación del Boundary (causa #1 documentada — B2):
   ```sql
   SELECT Id, Code, Name,
          Boundary.STIsValid() AS Valido,
          Boundary.STArea() AS AreaSqDeg
   FROM Yard
   WHERE Id = '<yardId>';
   ```

2. Test de contención con punto conocido dentro del yard:
   ```sql
   DECLARE @point geography = geography::Point(<lat>, <lng>, 4326);
   SELECT Id, Code, Boundary.STContains(@point) AS DeberiaSerUno
   FROM Yard
   WHERE Id = '<yardId>';
   ```

   - Si devuelve `0` y el punto está realmente dentro: el polígono está en sentido horario. Aplicar:
     ```sql
     UPDATE Yard SET Boundary = Boundary.ReorientObject() WHERE Id = '<yardId>';
     ```
   - Si devuelve `1`: el geofencing funciona correctamente; el problema está en otro lado.

3. Verificar que el spatial index existe:
   ```sql
   SELECT name FROM sys.indexes
   WHERE object_id = OBJECT_ID('Yard') AND type_desc = 'SPATIAL';
   -- Debe devolver SIX_Yard_Boundary
   ```

---

##### Runbook R5: Cómo deshabilitar temporalmente la integración con Samsara

**Caso de uso:** mantenimiento programado en Samsara, cambio de credenciales, o respuesta a incidente.

**Procedimiento:**

1. Pausar el polling job en Hangfire dashboard:
   ```
   /hangfire → Recurring Jobs → samsara-polling → Trigger off
   ```

2. Pausar el worker (sin matar el proceso):
   ```sql
   -- Marcar todas las pendientes como "en espera de reanudación manual"
   UPDATE Setting SET Value = '"true"' WHERE [Key] = 'samsara.processing.paused';
   ```
   El worker debe respetar este flag (verificar implementación).

3. Para reanudar:
   ```sql
   UPDATE Setting SET Value = '"false"' WHERE [Key] = 'samsara.processing.paused';
   ```
   Y reactivar el polling job en Hangfire dashboard.

> Durante la pausa, los webhooks que llegan se siguen encolando en `SamsaraIngestionQueue` con `Status = 'Pending'` (no se pierden). Al reanudar, se procesan en orden cronológico.

#### 14.13.5. Bootstrap inicial del sistema en producción

> Procedimiento de instalación inicial cuando se despliega el sistema en infraestructura del cliente por primera vez. Este es el "huevo y la gallina" de la auth: para crear el primer admin se necesita estar autenticado, pero no hay nadie autenticado todavía.

##### Pasos del despliegue

1. **Aprovisionar infraestructura** (fuera del scope de este sistema): SQL Server, IIS o Kestrel + reverse proxy, DNS, certificados TLS.

2. **Aplicar migración inicial:**
   ```bash
   dotnet ef database update \
     --project src/YMS.Infrastructure \
     --startup-project src/YMS.Api \
     --connection "Server=...;Database=YMS;..."
   ```

   La migración crea todas las tablas (sección 14.1) **pero NO inserta el usuario admin**.

3. **Crear el primer admin con CLI dedicado:**

   ```bash
   dotnet run --project src/YMS.AdminCli -- create-bootstrap-admin \
     --username "admin@cliente.com" \
     --email "admin@cliente.com" \
     --full-name "Administrador del Sistema" \
     --connection-string "Server=...;Database=YMS;..."
   ```

   El CLI:
   - Verifica que NO existe ningún usuario con `GlobalRole = 'Admin'` (defensa contra uso accidental tras setup).
   - Genera un password aleatorio fuerte (24 caracteres, alta entropía).
   - Hashea con Argon2id (vía `PasswordHasher`).
   - Inserta el usuario con `MustChangePasswordOnNextLogin = true`.
   - **Imprime el password en consola UNA SOLA VEZ.**
   - Cierra inmediatamente; el password no se persiste en logs ni archivos.

4. **Compartir credenciales con el admin del cliente** por canal seguro fuera de banda (no email plano):
   - Llamada telefónica leyendo el password.
   - Documento cifrado entregado en persona.
   - Vault enterprise (1Password Business, Bitwarden Enterprise) con compartido temporal.

5. **El admin del cliente realiza el primer login**. El sistema fuerza cambio de password (`MustChangePasswordOnNextLogin = true`).

6. **Desde ahí en adelante**, el admin crea los demás usuarios desde la UI (sección 14.4) y asigna sus permisos por yard.

##### Implementación del CLI

```csharp
// src/YMS.AdminCli/Program.cs
public static class Program
{
    public static async Task<int> Main(string[] args)
    {
        var rootCommand = new RootCommand("YMS Admin CLI");
        rootCommand.AddCommand(BuildCreateBootstrapAdminCommand());
        return await rootCommand.InvokeAsync(args);
    }

    private static Command BuildCreateBootstrapAdminCommand()
    {
        var usernameOpt = new Option<string>("--username") { IsRequired = true };
        var emailOpt = new Option<string>("--email") { IsRequired = true };
        var fullNameOpt = new Option<string>("--full-name") { IsRequired = true };
        var connOpt = new Option<string>("--connection-string") { IsRequired = true };

        var cmd = new Command("create-bootstrap-admin",
            "Crea el primer usuario Admin del sistema. Falla si ya existe alguno.");
        cmd.AddOption(usernameOpt);
        cmd.AddOption(emailOpt);
        cmd.AddOption(fullNameOpt);
        cmd.AddOption(connOpt);

        cmd.SetHandler(async (username, email, fullName, conn) =>
        {
            await CreateBootstrapAdminAsync(username, email, fullName, conn);
        }, usernameOpt, emailOpt, fullNameOpt, connOpt);

        return cmd;
    }

    private static async Task CreateBootstrapAdminAsync(
        string username, string email, string fullName, string connectionString)
    {
        var options = new DbContextOptionsBuilder<YardDbContext>()
            .UseSqlServer(connectionString, x => x.UseNetTopologySuite())
            .Options;

        await using var db = new YardDbContext(options, new NoOpAuditEnricher());

        // Defensa: no permitir si ya existe Admin
        var existingAdmin = await db.Users.AnyAsync(u => u.GlobalRole == GlobalRole.Admin);
        if (existingAdmin)
        {
            Console.Error.WriteLine("ERROR: Ya existe un usuario Admin. " +
                "Este comando es solo para bootstrap inicial. " +
                "Use la UI Admin para gestionar usuarios.");
            Environment.Exit(1);
            return;
        }

        // Generar password aleatorio fuerte
        var passwordBytes = RandomNumberGenerator.GetBytes(18);
        var plainPassword = Convert.ToBase64String(passwordBytes)
            .Replace("/", "-").Replace("+", "_").Substring(0, 24);

        var hasher = new Microsoft.AspNetCore.Identity.PasswordHasher<object>();
        var passwordHash = hasher.HashPassword(default!, plainPassword);

        var admin = new User(
            username: username.Trim().ToLowerInvariant(),
            email: email.Trim().ToLowerInvariant(),
            passwordHash: passwordHash,
            fullName: fullName,
            role: GlobalRole.Admin);

        db.Users.Add(admin);
        await db.SaveChangesAsync();

        // IMPORTANTE: imprimir password una sola vez, sin loggers
        Console.WriteLine();
        Console.WriteLine("============================================================");
        Console.WriteLine("Usuario Admin creado exitosamente.");
        Console.WriteLine($"Username:  {admin.Username}");
        Console.WriteLine($"Password:  {plainPassword}");
        Console.WriteLine();
        Console.WriteLine("⚠️  IMPORTANTE:");
        Console.WriteLine("   - Comparte este password por canal seguro (NO email plano).");
        Console.WriteLine("   - El password se forzará cambio en el primer login.");
        Console.WriteLine("   - Esta información NO se mostrará otra vez.");
        Console.WriteLine("============================================================");
    }
}
```

##### Tests bloqueantes del CLI

```csharp
[Test]
public async Task CreateBootstrapAdmin_OnFreshDatabase_Succeeds()
{
    using var fixture = await DbFixture.CreateFreshAsync();

    var (exitCode, output) = await RunCliAsync(
        "create-bootstrap-admin",
        "--username", "admin",
        "--email", "admin@test.com",
        "--full-name", "Test Admin",
        "--connection-string", fixture.ConnectionString);

    Assert.That(exitCode, Is.Zero);
    Assert.That(output, Contains.Substring("Password:"));

    var admin = await fixture.Db.Users.FirstAsync(u => u.Username == "admin");
    Assert.That(admin.GlobalRole, Is.EqualTo(GlobalRole.Admin));
    Assert.That(admin.MustChangePasswordOnNextLogin, Is.True);
}

[Test]
public async Task CreateBootstrapAdmin_WhenAdminExists_FailsAndExitsNonZero()
{
    using var fixture = await DbFixture.CreateWithAdminAsync();

    var (exitCode, _) = await RunCliAsync("create-bootstrap-admin", /* args */);

    Assert.That(exitCode, Is.Not.Zero,
        "El comando debe fallar si ya hay un Admin para evitar uso accidental post-setup.");
}
```

##### Decisiones de seguridad del bootstrap

| Decisión | Razón |
|---|---|
| CLI separado del API | El API público no debe tener un endpoint de "crear primer admin"; sería un vector de ataque. |
| Generación de password en CLI, no en input del personal de patio | Evita passwords débiles elegidos por humanos para "bootstrap rápido". |
| Falla si ya existe Admin | Previene uso accidental post-setup que podría duplicar admins. |
| `MustChangePasswordOnNextLogin = true` forzado | El password de bootstrap es temporal por diseño. |
| Sin guardar password en logs/archivos | Si el personal de patio lo perdió, debe ejecutar el CLI de "reset admin password" (que hace lo mismo pero con flag de override). |

#### 14.13.6. Decisiones arquitectónicas registradas

| # | Decisión | Razón | Trade-off |
|---|---|---|---|
| 1 | RPO 15 min / RTO 4 horas | Apropiado para sistema operativo interno; clientes Pro pagan por más estricto en SaaS, aquí no aplica. | En catástrofe extrema se podría perder hasta 15 min de datos. |
| 2 | Test mensual de restore obligatorio | Backup que no se restaura no es backup. | Tiempo de equipo asignado mensualmente. |
| 3 | Compliance LFPDPPP con cifrado, mascarado y derechos ARCO | Operación legal en México. | Endpoints adicionales y workflows de cancelación. |
| 4 | TDE + TLS 1.3 obligatorio | Estándar de la industria; cliente lo va a auditar. | Mínima sobrecarga de CPU. |
| 5 | Performance budget en CI | Detecta regresiones temprano. | Builds más lentos por tests de carga ligeros. |


---

## 15. Áreas de oportunidad post-MVP

> Esta sección documenta funcionalidades **valiosas pero NO bloqueantes** para Go-Live, identificadas durante la auditoría técnica. Se mantienen aquí como backlog priorizable post-Sprint 39 según evolución de necesidades del cliente.

### 15.1. Detección de "long dwell time" como anomalía operativa

**Valor de negocio:** Alto. Identifica trailers olvidados en el patio (problema operativo común con impacto directo en utilización del espacio).

**Contexto:** El modelo `Anomaly` (sección 8.2) ya tiene definido el tipo `LongDwell` en el enum, pero no hay implementación del detector.

**Propuesta:** Job nocturno que detecta trailers con `LastPositionAt` > 7 días (umbral configurable por yard) y genera anomalía.

```csharp
public class LongDwellDetectionJob
{
    private readonly IApplicationDbContext _db;
    private readonly ILogger<LongDwellDetectionJob> _log;

    public async Task ExecuteAsync(CancellationToken ct)
    {
        var threshold = await GetDwellThresholdAsync(ct);
        var since = DateTime.UtcNow - threshold;

        var stuckTrailers = await _db.Trailers
            .AsNoTracking()
            .Where(t => t.CurrentYardId != null
                     && t.LastPositionAt < since
                     && t.Status == TrailerStatus.InYard
                     && !_db.Anomalies.Any(a => a.TrailerId == t.Id
                                              && a.Type == AnomalyType.LongDwell
                                              && a.Status == AnomalyStatus.Open))
            .Select(t => new { t.Id, t.Number, t.CurrentYardId, t.LastPositionAt })
            .ToListAsync(ct);

        foreach (var trailer in stuckTrailers)
        {
            var daysStuck = (DateTime.UtcNow - trailer.LastPositionAt!.Value).TotalDays;
            var severity = daysStuck switch
            {
                < 14 => AnomalySeverity.Low,
                < 30 => AnomalySeverity.Medium,
                _ => AnomalySeverity.High
            };

            var anomaly = Anomaly.Create(
                yardId: trailer.CurrentYardId!.Value,
                trailerId: trailer.Id,
                type: AnomalyType.LongDwell,
                severity: severity,
                notes: $"Trailer {trailer.Number} sin movimiento desde {trailer.LastPositionAt:yyyy-MM-dd HH:mm} ({daysStuck:F0} días).");

            _db.Anomalies.Add(anomaly);
        }

        await _db.SaveChangesAsync(ct);

        _log.LogInformation("LongDwell detection: {Count} new anomalies generated", stuckTrailers.Count);
    }

    private async Task<TimeSpan> GetDwellThresholdAsync(CancellationToken ct)
    {
        var setting = await _db.Settings.FirstOrDefaultAsync(s => s.Key == "anomaly.longDwellDays", ct);
        var days = setting is null ? 7 : JsonSerializer.Deserialize<int>(setting.Value);
        return TimeSpan.FromDays(days);
    }
}
```

**Esfuerzo estimado:** 0.5 sprints. Hangfire `RecurringJob` cron diario + UI de dashboard ya existe (sección 14.7 Q10).

### 15.2. Health checks específicos para integraciones

**Valor de negocio:** Alto. Detecta proactivamente cuando Samsara, webhooks o el outbox de integraciones están degradados, permitiendo respuesta antes del impacto operativo.

**Contexto:** La sección 7.9 menciona health checks de SQL Server, pero no hay checks específicos por subsistema crítico.

**Propuesta:** 4 health checks adicionales registrados en `/health/ready`:

```csharp
// Program.cs
builder.Services.AddHealthChecks()
    .AddSqlServer(connectionString, name: "sql-server", tags: new[] { "ready" })
    .AddCheck<SamsaraConnectivityCheck>("samsara-api", tags: new[] { "ready", "samsara" })
    .AddCheck<RecentSamsaraWebhookCheck>("samsara-webhooks-active", tags: new[] { "ready", "samsara" })
    .AddCheck<OutboxBacklogCheck>("integration-outbox-healthy", tags: new[] { "ready", "integrations" })
    .AddCheck<SamsaraQueueDepthCheck>("samsara-queue-depth", tags: new[] { "ready", "samsara" });
```

```csharp
// SamsaraConnectivityCheck.cs
public class SamsaraConnectivityCheck : IHealthCheck
{
    private readonly ISamsaraApiClient _samsara;

    public async Task<HealthCheckResult> CheckHealthAsync(
        HealthCheckContext context, CancellationToken ct = default)
    {
        try
        {
            var (success, latencyMs) = await _samsara.PingAsync(ct);
            if (!success) return HealthCheckResult.Degraded("Samsara API no responde correctamente");
            if (latencyMs > 5000) return HealthCheckResult.Degraded($"Latencia alta: {latencyMs}ms");
            return HealthCheckResult.Healthy($"Latencia: {latencyMs}ms");
        }
        catch (Exception ex)
        {
            return HealthCheckResult.Unhealthy("Samsara API inalcanzable", ex);
        }
    }
}

// RecentSamsaraWebhookCheck.cs
public class RecentSamsaraWebhookCheck : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(...)
    {
        var lastWebhook = await _db.SamsaraIngestionQueue
            .Where(e => e.Source == SamsaraEventSource.Webhook)
            .MaxAsync(e => (DateTime?)e.OccurredAt, ct);

        if (lastWebhook is null)
            return HealthCheckResult.Degraded("Nunca se ha recibido webhook de Samsara");

        var since = DateTime.UtcNow - lastWebhook.Value;
        if (since > TimeSpan.FromMinutes(30))
            return HealthCheckResult.Degraded($"Sin webhooks desde hace {since.TotalMinutes:F0} min");

        return HealthCheckResult.Healthy($"Último webhook hace {since.TotalSeconds:F0}s");
    }
}
```

**Esfuerzo estimado:** 0.3 sprints. Integrable con cualquier sistema de monitoring (Datadog, App Insights, Grafana).

### 15.3. Métrica "tiempo desde último heartbeat por trailer"

**Valor de negocio:** Alto. Detector temprano de GPS averiados o batería baja antes de que se note operativamente.

**Contexto:** Hoy un GPS averiado se detecta tarde, cuando alguien busca el trailer y no aparece. Esta métrica permite detección anticipada.

**Propuesta:** Métrica OpenTelemetry calculada cada hora con threshold de alerta configurable:

```csharp
public class StaleTrailerGpsMetricJob
{
    private readonly IApplicationDbContext _db;

    public async Task ExecuteAsync(CancellationToken ct)
    {
        var thresholds = new[] {
            (Window: TimeSpan.FromHours(2),  Severity: "warning"),
            (Window: TimeSpan.FromHours(24), Severity: "critical"),
            (Window: TimeSpan.FromDays(7),   Severity: "stale-disabled")
        };

        foreach (var (window, severity) in thresholds)
        {
            var since = DateTime.UtcNow - window;
            var count = await _db.Trailers
                .CountAsync(t => t.LastPositionAt < since
                              && t.Status != TrailerStatus.Departed
                              && t.SamsaraDeviceId != null, ct);

            YmsMetrics.StaleTrailerCount.Record(count,
                new KeyValuePair<string, object?>("severity", severity));
        }
    }
}
```

**Alertas sugeridas:**

| Métrica | Threshold | Severidad |
|---|---|---|
| `yms_stale_trailer_count{severity="warning"}` | > 5 | Warning |
| `yms_stale_trailer_count{severity="critical"}` | > 10 | Critical |
| `yms_stale_trailer_count{severity="stale-disabled"}` | > 20 | Critical (problema sistémico) |

**Esfuerzo estimado:** 0.1 sprints. Es fundamentalmente una query + métrica.

### 15.4. Export automático de auditoría LFPDPPP

**Valor de negocio:** Medio-alto. Cumplimiento proactivo en lugar de reactivo. Útil para clientes con auditorías regulatorias periódicas.

**Contexto:** La sección 14.13 cubre derechos ARCO on-demand. Pero un cliente sofisticado puede requerir reportes mensuales automáticos sobre los datos personales que el sistema almacena.

**Propuesta:** Job mensual que genera reporte y lo deposita en almacenamiento del cliente:

```csharp
public class MonthlyComplianceReportJob
{
    private readonly IComplianceReportGenerator _generator;
    private readonly IClientStorageGateway _storage;

    public async Task ExecuteAsync(CancellationToken ct)
    {
        var period = (
            From: new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1).AddMonths(-1),
            To: new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1).AddSeconds(-1)
        );

        var report = await _generator.GenerateAsync(period.From, period.To, ct);

        var fileName = $"compliance-report-{period.From:yyyy-MM}.pdf";
        await _storage.UploadAsync(fileName, report.ToBytes(), ct);

        await _audit.RecordAsync("Compliance.MonthlyReportGenerated",
            new { Period = period, FileName = fileName }, ct);
    }
}
```

**Configuración del destino** vía `IntegrationCredential`:

```json
{
  "Type": "ClientStorage",
  "Config": {
    "Provider": "AzureBlob | S3 | SFTP",
    "Endpoint": "...",
    "Credentials": "<encrypted>"
  }
}
```

**Esfuerzo estimado:** 1 sprint completo (incluye generación de PDF, integración con storage del cliente, tests).

### 15.5. Pre-registros desde TMS

**Valor de negocio:** Variable según cliente. Alto si el cliente opera con citas programadas y tiene TMS funcional; nulo si opera por flujo natural.

**Contexto:** Durante la auditoría funcional se eliminó esta feature del MVP por las siguientes razones:
- El cliente actual no opera con citas programadas (los trailers llegan cuando llegan).
- El cliente no tiene TMS funcional que pueda enviar pre-registros.
- Implementar UI de "trailers esperados" sin uso real es sobreingeniería.

**Cuándo activar:** cuando el cliente actual o un cliente futuro:
1. Tenga TMS funcional que pueda enviar HTTP POST con pre-registros.
2. Opere con citas programadas (ventanas de llegada predefinidas).
3. Tenga políticas formales de "no-show" o validación de identidad.
4. Tenga volumen suficiente (>50 trailers/día) para que la planificación importe.

**Casos de uso que la feature habilita:**

#### Caso 1: Anticipación operativa

El personal de patio del yard sabe a las 9:45 que ABC-1234 está esperado a las 10:00. Tiene tiempo de preparar zona, verificar accesos, coordinar con el supervisor. Sin pre-registros, el personal de patio reacciona; con pre-registros, planifica.

#### Caso 2: Reservación automática de zona

Pre-registro lleva consigo "este trailer requiere zona con enchufe refrigerado". El YMS reserva la zona Z3 (único con esa característica) antes de que llegue. Cuando llega, no hay improvisación.

#### Caso 3: Detección de no-shows

Si el TMS dice "ABC-1234 llega a las 10:00" y a las 14:00 nunca llegó, el sistema alerta: "Trailer esperado no llegó, ¿qué pasó?". Útil para SLAs, contratos, métricas de cumplimiento.

#### Caso 4: Validación cruzada de identidad

Cuando llega un trailer al geofence, el sistema verifica contra pre-registros: "ABC-1234 estaba esperado, ✓ legítimo". Trailers no esperados generan alerta para revisión manual.

#### Caso 5: KPIs de cumplimiento de citas

Métricas para gerencia:
- "75% de los trailers llegaron en su ventana de cita."
- "Promedio de retraso: 23 minutos."
- "Transportista X cumple mejor que Transportista Y."

**Implementación cuando se active:**

```csharp
// Endpoint
public sealed record PreRegisterTrailerCommand(
    string TripNumber,
    string TrailerNumber,
    DateTime ExpectedArrivalAt,
    string? OriginYardCode,
    string? DestinationYardCode,
    string? CargoDescription,
    string? Carrier,
    string? SpecialRequirements,
    DateTime? AppointmentWindowStart,
    DateTime? AppointmentWindowEnd
) : IRequest<Result<PreRegisterResponse>>;

// UI nueva: pantalla "Llegadas esperadas"
// - Tab dedicado o sección colapsable en home del Operator
// - Tarjetas con: trailer, ETA, carga, origen
// - Notificación cuando un pre-registrado entra al geofence
// - Auto-vinculación con ShipmentDocument si aplica
```

**Esfuerzo estimado al activarla:** 3-4 sprints.
- Sprint 1: endpoint + tabla + auto-vinculación con MovementEvent.
- Sprint 2: UI de "Llegadas esperadas" en yms-mobile y yms-web.
- Sprint 3: notificaciones + detección de no-shows.
- Sprint 4: KPIs de cumplimiento de citas + reportes.

**Tabla `ShipmentDocument` ya está en BD desde el InitialSchema** (ver sección 8.2). Cuando se active la feature, no se requiere migración de datos.

### 15.6. Reglas de zona/cliente (Customer + AssignmentRule)

**Valor de negocio:** Medio. Optimiza la operación cuando hay clientes con preferencias de zona, sin imponer reglas que el personal de patio no pueda anular.

**Contexto:** Durante la validación operativa con cliente (pregunta 1.5) se reveló que **el personal de patio tienen autonomía parcial con reglas implícitas**: hay convenciones operativas como "trailers del cliente Walmart van preferentemente en Zona Norte; del cliente FEMSA en Zona Central" pero el personal de patio conserva autoridad de override.

**Por qué se eliminó del MVP:**
- Esta convención hoy vive en la cabeza del jefe de patio y del personal de patio, no formalizada.
- Implementarla sin entender bien las reglas reales del cliente arriesga modelar mal.
- El sistema MVP funciona perfectamente sin esto: el personal de patio sigue decidiendo, las reglas se aplican mentalmente.
- Mejor entender la operación real durante 3-6 meses post-Go-Live antes de modelar reglas.

**Cuándo activar:**
- Después de Go-Live + 6 meses de uso real.
- Cuando el cliente identifique reglas claras y quiera formalizarlas.
- Cuando el personal de patio nuevo tenga curva de aprendizaje muy alta de las reglas implícitas.

**Modelo de datos propuesto al activar:**

```csharp
public sealed class Customer : Entity
{
    public Guid Id { get; init; }
    public string Code { get; init; }              // ej. "WALMART", "FEMSA"
    public string DisplayName { get; init; }       // ej. "Walmart México"
    public CustomerStatus Status { get; init; }    // Active, Inactive
    public DateTime CreatedAt { get; init; }

    // Optionally: contacto, datos administrativos, etc.
}

public sealed class ZonePreference : Entity
{
    public Guid Id { get; init; }
    public Guid YardId { get; init; }
    public Guid CustomerId { get; init; }
    public Guid ZoneId { get; init; }              // Zona preferida
    public int Priority { get; init; }              // 1=primera opción, 2=segunda, etc.
    public string? Notes { get; init; }            // ej. "Refrigerados van aquí por enchufe eléctrico"
    public bool IsActive { get; init; }
}

public sealed class AssignmentRule : Entity
{
    public Guid Id { get; init; }
    public Guid YardId { get; init; }
    public RuleScope Scope { get; init; }          // Customer | TrailerType | TimeWindow
    public string ScopeKey { get; init; }          // CustomerId, TrailerType.ToString(), etc.
    public Guid PreferredZoneId { get; init; }
    public RuleSeverity Severity { get; init; }    // Suggestion (overridable) | Warning | Block
    public DateTime EffectiveFrom { get; init; }
    public DateTime? EffectiveTo { get; init; }
}
```

**Modificaciones al flujo de asignación:**

Cuando el personal de patio escanea QR de hoja de salida:

1. Sistema verifica si hay `AssignmentRule` aplicable al trailer (por Customer, TrailerType, ventana horaria).
2. Si la regla es `Suggestion`:
   - Mostrar mensaje no bloqueante: "ℹ Cliente Walmart prefiere Zona Norte; estás asignando a Zona Sur".
   - Personal de patio puede confirmar o cancelar.
3. Si la regla es `Warning`:
   - Mostrar mensaje destacado: "⚠ Esta asignación contradice regla de zona".
   - Personal de patio puede confirmar con razón obligatoria.
4. Si la regla es `Block`:
   - Bloquear asignación con mensaje claro.
   - Solo `YardManager` puede sobrepasarla con autorización explícita.

**Implementación cuando se active:** 3-4 sprints.
- Sprint 1: modelo de datos + admin de Customer.
- Sprint 2: gestión de ZonePreference y AssignmentRule en yms-web.
- Sprint 3: integración con flujo de asignación (UI + backend).
- Sprint 4: KPIs de cumplimiento de reglas + reportes.

**Trade-off:** agregar complejidad operativa al asignar, a cambio de menos errores y curva de aprendizaje más corta para personal de patio nuevo.

### 15.7. Resumen de priorización

| Área | Valor | Esfuerzo | Recomendación |
|---|---|---|---|
| **15.1 Long dwell** | Alto | 0.5 sprints | Activar en Sprint 40-41 inmediatamente post-MVP |
| **15.2 Health checks integraciones** | Alto | 0.3 sprints | Activar en Sprint 35 (observabilidad) si tiempo lo permite |
| **15.3 Métrica stale GPS** | Alto | 0.1 sprints | Activar en Sprint 35 (observabilidad) |
| **15.4 Export automático compliance** | Medio | 1 sprint | Solo si el cliente lo requiere explícitamente |
| **15.5 Pre-registros desde TMS** | Variable | 3-4 sprints | Activar solo si cliente tiene TMS funcional + opera con citas |
| **15.6 Customer + AssignmentRule** | Medio | 3-4 sprints | Activar después de 6 meses de uso real, cuando reglas sean claras |

> Estas áreas se mantienen documentadas aquí para el momento de retomar el roadmap post-Go-Live. No son bloqueantes para Sprint 1.

---

## Apéndice A — Glosario

| Término | Definición |
|---|---|

| **Zona** | Agrupación de zonas (ej. "Zona Norte"). |
| **Patio (Yard)** | Área completa que contiene zonas y zonas. El cliente puede tener varios patios. |
| **Geofence** | Polígono geográfico usado para detectar entrada/salida de un área. |
| **Snap-to-nearest** | Algoritmo que asigna la zona libre más cercano a un punto GPS. |
| **Outbox pattern** | Patrón donde escrituras se guardan localmente o en BD y se sincronizan después con idempotencia. |
| **LayoutVersion** | Revisión versionada del layout de un yard (zonas + zonas vigentes en un período de tiempo). |
| **Temporal validity (SCD2)** | Modelado donde las entidades tienen `EffectiveFrom`/`EffectiveTo` para representar períodos de vigencia. Se usa en `Zone` y `Zone` para preservar histórico exacto. |
| **`LogicalZoneId`** | Identificador estable de una zona que persiste entre versiones de layout. Permite consultas longitudinales. |
| **Anti-Corruption Layer (ACL)** | Patrón DDD donde una capa de traducción protege el modelo de dominio de los modelos de sistemas externos. Aquí materializado en `ExternalIdentity`. |
| **Outbox transaccional** | Tabla en la misma BD del dominio donde se escriben eventos a propagar, dentro de la misma transacción del cambio de dominio. Un worker la drena con garantías "at-least-once". |
| **Webhook saliente** | Llamada HTTP que el sistema dispara hacia un sistema del cliente cuando ocurre un evento, normalmente firmada con HMAC. |
| **Idempotency-Key** | Header HTTP con un UUID único por operación; permite que reintentos no produzcan efectos duplicados. |
| **Deployment-per-customer** | Estrategia de despliegue donde cada cliente tiene su propia instancia (BD + app + URL) en lugar de compartir una instalación multi-tenant. Adoptada en este sistema. |
| **`UserYardAccess`** | Entidad que controla qué usuarios pueden ver y operar qué yards, con un rol específico por yard. |
| **YMS** | Yard Management System. |
| **TMS** | Transportation Management System. |
| **WMS** | Warehouse Management System. |
| **ERP** | Enterprise Resource Planning. |
| **LFPDPPP** | Ley Federal de Protección de Datos Personales en Posesión de los Particulares (México). |
| **TDE** | Transparent Data Encryption (cifrado en reposo a nivel SQL Server). |

---

*Fin del documento.*
