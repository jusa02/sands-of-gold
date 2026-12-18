import fs from 'fs';
import path from 'path';

const distDir = path.resolve('dist');
let html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
const assetsDir = path.join(distDir, 'assets');

let cssContent = '';
let jsContent = '';

for (const f of fs.readdirSync(assetsDir)) {
  const full = path.join(assetsDir, f);
  if (f.endsWith('.css')) {
    cssContent += fs.readFileSync(full, 'utf8') + '\n';
  } else if (f.endsWith('.js')) {
    jsContent += fs.readFileSync(full, 'utf8') + '\n';
  }
}

// Strip external asset tags safely
html = html.replace(/<link[^>]*rel="stylesheet"[^>]*>/g, '');
html = html.replace(/<script[^>]*type="module"[^>]*><\/script>/g, '');

// Inject inline style into <head> and inline script at end of <body> using function replacer (avoids $& bugs)
html = html.replace('</head>', () => `  <style>\n${cssContent}\n  </style>\n</head>`);
html = html.replace('</body>', () => `  <script type="module">\n${jsContent}\n  </script>\n</body>`);

fs.writeFileSync('SandsOfGold.html', html, 'utf8');
console.log(`Bundled SandsOfGold.html (${(html.length / 1024).toFixed(1)} KB)`);
