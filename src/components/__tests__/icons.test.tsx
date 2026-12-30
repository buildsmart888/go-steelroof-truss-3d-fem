import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import * as icons from '../icons';

const all: Array<[string, icons.IconComponent]> = Object.entries(icons).flatMap(([name, v]) =>
  typeof v === 'function'
    ? [[name, v] as [string, icons.IconComponent]]
    : Object.entries(v).map(([k, c]) => [`${name}.${k}`, c] as [string, icons.IconComponent])
);

describe('icon set', () => {
  it.each(all)('%s renders a decorative svg with a valid viewBox and content', (_name, Icon) => {
    const html = renderToStaticMarkup(createElement(Icon));
    expect(html).toMatch(/^<svg [^>]*viewBox="0 0 \d+ \d+"/);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toMatch(/<(path|circle|g)\b/);
    expect(html).not.toMatch(/NaN|undefined/);
  });

  it('covers every roof shape and truss type', () => {
    expect(Object.keys(icons.ROOF_SHAPE_ICON).sort()).toEqual(['L', 'T', 'free', 'gable', 'hip', 'leanto', 'manila']);
    expect(Object.keys(icons.TRUSS_TYPE_ICON)).toHaveLength(8);
  });
});
