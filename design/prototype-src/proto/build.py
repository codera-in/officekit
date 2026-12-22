"""Bundle the prototype into one self-contained HTML file for the code owner."""
import json, re, sys
from pathlib import Path

HERE = Path(__file__).parent
SCRATCH = HERE.parent
REPO = HERE.parents[2]
import os
OUT = Path(os.environ.get('OUT') or REPO / 'design/mocks/officekit-app-prototype.html')
INTRO = REPO / 'ui/intro'


def js_json(value):
    # JSON safe inside <script> and invisible to the mock button checker (no raw "<").
    return json.dumps(value, ensure_ascii=False).replace('<', '\\u003c').replace('>', '\\u003e').replace('\u2028', '\\u2028')


def intro_page():
    # The app's own first-open page (ui/intro), in one piece. It borrows the prototype's styles and fonts as it opens.
    page = (INTRO / 'intro.html').read_text()
    screens = {n: (INTRO / 'screens' / f'{n}.html').read_text() for n in ('voice', 'mask', 'shot', 'invoice', 'storage')}
    script = f'const SCREENS={js_json(screens)};\n' + (INTRO / 'sound.js').read_text() + (INTRO / 'intro.js').read_text()
    if '</script' in script.lower():
        sys.exit('ui/intro: contains text the page cannot embed; write <\\/script')
    borrow = "<script>for(const n of parent.document.querySelectorAll('head style,head link')) document.head.append(n.cloneNode(true));</script>"
    for tag, inline in (('<link rel="stylesheet" href="officekit-app.css">', borrow),
                        ('<link rel="stylesheet" href="officekit-intro.css">', ''),
                        ('<script src="officekit-intro.js"></script>', f'<script>{script}</script>'),
                        ('<body>', f'<body>\n<style>{(INTRO / "intro.css").read_text()}</style>')):
        if page.count(tag) != 1:
            sys.exit(f'ui/intro/intro.html: expected one {tag}')
        page = page.replace(tag, inline)
    return page


def main():
    tools = [{k: t[k] for k in ('id', 'n', 'c', 'd', 'free')} for t in json.loads((SCRATCH / 'tools.json').read_text())]
    search = json.loads((SCRATCH / 'search.json').read_text())
    intro = intro_page()
    defs = re.search(r'<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>.*?</defs></svg>', (REPO / 'index.html').read_text(), re.S).group(0)
    specs = '\n'.join((SCRATCH / 'specs' / f).read_text() for f in sorted(p.name for p in (SCRATCH / 'specs').glob('specs-*.js')))
    parity_js = sorted(p.name for p in HERE.glob('parity-*.js'))
    order = ['core.js', 'render.js', 'bespoke.js', 'extras.js', 'newtools.js', 'colorreader.js', *parity_js, 'polish.js', 'notes.js', 'main.js', 'intro-host.js']
    app = '\n'.join((HERE / f).read_text() for f in order)
    css = '\n'.join((HERE / f).read_text() for f in ['base.css', *sorted(p.name for p in HERE.glob('parity-*.css')), 'polish.css', 'refine.css'])
    for name, src in (('specs', specs), ('app', app)):
        if re.search(r'<div class="(?:v2-)?frame', src) or '</script' in src.lower():
            bad = [f for f in (order if name == 'app' else ['specs']) if name != 'app' or '</script' in (HERE / f).read_text().lower() or re.search(r'<div class="(?:v2-)?frame', (HERE / f).read_text())]
            sys.exit(f'{name}: contains text the page cannot embed ({", ".join(bad)}); write <\\/script')
    html = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OfficeKit · interactive prototype for review</title>
<meta name="claude:search" content="An interactive prototype of a Mac toolbox app, shown on a mock macOS desktop. Reviewers click through every screen: a live system dashboard, around 170 tool pages, a keyboard launcher, clipboard history, settings, licence activation and AI agent setup. Light and dark themes, with a licence-state switch to compare the free and full versions.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400..700&family=Instrument+Sans:wght@400..700&family=Spline+Sans+Mono:wght@400;500&display=swap">
<style>
{css}
</style>
<script>
const TOOLS={js_json(tools)};
const SEARCH={js_json(search)};
const INTRO_HTML={js_json(intro)};
const SPECS={{}};
function SPEC(s){{ SPECS[s.id]=s; }}
{specs}
document.addEventListener('DOMContentLoaded',()=>{{
{app}
}});
</script>
</head>
<body>
{defs}
{(HERE / 'body.html').read_text()}
</body>
</html>
'''
    OUT.write_text(html)
    print(OUT, len(html) // 1024, 'KB')


main()
