import katex from 'katex';

/**
 * Renders a LaTeX math expression into crisp HTML using KaTeX (synchronous,
 * offline-capable, zero layout shift, identical to RC-FloorFEM ACI 318-25 v0.9.8
 * and 100% compatible with A4 Print / Save as PDF / Standalone HTML).
 */
export function tex(latex: string, displayMode = false): string {
  try {
    return katex.renderToString(latex, {
      displayMode,
      throwOnError: false,
      strict: false,
      output: 'htmlAndMathml',
    });
  } catch {
    return `<code>${latex}</code>`;
  }
}

/** Styles and fonts of the exported file: the same versions as in the app, or the lines would break differently */
export const KATEX_PRINT_CSS_LINK = [
  'katex@0.19.4/dist/katex.min.css',
  '@fontsource/sarabun@5.3.1/400.css',
  '@fontsource/sarabun@5.3.1/700.css',
].map((f) => `<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/${f}" crossorigin="anonymous" />`).join('\n  ');
