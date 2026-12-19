/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/renderer/index.html', './src/renderer/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Canonical UI-1 token names
        background: 'var(--bg)',
        surface: 'var(--surface)',
        'surface-subtle': 'var(--surface-subtle)',
        'surface-raised': 'var(--surface-raised)',
        'surface-muted': 'var(--surface-muted)',
        'glass-bg': 'var(--glass-bg)',
        'glass-border': 'var(--glass-border)',
        'glass-backdrop': 'var(--glass-backdrop)',
        border: 'var(--border)',
        'border-strong': 'var(--border-strong)',
        text: 'var(--text)',
        'text-muted': 'var(--text-muted)',
        'text-subtle': 'var(--text-subtle)',

        primary: {
          DEFAULT: 'var(--primary)',
          hover: 'var(--primary-hover)',
          active: 'var(--primary-active)',
          container: 'var(--primary-container)',
          fixed: 'var(--primary-container)',
          'fixed-dim': 'var(--primary-container-strong)'
        },
        'on-primary': 'var(--on-primary)',
        'on-primary-container': 'var(--on-primary-container)',
        'on-primary-fixed': 'var(--on-primary-container)',
        'on-primary-fixed-variant': 'var(--primary)',

        success: {
          DEFAULT: 'var(--success)',
          container: 'var(--success-container)'
        },
        'on-success': 'var(--on-success)',
        'on-success-container': 'var(--on-success-container)',

        warning: {
          DEFAULT: 'var(--warning)',
          container: 'var(--warning-container)'
        },
        'on-warning': 'var(--on-warning)',
        'on-warning-container': 'var(--on-warning-container)',

        danger: {
          DEFAULT: 'var(--danger)',
          container: 'var(--danger-container)'
        },
        'on-danger': 'var(--on-danger)',
        'on-danger-container': 'var(--on-danger-container)',

        info: {
          DEFAULT: 'var(--info)',
          container: 'var(--info-container)'
        },
        'on-info': 'var(--on-info)',
        'on-info-container': 'var(--on-info-container)',

        // Backward-compatible aliases for existing pages
        'surface-bright': 'var(--bg)',
        'surface-dim': 'var(--border-strong)',
        'surface-container-lowest': 'var(--surface)',
        'surface-container-low': 'var(--surface-subtle)',
        'surface-container': 'var(--surface-muted)',
        'surface-container-high': 'var(--surface-muted)',
        'surface-container-highest': 'var(--surface-muted)',
        'surface-variant': 'var(--surface-muted)',
        'surface-tint': 'var(--primary)',
        'on-surface': 'var(--text)',
        'on-background': 'var(--text)',
        'on-surface-variant': 'var(--text-muted)',
        outline: 'var(--text-subtle)',
        'outline-variant': 'var(--border)',
        'inverse-surface': 'var(--shell-bg)',
        'inverse-on-surface': 'var(--shell-fg)',
        'inverse-primary': 'var(--on-primary-container)',
        secondary: 'var(--text-muted)',
        'on-secondary': 'var(--on-primary)',
        'secondary-container': 'var(--surface-subtle)',
        'on-secondary-container': 'var(--text)',
        'secondary-fixed': 'var(--surface-subtle)',
        'secondary-fixed-dim': 'var(--surface-muted)',
        'on-secondary-fixed': 'var(--text)',
        'on-secondary-fixed-variant': 'var(--text-muted)',
        tertiary: 'var(--warning)',
        'on-tertiary': 'var(--on-warning)',
        'tertiary-container': 'var(--warning)',
        'on-tertiary-container': 'var(--on-warning-container)',
        'tertiary-fixed': 'var(--warning-container)',
        'tertiary-fixed-dim': 'var(--warning-container)',
        'on-tertiary-fixed': 'var(--on-warning-container)',
        'on-tertiary-fixed-variant': 'var(--warning)',
        hero: {
          from: 'var(--hero-grad)',
          fg: 'var(--hero-fg)',
          muted: 'var(--hero-fg-muted)',
          line: 'var(--hero-border)'
        },
        chart: {
          muted: 'var(--chart-muted)',
          strong: 'var(--chart-muted-strong)',
          grid: 'var(--chart-grid)'
        },
        error: 'var(--danger)',
        'on-error': 'var(--on-danger)',
        'error-container': 'var(--danger-container)',
        'on-error-container': 'var(--on-danger-container)'
      },
      borderRadius: {
        card: 'var(--radius-card)',
        control: 'var(--radius-control)',
        pill: 'var(--radius-pill)',
        DEFAULT: '0.25rem',
        sm: '0.25rem', // 4px
        md: '0.375rem', // 6px
        lg: '0.5rem', // 8px
        xl: '0.75rem', // 12px
        '2xl': '1rem', // 16px
        full: '9999px'
      },
      boxShadow: {
        xs: 'var(--shadow-xs)',
        sm: 'var(--shadow-sm)',
        md: 'var(--shadow-md)',
        lg: 'var(--shadow-lg)',
        none: 'none'
      },
      height: {
        row: 'var(--row-h)',
        control: 'var(--control-h)',
        tabbar: 'var(--tabbar-h)'
      },
      minHeight: {
        row: 'var(--row-h)'
      },
      spacing: {
        gutter: '1rem',
        'gutter-compact': '0.5rem',
        margin: '1rem',
        'space-xs': '0.25rem', // 4px
        'space-sm': '0.5rem', // 8px
        'space-md': '0.75rem', // 12px
        'space-lg': '1rem', // 16px
        'space-xl': '1.5rem' // 24px
      },
      zIndex: {
        base: 'var(--z-base)',
        sticky: 'var(--z-sticky)',
        sidebar: 'var(--z-sidebar)',
        header: 'var(--z-header)',
        modal: 'var(--z-modal)',
        toast: 'var(--z-toast)'
      },
      transitionDuration: {
        fast: 'var(--duration-fast)',
        normal: 'var(--duration-normal)'
      },
      transitionTimingFunction: {
        spring: 'var(--ease-spring)'
      },
      fontFamily: {
        sans: ['IBM Plex Sans Arabic', 'Tahoma', 'Arial', 'sans-serif'],
        'title-bar': ['IBM Plex Sans Arabic', 'sans-serif'],
        'headline-lg': ['IBM Plex Sans Arabic', 'sans-serif'],
        'headline-md': ['IBM Plex Sans Arabic', 'sans-serif'],
        'headline-sm': ['IBM Plex Sans Arabic', 'sans-serif'],
        'title-md': ['IBM Plex Sans Arabic', 'sans-serif'],
        'body-lg': ['IBM Plex Sans Arabic', 'sans-serif'],
        'body-md': ['IBM Plex Sans Arabic', 'sans-serif'],
        'body-sm': ['IBM Plex Sans Arabic', 'sans-serif'],
        'table-data': ['IBM Plex Sans Arabic', 'sans-serif'],
        'label-md': ['IBM Plex Sans Arabic', 'sans-serif'],
        'label-sm': ['IBM Plex Sans Arabic', 'sans-serif'],
        'status-bar': ['IBM Plex Sans Arabic', 'sans-serif']
      },
      fontSize: {
        // Canonical type scale (12/13/14/16/20/24/30)
        xs: ['12px', { lineHeight: '16px' }],
        sm: ['13px', { lineHeight: '18px' }],
        base: ['14px', { lineHeight: '20px' }],
        md: ['16px', { lineHeight: '24px' }],
        lg: ['20px', { lineHeight: '28px' }],
        xl: ['24px', { lineHeight: '32px' }],
        '2xl': ['30px', { lineHeight: '38px' }],

        // Semantic typography tokens
        'title-bar': ['12px', { lineHeight: '16px', fontWeight: '600' }],
        'headline-lg': ['24px', { lineHeight: '32px', fontWeight: '700' }],
        'headline-md': ['20px', { lineHeight: '28px', fontWeight: '600' }],
        'headline-sm': ['16px', { lineHeight: '24px', fontWeight: '600' }],
        'title-md': ['14px', { lineHeight: '20px', fontWeight: '600' }],
        'body-lg': ['14px', { lineHeight: '22px', fontWeight: '500' }],
        'body-md': ['13px', { lineHeight: '20px', fontWeight: '400' }],
        'body-sm': ['12px', { lineHeight: '18px', fontWeight: '400' }],
        'table-data': ['13px', { lineHeight: '18px', fontWeight: '500' }],
        'label-md': ['12px', { lineHeight: '16px', fontWeight: '600' }],
        'label-sm': ['12px', { lineHeight: '16px', fontWeight: '600' }],
        'status-bar': ['12px', { lineHeight: '16px', fontWeight: '500' }]
      }
    }
  },
  plugins: []
}
