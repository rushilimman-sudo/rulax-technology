/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace']
      },
      colors: {
        electric: {
          50: '#EFF6FF',
          100: '#DBEAFE',
          200: '#BFDBFE',
          300: '#93C5FD',
          400: '#38BDF8',
          500: '#0066FF',
          600: '#0052E0',
          700: '#003EB3',
          900: '#0A1E4A'
        }
      },
      boxShadow: {
        'glass-3d':
          '0 28px 70px -18px rgba(0, 82, 224, 0.22), 0 12px 32px -12px rgba(15, 23, 42, 0.12), inset 0 1px 1px rgba(255, 255, 255, 0.9)',
        'electric-glow': '0 12px 32px -6px rgba(0, 102, 255, 0.55), 0 0 24px rgba(14, 165, 233, 0.35)',
        'electric-glow-hover':
          '0 18px 42px -4px rgba(0, 102, 255, 0.72), 0 0 36px rgba(56, 189, 248, 0.55)'
      },
      keyframes: {
        'float-slow': {
          '0%, 100%': { transform: 'translate3d(0, 0px, 0) rotateX(0deg) rotateY(0deg)' },
          '50%': { transform: 'translate3d(0, -14px, 16px) rotateX(4deg) rotateY(-4deg)' }
        },
        'shimmer-sweep': {
          '0%': { transform: 'translateX(-150%) skewX(-20deg)' },
          '100%': { transform: 'translateX(250%) skewX(-20deg)' }
        },
        'orbit-spin': {
          '0%': { transform: 'rotateZ(0deg)' },
          '100%': { transform: 'rotateZ(360deg)' }
        },
        'pulse-ring': {
          '0%, 100%': { transform: 'scale(1)', opacity: '0.55' },
          '50%': { transform: 'scale(1.06)', opacity: '0.95' }
        }
      },
      animation: {
        'float-slow': 'float-slow 7s ease-in-out infinite',
        'shimmer-sweep': 'shimmer-sweep 2.8s ease-in-out infinite',
        'orbit-spin': 'orbit-spin 22s linear infinite',
        'pulse-ring': 'pulse-ring 4s ease-in-out infinite'
      }
    }
  },
  plugins: []
};
