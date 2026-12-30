import regular from '@fontsource/sarabun/files/sarabun-thai-400-normal.woff2?url';
import bold from '@fontsource/sarabun/files/sarabun-thai-700-normal.woff2?url';
import latin from '@fontsource/sarabun/files/sarabun-latin-400-normal.woff2?url';
import latinBold from '@fontsource/sarabun/files/sarabun-latin-700-normal.woff2?url';

const readUrl = async (url: string) => {
  const blob = await (await fetch(url)).blob();
  return new Promise<string>((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(String(r.result));
    r.onerror = () => fail(r.error);
    r.readAsDataURL(blob);
  });
};

/** A picture drawn from SVG text cannot use the fonts of the page, so they go into it */
let fonts: Promise<string> | undefined;
const fontCss = () =>
  (fonts ??= Promise.all([regular, bold, latin, latinBold].map(readUrl))
    .then((f) => f.map((src, i) => `@font-face{font-family:Sarabun;font-weight:${i % 2 ? 700 : 400};src:url(${src}) format("woff2");unicode-range:${i < 2 ? 'U+0E00-0E7F,U+200B-200D,U+25CC' : 'U+0000-00FF,U+2000-206F,U+2190-22FF'}}`).join(''))
    .catch(() => ''));

/** PNG of a picture, `scale` times its size on screen */
export async function svgToPng(svg: string, scale = 2.5): Promise<Uint8Array> {
  const box = /viewBox="([^"]+)"/.exec(svg)?.[1].split(/[\s,]+/).map(Number) ?? [0, 0, 660, 300];
  const [w, h] = [box[2], box[3]];
  const head = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.join(' ')}" width="${w * scale}" height="${h * scale}" font-family="Sarabun, sans-serif"><style>${await fontCss()}</style>`;
  const url = URL.createObjectURL(new Blob([svg.replace(/^<svg[^>]*>/, head)], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [Math.round(w * scale), Math.round(h * scale)];
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
    if (!png) throw new Error('PNG');
    return new Uint8Array(await png.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}
