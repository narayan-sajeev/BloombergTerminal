// Builds market-terminal.html: one self-contained file with React, the app and the styles inlined.
// Usage: npm install && npm run build
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';

const result = await build({
  entryPoints: ['src/main.jsx'], bundle: true, minify: true, format: 'iife', target: 'es2020', write: false,
  jsx: 'automatic', legalComments: 'eof', define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning',
});
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = readFileSync('src/styles.css', 'utf8');
const html = readFileSync('src/index.html', 'utf8').replace('/*CSS*/', () => css).replace('/*JS*/', () => js);
writeFileSync('market-terminal.html', html);
console.log(`market-terminal.html written (${(html.length / 1024).toFixed(0)} KB)`);
