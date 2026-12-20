import { defineConfig } from 'vitepress'

function normalizeBase(raw?: string): string {
  const value = (raw ?? '/').trim()
  if (!value || value === '/') return '/'
  const withLeading = value.startsWith('/') ? value : `/${value}`
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`
}

const base = normalizeBase(process.env.VITEPRESS_BASE)

export default defineConfig({
  base,
  title: 'Bayan',
  description: 'A fast, clean database studio for MySQL, MariaDB, PostgreSQL, and SQLite — on your desktop or self-hosted for your team.',
  cleanUrls: true,
  lastUpdated: true,

  head: [
    ['link', { rel: 'icon', href: `${base}favicon.ico` }],
    ['meta', { name: 'theme-color', content: '#2461ea' }],
    ['link', { rel: 'preconnect', href: 'https://fonts.googleapis.com' }],
    ['link', { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' }],
    [
      'link',
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;1,6..72,400&display=swap',
      },
    ],
  ],

  themeConfig: {
    logo: '/logo.png',

    search: {
      provider: 'local',
    },

    nav: [
      { text: 'Getting Started', link: '/guide/getting-started' },
      { text: 'Features', link: '/guide/features' },
      { text: 'Configuration', link: '/guide/configuration' },
      { text: 'Deployment', link: '/guide/deployment' },
    ],

    sidebar: [
      {
        text: 'Guide',
        items: [
          { text: 'Getting Started', link: '/guide/getting-started' },
          { text: 'Database Engines', link: '/guide/engines' },
          { text: 'Features & Shortcuts', link: '/guide/features' },
          { text: 'Configuration', link: '/guide/configuration' },
          { text: 'Deployment & Security', link: '/guide/deployment' },
        ],
      },
      {
        text: 'Contributing',
        items: [
          { text: 'Build from Source', link: '/guide/development' },
        ],
      },
    ],

    socialLinks: [
      { icon: 'github', link: 'https://github.com/ahmad-moussawi/bayan' },
    ],

    footer: {
      message: 'Fast, clean database management for desktop and web.',
      copyright: 'Copyright © Bayan Contributors',
    },
  },
})
