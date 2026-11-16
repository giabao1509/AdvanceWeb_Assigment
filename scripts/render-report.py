"""Render the controlled Markdown subset in Report.md; standard library only.

Images are embedded so Report.html can be opened offline as one file.
"""
from pathlib import Path
import base64
import hashlib
import html
import mimetypes
import re
import struct
import unicodedata

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / 'Report.md'
source = SOURCE.read_text(encoding='utf-8')
digest = hashlib.sha256(source.encode('utf-8')).hexdigest()
toc = []
ids = set()


def inline(text):
    tokens = []

    def keep(value):
        tokens.append(value)
        return '\x01' + str(len(tokens) - 1) + '\x02'

    text = re.sub(r'`([^`]+)`', lambda m: keep('<code>' + html.escape(m[1]) + '</code>'), text)
    text = re.sub(r'\[([^\]]+)\]\(([^)]+)\)', lambda m: keep('<a href="' + html.escape(m[2], quote=True) + '">' + inline(m[1]) + '</a>'), text)
    text = html.escape(text)
    text = re.sub(r'\*\*([^*]+)\*\*', r'<strong>\1</strong>', text)
    text = re.sub(r'\*([^*]+)\*', r'<em>\1</em>', text)
    return re.sub(r'\x01(\d+)\x02', lambda m: tokens[int(m[1])], text)


def slug(text):
    value = unicodedata.normalize('NFKD', text.lower().replace('đ', 'd'))
    value = ''.join(c for c in value if not unicodedata.combining(c))
    value = re.sub('[^a-z0-9]+', '-', value).strip('-')
    if value in ids:
        raise ValueError('Duplicate heading: ' + text)
    ids.add(value)
    return value


def picture(match):
    caption, path = match.groups()
    asset = (ROOT / path).resolve()
    if not asset.is_relative_to(ROOT / 'docs' / 'report-assets'):
        raise ValueError('Report image outside assets: ' + path)
    name = html.escape(caption)
    if asset.suffix == '.svg':
        content = asset.read_text(encoding='utf-8')
        scope = asset.stem + '-root'
        content = content.replace('<svg ', '<svg id="' + scope + '" ', 1)

        def scoped_style(match):
            rules = []
            for rule in match[1].split('}'):
                if '{' not in rule:
                    continue
                selectors, body = rule.split('{', 1)
                selectors = ','.join('#' + scope + ' ' + s.strip() for s in selectors.split(','))
                rules.append(selectors + '{' + body + '}')
            return '<style>' + ''.join(rules) + '</style>'

        content = re.sub(r'<style>(.*?)</style>', scoped_style, content, flags=re.S)
        figure_class = 'diagram'
    else:
        mime = mimetypes.guess_type(asset)[0]
        image_bytes = asset.read_bytes()
        data = base64.b64encode(image_bytes).decode('ascii')
        url = 'data:' + mime + ';base64,' + data
        width, height = struct.unpack('>II', image_bytes[16:24]) if asset.suffix == '.png' else (0, 0)
        dimensions = f' width="{width}" height="{height}"' if width else ''
        content = '<img src="' + url + '" alt="' + name + '" loading="eager"' + dimensions + '>'
        if asset.name == 'replay.png':
            content = '<div class="capture-crop">' + content + '</div>'
        figure_class = 'capture focus-capture' if asset.name == 'replay.png' else 'capture'
    return '<figure class="' + figure_class + '">' + content + '<figcaption>' + name + '<button class="zoom" type="button">Xem lớn</button></figcaption></figure>'


lines = source.splitlines()
blocks = []
i = 0
while i < len(lines):
    line = lines[i]
    if not line.strip():
        i += 1
        continue
    heading = re.match(r'^(#{1,3}) (.+)$', line)
    image = re.fullmatch(r'!\[([^\]]*)\]\(([^)]+)\)', line)
    if heading:
        level, title = len(heading[1]), heading[2]
        anchor = slug(title)
        blocks.append(f'<h{level} id="{anchor}">' + inline(title) + f'</h{level}>')
        if level == 2:
            toc.append((anchor, title))
        i += 1
    elif image:
        blocks.append(picture(image))
        i += 1
    elif line.startswith('```'):
        code = []
        i += 1
        while i < len(lines) and not lines[i].startswith('```'):
            code.append(lines[i])
            i += 1
        if i == len(lines):
            raise ValueError('Unclosed code fence')
        blocks.append('<pre><code>' + html.escape('\n'.join(code)) + '</code></pre>')
        i += 1
    elif line.startswith('|'):
        rows = []
        while i < len(lines) and lines[i].startswith('|'):
            rows.append([c.strip() for c in lines[i].strip().strip('|').split('|')])
            i += 1
        if len(rows) < 2 or not all(re.fullmatch(r':?-+:?', c) for c in rows[1]):
            raise ValueError('Invalid Markdown table')
        if any(len(row) != len(rows[0]) for row in rows):
            raise ValueError('Inconsistent table columns')
        table_class = ' class="api-table' + (' grouped' if len(rows[0]) == 3 else '') + '"' if 'Endpoint' in rows[0] else ''
        container_class = 'table-scroll keep-print' if len(rows) <= 8 else 'table-scroll'
        table = '<div class="' + container_class + '"><table' + table_class + '><thead><tr>'
        table += ''.join('<th>' + inline(c) + '</th>' for c in rows[0])
        table += '</tr></thead><tbody>'
        for row in rows[2:]:
            table += '<tr>' + ''.join('<td>' + inline(c) + '</td>' for c in row) + '</tr>'
        blocks.append(table + '</tbody></table></div>')
    elif re.match(r'^\d+\. ', line) or line.startswith('- '):
        ordered = bool(re.match(r'^\d+\. ', line))
        tag = 'ol' if ordered else 'ul'
        start = int(re.match(r'^(\d+)\.', line)[1]) if ordered else 1
        list_attribute = ' start="' + str(start) + '"' if ordered and start != 1 else ''
        pattern = r'^\d+\. (.*)$' if ordered else r'^- (.*)$'
        items = []
        while i < len(lines) and (item := re.match(pattern, lines[i])):
            items.append('<li>' + inline(item[1]) + '</li>')
            i += 1
        blocks.append('<' + tag + list_attribute + '>' + ''.join(items) + '</' + tag + '>')
    elif line.startswith('> '):
        blocks.append('<blockquote><p>' + inline(line[2:]) + '</p></blockquote>')
        i += 1
    else:
        paragraph = []
        while i < len(lines) and lines[i].strip():
            paragraph.append(lines[i])
            i += 1
        text = ' '.join(paragraph)
        paragraph_class = ' class="phase-heading"' if re.fullmatch(r'\*\*[^*]+\*\*', text) else ''
        blocks.append('<p' + paragraph_class + '>' + inline(text) + '</p>')

grouped_blocks = []
in_decision = False
for block in blocks:
    if block.startswith('<h3') or block.startswith('<h2'):
        if in_decision:
            grouped_blocks.append('</section>')
            in_decision = False
        if re.match(r'<h3 id="7-\d-', block):
            grouped_blocks.append('<section class="decision-block">')
            in_decision = True
    grouped_blocks.append(block)
if in_decision:
    grouped_blocks.append('</section>')
blocks = grouped_blocks

style = r'''
:root{--ink:#24334a;--muted:#5e6e82;--line:#dce3ed;--blue:#315bc9;--paper:#fff;--wash:#f4f6fa}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:30px}body{margin:0;color:var(--ink);background:var(--wash);font:16px/1.75 "Segoe UI",Arial,sans-serif}
.shell{max-width:1390px;margin:auto;display:grid;grid-template-columns:250px minmax(0,1fr);gap:40px;padding:36px 32px 60px}aside{position:sticky;top:28px;height:max-content;padding:12px 0}.brand{font-size:28px;font-weight:800;letter-spacing:-1px}.brand span{color:var(--blue)}.subtitle{color:var(--muted);font-size:13px;margin:0 0 22px}.toc{display:grid;gap:7px}.toc a{color:var(--muted);text-decoration:none;font-size:14px;padding:6px 10px;border-left:2px solid transparent}.toc a:hover,.toc a:focus{color:var(--blue);border-color:var(--blue);background:#eaf0fc}.tools{display:flex;gap:12px;margin-top:25px;align-items:center}.tools button{border:1px solid var(--line);background:white;color:var(--ink);border-radius:8px;padding:9px 12px;cursor:pointer;font:inherit;font-size:13px}.tools a{font-size:13px}
article{min-width:0;background:var(--paper);padding:45px 48px;border:1px solid var(--line);border-radius:16px;box-shadow:0 8px 32px #26364c05}h1{font-size:36px;line-height:1.25;letter-spacing:-1px;margin:0 0 18px}h2{font-size:25px;line-height:1.4;margin:50px 0 18px;padding-top:26px;border-top:1px solid var(--line)}h3{font-size:19px;line-height:1.5;margin:32px 0 12px}h1+p{font-size:17px;color:var(--muted);margin-bottom:32px}p{margin:12px 0 18px}a{color:var(--blue);overflow-wrap:anywhere}strong{font-weight:650}code{font:0.86em/1.5 Consolas,monospace;background:#f0f3f8;border-radius:4px;padding:2px 4px;overflow-wrap:anywhere}pre{padding:18px;background:#f0f3f8;white-space:pre-wrap;overflow-wrap:anywhere}pre code{padding:0}ol,ul{padding-left:27px;margin:14px 0 22px}li{padding-left:5px;margin:8px 0}li::marker{font-weight:700;color:var(--blue)}blockquote{border-left:3px solid var(--blue);margin:20px 0;padding:5px 18px;background:#f4f7ff}
.table-scroll{overflow-x:auto;margin:18px 0 25px}table{border-collapse:collapse;width:100%;font-size:14px;line-height:1.65}th{text-align:left;background:#edf2fa;color:#283d5e;font-weight:650}th,td{border:1px solid var(--line);padding:11px 12px;vertical-align:top}td:first-child{font-weight:550}tbody tr:nth-child(even){background:#fafbfd}table code{font-size:0.88em}figure{margin:24px 0 28px}figure svg,figure img{width:100%;height:auto;display:block}.diagram{padding:0}.capture{border:1px solid var(--line);border-radius:10px;overflow:hidden}.capture img{background:var(--wash)}.focus-capture img{aspect-ratio:1.07;object-fit:cover;object-position:bottom}figcaption{font-size:13px;line-height:1.6;color:var(--muted);padding:10px 13px;background:#f8fafc}.diagram figcaption{background:transparent;padding-left:0}.footer{font-size:12px;color:var(--muted);border-top:1px solid var(--line);margin-top:42px;padding-top:16px}
.zoom{border:0;color:var(--blue);background:transparent;font:inherit;text-decoration:underline;cursor:pointer;margin-left:12px}dialog{width:min(1200px,96vw);max-width:96vw;max-height:94vh;border:1px solid var(--line);border-radius:12px;padding:16px}dialog::backdrop{background:#14243bd9}.zoom-head{display:flex;justify-content:space-between;align-items:center;gap:18px;padding:0 0 12px}.zoom-head p{margin:0;font-size:14px}.zoom-head button{padding:8px 14px;flex:none;background:#edf2fa;border:1px solid var(--line);border-radius:6px;color:var(--ink);cursor:pointer}.zoom-content{overflow:auto;max-height:78vh}.zoom-content img{display:block;width:1100px;max-width:none;height:auto}
.api-table{table-layout:fixed}.api-table th:first-child{width:52%}.api-table.grouped th:first-child{width:15%}.api-table.grouped th:nth-child(2){width:50%}td{overflow-wrap:anywhere}
.capture-crop{position:relative;aspect-ratio:900/1100;overflow:hidden}.focus-capture .capture-crop img{position:absolute;width:160%;height:auto;max-width:none;max-height:none;left:-52.2222%;top:-113.6364%;aspect-ratio:auto;object-fit:fill}
@media(max-width:1000px){.shell{grid-template-columns:190px minmax(0,1fr);gap:22px;padding:24px 20px}article{padding:30px}h1{font-size:30px}}
@media(max-width:760px){.shell{display:block;padding:18px 12px}aside{position:static;padding:8px 8px 22px}.subtitle{margin-bottom:12px}.toc{grid-template-columns:1fr 1fr;gap:2px}.toc a{font-size:12px;padding:5px 4px}.tools{margin-top:12px}article{padding:25px 18px;border-radius:12px}h1{font-size:28px}h2{font-size:23px;margin-top:36px}body{font-size:15px}.table-scroll table{min-width:580px}th,td{padding:9px}figure.diagram{overflow-x:auto}figure.diagram svg{min-width:800px}.focus-capture img{aspect-ratio:0.8}figcaption{font-size:12px}}
@page{size:A4;margin:15mm 14mm 16mm}
@media print{html{scroll-behavior:auto}body{font:10pt/1.5 "Segoe UI",Arial,sans-serif;background:white;color:#1e2a3c}.shell{display:block;max-width:none;padding:0}aside,.zoom,dialog{display:none}article{padding:0;border:0;border-radius:0;box-shadow:none}h1{font-size:24pt}h2{font-size:16pt;margin:22pt 0 10pt;padding-top:12pt}h3{font-size:12pt;margin:18pt 0 7pt}h1+p{font-size:11pt;margin-bottom:18pt}h1,h2,h3{break-after:avoid}p,li{orphans:3;widows:3}p{margin:8pt 0 11pt}ol,ul{margin:9pt 0 13pt}li{margin:5pt 0}.table-scroll{overflow:visible;margin:10pt 0 15pt}table{font-size:8.5pt;line-height:1.45;min-width:0!important}th,td{padding:6pt 7pt}thead{display:table-header-group}tr{break-inside:avoid}figure{break-inside:avoid;margin:14pt 0}figure.diagram svg{min-width:0;max-height:225mm}figure img{max-height:210mm;object-fit:contain}.focus-capture img{max-height:none;aspect-ratio:1.07;object-fit:cover}figcaption{font-size:8pt;padding:6pt 8pt}a{text-decoration:none;color:inherit}.footer{font-size:8pt}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
@media print{.keep-print,.decision-block{break-inside:avoid}.phase-heading{break-after:avoid}.footer{display:none}.focus-capture .capture-crop{width:168mm;max-width:100%;margin:auto}.capture-crop img{aspect-ratio:auto}}
'''
navigation = ''.join('<a href="#' + anchor + '">' + html.escape(title) + '</a>' for anchor, title in toc)
document = '''<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>briefly. — Báo cáo hệ thống</title><meta name="report-source-sha256" content="''' + digest + '''"><style>''' + style + '''</style></head><body>
<div class="shell"><aside><div class="brand">briefly<span>.</span></div><p class="subtitle">Báo cáo hệ thống · Block 08<br>Ngày 16/11/2026</p><nav class="toc" aria-label="Mục lục">''' + navigation + '''</nav><div class="tools"><button type="button" id="print">In / Lưu PDF</button><a href="README.md">Cách chạy</a></div></aside>
<article>''' + '\n'.join(blocks) + '''<p class="footer">Report.md là nội dung gốc. Bản HTML được tạo tự động, đã nhúng sơ đồ và ảnh để đọc offline.</p></article></div>
<dialog id="image-viewer" aria-labelledby="zoom-title"><div class="zoom-head"><p id="zoom-title"></p><button id="close-zoom" type="button">Đóng</button></div><div class="zoom-content"><img id="zoom-image" alt=""></div></dialog>
<script>
document.getElementById('print').addEventListener('click',()=>window.print());
const viewer=document.getElementById('image-viewer'),image=document.getElementById('zoom-image');
document.querySelectorAll('.zoom').forEach(button=>button.addEventListener('click',()=>{
 const figure=button.closest('figure'),svg=figure.querySelector('svg');
 image.src=svg?'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg)):figure.querySelector('img').src;
 image.alt=svg?svg.querySelector('title').textContent:figure.querySelector('img').alt;
 document.getElementById('zoom-title').textContent=image.alt;
 viewer.showModal();
}));
document.getElementById('close-zoom').addEventListener('click',()=>viewer.close());
</script></body></html>'''
(ROOT / 'Report.html').write_text(document, encoding='utf-8', newline='\n')
print(f'Rendered Report.html: {len(toc)} sections, {len(re.findall(r"<figure", document))} figures; source SHA-256 {digest}')
