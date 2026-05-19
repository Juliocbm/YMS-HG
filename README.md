# YMS — Yard Management System (H&G Transportaciones / JCBM)

Sistema de gestión integral de patio para **H&G Transportaciones** — patio Dulces Nombres (Apodaca, NL). Reemplaza al YMS productivo actual con captura primaria por el personal de patio, GPS Samsara como mecanismo de confirmación, y multi-yard nativo.

> **Stack:** .NET 9 + Angular 18+ + SQL Server 2022 + Samsara GPS.
> **Estado:** propuesta v1.5 (mayo 2026) — 36 ADRs vigentes.

---

## Estructura del repositorio

```
.
├── yms-docs/         Documentación técnica fuente (source of truth del equipo)
│   ├── README.md                            Índice maestro
│   ├── 00-vision-general/                   Funcionalidad, glosario, roles
│   ├── 01-tecnico/                          Propuesta maestra + ADRs (36)
│   ├── 03-workflows-operativos/             8 workflows operativos
│   └── YMS-ACTUAL/                          Análisis del sistema productivo del cliente
│
└── yms-portal/       Portal de presentación al cliente (Astro + Starlight)
    ├── src/content/docs/                    Páginas del stepper
    ├── src/components/Mermaid.astro         Diagramas con modal a pantalla completa
    ├── src/styles/custom.css                Paleta + tablas comparativas
    ├── astro.config.mjs                     Sidebar tipo stepper
    └── README.md                            Instrucciones de build y deploy
```

## ¿Qué hay en cada carpeta?

### `yms-docs/`

Documentación técnica completa: ~21,700 líneas, 15 documentos markdown, **36 ADRs** en formato Nygard. Cubre arquitectura, modelo de datos, 8 workflows operativos, validación contra el sistema productivo del cliente y análisis de cobertura (~92%).

Audiencia: equipo de arquitectura, tech leads y desarrolladores.

### `yms-portal/`

Sitio estático tipo *stepper* construido con **Astro + Starlight** para presentar la propuesta al cliente. Organiza la documentación en 5 pasos (Contexto → Visión → Operación → Técnico → Entrega) más una sección de Anexos.

Audiencia: directivos del cliente, líder de operaciones de patio e IT del cliente.

```bash
cd yms-portal
npm install
npm run dev     # http://localhost:4321
npm run build   # genera ./dist (sitio estático)
```

Más detalles en [`yms-portal/README.md`](yms-portal/README.md).

---

## Pilares funcionales del sistema

1. **Digital twin del patio por zonas** (ADR-038).
2. **Captura primaria por el personal de patio** vía QR de hoja de salida (ADR-040).
3. **GPS Samsara como mecanismo de confirmación**, no como motor de eventos (ADR-039).
4. **Rondín del personal de patio** para validar/corregir zonas sugeridas por GPS.
5. **Multi-yard nativo** con permisos por yard (ADR-008).
6. **Operación offline tolerante** (PWA + outbox local).
7. **Catálogos cerrados** (Carrier, Line, TripType, ContentType, Origin, Destination).
8. **Sellos como entidad de primera clase** (`TrailerSeal`) para compliance aduanal.

---

## Política rectora del proyecto

- Priorizar **lo correcto** sobre esfuerzo o tiempo. Nivel enterprise.
- **El personal de patio es la fuente de verdad** de entrada/salida (ADR-039). GPS confirma a posteriori.
- **Zona como unidad operativa mínima** (ADR-038). Sin slots ni sub-posiciones.
- **Result pattern obligatorio** (ADR-001) — sin throws de errores de negocio.
- **Deployment-per-customer** (cada cliente en instancia separada — sin multi-tenancy).

---

*Cliente: H&G Transportaciones SA de CV · Patio Dulces Nombres (Apodaca, NL) · Versión 1.5 — mayo 2026.*
