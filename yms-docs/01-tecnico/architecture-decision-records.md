# YMS — Architecture Decision Records (ADR)

> **Documento maestro de decisiones arquitectónicas del proyecto Yard Management System.**
>
> **Cliente:** Hg Transportaciones — patio Dulces Nombres, Apodaca NL.
> **Versión del documento:** 1.0 (3 de mayo de 2026).
> **Fuente principal:** decisiones explícitas tomadas durante validaciones inter-bloque (V1-V12) y validación cruzada con el documento técnico maestro.

---

## Propósito

Este documento consolida las **37 decisiones arquitectónicas explícitas** que definen la forma del sistema YMS. Cada ADR sigue el formato estándar de Michael Nygard:

- **Status:** estado actual (Accepted | Superseded | Deprecated).
- **Context:** problema y fuerzas en juego al momento de decidir.
- **Decision:** qué se decidió.
- **Alternatives considered:** alternativas evaluadas y por qué se rechazaron.
- **Consequences:** efectos positivos y negativos.
- **References:** sprints, secciones del técnico, y reportes de validación.

> **Política rectora del proyecto:** priorizar SIEMPRE "lo correcto" sobre esfuerzo o tiempo. Respetar arquitecturas, patrones óptimos, estrategias robustas. Evitar sobreingeniería. Nivel enterprise. Coherencia y consistencia técnica. **El esfuerzo y el tiempo NO son factores en decisiones técnicas.**

Esta política rige todas las decisiones de este documento. Cuando una alternativa "más barata" fue rechazada, fue por mérito técnico, no por costo.

---

## Índice

### A. Arquitectura de Aplicación
- [ADR-001 — Patrón Result + Errores tipados (vs excepciones para errores de negocio)](#adr-001)
- [ADR-002 — CQRS con MediatR + Pipeline Behaviors](#adr-002)
- [ADR-003 — Idempotencia obligatoria con `X-Idempotency-Key`](#adr-003)
- [ADR-004 — Eventos de dominio con interceptor + dispatcher transaccional](#adr-004)

### B. Modelo de Datos
- [ADR-005 — Concurrencia optimista con `RowVersion` en entidades clave](#adr-005)
- [ADR-007 — Particionamiento mensual de `MovementEvent`](#adr-007)
- [ADR-008 — Multi-yard con `Trailer.CurrentYardId` nullable](#adr-008)

### C. Frontend
- [ADR-009 — NgRx Signal Store como única opción de state management](#adr-009)
- [ADR-010 — Patrón Smart/Dumb components](#adr-010)

### D. Integración Externa
- [ADR-011 — Pipeline de Samsara: webhook + worker async + polling defensivo](#adr-011)
- [ADR-012 — Outbox transaccional para webhooks salientes](#adr-012)
- [ADR-013 — Anti-duplicación de anomalías en 2 capas (cache + UNIQUE)](#adr-013)
- [ADR-014 — Geofencing: GPS identifica zona, no sub-posición](#adr-014)

### E. Seguridad
- [ADR-015 — JWT + refresh tokens con detección de reuse](#adr-015)
- [ADR-016 — Confirmación destructiva tipo GitHub para operaciones irreversibles](#adr-016)

### F. UX y Operación
- [ADR-017 — Modo Caseta sin quinto rol formal](#adr-017)
- [ADR-018 — Severidad `Low` default para anomalías GPS de zonas adyacentes](#adr-018)
- [ADR-019 — Cache 30s del dashboard summary + push SignalR (señal sin datos)](#adr-019)
- [ADR-020 — Quick-search separado de paginated search](#adr-020)

### H. Depuración del alcance (mayo 2026)
- [ADR-038 — Zona como unidad operativa mínima, Zone eliminado del modelo](#adr-038)
- [ADR-039 — GPS como mecanismo de confirmación, no fuente de verdad](#adr-039)
- [ADR-040 — ShipmentDocument (hoja de salida) con QR como entrada primaria](#adr-040)
- [ADR-041 — Inspección rápida 360° con 4 fotos obligatorias al entrar y salir](#adr-041)

---

## Convenciones de este documento

- **Estado por defecto:** todos los ADRs están `Accepted`. Si en futuro se supersede uno, se marca con su nuevo estado y el ADR que lo reemplaza.
- **Trazabilidad:** cada ADR cita los sprints donde se aplica, las secciones del documento técnico donde se discute, y los reportes de validación que lo formalizaron.
- **Naming:** los ADRs usan numeración secuencial. **No se renumeran nunca**, incluso si uno es deprecado.

---

# A. Arquitectura de Aplicación

<a id="adr-001"></a>
## ADR-001 — Patrón Result + Errores tipados (vs excepciones para errores de negocio)

**Status:** Accepted (3 de mayo de 2026)

### Context

El sistema YMS tiene 36 comandos y 22 queries (~58 handlers) que pueden fallar por razones de negocio: trailer no encontrado, zona ocupado, usuario sin permisos, validación inválida. La pregunta fundamental: ¿cómo se comunica un error desde el handler hasta el controller (y eventualmente al cliente HTTP)?

Las **fuerzas en juego**:
- **Performance:** este sistema procesa pipeline GPS a 200 eventos/min y endpoints de quick-search 100 req/min con cache misses frecuentes. La sobrecarga de excepciones es medible.
- **Consistencia arquitectónica:** un proyecto de 22 meses con 1 desarrollador necesita un patrón único y predecible. Mezclar paradigmas envejece mal.
- **Testabilidad:** los tests deben ser declarativos, no depender de tipos de excepción.
- **Composición:** muchos handlers encadenan validaciones (validar zona → validar trailer → validar layout → ejecutar). Esto debe componer naturalmente.
- **Recomendación del técnico:** sección 14.2.4 explícitamente dice que las excepciones son "caras" y que se debe usar Result<T>.

### Decision

**Todos los handlers de dominio (commands + queries) devuelven `Result<T>` o `Result`.** Las excepciones se reservan EXCLUSIVAMENTE para errores verdaderamente excepcionales (infraestructura, OOM, cancelación, configuración faltante).

Implementación:
```csharp
public sealed record Error(string Code, string Message, ErrorType Type)
{
    public static readonly Error None = new(string.Empty, string.Empty, ErrorType.None);
    public static Error NotFound(string code, string message)   => new(code, message, ErrorType.NotFound);
    public static Error Validation(string code, string message) => new(code, message, ErrorType.Validation);
    public static Error Conflict(string code, string message)   => new(code, message, ErrorType.Conflict);
    public static Error Forbidden(string code, string message)  => new(code, message, ErrorType.Forbidden);
    public static Error Unauthorized(string code, string message) => new(code, message, ErrorType.Unauthorized);
    public static Error Unexpected(string code, string message) => new(code, message, ErrorType.Unexpected);
}

public enum ErrorType { None, NotFound, Validation, Conflict, Forbidden, Unauthorized, Unexpected }

public class Result<T> : Result
{
    public T Value { get; }
    // ... Bind, BindAsync, Map, Match, conversiones implícitas
}
```

Errores válidos para excepciones:
- `OperationCanceledException` (cancelación de token).
- `OutOfMemoryException`, `StackOverflowException`.
- Errores de configuración al iniciar (secret faltante).
- `DbUpdateException` no anticipada (capturada por `ExceptionToResultBehavior` y convertida a Result).

### Consequences

**Positivas:**
- Contrato explícito en cada firma de método.
- Performance: cero overhead de excepciones para errores de negocio.
- Tests declarativos y consistentes.
- Composición natural con `Bind` y `Map` para validaciones encadenadas.
- Mapping uniforme a HTTP via `ResultExtensions.ToActionResult(this)`.
- Coherencia con el documento técnico maestro.

**Negativas:**
- **Curva de aprendizaje:** desarrolladores acostumbrados a excepciones requieren ajuste mental inicial.
- **Refactor inicial costoso:** durante el desarrollo del proyecto se refactorizaron 22 throws a Result.Failure. Si el patrón se hubiera adoptado desde el Sprint 10, no habría sido necesario.
- **Métodos del dominio aún pueden lanzar para invariantes:** `assignment.Release()` puede lanzar `InvalidOperationException` si ya está liberada. Es decisión deliberada — el dominio protege sus invariantes con excepciones; el handler captura y convierte a Result.

### References

- **Sprints donde se aplica:** 10, 11, 11.5, 12, 13, 14, 14.5, 15, 16, 17, 18, 18.5, 19, 20, 21, 21.5 (todos los handlers de Fase 2).
- **Sprint donde se declara:** 2.5 día 1 (`Result<T>`, `Error`, `ErrorType`), día 2 (`ValidationBehavior`, `ExceptionToResultBehavior`), día 6 (`ResultExtensions.ToActionResult`).
- **Documento técnico:** sección 14.2.4 "Patrón Result + Errores tipados".
- **Reporte de validación:** validación cruzada técnica (V1) — documento histórico eliminado tras consolidación; hallazgo aplicado al modelo.
- **Decisión del usuario:** turno donde se eligió Opción (a) "Refactor completo a Result<T>" sobre Opción (c) "Híbrido pragmático".

---

<a id="adr-002"></a>
## ADR-002 — CQRS con MediatR + Pipeline Behaviors

**Status:** Accepted

### Context

La capa de aplicación necesita estructura para manejar comandos (escritura) y queries (lectura) de manera consistente. Sin un pattern, cada feature inventaría su propia organización: services con métodos, controllers con lógica de negocio, repositorios con queries embebidas, etc.

**Fuerzas en juego:**
- **Cross-cutting concerns:** validation, logging, transactions, idempotency, exception handling deben aplicarse uniformemente a todos los handlers.
- **Testabilidad:** handlers aislados son trivialmente testeables.
- **Composabilidad:** features complejas (ej. RegisterEntry que valida zona + valida trailer + crea assignment + emite eventos) deben componer claramente.
- **Onboarding:** un dev nuevo debe encontrar cualquier handler en segundos siguiendo convención.

### Decision

**Adoptar CQRS lite con MediatR como mediador y pipeline behaviors para cross-cutting concerns.**

Estructura:
```
YMS.Application/
├── Commands/
│   └── Trailers/
│       └── RegisterTrailer/
│           ├── RegisterTrailerCommand.cs
│           ├── RegisterTrailerCommandHandler.cs
│           └── RegisterTrailerCommandValidator.cs
├── Queries/
│   └── Trailers/
│       └── GetTrailer/
│           ├── GetTrailerQuery.cs
│           └── GetTrailerQueryHandler.cs
├── Common/
│   ├── Behaviors/
│   │   ├── LoggingBehavior.cs
│   │   ├── ExceptionToResultBehavior.cs
│   │   ├── ValidationBehavior.cs
│   │   ├── TransactionBehavior.cs
│   │   └── IdempotencyBehavior.cs
│   └── ...
```

Orden de behaviors (registrado en `Program.cs`):
1. **Logging** — antes de todo, captura inicio/fin/error.
2. **ExceptionToResult** — captura excepciones inesperadas y las convierte a `Result.Failure(Error.Unexpected)`.
3. **Validation** — ejecuta `IValidator<TRequest>` (FluentValidation) antes del handler.
4. **Transaction** — abre `BeginTransactionAsync` para commands con efectos persistidos.
5. **Idempotency** — verifica `X-Idempotency-Key` para evitar doble ejecución.
6. **Handler** — lógica de negocio.

Convenciones:
- **Naming:** `XxxCommand` / `XxxCommandHandler` / `XxxCommandValidator`. `YyyQuery` / `YyyQueryHandler`.
- **Una carpeta por command/query.** Facilita encontrar relacionados.
- **Comandos de escritura:** implementan `IIdempotentCommand<Result<TResponse>>`.
- **Comandos de lectura (queries):** implementan `IRequest<Result<TResponse>>`.

### Consequences

**Positivas:**
- Separación clara entre lectura y escritura.
- Cross-cutting concerns aplicados uniformemente vía pipeline.
- Handlers son la unidad mínima de testing — trivialmente aislables.
- Onboarding rápido: convención uniforme.
- MediatR es probada en producción, mantenida activamente.

**Negativas:**
- **Boilerplate:** cada feature requiere 3-4 archivos (command, handler, validator, posible DTO).
- **Indirección:** debugger salta a través del pipeline antes de llegar al handler.
- **Curva de aprendizaje** para desarrolladores nuevos en MediatR.

### References

- **Sprints donde se aplica:** todos los sprints con handlers de aplicación (10-22, 23-32, etc.).
- **Sprint donde se declara:** 2.5 (toda la arquitectura).
- **Documento técnico:** sección 14.2 "Arquitectura backend".

---

<a id="adr-003"></a>
## ADR-003 — Idempotencia obligatoria con `X-Idempotency-Key`

**Status:** Accepted

### Context

El sistema YMS tiene operaciones críticas con efectos secundarios (asignaciones, liberaciones, registros de visitantes) que ocurren sobre red móvil inestable. **Si el cliente envía un POST y la respuesta se pierde, ¿qué pasa cuando reintenta?**

Sin idempotencia: doble registro de entrada, doble registro de salida, dos visitantes con el mismo número.

**Fuerzas en juego:**
- **Red móvil inestable:** miembros del personal de patio en campo con dispositivos móviles. Latencia variable, conexiones que caen.
- **Operaciones con efectos persistentes:** una asignación duplicada significa dos registros en BD que el personal de patio no puede distinguir.
- **Cliente debe poder reintentar con seguridad** sin miedo a duplicar.
- **Trazabilidad:** auditoría debe mostrar la operación una sola vez, incluso si el cliente reintentó.

### Decision

**Toda operación POST/PUT/PATCH con efectos secundarios requiere header `X-Idempotency-Key` (UUID generado por el cliente).**

Mecánica:
1. Cliente genera UUID antes del primer intento. Lo guarda hasta recibir respuesta exitosa.
2. Servidor recibe operación con `X-Idempotency-Key: 7f2e...`.
3. Si key NO existe en tabla `IdempotencyKey`: ejecuta operación, guarda key + response. Devuelve respuesta.
4. Si key YA existe: NO re-ejecuta. Devuelve la respuesta cacheada (con mismo status code).
5. Key tiene TTL de 24 horas (configurable). Tras TTL: GC.

Implementación: `IdempotencyBehavior` en pipeline MediatR. Tabla `IdempotencyKey(Key, ResponseJson, ResponseStatusCode, CreatedAt, ExpiresAt)`.

Comandos marcados con `IIdempotentCommand<TResponse>` activan el behavior.

### Consequences

**Positivas:**
- Reintentos seguros desde cualquier cliente (web, mobile, integraciones).
- Trazabilidad limpia: operación registrada una sola vez aunque se reintente N veces.
- Implementación uniforme via pipeline behavior — no dispersa por handlers.

**Negativas:**
- **Tabla `IdempotencyKey` crece** con cada operación. Mitigado con TTL + job de limpieza nocturno.
- **Cliente debe gestionar UUIDs** correctamente (generarlo antes del primer intento, mantenerlo hasta éxito).
- **Cuidado con cambios de payload:** si el cliente reintenta con mismo key pero payload distinto, se devuelve la respuesta original (no se re-ejecuta). Documentado como behavior esperado.

### References

- **Sprints donde se aplica:** 10, 11, 11.5, 12, 14, 18, 18.5 (todos los comandos con efectos persistentes).
- **Sprint donde se declara:** 2 (entidad `IdempotencyKey`), 2.5 (`IdempotencyBehavior`).
- **Documento técnico:** sección 14.2.6 "Idempotencia".

---

<a id="adr-004"></a>
## ADR-004 — Eventos de dominio con interceptor + dispatcher transaccional

**Status:** Accepted

### Context

Cuando el dominio cambia (ej. una asignación se crea), múltiples efectos secundarios deben ocurrir: notificación SignalR al yard, escritura al outbox para integración externa, audit log, actualización de cache. ¿Cómo orquestamos esto sin acoplar el handler a cada uno?

**Fuerzas en juego:**
- **Atomicidad:** si la asignación se crea pero la notificación falla, ¿estado inconsistente?
- **Acoplamiento:** un `RegisterEntryCommandHandler` que llama a 5 servicios distintos es frágil.
- **Reusabilidad:** el evento `AssignmentCreated` se necesita en muchos lugares (notificación, outbox, audit). Cada uno con lógica distinta.
- **Testing:** los handlers de eventos deben poder probarse aislados.

### Decision

**Las entidades del dominio acumulan eventos durante operaciones. Un interceptor de EF Core (`DispatchDomainEventsInterceptor`) los publica vía MediatR ANTES de `SaveChangesAsync`, dentro de la misma transacción.**

Implementación:
```csharp
public interface IDomainEvent : INotification { }

public interface IHasDomainEvents
{
    IReadOnlyList<IDomainEvent> DomainEvents { get; }
    void ClearDomainEvents();
}

public abstract class Entity : IHasDomainEvents
{
    private readonly List<IDomainEvent> _domainEvents = new();
    public IReadOnlyList<IDomainEvent> DomainEvents => _domainEvents.AsReadOnly();
    protected void AddDomainEvent(IDomainEvent e) => _domainEvents.Add(e);
    public void ClearDomainEvents() => _domainEvents.Clear();
}

public class DispatchDomainEventsInterceptor : SaveChangesInterceptor
{
    public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(...)
    {
        var entitiesWithEvents = context.ChangeTracker.Entries<IHasDomainEvents>()
            .Where(e => e.Entity.DomainEvents.Any())
            .Select(e => e.Entity)
            .ToList();

        var domainEvents = entitiesWithEvents.SelectMany(e => e.DomainEvents).ToList();
        entitiesWithEvents.ForEach(e => e.ClearDomainEvents());

        foreach (var domainEvent in domainEvents)
            await _publisher.Publish(domainEvent, ct);

        return result;
    }
}
```

Convenciones:
- **Naming:** pasado simple (`AssignmentCreated`, `ExitRegistered`, `AnomalyDetected`). Nunca presente o futuro.
- **Handlers:** son `INotificationHandler<TEvent>` de MediatR. Fire-and-forget, NO devuelven Result.
- **Si un handler falla:** rollback de TODA la transacción (decisión por defecto). Configurable a "log and continue" para handlers no-críticos.
- **Eventos NO atraviesan boundary del proceso.** Para integración externa se usa el outbox (ADR-012).

### Consequences

**Positivas:**
- Atomicidad real: eventos se publican dentro de la misma transacción que el cambio.
- Handlers de aplicación no conocen efectos secundarios — solo modifican el dominio.
- Fácil agregar nuevos efectos: nuevo `INotificationHandler<TEvent>`.
- Eventos del dominio son tipados, no strings.
- Testing aislado: test del handler de aplicación + tests separados para handlers de evento.

**Negativas:**
- **Indirección:** debugger salta del handler al interceptor a los handlers de evento.
- **Cuidado con efectos pesados:** si un handler de evento hace mucho trabajo, alarga la transacción.
- **Eventos NO se persisten** salvo que un handler escriba al outbox o audit log explícitamente.

### References

- **Sprints donde se aplica:** 10 (`EntryRegistered`), 12 (`ExitRegistered`), 17 (`AnomalyDetected`), 18 (`AnomalyResolved`), 18.5 (`AssignmentForceClosed`).
- **Sprint donde se declara:** 2.5 día 1 (`IDomainEvent`, `IHasDomainEvents`, `DispatchDomainEventsInterceptor`).
- **Documento técnico:** sección 14.2.12 "Eventos de dominio".
- **Reporte de validación:** validación cruzada técnica (V2) — documento histórico eliminado tras consolidación; hallazgo aplicado al modelo.

---

# B. Modelo de Datos

<a id="adr-005"></a>
## ADR-005 — Concurrencia optimista con `RowVersion` en entidades clave

**Status:** Accepted

### Context

Múltiples usuarios pueden modificar la misma entidad simultáneamente:
- Dos YardManagers en sesiones distintas force-releasing la misma asignación.
- Operator A registrando entrada del trailer T1 en zona X mientras Operator B intenta registrar también el mismo trailer en otra zona offline y el conflicto se resuelve al reconectar.
- Admin editando trailer mientras pipeline GPS auto-actualiza su `LastKnownPosition`.

Sin control de concurrencia: **last-write-wins silenciosamente**, perdiendo cambios del primer usuario sin advertencia.

**Fuerzas en juego:**
- **Operación 24/7 en patio:** múltiples turnos con superposición.
- **Pipeline GPS asíncrono:** worker actualiza trailers en paralelo al personal de patio.
- **Datos críticos:** una asignación perdida significa trailer "desaparecido" del sistema.
- **UX:** el segundo usuario debe saber que su edición se basó en datos obsoletos.

### Decision

**Agregar campo `RowVersion` (`[Timestamp] byte[]`) a las entidades de alta contención: `Yard`, `LayoutVersion`, `Trailer`, `Assignment`, `IntegrationCredential`.**

Mecánica:
- EF Core gestiona el campo automáticamente. Cada UPDATE incrementa `RowVersion`.
- Si dos UPDATEs concurrentes intentan modificar la misma fila con la misma `RowVersion` original: el segundo recibe `DbUpdateConcurrencyException`.
- `ExceptionToResultBehavior` (ADR-001) captura la excepción y la convierte a `Result.Failure(Error.Conflict("Concurrency.OptimisticLock", "..."))`.
- Cliente recibe HTTP 409 con mensaje claro. Puede recargar y reintentar.

Ejemplo:
```csharp
public class Trailer : Entity
{
    public string Number { get; private set; }
    // ...
    [Timestamp]
    public byte[] RowVersion { get; private set; } = null!;
}
```

### Consequences

**Positivas:**
- Detección temprana de conflictos con error claro al cliente (HTTP 409).
- Sin pérdida silenciosa de datos.
- EF Core gestiona el campo automáticamente — sin código adicional en handlers.
- No hay locks → no deadlocks.

**Negativas:**
- **Cliente debe reintentar tras conflicto:** complejidad adicional en UX (modal "los datos cambiaron, recargando...").
- **Storage adicional:** ~8 bytes por fila en las entidades marcadas. Despreciable en este proyecto (~10K trailers × 8 bytes = 80 KB).
- **Tests deben validar concurrencia:** `Trailer_ConcurrentUpdate_RaisesConcurrencyException`.

### References

- **Sprints donde es crítico:** 12 (InternalMove), 18.5 (force-release), 14.5 (sync trailers en paralelo a edición manual).
- **Sprint donde se declara:** 2 día 4.
- **Documento técnico:** sección 8.6 "Concurrencia".
- **Reporte de validación:** validación cruzada técnica (V5) — documento histórico eliminado tras consolidación; hallazgo aplicado al modelo.

---
<a id="adr-007"></a>
## ADR-007 — Particionamiento mensual de `MovementEvent`

**Status:** Accepted

### Context

`MovementEvent` es la tabla de mayor volumen del sistema. Estimación inicial: 200 eventos GPS por minuto × 60 × 24 = ~290K eventos/día. En un año: ~100M filas.

Sin particionamiento, queries de histórico (Sprint 19) y dashboards (Sprint 20) se degradan progresivamente.

**Fuerzas en juego:**
- **Volumen alto:** ~100M filas/año proyectados.
- **Queries comunes son temporales:** "movimientos de este trailer en últimos 30 días", "actividad del yard hoy", "anomalías de la última semana".
- **Archivado eventual:** datos >2 años podrían moverse a almacenamiento frío.
- **Cost-effective:** SQL Server 2022 Standard Edition tiene partitioning incluido.

### Decision

**Particionar `MovementEvent` por mes usando función de partición `pf_MovementEvent_Monthly` sobre `Timestamp`.**

Configuración:
- **Partition function:** rango mensual sobre `Timestamp` (datetime2).
- **Partition scheme:** todas las particiones en mismo filegroup inicialmente. Movible a filegroups separados (storage frío) en futuro.
- **Switch IN/OUT:** facilita archivado/restauración de meses completos sin afectar resto.
- **Query optimizer:** usa partition elimination automáticamente para queries con WHERE sobre `Timestamp`.

Ejemplo:
```sql
CREATE PARTITION FUNCTION pf_MovementEvent_Monthly (datetime2)
AS RANGE RIGHT FOR VALUES
    ('2026-01-01', '2026-02-01', '2026-03-01', /* ... */, '2027-01-01');

CREATE PARTITION SCHEME ps_MovementEvent_Monthly
AS PARTITION pf_MovementEvent_Monthly ALL TO ([PRIMARY]);

CREATE CLUSTERED INDEX IX_MovementEvent_Timestamp_Id
ON MovementEvent(Timestamp, Id) ON ps_MovementEvent_Monthly(Timestamp);
```

Mantenimiento:
- Job mensual extiende la función con la siguiente partición.
- Job trimestral revisa filegroups y mueve particiones antiguas a almacenamiento más barato si configurado.

### Consequences

**Positivas:**
- Queries con filtro temporal usan partition elimination — solo escanean meses relevantes.
- Switch IN/OUT permite archivado lossless de meses completos.
- Mantenimiento (REBUILD INDEX) por partición — más rápido y granular.
- Storage tiering futuro: mover meses antiguos a filegroup en disco más lento.

**Negativas:**
- **Job mensual obligatorio:** extender función con próxima partición. Si se olvida, inserts del próximo mes fallan.
- **Queries sin filtro temporal NO benefician:** ejemplo "todos los movimientos del trailer X" escanea todas las particiones. Mitigado con índice secundario `(TrailerId, Timestamp DESC)`.
- **Backup/restore más complejo** con múltiples filegroups (cuando se separen).

### References

- **Sprints donde se aplica:** 2 (creación), 14-17 (pipeline GPS escribe masivamente), 19 (queries históricas usan partition elimination).
- **Documento técnico:** sección 8.4 "Particionamiento".

---

<a id="adr-008"></a>
## ADR-008 — Multi-yard con `Trailer.CurrentYardId` nullable

**Status:** Accepted

### Context

Hg Transportaciones tiene múltiples patios (Dulces Nombres es el primero, otros vendrán). Un trailer puede estar:
- Dentro de un yard específico (CurrentYardId = ese yard).
- Entre yards / en tránsito (CurrentYardId = NULL).
- En patio del cliente / proveedor (CurrentYardId = NULL).

El acceso de los usuarios también es multi-yard: un YardManager puede tener acceso a 2 patios; un Operator solo a 1.

**Fuerzas en juego:**
- **Trailer NO siempre está en un yard.** Estados intermedios son la norma.
- **Permisos por yard:** un Operator del Yard A NO debe ver datos del Yard B.
- **Admin global override:** Admin global ve todos los yards sin necesidad de UserYardAccess explícito.
- **Búsquedas cross-yard del Admin:** debe poder consultar trailers de cualquier yard.

### Decision

**Trailer tiene campo `CurrentYardId Guid?` (nullable). NULL significa "fuera de cualquier yard del sistema".**

Permisos:
- **`UserYardAccess`** entity: tabla many-to-many `(UserId, YardId, Role)`. Determina a qué yards tiene acceso un usuario standard.
- **`GlobalRole = Admin`** override: usuarios Admin acceden a todos los yards sin UserYardAccess explícito.
- **`StandardUser` con UserYardAccess:** acceso solo a yards mapeados.

Convención en queries:
- Toda query de listados/búsqueda filtra por `CurrentYardId IN (yards accesibles del usuario)`.
- Defense in depth: filter aplicado en backend (no confiar en cliente que filtre).
- Un trailer con `CurrentYardId = NULL` solo es visible para Admin (no pertenece a ningún yard accesible).

`ICurrentUser.GetAccessibleYardIdsAsync()` devuelve los yards del usuario actual:
- Para Admin: todos los yards activos.
- Para StandardUser: yards de su UserYardAccess.

### Consequences

**Positivas:**
- Modelo simple: una tabla `Trailer`, un campo nullable.
- Queries comunes son directas: `WHERE CurrentYardId IN (...)`.
- Admin global natural: skip del filtro.
- Trailer en tránsito modelable sin hacks.

**Negativas:**
- **NULL handling cuidadoso en queries:** `WHERE CurrentYardId = @yardId` excluye nulls (correcto). Pero `WHERE CurrentYardId != @yardId` también los excluye (cuidado).
- **Defense in depth requiere disciplina:** cada endpoint debe verificar acceso. Mitigado con `[RequireYardAccess]` attribute aplicado por convención.

### References

- **Sprints donde se aplica:** 4 (UserYardAccess), 5 (CurrentYardId), 21 (búsqueda cross-yard del Admin).
- **Sprint donde se declara:** 2 día 4.
- **Documento técnico:** sección 8.5 "Notas de diseño multi-yard".

---

# C. Frontend

<a id="adr-009"></a>
## ADR-009 — NgRx Signal Store como única opción de state management

**Status:** Accepted

### Context

El frontend Angular del proyecto tiene state distribuido en muchas partes: usuario autenticado, yards accesibles, datos del dashboard, búsquedas en cache, anomalías abiertas, formularios complejos. Sin un patrón consistente, cada feature inventa su propia gestión.

**Fuerzas en juego:**
- **Angular 18+ con signals nativos:** los signals son la primitiva oficial reactiva. Pero por sí solos no organizan state complejo.
- **Features con lógica significativa:** auth, dashboard, anomalías, layout editor (Sprint 23-26) no son simples lectores — gestionan flujos asíncronos, cache, derivaciones, ciclos de vida.
- **Onboarding:** un dev nuevo debe poder leer el código y entender dónde vive el state.
- **Recomendación del técnico:** sección 14.3.4 explícitamente dice "NgRx Signal Store es la única opción".

### Decision

**Adoptar `@ngrx/signals` (Signal Store) como pattern obligatorio de state management para features con lógica significativa (>50 líneas de UI logic).**

Componentes simples sin estado compartido siguen usando signals nativos directamente.

Estructura típica:
```typescript
export const AuthStore = signalStore(
  { providedIn: 'root' },
  withState(initialState),
  withComputed(({ user, accessibleYards }) => ({
    isAuthenticated: computed(() => user() !== null),
    isGlobalAdmin: computed(() => user()?.globalRole === 'Admin'),
  })),
  withMethods((store, authApi = inject(AuthApiService)) => ({
    login: rxMethod<{ email: string; password: string }>(
      pipe(
        tap(() => patchState(store, { isLoading: true })),
        switchMap(({ email, password }) =>
          authApi.login(email, password).pipe(
            tapResponse({
              next: (response) => patchState(store, { user: response.user }),
              error: (err) => patchState(store, { error: err.message }),
            })
          )
        )
      )
    ),
  })),
  withHooks({
    onInit(store) { /* hydrate from storage */ }
  })
);
```

Convenciones del proyecto:
- **Stores con `{ providedIn: 'root' }`:** singletons globales (auth, yard actual, notificaciones).
- **Stores en `providers: []` del componente:** scope local (formularios complejos, listados con filtros).
- **Métodos asincrónicos:** usan `rxMethod` con `tapResponse` (manejo de errores explícito, no swallowed).
- **Computed signals:** para derivaciones. Nunca recalcular en templates.
- **Hooks `onInit`/`onDestroy`:** para suscripciones a SignalR, polling, hidratación.
- **State es inmutable:** mutaciones via `patchState` siempre.

### Consequences

**Positivas:**
- Pattern único para todo el frontend → consistencia.
- `rxMethod` integra RxJS con signals limpiamente para operaciones async.
- `tapResponse` obliga al manejo explícito de errores (no swallowed).
- Hooks de ciclo de vida hacen explícito setup/teardown.
- Computed signals optimizados (recálculo solo si dependencias cambian).
- Testing predecible: stores son aislables.

**Negativas:**
- **Curva de aprendizaje** para devs sin experiencia previa en NgRx Signal Store.
- **Dependencia adicional (`@ngrx/signals`)** que mantener actualizada.
- **Boilerplate moderado:** un store de feature ~80-150 líneas vs servicio simple de 30 líneas.

### References

- **Sprints donde se aplica:** 6 (AuthStore inicial), 7+ (cada feature crítico).
- **Sprint donde se declara:** 6 día 4.
- **Documento técnico:** sección 14.3.4 "State management".
- **Reporte de validación:** validación cruzada técnica (V11) — documento histórico eliminado tras consolidación; hallazgo aplicado al modelo.

---

<a id="adr-010"></a>
## ADR-010 — Patrón Smart/Dumb components

**Status:** Accepted

### Context

Sin patrón claro, los componentes Angular crecen mezclando lógica de UI, lógica de negocio, y orquestación. Componentes de 800 líneas que hacen todo: validan, llaman APIs, renderizan, gestionan navegación.

**Fuerzas en juego:**
- **Reusabilidad:** un `TrailerCardComponent` debería renderizar un trailer en múltiples contextos (dashboard, búsqueda, detalle).
- **Testing:** componentes con lógica acoplada son difíciles de testear aisladamente.
- **Onboarding:** patron uniforme acelera lectura de código.
- **El técnico lo recomienda:** sección 14.3.5.

### Decision

**Aplicar patrón Smart/Dumb components donde haya lógica significativa.**

**Smart components (pages):**
- Acceso directo a stores (Signal Store del ADR-009).
- Inyección de servicios y router.
- Orquestación de navegación.
- Naming: `*-page.component.ts`. Ejemplo: `LoginPageComponent`, `TrailerDetailPageComponent`.
- Templates principalmente componen dumb components.

**Dumb components (presentational):**
- Solo `@Input` y `@Output` (con `signal()` o `output()` API moderna).
- Sin inyección de stores ni servicios de dominio.
- Sin lógica de negocio.
- Naming descriptivo: `*-form.component.ts`, `*-card.component.ts`, `*-table.component.ts`.
- Trivialmente testeables (input → render).

Ejemplo:
```typescript
// dumb
@Component({
  selector: 'yms-trailer-card',
  template: `<div class="card">{{ trailer().number }}</div>`,
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TrailerCardComponent {
  trailer = input.required<TrailerDto>();
  cardClick = output<TrailerDto>();
}

// smart
@Component({
  selector: 'yms-trailers-list-page',
  template: `
    @for (t of store.trailers(); track t.id) {
      <yms-trailer-card [trailer]="t" (cardClick)="onTrailerClick($event)" />
    }
  `
})
export class TrailersListPageComponent {
  protected store = inject(TrailersStore);
  private router = inject(Router);

  onTrailerClick(trailer: TrailerDto) {
    this.router.navigate(['/trailers', trailer.id]);
  }
}
```

### Consequences

**Positivas:**
- Componentes dumb trivialmente reutilizables y testeables.
- Componentes smart son la unidad de "feature" — fáciles de localizar.
- Templates limpios: smart compone dumb declarativamente.
- Onboarding rápido: convención uniforme.

**Negativas:**
- **Boilerplate:** un feature requiere 2 componentes (smart + dumb) en lugar de 1.
- **Disciplina requerida:** dev puede caer en la tentación de inyectar servicios en dumb.
- **Comunicación explícita:** `@Output` events suben datos. Si la jerarquía es profunda, prop drilling. Mitigado con stores compartidos en niveles altos.

### References

- **Sprints donde se aplica:** 6 (LoginPage + LoginForm), todos los siguientes.
- **Sprint donde se declara:** 6 día 5.
- **Documento técnico:** sección 14.3.5 "Smart vs Dumb components".

---

# D. Integración Externa

<a id="adr-011"></a>
## ADR-011 — Pipeline de Samsara: webhook + worker async + polling defensivo

**Status:** **Superseded by ADR-039 (2026-05-13).** El pipeline de 3 etapas (webhook → worker → polling) se mantiene intacto a nivel de infraestructura; lo que cambia es la **semántica del worker**: ya no genera `MovementEvent` de forma autónoma, sino que valida y confirma eventos manuales pre-existentes. Ver ADR-039 para la nueva mecánica.

### Context

Samsara provee la telemetría GPS de los trailers. Hay tres formas de consumir su API:
1. **Webhooks:** Samsara hace POST a nuestro endpoint cuando hay evento.
2. **Polling:** nosotros consultamos su API periódicamente.
3. **Streaming:** suscripción WebSocket continua.

**Fuerzas en juego:**
- **Webhooks pueden perderse:** si nuestro servicio está caído cuando Samsara intenta enviar, el evento se pierde (Samsara reintenta limitadamente).
- **Polling solo es ineficiente:** alta latencia, alto costo de API calls.
- **Streaming tiene complejidad:** requiere conexión persistente, reconexión, buffering.
- **Procesamiento debe ser async:** los webhooks no pueden bloquearse haciendo geofencing complejo.
- **Idempotencia:** Samsara puede reenviar el mismo evento si no responde 200 a tiempo.

### Decision

**Implementar pipeline de 3 etapas independientes:**

1. **Webhook Receiver (Sprint 14):** endpoint `POST /webhooks/samsara` con HMAC signature validation. Su única responsabilidad es:
   - Validar HMAC.
   - Insertar evento crudo en `SamsaraIngestionQueue` (UNIQUE en `SamsaraEventId` para dedup).
   - Responder 200 OK rápidamente (<200ms).
   - **No procesa nada más.** El procesamiento es async.

2. **Worker async (Sprint 15):** background service que lee `SamsaraIngestionQueue` con status `Pending`:
   - Procesa eventos: geofencing, actualización de `Trailer.LastKnownPosition`, generación de `MovementEvent`, detección de anomalías.
   - Actualiza status a `Processed` o `Failed` o `DeadLetter`.
   - Procesa con concurrency controlada (Channel<T>) para no saturar BD.

3. **Polling defensivo (Sprint 16):** background service que cada N minutos:
   - Consulta API de Samsara para últimos eventos.
   - Compara contra `SamsaraIngestionQueue`.
   - Si encuentra eventos faltantes (webhook se perdió): los inserta como si vinieran del webhook.
   - **Es DEFENSA, no operación normal.** Si está procesando muchos eventos, indica que webhooks están fallando.

Métrica clave: `samsara_polling_inserts_total` debería ser ~0 si webhooks funcionan bien.

### Consequences

**Positivas:**
- Webhook receiver simple y rápido (<200ms response).
- Procesamiento async desacoplado: bugs en geofencing NO afectan recepción.
- Dedup nativo via UNIQUE constraint.
- Polling defensivo recupera eventos perdidos sin intervención manual.
- Métrica `samsara_polling_inserts_total` es indicador directo de salud de webhooks.

**Negativas:**
- **3 servicios distintos** que mantener (receiver, worker, polling).
- **Complejidad de diagnóstico:** si un evento "se perdió", debe revisarse pipeline completo.
- **Polling consume cuota de Samsara** incluso cuando webhooks funcionan.

### References

- **Sprints donde se aplica:** 14 (webhook), 15 (worker), 16 (polling).
- **Documento técnico:** sección 14.6.1 "Pipeline de Samsara".

---

<a id="adr-012"></a>
## ADR-012 — Outbox transaccional para webhooks salientes

**Status:** Accepted

### Context

El sistema YMS debe notificar sistemas externos (TMS del cliente, ERPs) cuando ocurren eventos: asignación creada, liberada, anomalía detectada. Estas notificaciones se envían via webhooks salientes.

Pregunta crítica: **¿qué pasa si la notificación falla o el sistema externo está caído?**

**Fuerzas en juego:**
- **Atomicidad:** la asignación debe persistir atómicamente con su intención de notificar.
- **Reintentos:** sistemas externos pueden estar caídos. Debemos reintentar con backoff.
- **No perder eventos:** una notificación perdida puede causar inconsistencia entre sistemas.
- **No bloquear el handler:** el handler de asignación NO debe esperar a que el webhook saliente responda.

### Decision

**Implementar Outbox Pattern con entidad `IntegrationOutbox`. Eventos a propagar se escriben en la MISMA transacción que el cambio de dominio. Un worker dispatcher lee el outbox y envía los webhooks con reintentos.**

Mecánica:
1. Handler de aplicación modifica entidades del dominio (ej. crea Assignment).
2. Entidad emite evento de dominio (ej. `AssignmentCreated`).
3. `DispatchDomainEventsInterceptor` (ADR-004) publica el evento.
4. Un handler `OutboxWriter` escucha eventos relevantes y escribe `IntegrationOutbox` row con `Status = Pending`.
5. **Todo lo anterior ocurre en una transacción.** O todo se commitea, o todo se rollbacks.
6. Background service `WebhookDispatcherWorker` (Sprint 30) lee `IntegrationOutbox` con `Status = Pending`:
   - Toma con `WITH (UPDLOCK, READPAST, ROWLOCK) TOP N` (concurrency-safe).
   - Marca `Status = Processing`, `LockedBy = workerId`, `LockedAt = NOW`.
   - Itera webhook subscriptions activas para ese event type.
   - Envía POST con HMAC. Persiste `WebhookDelivery` con resultado.
   - Si exitoso: `Status = Completed`.
   - Si falla: `Attempts++`, `NextAttemptAt = NOW + backoff(attempts)`, `Status = Pending` (reintentará).
   - Tras N attempts: `Status = DeadLettered`. Alerta operativa.

Esquema:
```
IntegrationOutbox(Id, EventType, AggregateType, AggregateId, Payload (JSON),
                  OccurredAt, ProcessedAt?, Status, Attempts, NextAttemptAt?,
                  LastError?, CorrelationId?, LockedBy?, LockedAt?)
```

### Consequences

**Positivas:**
- Atomicidad real: cambio de dominio + intención de notificar, mismo commit.
- Reintentos automáticos con backoff.
- Trazabilidad completa via `IntegrationOutbox` + `WebhookDelivery`.
- Sistemas externos caídos no bloquean operación interna.
- Observabilidad: métrica `outbox_pending_count` indica salud del dispatcher.

**Negativas:**
- **Tabla `IntegrationOutbox` crece:** mitigado con limpieza de filas `Completed` antiguas (>30 días).
- **Latencia adicional:** notificación llega N segundos después del cambio (poll del worker).
- **Dispatcher debe ser idempotente:** si crashea entre marcar Processing y enviar, debe re-tomar.

### References

- **Sprints donde se aplica:** 30 (worker dispatcher).
- **Sprint donde se declara la entidad:** 2 día 4.
- **Documento técnico:** sección 14.6.5 "Outbox transaccional".
- **Reporte de validación:** validación cruzada técnica (V3) — documento histórico eliminado tras consolidación; hallazgo aplicado al modelo.

---

<a id="adr-013"></a>
## ADR-013 — Anti-duplicación de anomalías en 2 capas (cache + UNIQUE)

**Status:** Accepted

### Context

El pipeline GPS detecta anomalías frecuentemente: un trailer en zona equivocada genera un evento cada vez que reporta GPS (cada minuto). Sin anti-duplicación, generaríamos cientos de anomalías idénticas por hora.

**Fuerzas en juego:**
- **Cantidad de eventos GPS:** 200 eventos/minuto. Si 5% son anómalos, son 600 anomalías/hora si no deduplicamos.
- **El personal de patio se satura:** UI muestra dashboard con cientos de items duplicados → ignora.
- **Race conditions:** dos workers procesando en paralelo pueden ambos detectar la misma anomalía simultáneamente.
- **Performance:** verificación de duplicados debe ser rápida (<50ms).

### Decision

**Implementar anti-duplicación en 2 capas (defensa en profundidad):**

**Capa 1: Cache en memoria con TTL (rápida)**
- `IMemoryCache` con key `anomaly-dedup:{trailerId}:{type}:{zoneId}`.
- TTL: 5 minutos.
- Antes de crear anomalía: revisar cache. Si hit → actualizar `Anomaly.LastDetectedAt`, opcional `UpgradeSeverity`.
- Si miss → crear anomalía nueva, escribir cache.
- **Ventaja:** evita 99% de duplicados sin tocar BD.

**Capa 2: UNIQUE constraint en BD (defensa final)**
- Index UNIQUE filtered: `(TrailerId, Type, COALESCE(ZoneId, '0...0'))` WHERE `Status IN ('Open', 'Investigating')`.
- Si dos workers concurrentes pasan la capa 1 simultáneamente: el segundo INSERT fallará con `2627/2601`.
- `IsUniqueConstraintViolation()` extension method detecta el caso → handler convierte a `Result.Success` (la anomalía ya existe).

Mecánica completa (Sprint 17):
```csharp
public async Task<Anomaly> GetOrCreateGpsZoneMismatchAnomaly(
    Guid trailerId, Guid expectedZoneId, Guid actualZoneId, AnomalySeverity severity)
{
    var cacheKey = $"anomaly-dedup:{trailerId}:{AnomalyType.GpsZoneMismatch}:{expectedZoneId}";

    // Capa 1: cache
    if (_cache.TryGetValue<Guid>(cacheKey, out var existingId))
    {
        var existing = await _db.Anomalies.FindAsync(existingId);
        if (existing != null && existing.Status is AnomalyStatus.Open or AnomalyStatus.Investigating)
        {
            existing.UpdateLastDetected(DateTime.UtcNow);
            if (severity > existing.Severity) existing.UpgradeSeverity(severity);
            return existing;
        }
    }

    // Capa 2: query BD para verificar (cache puede haber expirado pero anomalía sigue abierta)
    var existingOpen = await _db.Anomalies
        .Where(a => a.TrailerId == trailerId
                 && a.Type == AnomalyType.GpsZoneMismatch
                 && a.Status == AnomalyStatus.Open)
        .FirstOrDefaultAsync();

    if (existingOpen != null)
    {
        existingOpen.UpdateLastDetected(DateTime.UtcNow);
        if (severity > existingOpen.Severity) existingOpen.UpgradeSeverity(severity);
        _cache.Set(cacheKey, existingOpen.Id, TimeSpan.FromMinutes(5));
        return existingOpen;
    }

    // Crear nueva (capa 3: UNIQUE constraint protege contra race)
    var anomaly = Anomaly.Create(...);
    _db.Anomalies.Add(anomaly);
    _cache.Set(cacheKey, anomaly.Id, TimeSpan.FromMinutes(5));
    return anomaly;
}
```

### Consequences

**Positivas:**
- 99% de duplicados resueltos en cache (rápido, sin tocar BD).
- 1% restante (cache miss + race) capturado por UNIQUE.
- `LastDetectedAt` se actualiza siempre → métrica de "frecuencia" disponible.
- `UpgradeSeverity` permite escalar (Low → Medium → High) si re-detección es peor.

**Negativas:**
- **3 capas de lógica:** cache + query + INSERT. Más complejidad que solución simple.
- **Cache local:** múltiples instancias de la app (load balancer) tienen caches separados → más "duplicados" iniciales. Mitigado por capa 2/3.

### References

- **Sprints donde se aplica:** 17 (detector de anomalías).
- **Sprint donde se declara la entidad y constraint:** 2 día 4.
- **Documento técnico:** sección 14.5.4.1 "Entidad Anomaly".

---

<a id="adr-014"></a>
## ADR-014 — Geofencing: GPS identifica zona, nunca sub-posición

**Status:** Accepted.

### Context

El sistema recibe coordenadas GPS de los trailers vía Samsara y necesita decidir hasta qué nivel de granularidad puede usar esa señal con confianza.

**Fuerzas en juego:**
- **Precisión GPS limitada:** ~5-15 metros en cielo abierto. Con multipath en patio: 20-30 metros.
- **Offset físico no homologado del dispositivo en el trailer** (puede estar al frente, centro, lado o atrás): ±5-15 metros adicionales.
- **Error total típico:** ±15-30 metros.
- **Zonas son grandes (50-200 metros de lado):** el GPS sí las distingue con confianza.
- **Cualquier sub-posición dentro de la zona** (ej. cajones de 3-4m) cae dentro del margen de error del GPS — imposible de distinguir confiablemente.

### Decision

**El pipeline GPS resuelve `(YardId, ZoneId)` y nada más.** No intenta inferir sub-posiciones; eso queda fuera del alcance del sistema (ver ADR-038, que elimina sub-posiciones del modelo entero).

Mecánica:

1. **Pipeline GPS (Sprint 15):** recibe `(lat, lon)`. Resuelve zona vía geofence polygons:
   - Si dentro de una zona: actualiza `Trailer.CurrentZoneId` (señal débil — el personal de patio la valida en rondín, ver ADR-039).
   - Si fuera del yard: `IncrementOutsideYardCount`. Si counter > 3 posiciones consecutivas: marca señal de salida (que el worker reconcilia con eventos manuales según ADR-039).
2. **Detección de anomalía (Sprint 17):** si el GPS reporta zona X pero el personal de patio confirmó zona Y en rondín → `GpsZoneMismatch` con severidad por distancia entre zonas (ADR-018).

### Consequences

**Positivas:**
- Sistema no "decide" sobre datos imprecisos.
- Anomalías GPS detectadas son señales útiles (no falsos positivos por imprecisión inherente).
- Pipeline simple: una sola resolución espacial (zona).

**Negativas:**
- **GPS no responde "¿en qué cajón está el trailer?":** ningún sistema puede con esta precisión. Si el cliente algún día requiere granularidad mayor, necesita infraestructura física (RFID, tags BLE, slots pintados con marca georreferenciada).
- **Anomalías GPS son "señales débiles":** una posición divergente puede ser imprecisión legítima, trailer mal estacionado, layout desactualizado, o trailer movido sin registrar. Por eso la severidad default es Low (ADR-018) y la lógica anti-duplicación de ADR-013 es importante.

### References

- **Sprints donde se aplica:** 15 (pipeline), 17 (anomalías GPS), 22 nuevo (rondín de confirmación de zona).
- **ADRs relacionados:** ADR-038 (zona como unidad operativa mínima), ADR-039 (GPS como confirmación), ADR-018 (severidad Low default).
- **Documento técnico:** sección 14.6.4 "Geofencing".

---

# E. Seguridad

<a id="adr-015"></a>
## ADR-015 — JWT + refresh tokens con detección de reuse

**Status:** Accepted

### Context

El sistema YMS necesita autenticación de usuarios (web + mobile). Los usuarios típicamente:
- **Personal de patio en mobile:** sesión larga (turno completo, 8 horas).
- **YardManagers en web:** sesiones medianas (~1-2 horas).
- **Admins:** sesiones cortas con privilegios altos.

**Fuerzas en juego:**
- **Tokens robados:** si un dispositivo se roba, el atacante obtiene el JWT.
- **Tokens stateless:** JWTs no se pueden invalidar antes de expiración (sin lista negra).
- **UX:** logout cada 15 minutos es inaceptable para miembros del personal de patio en campo.
- **Logout efectivo:** cuando usuario hace logout, sus tokens deben ser inválidos inmediatamente.
- **Detección de robo:** si se sospecha compromiso, debe revocarse acceso del usuario.

### Decision

**Implementar JWT de corta duración (15 min) + refresh tokens persistentes (7 días) con rotación y detección de reuse.**

Mecánica:
1. **Login:** servidor emite:
   - **Access token (JWT):** firmado con HS256, expira en 15 minutos. Contiene `userId`, `globalRole`, claims básicos.
   - **Refresh token:** UUID random, persistido en BD `RefreshToken(Id, UserId, TokenHash, IssuedAt, ExpiresAt, ReplacedByTokenId?, RevokedAt?)`.

2. **Cliente almacena:**
   - Access token: en memoria (signal del AuthStore).
   - Refresh token: en `localStorage` (web) / `SecureStorage` (mobile).

3. **Refresh:** cuando access token expira:
   - Cliente envía POST `/auth/refresh` con refresh token.
   - Servidor valida hash, verifica no revocado, no expirado.
   - **Genera NUEVO refresh token. Marca el anterior como reemplazado (`ReplacedByTokenId`). Devuelve ambos tokens nuevos.**
   - Esto es **rotación**.

4. **Detección de reuse (CRÍTICO):**
   - Si un cliente envía un refresh token que ya fue reemplazado → indica que alguien más lo está usando (atacante O cliente con clock skew).
   - **Política:** revocar TODA la cadena de refresh tokens del usuario (`RevokedAt = NOW` para todos los tokens del UserId).
   - Usuario debe re-loguearse.
   - Audit log con severity HIGH: `Auth.RefreshTokenReuse`.

5. **Logout:** marca refresh token actual como `RevokedAt = NOW`. Access token expira solo (max 15 min).

### Consequences

**Positivas:**
- Token comprometido vale máximo 15 minutos sin refresh exitoso.
- Reuse detection cierra automáticamente sesiones potencialmente comprometidas.
- Logout efectivo via revocación.
- Mobile-friendly: refresh tokens en SecureStorage.
- Auditoría completa via `RefreshToken` table + AuditLog events.

**Negativas:**
- **Reloj del cliente debe estar sincronizado:** drift severo causa rechazo de tokens válidos. Mitigado con tolerancia de ±30s.
- **Si dos requests legítimos se solapan en refresh** (cliente con concurrencia descuidada): el segundo refresh trigger detección reuse. Mitigado con bloqueo a nivel de cliente.
- **Tabla `RefreshToken` crece:** GC nocturno elimina tokens expirados >30 días.

### References

- **Sprints donde se aplica:** 3 (auth completo).
- **Documento técnico:** sección 14.4 "Autenticación y autorización".

---

<a id="adr-016"></a>
## ADR-016 — Confirmación destructiva tipo GitHub para operaciones irreversibles

**Status:** Accepted

### Context

El sistema YMS tiene operaciones que NO se pueden deshacer fácilmente:
- **Force-release de asignación (Sprint 18.5):** el YardManager libera la asignación de un Operator. Si fue error, la consecuencia es operativa real (personal de patio trabaja en algo y el sistema dice que no).
- **Eliminación de yard:** rara pero catastrófica si por error.
- **Publicación de layout:** una vez publicado, archiva la versión anterior.

**Fuerzas en juego:**
- **Operaciones irreversibles requieren confirmación robusta.**
- **Modal "¿está seguro? Sí/No" no es suficiente:** users hacen click sin leer.
- **UX debe forzar al usuario a pausar y considerar.**
- **No interrumpir flujos comunes:** asignación normal (Sprint 10) NO requiere esta UX.

### Decision

**Operaciones irreversibles requieren confirmación tipo GitHub: tipear el código/nombre del recurso para confirmar.**

UX:
- Modal con título destacado en color de advertencia (rojo).
- Descripción clara del impacto: "Esta acción cerrará el registro de entrada del trailer ABC-1234 sin verificación física".
- Texto: "Para confirmar, escribe el número del trailer: **ABC-1234**".
- Input vacío. Botón "Forzar cierre" deshabilitado.
- Cuando el usuario tipea exactamente "ABC-1234": botón habilitado.
- Botón rojo, contraste alto.
- Cancel siempre disponible y prominente.

Operaciones que requieren esta confirmación:
- Force-release de asignación (Sprint 18.5).
- Eliminación de yard (Sprint 4).
- Publicación de layout que elimina zonas con asignaciones activas (Sprint 8 día X).
- Eliminación de usuario con activos asociados (Sprint 4.5).

Operaciones que NO requieren (usar modal simple "¿confirma? Sí/No"):
- Asignación normal.
- Registro de salida normal por el mismo miembro del personal de patio.
- Cambios de configuración reversibles.

### Consequences

**Positivas:**
- Force-release accidental es virtualmente imposible.
- Usuario pausa y considera el recurso específico.
- Pattern reconocible (GitHub lo usa para repos, branches).
- UX inteligente: solo aplica a operaciones realmente irreversibles.

**Negativas:**
- **Fricción adicional:** ~10-15 segundos extra por operación.
- **Inadecuado para operaciones frecuentes:** force-release diaria por turno haría esto molesto.
- **Mobile UX más difícil:** tipear códigos en pantalla pequeña.

### References

- **Sprints donde se aplica:** 18.5 (force-release).
- **Documento técnico:** sección 14.3.22 "Confirmaciones destructivas".

---

# F. UX y Operación

<a id="adr-017"></a>
## ADR-017 — Modo Caseta sin quinto rol formal

**Status:** Accepted

### Context

La validación operativa con cliente (pregunta 2.4) reveló que existe **caseta de control con PC + monitor + personal de vigilancia permanente** en la puerta P1 del patio. Este personal hace trabajo distinto al personal de patio o YardManager:
- Identificar trailers aproximándose por GPS.
- Notificar al personal de patio cuando entra trailer.
- Identificar trailers que salieron sin registro manual de salida (`UnexpectedManualGap`).
- Registrar trailers visitantes.

**Fuerzas en juego:**
- **Personal de caseta tiene tareas operativas reales:** no son solo vigilantes pasivos.
- **¿Es un quinto rol del sistema?** Habría que definirlo, asignarlo, autorizarlo.
- **Mantener simplicidad de roles:** YMS tiene 4 roles canónicos (Admin, YardManager, Operator, Viewer).

### Decision

**Modo Caseta es una VISTA especializada, NO un rol formal. Cualquier `Operator+` del yard puede acceder.**

Implementación:
- Ruta `/gate-view/{yardId}` con permission `[RequireYardAccess(MinimumRole = YardRole.Operator)]`.
- Layout especializado: tipografía grande, alto contraste, sin sidebar.
- Reusa endpoints existentes (gate-view/incoming, recent-departures, recent-arrivals-pending).
- Reusa `RegisterTrailerInPersonCommand` (Sprint 11.5) con UI optimizada para PC + teclado.

Convención: el personal de caseta tendrá **cuenta con rol Operator** del yard al que sirve. El acceso al Modo Caseta es una preferencia de UI, no un permiso especial.

### Consequences

**Positivas:**
- Sistema mantiene 4 roles canónicos.
- Provisioning trivial: dar Operator del yard a personal de caseta.
- Reuse de endpoints y comandos existentes.
- Si en futuro se quiere rol formal: se puede agregar sin breaking changes.

**Negativas:**
- **Personal de caseta podría confundirse** entre Modo Caseta y vista normal de Operator. Mitigado con UX claramente distinta.
- **No hay restricción específica:** un Operator del yard podría acceder al Modo Caseta sin estar en caseta. Es OK porque las acciones son las mismas que como Operator.
- **Auditoría no distingue:** una notificación enviada desde Modo Caseta vs vista normal aparece igual en logs. Aceptable para MVP.

### References

- **Sprints donde se aplica:** 21.5 (Modo Caseta).
- **Pregunta de validación:** 2.4 (cliente confirmó setup de caseta).

---

<a id="adr-018"></a>
## ADR-018 — Severidad `Low` default para anomalías GPS de zonas adyacentes

**Status:** Accepted

### Context

El detector GPS de anomalías (Sprint 17) identifica `GpsZoneMismatch`: trailer reporta GPS en zona X pero el personal de patio confirmó zona Y en su rondín. Sin filtrado, el sistema generaría miles de anomalías diarias por:
- Imprecisión GPS legítima (ADR-014).
- Trailers cerca del borde de zonas adyacentes.
- Multipath en zonas con estructura metálica.

**Fuerzas en juego:**
- **El personal de patio ignora sistemas que generan ruido:** "el de las anomalías".
- **Anomalías reales se pierden** entre falsos positivos.
- **No queremos suprimir señales por completo:** un trailer en zona realmente lejana SÍ debería alertar.
- **Ruido vs señal:** ~70% de las anomalías GPS son adyacencia / imprecisión.

### Decision

**Severidad determinada por DISTANCIA entre la zona reportada y la asignada:**

| Distancia | Severity | Razonamiento |
|---|---|---|
| Zonas adyacentes (comparten borde) | `Low` | Probablemente imprecisión GPS o trailer mal estacionado cerca del borde |
| Zonas no adyacentes pero <100m | `Medium` | Inconsistencia notable pero no crítica |
| Zonas distantes >100m | `High` | Inconsistencia real — personal de patio debe investigar |

UI por defecto:
- Dashboard de anomalías (Sprint 18) muestra `Medium + High` por defecto.
- Filtro opcional para incluir `Low`.
- Métrica `anomaly_low_severity_dismiss_rate` para calibrar tolerancias.

### Consequences

**Positivas:**
- Dashboard útil por defecto: muestra solo señales accionables (Medium + High).
- Anomalías Low aún registradas para análisis (no perdidas).
- Calibración basada en datos reales (Sprint 17 día 9 + Sprint 22 UX testing).
- Métrica `anomaly_dismiss_rate` indica si calibración es buena (target: <30% dismissed).

**Negativas:**
- **Calibración inicial heurística:** el threshold "100m" es educated guess. Sprint 22 valida con datos reales.
- **Trailer realmente mal en zona adyacente puede ser ignorado:** mitigado con métrica `low_severity_unattended_count`.

### References

- **Sprints donde se aplica:** 17 (detector), 18 (dashboard), 22 (calibración con datos reales).
- **Documento técnico:** sección 14.6.4 "Geofencing y anomalías".

---

<a id="adr-019"></a>
## ADR-019 — Cache 30s del dashboard summary + push SignalR (señal sin datos)

**Status:** Accepted

### Context

El dashboard de KPIs (Sprint 20) es la pantalla principal del sistema para Operator/YardManager. Muestra ocupación, anomalías abiertas, rotación, eventos recientes. Cada vez que un integrante del personal de patio asigna o libera, el dashboard de OTROS usuarios debería actualizarse.

**Fuerzas en juego:**
- **Cargas pesadas:** dashboard summary requiere 6 queries paralelas (ocupación por zona, anomalías agrupadas, rotación, etc.).
- **Múltiples usuarios viendo dashboard simultáneamente:** sin cache, cada uno dispara las 6 queries cada vez que carga.
- **Updates frecuentes:** asignaciones ocurren cada pocos minutos. Forzar refresh cada cambio = cargas excesivas.
- **Polling es ineficiente:** cliente preguntando cada N segundos.

### Decision

**Cache 30s del response + push SignalR como SEÑAL (sin datos) cuando hay cambios significativos.**

Mecánica:
1. **Server-side cache:** key `dashboard:summary:{yardId}:{period}` con TTL 30s.
2. **Cliente carga dashboard:** invoca `GET /yards/{yardId}/dashboard/summary?period=today`. Si cache hit: <50ms. Si miss: ~1s.
3. **Cliente se suscribe a SignalR group `yard-{yardId}`** al montar dashboard.
4. **Cuando ocurren eventos relevantes** (registro de entrada, registro de salida, force-close, anomalía resuelta):
   - Backend invalida cache invocando `IDashboardPushService.PushUpdateAsync(yardId)`.
   - SignalR envía `NotifyDashboardUpdate(yardId)` al group.
   - **NO envía los datos del dashboard.** Solo la señal "hay cambios".
5. **Cliente al recibir señal:** invoca el endpoint normalmente. Cache miss → repopula.
6. **Throttling:**
   - Server-side: max 1 push por yard cada 5 segundos (evita flood).
   - Client-side: max 1 refresh visible cada 3 segundos.

### Consequences

**Positivas:**
- Latencia <500ms desde cambio hasta UI actualizada.
- Cache server-side evita 95%+ de queries duplicadas.
- Push como señal: serialización mínima (solo `{ yardId }`).
- Throttling protege contra flood.
- Cliente decide CUÁNDO refrescar (puede no hacerlo si dashboard no visible).

**Negativas:**
- **2 mecanismos para entender:** cache + push. Documentación clara mitiga.
- **Push throttling puede retrasar señales:** max 1 cada 5s = burst de cambios percibido como un solo refresh. Aceptable.
- **Cache desactualizado entre TTL y push:** ventana de ~30s en peor caso. Aceptable para dashboard de KPIs.

### References

- **Sprints donde se aplica:** 20 (dashboard).
- **Documento técnico:** sección 14.13 "Operación, métricas".

---

<a id="adr-020"></a>
## ADR-020 — Quick-search separado de paginated search

**Status:** Accepted

### Context

El sistema YMS tiene dos casos de uso de búsqueda muy distintos:
1. **Búsqueda rápida móvil:** personal de patio quiere encontrar un trailer rápidamente. "Tipo ABC, ¿cuál es?". Top 10 resultados, autocomplete-like.
2. **Búsqueda completa web:** YardManager analiza listado con filtros (yard, type, ownership, location), paginación, exportación.

**Fuerzas en juego:**
- **Performance objetivo distinto:** quick-search <300ms con 10K trailers. Búsqueda paginada puede tomar más.
- **Datos requeridos distintos:** quick-search necesita info mínima (number, location). Paginada necesita todo.
- **UI distinta:** mobile cards compactas vs tabla web con columnas.
- **Frecuencia de uso distinta:** quick-search se usa cientos de veces/día. Paginada decenas de veces.

### Decision

**Endpoints SEPARADOS para los dos casos de uso, optimizados independientemente:**

**`GET /api/v1/trailers/quick-search`** (Sprint 21):
- Query params: `q` (mínimo 2 chars), `yardScope` (mine | specific | all).
- DTO compacto: `TrailerQuickResultDto` (~500 bytes/trailer).
- No paginado. Top 10 resultados ordenados por relevancia (exact match > prefix > contains).
- Cache server-side 60s para queries idénticas.
- Performance target: <300ms con 10K trailers.

**`GET /api/v1/trailers/search`** (Sprint 21):
- Query params: filtros completos (yard, type, ownership, location, hasActiveAssignment, etc.) + page/pageSize/sort.
- DTO completo: `TrailerListDto` (~2 KB/trailer).
- Paginación obligatoria.
- Sin cache (filtros varían).
- Performance target: <500ms primera página con 10K trailers.

### Consequences

**Positivas:**
- Cada endpoint optimizado para su caso de uso.
- Quick-search puede tener cache agresivo (60s) sin afectar paginada.
- Mobile no descarga datos innecesarios.
- Web muestra info completa sin queries adicionales.

**Negativas:**
- **2 endpoints que mantener** + 2 DTOs + 2 handlers.
- **Lógica común** (filtro por yards accesibles del usuario) debe duplicarse cuidadosamente.

### References

- **Sprints donde se aplica:** 21 (búsqueda).
- **Documento técnico:** sección 14.7 "Queries del sistema".

---


## ADR-024 — Dexie.js + IndexedDB con 4 stores para offline (vs localStorage, vs sin offline)

**Status:** Accepted

### Context

El sistema YMS debe funcionar offline o con cobertura intermitente: miembros del personal de patio Dulces Nombres tienen señal celular degradada en zonas específicas. Esperar al servidor en cada acción rompería la UX. Sprint 27-29 implementan modo offline con outbox local + optimistic updates + conflict resolution.

**Fuerzas en juego:**
- **Volumen de datos:** ~10-20 zonas + ~200 trailers + ~150 assignments activas + ~50 anomalías + outbox de operaciones pendientes.
- **TTL del cache:** 8h (cubre turno completo del personal de patio).
- **Operaciones complejas:** queries por índices (assignments por trailerId, zonas por yardId), bulk updates.
- **Service Worker integration:** Background Sync API requiere persistencia que sobreviva al cierre de la pestaña.
- **Cuotas del browser:** localStorage limita 5-10 MB total. IndexedDB permite cientos de MB.

### Decision

**Dexie.js sobre IndexedDB con 4 object stores tipados.**

```typescript
class OfflineDatabase extends Dexie {
  cachedTrailers!: Table<CachedTrailer, string>;
  cachedZones!: Table<CachedZone, string>;
  cachedAssignments!: Table<CachedAssignment, string>;
  pendingOperations!: Table<PendingOperation, number>;

  constructor() {
    super('yms-offline');
    this.version(1).stores({
      cachedTrailers: 'id, currentYardId, currentZoneId, _localOnly, _lastUpdated',
      cachedZonas: 'id, zoneId, status, _lastUpdated',
      cachedAssignments: 'id, trailerId, zoneId, status, _localOnly, _lastUpdated',
      pendingOperations: '++id, status, attempts, nextAttemptAt, [status+nextAttemptAt]',
    });
  }
}
```

**Stores específicos:**
- `cachedTrailers`, `cachedZonas`, `cachedAssignments`: estado del board para hidratación cache-first.
- `pendingOperations`: outbox cliente con índice compuesto `[status+nextAttemptAt]` para dispatch eficiente.

**Política:**
- TTL 8h en cache. Warning si > 8h, bloqueo de acciones críticas si > 24h.
- Flag `_localOnly` distingue datos optimistic (todavía no sincronizados) de datos del servidor.
- liveQuery de Dexie integrado con NgRx Signal Store para reactividad automática.

### Consequences

**Positivas:**
- Cuota generosa (cientos de MB).
- Queries indexadas eficientes (`cachedAssignments.where('trailerId').equals(...)`).
- Transacciones multi-store atómicas.
- Schema migrations declarativas con `version().stores()`.
- TypeScript types fuertes.
- liveQuery reactivo: Signal Store auto-actualiza al cambiar IndexedDB.

**Negativas:**
- **30 KB extra (gzipped):** trade-off aceptable.
- **Curva de aprendizaje:** Dexie tiene su propio modelo de queries que el equipo debe aprender.
- **IndexedDB tiene quirks browser-specific:** Safari iOS más restrictivo. Tests cross-browser son críticos.

### References

- **Sprints donde se aplica:** 27 (bootstrap Dexie), 28 (cache hydration + optimistic updates), 29 (offline conflict resolution).
- **Documento técnico:** sección 14.11 "Modo offline con outbox cliente".
- **Decisión relacionada:** ADR-012 (Outbox transaccional server-side). Este ADR es el cliente; ambos cooperan.

---

## ADR-025 — Conflict resolution manual con asistencia inteligente (vs automática)

**Status:** Accepted

### Context

El modo offline (Sprint 27-29) genera conflictos cuando operaciones encoladas localmente fallan al sincronizar con el servidor. Ejemplo: dos miembros del personal de patio asignan a la misma zona offline; al reconectar, uno gana, otro recibe 409.

**Fuerzas en juego:**
- **8 tipos de conflict identificados:** TrailerAlreadyRegistered, TrailerActiveElsewhere, AlreadyClosed, ForceClosedByManager, ZoneDeleted, TrailerAlreadyExists, ConcurrencyConflict, GenericError.
- **Consecuencias serias de decidir mal:** registrar entrada del trailer equivocado, cerrar el registro incorrecto. Errores operativos con costo real.
- **Heurísticas no son infalibles:** lo que parece "obvio" descartar puede tener contexto que el sistema no conoce (ej: el trailer que está "ocupando" la zona fue mal registrado).
- **UX común espera:** apps modernas resuelven conflicts con "merge automático" cuando es seguro (ej: Google Docs).

### Decision

**Conflict resolution es manual con asistencia inteligente, NUNCA automática.** El personal de patio SIEMPRE tiene la decisión final.

**Mecánica:**
1. Cliente detecta 4xx en operación del outbox.
2. `IConflictReasonMapper` (Sprint 28) construye `ConflictReason` específico con datos contextuales.
3. `ISuggestedActionResolver` (Sprint 29) determina la `ConflictResolutionPolicy` sugerida según el tipo:
   - `ZoneOccupied` → `RetryAfterReload` (recargar y reintentar).
   - `AlreadyClosed` → `DiscardSilently` (ya inválido, otro lo hizo).
   - `ForceClosedByManager` → `ManualResolution` (personal de patio debe entender por qué).
   - `ZoneDeleted` → `ManualResolution` (layout cambió, sin retry posible).
   - `ConcurrencyConflict` → `ApplyServerState` (sobreescribir local).
4. UI muestra card específica por tipo con info contextual ("Zone Z3 ocupado por trailer ABC-1234, asignado hace 3 min por Personal de patio B").
5. Suggested action prominente con un click. Otras opciones disponibles en un click adicional.
6. **Cero auto-resolución sin click del personal de patio.**

### Consequences

**Positivas:**
- Cero resoluciones incorrectas automáticas.
- Personal de patio aprende los patrones, mejora con experiencia.
- Auditoría completa: cada resolución registra quién decidió qué y por qué.
- Suggested action acelera el caso común sin forzarlo.

**Negativas:**
- **Más clicks que auto-resolución:** trade-off aceptable por seguridad.
- **Personal de patio no técnico puede saturarse con muchos conflicts:** UI con paginación + filtros mitiga.
- **Catálogo de conflict reasons debe mantenerse:** cada nuevo errorCode necesita variante + UI card. Política de extensión documentada.

### References

- **Sprints donde se aplica:** 28 (`IConflictReasonMapper`), 29 (`ISuggestedActionResolver` + UI cards).
- **Documento técnico:** sección 14.11.6 "Manejo de conflictos".

---

## ADR-026 — HMAC-SHA256 con secret rotation y grace window 24h

**Status:** Accepted

### Context

Sprint 30 implementa webhooks salientes a sistemas externos (TMS, WMS). Cada webhook debe firmarse para que el receptor verifique autenticidad. Periódicamente los secrets deben rotarse por seguridad (compromiso, política interna, reorganización).

**Fuerzas en juego:**
- **Webhooks en flight durante rotación:** un dispatch puede estar en transit cuando se rota el secret. Si el receptor recibe firma con secret viejo y solo conoce el nuevo: rechaza falsa-mente.
- **Coordinación con receptor externo:** el sistema externo del cliente debe actualizar su configuración sincronizadamente. Imposible hacer esto atomic cross-systems.
- **Seguridad post-compromiso:** si secret se filtra, la rotación debe ser efectiva rápidamente — pero con margen de operación.
- **Estándar industrial:** Stripe, GitHub, etc. usan HMAC-SHA256 con headers tipo `X-Signature: sha256=<hex>`.

### Decision

**HMAC-SHA256 sobre `{timestamp}.{body}` con dual-secret durante grace window de 24h post-rotación.**

**Mecánica de firma:**
- Header: `X-YMS-Signature: sha256=<hex_hmac>`.
- Payload firmado: `{X-YMS-Timestamp}.{request_body}`.
- Receptor verifica: re-calcula HMAC y compara constant-time.

**Mecánica de rotación:**
- `WebhookSubscription` tiene 2 columnas: `SecretCipher` (current) y `PreviousSecretCipher?` (anterior, durante grace).
- Al rotar:
  1. Mover `SecretCipher` → `PreviousSecretCipher`.
  2. Set nuevo en `SecretCipher`.
  3. Set `SecretRotatedAt = NOW`.
- Worker dispatcher firma siempre con `SecretCipher` (nuevo).
- **Política para receptor:** debe validar firma con AMBOS secretos durante 24h tras `SecretRotatedAt`.
- Cleanup nightly job: tras 24h, set `PreviousSecretCipher = null`.

**Documentación para integradores:** `/docs/integrations/webhook-signature.md` explica el pattern de validación dual con ejemplos en Node.js, Python, .NET.

### Consequences

**Positivas:**
- Estándar industrial reconocido: integradores entienden inmediatamente.
- Grace window 24h: permite coordinación realista entre sistemas.
- Rotación segura: si el secret se filtra, basta rotar y esperar 24h para invalidar el viejo.
- HMAC-SHA256 es seguro y rápido (millones de ops/seg).
- Constant-time compare (`CryptographicOperations.FixedTimeEquals`) previene timing attacks.

**Negativas:**
- **Receptor debe implementar dual-validation:** documentación clara mitigaría confusión.
- **Storage extra:** una columna `PreviousSecretCipher` por subscription. Trivial.
- **Cleanup job necesario:** background task para limpiar secrets viejos tras 24h. Reusable de pattern Sprint 19.

### References

- **Sprints donde se aplica:** 30 (webhook dispatcher con HMAC y rotation).
- **Documento técnico:** sección 14.6.6 "Webhooks salientes con HMAC".
- **Estándares de referencia:** Stripe webhook signing, GitHub webhook secrets.

---

## ADR-027 — Auth con secreto compartido para integraciones B2B (vs OAuth2/OIDC)

**Status:** Accepted

### Context

Sprint 31 implementa la API inbound para que sistemas externos (TMS, WMS) consulten datos del yard y creen asignaciones. Los consumidores son sistemas backend del cliente, no usuarios humanos.

**Fuerzas en juego:**
- **Sin user delegation:** el TMS NO actúa "en nombre de" un usuario. Es un sistema autónomo.
- **Sin scopes complejos:** el TMS tiene acceso completo a sus propios endpoints integration. No hay user-level permissions a delegar.
- **Setup simple:** el cliente espera "darme una key y un secret y empiezo a llamar". OAuth2 requiere flow de obtención de tokens.
- **B2B típico:** la mayoría de APIs B2B (Stripe, Twilio, SendGrid) usan API keys + secrets, NO OAuth2.
- **Costos de implementación:** OAuth2 server requiere endpoints adicionales (token, refresh), mantenimiento de tokens, revocación.

### Decision

**Autenticación por secreto compartido con headers `X-Integration-Key` + `X-Integration-Secret`.**

**Mecánica:**
- Cada `IntegrationCredential` tiene un nombre único (`X-Integration-Key`) y un secret (`X-Integration-Secret`) generado al crearla.
- El secret se cifra con AES-GCM en `IntegrationCredential.ConfigCipher.InboundSecret`.
- Custom authentication scheme `"IntegrationSecret"` valida ambos headers usando constant-time comparison (`CryptographicOperations.FixedTimeEquals`).
- Claims del principal autenticado incluyen `IntegrationName`, `IntegrationSystemType`, role `"Integration"`.
- Endpoints integration: `[Authorize(AuthenticationSchemes = "IntegrationSecret", Roles = "Integration")]`.

**Política:**
- Secret se entrega al integrador UNA SOLA VEZ al crear la credential. Si se pierde: rotación obligatoria.
- Rotación documentada con grace window opcional (similar a ADR-026).
- Rate limiting por credential (1000 req/min default, configurable).
- Audit log de cada operación con `IntegrationName` para trazabilidad.

### Consequences

**Positivas:**
- Setup trivial para integrador: 2 headers y empieza a llamar.
- Estándar industrial B2B (Stripe, Twilio, etc. usan este modelo).
- Implementación simple en YMS: 1 authentication handler + rate limiting.
- Audit log completo por credential.
- Constant-time compare previene timing attacks.

**Negativas:**
- **Secret leak es total compromise:** si el secret se filtra, atacante tiene full access hasta rotación.
- **Sin user-level scopes:** la integration tiene acceso completo a sus endpoints. Si se necesitan scopes en futuro: extender `IntegrationConfig.Metadata` o reconsiderar. Aceptable para Hg piloto y casos típicos.
- **Si el cliente pide OAuth2 en el futuro:** se puede agregar como segundo authentication scheme sin breaking change. La arquitectura no cierra esta puerta.

### References

- **Sprints donde se aplica:** 31 (`IntegrationSecretAuthenticationHandler`).
- **Documento técnico:** sección 14.6.4 "Auth con secreto compartido".
- **Estándares de referencia:** Stripe API keys, Twilio API authentication.
- **Decisión relacionada:** ADR-026 (HMAC para outbound). Inbound y outbound usan modelos análogos pero independientes.

---


## ADR-028 — Política de password NIST SP 800-63B (vs reglas tradicionales)

**Status:** Accepted

### Context

Sprint 33 implementa políticas completas de password para el sistema. Tradicionalmente las apps enterprise exigen reglas como "mínimo 8 caracteres + 1 mayúscula + 1 minúscula + 1 número + 1 símbolo + cambio cada 90 días". Sin embargo, **research consistente del NIST y de toda la industria de seguridad demuestra que estas reglas producen passwords MÁS débiles**, no más fuertes.

**Fuerzas en juego:**
- **Usabilidad:** reglas complejas frustran a los usuarios. "Password1!" pasa todas las validaciones tradicionales pero es trivial de adivinar.
- **Seguridad real:** los ataques modernos NO son fuerza bruta carácter por carácter. Son: (a) password spraying con listas de passwords filtrados, (b) credential stuffing con passwords de otros sites, (c) phishing.
- **Estándar de industria:** NIST SP 800-63B (Digital Identity Guidelines) recomienda explícitamente abandonar las reglas tradicionales.
- **Cliente Hg:** sin compliance regulatorio que mandate reglas específicas (LFPDPPP estricto NO aplica).

### Decision

**Política NIST SP 800-63B:**
1. **Mínimo 8 caracteres**, máximo 128 (protege contra DoS via passwords gigantes en BCrypt).
2. **NO en lista de passwords comunes** — top 100K de Have I Been Pwned (HIBP) descargada offline al setup.
3. **NO recientemente usada por el user** — anti-reuse contra últimas 5 passwords (`PasswordHistory` entity).
4. **NO contiene email o displayName del user** (case-insensitive, parts >= 4 chars).
5. **SIN cambio obligatorio periódico** — solo si se sospecha compromise (admin reset).
6. **SIN reglas de complejidad ortográfica** (sin uppercase + número + símbolo obligatorios).

**Implementación:**
- `IPasswordValidator` (Sprint 2.5) con `ValidateAsync` que devuelve `PasswordValidationResult` con violations específicas.
- HIBP list cargada como `HashSet<string>` en memoria al startup (~100k SHA-1 hashes, ~3 MB).
- Anti-reuse via BCrypt.Verify contra últimas 5 hashes del user (`PasswordHistory.UserId + ChangedAt DESC`).

### Consequences

**Positivas:**
- Política respaldada por research y autoridad NIST.
- UX mejor: usuarios escogen passwords memorables que NO están en listas comunes.
- Seguridad real: ataque de password spraying queda neutralizado por HIBP filter.
- Anti-reuse evita compromise propagation.
- Sin password rotation forzada — reduce fricción operacional.

**Negativas:**
- **HIBP list debe mantenerse actualizada:** anualmente re-download para no quedar desactualizado.
- **Política contra-intuitiva para algunos stakeholders:** require explicación de por qué NO exigir uppercase. Documentado en `/docs/security/auth-policy.md`.
- **Implementación más compleja que validación simple:** `IPasswordValidator` con HIBP lookup + history check vs regex de complejidad. Trade-off aceptable.
- **Storage de PasswordHistory:** N filas/user. Cleanup automático mantiene últimas 5.

### References

- **Sprint origen:** Sprint 33 — Auth completa polish.
- **Documento técnico:** sección 14.12.2 — Política de password.
- **Estándar autoritativo:** [NIST SP 800-63B Digital Identity Guidelines](https://pages.nist.gov/800-63-3/sp800-63b.html).
- **HIBP Pwned Passwords:** [haveibeenpwned.com/Passwords](https://haveibeenpwned.com/Passwords).

---

## ADR-029 — Cache de Settings con TTL 5min + invalidación por evento

**Status:** Accepted

### Context

Sprint 33.5 introduce `Setting` entity con UI admin para configuración runtime del sistema. Settings se leen MUY frecuentemente: cada GPS event check (`samsara.polling.intervalSeconds`), cada anomaly detection (`anomaly.unexpectedMovementThreshold`), cada anomaly evaluation (`anomaly.cooldownMinutes`), cada cleanup job (`retention.*.days`). En operación normal, ~1.8M lecturas de settings por día.

**Fuerzas en juego:**
- **Frecuencia de lectura altísima:** read-through al DB sería costoso (latencia + load).
- **Frecuencia de cambio bajísima:** settings cambian raras veces (admin coordina con TI cuando sí).
- **Frescura aceptable:** la mayoría de settings tolera unos minutos de delay tras cambio. Algunos críticos (rotación de secret) deben ser inmediatos.
- **Múltiples instancias del API:** cada uno con su cache local. Necesario invalidar todos consistentemente al cambio.

### Decision

**`ISettingService` con cache `IMemoryCache` TTL 5 minutos + invalidación inmediata por evento `SettingUpdated`.**

**Mecánica:**
- `SettingService.GetAsync<T>(key)`: read-through con cache. Si hit: retorna inmediatamente. Si miss: query DB + cachea con TTL 5 min.
- Al `UpdateSettingCommand` o `ResetSettingToDefaultCommand`: emite evento de dominio `SettingUpdated` (Sprint 2.5).
- `SettingCacheInvalidationHandler` (event handler MediatR): invalida cache key del setting modificado SÍNCRONAMENTE en la misma transacción.
- Worst case si invalidación falla: cache stale por 5 min — recuperación automática al expirar TTL.

**Política para settings críticos (worst case 5 min):**
- Settings de seguridad cambian raras veces y se coordinan: aceptable.
- Settings de comportamiento del sistema (thresholds, intervals): aceptable.
- Settings que requieren restart explícito (`RequiresRestart=true`) usan otro mecanismo (Sprint 33.5).

### Consequences

**Positivas:**
- Performance órdenes de magnitud mejor que read-through.
- Frescura inmediata para cambios via UI (event handler invalida).
- Safety net de TTL 5min protege contra bugs en invalidación.
- Sin dependencia externa (Redis, etc.).

**Negativas:**
- **Worst case 5 min stale** si invalidación falla. Aceptable para settings.
- **Múltiples instancias requieren propagación:** event handler invalida solo cache local. Para escalar a N instancias: agregar pub/sub. **Limitación documentada para post-MVP.**
- **Cache stampede teórico:** si key expira y N requests concurrent miss simultáneos. `IMemoryCache` no protege automáticamente. **Mitigación:** acceptable porque settings cache miss es ~12/hora, no concurrencia masiva.
- **Memoria adicional:** ~12 settings × ~200 bytes = trivial.

### References

- **Sprint origen:** Sprint 33.5 — Panel de configuración del sistema.
- **Documento técnico:** sección 14.13.4 — Settings UI.
- **Decisión relacionada:** ADR-019 (Cache 30s del dashboard summary). Patrón similar pero distintos data: dashboard cambia frecuentemente, settings raramente.

---

## ADR-030 — OpenTelemetry + Prometheus + Grafana + Loki + Tempo (vs cloud SaaS)

**Status:** Accepted

### Context

Sprint 35 implementa observabilidad completa: traces correlacionados, custom metrics del dominio, logs estructurados, dashboards, alertas. Existe un mercado robusto de soluciones cloud SaaS (Datadog, New Relic, Application Insights, Honeycomb) que ofrecen integración out-of-the-box. Alternativamente, stack on-premise open-source.

**Fuerzas en juego:**
- **Despliegue on-premise del cliente:** Hg no usa cloud público; toda infraestructura en sus servidores.
- **Sin internet garantizado:** infraestructura del cliente puede no tener internet activo permanentemente. SaaS imposibilita.
- **Privacidad de datos:** logs y traces contienen información operativa potencialmente sensible. Enviar a cloud externo agrega risk.
- **Costos:** SaaS pricing escala con volumen ($1k-10k/mes típico para sistema medio). On-premise: hardware + ops time.
- **Lock-in:** SaaS proprietary instrumentation vs vendor-agnostic.
- **Flexibilidad futura:** ¿qué si Hg crece y necesita migrar?

### Decision

**OpenTelemetry como abstracción universal + Prometheus (metrics) + Grafana (dashboards) + Loki (logs) + Tempo (traces) on-premise.**

**Mecánica:**
- **Instrumentación:** OpenTelemetry .NET SDK + ASP.NET Core auto-instrumentation. Sprint 2.5 lo registra desde el inicio.
- **Metrics:** Prometheus scrape `/metrics` endpoint cada 15s. Custom metrics del dominio en Sprint 35 día 1.
- **Logs:** Serilog → Loki sink. Promtail recolecta de containers. LogQL para queries.
- **Traces:** OpenTelemetry → Tempo via OTLP. ActivitySource("YMS.Application") en handlers críticos.
- **Dashboards:** Grafana provisioning automático con `/grafana/dashboards/*.json` versionados en repo.
- **Alertas:** Prometheus Alertmanager con runbooks linkeados.

**Stack despliegue:**
- Docker Compose o Kubernetes manifests en `/infrastructure/observability/`.
- Backups de Grafana provisioning + Prometheus config versionados en git.

### Consequences

**Positivas:**
- Stack open-source maduro: comunidad activa, sin vendor risk.
- Sin costos de licencia ni ingestion fees.
- Datos del cliente permanecen en su infraestructura.
- OpenTelemetry como abstracción permite migrar backend sin re-instrumentar.
- Funciona offline.
- Provisioning como código (versionado git).

**Negativas:**
- **Setup más complejo que SaaS:** ~3 días de Sprint 35 para configurar todo el stack vs ~1 día SaaS.
- **Mantenimiento operativo:** 4 servicios (Prometheus, Grafana, Loki, Tempo) que TI cliente debe mantener. Backups, updates, sizing.
- **Sin alertas multi-channel out-of-the-box:** Alertmanager soporta email/Slack/PagerDuty pero requiere configuración. SaaS más fácil.
- **Storage tiering manual:** retención de métricas vs logs vs traces requiere policies separadas.
- **Documentación cliente requerida:** runbook para que TI cliente opere el stack (Sprint 38 lo cubre).

### References

- **Sprint origen:** Sprint 35 — Observabilidad y métricas.
- **Documento técnico:** sección 14.6.10 (métricas integraciones), 14.9.15 (alertas pipeline GPS).
- **OpenTelemetry:** [opentelemetry.io](https://opentelemetry.io/).

---

## ADR-031 — Performance budget bloqueante en CI (vs warning informativo)

**Status:** Accepted

### Context

Sprint 34 implementa tests de performance para las 12 queries críticas del sistema (Q1-Q12) con budgets explícitos (Q1 p95 < 80ms, Q2 < 50ms, etc.). La pregunta es: ¿qué hacer cuando un PR causa que una query exceda su budget?

**Fuerzas en juego:**
- **Regresiones invisibles se acumulan:** sin gate hard, performance degrada gradualmente PR por PR. En 6 meses el sistema es 3x más lento sin que nadie lo note.
- **Detección temprana es exponencialmente más barata:** identificar regresión EN EL PR que la causa = 1 hora de fix. Identificarla 3 meses después = días de bisect + reverso.
- **CI rojo crea fricción legítima:** desarrolladores deben justificar excepciones explícitamente.
- **Dashboards informativos NO funcionan:** "tendencia subiendo en Q1" se ignora hasta que produce incidente operativo.

### Decision

**Performance budgets son bloqueantes en CI. Si una query Q1-Q12 excede su budget p95: build rojo, no merge.**

**Mecánica:**
- Tests de performance (Sprint 34 día 2-5) ejecutan en CI contra dataset realista pre-cocido.
- Cada test mide p95 sobre 100 iteraciones tras warm-up.
- Si p95 > budget: test falla con mensaje específico:
  ```
  Q1 p95=95ms excede budget 80ms. Posible regresión.
  Plan de ejecución: <plan_xml>
  Comparar con baseline: <link_baseline>
  ```
- **Política de excepciones:**
  - Budget puede actualizarse SI: análisis demuestra que (a) la nueva latencia es operativamente aceptable, (b) la causa es inevitable (e.g. nueva feature que requiere join adicional). Sign-off de tech lead obligatorio.
  - **NO unilateral:** dev no actualiza budget para "que pase su PR". Eso es exactamente el anti-patrón que bloqueamos.
- **N+1 detector** en pipeline behavior MediatR: si handler ejecuta > 10 queries: warning log + fail en tests.

### Consequences

**Positivas:**
- Regresiones se detectan EN EL PR causante, no semanas después.
- Performance budgets son contract: queries Q1-Q12 son contract con SLOs.
- Conversación explícita cuando legítimamente se requiere actualización de budget.
- Cultura de performance: developers conscientes de impacto de cada cambio.

**Negativas:**
- **Fricción ocasional para PRs legítimos** que cambian comportamiento de query. Mitigación: política de actualización de budget con sign-off.
- **Tests de performance son costosos en CI:** dataset realista, warmup, 100 iters. Mitigación: dataset pre-cocido (snapshot DB), no re-seed cada run.
- **Tests de performance pueden ser flaky:** variability del CI runner. Mitigación: median over 100 runs (no min/max), warmup obligatorio, runner dedicado a perf.
- **Configuración inicial compleja:** budgets correctos requieren baseline + ajuste. Sprint 34 documenta el proceso.

### References

- **Sprint origen:** Sprint 34 — Performance budget y queries optimizadas.
- **Documento técnico:** sección 14.7 — Queries Q1-Q12 con planes esperados.
- **Decisión relacionada:** ADR-007 (Particionamiento mensual MovementEvent) — clave para Q4, Q6, Q7 budgets.

---

## ADR-032 — Estrategia de DR: RTO ≤ 4h, RPO ≤ 15min con Full + Diff + TLog COPY_ONLY

**Status:** Accepted

### Context

Sprint 36 implementa Disaster Recovery. El cliente opera 24/7 (patio de transporte). Pérdida prolongada del sistema o pérdida de datos significaría incidente operativo grave: trailers extraviados, asignaciones perdidas, anomalías sin investigar.

**Fuerzas en juego:**
- **Operación 24/7:** ventana de mantenimiento mínima. Backups deben ejecutarse sin bloquear operación.
- **Sin compliance regulatorio estricto:** cliente sin LFPDPPP estricto. RTO/RPO es decisión operativa, no regulatoria.
- **Volumen de datos moderado:** 100k movements/año, 500k GPS positions/año. Backups < 5 GB compressed.
- **Recursos del cliente:** servidor SQL Server primario + NAS para backups + standby coordinable con TI.
- **Cliente puede hacer backups ad-hoc:** TI Hg podría querer hacer un Full backup para auditoría sin "romper la cadena" de Diffs.

### Decision

**Estrategia 3-tier con `WITH COPY_ONLY` en Fulls + standby coordinado.**

**Backups:**
- **Full diario** a las 02:00 (ventana de menor uso) con `WITH COPY_ONLY`. Esto previene que un Full ad-hoc del cliente rompa la cadena de Diffs.
- **Differential cada 6 horas** (06:00, 12:00, 18:00, 00:00).
- **Transaction Log cada 15 minutos** (continuamente).
- Cada backup con `CHECKSUM` + `COMPRESSION` + `RESTORE VERIFYONLY` post-create.

**Targets:**
- **RTO ≤ 4 horas** (Recovery Time Objective): tiempo desde incidente hasta sistema operativo en standby.
- **RPO ≤ 15 minutos** (Recovery Point Objective): max data loss = último TLog backup.

**Standby:**
- Cold standby pasivo en otra ubicación física (otro edificio).
- Backups copiados cada 6h vía robocopy/scheduled job.
- Failover manual con runbook documentado (Sprint 36 día 4).

**Cleanup:**
- Full: últimos 30 días en NAS, archive después.
- Diff: últimos 7 días.
- TLog: últimos 7 días.

### Consequences

**Positivas:**
- RTO/RPO target alineado con expectativas operativas del cliente.
- COPY_ONLY previene el bug sutil de Full ad-hoc del cliente.
- 3-tier minimiza tiempo de restore vs solo Full+TLog.
- Compression reduce tamaño de backups y network transfer al standby.
- Sin lock-in de feature avanzada (Always On).

**Negativas:**
- **RTO 4h NO es "near-zero":** durante restore, sistema down. Cliente debe tener procedure manual de operación durante ventana.
- **Standby manual:** failover requiere acción humana. Si sysadmin no disponible: RTO se extiende.
- **Storage de backups:** ~5 GB/Full × 30 días = 150 GB en NAS. Aceptable.
- **Mantenimiento operativo:** TI cliente debe verificar diariamente que jobs corren OK. Health check `/health/dr` (Sprint 36) automatiza la verificación.

### References

- **Sprint origen:** Sprint 36 — DR + buenas prácticas seguridad.
- **Documento técnico:** sección 14.13.3 — Disaster Recovery.

---

## ADR-033 — Master key encryption: cascada DPAPI > HSM > variable de entorno

**Status:** Accepted

### Context

Sprint 30 día 5 introdujo `IntegrationCredential.ConfigCipher` con AES-GCM cifrado. La master key requiere strategy: ¿dónde se almacena la clave que descifra los secretos? Esta es deuda pendiente desde Sprint 30 que Sprint 36 cierra.

**Fuerzas en juego:**
- **Bootstrap problem:** la app necesita acceder a la master key SIN tener otro secret pre-existente. Recursivo.
- **Compromise scenarios:** si el server se compromete, ¿qué se pierde? Master key + cifrados = full data exposure.
- **Cliente sin HSM dedicado:** Hg no tiene Hardware Security Module en infraestructura.
- **Operación 24/7:** rotación de master key debe ser posible sin downtime significativo.
- **TI cliente operativo:** procedimientos deben ser ejecutables por TI, no requerir crypto expertise especializada.

### Decision

**Cascada de proveedores con DPAPI como default para piloto Hg, fallback a variable de entorno con backup obligatorio.**

**Opciones documentadas en orden de seguridad:**

**Opción A — SQL Server EKM con HSM on-premise (más seguro, no aplicable al piloto):**
- Requiere HSM hardware ($5-30k inversión).
- Operación: TI cliente conecta HSM, configura provider EKM en SQL Server.
- Master key NUNCA sale del HSM.
- **No aplicable a Hg piloto:** sin HSM disponible.

**Opción B — DPAPI con cuenta de servicio dedicada (DECISIÓN PARA HG):**
- Master key almacenada en SQL Server cifrada con DPAPI vinculada a cuenta servicio Windows dedicada (`yms-service@hg.local`).
- DPAPI cipher solo descifrable desde esa cuenta + esa máquina.
- **Backup obligatorio del certificate + private key** (sin esto, restore en otro server es IMPOSIBLE):
  ```sql
  BACKUP CERTIFICATE TdeCert
      TO FILE = '<safe_path>\TdeCert.cer'
      WITH PRIVATE KEY (
          FILE = '<safe_path>\TdeCert_private.pvk',
          ENCRYPTION BY PASSWORD = '<backup_password_in_secret_store>'
      );
  ```
- Backup en 3 ubicaciones físicas distintas: NAS local + ubicación segura externa + responsable de TI con custodia.

**Opción C — Variable de entorno (último recurso, NO recomendado):**
- Master key como string en variable de entorno del proceso.
- ❌ **Si server se compromete: master key visible en process memory.**
- Solo aceptable si Opciones A y B no son viables.
- Documentar el risk aceptado por escrito.

### Consequences

**Positivas:**
- DPAPI es solución probada de Microsoft, integrada con Windows.
- Sin dependencias externas (cloud, HSM hardware).
- Operación trivial para TI cliente: cuenta servicio + acceso SQL Server.
- Backup procedure documentado y validable en runbook.

**Negativas:**
- **CRÍTICO: si master key + cert backup se pierden, BD encriptada es UNRECOVERABLE.** Esta es la causa #1 de pérdida total en sistemas TDE. Documentación EXHAUSTIVA en runbook + 3 backups redundantes.
- **DPAPI vinculado a cuenta+máquina:** restore en otra máquina requiere certificate restore.
- **Rotación periódica:** post-MVP debe planificarse rotación anual del cert (con grace window).
- **Variable de entorno como fallback es weak:** documentar formal aceptación de risk si se usa.

### References

- **Sprint origen:** Sprint 36 — DR + buenas prácticas seguridad.
- **Sprint relacionado:** Sprint 30 día 5 (introducción del problema).
- **Documento técnico:** sección 14.13.3 — DR.
- **Decisión relacionada:** ADR-026 (HMAC outbound secret rotation) — patrón análogo de rotación con grace.

---

## ADR-034 — Política de retención determinada por cliente, no por regulación

**Status:** Accepted

### Context

Sprint 36 implementa cleanup jobs para tablas con crecimiento ilimitado: AuditLog, LoginAttempt, Photo, MovementEvent (archivable), IdempotencyKey, WebhookDelivery, SecurityAlert. La pregunta: ¿qué política de retención aplicar?

**Fuerzas en juego:**
- **Sin regulación estricta aplicable:** validación operativa con cliente confirmó que LFPDPPP estricta no aplica.
- **Cliente como decisor:** sin regulación, retention es decisión de negocio del cliente.
- **Costos de storage NO son la limitante:** volumen anual moderado (~5 GB), storage barato.
- **Investigación de incidentes:** logs muy antiguos pueden ser relevantes para investigaciones forenses post-MVP.
- **Privacidad:** datos personales no minimizar a propósito; cliente puede querer retener para sus propios fines.

### Decision

**Política de retención CONFIGURABLE por cliente vía Settings UI (Sprint 33.5). Defaults razonables que cliente puede ajustar.**

**Defaults seedeados:**
- `retention.auditLog.days = 1825` (5 años) — investigación operativa interna y compliance LFPDPPP.
- `retention.loginAttempts.days = 90` — investigación de incidentes auth.
- `retention.photos.general.days = 365` (1 año) — fotos de anomalías informativas, evidencia operativa rutinaria.
- `retention.photos.damage.days = 1825` (5 años) — **fotos asociadas a daños** (`Anomaly.Type = ManualReport` con razón de daño, `Assignment` cerrada con razón `TrailerDamaged`, `Anomaly.Type = SealMismatch` con foto, incidentes físicos con daño). Compliance LFPDPPP + soporte ante disputas legales con transportistas y aseguradoras.
- `retention.movementEvent.archiveAfterMonths = 24` — switch IN/OUT a tabla archive (ADR-007).
- `retention.idempotencyKey.days = 30` — idempotencia operativa, no auditoría.
- `retention.webhookDelivery.completedDays = 90` — debug + auditoría de integraciones.
- `retention.securityAlerts.days = 365` — investigación forense.

> **Por qué dos buckets de retención de fotos:** una foto de "trailer dañado al salir" puede ser evidencia clave en una disputa legal o reclamación al seguro meses o años después. Una foto de "anomalía informativa" (ej. personal de patio corrigió zona en rondín) tiene valor operativo de corto plazo. Mantener todas a 5 años inflaría storage sin razón; mantener todas a 1 año arriesgaría compliance. Dos buckets resuelve ambos.

**Mecánica:**
- Cleanup jobs nightly (cada uno por table type) leen el setting correspondiente.
- Soft-delete first, hard-delete tras N días adicional para permitir recovery de error humano.
- Audit log del cleanup ejecutado.

**Política de cambio:**
- Cliente puede ajustar via UI con razón obligatoria (auditoría del cambio).
- **Reducir retention NO se aplica retroactivamente automáticamente:** si cambia de 5 años a 2 años, NO eliminamos los 3 años extra inmediatamente. Cliente debe ejecutar cleanup manual con confirmación destructiva (proteger contra cambio accidental).
- **Aumentar retention:** efectivo inmediatamente, no afecta data ya eliminada.

### Consequences

**Positivas:**
- Cliente decide su propia política según necesidades de negocio.
- Sin imposición de equipo dev sobre data del cliente.
- Configurable runtime sin deployment.
- Audit trail de cambios de política.
- Soft-delete previene errores humanos.

**Negativas:**
- **Defaults pueden ser inadecuados para algunos clientes:** documentar claramente que son starter values, NO recomendaciones legales.
- **Cliente sin policy clara puede dejar defaults sub-óptimos:** mitigation: documento `/docs/governance/data-retention.md` explica trade-offs.
- **Reducción de retention requiere cleanup manual con confirmación destructiva:** intencional pero puede confundir a admin.
- **Cumplimiento futuro requiere ajuste de defaults:** si cliente eventualmente cae bajo regulación, ajustar settings + cleanup retroactivo.

### References

- **Sprint origen:** Sprint 36 — DR + buenas prácticas seguridad (alcance simplificado).
- **Documento técnico:** sección 14.13.3 — Buenas prácticas seguridad.
- **Decisión relacionada:** ADR-007 (Particionamiento MovementEvent) — clave para archive job de retention.movementEvent.

---

## ADR-035 — Convención `data-testid` para selectores E2E (vs CSS classes)

**Status:** Accepted

### Context

Sprint 37 implementa suite Playwright para testing E2E. La pregunta: ¿cómo identificar elementos en el DOM desde tests? Las opciones tradicionales son: CSS classes, IDs HTML, XPath, atributos custom, accessibility roles.

**Fuerzas en juego:**
- **Refactor de styling NO debe romper tests:** UI evoluciona constantemente, styling cambia. Tests no deben fallar por refactor cosmético.
- **Contract DEV ↔ QA:** tests E2E son contract entre equipos. Selectores deben ser intencionalmente estables.
- **Legibilidad:** `getByTestId('login-submit-button')` es más legible que `querySelector('.btn-primary[type="submit"]:nth-child(2)')`.
- **Accessibility coexistence:** `data-testid` no debe conflict con ARIA roles ni accessibility tools.

### Decision

**Atributos `data-testid` con convención `<feature>-<element>-<modifier>` aplicados universalmente a TODOS los componentes interactivos del frontend.**

**Convención:**
- `data-testid="login-email-input"` — input de email en login.
- `data-testid="board-zone-card-occupied"` — card de zona ocupado en tablero.
- `data-testid="trailer-search-results-row"` — fila de resultado de búsqueda.
- `data-testid="confirm-destructive-modal-confirm-button"` — botón de confirmación en modal destructivo.

**Reglas:**
1. **Aplicar a TODOS los elementos interactivos:** buttons, inputs, dropdowns, links, modals, cards clickables, table rows.
2. **NO aplicar a elementos puramente visuales:** layout containers, decorative elements.
3. **Lint rule:** componente Angular con `(click)` handler sin `data-testid` → CI warning. Aplicar gradual.
4. **`data-testid` NO usa identificadores únicos** (no `data-testid="trailer-row-{id}"`) — usar atributos adicionales como `data-trailer-id="{id}"` para queries específicas.
5. **Page Object pattern:** tests E2E NUNCA usan selectores directamente. Page objects los encapsulan.

**Tooling:**
- Playwright `page.getByTestId(testId)` API nativa.
- ESLint custom rule: warns sobre interactive elements sin testid.

### Consequences

**Positivas:**
- Refactor de styling NO rompe tests.
- Selectores semánticos y legibles.
- Contract explícito DEV ↔ QA.
- Page objects encapsulan, tests son declarativos.
- Lint rule asegura cobertura.

**Negativas:**
- **Atributo adicional en cada elemento:** mínimo overhead de bytes en HTML (negligible).
- **Audit inicial requiere esfuerzo:** Sprint 37 día 1 dedicado a aplicar a componentes existentes.
- **Disciplina continua:** developers nuevos deben aprender la convención. Documentado en `/docs/dev/conventions.md`.

### References

- **Sprint origen:** Sprint 37 — Testing E2E exhaustivo.
- **Documento técnico:** sección 14.13.5 — Testing E2E con Playwright.
- **Best practice industria:** [Testing Library Guiding Principles](https://testing-library.com/docs/guiding-principles/).

---

## ADR-036 — Shadow Mode 2 semanas con cutover gradual (vs big-bang)

**Status:** Accepted

### Context

Sprint 39 ejecuta el Go-Live del MVP. El cliente Hg opera 24/7 con su método actual (Excel + radio). Cualquier corte de su operación = incidente operativo grave (trailers extraviados, asignaciones perdidas). La pregunta: ¿cómo cutover desde el método actual al sistema YMS sin riesgo?

**Fuerzas en juego:**
- **Operación 24/7:** sin ventana de mantenimiento extensa. Cutover debe minimizar downtime.
- **Sistema nuevo no probado en producción real:** todos los tests previos contra datos sintéticos. Dato real puede revelar issues invisibles en tests.
- **Resistencia al cambio:** personal de patio familiarizado con Excel. Nuevo sistema implica curva de aprendizaje.
- **Reversibilidad:** si bug crítico aparece post-cutover, rollback debe ser posible.
- **Confianza del cliente:** Go-Live percepción de éxito determina relación post-MVP.

### Decision

**Shadow Mode 2 semanas (10 días laborables) con cutover gradual en 3 fases.**

**Fase 1 — Shadow pasivo (días 1-6):**
- Personal de patio sigue usando Excel + radio como método principal y fuente de verdad.
- Personal de patio ADICIONALMENTE registra en YMS las mismas operaciones (registro de entrada, registro de salida, anomalía).
- Comparación nightly automática + manual entre Excel y YMS.
- Discrepancias se persisten en `ShadowModeComparisonLog` para análisis.
- **Política durante Fase 1: si hay discrepancia, GANA Excel.** YMS sigue como secundario.

**Fase 2 — Escritura paralela obligatoria (días 7-8):**
- TODA operación se registra en AMBOS sistemas obligatoriamente.
- Personal de patio debe confirmar registro en YMS antes de continuar al siguiente.
- Si YMS rechaza una operación que Excel acepta: PARAR, escalar al manager + tech lead.
- Detecta bugs operativos del nuevo sistema con riesgo controlado.

**Fase 3 — Cutover completo (día 9):**
- YMS pasa a ser fuente de verdad principal.
- Excel queda como **respaldo durante 30 días** (ADR-037).
- Monitoreo intensivo primer día con tech lead disponible 8h on-site.

**Criterios de promoción entre fases:**
- Fase 1 → 2: DivergenceRate < 5% sostenido por 3 días.
- Fase 2 → 3: DivergenceRate < 1% en últimos 3 días + CERO `MajorDiscrepancy` + sign-off del cliente.
- **Si criterios NO se cumplen:** quedarse en fase actual + extender Shadow Mode + investigar root cause.

### Consequences

**Positivas:**
- Riesgo de cutover minimizado: bugs descubiertos sin afectar operación.
- Cliente desarrolla confianza en el sistema gradualmente.
- Personal de patio entrenado en uso real con safety net.
- Decisión Go/No-Go basada en datos reales, no solo tests.
- Rollback impacto controlado durante shadow.

**Negativas:**
- **Costo operativo doble durante 2 semanas:** el personal de patio registra en 2 sistemas. Fatiga real.
- **Decisión NO-GO posible:** si Shadow detecta blockers, cutover se extiende. Comunicación al cliente clave.
- **Comparación manual requiere disciplina:** scripts automáticos comparan, pero edge cases requieren ojo humano.
- **Política "Excel gana en Fase 1" puede confundir:** documentar claramente.

### References

- **Sprint origen:** Sprint 39 — Pre-Go-Live + Shadow Mode + cierre.
- **Decisión relacionada:** ADR-037 (Política de rollback con ventana 30 días).
- **Pattern industria:** "Strangler Fig" pattern de Martin Fowler — migración gradual con coexistencia.

---

## ADR-037 — Política de rollback con ventana 30 días post-Go-Live

**Status:** Accepted

### Context

Sprint 39 ejecuta cutover de YMS como sistema principal. Aún con Shadow Mode 2 semanas previo (ADR-036), un bug crítico podría aparecer post-Go-Live en condiciones reales sostenidas (carga, edge cases acumulados, integraciones que solo se ejercen en producción). La pregunta: ¿qué hacer si bug crítico aparece días/semanas después del Go-Live?

**Fuerzas en juego:**
- **Operación 24/7:** sistema down = incidente operativo.
- **Bug crítico imprevisto:** sin importar cuánto testing, puede aparecer.
- **Costo de rollback completo:** retornar a Excel + migrar data del nuevo de vuelta es complejo.
- **Confianza post-Go-Live:** cliente espera que el sistema funcione. Rollback prolongado destruye credibilidad.
- **Window of pain:** los primeros 30 días post-Go-Live son los de mayor risk de bugs imprevistos.

### Decision

**Política de rollback con ventana de retención de 30 días post-Go-Live + procedure documentado en runbook.**

**Mecánica:**

**Durante 30 días post-Go-Live:**
- **Excel del cliente NO se elimina.** Cliente mantiene el archivo con la última versión sincronizada del Go-Live.
- **Doble registro opcional:** cliente puede continuar registrando en Excel paralelo si lo desea (no obligatorio).
- **Tech lead disponible:** SLA reducido (4h respuesta vs 24h normal) durante 30 días.
- **Monitoreo intensivo continuo:** dashboards revisados diariamente por tech lead.

**Procedure de rollback (en `/docs/runbooks/rollback.md`):**
- **Detección:** bug crítico identificado (incidente operativo, datos corruptos, performance catastrófica).
- **Decisión de rollback:** tech lead + cliente coordinan. **NO unilateral.**
- **Pasos:**
  1. **Pausar nuevas operaciones en YMS:** mensaje "Sistema en mantenimiento — usar Excel temporalmente".
  2. **Export de data crítica del YMS:** assignments activas, anomalías abiertas, cambios desde último Excel sync.
  3. **Reconciliación con Excel:** cliente actualiza Excel con data exportada.
  4. **Reanudar operación con Excel** como sistema principal temporal.
  5. **Análisis del bug + fix.**
  6. **Plan de re-cutover:** mini Shadow Mode (3-5 días) + Go-Live #2.

**Después de 30 días sin incidentes:**
- Cliente puede archivar Excel oficialmente.
- SLA normal post-MVP.
- Documentación de cierre del proyecto.

### Consequences

**Positivas:**
- Risk del Go-Live mitigado: cliente sabe que rollback es posible.
- Confianza del cliente aumentada: "tenemos plan B explícito".
- 30 días captura window of pain real.
- Cliente puede archivar Excel formalmente al cierre.
- Procedure documentado evita decisiones ad-hoc bajo pressure.

**Negativas:**
- **Doble mantenimiento opcional 30 días:** algunos clientes lo practicarán por seguridad, otros confiarán antes.
- **Posibilidad real de rollback:** si se ejecuta, equipo dev debe planear re-cutover. Tiempo adicional.
- **Política contra-cultural en algunos equipos:** "always forward" contra "rollback is normal". Documentar que rollback NO es failure, es safety net.
- **Reconciliación Excel ↔ YMS post-rollback es manual:** complejidad operativa si se ejecuta.

### References

- **Sprint origen:** Sprint 39 — Pre-Go-Live + Shadow Mode + cierre.
- **Decisión relacionada:** ADR-036 (Shadow Mode 2 semanas con cutover gradual). Esta ADR cubre POST-cutover; ADR-036 cubre PRE-cutover.
- **Pattern industria:** "Blue-Green deployment" + "Canary release" — capacidad de rollback como first-class citizen.

---

# Apéndice A: Resumen de decisiones y dependencias

## Mapa de dependencias entre ADRs

```
ADR-001 (Result) ────┬──> ADR-002 (CQRS+MediatR)
                     └──> ADR-004 (Eventos dominio)

ADR-004 (Eventos) ───────> ADR-012 (Outbox)

ADR-005 (RowVersion)

ADR-007 (Particionamiento) ──> ADR-014 (Geofencing 2-pasos)
                          ──> ADR-034 (Política retención)
ADR-008 (Multi-yard)

ADR-009 (Signal Store) ──> ADR-010 (Smart/Dumb)

ADR-011 (Pipeline Samsara) ──> ADR-013 (Anti-dup anomalías)
                          ──> ADR-014 (Geofencing 2-pasos)
                          ──> ADR-018 (Severity Low default)

ADR-012 (Outbox server) ─────> ADR-026 (HMAC + secret rotation)
                                [pattern espejado en cliente]
                          ───> ADR-024 (Dexie + IndexedDB cliente)
                                [outbox cliente análogo a server-side]

ADR-015 (JWT + refresh) ─────> ADR-028 (Política password NIST)
                                [extendido en Sprint 33]

ADR-016 (Confirmación destructiva) ──> ADR-026 (rotate secret)
                                  ──> ADR-029 (cambio settings críticos)

ADR-017 (Modo Caseta sin rol)
ADR-019 (Cache + push) ────────> ADR-029 (Cache settings — pattern análogo)
ADR-020 (Quick-search separado)

# === Fase 3 (Sprints 23-24 nuevos, 27-32) ===

ADR-024 (Dexie + IndexedDB) ──> ADR-025 (Conflict resolution manual)
                                  [offline + reconciliación]

ADR-026 (HMAC outbound) ──┐
                          ├──> Análogos pero independientes
ADR-027 (Secret inbound) ─┘     [integraciones bidireccionales]

# === Fase 4 (Sprints 33-39) ===

ADR-028 (NIST password) ──> Aplicado en Sprint 33 con HIBP + anti-reuse
ADR-029 (Cache settings) ──> Aplicado en Sprint 33.5 con event invalidation

ADR-030 (OpenTelemetry stack) ──┬──> ADR-031 (Performance budget bloqueante)
                                │      [budgets validados con métricas OTel]
                                └──> Sprint 35 implementa stack completo

ADR-032 (DR strategy) ────────> ADR-033 (Master key encryption)
                                  [DR depende de master key recoverable]
                          ────> ADR-034 (Política retención)
                                  [coordinada con backup retention]

ADR-035 (data-testid E2E) ────> Sprint 37 aplica universalmente

ADR-036 (Shadow Mode 2 semanas) ──> ADR-037 (Rollback 30 días)
                                      [pre-cutover + post-cutover safety]
```

# H. Depuración del alcance post-cobertura (mayo 2026)

> Tras la 8ª validación inter-bloque ([cobertura-yms-actual.md](../04-validaciones/cobertura-yms-actual.md)), el cliente redefinió cinco premisas operativas. Los ADRs 038-040 absorben ese cambio. Esta sección y los tres ADRs siguientes son la **raíz documental de la depuración**; cualquier discrepancia entre estos ADRs y el resto de la documentación se resuelve a favor de los ADRs.

<a id="adr-038"></a>
## ADR-038 — Zona como unidad operativa mínima

**Status:** Accepted (13 de mayo de 2026).

### Context

La realidad del patio del cliente:

1. **No hay subdivisiones físicas marcadas en el piso.** Las filas dobles cola-con-cola se estacionan por costumbre, no por marca.
2. **No se pueden pintar marcas con identificadores en el piso** — el piso es terraplén irregular en gran parte, y la rotación de cajas borraría cualquier marca rápidamente.
3. **No se pueden poner postes con QR** dentro del área operativa — riesgo de colisión con maniobras de tractos pesados.

Sin marca física, no tiene sentido modelar sub-posiciones dentro de la zona. El personal de patio no puede "escanear el cajón A-12" si A-12 no existe físicamente.

**Fuerzas en juego:**
- **Realidad operativa del cliente:** no se puede materializar nada más granular que la zona.
- **Granularidad mínima alcanzable:** la Zona (50-200m) sí se distingue por carteles fijos en perímetro y por GPS.
- **Precisión del GPS:** ±15-30m total (precisión Samsara + offset físico del dispositivo en el trailer). El GPS puede distinguir entre zonas, no dentro de ellas.

### Decision

**La `Zone` es la unidad operativa mínima del sistema. No existen sub-posiciones (ni `Slot`, ni `Cajón`, ni equivalente).**

Mecánica:

1. **Modelo de datos** (§14.5 propuesta-maestra):
   - `Assignment` apunta a `ZoneId` (no a una sub-posición). Constraint UNIQUE FILTERED INDEX sobre `(YardId, TrailerId)` con `Status = 'Confirmed'` garantiza una asignación activa por trailer por yard. La zona NO es exclusiva — pueden coexistir N trailers en una misma zona.
   - `MovementEvent` apunta a `ZoneId`. Tipos del enum: `EntryRegistered`, `ExitRegistered`, `OperatorZoneConfirmed`, `OperatorZoneCorrected`, `GpsConfirmedEntry`, `GpsConfirmedExit`, `InternalMove`.
   - `Anomaly` apunta a `ZoneId`.
2. **Tablero SVG (§14.3):** renderiza zonas (~10-20 polígonos) con contador agregado de trailers por zona. Click en zona → lista de trailers de esa zona.
3. **Editor de Layout:** "Editor de Zonas" — el `YardManager` crea/edita zonas como polígonos con nombre y código. Sin plantillas masivas (las zonas son pocas, se crean a mano).
4. **`LayoutVersion` se mantiene** y versiona el conjunto de Zones. Cada publicación crea una nueva versión, archiva la anterior y genera un `LayoutSnapshot` para histórico.

### Consequences

**Positivas:**
- Modelo simple: una sola jerarquía geográfica (`Yard → Zone`).
- Workflow operativo rápido: el personal de patio selecciona zona en un dropdown (10-20 opciones), no escanea QR físico.
- Tablero SVG ligero: ~20 polígonos en lugar de 600+.
- Realineación con el ADR-014 / ADR-039: "GPS identifica zona" y "personal de patio registra en zona" son consistentes.
- No requiere infraestructura física en el patio (sin pintura, sin postes, sin tags).

**Negativas:**
- **Pérdida de granularidad de inventario por posición:** el manager no puede consultar "qué trailer está en la fila 3, cajón 7". Solo "qué trailers están en Zona Norte". Aceptado por el cliente como reflejo fiel de su operación actual.
- **No hay restricción de capacidad por zona:** una zona puede tener 1 trailer o 100. La capacidad operativa la gestiona el personal de patio físicamente, no el sistema.
- **Reintroducir granularidad sub-zona en el futuro** (si el cliente algún día pinta marcas o instala tags) requerirá una nueva entidad y migración. Documentado como deuda asumida.

### References

- **Sprints donde se aplica:** 2 (modelo de datos), 5 (CRUD Zone + catálogos), 7 (tablero SVG), 10 (registro de entrada en zona), 11/11.5 (QR de hoja de salida + visitantes), 23/24 nuevos (Editor de Zonas).
- **ADRs relacionados:** ADR-014 (amended — la zona es ahora unidad operativa, no solo señal GPS), ADR-039 (GPS confirma, personal de patio registra).
- **Validación origen:** [cobertura-yms-actual.md](../04-validaciones/cobertura-yms-actual.md) + decisión del cliente del 13 mayo 2026.

---

<a id="adr-039"></a>
## ADR-039 — GPS como mecanismo de confirmación, no fuente de verdad

**Status:** Accepted (13 de mayo de 2026). **Supersedes ADR-011** (pipeline Samsara como generador de eventos). Extiende ADR-014.

### Context

La propuesta original (ADR-011) modela Samsara como **motor primario de eventos**: webhook recibe coordenadas → worker procesa → genera `MovementEvent` (EnteredYard, LeftYard, MovedToZone) → notifica vía SignalR. El personal de patio es notificado, no protagonista. La integración Samsara es lo que "hace funcionar el sistema".

Durante la 8ª validación, el cliente clarificó tres cosas:

1. **El personal de patio con appMóvil es la fuente de verdad** de entrada/salida. No queremos un sistema donde "el GPS decidió" sin intervención humana — el cliente actual tiene la cultura inversa (el personal de patio captura todo).
2. **GPS sirve para tres confirmaciones puntuales:** salió del patio, entró al patio, en qué zona se ubicó. Nada más.
3. **El personal de patio hace rondines de verificación.** No se confía en que el GPS reportó la zona correcta — el personal de patio la valida en campo.

Además, el ADR-014 ya establecía que el personal de patio es la fuente de verdad de zona. La inconsistencia con ADR-011 (donde Samsara generaba eventos sin participación humana) era una tensión latente del diseño.

**Fuerzas en juego:**
- **Cultura del cliente:** captura manual con confirmación visual es la norma. Automatismo total genera desconfianza.
- **Trailers visitantes sin Samsara:** ~5% de los trailers no tienen GPS. Si Samsara es la fuente, esos trailers quedan en limbo.
- **Validación de campo:** GPS ±15-30m puede ubicar trailer en zona adyacente a la real. Solo el personal de patio lo valida.

### Decision

**El personal de patio es la fuente de verdad de todos los eventos. GPS confirma esos eventos cuando aplica.**

Mecánica:

1. **Pipeline Samsara (Sprints 14-15) se reorienta:**
   - El webhook sigue recibiendo posiciones GPS (sin cambios).
   - El worker async (Sprint 15) **ya no genera `MovementEvent` automáticos** de tipo EnteredYard/LeftYard/MovedToZone.
   - En su lugar, el worker:
     - Busca eventos manuales recientes pendientes de confirmación GPS.
     - Si encuentra match (ej. `MovementEvent.EntryRegistered` hace 10 min + GPS reporta "entró al geofence ahora"): actualiza `MovementEvent.GpsConfirmedAt = UtcNow`.
     - Si GPS reporta evento sin contraparte manual (entrada fantasma o salida fantasma): genera `Anomaly.UnexpectedManualGap` (Medium) — el personal de patio debe explicar.

2. **Confirmación de zona:**
   - Cuando un trailer entra al yard, GPS asigna `Trailer.CurrentZoneId` automáticamente (señal débil).
   - El personal de patio, en rondín (ADR-040 / Sprint 22 nuevo), confirma o corrige la zona vía `ConfirmTrailerZoneCommand`.
   - `Trailer.ManualZoneConfirmedAt` se actualiza al confirmar.
   - Si la zona corregida ≠ zona GPS, se genera `Anomaly.OperatorCorrectedGpsZone` (Low, informativa).

3. **Trailers sin Samsara (`Trailer.IsGpsCapable = false`):**
   - No hay confirmación GPS posible.
   - El personal de patio captura entrada/salida manualmente y la zona DEBE confirmarse en rondín dentro de N horas (umbral configurable, sugerencia 4h). Si no se confirma, anomalía `VisitorZoneUnconfirmed` (Low).

4. **Anomalías GPS reformuladas:**
   - `ManualEntryNeedsGpsConfirmation` (NUEVA): entrada manual sin confirmación GPS en >15 min para trailer con Samsara.
   - `VisitorZoneUnconfirmed` (NUEVA): trailer sin Samsara, zona pendiente de confirmar.
   - `OperatorCorrectedGpsZone` (NUEVA): personal de patio corrigió zona GPS — informativa.
   - `UnexpectedManualGap` (NUEVA): GPS reporta evento sin contraparte manual.
   - `GpsZoneMismatch` (REFORMULADA): ya no compara GPS vs assignment.slot.zone (no existe slot). Ahora compara GPS vs `Trailer.ManualZoneConfirmed` cuando ambos existen.
   - `NoGpsSignal` (sin cambios): trailer con Samsara sin reportar >2-4h.

### Consequences

**Positivas:**
- Cultura alineada con el cliente: el personal de patio siempre captura, GPS confirma.
- Anomalías reformuladas son más accionables: cada tipo nuevo tiene una causa raíz clara.
- Trailers visitantes (~5%) ahora tienen flujo de primera clase, no excepción.
- Resuelve la tensión latente entre ADR-011 (Samsara genera) y ADR-014 (personal de patio es fuente).
- Reducción significativa de eventos automáticos en `MovementEvent` (~80%), simplifica histórico y particionamiento (ADR-007 sigue vigente, con menos presión).

**Negativas:**
- **Reescritura de Sprint 15 al ~60-70%:** la lógica del worker cambia sustancialmente.
- **Reescritura parcial de Sprint 17:** anomalías GPS cambian semántica.
- **Throughput esperado de Samsara baja:** menos webhooks procesados. Las pruebas de carga deben recalibrarse.
- **Latencia de detección de salidas fantasma:** ahora dependen del polling defensivo (ADR-011, sección 3) o de que el personal de patio NO capture la salida y eventualmente se note. Aceptable para el cliente actual.

### References

- **Sprints donde se aplica:** 14 (webhook — sin cambio estructural), 14.5 (sync — sin cambio), 15 (worker — reescritura 60-70%), 16 (polling — simplificado), 17 (anomalías — reformuladas), 22 nuevo (rondín de confirmación).
- **ADRs relacionados:** ADR-011 (superseded por este), ADR-014 (amended — personal de patio como fuente formaliza con este ADR), ADR-018 (severidad Low default sigue vigente para anomalías informativas).
- **Validación origen:** [cobertura-yms-actual.md](../04-validaciones/cobertura-yms-actual.md) + decisión del cliente del 13 mayo 2026.

---

<a id="adr-040"></a>
## ADR-040 — ShipmentDocument (hoja de salida) con QR como entrada primaria de captura

**Status:** Accepted (13 de mayo de 2026). Nuevo.

### Context

El YMS actual del cliente captura ~20 campos al registrar la entrada de un trailer en patio. El cliente mismo identificó en su mapeo ([MAPEO-YMS-ACTUAL.txt](../YMS-ACTUAL/MAPEO-YMS-ACTUAL.txt)) que existe una "carta de instrucciones / hoja de salida" — documento físico que acompaña al transportista — que contiene "el 90% de la información" y probablemente lleva un QR escaneable.

Hoy el personal de patio escribe esos 20 campos a mano. El cliente identifica esto como un Quick Win: "facilitar la obtención de datos mediante QR de carta de instrucciones / hoja de salida".

El gap G5 del reporte de cobertura confirma que la propuesta original NO modela este documento. Sin entidad documental escaneable, el flujo de entrada sigue siendo escribir ~20 campos manualmente — desaprovechando el QR que el cliente ya tiene en sus hojas de salida.

**Fuerzas en juego:**
- **Quick Win operativo:** reducir captura de 20 campos a "escanear QR + confirmar" baja el tiempo del personal de patio en garita de ~3 min a ~30 segundos.
- **TMS limitado:** el TMS del cliente "no tiene integraciones disponibles" ([propuesta-maestra.md](../01-tecnico/propuesta-maestra.md)). El QR de la hoja de salida es el canal de integración de facto.
- **Compliance:** sellos, folio, carrier — son datos que importan para auditoría aduanal y trazabilidad. Si dependen de captura manual abierta, se pierden.
- **Trailers visitantes (~5%):** no traen GPS pero SÍ traen hoja de salida con QR. Este documento es la única fuente de identificación estructurada para ellos.

### Decision

**Crear entidad `ShipmentDocument` como contenedor de la "carta de instrucciones / hoja de salida". El personal de patio escanea su QR como primer paso del registro de entrada/salida. Captura manual queda como fallback.**

Modelo:

```csharp
public class ShipmentDocument : AuditableEntity
{
    public string Folio { get; private set; }              // único por instancia
    public string QrCode { get; private set; }             // token raw o firmado
    public DateTime IssuedAt { get; private set; }
    public string? DeclaredOrigin { get; private set; }
    public string? DeclaredDestination { get; private set; }
    public Guid? CarrierId { get; private set; }           // FK Carrier
    public Guid? LineId { get; private set; }              // FK Line (HG/CH/RL/LD)
    public string? BoxNumber { get; private set; }
    public Guid? TripTypeId { get; private set; }          // FK TripType
    public Guid? ContentTypeId { get; private set; }       // FK ContentType
    public string? DriverName { get; private set; }
    public string? DriverLicense { get; private set; }
    public Guid? TrailerId { get; private set; }
    public Guid? MovementEventId { get; private set; }
}

public class TrailerSeal : AuditableEntity
{
    public Guid TrailerId { get; private set; }
    public int Position { get; private set; }              // 1, 2, 3
    public string Number { get; private set; }
    public Guid? AppliedInDocumentId { get; private set; }
    public DateTime AppliedAt { get; private set; }
    public DateTime? RemovedAt { get; private set; }
    public Guid? RemovalPhotoId { get; private set; }
}
```

Flujo en Sprint 11/11.5:

1. **Variante 1 — QR escaneado (preferida, ~80% de casos):**
   - Personal de patio abre appMóvil → "Registrar entrada" → escanea QR del documento físico.
   - Sistema resuelve `ShipmentDocument` (alta o lookup) y pre-llena formulario.
   - Personal de patio confirma o ajusta campos visibles.
   - Sistema crea `MovementEvent.EntryRegistered` con `Source = ManualEntry` y `ShipmentDocumentId` enlazado.
2. **Variante 2 — Manual con campos mínimos (fallback, ~20% de casos):**
   - Documento dañado, sin QR, o trailer interno sin documento.
   - Personal de patio captura solo campos críticos: Folio (opcional), Carrier (catálogo), Línea (catálogo), Número de caja, Sellos (si aplica), Conductor (opcional).
   - Resto de campos se omiten o se completan después.
3. **Sellos:** capturados en la misma pantalla al registrar la entrada. Verificados al registrar la salida (Sprint 12) — si no coinciden, anomalía `SealMismatch` (High).

### Consequences

**Positivas:**
- Captura en entrada reducida de ~20 campos a "scan + confirmar" (~80% del caso).
- Catálogos cerrados (Carrier, Line, TripType, ContentType, Origin/Destination) en lugar de texto libre — resuelve gaps G2/G3/G6/G7/G8/G9.
- Sellos como entidad de primera clase con auditoría — resuelve gap G4 (compliance aduanal).
- Folio escaneable resuelve gap G5.
- Trailers visitantes capturados igual que propios (mismo flujo).
- Verificación de sellos al salir (Sprint 12) detecta tampering.

**Negativas:**
- **Nueva entidad agregada al modelo:** requiere CRUD, repositorio, validaciones.
- **Dependencia del TMS para generar QR:** si el TMS del cliente no emite QR todavía, el flujo principal degrada a Variante 2. Mitigado: la captura manual de Folio sigue funcionando.
- **Mantener catálogos:** 5 catálogos nuevos (Carrier, Line, TripType, ContentType, Origin/Destination) requieren admin UI para mantenerlos. Sprint 5 absorbe esto.

### References

- **Sprints donde se aplica:** 2 (entidad), 5 (catálogos), 11 (QR scanner amplía decoder para `DOC:...`), 11.5 (formulario pre-llenado), 12 (verificación de sellos al salir).
- **ADRs relacionados:** ADR-038 (zona como unidad), ADR-039 (personal de patio como fuente), ADR-008 (multi-yard — `ShipmentDocument` es per-yard).
- **Validación origen:** [cobertura-yms-actual.md](../04-validaciones/cobertura-yms-actual.md) gaps G4, G5, G7, G8, G9, G2, G3, G6 + decisión del cliente del 13 mayo 2026.

---

<a id="adr-041"></a>
## ADR-041 — Inspección rápida 360° con 4 fotos obligatorias al entrar y salir

**Status:** Accepted (13 de mayo de 2026). Nuevo.

### Context

El YMS actual del cliente tiene los campos `bool dañado` + `descripción de daño` pero "sin herramienta funcional" — un par de campos en BD que el personal de patio puede o no llenar. El cliente identificó esto como **Quick Win #2**: *"facilitar sistema de inspección sencillo"*.

La propuesta original cubrió la captura de daños con tres mecanismos puntuales:
1. Reporte de incidente al recibir (incidentes.md Caso B).
2. Razón `TrailerDamaged` al registrar salida (registro-salida.md).
3. Reporte manual de anomalía durante la estadía (anomalias.md).

Los tres dependen de que **el personal de patio detecte y decida reportar**. Si no inspecciona el trailer al entrar y un daño aparece después, el patio queda expuesto a que se le atribuya el daño. Esto es exactamente la limitación que el Quick Win #2 buscaba resolver.

> **Nota terminológica:** la **inspección la realiza el personal de patio** (rol técnico `Operator` en el sistema), no el conductor del tractor. El conductor solo entrega el documento físico y se retira. La aclaración es importante porque en la operación del cliente la palabra "operador" se reserva para referirse al chofer/conductor del tractor; el personal que opera el sistema YMS se denomina "personal de patio", "patiero" o "yardista".

**Fuerzas en juego:**
- **Compliance + disputas legales:** sin evidencia visual al ingreso/egreso, las disputas con transportistas y aseguradoras se resuelven por testimonio (frágil).
- **Fricción operativa:** un checklist formal de 6-8 zonas con foto por zona agrega 1-2 minutos por trailer — significativo cuando hay decenas de arribos por hora.
- **Cultura del personal de patio:** el cliente actual no inspecciona disciplinadamente porque no hay proceso obligatorio. Imponer un proceso muy pesado puede generar workarounds.
- **Industria comparable:** las arrendadoras de autos (Hertz, Avis) usan exactamente este patrón — 4 fotos rápidas (frente, atrás, lados) al entregar y al recibir el vehículo.

### Decision

**Cuatro fotos obligatorias (frente, atrás, lateral izquierdo, lateral derecho) al registrar entrada y al registrar salida del trailer.** Sin checklist formal por zonas; la evidencia visual completa permite analizar daños retrospectivamente si aparece reclamación.

Mecánica:

1. **Al registrar entrada** (después del QR de hoja de salida o captura manual, antes de confirmar zona):
   - Pantalla "Inspección rápida 360°" con 4 placeholders (frente, atrás, izquierda, derecha).
   - El personal de patio toma cada foto desde la app móvil.
   - Las 4 fotos son obligatorias para confirmar el registro.
   - Si durante la inspección se detecta un daño, agrega fotos adicionales con categoría `DamageDetail` y crea anomalía `ManualReport` con razón "Daño detectado al ingreso".

2. **Al registrar salida** (después de capturar sellos, antes de confirmar):
   - Misma pantalla con 4 placeholders.
   - Las 4 fotos son obligatorias.
   - Sistema NO compara automáticamente entrada vs salida (eso requeriría visión computacional, fuera de alcance MVP). El YardManager las consulta lado a lado si aparece reclamación.

3. **Configuración:** obligatoriedad por yard vía Settings (`inspection.requirePhotosOnEntry = true`, `inspection.requirePhotosOnExit = true`). Por default ambas en `true`.

4. **Excepciones operativas:**
   - **Visitantes con apuro extremo:** si el personal de patio documenta razón "EmergencyOperation" puede saltarse la inspección. Genera anomalía `InspectionSkipped` (Medium) que el YardManager debe revisar.
   - **Modo offline:** las fotos se acumulan en outbox local y se sincronizan al recuperar red.

### Consequences

**Positivas:**
- **Evidencia visual completa** del estado del trailer al ingreso y egreso — base sólida ante disputas legales y reclamaciones a aseguradoras.
- **Bajo overhead operativo:** ~30 segundos adicionales por trailer (4 fotos rápidas, no checklist).
- **Captura de daños latentes:** un daño que el personal de patio no notó verbalmente queda en la foto y puede detectarse después.
- **Patrón conocido:** el personal de patio reconoce este modelo por arrendadoras de autos.
- **Compliance LFPDPPP:** las fotos de daños caen bajo `retention.photos.damage.days = 1825` (5 años).
- **Resuelve Quick Win #2 del cliente** sin imponer fricción de un checklist formal.

**Negativas:**
- **No detecta activamente:** el personal de patio puede tomar las 4 fotos sin examinar el trailer. La obligatoriedad cubre la evidencia, no la inspección consciente.
- **Storage adicional:** 8 fotos por trailer (4 entrada + 4 salida) × densidad operativa. Con thumbnails de 256x256 + originales comprimidos, estimado ~2-4 MB por trailer. Para 50 trailers/día = ~100-200 MB/día = ~36-72 GB/año por yard. Aceptable.
- **Sin visión computacional:** la comparación entrada vs salida requiere revisión humana del YardManager. Un futuro upgrade post-MVP podría agregar diff visual asistido.
- **Excepción `EmergencyOperation`** puede ser abusada si no se audita. Mitigación: anomalía `InspectionSkipped` siempre visible al manager.

### Modelo de datos

Agregar a `Photo`:

```csharp
public enum PhotoCategory
{
    InspectionFront,        // foto de inspección 360° — frente
    InspectionBack,         // foto de inspección 360° — atrás
    InspectionLeft,         // foto de inspección 360° — lateral izquierdo
    InspectionRight,        // foto de inspección 360° — lateral derecho
    DamageDetail,           // foto adicional de un daño específico
    SealEvidence,           // foto de un sello
    IncidentEvidence,       // foto de un incidente físico
    AnomalyEvidence,        // foto adjunta a un reporte de anomalía
    Other
}

public class Photo : AuditableEntity
{
    public Guid? AssignmentId { get; private set; }      // FK opcional al Assignment de entrada/salida
    public Guid? MovementEventId { get; private set; }   // FK al evento (EntryRegistered o ExitRegistered)
    public Guid? AnomalyId { get; private set; }         // FK opcional si se asocia a una anomalía
    public PhotoCategory Category { get; private set; }
    public string FilePath { get; private set; } = null!;
    public string? Description { get; private set; }
    // ...
}
```

Constraint: por cada `MovementEvent` de tipo `EntryRegistered` o `ExitRegistered` debe haber **exactamente 4 fotos** con categoría `InspectionFront/Back/Left/Right`, salvo que la razón sea `EmergencyOperation` (registrado como `InspectionSkipped` en `Assignment.SkippedInspectionReason`).

Nuevo tipo de anomalía: `InspectionSkipped` (Medium) — generada cuando el personal de patio omite la inspección con razón documentada.

### Sprints afectados

- **Sprint 2:** modelo `Photo` extendido con `PhotoCategory` enum.
- **Sprint 11.5:** UI de captura de 4 fotos en `registro-entrada.md` (móvil + caseta).
- **Sprint 12:** UI de captura de 4 fotos en `registro-salida.md`.
- **Sprint 17:** detector de `InspectionSkipped` (timer / razón documentada).
- **Sprint 33.5:** Settings `inspection.requirePhotosOnEntry/OnExit` configurables.

### References

- **ADRs relacionados:** ADR-040 (ShipmentDocument con QR — la inspección viene después), ADR-034 (retención de fotos de daños 5 años), ADR-039 (personal de patio como fuente de verdad).
- **Workflows actualizados:** `registro-entrada.md`, `registro-salida.md`, `anomalias.md`.
- **Validación origen:** Quick Win #2 del cliente (`MAPEO-YMS-ACTUAL.txt`) + decisión del 13 mayo 2026.

---

## Tabla resumen de los 37 ADRs

| ADR | Decisión | Status | Sprint origen |
|---|---|---|---|
| ADR-001 | Patrón Result + Errores tipados | Accepted | 2.5 |
| ADR-002 | CQRS con MediatR + Pipeline Behaviors | Accepted | 2.5 |
| ADR-003 | Idempotencia con `X-Idempotency-Key` | Accepted | 2.5 |
| ADR-004 | Eventos de dominio + interceptor transaccional | Accepted | 2.5 |
| ADR-005 | Concurrencia optimista con `RowVersion` | Accepted | 2 |
| ADR-007 | Particionamiento mensual de `MovementEvent` | Accepted | 14 |
| ADR-008 | Multi-yard con `CurrentYardId` nullable | Accepted | 4 |
| ADR-009 | NgRx Signal Store | Accepted | 6 |
| ADR-010 | Smart/Dumb components | Accepted | 6 |
| ADR-011 | Pipeline Samsara: webhook+worker+polling | Accepted | 14, 14.5 |
| ADR-012 | Outbox transaccional para webhooks | Accepted | 30 |
| ADR-013 | Anti-duplicación de anomalías 2 capas | Accepted | 17 |
| ADR-014 | Geofencing: GPS identifica zona | Accepted | 15 |
| ADR-015 | JWT + refresh con detección reuse | Accepted | 6 |
| ADR-016 | Confirmación destructiva GitHub-style | Accepted | 16, 18.5 |
| ADR-017 | Modo Caseta sin quinto rol formal | Accepted | 11.5 |
| ADR-018 | Severidad `Low` default GPS adyacentes | Accepted | 17 |
| ADR-019 | Cache 30s dashboard + push SignalR | Accepted | 19 |
| ADR-020 | Quick-search separado de paginated | Accepted | 21 |
| ADR-024 | Dexie.js + IndexedDB con 4 stores | Accepted | 27 |
| ADR-025 | Conflict resolution manual con asistencia | Accepted | 29 |
| ADR-026 | HMAC con secret rotation grace 24h | Accepted | 30 |
| ADR-027 | Auth con secreto compartido B2B | Accepted | 31 |
| **ADR-028** | **Política password NIST SP 800-63B** | **Accepted** | **33** |
| **ADR-029** | **Cache settings TTL 5min + invalidación por evento** | **Accepted** | **33.5** |
| **ADR-030** | **OpenTelemetry + Prometheus + Grafana + Loki + Tempo** | **Accepted** | **35** |
| **ADR-031** | **Performance budget bloqueante en CI** | **Accepted** | **34** |
| **ADR-032** | **DR strategy: RTO 4h, RPO 15min, Full+Diff+TLog COPY_ONLY** | **Accepted** | **36** |
| **ADR-033** | **Master key encryption: cascada DPAPI > HSM > env var** | **Accepted** | **36** |
| **ADR-034** | **Política de retención determinada por cliente** | **Accepted** | **36** |
| **ADR-035** | **`data-testid` para selectores E2E** | **Accepted** | **37** |
| **ADR-036** | **Shadow Mode 2 semanas con cutover gradual** | **Accepted** | **39** |
| **ADR-037** | **Política de rollback con ventana 30 días** | **Accepted** | **39** |
| **ADR-038** | **Zona como unidad operativa mínima, Zone eliminado** | **Accepted** | **2, 7, 10, 11, 23/24 nuevos** |
| **ADR-039** | **GPS como mecanismo de confirmación, no fuente de verdad** | **Accepted** (supersedes ADR-011) | **15, 17, 22 nuevo** |
| **ADR-040** | **ShipmentDocument con QR como entrada primaria** | **Accepted** | **2, 5, 11, 11.5, 12** |
| **ADR-041** | **Inspección rápida 360° con 4 fotos obligatorias** | **Accepted** | **2, 11.5, 12, 17, 33.5** |

> **Nota sobre Status enmendados (2026-05-13):**
> - ADR-011: Superseded por ADR-039 (pipeline cambia semántica).
> - ADR-014: Amended por ADR-038 y ADR-039.

## Distribución de ADRs por categoría

| Categoría | ADRs | Total |
|---|---|---|
| **Backend & Domain Modeling** | 001, 002, 003, 004, 005, 007, 008, 020 | 8 |
| **Frontend & UX** | 009, 010, 016, 035 | 4 |
| **Integrations & GPS** | 011, 012, 013, 014, 018, 026, 027 | 7 |
| **Auth & Security** | 015, 017, 028, 033 | 4 |
| **Caching & Performance** | 019, 029, 031 | 3 |
| **Data & Storage** | 024, 034 | 2 |
| **Conflict Resolution** | 025 | 1 |
| **Observability** | 030 | 1 |
| **DR & Operations** | 032, 036, 037 | 3 |
| **Depuración de alcance (mayo 2026)** | 038, 039, 040 | 3 |

## Aspectos NO decididos (deuda de diseño cerrada en este turno)

Antes de Fase 4, había 3 áreas marcadas como "ADR pendiente":

1. ~~**Editor visual del layout (Sprints 23-26):** ADR pendiente~~ → **OBSOLETO** (Sprints 23-26 eliminados por ADR-038; Editor de Zonas vive en Sprints 23-24 nuevos sin requerir ADR adicional).
2. ~~**Outbox local PWA (Sprint 27-29):** ADR pendiente~~ → **CERRADA con ADR-024, ADR-025.**
3. ~~**Integraciones específicas TMS/WMS (Sprint 30-31):** ADR por integración~~ → **CERRADA parcialmente con ADR-026, ADR-027.**

Tras Fase 4, las áreas previamente marcadas como deuda **TODAS están cerradas**:

4. ~~**Master key encryption** (deuda desde Sprint 30 día 5)~~ → **CERRADA con ADR-033.**
5. ~~**Política de retención** (impacto post-validación operativa)~~ → **CERRADA con ADR-034.**
6. ~~**Estrategia de DR detallada**~~ → **CERRADA con ADR-032.**
7. ~~**Stack de observabilidad**~~ → **CERRADA con ADR-030.**
8. ~~**Performance budgets bloqueantes vs informativos**~~ → **CERRADA con ADR-031.**
9. ~~**Estrategia de Go-Live (big-bang vs gradual)**~~ → **CERRADA con ADR-036.**
10. ~~**Política de rollback post-Go-Live**~~ → **CERRADA con ADR-037.**

## Aspectos NO decididos (nueva deuda — para post-MVP)

Identificar explícitamente lo que NO se ha decidido aún ayuda a futuras conversaciones:

1. **Estrategia de archivado de `MovementEvent` >2 años activado:** ADR-007 menciona switch IN/OUT, ADR-034 setea retention. Falta decisión de DESTINO del archive (otro DB? S3 equivalente? cintas?).
2. **Identity provider externo (OAuth2/OIDC) para usuarios humanos:** ADR-015 lo deja para evaluar post-MVP. Distinto del ADR-027 (B2B).
3. **Threshold configurable por yard de severidad GPS:** ADR-018 lo deja para post-MVP tras calibración con data real.
4. **Hot reload de configuración** (alternativa al `RequiresRestart` workflow del ADR-029): post-MVP.
5. **Migration path a OAuth2 para integraciones inbound** (extensión de ADR-027): si cliente futuro requiere.
6. **Estrategia de scopes granulares para integraciones:** ADR-027 da acceso completo. Si requeridos: extender o re-arquitectura.
7. **Multi-tenant** (Hg → otros clientes): arquitectura actual asume single tenant. Multi-tenant requiere repensar Yards, Users, Settings, etc.
8. **Mobile app nativa** (iOS + Android): actualmente PWA. Decisión post-MVP basada en feedback del personal de patio.
9. **Machine learning para predicción de anomalías:** post-MVP, requiere data histórica de 6+ meses.
10. **Always On Availability Groups o Log Shipping:** ADR-032 implementa Cold standby. Post-MVP si RTO 4h se vuelve insuficiente.

## Convenciones de evolución de este documento

- **Nuevos ADRs:** se agregan al final con número siguiente.
- **ADRs deprecated:** se marcan como `Deprecated` con razón. NO se eliminan.
- **ADRs superseded:** marcados como `Superseded by ADR-XXX`. El nuevo ADR cita el viejo.
- **Cambios menores a ADRs vigentes:** se editan en sitio con nota "Updated YYYY-MM-DD: ...".
- **Cambios mayores:** se crea un nuevo ADR que supersede el viejo.

## Lecciones aprendidas del proceso de ADRs en este proyecto

A lo largo de 46 sprints + 37 ADRs:

1. **ADRs marcados explícitamente durante sprints, consolidados al cierre de cada fase.** Fluye natural sin interrumpir desarrollo.
2. **Validación cruzada con técnico maestro descubre inconsistencias temprano** (12 hallazgos en validación cruzada — Fase 2).
3. **Validación inter-bloque cada 5 sprints estabiliza el sistema:** evita acumulación de deuda. Cadencia descendente (peak 2.6 → low 0.17 hallazgos/sprint) valida el método.
4. **Reglas emergentes (8 acumuladas) cubren patrones recurrentes:** entidades antes de uso, tipos compartidos en Sprint 2.5, JsonPolymorphic en discriminated unions, etc.
5. **Distinguir entre "decisión arquitectónica" y "detalle de implementación":** ADRs solo para lo primero. ~37 ADRs en proyecto de 46 sprints es proporción saludable (no over-documenting).

---

*Documento de Architecture Decision Records — versión 4.0 (13 de mayo de 2026).*
*Versión 1.0: ADRs 001-020 (Fases 1-2).*
*Versión 2.0: ADRs 021-027 agregados al cierre de Fase 3.*
*Versión 3.0: ADRs 028-037 agregados al cierre de Fase 4 — proyecto YMS MVP completado.*
*Versión 4.0: ADRs 038-040 agregados tras 8ª validación inter-bloque (cobertura YMS actual) — depuración de alcance.*
*Generado tras 8 validaciones inter-bloque + validación cruzada con documento técnico maestro.*
