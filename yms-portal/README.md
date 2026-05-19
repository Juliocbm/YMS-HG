# YMS Portal

Portal de presentación al cliente — **Yard Management System (YMS)** para H&G Transportaciones / patio Dulces Nombres JCBM.

Sitio estático construido con [Astro](https://astro.build) + [Starlight](https://starlight.astro.build/) que organiza la propuesta en un recorrido tipo *stepper* de 5 pasos:

1. **Contexto** — situación actual del patio y pain points.
2. **Visión** — qué hace el sistema (8 pilares + antes/después).
3. **Operación** — roles, permisos y los 8 workflows.
4. **Técnico** — stack, ADRs e integraciones.
5. **Entrega** — alcance MVP, roadmap y próximos pasos.

## Relación con `yms-docs/`

Este portal **NO modifica** los archivos de `../yms-docs/`, que permanece como fuente de verdad técnica del equipo. El portal sólo:

- **Copia** archivos reutilizables (glosario, los 8 workflows) añadiendo frontmatter de Starlight.
- **Resume** documentos largos (propuesta-maestra, ADRs) — los originales quedan como descarga en anexos.
- **Agrega capas visuales** nuevas que no existen en `yms-docs/`: landing tipo stepper, cards de pilares, tabla antes/después, matriz de roles, diagramas Mermaid.

## Scripts

```bash
npm install      # Instalar dependencias (primera vez)
npm run dev      # Servidor local en http://localhost:4321
npm run build    # Compila el sitio estático en ./dist
npm run preview  # Sirve ./dist localmente para verificar el build
```

## Despliegue

El build es estático (`./dist`) y se puede servir desde cualquier hosting:

- **Vercel / Netlify** — `git push` y queda online.
- **GitHub Pages** — desde el directorio `dist/`.
- **Servidor del cliente** — cualquier servidor web sirve los archivos.
- **Local en la junta** — `npm run preview` o abrir `dist/index.html` directamente.

## Estructura

```
yms-portal/
├── astro.config.mjs           # Configuración + sidebar tipo stepper
├── src/
│   ├── assets/                # Logos
│   ├── styles/custom.css      # Paleta + estilos para tablas comparativas
│   ├── content.config.ts      # Colecciones Starlight
│   └── content/docs/
│       ├── index.mdx          # Landing con stepper
│       ├── 1-contexto/
│       ├── 2-vision/
│       ├── 3-operacion/
│       │   └── workflows/     # 8 workflows copiados de yms-docs
│       ├── 4-tecnico/
│       ├── 5-entrega/
│       └── anexos/            # Glosario + descargas de docs largos
└── public/
    └── favicon.svg
```

## Estado del proyecto

Construido siguiendo el plan en `~/.claude/plans/tengo-documentacion-funcional-propuesta-inherited-lantern.md`.

- **Día 1** ✅ Setup base, estructura, sidebar stepper, copia de workflows y glosario.
- **Día 2** ✅ Landing con stepper visual + sección Visión (8 pilares como cards + tabla antes/después).
- **Día 3** ✅ Sección Operación: 5 roles como CardGrid + 5 casos de uso con diagramas + 4 workflows con Mermaid.
- **Día 4** ✅ Sección Contexto (situación, pains, quick wins) + Técnico (stack, ADRs, integraciones, compliance) con tabs por audiencia.
- **Día 5** ✅ Sección Entrega (alcance MVP, roadmap con gantt, próximos pasos) + build de producción verificado.

**Métricas finales:**
- 28 páginas HTML generadas
- ~2,900 palabras indexadas en búsqueda Pagefind
- 12 diagramas Mermaid (flowchart, sequence, state, gantt)
- 2 tablas comparativas estilizadas
- Tabs por audiencia en 9 páginas técnicas/operativas

## Opciones de deploy

### Local en la junta (más simple)

```bash
npm run build && npm run preview
```

Abre `http://localhost:4321` durante la presentación. Cero exposición pública, funciona sin internet.

### Vercel (recomendado para link compartible)

```bash
npm install -g vercel
vercel
```

Resulta en `yms-jcbm.vercel.app`. Activar password protection si la cuenta Pro lo permite.

### Netlify

Arrastra la carpeta `dist/` a netlify.com/drop o conecta el repo.

### GitHub Pages

Publicar la carpeta `dist/` en una rama `gh-pages` o configurar GitHub Actions.

### Servidor del cliente

Copiar `dist/` a cualquier servidor web (IIS, Apache, nginx). El sitio es 100% estático.

## Mantenimiento post-presentación

Si el cliente solicita cambios en el contenido:

1. **Si es un detalle de la documentación técnica fuente:** editar en `../yms-docs/` primero. Luego re-copiar los archivos afectados al portal (los workflows operativos viven idénticos en ambos lugares).
2. **Si es solo de presentación visual (paleta, tablas, callouts):** editar directamente en `src/content/docs/` + `src/styles/custom.css`.
3. **Si es un cambio estructural (agregar página, mover sección):** actualizar `astro.config.mjs` sidebar + crear/mover el archivo.

Después de cualquier cambio: `npm run build` y re-desplegar.
