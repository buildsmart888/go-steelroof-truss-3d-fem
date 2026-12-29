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

export const KATEX_PRINT_CSS_LINK =
  '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.css" crossorigin="anonymous" />';
