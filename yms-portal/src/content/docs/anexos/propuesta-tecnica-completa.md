---
title: Propuesta técnica completa
description: Documento maestro técnico (~15,500 líneas, 693 KB) con arquitectura, modelo de datos y queries.
sidebar:
  order: 20
---

Este anexo enlaza al **documento técnico maestro** del proyecto, fuente de verdad para implementación.

:::caution[Documento muy extenso — 693 KB / ~15,500 líneas]
Este documento no se incrusta en el portal de presentación. Está disponible como descarga directa:

[**Descargar `propuesta-maestra.md`**](../../../yms-docs/01-tecnico/propuesta-maestra.md) (693 KB, markdown)
:::

## ¿Qué contiene?

- Arquitectura completa de la solución (capas, módulos, dependencias).
- **§8.0 — Esquema canónico vigente del modelo de datos** (tablas, relaciones, índices).
- Diseño de cada subsistema: registro de entrada/salida, rondín, anomalías, layout, GPS, integraciones.
- Queries SQL representativas y patrones de acceso.
- Decisiones de seguridad, retención y compliance.

## Política de conflictos

> Si una sección de `propuesta-maestra.md` contradice un ADR, **prevalece el ADR**. El esquema canónico vigente del modelo de datos vive en §8.0 del documento técnico.

## Audiencia

Equipo de **desarrollo, arquitectura y tech leads** — tanto del proveedor como del cliente, en caso de que IT del cliente quiera validar a profundidad la propuesta.

Para directivos y operaciones, el contenido relevante de este documento está sintetizado en las secciones [Visión](/2-vision/que-es-yms/) y [Técnico](/4-tecnico/stack-y-arquitectura/).
