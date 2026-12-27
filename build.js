import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const bundle = async (entry, define) => (await build({ entryPoints: [entry], bundle: true, minify: true, format: 'iife', write: false, define })).outputFiles[0].text;
const worker = await bundle('src/worker.js');
const main = await bundle('src/main.js', { __WORKER__: JSON.stringify(worker) });
mkdirSync('dist', { recursive: true });
writeFileSync('dist/ruinfall.html', readFileSync('src/page.html', 'utf8') + '<script>' + main.replaceAll('</script', '<\\/script') + '</script>\n');
