# YMS — Yard Management System
## Documentación del proyecto MVP

> **Cliente:** Hg Transportaciones — patio Dulces Nombres (Apodaca, NL).
> **Stack:** .NET 9 + Angular 18+ + SQL Server 2022 + Samsara GPS.
> **Estado:** propuesta depurada (mayo 2026). 36 ADRs vigentes alineados con el alcance acotado por el cliente (zona como unidad operativa mínima, GPS como confirmación, QR de hoja de salida como entrada primaria, multi-patio nativo).

---

## ¿Cómo navegar esta documentación?

La documentación está organizada en **3 niveles** de profundidad. Si llegas nuevo, empieza arriba.

### 📘 [00-vision-general/](./00-vision-general/) — *¿Qué es el sistema?*

**Audiencia:** cliente, stakeholders, equipo nuevo.
**Propósito:** entender qué hace el sistema sin entrar en detalles técnicos.

| Archivo | Pregunta que responde |
|---|---|
| [`funcionalidad.md`](./00-vision-general/funcionalidad.md) | ¿Qué hace el sistema en general? |
| [`glosario.md`](./00-vision-general/glosario.md) | ¿Qué significa este término o entidad? |
| [`roles-permisos.md`](./00-vision-general/roles-permisos.md) | ¿Quién puede hacer qué en el sistema? |

---

### 📐 [01-tecnico/](./01-tecnico/) — *¿Cómo está diseñado?*

**Audiencia:** arquitecto, tech lead, desarrolladores senior.
**Propósito:** la **fuente de verdad** técnica del sistema. Decisiones, modelos, queries, integraciones.

| Archivo | Pregunta que responde |
|---|---|
| [`propuesta-maestra.md`](./01-tecnico/propuesta-maestra.md) | ¿Cómo está implementado X técnicamente? (~15,500 líneas) |
| [`architecture-decision-records.md`](./01-tecnico/architecture-decision-records.md) | ¿Por qué se decidió hacer X de esta forma? (36 ADRs) |

> **Conflicto de fuentes:** si una sección de `propuesta-maestra.md` contradice un ADR, prevalece el ADR. El esquema canónico vigente del modelo de datos vive en §8.0 del documento técnico.

---

### 👷 [03-workflows-operativos/](./03-workflows-operativos/) — *¿Cómo se usa?*

**Audiencia:** usuarios finales, capacitación, validación con cliente.
**Propósito:** entender el **comportamiento del sistema desde la perspectiva del usuario**, no de la implementación.

| Archivo | Operación |
|---|---|
| [`registro-entrada.md`](./03-workflows-operativos/registro-entrada.md) | Registrar entrada de un trailer (QR de hoja de salida o captura manual) |
| [`registro-salida.md`](./03-workflows-operativos/registro-salida.md) | Registrar salida con verificación de sellos |
| [`rondin.md`](./03-workflows-operativos/rondin.md) | El personal de patio confirma/corrige zonas e inventaría físicamente |
| [`anomalias.md`](./03-workflows-operativos/anomalias.md) | Cómo se detectan y resuelven anomalías (10 tipos) |
| [`editor-layout.md`](./03-workflows-operativos/editor-layout.md) | Cómo el YardManager modifica el diseño de zonas |
| [`modo-caseta.md`](./03-workflows-operativos/modo-caseta.md) | Cómo opera el personal de caseta |
| [`visitantes.md`](./03-workflows-operativos/visitantes.md) | Detalle del flujo de trailers visitantes (subsección de `registro-entrada.md`) |
| [`incidentes.md`](./03-workflows-operativos/incidentes.md) | Cómo se manejan incidentes físicos en el patio |

---

### 📎 [YMS-ACTUAL/](./YMS-ACTUAL/) — *Sistema productivo del cliente*

| Archivo | Propósito |
|---|---|
| [`MAPEO-YMS-ACTUAL.txt`](./YMS-ACTUAL/MAPEO-YMS-ACTUAL.txt) | Inventario de pantallas/campos/roles del sistema que opera hoy el cliente, utilizado como insumo para auditar la cobertura de la propuesta. |

---

## ¿Qué documento consultar para cada pregunta?

| Pregunta | Documento principal |
|---|---|
| ¿Qué hace el sistema en general? | [`00-vision-general/funcionalidad.md`](./00-vision-general/funcionalidad.md) |
| ¿Cómo está implementado X técnicamente? | [`01-tecnico/propuesta-maestra.md`](./01-tecnico/propuesta-maestra.md) |
| ¿Cuál es el esquema vigente del modelo de datos? | [`01-tecnico/propuesta-maestra.md`](./01-tecnico/propuesta-maestra.md) §8.0 |
| ¿Por qué se decidió hacer X de esta forma? | [`01-tecnico/architecture-decision-records.md`](./01-tecnico/architecture-decision-records.md) |
| ¿Qué significa este término o entidad? | [`00-vision-general/glosario.md`](./00-vision-general/glosario.md) |
| ¿Quién puede hacer qué en el sistema? | [`00-vision-general/roles-permisos.md`](./00-vision-general/roles-permisos.md) |
| ¿Cómo opera el personal de patio en el día a día? | [`registro-entrada.md`](./03-workflows-operativos/registro-entrada.md) + [`registro-salida.md`](./03-workflows-operativos/registro-salida.md) + [`rondin.md`](./03-workflows-operativos/rondin.md) |
| ¿Cómo se manejan situaciones excepcionales? | [`anomalias.md`](./03-workflows-operativos/anomalias.md) + [`incidentes.md`](./03-workflows-operativos/incidentes.md) |
| ¿Qué hace el YMS productivo del cliente hoy? | [`YMS-ACTUAL/MAPEO-YMS-ACTUAL.txt`](./YMS-ACTUAL/MAPEO-YMS-ACTUAL.txt) |

---

## Pilares funcionales del sistema

1. **Digital twin del patio por zonas** (sin sub-posiciones — ADR-038).
2. **Captura primaria por el personal de patio** vía QR de hoja de salida o manual con campos mínimos (ADR-040).
3. **GPS Samsara como mecanismo de confirmación**, no como motor de eventos (ADR-039).
4. **Rondín del personal de patio** para validar/corregir las zonas que el GPS sugiere.
5. **Multi-yard nativo** con permisos por yard (ADR-008).
6. **Operación offline tolerante** (PWA + outbox local).
7. **Catálogos cerrados** (Carrier, Line, TripType, ContentType, Origin, Destination) sustituyen campos abiertos del sistema actual.
8. **Sellos como entidad de primera clase** (`TrailerSeal`) para compliance aduanal.

---

## Métricas del proyecto

| Métrica | Valor |
|---|---|
| Archivos en `yms-docs/` | 15 |
| Líneas totales de documentación | ~21,700 |
| Tamaño total | ~1.5 MB |
| ADRs vigentes en formato Nygard | **36** |
| Workflows operativos documentados | 8 |
| Cobertura del YMS productivo | **~92%** (verificada y depurada) |

---

## Convenciones del proyecto

- **Política rectora:** priorizar SIEMPRE "lo correcto" sobre esfuerzo o tiempo. Nivel enterprise.
- **El personal de patio es la fuente de verdad** de entrada/salida (ADR-039). GPS confirma a posteriori.
- **Zona como unidad operativa mínima** (ADR-038). Sin slots ni sub-posiciones.
- **Result pattern obligatorio** (ADR-001) — sin throws de errores de negocio.
- **CQRS via MediatR** (ADR-002).
- **Multi-yard nativo desde Sprint 1** (ADR-008).
- **Naming inglés en código**, UI en idioma del usuario.
- **Eventos del dominio como records** `IDomainEvent`.
- **Discriminated unions con `[JsonPolymorphic]`** + `[JsonDerivedType]`.
- **`data-testid` obligatorio** en componentes interactivos (ADR-035).
- **Deployment-per-customer** (cada cliente en instancia separada — sin multi-tenancy).

---

*Última actualización: 13 de mayo de 2026.*
*Propuesta YMS depurada tras 8ª validación inter-bloque (cobertura YMS actual) e integración de los ADRs 038-040 que reorientan el sistema a zona como unidad mínima, GPS como confirmación y ShipmentDocument con QR como entrada primaria.*
