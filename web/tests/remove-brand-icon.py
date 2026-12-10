from pathlib import Path
import re
root = Path('/Users/ghl/Desktop/AI人力资源产品')
files = ['web/app.html','web/talent-report.html','web/insight-report.html','web/lib/report-workspace.js','web/lib/report-page-navigation.js','web/tests/build-report-preview.cjs','web/tests/rebrand-workbench.cjs','output/AI人力资源工作台_全报告交互预览.html','output/AIFLEE_全报告交互预览.html']
for relative in files:
    p = root / relative
    before = p.read_text()
    after = re.sub(r'<svg\b.*?</svg>', lambda m: '' if 'hrFace' in m[0] else m[0], before, flags=re.S)
    after = re.sub(r'<img\b[^>]*src="lib/workbench-icon\.svg"[^>]*>', '', after)
    after = re.sub(r'<link\b[^>]*href="lib/workbench-icon\.svg"[^>]*>\s*', '', after)
    if relative.endswith('rebrand-workbench.cjs'):
        after = after.replace("const icon=fs.readFileSync(path.join(root,'lib/workbench-icon.svg'),'utf8').trim();", "const icon=''; // Icon feature cancelled; keep the text brand only.")
        after = after.replace('original SVG icon embedded.', 'text-only brand preserved.')
    assert 'hrFace' not in after and 'lib/workbench-icon.svg' not in after, relative
    if before != after:
        p.write_text(after)
        print('Removed icon references:', relative)
# Delete only the explicitly named assets and cancelled icon-specific scripts.
for p in [Path('/Users/ghl/Desktop/AI人力资源产品/web/lib/workbench-icon.svg'),Path('/Users/ghl/Desktop/AI人力资源产品/output/AI人力资源工作台_图标.png'),Path('/Users/ghl/Desktop/AI人力资源产品/web/tests/update-spatial-icon.cjs'),Path('/Users/ghl/Desktop/AI人力资源产品/web/tests/spatial-icon.test.cjs')]:
    assert p.is_absolute() and p.resolve() == p, f'Unexpected resolved path: {p}'
    print('Verified exact deletion target:', p)
    if p.exists():
        p.unlink()
print('PASS: icon feature removed; report content and text titles retained.')
