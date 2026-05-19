import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

export default defineConfig({
  site: 'https://yms-jcbm.example.com',
  integrations: [
    starlight({
      title: 'YMS — Propuesta JCBM',
      description:
        'Yard Management System para H&G Transportaciones — patio Dulces Nombres, Apodaca NL. Propuesta v1.5 (mayo 2026).',
      defaultLocale: 'root',
      locales: {
        root: { label: 'Español', lang: 'es' },
      },
      logo: {
        src: './src/assets/logo.svg',
        replacesTitle: false,
      },
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 3 },
      lastUpdated: true,
      pagination: true,
      customCss: ['./src/styles/custom.css'],
      sidebar: [
        {
          label: '1. Contexto (el porqué)',
          collapsed: false,
          items: [
            { label: 'Situación actual del patio', link: '/1-contexto/situacion-actual/' },
            { label: 'Pain points identificados', link: '/1-contexto/pain-points/' },
            { label: 'Quick wins inmediatos', link: '/1-contexto/quick-wins/' },
          ],
        },
        {
          label: '2. Visión (el qué)',
          collapsed: false,
          items: [
            { label: '¿Qué es el YMS?', link: '/2-vision/que-es-yms/' },
            { label: 'Los 8 pilares funcionales', link: '/2-vision/8-pilares/' },
            { label: 'Antes vs Después', link: '/2-vision/antes-vs-despues/' },
          ],
        },
        {
          label: '3. Operación (el cómo)',
          collapsed: false,
          items: [
            { label: 'Roles y permisos', link: '/3-operacion/roles-y-permisos/' },
            { label: 'Casos de uso del día a día', link: '/3-operacion/casos-de-uso/' },
            {
              label: 'Workflows operativos',
              collapsed: false,
              items: [
                { label: 'Registro de entrada', link: '/3-operacion/workflows/registro-entrada/' },
                { label: 'Registro de salida', link: '/3-operacion/workflows/registro-salida/' },
                { label: 'Rondín', link: '/3-operacion/workflows/rondin/' },
                { label: 'Anomalías', link: '/3-operacion/workflows/anomalias/' },
                { label: 'Modo caseta', link: '/3-operacion/workflows/modo-caseta/' },
                { label: 'Editor de layout', link: '/3-operacion/workflows/editor-layout/' },
                { label: 'Trailers visitantes', link: '/3-operacion/workflows/visitantes/' },
                { label: 'Incidentes físicos', link: '/3-operacion/workflows/incidentes/' },
              ],
            },
          ],
        },
        {
          label: '4. Técnico (para IT)',
          collapsed: false,
          items: [
            { label: 'Stack y arquitectura general', link: '/4-tecnico/stack-y-arquitectura/' },
            { label: 'Decisiones técnicas clave (ADRs)', link: '/4-tecnico/decisiones-clave/' },
            { label: 'Integraciones', link: '/4-tecnico/integraciones/' },
            { label: 'Seguridad y compliance', link: '/4-tecnico/seguridad-compliance/' },
          ],
        },
        {
          label: '5. Entrega (qué y cuándo)',
          collapsed: false,
          items: [
            { label: 'Alcance del MVP', link: '/5-entrega/alcance-mvp/' },
            { label: 'Roadmap por sprints', link: '/5-entrega/roadmap/' },
            { label: 'Próximos pasos', link: '/5-entrega/proximos-pasos/' },
          ],
        },
        {
          label: 'Anexos',
          collapsed: true,
          items: [
            { label: 'Glosario', link: '/anexos/glosario/' },
            { label: 'ADRs completos (36 decisiones)', link: '/anexos/adrs-completos/' },
            { label: 'Propuesta técnica completa', link: '/anexos/propuesta-tecnica-completa/' },
          ],
        },
      ],
    }),
  ],
});
