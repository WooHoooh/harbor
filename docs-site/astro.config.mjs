// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

export default defineConfig({
  site: 'https://prsevend.github.io',
  base: '/harbor/docs',
  integrations: [
    starlight({
      title: 'Harbor Docs',
      description:
        'Documentation for Harbor, a local dashboard for AI coding agents. See running agents, token usage, models, connections and limits on one page.',
      logo: {
        dark: './src/assets/harbor-mark-dark.svg',
        light: './src/assets/harbor-mark-light.svg',
        alt: 'Harbor',
      },
      favicon: '/favicon.svg',
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/prsevend/harbor' }],
      editLink: {
        baseUrl: 'https://github.com/prsevend/harbor/edit/main/docs-site/',
      },
      customCss: ['./src/styles/harbor.css'],
      expressiveCode: {
        themes: ['vesper', 'min-light'],
        useStarlightUiThemeColors: true,
        styleOverrides: {
          borderRadius: '0.75rem',
          borderWidth: '1px',
          codePaddingBlock: '0.875rem',
          codePaddingInline: '1rem',
        },
      },
      head: [
        { tag: 'meta', attrs: { name: 'theme-color', content: '#080808', media: '(prefers-color-scheme: dark)' } },
        { tag: 'meta', attrs: { name: 'theme-color', content: '#f3f3f3', media: '(prefers-color-scheme: light)' } },
      ],
      sidebar: [
        {
          label: 'Getting started',
          items: [{ autogenerate: { directory: 'getting-started' } }],
        },
        {
          label: 'Using Harbor',
          items: [{ autogenerate: { directory: 'using-harbor' } }],
        },
        {
          label: 'Reference',
          items: [{ autogenerate: { directory: 'reference' } }],
        },
        {
          label: 'Project',
          items: [{ autogenerate: { directory: 'project' } }],
        },
      ],
    }),
  ],
});
