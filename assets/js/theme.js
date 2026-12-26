    tailwind.config = {
      theme: { extend: {
        colors: {
          background: '#FAF7F2', foreground: '#2B1D14', card: '#FFFFFF',
          primary: { DEFAULT: '#9A3412', foreground: '#FFFFFF', dark: '#7C2D12' },
          secondary: { DEFAULT: '#F5E9D8', foreground: '#854D0E' },
          accent: '#D97706', border: '#EADFCF', wa: '#25D366',
          muted: { foreground: '#6F5E52' }
        },
        fontFamily: {
          sans: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
          display: ['Fraunces', 'Georgia', 'serif']
        },
        maxWidth: { content: '72rem' }
      } }
    };
