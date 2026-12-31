import plugin from 'tailwindcss/plugin'

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Cobalt. 600 is the ground of the header and the home page's first
        // screen, and the one action on a white page.
        primary: {
          50:  'oklch(0.968 0.016 272 / <alpha-value>)',
          100: 'oklch(0.932 0.034 272 / <alpha-value>)',
          200: 'oklch(0.878 0.060 271 / <alpha-value>)',
          300: 'oklch(0.800 0.095 271 / <alpha-value>)',
          400: 'oklch(0.680 0.150 270 / <alpha-value>)',
          500: 'oklch(0.560 0.205 268 / <alpha-value>)',
          600: 'oklch(0.458 0.242 267 / <alpha-value>)',
          700: 'oklch(0.409 0.218 267 / <alpha-value>)',
          800: 'oklch(0.366 0.178 268 / <alpha-value>)',
          900: 'oklch(0.307 0.128 269 / <alpha-value>)',
          950: 'oklch(0.248 0.082 269 / <alpha-value>)',
        },
        // accent alias for new code
        accent: {
          DEFAULT: 'oklch(0.458 0.242 267 / <alpha-value>)',
          soft: 'oklch(0.932 0.034 272 / <alpha-value>)',
        },
        // Neutral scale, tinted slightly toward the cobalt hue for cohesion.
        // Every token used for text must reach WCAG AA (4.5:1) on the
        // backgrounds it sits on; src/designTokens.test.ts checks this.
        ink:   'oklch(0.217 0.050 270 / <alpha-value>)', // primary text / near-black
        muted: 'oklch(0.468 0.040 266 / <alpha-value>)', // secondary text
        faint: 'oklch(0.525 0.036 268 / <alpha-value>)', // tertiary text (4.5:1 on paper and primary-50)
        line:  'oklch(0.915 0.012 268 / <alpha-value>)', // hairline border
        line2: 'oklch(0.800 0.022 268 / <alpha-value>)', // stronger border
        paper: 'oklch(0.999 0.000 270 / <alpha-value>)', // page background
        surface: 'oklch(0.999 0.000 270 / <alpha-value>)', // card surface
        // The light wood of the folding ruler: Sign up and the one word or link
        // that must stand out on cobalt or ink. Never on white, where it is
        // too pale to read.
        sand: {
          DEFAULT: 'oklch(0.904 0.097 83 / <alpha-value>)',
          light: 'oklch(0.939 0.061 83 / <alpha-value>)',
        },
        // States (reserved strictly for status, never decoration). Dark enough
        // to be read as text on their own /5 and /10 tints.
        success: 'oklch(0.508 0.110 158 / <alpha-value>)',
        danger:  'oklch(0.540 0.196 25 / <alpha-value>)',
        // Chroma is lower than the old light amber so the darker shade stays
        // inside sRGB.
        warning: 'oklch(0.526 0.110 76 / <alpha-value>)',
      },
      fontFamily: {
        // One family for everything; headings use its narrow, heavy cut (index.css).
        // Mono only for addresses, codes and commands.
        display: ['"Archivo Variable"', '"Archivo Fallback"', 'system-ui', '-apple-system', 'sans-serif'],
        sans: ['"Archivo Variable"', '"Archivo Fallback"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono Variable"', 'ui-monospace', 'monospace'],
      },
      letterSpacing: {
        tightest: '-0.04em',
      },
      // Two corners: 4px on controls, 6px on what holds them.
      borderRadius: {
        md: '4px',
        lg: '4px',
        xl: '4px',
        '2xl': '6px',
        '3xl': '6px',
        '4xl': '6px',
      },
      // Things on the page lie flat. Only what opens over it (a menu, a dialog)
      // has a shadow.
      boxShadow: {
        'subtle': 'none',
        'card': 'none',
        'lift': '0 10px 30px oklch(0.217 0.050 270 / 0.18), 0 2px 6px oklch(0.217 0.050 270 / 0.10)',
      },
    },
  },
  plugins: [
    // A wide but low window, such as a small laptop with a full browser bar.
    // A variant, not a screen: a screen with a raw query turns every max-*
    // variant off. Plugin variants are written before the screens, so `:root`
    // gives this one the weight to win over an lg: class on the same element.
    plugin(({ addVariant }) => addVariant('low', '@media (min-width: 1024px) and (max-height: 760px) { :root & }')),
  ],
}
