---
title: Situación actual del patio
description: Cómo opera hoy el patio Dulces Nombres y qué sistema de gestión utiliza.
sidebar:
  order: 1
---

## En una frase

> El cliente opera **hoy** un sistema YMS interno en al menos dos patios (Dulces Nombres y Saltillo) con captura manual de **~23 campos** por arribo, mayoritariamente texto libre, sin catálogos cerrados, sin integración GPS y sin trazabilidad confiable de movimientos internos.

---

## Componentes y dónde se usa

| Componente | Tecnología | Quién lo usa | Para qué |
|---|---|---|---|
| App móvil | PWA / nativa | Personal en puerta + personal de rondín | Captura de entrada/salida + inventario |
| App web | Web | Personal de oficina | Visor de tablas + ajustes puntuales |

### Pantallas del sistema actual

| Pantalla | App | Función |
|---|---|---|
| Pantalla de arribo | móvil | Captura de entradas y salidas de trailers |
| Inventario básico | móvil | Recorrido de rondín, ubicación de cada caja |
| Visor de entradas | web | Consulta tabular de entradas recientes |
| Visor de salidas | web | Consulta tabular de salidas recientes |
| Visor de inventario | web | Consulta tabular del inventario completo |

> El sistema ya se usa **multi-patio**: las tablas del visor muestran información de Dulces Nombres y Saltillo.

---

## Tres puntos de operación, un solo personal

| Posición | Herramienta | Responsabilidad |
|---|---|---|
| **Elemento en puerta** | app móvil | Ingresa la información (entradas y salidas). |
| **Elemento de rondín** | app móvil | Recorre el patio para mantener el inventario actualizado. |
| **Elemento en oficina** | app web | Ve la información completa y hace ajustes puntuales. |

:::note[Observación crítica del mapeo]
> "Usualmente son las mismas personas que rotan posición; todos hacen todo, en cierto momento."

Esto explica por qué el sistema actual **no separa roles formalmente** — la separación es por turno, no por persona. El YMS nuevo introduce roles explícitos *sin* obligar al cliente a cambiar quién hace qué.
:::

---

## El documento físico clave que hoy no se aprovecha

Existe una **"carta de instrucciones / hoja de salida"** que el transportista trae consigo. Contiene **~90% de la información** que el personal de patio captura manualmente. Tiene un **QR escaneable** que expondría esa información si fuera consumido por el sistema.

> **Hoy ese QR no se aprovecha:** el personal de patio transcribe a mano los datos del documento al formulario móvil.

Esto es el hallazgo más importante de la auditoría — y es uno de los **quick wins** que el propio cliente identificó. Ver [Quick wins](/1-contexto/quick-wins/).

---

## Continúa el recorrido

- [Pain points identificados →](/1-contexto/pain-points/)
- [Quick wins inmediatos →](/1-contexto/quick-wins/)
- Luego pasa a [Visión del YMS nuevo →](/2-vision/que-es-yms/)
