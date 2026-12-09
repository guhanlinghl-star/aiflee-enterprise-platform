// Presentation-only injection: keep generated report contents and API behavior intact.
import { basename } from 'node:path';
const PAGES = new Set(['insight-report.html', 'talent-report.html']);
export function enhanceReportHTML(file, source) {
  if (!PAGES.has(basename(file))) return source;
  const wasBuffer = Buffer.isBuffer(source);
  let html = wasBuffer ? source.toString('utf8') : String(source);
  if (!html.includes('lib/report-page-navigation.css')) html = html.replace('</body>', '<link rel="stylesheet" href="lib/report-page-navigation.css?v=20261110">\n</body>');
  if (!html.includes('lib/report-page-navigation.js')) html = html.replace('</body>', '<script src="lib/report-page-navigation.js?v=20261110"></script>\n</body>');
  return wasBuffer ? Buffer.from(html, 'utf8') : html;
}
