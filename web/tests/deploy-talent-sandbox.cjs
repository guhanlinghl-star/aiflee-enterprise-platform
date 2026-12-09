'use strict';
// Targeted deployment: never deploy unrelated work from the shared app.html.
const fs = require('node:fs');
const path = require('node:path');
const source = path.resolve(__dirname, '..');
const site = '/Users/ghl/Library/Application Support/AIFLEE/site';
const assets = ['lib/talent-arena.css', 'lib/talent-arena.js'];
function sandboxBlock(html) {
  const start = html.indexOf('<section id="sandbox"');
  if (start < 0) throw Error('Sandbox section not found');
  const tags = /<\/?section\b[^>]*>/g;
  tags.lastIndex = start;
  let depth = 0, match;
  while ((match = tags.exec(html))) {
    depth += match[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return { start, end: tags.lastIndex, text: html.slice(start, tags.lastIndex) };
  }
  throw Error('Unbalanced sandbox sections');
}
const target = path.resolve(site, 'app.html');
const original = fs.readFileSync(target, 'utf8');
const fresh = sandboxBlock(fs.readFileSync(path.join(source, 'app.html'), 'utf8'));
for (const id of ['taCanvas', 'taPeople', 'taHeads', 'taRoster', 'taMap']) {
  if (!fresh.text.includes('id="' + id + '"')) throw Error('Missing required sandbox control: ' + id);
}
const prior = sandboxBlock(original);
let updated = original.slice(0, prior.start) + fresh.text + original.slice(prior.end);
const version = '20261110-arena2';
// 旧版沙盘资源引用替换为新版泳道沙盘；其它页面内容保持不变。
updated = updated.replace(/<link rel="stylesheet" href="\/lib\/talent-(?:sandbox|arena)\.css[^"]*">/, '<link rel="stylesheet" href="/lib/talent-arena.css?v=' + version + '">');
updated = updated.replace(/<script src="\/lib\/talent-battle-model\.js[^"]*"><\/script>\n?/g, '');
updated = updated.replace(/<script src="\/lib\/talent-(?:sandbox|arena)\.js[^"]*"><\/script>/, '<script src="/lib/talent-arena.js?v=' + version + '"></script>');
if (!updated.includes('/lib/talent-arena.css') || !updated.includes('/lib/talent-arena.js') || !updated.includes('/vendor/three.min.js')) throw Error('Asset references incomplete in live page');
if (!process.argv.includes('--apply')) {
  console.log('VALIDATED: sandbox HTML boundary and three assets; use --apply to deploy.');
  process.exit(0);
}
const backup = path.join(source, 'backups', 'sandbox-battle-' + new Date().toISOString().replace(/[:.]/g, '-'));
fs.mkdirSync(backup, { recursive: true });
for (const file of ['app.html', ...assets]) {
  const destination = path.resolve(site, file);
  if (!destination.startsWith(site + path.sep)) throw Error('Invalid deployment target: ' + destination);
  if (fs.existsSync(destination)) {
    const saved = path.join(backup, file);
    fs.mkdirSync(path.dirname(saved), { recursive: true });
    fs.copyFileSync(destination, saved);
  }
}
if (fs.readFileSync(target, 'utf8') !== original) throw Error('Live app changed concurrently; re-run with latest content.');
for (const file of assets) fs.copyFileSync(path.join(source, file), path.resolve(site, file));
fs.writeFileSync(target, updated);
console.log('DEPLOYED: sandbox section + three assets; all unrelated page content preserved.');
console.log('BACKUP:', backup);
