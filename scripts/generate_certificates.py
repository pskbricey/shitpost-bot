"""Generate printable first-place certificates from the presentation's award data."""
import argparse
import html
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent

def esc(value):
    return html.escape(str(value), quote=True)

def number(value):
    return f'{value:,.2f}'.rstrip('0').rstrip('.') if isinstance(value, float) else str(value)

def details(award, row):
    metric, title, score = award['metric'], award['name'], row.get('score')
    description = award['description'].split(' · ')[0]
    if title == 'F for Effort':
        return 'For achieving the lowest average Omegaluls per shitpost.<br>The effort was there. Allegedly.', [('1.0', 'Omegaluls / shitpost'), (row['messages'], 'Shitposts'), (row['omegaluls'], 'Total Omegaluls')]
    if metric == 'omegaluls_per_message':
        stats = [(number(score), 'Omegaluls / shitpost'), (row['messages'], 'Shitposts'), (row['omegaluls'], 'Total Omegaluls')]
    elif metric == 'charlies_per_shitpost':
        stats = [(number(score), 'Charlies / shitpost'), (row['messages'], 'Shitposts'), (row['charlies'], 'Total Charlies')]
    elif metric == 'permaban':
        stats = [(number(score), 'Charlies / Omegalul'), (row['charlies'], 'Charlies'), (row['omegaluls'], 'Omegaluls')]
    elif metric == 'charlie_dominated':
        stats = [(score, 'Charlie-dominated posts'), (row['messages'], 'Total shitposts')]
    elif metric == 'reacted_messages':
        stats = [(score, 'Posts with reactions'), (row['messages'], 'Total shitposts')]
    elif metric == 'hits':
        stats = [(score, 'Posts with 20+ Omegaluls'), (row['messages'], 'Total shitposts')]
    elif metric == 'thread_only_share':
        stats = [(f'{score:.0%}', 'Thread-only share'), (row['thread_only_messages'], 'Thread-only messages'), (row['total_messages'], 'Total messages')]
    elif metric == 'worst_run':
        stats = [(score, 'Charlies'), (row['messages'], 'Shitposts in the run'), (row['window_hours'], 'Hour scoring window')]
    elif metric == 'thread_margin':
        stats = [(f'+{number(score)}', 'Omegalul margin'), (row['reply_omegaluls'], 'Reply Omegaluls'), (row['parent_omegaluls'], 'Parent Omegaluls')]
    elif metric == 'one_hit_wonder':
        stats = [(score, 'Omegaluls'), (row['messages'], 'Shitpost')]
    elif metric == 'perfect_play':
        stats = [(0, 'Charlies'), (row['messages'], 'Shitposts'), (row['omegaluls'], 'Omegaluls')]
    elif metric == 'redemption':
        before, after = row['redemption_averages']
        stats = [(f'+{number(score)}', 'Omegaluls / post gained'), (number(before), 'First-half average'), (number(after), 'Second-half average')]
    elif metric == 'elo':
        stats = [(number(score), 'Elo'), (row['messages'], 'Shitposts'), (row['omegaluls'], 'Omegaluls')]
    elif metric == 'manual':
        stats = []
    else:
        label = 'Total reactions' if metric == 'total_reactions' else 'Israel flag reactions' if title == 'Tel Aviv Approves' else 'Charlies' if title == 'Shit Posts' else 'Omegaluls'
        stats = [(score, label)]
    return esc(description), stats

def build(site):
    data = json.loads((site / 'awards.json').read_text())
    output = site / 'certificates'
    output.mkdir(exist_ok=True)
    (output / 'certificates.css').write_text((ROOT / 'certificates/certificates.css').read_text())
    template = (ROOT / 'certificates/certificate.html').read_text()
    records = []
    for award in data['awards']:
        winners = [row for row in award['rows'] if row.get('rank') == 1]
        for row in winners:
            title, name = award['name'], row['name']
            slug = re.sub(r'[^a-z0-9]+', '-', title.lower()).strip('-')
            filename = f'{slug}-{row["user"].lower()}.html'
            citation, stats = details(award, row)
            proof = '<div class="proof" aria-label="Winning statistics">' + ''.join(f'<div class="stat"><strong>{esc(value)}</strong><span>{esc(label)}</span></div>' for value, label in stats) + '</div>' if stats else ''
            values = dict(label=f'{title} certificate awarded to {name}', award=title, name=name,
                          award_class='longest' if len(title)>25 else 'long' if len(title)>18 else '',
                          name_class='longest' if len(name)>24 else 'long' if len(name)>16 else '')
            article = template
            for key, value in values.items():
                article = article.replace('{{'+key+'}}', esc(value))
            article = article.replace('{{citation}}', citation).replace('{{proof}}', proof)
            if len(winners)>1:
                article = article.replace('Presented to</p>', 'Joint first place · Presented to</p>')
            records.append((title, name, filename, article))
    options = '<option value="index.html">All certificates</option>' + ''.join(f'<option value="{esc(file)}">{esc(title)} — {esc(name)}</option>' for title, name, file, _ in records)
    def page(title, articles, current='index.html'):
        select = options.replace(f'value="{current}"', f'value="{current}" selected')
        return f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo+Black&amp;family=Bricolage+Grotesque:wght@400;600;700;800&amp;family=Space+Mono:wght@400;700&amp;display=swap">
<link rel="stylesheet" href="certificates.css"></head><body>
<div class="toolbar"><p><strong>{esc(title)}</strong><br><small>US Letter · Landscape · Black &amp; white</small></p>
<div class="actions"><select aria-label="Choose a certificate" onchange="location.href=this.value">{select}</select>
<button type="button" onclick="window.print()">{'Print all certificates' if current == 'index.html' else 'Print certificate'}</button></div></div>
<main class="viewport">{articles}</main></body></html>'''
    for title, name, filename, article in records:
        (output / filename).write_text(page(f'{title} — {name}', article, filename))
    (output / 'index.html').write_text(page(f'{len(records)} award certificates', '\n'.join(r[3] for r in records)))
    print(f'Generated {len(records)} certificates across {len(set(r[0] for r in records))} awards at {output}')

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site', type=Path, default=ROOT.parent / 'archives/merged-2026-11-30/awards-site')
    build(parser.parse_args().site)
