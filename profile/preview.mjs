// Local preview: node profile/preview.mjs, then open the link it prints.
// Shows every card in light and dark at GitHub's README width.
import { createServer } from 'node:http';
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

export async function previewHtml(cardBase = '../cards/') {
  const readme = await readFile(path.join(root, 'README.md'), 'utf8');
  // keep the README's own layout, and force one theme per column
  const body = readme.replace(/<!--.*?-->/gs, '').replace(/<div align="center">|<\/div>/g, '')
    .split(/\n{2,}/).map((b) => b.trim()).filter(Boolean).map((b) => `<p>${b}</p>`).join('\n');
  const col = (theme) => body
    .replace(/<source media="\(prefers-color-scheme: dark\)" srcset="[^"]+">/g, '')
    .replace(/src="profile\/cards\/([^"]+)-light\.svg"/g, (_, id) => `src="${cardBase}${id}-${theme}.svg"`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Profile cards preview</title>
<style>
body{margin:0;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#888}
.wrap{display:flex;flex-wrap:wrap;gap:24px;justify-content:center;padding:24px}
.col{width:min(100%,830px);box-sizing:border-box;padding:24px 32px;border-radius:10px;text-align:center}
.col p{margin:0 0 16px}.col img{max-width:100%;vertical-align:top}
.light{background:#ffffff;color:#1f2328}.dark{background:#0d1117;color:#e6edf3}
h2{margin:0 0 16px;font-size:14px;font-weight:600;text-align:left}
</style></head><body><div class="wrap">
<section class="col dark"><h2>GitHub dark mode</h2>${col('dark')}</section>
<section class="col light"><h2>GitHub light mode</h2>${col('light')}</section>
</div></body></html>
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await mkdir(path.join(here, 'preview'), { recursive: true });
  await writeFile(path.join(here, 'preview', 'index.html'), await previewHtml('../cards/'));
  const types = { '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml' };
  const port = Number(process.env.PORT || 4173);
  createServer(async (req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(root, url === '/' ? 'profile/preview/index.html' : url);
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    try {
      const buf = await readFile(file);
      res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }).end(buf);
    } catch { res.writeHead(404).end('Not found'); }
  }).listen(port, () => console.log(`Preview: http://localhost:${port}/`));
}
