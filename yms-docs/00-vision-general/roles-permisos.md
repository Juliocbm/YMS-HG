# YMS — Modelo de roles y permisos por yard

## Documento ejecutivo de referencia

> **Versión:** 1.5
> **Última actualización:** 13 de mayo de 2026
> **Cambios desde versión anterior:** depuración del alcance tras 8ª validación (ADRs 038-040). Matriz de operación diaria reorganizada alrededor del nuevo flujo (registro de entrada/salida con QR de hoja de salida + rondín de confirmación de zonas). Acciones sobre slots eliminadas; acciones sobre catálogos agregadas.

> Este documento explica de forma concreta cómo el sistema YMS **controla quién puede hacer qué** dentro de cada patio. La arquitectura de permisos es lo que garantiza que el sistema sea **operativamente seguro**: un integrante del personal de patio no puede forzar cierres administrativos, un viewer no puede registrar entradas ni confirmar zonas, un YardManager solo tiene autoridad sobre sus yards. Este documento sirve para entender el modelo, validar permisos, y resolver dudas cuando el cliente decida quién accede a qué.

---

## Conceptos fundamentales

### Modelo conceptual

El sistema YMS tiene **dos niveles de roles** que actúan en conjunto:

1. **Rol global (`GlobalRole`):** define el "nivel" del usuario en el sistema completo.
2. **Rol por yard (`YardRole`):** define qué puede hacer ese usuario en cada yard específico.

```
Usuario
  ├── GlobalRole          (uno solo: Admin | Operator | Viewer)
  └── UserYardAccess[]    (cero o más, una por cada yard al que accede)
        └── YardRole       (YardManager | Operator | Viewer por yard)
```

### Roles globales

| Rol global | Significado | Acceso a yards |
|---|---|---|
| **`Admin`** | Administrador del sistema completo | Acceso implícito a TODOS los yards (sin necesidad de filas en `UserYardAccess`) |
| **`Operator`** | Usuario operativo | Acceso solo a yards donde tiene `UserYardAccess` activa |
| **`Viewer`** | Usuario de solo lectura | Acceso solo a yards donde tiene `UserYardAccess` activa |

### Roles por yard

| Rol por yard | Significado | Acciones típicas |
|---|---|---|
| **`YardManager`** | Jefe de patio del yard | Configurar layout de zonas, gestionar usuarios del yard, forzar cierre de registros de entrada, cambiar zona de un trailer sin esperar rondín, resolver anomalías |
| **`Operator`** | Personal de patio del yard | Registrar entradas/salidas (QR de hoja de salida o manual), confirmar/corregir zonas en rondín, registrar visitantes, reportar anomalías |
| **`Viewer`** | Solo lectura del yard | Ver tablero, consultar histórico, generar reportes |

### Reglas duras del sistema

1. **Un usuario tiene exactamente UN rol global.**
2. **Un usuario puede tener distintos roles por yard.** Por ejemplo: ser `YardManager` en Dulces Nombres y solo `Viewer` en otro patio futuro.
3. **`Admin` global es transversal.** No requiere filas en `UserYardAccess` para acceder a ningún yard.
4. **El rol "más alto entre Global y Yard" prevalece.** Si un usuario es `Admin` global, sus permisos por yard se ignoran (siempre tiene todos).
5. **Toda gestión de permisos queda auditada** en `AuditLog` con timestamp, usuario que otorgó/revocó, y datos del cambio.
6. **Los permisos se cachean por 5 minutos** para performance. Cambios pueden tardar hasta 5 min en propagarse, salvo invalidación explícita.

---

## La regla de oro del modelo

> **Para cualquier acción dentro de un yard, el sistema verifica:**
>
> 1. ¿El usuario es `Admin` global? → Permitido siempre.
> 2. Si no, ¿tiene `UserYardAccess` activa para este yard?
> 3. Si sí, ¿su `YardRole` es ≥ al mínimo requerido para esta acción?

Esto se ejecuta automáticamente en cada endpoint protegido sin que el desarrollador tenga que verificarlo manualmente cada vez. El sistema rechaza con `403 Forbidden` si el usuario no tiene el nivel suficiente.

### Jerarquía de permisos por yard

```
YardManager  >  Operator  >  Viewer
```

Si un endpoint requiere mínimo `Operator`, también lo pueden ejecutar `YardManager` (porque está arriba). Si requiere `YardManager`, NO lo puede ejecutar un `Operator` (queda abajo).

---

## Matriz exhaustiva de permisos

### Acciones de operación diaria

| Acción | Viewer | Operator | YardManager | Admin |
|---|:---:|:---:|:---:|:---:|
| Ver tablero del yard (por zonas) | ✅ | ✅ | ✅ | ✅ |
| Buscar trailers en este yard | ✅ | ✅ | ✅ | ✅ |
| Ver detalle de un trailer | ✅ | ✅ | ✅ | ✅ |
| Ver historial de un trailer | ✅ | ✅ | ✅ | ✅ |
| Registrar entrada — escaneo QR de hoja de salida | ❌ | ✅ | ✅ | ✅ |
| Registrar entrada — captura manual con campos mínimos | ❌ | ✅ | ✅ | ✅ |
| Registrar salida — escaneo QR o captura manual | ❌ | ✅ | ✅ | ✅ |
| Capturar sellos al entrar | ❌ | ✅ | ✅ | ✅ |
| Verificar sellos al salir | ❌ | ✅ | ✅ | ✅ |
| **Confirmar zona en rondín** | ❌ | ✅ | ✅ | ✅ |
| **Corregir zona en rondín** | ❌ | ✅ | ✅ | ✅ |
| **Marcar trailer como no encontrado en rondín** | ❌ | ✅ | ✅ | ✅ |
| Registrar trailer visitante (sin Samsara) | ❌ | ✅ | ✅ | ✅ |
| Tomar foto de evidencia | ❌ | ✅ | ✅ | ✅ |

### Acciones de gestión de excepciones

| Acción | Viewer | Operator | YardManager | Admin |
|---|:---:|:---:|:---:|:---:|
| Reportar anomalía manual | ❌ | ✅ | ✅ | ✅ |
| Ver lista de anomalías del yard | ✅ | ✅ | ✅ | ✅ |
| Iniciar investigación de anomalía | ❌ | ❌ | ✅ | ✅ |
| Resolver anomalía con razón | ❌ | ❌ | ✅ | ✅ |
| Descartar anomalía con razón | ❌ | ❌ | ✅ | ✅ |
| Forzar cierre de registro de entrada con razón | ❌ | ❌ | ✅ | ✅ |
| Cambiar zona de un trailer sin esperar rondín | ❌ | ❌ | ✅ | ✅ |
| Ver bitácora del personal de patio del yard | ❌ | ❌ | ✅ | ✅ |

### Acciones de configuración del yard

| Acción | Viewer | Operator | YardManager | Admin |
|---|:---:|:---:|:---:|:---:|
| Abrir el Editor de Zonas | ❌ | ❌ | ✅ | ✅ |
| Crear/editar/eliminar zonas | ❌ | ❌ | ✅ | ✅ |
| Editar perímetro del patio 🔮 (post-MVP) | ❌ | ❌ | ❌ | ❌ (no implementado en MVP) |
| Publicar nueva versión de layout | ❌ | ❌ | ✅ | ✅ |
| Forzar cierre de editor de otro usuario | ❌ | ❌ | ❌ | ✅ |

### Acciones de configuración de catálogos operativos

| Acción | Viewer | Operator | YardManager | Admin |
|---|:---:|:---:|:---:|:---:|
| Crear/editar `Carrier` | ❌ | ❌ | ❌ | ✅ |
| Crear/editar `Line` (HG, CH, RL, LD) | ❌ | ❌ | ❌ | ✅ |
| Crear/editar `TripType` | ❌ | ❌ | ❌ | ✅ |
| Crear/editar `ContentType` | ❌ | ❌ | ❌ | ✅ |
| Crear/editar `Origin` / `Destination` | ❌ | ❌ | ❌ | ✅ |
| Activar/desactivar (soft delete) entradas de catálogo | ❌ | ❌ | ❌ | ✅ |

### Acciones de gestión de usuarios

| Acción | Viewer | Operator | YardManager | Admin |
|---|:---:|:---:|:---:|:---:|
| Otorgar `UserYardAccess` a un usuario para este yard | ❌ | ❌ | ✅ | ✅ |
| Revocar `UserYardAccess` para este yard | ❌ | ❌ | ✅ | ✅ |
| Cambiar rol de yard de otro usuario | ❌ | ❌ | ✅ | ✅ |
| Crear nuevos usuarios en el sistema | ❌ | ❌ | ❌ | ✅ |
| Eliminar usuarios del sistema | ❌ | ❌ | ❌ | ✅ |
| Cambiar `GlobalRole` de un usuario | ❌ | ❌ | ❌ | ✅ |
| Promover a `Admin` global | ❌ | ❌ | ❌ | ✅ |

### Acciones administrativas globales del sistema

| Acción | Viewer | Operator | YardManager | Admin |
|---|:---:|:---:|:---:|:---:|
| Crear nuevos yards | ❌ | ❌ | ❌ | ✅ |
| Eliminar yards | ❌ | ❌ | ❌ | ✅ |
| Configurar credenciales de Samsara | ❌ | ❌ | ❌ | ✅ |
| Configurar webhooks salientes | ❌ | ❌ | ❌ | ✅ |
| Modificar settings globales del sistema | ❌ | ❌ | ❌ | ✅ |
| Acceder a auditoría completa del sistema | ❌ | ❌ | Solo de sus yards | ✅ |

### Acciones especiales de la caseta de vigilancia

> El personal de caseta tiene rol `Operator` con acceso a una vista especializada ("Modo caseta") pero comparte la matriz de permisos del Operator regular.

| Acción | Viewer | Operator | YardManager | Admin |
|---|:---:|:---:|:---:|:---:|
| Activar "Modo caseta" en yms-web | ❌ | ✅ | ✅ | ✅ |
| Ver trailers aproximándose al yard | ❌ | ✅ | ✅ | ✅ |
| Registrar entradas con QR de hoja de salida o captura manual | ❌ | ✅ | ✅ | ✅ |
| Registrar visitantes (sin Samsara) | ❌ | ✅ | ✅ | ✅ |
| Ver alertas de salida sin registrar (`UnexpectedManualGap`) | ❌ | ✅ | ✅ | ✅ |

---

## Flujos administrativos clave

### Flujo 1 — Otorgar acceso a un usuario en un yard

**Quién ejecuta:** `YardManager` (de ese yard) o `Admin`.

```
T+0   YardManager abre yms-web → Admin → Usuarios del yard.

T+1   Click en "+ Otorgar acceso".

T+2   Modal pide:
      - Email del usuario (autocompletado contra User existente).
      - Rol por yard a otorgar (YardManager / Operator / Viewer).
      - Notas opcionales (motivo).

T+3   [Confirmar]. Sistema:
      - Verifica que el usuario existe.
      - Verifica que el quien otorga tiene permiso (YardManager+ del yard).
      - Crea fila en UserYardAccess con GrantedBy = usuario actual.
      - Genera entrada en AuditLog: "UserYardAccess.Granted".
      - Notifica al usuario afectado por email/SignalR.

T+4   El usuario afectado refresca su sesión y ve el yard nuevo.
      (O espera hasta 5 min por cache de permisos.)
```

**Nota importante:** un YardManager solo puede otorgar acceso a yards donde él mismo tiene rol `YardManager`. NO puede dar acceso a yards donde es solo `Operator` o `Viewer`.

---

### Flujo 2 — Revocar acceso a un usuario en un yard

**Quién ejecuta:** `YardManager` (de ese yard) o `Admin`.

```
T+0   YardManager abre lista de usuarios del yard.

T+1   Localiza al usuario a revocar.

T+2   Click en "Revocar acceso".

T+3   Modal de confirmación:
      "Esto revocará el acceso de [Email] a este yard.
       ¿Razón? (opcional)"

T+4   [Confirmar]. Sistema:
      - Marca UserYardAccess.RevokedAt = ahora.
      - Marca RevokedByUserId = usuario actual.
      - Genera entrada en AuditLog: "UserYardAccess.Revoked".
      - Invalida cache de permisos del usuario afectado (cambio inmediato).
      - Si el usuario está conectado vía SignalR, lo desuscribe del grupo del yard.

T+5   El usuario afectado pierde acceso al yard inmediatamente.
      Si tenía pestañas abiertas, recibe error 403 al siguiente request.
```

---

### Flujo 3 — Cambiar el rol de un usuario en un yard

**Quién ejecuta:** `YardManager` o `Admin`.

```
T+0   YardManager abre detalle del usuario en este yard.

T+1   Ve rol actual (ej. "Operator") y opción "Cambiar rol".

T+2   Click en "Cambiar rol".

T+3   Modal pide:
      - Nuevo rol (YardManager / Operator / Viewer).
      - Razón obligatoria.

T+4   [Confirmar]. Sistema:
      - Modifica YardRole en UserYardAccess existente.
      - Genera entrada en AuditLog: "UserYardAccess.RoleChanged"
        con OldRole y NewRole.
      - Invalida cache de permisos.
      - Notifica al usuario afectado.
```

> **Caso especial:** un YardManager NO puede degradarse a sí mismo. Para evitar quedar sin YardManager en un yard, el sistema rechaza la operación si el usuario actual es el único `YardManager` activo del yard. En ese caso, el `Admin` global debe hacer el cambio.

---

### Flujo 4 — Crear un nuevo usuario en el sistema

**Quién ejecuta:** `Admin` (exclusivo).

```
T+0   Admin abre yms-web → Sistema → Usuarios → "+ Nuevo usuario".

T+1   Modal pide:
      - Email (único, será el identificador).
      - Nombre completo.
      - GlobalRole (Admin / Operator / Viewer).
      - Estado inicial (activo por defecto).
      - Contraseña inicial (con flag de "forzar cambio en primer login").

T+2   [Crear]. Sistema:
      - Crea registro User con hash de contraseña.
      - Genera entrada en AuditLog: "User.Created".
      - Envía email de bienvenida con instrucciones de primer acceso.

T+3   El nuevo usuario aparece en el catálogo.
      Para darle acceso a yards específicos, el Admin (o el YardManager
      correspondiente) debe ejecutar el Flujo 1 ("Otorgar acceso").
```

> **Importante:** crear un usuario NO le da acceso automático a ningún yard, salvo que su `GlobalRole` sea `Admin`. Es responsabilidad de quien crea (o de los YardManagers) otorgar accesos por yard.

---

### Flujo 5 — Promover/degradar el rol global de un usuario

**Quién ejecuta:** `Admin` (exclusivo).

```
T+0   Admin abre detalle del usuario.

T+1   Ve "GlobalRole actual: Operator" + opción "Cambiar rol global".

T+2   Click en "Cambiar rol global".

T+3   Modal de confirmación destructiva:
      - Nuevo GlobalRole (Admin / Operator / Viewer).
      - Razón obligatoria + texto libre.
      - Si promueve a Admin: confirmación adicional ("Esta persona
        tendrá acceso completo a todos los yards. Tipea el email
        del usuario para confirmar.").

T+4   [Confirmar]. Sistema:
      - Modifica User.GlobalRole.
      - Genera entrada en AuditLog: "User.GlobalRoleChanged"
        con detalle del cambio.
      - Invalida cache de permisos del usuario.
      - Notifica al usuario afectado.
```

> **Práctica recomendada:** mantener el número de usuarios `Admin` global al mínimo (1-2 personas máximo). Cada Admin tiene autoridad total sobre el sistema.

---

## Mitigaciones contra abuso de poder

> Esta sección documenta las **medidas existentes en el sistema** para evitar que los roles con poder elevado (especialmente `YardManager` y `Admin`) puedan ser usados de forma indebida sin que se detecte. Estas mitigaciones NO previenen abusos en tiempo real, pero **garantizan trazabilidad completa** para auditoría posterior.

### Riesgo 1 — YardManager fuerza cierres de registro para encubrir errores

**Escenario:** un integrante del personal de patio captura mal una entrada (folio equivocado, zona incorrecta, sellos no registrados). El YardManager fuerza el cierre del registro sin documentar bien la razón, dificultando rastrear el error original.

**Mitigaciones existentes:**

- **Razón obligatoria estructurada**: el sistema NO permite forzar cierre sin seleccionar una de las razones predefinidas: `OperatorUnavailable`, `WrongEntry`, `EmergencyOperation`, `AdministrativeCorrection`. Esto permite reportes posteriores ("¿cuántos cierres forzados hubo este mes y de qué tipo?").
- **Audit log inmutable**: cada acción queda registrada con timestamp, usuario, razón y datos previos. Un Admin puede consultar después.
- **Notificación al personal de patio afectado**: si el YardManager fuerza el cierre de un registro que el personal de patio había hecho, el personal de patio recibe notificación. Esto crea un círculo de revisión social.
- **Confirmación destructiva tipo GitHub**: forzar cierre requiere tipear el folio o el número del trailer, evitando clicks accidentales.

### Riesgo 2 — YardManager cambia zona de trailers sin justificación operativa

**Escenario:** el YardManager mueve trailers entre zonas sin razón clara, generando ruido en el histórico (típicamente para "corregir" en vez de esperar al rondín del personal de patio).

**Mitigaciones existentes:**

- **Razón obligatoria estructurada**: `WrongInitialZone`, `OperatorError`, `OperationalAdjustment`. NO se permite cambiar zona sin razón.
- **Movimientos quedan en MovementEvent**: cada cambio genera un evento `InternalMove` o `OperatorZoneCorrected` que persiste para siempre.
- **Notificación al personal de patio original**: misma lógica que el riesgo 1.

### Riesgo 3 — YardManager modifica el layout para "ocultar" zonas problemáticas

**Escenario:** el YardManager elimina o renombra una zona donde hubo problemas operativos, intentando "borrar" el histórico.

**Mitigaciones existentes:**

- **Histórico preservado por LayoutVersion**: los layouts antiguos quedan como `Superseded`, NO se borran. Un registro de marzo del año pasado sigue siendo consultable con la geometría de zonas correcta de ese momento.
- **MovementEvent referencia LayoutVersionId**: cada movimiento histórico apunta a la versión del layout vigente cuando ocurrió. Eliminar zonas actuales no afecta el histórico.
- **Notas obligatorias al publicar**: cada nueva versión de layout requiere descripción del cambio.
- **Audit log de publicaciones**: cada publicación queda con usuario y razón.

### Riesgo 4 — YardManager otorga acceso a personas no autorizadas

**Escenario:** el YardManager da acceso de Operator a alguien que no debería tenerlo.

**Mitigaciones existentes:**

- **Audit log de UserYardAccess**: cada otorgamiento, revocación y cambio de rol queda registrado con quién lo hizo, cuándo, y razón.
- **Notificación al Admin**: cambios significativos (especialmente otorgar `YardManager`) pueden generar alerta para revisión del Admin (post-MVP, ver "Limitaciones conocidas").
- **Reporte mensual sugerido**: el Admin debería revisar el AuditLog mensualmente para detectar patrones inusuales.

### Riesgo 5 — Admin global con malas intenciones

**Escenario:** un usuario con `GlobalRole = Admin` puede hacer prácticamente cualquier cosa en el sistema.

**Mitigaciones existentes:**

- **Mantener número mínimo de Admins**: práctica recomendada, no enforced por el sistema.
- **Audit log de promociones**: cualquier promoción a `Admin` global queda registrada.
- **Confirmación destructiva al promover**: requiere tipear email del usuario.
- **No hay forma de borrar el AuditLog**: ni siquiera el Admin puede eliminar registros del log (append-only por diseño).

### Limitaciones conocidas (no mitigadas en MVP)

Estas son **limitaciones reales del modelo actual** que NO están resueltas. Documentadas con honestidad para que el cliente sepa qué esperar:

| Limitación | Impacto | Posible mejora post-MVP |
|---|---|---|
| **Audit log detecta abusos pero NO los previene en tiempo real.** | Detección post-mortem. Si un YardManager actúa mal, se descubre después al revisar logs. | Workflow de aprobación dual para acciones sensibles (forzar cierre de registro con aprobación de otro YardManager). |
| **No hay alerta automática al Admin** cuando un YardManager hace muchas acciones sensibles. | El Admin debe revisar logs proactivamente. | Sistema de alertas configurables (ej. "alertar si un usuario hace > 5 cierres forzados por día"). |
| **No hay enforcement de "número mínimo de Admins"**. | En teoría, un Admin podría degradar a todos los demás Admins (incluyéndose a sí mismo). | Validación que requiera mantener al menos 1 Admin activo. |
| **No hay segregación temporal**. | Un usuario con permiso de YardManager lo tiene 24/7. | Permisos con horarios (ej. "solo durante turno de día"). |
| **No hay aprobación dual para acciones destructivas**. | Un YardManager actúa solo, sin segunda autorización. | Workflow de aprobación dual con notificación a otro YardManager o Admin. |

> **Estas limitaciones NO afectan el correcto funcionamiento del sistema** — solo son áreas de mejora si la operación lo amerita. El modelo actual es **operativamente seguro y trazable**, suficiente para el MVP de Hg Transportaciones.

---

## Casos especiales y reglas de negocio

### Caso 1 — Un usuario con dos yards y roles distintos

**Escenario:** Juan es `YardManager` en Dulces Nombres y `Viewer` en otro patio futuro de Hg.

**Comportamiento del sistema:**

- En Dulces Nombres: puede hacer todo lo de YardManager (incluido configurar layout, gestionar usuarios del yard).
- En el otro patio: solo puede consultar; cualquier intento de acción operativa devuelve `403 Forbidden`.
- En el dashboard global, ve ambos yards con indicación clara de su rol en cada uno.

### Caso 2 — Admin global vs YardManager

**Escenario:** María es `Admin` global. Ana es `YardManager` de Dulces Nombres.

**Comportamiento del sistema:**

- María puede hacer todo lo que Ana puede en Dulces Nombres + acciones globales (crear yards, configurar Samsara, etc.).
- Ana NO puede hacer las acciones globales (su poder se limita a Dulces Nombres).
- Si Ana entra al editor del yard y María quiere también, María puede forzar el cierre del editor de Ana (privilegio de Admin).

### Caso 3 — Personal de patio sin acceso a un yard intenta operación

**Escenario:** Pedro es `Operator` global pero NO tiene `UserYardAccess` para Dulces Nombres. Intenta registrar la entrada de un trailer.

**Comportamiento del sistema:**

- El backend devuelve `403 Forbidden` al recibir la petición.
- El frontend muestra mensaje claro: "No tienes acceso a este yard."
- La acción NO se ejecuta. NO se modifica nada en la base de datos.
- Queda registro en AuditLog del intento fallido (para detectar patrones de acceso no autorizado).

### Caso 4 — Usuario inactivado

**Escenario:** Carlos era `Operator` con acceso a Dulces Nombres. Se va de la empresa. El Admin lo desactiva.

**Comportamiento del sistema:**

- `User.IsActive = false`. Todas sus sesiones activas son invalidadas inmediatamente.
- Sus `UserYardAccess` activas NO se eliminan automáticamente (preservan histórico).
- En cualquier intento de login, recibe error: "Usuario inactivo. Contacta al administrador."
- En AuditLog histórico, sus acciones siguen consultables (NO se borran).

### Caso 5 — Auto-degradación bloqueada

**Escenario:** Ana es la única `YardManager` activa de Dulces Nombres. Intenta degradarse a sí misma.

**Comportamiento del sistema:**

- El sistema detecta que es la única YardManager activa.
- Rechaza la operación con mensaje: "No puedes degradarte porque eres la única YardManager activa de este yard. Pide al Admin global que asigne otro YardManager primero."
- La operación NO se ejecuta.

---

## Auditoría y trazabilidad

### Eventos auditados automáticamente

Cada acción significativa relacionada con permisos genera entrada en `AuditLog`:

| Evento | Datos registrados |
|---|---|
| `User.Created` | Email, GlobalRole inicial, creador |
| `User.GlobalRoleChanged` | OldRole, NewRole, razón, ejecutor |
| `User.Activated` / `User.Deactivated` | Razón, ejecutor |
| `UserYardAccess.Granted` | UserId, YardId, YardRole, otorgante, razón |
| `UserYardAccess.Revoked` | UserId, YardId, revocador, razón |
| `UserYardAccess.RoleChanged` | UserId, YardId, OldRole, NewRole, ejecutor, razón |
| `Yard.Created` / `Yard.Deleted` | Datos del yard, ejecutor |
| `LayoutVersion.Published` | Versión, cambios resumidos, ejecutor |
| `Anomaly.Resolved` / `Anomaly.Dismissed` | AnomalyId, razón, resolutor |
| `Assignment.ForceClosed` | AssignmentId, razón, ejecutor |
| `Assignment.ZoneChanged` | AssignmentId, OldZoneId, NewZoneId, razón, ejecutor |
| `Trailer.ZoneConfirmed` | TrailerId, ZoneId, personal de patio, contexto (rondín) |
| `Trailer.ZoneCorrected` | TrailerId, OldZoneId (GPS), NewZoneId (personal de patio), nota |
| `ShipmentDocument.Scanned` | DocumentId, Folio, TrailerId, MovementEventId, escáner |
| `ShipmentDocument.ManuallyCreated` | DocumentId, Folio, creador, razón |

### Quién puede consultar la auditoría

| Rol | Alcance de auditoría |
|---|---|
| `Viewer` | NO tiene acceso |
| `Operator` | Solo sus propias acciones (limitado) |
| `YardManager` | Todas las acciones de los yards donde es manager |
| `Admin` | Auditoría completa del sistema |

### Inmutabilidad del audit log

> **El AuditLog es append-only por diseño.** Ni siquiera el `Admin` puede eliminar entradas. Esta es una garantía técnica fuerte que protege el historial de manipulación.

---

## Cómo se aplica el modelo en el sistema (resumen técnico)

### Verificación automática en endpoints

Cada endpoint del API que opera sobre un yard tiene un atributo declarativo que define el mínimo rol requerido. El sistema verifica automáticamente antes de ejecutar la lógica del endpoint:

```
Endpoint                                         Mínimo rol requerido
GET    /yards/{id}/board                         Viewer
POST   /yards/{id}/movements/register-entry      Operator
POST   /yards/{id}/movements/register-exit       Operator
POST   /yards/{id}/trailers/{id}/confirm-zone    Operator
POST   /yards/{id}/layouts                       YardManager
POST   /yards/{id}/assignments/{id}/force-close  YardManager
POST   /catalogs/carriers                        Admin (global)
DELETE /yards                                    Admin (global)
```

Si el usuario no cumple el mínimo, recibe `403 Forbidden` automáticamente sin que la lógica del endpoint se ejecute.

### Filtrado automático en queries

Cuando un usuario lista recursos de múltiples yards (ej. "todos mis trailers"), el sistema filtra automáticamente por los yards a los que el usuario tiene acceso:

- `Admin` global ve todos los yards.
- `Operator`/`Viewer` ve solo los yards donde tiene `UserYardAccess` activa.

Esto evita que un usuario pueda ver datos de yards a los que no tiene acceso, ni siquiera por error de programación.

### Cache de permisos

Los permisos de un usuario se cachean por 5 minutos para evitar consultas repetidas a la base de datos. Cuando hay cambios significativos (revocar acceso, cambiar rol), el cache se invalida explícitamente para que el cambio sea inmediato. En cambios menos críticos, el usuario podría tener acceso "fantasma" hasta 5 minutos después de la revocación.

---

## Decisiones de diseño tomadas

### Decisión 1: Dos niveles de roles (Global + por Yard)

**Adoptado:** GlobalRole + YardRole, no un único rol monolítico.

**Justificación:** permite que una misma persona sea YardManager en un yard y Viewer en otro (caso real cuando hay múltiples yards). Un único rol monolítico forzaría duplicar usuarios.

### Decisión 2: Admin global con acceso implícito a todos los yards

**Adoptado:** un usuario `Admin` global NO necesita filas en `UserYardAccess`.

**Justificación:** simplifica casos de soporte y mantenimiento. Al promover a Admin, no hace falta generar filas para cada yard existente.

**Trade-off aceptado:** una promoción a Admin es decisión grande con impacto inmediato en todos los yards.

### Decisión 3: Cache de permisos con 5 min TTL

**Adoptado:** los permisos se cachean para performance.

**Justificación:** consultar permisos en cada request sería costoso. 5 minutos es balance razonable entre performance y propagación de cambios.

**Trade-off aceptado:** cambios pueden tardar hasta 5 min en propagarse, salvo invalidación explícita en cambios críticos.

### Decisión 4: AuditLog append-only sin posibilidad de borrado

**Adoptado:** ni siquiera el Admin puede eliminar entradas del AuditLog.

**Justificación:** garantía técnica fuerte para investigaciones posteriores. Sin esta regla, un mal actor con acceso de Admin podría borrar evidencia.

### Decisión 5: Sin workflow de aprobación dual en MVP

**Adoptado:** acciones destructivas (forzar cierre de registro de entrada, cambiar zona sin rondín, eliminar zona del layout) requieren confirmación pero NO segunda autorización.

**Justificación:** simplicidad operativa. Aprobación dual es viable post-MVP si la operación lo amerita.

**Trade-off aceptado:** confiar en el YardManager + audit log + razón obligatoria como mitigaciones suficientes para el MVP.

### Decisión 6: Bloqueo de auto-degradación del único YardManager

**Adoptado:** el sistema rechaza si un usuario intenta degradarse a sí mismo siendo el único YardManager activo del yard.

**Justificación:** previene quedar sin YardManager en un yard, que dejaría imposible gestionarlo.

---

## Resumen ejecutivo

### Qué garantiza el modelo

1. **Cada acción tiene un mínimo rol requerido**, verificado automáticamente.
2. **Los permisos se distribuyen por yard**, permitiendo separación entre patios.
3. **Toda gestión queda auditada** de forma inmutable.
4. **Las mitigaciones contra abuso son trazables**: razón obligatoria, audit log, notificaciones.
5. **El Admin global es transversal** pero está limitado en número por convención.

### Qué NO garantiza (limitaciones honestas)

1. NO previene abusos en tiempo real, solo los detecta post-mortem.
2. NO hay aprobación dual para acciones destructivas.
3. NO hay alertas automáticas al Admin sobre patrones sospechosos.
4. NO hay segregación temporal (permisos son 24/7).

Estas limitaciones son **aceptables para el MVP** y pueden mejorarse post-Go-Live si la operación lo demanda.

---



---

## Documentos relacionados

- **`03-workflows-operativos/registro-entrada.md`** — permisos aplicados al flujo de entrada (QR de hoja de salida + manual)
- **`03-workflows-operativos/registro-salida.md`** — permisos aplicados al flujo de salida (con verificación de sellos)
- **`03-workflows-operativos/rondin.md`** — permisos de confirmación/corrección de zona en rondín
- **`03-workflows-operativos/anomalias.md`** — permisos para resolver anomalías
- **`03-workflows-operativos/editor-layout.md`** — permisos del Editor de Zonas
- **`00-vision-general/glosario.md`** — definición de cada actor

> Para mapa completo de la documentación, ver `yms-indice.md`.

*Documento ejecutivo del modelo de roles y permisos por yard — referencia operativa.*
