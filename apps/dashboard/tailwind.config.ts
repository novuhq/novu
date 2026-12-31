import animate from 'tailwindcss-animate';

export const borderRadii = {
  4: '.25rem',
  6: '.375rem',
  8: '.5rem',
  10: '.625rem',
  12: '.75rem',
  16: '1rem',
  20: '1.25rem',
  24: '1.5rem',
  full: '999px',
  lg: 'var(--radius)', // DEPRECATED
  md: 'calc(var(--radius) - 2px)', // DEPRECATED
  sm: 'calc(var(--radius) - 4px)', // DEPRECATED
};

/**
 * Text styles from the Novu 1000 Figma library, with the same names: `Label/xsmall-plus` is `text-label-xsmall-plus`.
 * Sizes and weights match Figma. Line heights and letter spacing stay as the dashboard had them where Figma's would move the layout.
 */
export const texts = {
  'label-xlarge-plus': ['1.125rem', { lineHeight: '1.5rem', letterSpacing: '-0.0225em', fontWeight: '500' }],
  'label-xlarge': ['1.125rem', { lineHeight: '1.5rem', letterSpacing: '-0.0225em', fontWeight: '400' }],
  'label-large-plus': ['1rem', { lineHeight: '1.5rem', letterSpacing: '-0.011em', fontWeight: '500' }],
  'label-large': ['1rem', { lineHeight: '1.5rem', letterSpacing: '-0.011em', fontWeight: '400' }],
  'label-medium-plus': ['0.875rem', { lineHeight: '1.25rem', letterSpacing: '-0.00525em', fontWeight: '500' }],
  'label-medium': ['0.875rem', { lineHeight: '1.25rem', letterSpacing: '-0.00525em', fontWeight: '400' }],
  'label-small-plus': ['0.8125rem', { lineHeight: '1.1', letterSpacing: '0em', fontWeight: '500' }],
  'label-small': ['0.8125rem', { lineHeight: '1.1', letterSpacing: '0em', fontWeight: '400' }],
  'label-xsmall-plus': ['0.75rem', { lineHeight: '1rem', letterSpacing: '0em', fontWeight: '500' }],
  'label-xsmall': ['0.75rem', { lineHeight: '1rem', letterSpacing: '0em', fontWeight: '400' }],
  'label-2xsmall-plus': ['0.6875rem', { lineHeight: '1.1', letterSpacing: '0.01375em', fontWeight: '500' }],
  'label-2xsmall': ['0.6875rem', { lineHeight: '1.1', letterSpacing: '0.01375em', fontWeight: '400' }],
  'paragraph-xlarge-plus': ['1.125rem', { lineHeight: '1.5rem', letterSpacing: '-0.016875em', fontWeight: '500' }],
  'paragraph-xlarge': ['1.125rem', { lineHeight: '1.5rem', letterSpacing: '-0.016875em', fontWeight: '400' }],
  'paragraph-large-plus': ['1rem', { lineHeight: '1.5rem', letterSpacing: '-0.011em', fontWeight: '500' }],
  'paragraph-large': ['1rem', { lineHeight: '1.5rem', letterSpacing: '-0.011em', fontWeight: '400' }],
  'paragraph-medium-plus': ['0.875rem', { lineHeight: '1.25rem', letterSpacing: '-0.00525em', fontWeight: '500' }],
  'paragraph-medium': ['0.875rem', { lineHeight: '1.25rem', letterSpacing: '-0.00525em', fontWeight: '400' }],
  'paragraph-small-plus': ['0.8125rem', { lineHeight: '1.6', letterSpacing: '0em', fontWeight: '500' }],
  'paragraph-small': ['0.8125rem', { lineHeight: '1.6', letterSpacing: '0em', fontWeight: '400' }],
  'paragraph-xsmall-plus': ['0.75rem', { lineHeight: '1rem', letterSpacing: '0em', fontWeight: '500' }],
  'paragraph-xsmall': ['0.75rem', { lineHeight: '1rem', letterSpacing: '0em', fontWeight: '400' }],
  'paragraph-2xsmall-plus': ['0.6875rem', { lineHeight: '1.6', letterSpacing: '0em', fontWeight: '500' }],
  'paragraph-2xsmall': ['0.6875rem', { lineHeight: '1.6', letterSpacing: '0em', fontWeight: '400' }],
  'heading-h1': ['1.125rem', { lineHeight: '1.6', letterSpacing: '0em', fontWeight: '500' }],
  'heading-h2': ['1rem', { lineHeight: '1.6', letterSpacing: '0em', fontWeight: '500' }],
  'heading-h3': ['0.875rem', { lineHeight: '1.6', letterSpacing: '0em', fontWeight: '500' }],
  'display-h1': ['4rem', { lineHeight: '1.1', letterSpacing: '-0.0256em', fontWeight: '500' }],
  'display-h2': ['3.5rem', { lineHeight: '1.1', letterSpacing: '-0.0224em', fontWeight: '500' }],
  'display-h3': ['2.5rem', { lineHeight: '1.1', letterSpacing: '-0.016em', fontWeight: '500' }],
  'display-h4': ['1.5rem', { lineHeight: '2rem', letterSpacing: '0em', fontWeight: '500' }],
  'code-label-xsmall-plus': [
    '0.75rem',
    { lineHeight: '1rem', letterSpacing: '-0.0125em', fontWeight: '500', fontFamily: 'var(--font-code)' },
  ],
  'code-label-xsmall': [
    '0.75rem',
    { lineHeight: '1rem', letterSpacing: '-0.0125em', fontWeight: '400', fontFamily: 'var(--font-code)' },
  ],
  'code-label-2xsmall-plus': [
    '0.6875rem',
    { lineHeight: '1.1', letterSpacing: '0em', fontWeight: '500', fontFamily: 'var(--font-code)' },
  ],
  'code-label-2xsmall': [
    '0.6875rem',
    { lineHeight: '1.1', letterSpacing: '0em', fontWeight: '400', fontFamily: 'var(--font-code)' },
  ],
  'code-paragraph-xsmall-plus': [
    '0.75rem',
    { lineHeight: '1.6', letterSpacing: '0em', fontWeight: '500', fontFamily: 'var(--font-code)' },
  ],
  'code-paragraph-xsmall': [
    '0.75rem',
    { lineHeight: '1.6', letterSpacing: '0em', fontWeight: '400', fontFamily: 'var(--font-code)' },
  ],
  'code-paragraph-2xsmall-plus': [
    '0.6875rem',
    { lineHeight: '1.6', letterSpacing: '0em', fontWeight: '500', fontFamily: 'var(--font-code)' },
  ],
  'code-paragraph-2xsmall': [
    '0.6875rem',
    { lineHeight: '1.6', letterSpacing: '0em', fontWeight: '400', fontFamily: 'var(--font-code)' },
  ],
};

/** `Light/Buttons/*` effects from the Novu 1000 Figma library. The 1px spread is the button's edge. */
const buttonEdges = {
  neutral: ['0 0 0 1px rgba(0, 0, 0, 0.08)', '0 1px 2px 0 rgba(0, 0, 0, 0.12)'],
  primary: [
    'inset 0 0.75px 0 0 rgba(255, 255, 255, 0.2)',
    '0 0 0 1px hsl(var(--novu-700))',
    '0 1px 2px 0 hsl(var(--novu-700) / 0.4)',
  ],
  inverted: [
    'inset 0 0.75px 0 0 rgba(255, 255, 255, 0.2)',
    '0 0 0 1px hsl(var(--neutral-950))',
    '0 1px 2px 0 rgba(0, 0, 0, 0.4)',
  ],
  danger: [
    'inset 0 0.75px 0 0 rgba(255, 255, 255, 0.2)',
    '0 0 0 1px hsl(var(--red-700))',
    '0 1px 2px 0 hsl(var(--red-700) / 0.4)',
  ],
};

const buttonFocusRing = ['0 0 0 2px hsl(var(--bg-base))', '0 0 0 4px hsl(var(--neutral-400) / 0.5)'];

const buttonShadows = {
  'button-focus': buttonFocusRing,
  'button-neutral': buttonEdges.neutral,
  'button-neutral-focus': [...buttonEdges.neutral, ...buttonFocusRing],
  'button-primary': buttonEdges.primary,
  'button-primary-focus': [...buttonEdges.primary, ...buttonFocusRing],
  'button-inverted': buttonEdges.inverted,
  'button-inverted-focus': [...buttonEdges.inverted, ...buttonFocusRing],
  'button-danger': buttonEdges.danger,
  'button-danger-focus': [...buttonEdges.danger, ...buttonFocusRing],
  'button-disabled': '0 0 0 1px hsl(var(--border-base))',
};

export const shadows = {
  xs: '0px 1px 2px 0px rgba(24, 24, 27, 0.03)',
  sm: '0px 1px 2px 0px #18181B0F,0px 1px 3px 0px #18181B1A',
  md: '0px 16px 32px -12px rgba(24, 24, 27, 0.10)',
  popover: '0 1px 3px rgba(0, 0, 0, 0.04)',
  'box-xs': '0 0 0 1px rgba(24, 24, 27, 0.04), 0 1px 2px 0 rgba(24, 24, 27, 0.06)',
  DEFAULT: '0px 16px 32px -12px #18181b1A',
  ...buttonShadows,
  'switch-track':
    '0px 1px 1px 0px hsl(var(--neutral-950) / 0.04) inset, 0px 2px 4px 0px hsl(var(--neutral-950) / 0.04) inset, 0px 0px 0px 0.75px hsl(var(--neutral-950) / 0.06) inset, 0px 0px 8px 0px hsl(var(--neutral-950) / 0.02) inset, 0px 2px 4px 0px hsl(var(--neutral-950) / 0.04)',
  'switch-track-focus':
    '0px 0px 0px 1px hsl(var(--neutral-0)), 0px 0px 0px 3px hsl(var(--primary) / 0.6), 0px 1px 1px 0px hsl(var(--neutral-950) / 0.04) inset, 0px 2px 4px 0px hsl(var(--neutral-950) / 0.04) inset, 0px 0px 0px 0.75px hsl(var(--neutral-950) / 0.06) inset, 0px 0px 8px 0px hsl(var(--neutral-950) / 0.02) inset, 0px 2px 4px 0px hsl(var(--neutral-950) / 0.04)',
  'switch-handle':
    '0px 0px 2px 1px hsl(var(--neutral-0)) inset, 0px 1px 0px 0px hsl(var(--neutral-0)) inset, 0px 0px 0px 0.5px hsl(var(--neutral-950) / 0.02), 0px 5px 4px 0px hsl(var(--neutral-950) / 0.02), 0px 3px 3px 0px hsl(var(--neutral-950) / 0.04), 0px 1px 2px 0px hsl(var(--neutral-950) / 0.12), 0px 0px 1px 0px hsl(var(--neutral-950) / 0.08)',
  'switch-track-disabled':
    '0px 1px 1px 0px hsl(var(--neutral-950) / 0.03) inset, 0px 0px 0px 0.5px hsl(var(--neutral-950) / 0.04) inset',
  'switch-handle-disabled':
    '0px 0px 0px 0.5px hsl(var(--neutral-950) / 0.04), 0px 1px 2px 0px hsl(var(--neutral-950) / 0.06)',
};

const backgroundRoles = {
  base: 'hsl(var(--bg-base))',
  'base-hover': 'hsl(var(--bg-base-hover))',
  'base-pressed': 'hsl(var(--bg-base-pressed))',
  subtle: 'hsl(var(--bg-subtle))',
  'subtle-hover': 'hsl(var(--bg-subtle-hover))',
  'subtle-pressed': 'hsl(var(--bg-subtle-pressed))',
  disabled: 'hsl(var(--bg-disabled))',
  highlight: 'hsl(var(--bg-highlight))',
  'highlight-hover': 'hsl(var(--bg-highlight-hover))',
  'brand-subtle': 'hsl(var(--bg-brand-subtle))',
  'brand-subtle-hover': 'hsl(var(--bg-brand-subtle-hover))',
};

const borderRoles = {
  base: 'hsl(var(--border-base))',
  strong: 'hsl(var(--border-strong))',
  interactive: 'hsl(var(--border-interactive))',
  error: 'hsl(var(--border-error))',
};

export default {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    boxShadow: {
      ...shadows,
    },

    colors: {
      white: {
        DEFAULT: '#fff',
        'alpha-24': 'hsl(var(--white-alpha-24))',
        'alpha-16': 'hsl(var(--white-alpha-16))',
        'alpha-10': 'hsl(var(--white-alpha-10))',
      },
      black: {
        DEFAULT: '#000',
        'alpha-24': 'hsl(var(--black-alpha-24))',
        'alpha-16': 'hsl(var(--black-alpha-16))',
        'alpha-10': 'hsl(var(--black-alpha-10))',
      },
      transparent: 'transparent',
      blue: {
        50: 'hsl(var(--blue-50))',
        100: 'hsl(var(--blue-100))',
        200: 'hsl(var(--blue-200))',
        300: 'hsl(var(--blue-300))',
        400: 'hsl(var(--blue-400))',
        500: 'hsl(var(--blue-500))',
        600: 'hsl(var(--blue-600))',
        700: 'hsl(var(--blue-700))',
        800: 'hsl(var(--blue-800))',
        900: 'hsl(var(--blue-900))',
        950: 'hsl(var(--blue-950))',
        'alpha-24': 'hsl(var(--blue-alpha-24))',
        'alpha-16': 'hsl(var(--blue-alpha-16))',
        'alpha-10': 'hsl(var(--blue-alpha-10))',
      },
      orange: {
        50: 'hsl(var(--orange-50))',
        100: 'hsl(var(--orange-100))',
        200: 'hsl(var(--orange-200))',
        300: 'hsl(var(--orange-300))',
        400: 'hsl(var(--orange-400))',
        500: 'hsl(var(--orange-500))',
        600: 'hsl(var(--orange-600))',
        700: 'hsl(var(--orange-700))',
        800: 'hsl(var(--orange-800))',
        900: 'hsl(var(--orange-900))',
        950: 'hsl(var(--orange-950))',
        'alpha-24': 'hsl(var(--orange-alpha-24))',
        'alpha-16': 'hsl(var(--orange-alpha-16))',
        'alpha-10': 'hsl(var(--orange-alpha-10))',
      },
      red: {
        50: 'hsl(var(--red-50))',
        100: 'hsl(var(--red-100))',
        200: 'hsl(var(--red-200))',
        300: 'hsl(var(--red-300))',
        400: 'hsl(var(--red-400))',
        500: 'hsl(var(--red-500))',
        600: 'hsl(var(--red-600))',
        700: 'hsl(var(--red-700))',
        800: 'hsl(var(--red-800))',
        900: 'hsl(var(--red-900))',
        950: 'hsl(var(--red-950))',
        'alpha-24': 'hsl(var(--red-alpha-24))',
        'alpha-16': 'hsl(var(--red-alpha-16))',
        'alpha-10': 'hsl(var(--red-alpha-10))',
      },
      green: {
        50: 'hsl(var(--green-50))',
        100: 'hsl(var(--green-100))',
        200: 'hsl(var(--green-200))',
        300: 'hsl(var(--green-300))',
        400: 'hsl(var(--green-400))',
        500: 'hsl(var(--green-500))',
        600: 'hsl(var(--green-600))',
        700: 'hsl(var(--green-700))',
        800: 'hsl(var(--green-800))',
        900: 'hsl(var(--green-900))',
        950: 'hsl(var(--green-950))',
        'alpha-24': 'hsl(var(--green-alpha-24))',
        'alpha-16': 'hsl(var(--green-alpha-16))',
        'alpha-10': 'hsl(var(--green-alpha-10))',
      },
      yellow: {
        50: 'hsl(var(--yellow-50))',
        100: 'hsl(var(--yellow-100))',
        200: 'hsl(var(--yellow-200))',
        300: 'hsl(var(--yellow-300))',
        400: 'hsl(var(--yellow-400))',
        500: 'hsl(var(--yellow-500))',
        600: 'hsl(var(--yellow-600))',
        700: 'hsl(var(--yellow-700))',
        800: 'hsl(var(--yellow-800))',
        900: 'hsl(var(--yellow-900))',
        950: 'hsl(var(--yellow-950))',
        'alpha-24': 'hsl(var(--yellow-alpha-24))',
        'alpha-16': 'hsl(var(--yellow-alpha-16))',
        'alpha-10': 'hsl(var(--yellow-alpha-10))',
      },
      purple: {
        50: 'hsl(var(--purple-50))',
        100: 'hsl(var(--purple-100))',
        200: 'hsl(var(--purple-200))',
        300: 'hsl(var(--purple-300))',
        400: 'hsl(var(--purple-400))',
        500: 'hsl(var(--purple-500))',
        600: 'hsl(var(--purple-600))',
        700: 'hsl(var(--purple-700))',
        800: 'hsl(var(--purple-800))',
        900: 'hsl(var(--purple-900))',
        950: 'hsl(var(--purple-950))',
        'alpha-24': 'hsl(var(--purple-alpha-24))',
        'alpha-16': 'hsl(var(--purple-alpha-16))',
        'alpha-10': 'hsl(var(--purple-alpha-10))',
      },
      sky: {
        50: 'hsl(var(--sky-50))',
        100: 'hsl(var(--sky-100))',
        200: 'hsl(var(--sky-200))',
        300: 'hsl(var(--sky-300))',
        400: 'hsl(var(--sky-400))',
        500: 'hsl(var(--sky-500))',
        600: 'hsl(var(--sky-600))',
        700: 'hsl(var(--sky-700))',
        800: 'hsl(var(--sky-800))',
        900: 'hsl(var(--sky-900))',
        950: 'hsl(var(--sky-950))',
        'alpha-24': 'hsl(var(--sky-alpha-24))',
        'alpha-16': 'hsl(var(--sky-alpha-16))',
        'alpha-10': 'hsl(var(--sky-alpha-10))',
      },
      pink: {
        50: 'hsl(var(--pink-50))',
        100: 'hsl(var(--pink-100))',
        200: 'hsl(var(--pink-200))',
        300: 'hsl(var(--pink-300))',
        400: 'hsl(var(--pink-400))',
        500: 'hsl(var(--pink-500))',
        600: 'hsl(var(--pink-600))',
        700: 'hsl(var(--pink-700))',
        800: 'hsl(var(--pink-800))',
        900: 'hsl(var(--pink-900))',
        950: 'hsl(var(--pink-950))',
        'alpha-24': 'hsl(var(--pink-alpha-24))',
        'alpha-16': 'hsl(var(--pink-alpha-16))',
        'alpha-10': 'hsl(var(--pink-alpha-10))',
      },
      teal: {
        50: 'hsl(var(--teal-50))',
        100: 'hsl(var(--teal-100))',
        200: 'hsl(var(--teal-200))',
        300: 'hsl(var(--teal-300))',
        400: 'hsl(var(--teal-400))',
        500: 'hsl(var(--teal-500))',
        600: 'hsl(var(--teal-600))',
        700: 'hsl(var(--teal-700))',
        800: 'hsl(var(--teal-800))',
        900: 'hsl(var(--teal-900))',
        950: 'hsl(var(--teal-950))',
        'alpha-24': 'hsl(var(--teal-alpha-24))',
        'alpha-16': 'hsl(var(--teal-alpha-16))',
        'alpha-10': 'hsl(var(--teal-alpha-10))',
      },
      neutral: {
        DEFAULT: 'hsl(var(--neutral))',
        0: 'hsl(var(--neutral-0))',
        50: 'hsl(var(--neutral-50))',
        100: 'hsl(var(--neutral-100))',
        200: 'hsl(var(--neutral-200))',
        300: 'hsl(var(--neutral-300))',
        400: 'hsl(var(--neutral-400))',
        500: 'hsl(var(--neutral-500))',
        600: 'hsl(var(--neutral-600))',
        700: 'hsl(var(--neutral-700))',
        800: 'hsl(var(--neutral-800))',
        900: 'hsl(var(--neutral-900))',
        950: 'hsl(var(--neutral-950))',
        1000: 'hsl(var(--neutral-1000))',
        'alpha-24': 'hsl(var(--neutral-alpha-24))',
        'alpha-16': 'hsl(var(--neutral-alpha-16))',
        'alpha-10': 'hsl(var(--neutral-alpha-10))',
        foreground: 'hsl(var(--neutral-foreground))',
      },
      'neutral-alpha': {
        50: 'hsl(var(--neutral-alpha-50))',
        100: 'hsl(var(--neutral-alpha-100))',
        200: 'hsl(var(--neutral-alpha-200))',
        300: 'hsl(var(--neutral-alpha-300))',
        400: 'hsl(var(--neutral-alpha-400))',
        500: 'hsl(var(--neutral-alpha-500))',
        600: 'hsl(var(--neutral-alpha-600))',
        700: 'hsl(var(--neutral-alpha-700))',
        800: 'hsl(var(--neutral-alpha-800))',
        900: 'hsl(var(--neutral-alpha-900))',
        950: 'hsl(var(--neutral-alpha-950))',
        1000: 'hsl(var(--neutral-alpha-1000))',
      },
      primary: {
        DEFAULT: 'hsl(var(--primary))',
        dark: 'hsl(var(--primary-dark))',
        darker: 'hsl(var(--primary-darker))',
        base: 'hsl(var(--primary-base))',
        'alpha-24': 'hsl(var(--primary-alpha-24))',
        'alpha-16': 'hsl(var(--primary-alpha-16))',
        'alpha-10': 'hsl(var(--primary-alpha-10))',
        foreground: 'hsl(var(--primary-foreground))',
      },
      bg: backgroundRoles,
      fg: {
        base: 'hsl(var(--fg-base))',
        subtle: 'hsl(var(--fg-subtle))',
        muted: 'hsl(var(--fg-muted))',
        disabled: 'hsl(var(--fg-disabled))',
        'on-color': 'hsl(var(--fg-on-color))',
        interactive: 'hsl(var(--fg-interactive))',
        error: 'hsl(var(--fg-error))',
      },
      border: borderRoles,
      information: {
        DEFAULT: 'hsl(var(--information))',
        dark: 'hsl(var(--information-dark))',
        base: 'hsl(var(--information-base))',
        light: 'hsl(var(--information-light))',
        lighter: 'hsl(var(--information-lighter))',
      },
      success: {
        DEFAULT: 'hsl(var(--success))',
        dark: 'hsl(var(--success-dark))',
        base: 'hsl(var(--success-base))',
        light: 'hsl(var(--success-light))',
        lighter: 'hsl(var(--success-lighter))',
      },
      warning: {
        DEFAULT: 'hsl(var(--warning))',
        dark: 'hsl(var(--warning-dark))',
        base: 'hsl(var(--warning-base))',
        light: 'hsl(var(--warning-light))',
        lighter: 'hsl(var(--warning-lighter))',
      },
      away: {
        dark: 'hsl(var(--away-dark))',
        base: 'hsl(var(--away-base))',
        light: 'hsl(var(--away-light))',
        lighter: 'hsl(var(--away-lighter))',
      },
      error: {
        DEFAULT: 'hsl(var(--error))',
        dark: 'hsl(var(--error-dark))',
        base: 'hsl(var(--error-base))',
        light: 'hsl(var(--error-light))',
        lighter: 'hsl(var(--error-lighter))',
      },
      feature: {
        DEFAULT: 'hsl(var(--feature))',
        dark: 'hsl(var(--feature-dark))',
        base: 'hsl(var(--feature-base))',
        light: 'hsl(var(--feature-light))',
        lighter: 'hsl(var(--feature-lighter))',
      },

      highlighted: {
        DEFAULT: 'hsl(var(--highlighted))',
        dark: 'hsl(var(--highlighted-dark))',
        base: 'hsl(var(--highlighted-base))',
        light: 'hsl(var(--highlighted-light))',
        lighter: 'hsl(var(--highlighted-lighter))',
      },
      stable: {
        DEFAULT: 'hsl(var(--stable))',
        dark: 'hsl(var(--stable-dark))',
        base: 'hsl(var(--stable-base))',
        light: 'hsl(var(--stable-light))',
        lighter: 'hsl(var(--stable-lighter))',
      },
      verified: {
        DEFAULT: 'hsl(var(--verified))',
        dark: 'hsl(var(--verified-dark))',
        base: 'hsl(var(--verified-base))',
        light: 'hsl(var(--verified-light))',
        lighter: 'hsl(var(--verified-lighter))',
      },
      alert: {
        DEFAULT: 'hsl(var(--alert))', // DEPRECATED
      },
      overlay: {
        DEFAULT: 'hsl(var(--overlay))',
      },
      ring: 'hsl(var(--ring))',
      current: 'currentColor',
    },
    fontSize: {
      // DEPRECATED
      '2xs': ['0.625rem', '0.875rem'], // 10px font size, 14px line height
      xs: ['0.75rem', '1rem'], // 12px font size, 16px line height
      sm: ['0.875rem', '1.25rem'], // 14px font size, 20px line height
      base: ['1rem', '1.5rem'], // 16px font size, 24px line height (default)
      lg: ['1.125rem', '1.75rem'], // 18px font size, 28px line height
      xl: ['1.25rem', '1.75rem'], // 20px font size, 28px line height
      '2xl': ['1.5rem', '2rem'], // 24px font size, 32px line height
      '3xl': ['1.875rem', '2.25rem'], // 30px font size, 36px line height
      '4xl': ['2.25rem', '2.5rem'], // 36px font size, 40px line height
      '5xl': ['3rem', '1'], // 48px font size, 1 line height
      '6xl': ['3.75rem', '1'], // 60px font size, 1 line height
      '7xl': ['4.5rem', '1'], // 72px font size, 1 line height
      '8xl': ['6rem', '1'], // 96px font size, 1 line height
      '9xl': ['8rem', '1'], // 128px font size, 1 line height
      // END DEPRECATED

      inherit: 'inherit',
      ...texts,
    },
    extend: {
      // Lets classes match the Figma names: bg/base is `bg-base`, not `bg-bg-base`.
      backgroundColor: backgroundRoles,
      borderColor: borderRoles,
      fontFamily: {
        code: ['var(--font-code)', 'var(--font-code-fallback)'],
      },
      opacity: {
        2.5: 0.025,
      },
      borderRadius: {
        ...borderRadii,
      },
      keyframes: {
        'pulse-shadow': {
          '0%': {
            boxShadow: '0 0 0 0 hsl(var(--pulse-color))',
          },
          '70%': {
            boxShadow: '0 0 0 var(--pulse-size, 6px) rgba(255, 82, 82, 0)',
          },
          '100%': {
            boxShadow: '0 0 0 0 rgba(255, 82, 82, 0)',
          },
        },
        'spin-slow': {
          '0%': { transform: 'rotate(0deg)' },
          '100%': { transform: 'rotate(360deg)' },
        },
        gradient: {
          '0%, 100%': { backgroundPosition: '0% 50%' },
          '50%': { backgroundPosition: '100% 50%' },
        },
        'pulse-subtle': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.85' },
        },
        'accordion-down': {
          from: {
            height: '0',
          },
          to: {
            height: 'var(--radix-accordion-content-height)',
          },
        },
        'accordion-up': {
          from: {
            height: 'var(--radix-accordion-content-height)',
          },
          to: {
            height: '0',
          },
        },
        'collapsible-down': {
          from: {
            height: '0',
          },
          to: {
            height: 'var(--radix-collapsible-content-height)',
          },
        },
        'collapsible-up': {
          from: {
            height: 'var(--radix-collapsible-content-height)',
          },
          to: {
            height: '0',
          },
        },
        swing: {
          '0%, 9.9%, 100%': { transform: 'rotate(0deg)' },
          '10%': { transform: 'rotate(3deg)' },
          '20%': { transform: 'rotate(-3deg)' },
          '30%': { transform: 'rotate(2.25deg)' },
          '40%': { transform: 'rotate(-2.25deg)' },
          '50%': { transform: 'rotate(1.5deg)' },
          '60%': { transform: 'rotate(-1.5deg)' },
          '70%': { transform: 'rotate(0.75deg)' },
          '80%': { transform: 'rotate(-0.75deg)' },
          '90%': { transform: 'rotate(0.3deg)' },
        },
        jingle: {
          '0%, 100%': { transform: 'rotate(0deg)' },
          '10%': { transform: 'rotate(15deg)' },
          '20%': { transform: 'rotate(-15deg)' },
          '30%': { transform: 'rotate(11.25deg)' },
          '40%': { transform: 'rotate(-11.25deg)' },
          '50%': { transform: 'rotate(7.5deg)' },
          '60%': { transform: 'rotate(-7.5deg)' },
          '70%': { transform: 'rotate(3.75deg)' },
          '80%': { transform: 'rotate(-3.75deg)' },
          '90%': { transform: 'rotate(1.5deg)' },
        },
        // A calendar's month change: one month's weeks slide out to a side as the next month's slide in.
        'calendar-in-from-left': {
          from: { opacity: '0', transform: 'translateX(-100%)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        'calendar-in-from-right': {
          from: { opacity: '0', transform: 'translateX(100%)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        'calendar-out-to-left': {
          from: { opacity: '1', transform: 'translateX(0)' },
          to: { opacity: '0', transform: 'translateX(-100%)' },
        },
        'calendar-out-to-right': {
          from: { opacity: '1', transform: 'translateX(0)' },
          to: { opacity: '0', transform: 'translateX(100%)' },
        },
        'calendar-fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'calendar-fade-out': {
          from: { opacity: '1' },
          to: { opacity: '0' },
        },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
        'collapsible-down': 'collapsible-down 0.2s ease-out',
        'collapsible-up': 'collapsible-up 0.2s ease-out',
        'pulse-subtle': 'pulse-subtle 2s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'spin-slow': 'spin-slow 3s linear infinite',
        swing: 'swing 3s ease-in-out',
        jingle: 'jingle 3s ease-in-out',
        gradient: 'gradient 5s ease infinite',
        'calendar-in-from-left': 'calendar-in-from-left 0.3s cubic-bezier(0.4, 0, 0.2, 1) forwards',
        'calendar-in-from-right': 'calendar-in-from-right 0.3s cubic-bezier(0.4, 0, 0.2, 1) forwards',
        'calendar-out-to-left': 'calendar-out-to-left 0.3s cubic-bezier(0.4, 0, 0.2, 1) forwards',
        'calendar-out-to-right': 'calendar-out-to-right 0.3s cubic-bezier(0.4, 0, 0.2, 1) forwards',
        'calendar-fade-in': 'calendar-fade-in 0.3s cubic-bezier(0.4, 0, 0.2, 1) forwards',
        'calendar-fade-out': 'calendar-fade-out 0.3s cubic-bezier(0.4, 0, 0.2, 1) forwards',
      },
      backgroundImage: {
        'test-pattern':
          'repeating-linear-gradient(135deg, hsl(var(--neutral-100)) 0, hsl(var(--neutral-100)) 2px, hsl(var(--neutral-200)) 2px, hsl(var(--neutral-200)) 4px)',
      },
      overflow: {
        initial: 'initial',
      },
    },
  },
  plugins: [
    animate,
    ({ addUtilities }: { addUtilities: (utilities: Record<string, Record<string, string>>) => void }) => {
      addUtilities({
        '.overflow-initial': { overflow: 'initial' },
        '.overflow-inherit': { overflow: 'inherit' },
      });
    },
  ],
};
