#!/usr/bin/env python3
"""Build one static page per hill in hills.json, an A-to-Z index, and the sitemap.

Run from the repository root:  python3 tools/build_hill_pages.py
"""
import html
import json
import math
import os
import re
import unicodedata
import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = "https://summitapp.uk"
OUT = os.path.join(ROOT, "hills")

LIST_NAMES = {"M": "Munro", "MT": "Munro Top", "C": "Corbett", "G": "Graham",
              "D": "Donald", "W": "Wainwright", "Ma": "Marilyn", "F": "Furth", "H": "Hewitt",
              "N": "Nuttall", "B": "Birkett", "WO": "Outlying Wainwright", "Sy": "Synge"}
LIST_ORDER = ["M", "C", "G", "D", "F", "W", "WO", "H", "N", "B", "Sy", "MT", "Ma"]
LIST_PAGES = {"M": "/munro-tracker.html", "C": "/corbett-tracker.html",
              "W": "/wainwright-tracker.html", "Ma": "/marilyn-tracker.html"}
COUNTRIES = {"S": "Scotland", "E": "England", "W": "Wales", "I": "Ireland",
             "M": "the Isle of Man", "ES": "the England–Scotland border"}

LIST_INFO = {
    "M": ("munros", "Munros", "Scottish mountains over 3,000 feet (914.4 m). Sir Hugh Munro drew up the first list in 1891, and the Scottish Mountaineering Club keeps it today. Climbing them all is called compleating."),
    "MT": ("munro-tops", "Munro Tops", "Summits in Scotland over 3,000 feet that are not separate enough from a neighbour to count as Munros in their own right. The Scottish Mountaineering Club lists them alongside the Munros."),
    "C": ("corbetts", "Corbetts", "Scottish hills between 2,500 and 3,000 feet (762 to 914.4 m) with a drop of at least 500 feet (152.4 m) on every side. John Rooke Corbett compiled the list."),
    "G": ("grahams", "Grahams", "Scottish hills from about 600 m up to 2,500 feet (762 m), each with at least 150 m of drop on every side. The list is named after Fiona Torbet, née Graham."),
    "D": ("donalds", "Donalds", "Hills in the Scottish Lowlands of 2,000 feet (610 m) or more, first listed by Percy Donald. This page shows the main hills; the full list also counts some subsidiary tops."),
    "F": ("furths", "Furths", "The 3,000-foot mountains of England, Wales and Ireland, \u2018furth\u2019 of (outside) Scotland. Many Munro baggers climb them to finish the full set."),
    "W": ("wainwrights", "Wainwrights", "The 214 Lake District fells described by Alfred Wainwright in his seven Pictorial Guides to the Lakeland Fells, published from 1955 to 1966."),
    "WO": ("outlying-wainwrights", "Outlying Wainwrights", "The summits in Wainwright's The Outlying Fells of Lakeland (1974): the lower hills around the edge of the Lake District."),
    "H": ("hewitts", "Hewitts", "Hills in England, Wales and Ireland at least 2,000 feet (609.6 m) high with at least 30 m of drop all round. The name stands for Hills in England, Wales and Ireland over Two Thousand feet."),
    "N": ("nuttalls", "Nuttalls", "Hills in England and Wales at least 2,000 feet (609.6 m) high with at least 15 m of drop, listed by John and Anne Nuttall."),
    "B": ("birketts", "Birketts", "The Lake District summits over 1,000 feet (304.8 m) in Bill Birkett's Complete Lakeland Fells."),
    "Sy": ("synges", "Synges", "The Lake District summits in Tim Synge's book The Synges, revised in 2025."),
    "Ma": ("marilyns", "Marilyns", "Hills of any height with at least 150 m of drop on every side, defined by Alan Dawson in The Relative Hills of Britain (1992). The list now also covers Ireland and the Isle of Man."),
}


def list_url(code):
    return f"/lists/{LIST_INFO[code][0]}.html"


def rm(x):
    """Round half up (Python's round() rounds 1344.5 down to 1344)."""
    return int(math.floor(x + 0.5))


def rank_words(n):
    return "highest" if n == 1 else f"{ordinal(n)} highest"


def ordinal(n):
    suf = "th" if 10 <= n % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suf}"


def build_ranks(hills):
    ranks, totals = {}, {}
    for code in LIST_INFO:
        hs = sorted((h for h in hills if code in h["lists"]), key=lambda h: -h["height"])
        totals[code] = len(hs)
        for h in hs:
            ranks[(code, h["id"])] = 1 + sum(1 for o in hs if o["height"] > h["height"])
    return ranks, totals


HEAD_LOGO = '<img src="/img/brand/summit-badge.svg" alt="" width="28" height="28" style="border-radius:50%"/>'


def slug(h):
    s = unicodedata.normalize("NFD", h["name"])
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return f"{s}-{h['id']}"


def esc(s):
    return html.escape(str(s), quote=True)


def region_name(r):
    return re.sub(r"^\w+:\s*", "", r)


def section(r):
    m = re.match(r"^(\w+):", r)
    return m.group(1) if m else None


def km(h1, h2):
    R = 6371.0
    p1, p2 = math.radians(h1["lat"]), math.radians(h2["lat"])
    dp, dl = p2 - p1, math.radians(h2["lng"] - h1["lng"])
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(a))


def osgb_ref(lat, lng):
    """WGS84 lat/lng -> 10-figure-ish OS grid reference (6 figures, ~5 m accuracy)."""
    # WGS84 -> cartesian
    a, b = 6378137.0, 6356752.3141
    e2 = 1 - (b * b) / (a * a)
    phi, lam = math.radians(lat), math.radians(lng)
    nu = a / math.sqrt(1 - e2 * math.sin(phi) ** 2)
    x = nu * math.cos(phi) * math.cos(lam)
    y = nu * math.cos(phi) * math.sin(lam)
    z = (1 - e2) * nu * math.sin(phi)
    # Helmert WGS84 -> OSGB36
    tx, ty, tz = -446.448, 125.157, -542.060
    s = 20.4894e-6
    rx, ry, rz = [math.radians(v / 3600) for v in (-0.1502, -0.2470, -0.8421)]
    x2 = tx + (1 + s) * x + (-rz) * y + (ry) * z
    y2 = ty + (rz) * x + (1 + s) * y + (-rx) * z
    z2 = tz + (-ry) * x + (rx) * y + (1 + s) * z
    # cartesian -> Airy 1830 lat/lng
    a, b = 6377563.396, 6356256.909
    e2 = 1 - (b * b) / (a * a)
    p = math.hypot(x2, y2)
    phi = math.atan2(z2, p * (1 - e2))
    for _ in range(10):
        nu = a / math.sqrt(1 - e2 * math.sin(phi) ** 2)
        phi = math.atan2(z2 + e2 * nu * math.sin(phi), p)
    lam = math.atan2(y2, x2)
    # Transverse Mercator
    F0, phi0, lam0 = 0.9996012717, math.radians(49), math.radians(-2)
    N0, E0 = -100000, 400000
    n = (a - b) / (a + b)
    nu = a * F0 / math.sqrt(1 - e2 * math.sin(phi) ** 2)
    rho = a * F0 * (1 - e2) / (1 - e2 * math.sin(phi) ** 2) ** 1.5
    eta2 = nu / rho - 1
    Ma = (1 + n + 5 / 4 * n ** 2 + 5 / 4 * n ** 3) * (phi - phi0)
    Mb = (3 * n + 3 * n ** 2 + 21 / 8 * n ** 3) * math.sin(phi - phi0) * math.cos(phi + phi0)
    Mc = (15 / 8 * n ** 2 + 15 / 8 * n ** 3) * math.sin(2 * (phi - phi0)) * math.cos(2 * (phi + phi0))
    Md = 35 / 24 * n ** 3 * math.sin(3 * (phi - phi0)) * math.cos(3 * (phi + phi0))
    M = b * F0 * (Ma - Mb + Mc - Md)
    c, sn, t = math.cos(phi), math.sin(phi), math.tan(phi)
    I = M + N0
    II = nu / 2 * sn * c
    III = nu / 24 * sn * c ** 3 * (5 - t ** 2 + 9 * eta2)
    IIIA = nu / 720 * sn * c ** 5 * (61 - 58 * t ** 2 + t ** 4)
    IV = nu * c
    V = nu / 6 * c ** 3 * (nu / rho - t ** 2)
    VI = nu / 120 * c ** 5 * (5 - 18 * t ** 2 + t ** 4 + 14 * eta2 - 58 * t ** 2 * eta2)
    dl = lam - lam0
    N = I + II * dl ** 2 + III * dl ** 4 + IIIA * dl ** 6
    E = E0 + IV * dl + V * dl ** 3 + VI * dl ** 5
    if not (0 <= E < 700000 and 0 <= N < 1300000):
        return None
    e100k, n100k = int(E // 100000), int(N // 100000)
    l1 = (19 - n100k) - (19 - n100k) % 5 + (e100k + 10) // 5
    l2 = (19 - n100k) * 5 % 25 + e100k % 5
    if l1 > 7:
        l1 += 1
    if l2 > 7:
        l2 += 1
    letters = chr(l1 + 65) + chr(l2 + 65)
    return f"{letters} {int(E % 100000) // 100:03d} {int(N % 100000) // 100:03d}"


def page(title, desc, canonical, body, extra_head=""):
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}"/>
<link rel="canonical" href="{canonical}"/>
<link rel="icon" href="/favicon-32.png" sizes="32x32"/>
<link rel="apple-touch-icon" href="/apple-touch-icon.png"/>
<meta property="og:title" content="{esc(title)}"/>
<meta property="og:description" content="{esc(desc)}"/>
<meta property="og:url" content="{canonical}"/>
<meta property="og:type" content="website"/>
<meta property="og:site_name" content="Summit"/>
<meta property="og:image" content="{SITE}/summit-og-1200x630.jpg"/>
<meta name="twitter:card" content="summary_large_image"/>
<link rel="stylesheet" href="/fonts/fonts.css"/>
<link rel="stylesheet" href="/pages.css"/>
<script defer src="/analytics.js"></script>
<link rel="stylesheet" href="/site.css"/>
<script src="/theme.js"></script>
{extra_head}</head>
<body>
<nav class="p-nav">
  <a href="/" class="p-logo">{HEAD_LOGO} Summit</a>
  <div class="p-nav-links">
    <a href="/lists/">Hill lists</a>
    <a href="/hills/">All hills</a>
    <a href="/gpx.html">Import your tracks</a>
    <a href="/#waitlist" class="p-cta">Join the waitlist</a>
  </div>
</nav>
{body}
<footer class="p-foot">
  <div class="p-foot-inner">
    <nav aria-label="Footer">
      <a href="/">Home</a><a href="/lists/">Hill lists</a><a href="/near/">Hills near you</a><a href="/hills/">All hills</a><a href="/demo.html">Example logbook</a><a href="/privacy.html">Privacy</a><a href="/credits.html">Credits</a><a href="/contact.html">Contact</a>
    </nav>
    <a class="p-powered" href="https://www.strava.com" target="_blank" rel="noopener"><img src="/img/strava/api_logo_pwrdBy_strava_horiz_white.svg" alt="Powered by Strava" width="216" height="22"/></a>
  </div>
  <p class="co-line">Summit is a trading name of Acrillics Ltd, a company registered in Scotland, number SC805544. Registered office: 1/2 Dunbars Close, 137 Canongate, Edinburgh EH8 8BW.</p>
</footer>
{'<script src="/forecast.js" defer></script>' if 'data-summit-forecast' in body else ''}
</body>
</html>
"""


def describe_lists(h):
    names = [LIST_NAMES[l] for l in LIST_ORDER if l in h["lists"]]
    if not names:
        return "listed hill"
    if len(names) == 1:
        return names[0]
    return ", ".join(names[:-1]) + " and " + names[-1]


def article(word):
    return "an" if word[:1].lower() in "aeiou" else "a"


def hill_page(h, hills, grid_cells, ranks, totals):
    name, height = h["name"], h["height"]
    feet = rm(height * 3.28084)
    lists_text = describe_lists(h)
    primary = next((LIST_NAMES[l] for l in LIST_ORDER if l in h["lists"]), "hill")
    country = COUNTRIES.get(h["country"], "the UK")
    region = region_name(h["region"])
    sec = section(h["region"])
    gr = osgb_ref(h["lat"], h["lng"]) if h["country"] in ("S", "E", "W", "ES") else None

    # nearest neighbours from the grid
    gx, gy = int(h["lat"] * 5), int(h["lng"] * 5)
    pool = []
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            pool.extend(grid_cells.get((gx + dx, gy + dy), []))
    near = sorted((km(h, o), o) for o in pool if o["id"] != h["id"])[:8]

    title = f"{name} ({rm(height)} m) — {primary} in {region} | Summit"
    if len(title) > 65:
        title = f"{name} ({rm(height)} m) — {primary} | Summit"
    if len(title) > 65:
        title = f"{name} ({rm(height)} m) — {primary}"
    codes = [l for l in LIST_ORDER if l in h["lists"]]
    pc = codes[0] if codes else None
    rank_bit = (f", the {rank_words(ranks[(pc, h['id'])])} of {totals[pc]:,} {LIST_INFO[pc][1]}" if pc else "")
    desc = f"{name}: {article(primary)} {primary} in {region}, {rm(height)} m ({feet:,} ft){rank_bit}. Grid reference, nearby hills and how to log it."
    if len(desc) > 158:
        desc = f"{name}: {article(primary)} {primary} in {region}, {rm(height)} m ({feet:,} ft). Grid reference, nearby hills and how to log it."
    if len(desc) > 158:
        desc = f"{name}: {article(primary)} {primary}, {rm(height)} m ({feet:,} ft){rank_bit}. Grid reference and nearby hills."
    if len(desc) > 158:
        desc = f"{name}: {article(primary)} {primary}, {rm(height)} m ({feet:,} ft). Grid reference and nearby hills."

    tags = "".join(f'<span class="p-tag {l}">{LIST_NAMES[l]}</span>' for l in LIST_ORDER if l in h["lists"])
    list_links = " · ".join(f'<a href="{LIST_PAGES[l]}">{LIST_NAMES[l]} tracker</a>'
                            for l in LIST_ORDER if l in h["lists"] and l in LIST_PAGES)

    facts = [("Height", f"{height:g} m ({feet:,} ft)"),
             ("Lists", f'<div class="p-tags">{tags}</div>'),
             ("Area", esc(region) + (f" (section {esc(sec)})" if sec and h['country'] in ('S', 'E', 'W', 'ES') else "")),
             ("Country", esc(country[0].upper() + country[1:]))]
    if gr:
        facts.append(("Grid reference", gr))
    facts.append(("Latitude, longitude", f"{h['lat']:.5f}, {h['lng']:.5f}"))
    facts.append(("Source", '<a href="https://www.hills-database.co.uk" target="_blank" rel="noopener">Database of British and Irish Hills v18.5</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a> · <a href="/credits.html">Credits</a>'))
    facts_html = "".join(f"<dt>{k}</dt><dd>{v}</dd>" for k, v in facts)

    if near:
        n0 = near[0]
        near_sentence = (f" The nearest listed hill is <a href=\"/hills/{slug(n0[1])}.html\">{esc(n0[1]['name'])}</a>, "
                         f"{n0[0]:.1f} km away.")
        near_html = "".join(
            f'<li><a href="/hills/{slug(o)}.html">{esc(o["name"])}</a><span>{rm(o["height"])} m · {d:.1f} km</span></li>'
            for d, o in near)
        near_block = f"<h2>Nearby hills</h2>\n<ul class=\"p-near\">{near_html}</ul>"
    else:
        near_sentence, near_block = "", ""

    area_code = next((l for l in codes if l in AREA_LISTS), None)
    area_crumb = esc(region)
    if area_code and sum(1 for o in hills if region_name(o["region"]) == region_name(h["region"]) and area_code in o["lists"]) >= 3:
        area_crumb = f'<a href="{area_url(area_code, h["region"])}">{esc(region)}</a>'

    # Where it ranks on each list
    rank_rows = "".join(
        f'<li><a href="{list_url(l)}">{LIST_INFO[l][1]}</a><span>{rank_words(ranks[(l, h["id"])]).capitalize()} of {totals[l]:,}</span></li>'
        for l in codes)
    ranks_block = f'<h2>On the hill lists</h2>\n<ul class="p-near">{rank_rows}</ul>' if rank_rows else ""

    # Other hills of the same main list in the same area
    same = []
    if pc:
        near_ids = {o["id"] for _, o in near}
        same = sorted((o for o in hills if o["region"] == h["region"] and pc in o["lists"] and o["id"] != h["id"]),
                      key=lambda o: -o["height"])
        same = [o for o in same if o["id"] not in near_ids][:12]
    same_block = ""
    if same:
        items = "".join(f'<li><a href="/hills/{slug(o)}.html">{esc(o["name"])}</a><span>{rm(o["height"])} m</span></li>' for o in same)
        same_block = f'<h2>More {LIST_INFO[pc][1]} in {esc(region)}</h2>\n<ul class="p-near">{items}</ul>'

    # Plain-language questions, built only from the data on this page
    faqs = [(f"How high is {name}?", f"{name} is {height:g} m ({feet:,} ft) high.")]
    if pc:
        faqs.append((f"Is {name} {article(primary)} {primary}?",
                     f"Yes. {name} is one of the {totals[pc]:,} {LIST_INFO[pc][1]}, the {rank_words(ranks[(pc, h['id'])])} on the list."
                     + (f" It is also on the {', '.join(LIST_INFO[l][1] for l in codes[1:])} list{'s' if len(codes) > 2 else ''}." if len(codes) > 1 else "")))
    if h["country"] == "S" and "M" not in h["lists"]:
        faqs.append((f"Is {name} a Munro?", f"No. {name} is not on the Munro list" + (f"; it is {article(primary)} {primary}." if pc else ".")))
    faqs.append((f"Where is {name}?", f"{name} is in {region}, {country}" + (f", at grid reference {gr}." if gr else f", at {h['lat']:.5f}, {h['lng']:.5f}.")))
    if near:
        faqs.append((f"Which hills are near {name}?", "The nearest listed hills are " +
                     ", ".join(f"{o['name']} ({d:.1f} km)" for d, o in near[:3]) + "."))
    faqs.append((f"How can I log {name}?", f"Record the walk on Strava or any GPS watch. Summit checks the track and logs {name} with the date, along with every other listed hill on the route."))
    faq_html = "".join(f"<h3>{esc(q)}</h3><p>{esc(a)}</p>" for q, a in faqs)
    faq_block = f'<section class="p-faq"><h2>Questions about {esc(name)}</h2>{faq_html}</section>'
    faq_ld = {"@context": "https://schema.org", "@type": "FAQPage",
              "mainEntity": [{"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in faqs]}

    osm = f"https://www.openstreetmap.org/?mlat={h['lat']:.5f}&amp;mlon={h['lng']:.5f}#map=14/{h['lat']:.5f}/{h['lng']:.5f}"
    ld = {
        "@context": "https://schema.org", "@type": "Mountain", "name": name,
        "description": f"{lists_text} in {region}, {country}",
        "geo": {"@type": "GeoCoordinates", "latitude": h["lat"], "longitude": h["lng"], "elevation": f"{height:g} m"},
        "url": f"{SITE}/hills/{slug(h)}.html",
        "containedInPlace": {"@type": "Place", "name": f"{region}, {country}"},
    }
    crumbs_ld = {
        "@context": "https://schema.org", "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "Summit", "item": f"{SITE}/"},
            {"@type": "ListItem", "position": 2, "name": "All hills", "item": f"{SITE}/hills/"},
            {"@type": "ListItem", "position": 3, "name": name, "item": f"{SITE}/hills/{slug(h)}.html"},
        ]}
    extra = ('<script type="application/ld+json">' + json.dumps(ld, ensure_ascii=False).replace("</", "<\\/")
             + '</script>\n<script type="application/ld+json">' + json.dumps(crumbs_ld, ensure_ascii=False).replace("</", "<\\/")
             + '</script>\n<script type="application/ld+json">' + json.dumps(faq_ld, ensure_ascii=False).replace("</", "<\\/")
             + "</script>\n")

    body = f"""<main class="p-main p-narrow">
  <p class="p-crumbs"><a href="/hills/">All hills</a> › {area_crumb}</p>
  <h1>{esc(name)}</h1>
  <p class="p-lede">{esc(name)} is {article(lists_text)} {esc(lists_text)} in {esc(region)}, {esc(country)}, standing {rm(height):,} metres high.{near_sentence}</p>
  <dl class="p-facts">{facts_html}</dl>
  <p><a href="{osm}" target="_blank" rel="noopener">See it on OpenStreetMap</a>{(' · ' + list_links) if list_links else ''}</p>
  <section class="p-fc" data-summit-forecast data-lat="{h['lat']}" data-lng="{h['lng']}" data-height="{height}" data-name="{esc(name)}" hidden aria-live="polite"></section>
  {ranks_block}
  {near_block}
  {same_block}
  {faq_block}
  <div class="p-cta-box">
    <h2>Climbed {esc(name)}?</h2>
    <p>Summit finds it on your Strava GPS track and logs the date for you, along with every other hill on the walk.</p>
    <a class="p-btn" href="/gpx.html">Import your tracks</a><a class="p-link" href="/#waitlist">Join the waitlist</a>
  </div>
</main>"""
    return page(title, desc, f"{SITE}/hills/{slug(h)}.html", body, extra)


def index_page(hills):
    by_letter = {}
    for h in sorted(hills, key=lambda h: slug(h)):
        letter = slug(h)[0].upper()
        letter = letter if letter.isalpha() else "#"
        by_letter.setdefault(letter, []).append(h)
    letters = sorted(by_letter)
    jump = " ".join(f'<a href="#l-{l}">{l}</a>' for l in letters)
    sections = []
    for l in letters:
        items = "".join(
            f'<li><a href="/hills/{slug(h)}.html">{esc(h["name"])}</a> <span>{rm(h["height"])} m</span></li>'
            for h in by_letter[l])
        sections.append(f'<h2 id="l-{l}">{l}</h2>\n<ul class="p-az">{items}</ul>')
    counts = {l: sum(1 for h in hills if l in h["lists"]) for l in LIST_ORDER}
    body = f"""<main class="p-main">
  <img class="p-banner" src="/img/photos/sunset-river-1000.webp" srcset="/img/photos/sunset-river-600.webp 600w, /img/photos/sunset-river-1000.webp 1000w" sizes="(max-width:960px) 100vw, 960px" width="1000" height="1333" style="object-position:50% 38%" alt="" decoding="async"/>
  <h1>Every hill, A to Z</h1>
  <p class="p-lede">{len(hills):,} hills across Scotland, England, Wales, Ireland and the Isle of Man: {counts['M']} Munros, {counts['C']} Corbetts, {counts['G']} Grahams, {counts['D']} Donalds, {counts['W']} Wainwrights, {counts['H']} Hewitts, {counts['N']} Nuttalls, {counts['B']} Birketts, {counts['Sy']} Synges and {counts['Ma']:,} Marilyns.</p>
  <p>Looking for one list? See the <a href="/lists/munros.html">Munros</a>, <a href="/lists/corbetts.html">Corbetts</a>, <a href="/lists/wainwrights.html">Wainwrights</a>, <a href="/lists/hewitts.html">Hewitts</a>, <a href="/lists/marilyns.html">Marilyns</a> and <a href="/lists/">every other list</a>.</p>
  <p class="p-muted" style="margin-bottom:1rem">Jump to: {jump}</p>
  {''.join(sections)}
  <p class="p-muted" style="margin-top:2rem">Hill data from <a href="https://www.hills-database.co.uk" target="_blank" rel="noopener">The Database of British and Irish Hills v18.5</a>, used under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>. See <a href="/credits.html">Credits</a> for every source.</p>
</main>"""
    return page("Every hill A to Z: Munros, Wainwrights, Hewitts and more | Summit",
                f"Heights, locations and nearby hills for all {len(hills):,} Munros, Corbetts, Wainwrights, Hewitts, Nuttalls, Birketts, Synges and Marilyns.",
                f"{SITE}/hills/", body,
                '<script type="application/ld+json">' + json.dumps({"@context": "https://schema.org", "@type": "CollectionPage", "name": "Every hill A to Z", "url": f"{SITE}/hills/", "about": "British and Irish hills"}) + "</script>\n")


def list_page(code, hills, ranks):
    lslug, plural, about = LIST_INFO[code]
    hs = sorted((h for h in hills if code in h["lists"]), key=lambda h: (-h["height"], h["name"]))
    n = len(hs)
    top, low = hs[0], hs[-1]
    by_country = {}
    for h in hs:
        by_country[COUNTRIES.get(h["country"], "other")] = by_country.get(COUNTRIES.get(h["country"], "other"), 0) + 1
    areas = {}
    for h in hs:
        areas.setdefault(region_name(h["region"]), []).append(h)
    busiest = max(areas.items(), key=lambda kv: len(kv[1]))
    tracker = LIST_PAGES.get(code)
    rows = "".join(
        f'<tr><td class="num">{ranks[(code, h["id"])]}</td><td><a class="p-hill" href="/hills/{slug(h)}.html">{esc(h["name"])}</a>'
        f'<span class="p-region">{esc(region_name(h["region"]))}</span></td>'
        f'<td class="num">{h["height"]:g} m</td><td class="num hide-sm">{rm(h["height"] * 3.28084):,} ft</td></tr>'
        for h in hs)
    where = ", ".join(f"{c:,} {'on' if 'border' in k or 'Isle' in k else 'in'} {k}" for k, c in sorted(by_country.items(), key=lambda kv: -kv[1]))
    title = f"{plural} list: all {n:,}, highest to lowest | Summit"
    desc = (f"Every one of the {n:,} {plural}, highest to lowest, from {top['name']} ({top['height']:g} m) "
            f"to {low['name']} ({low['height']:g} m). Heights, areas and a page for each hill.")
    if len(desc) > 158:
        desc = f"All {n:,} {plural} from highest to lowest, with heights, areas and a page for every hill. Log them automatically with Summit."
    item_ld = {"@context": "https://schema.org", "@type": "ItemList", "name": f"The {plural}", "numberOfItems": n,
               "itemListOrder": "https://schema.org/ItemListOrderDescending",
               "itemListElement": [{"@type": "ListItem", "position": i + 1, "url": f"{SITE}/hills/{slug(h)}.html", "name": h["name"]}
                                   for i, h in enumerate(hs[:100])]}
    crumbs_ld = {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": 1, "name": "Summit", "item": f"{SITE}/"},
        {"@type": "ListItem", "position": 2, "name": "Hill lists", "item": f"{SITE}/lists/"},
        {"@type": "ListItem", "position": 3, "name": plural, "item": f"{SITE}{list_url(code)}"}]}
    extra = "".join('<script type="application/ld+json">' + json.dumps(o, ensure_ascii=False).replace("</", "<\\/") + "</script>\n"
                    for o in (item_ld, crumbs_ld))
    others = " · ".join(f'<a href="{list_url(c)}">{LIST_INFO[c][1]}</a>' for c in LIST_ORDER if c != code)
    by_area = ""
    if code in AREA_LISTS:
        groups = sorted(area_groups(code, hills).items(), key=lambda kv: region_name(kv[0]))
        towns = [t for t in TOWNS if code in t[4]]
        by_area = ('<h2 id="by-area">By area</h2><ul class="p-near">' +
                   "".join(f'<li><a href="{area_url(code, r)}">{esc(region_name(r))}</a><span>{len(hs)}</span></li>' for r, hs in groups) + "</ul>")
        if towns:
            by_area += ('<h2>Near a town</h2><ul class="p-near">' +
                        "".join(f'<li><a href="{near_url(code, t[0])}">Near {esc(t[1])}</a></li>' for t in towns) + "</ul>")
    body = f"""<main class="p-main">
  <p class="p-crumbs"><a href="/lists/">Hill lists</a> › {plural}</p>
  <h1>The {n:,} {plural}</h1>
  <p class="p-lede">{esc(about)}</p>
  <div class="p-stats">
    <div class="p-stat"><b>{n:,}</b><span>{plural}</span></div>
    <div class="p-stat"><b>{top['height']:g} m</b><span>Highest: <a href="/hills/{slug(top)}.html">{esc(top['name'])}</a></span></div>
    <div class="p-stat"><b>{low['height']:g} m</b><span>Lowest: <a href="/hills/{slug(low)}.html">{esc(low['name'])}</a></span></div>
    <div class="p-stat"><b>{len(busiest[1])}</b><span>in {esc(busiest[0])}, the busiest area</span></div>
  </div>
  <p>{('Where they are: ' + esc(where) + '. ') if len(by_country) > 1 else ''}Hills of equal height share a rank.</p>
  {f'<p class="p-note">Tracking your {plural}? <a href="{tracker}">See how Summit\'s {plural[:-1]} tracker works</a>.</p>' if tracker else ''}
  <table class="p-log">
    <thead><tr><th class="num">Rank</th><th>Hill</th><th class="num">Height</th><th class="num hide-sm">Feet</th></tr></thead>
    <tbody>{rows}</tbody>
  </table>
  <div class="p-cta-box">
    <h2>How many {plural} have you climbed?</h2>
    <p>Summit checks your Strava or GPS tracks against all {n:,} {plural} and logs every one you have stood on, with the date.</p>
    <a class="p-btn" href="/gpx.html">Check your tracks free</a><a class="p-link" href="/#waitlist">Join the waitlist</a>
  </div>
  {by_area}
  <p class="p-muted">Other lists: {others}</p>
  <p class="p-muted">Hill data from <a href="https://www.hills-database.co.uk" target="_blank" rel="noopener">The Database of British and Irish Hills v18.5</a>, used under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>.</p>
</main>"""
    return page(title, desc, f"{SITE}{list_url(code)}", body, extra)


def lists_index(hills, totals):
    rows = "".join(
        f'<tr><td><a class="p-hill" href="{list_url(c)}">{LIST_INFO[c][1]}</a><span class="p-region">{esc(LIST_INFO[c][2].split(". ")[0])}.</span></td>'
        f'<td class="num">{totals[c]:,}</td></tr>' for c in LIST_ORDER)
    body = f"""<main class="p-main p-narrow">
  <h1>UK and Irish hill lists</h1>
  <p class="p-lede">Thirteen lists, {len(hills):,} hills. Pick a list to see every hill on it, highest first, with a page for each one.</p>
  <table class="p-log"><thead><tr><th>List</th><th class="num">Hills</th></tr></thead><tbody>{rows}</tbody></table>
  <p class="p-muted" style="margin-top:1.5rem">Not sure which list is which? Read <a href="/blog/munro-vs-corbett.html">Munros, Corbetts, Grahams and Marilyns explained</a>, or browse <a href="/hills/">every hill A to Z</a>.</p>
</main>"""
    ld = {"@context": "https://schema.org", "@type": "CollectionPage", "name": "UK and Irish hill lists", "url": f"{SITE}/lists/",
          "hasPart": [{"@type": "WebPage", "name": LIST_INFO[c][1], "url": f"{SITE}{list_url(c)}"} for c in LIST_ORDER]}
    return page("UK hill lists: Munros, Corbetts, Wainwrights and more | Summit",
                "All 13 UK and Irish hill lists in one place: Munros, Corbetts, Grahams, Donalds, Wainwrights, Hewitts, Nuttalls, Birketts, Synges and Marilyns.",
                f"{SITE}/lists/", body,
                '<script type="application/ld+json">' + json.dumps(ld, ensure_ascii=False) + "</script>\n")


# ── Hills near towns, and hills by area ──
TOWNS = [
    # (slug, name, lat, lng, lists shown, nearest-n)
    ("edinburgh", "Edinburgh", 55.9533, -3.1883, ["M", "C"]), ("glasgow", "Glasgow", 55.8642, -4.2518, ["M", "C"]),
    ("stirling", "Stirling", 56.1165, -3.9369, ["M", "C"]), ("perth", "Perth", 56.3950, -3.4308, ["M", "C"]),
    ("dundee", "Dundee", 56.4620, -2.9707, ["M", "C"]), ("aberdeen", "Aberdeen", 57.1497, -2.0943, ["M", "C"]),
    ("inverness", "Inverness", 57.4778, -4.2247, ["M", "C"]), ("fort-william", "Fort William", 56.8198, -5.1052, ["M", "C"]),
    ("aviemore", "Aviemore", 57.1953, -3.8269, ["M", "C"]), ("oban", "Oban", 56.4152, -5.4718, ["M", "C"]),
    ("pitlochry", "Pitlochry", 56.7042, -3.7297, ["M", "C"]),
    ("keswick", "Keswick", 54.6013, -3.1347, ["W"]), ("ambleside", "Ambleside", 54.4325, -2.9617, ["W"]),
    ("kendal", "Kendal", 54.3281, -2.7463, ["W"]), ("penrith", "Penrith", 54.6641, -2.7525, ["W"]),
    ("windermere", "Windermere", 54.3804, -2.9070, ["W"]),
    ("betws-y-coed", "Betws-y-Coed", 53.0927, -3.8011, ["H"]), ("llanberis", "Llanberis", 53.1186, -4.1300, ["H"]),
    ("cardiff", "Cardiff", 51.4816, -3.1791, ["H"]), ("manchester", "Manchester", 53.4808, -2.2426, ["H"]),
    ("sheffield", "Sheffield", 53.3811, -1.4701, ["H"]), ("leeds", "Leeds", 53.8008, -1.5491, ["H"]),
    ("newcastle", "Newcastle", 54.9783, -1.6178, ["H"]), ("dublin", "Dublin", 53.3498, -6.2603, ["H"]),
    ("belfast", "Belfast", 54.5973, -5.9301, ["Ma"]),
]
NEAR_N = 25
AREA_LISTS = ["M", "C", "G", "D", "W", "H"]


def area_slug(name):
    return re.sub(r"[^a-z0-9]+", "-", unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()).strip("-")


def area_url(code, region):
    return f"/lists/{LIST_INFO[code][0]}/{area_slug(region_name(region))}.html"


def near_url(code, town_slug):
    return f"/near/{LIST_INFO[code][0]}-near-{town_slug}.html"


def hill_table(rows, cols):
    head = "".join(f'<th class="{c[1]}">{c[0]}</th>' for c in cols)
    return f'<table class="p-log"><thead><tr>{head}</tr></thead><tbody>{"".join(rows)}</tbody></table>'


def near_page(town, code, hills, ranks):
    tslug, tname, tlat, tlng, _ = town
    here = {"lat": tlat, "lng": tlng}
    plural = LIST_INFO[code][1]
    hs = sorted(((km(here, h), h) for h in hills if code in h["lists"]), key=lambda x: x[0])[:NEAR_N]
    within = sum(1 for h in hills if code in h["lists"] and km(here, h) <= 100)
    d0, h0 = hs[0]
    rows = [f'<tr><td class="num">{i + 1}</td><td><a class="p-hill" href="/hills/{slug(h)}.html">{esc(h["name"])}</a>'
            f'<span class="p-region">{esc(region_name(h["region"]))}</span></td><td class="num">{rm(h["height"]):,} m</td>'
            f'<td class="num">{d:.0f} km</td></tr>' for i, (d, h) in enumerate(hs)]
    others = [t for t in TOWNS if code in t[4] and t[0] != tslug]
    other_links = " · ".join(f'<a href="{near_url(code, t[0])}">{esc(t[1])}</a>' for t in others)
    title = f"{plural} near {tname}: the {NEAR_N} closest | Summit"
    desc = (f"The {NEAR_N} {plural} closest to {tname}, nearest first. The closest is {h0['name']}, {d0:.0f} km away. "
            f"Heights, areas and distances.")
    if len(desc) > 158:
        desc = f"The {NEAR_N} {plural} closest to {tname}, nearest first, with heights, areas and straight-line distances."
    body = f"""<main class="p-main">
  <p class="p-crumbs"><a href="/near/">Hills near you</a> › {esc(tname)}</p>
  <h1>{plural} near {esc(tname)}</h1>
  <p class="p-lede">The {NEAR_N} {plural} closest to the centre of {esc(tname)}, nearest first. Distances are in a straight line; the drive is longer.</p>
  <div class="p-stats">
    <div class="p-stat"><b>{d0:.0f} km</b><span>to the nearest, <a href="/hills/{slug(h0)}.html">{esc(h0['name'])}</a></span></div>
    <div class="p-stat"><b>{within}</b><span>{plural} within 100 km</span></div>
  </div>
  {hill_table(rows, [("#", "num"), ("Hill", ""), ("Height", "num"), ("Distance", "num")])}
  <div class="p-cta-box">
    <h2>Climbed some already?</h2>
    <p>Summit checks your Strava or GPS tracks and finds every one of the {plural} you have stood on, with the date.</p>
    <a class="p-btn" href="/gpx.html">Check your tracks free</a><a class="p-link" href="/#waitlist">Join the waitlist</a>
  </div>
  <p class="p-muted">{plural} near other towns: {other_links}</p>
  <p class="p-muted">See <a href="{list_url(code)}">all the {plural}</a>, or browse them <a href="{list_url(code)}#by-area">by area</a>.</p>
</main>"""
    ld = {"@context": "https://schema.org", "@type": "ItemList", "name": f"{plural} near {tname}",
          "itemListElement": [{"@type": "ListItem", "position": i + 1, "url": f"{SITE}/hills/{slug(h)}.html", "name": h["name"]} for i, (d, h) in enumerate(hs)]}
    return page(title, desc, f"{SITE}{near_url(code, tslug)}", body,
                '<script type="application/ld+json">' + json.dumps(ld, ensure_ascii=False).replace("</", "<\\/") + "</script>\n")


def near_index():
    groups = {}
    for t in TOWNS:
        for c in t[4]:
            groups.setdefault(c, []).append(t)
    blocks = "".join(
        f'<h2>{LIST_INFO[c][1]}</h2><ul class="p-near">' +
        "".join(f'<li><a href="{near_url(c, t[0])}">{LIST_INFO[c][1]} near {esc(t[1])}</a></li>' for t in ts) + "</ul>"
        for c, ts in groups.items())
    body = f"""<main class="p-main p-narrow">
  <h1>Hills near you</h1>
  <p class="p-lede">The closest hills to towns and cities across Scotland, England, Wales and Ireland, nearest first.</p>
  {blocks}
</main>"""
    return page("Munros, Wainwrights and Hewitts near you | Summit",
                "Find the closest Munros, Corbetts, Wainwrights and Hewitts to Edinburgh, Glasgow, Inverness, Keswick, Manchester, Dublin and more.",
                f"{SITE}/near/", body)


def area_groups(code, hills):
    g = {}
    for h in hills:
        if code in h["lists"]:
            g.setdefault(region_name(h["region"]), []).append(h)
    return {r: sorted(hs, key=lambda h: -h["height"]) for r, hs in g.items() if len(hs) >= 3}


def area_page(code, region, hs, ranks, totals):
    lslug, plural, _ = LIST_INFO[code]
    rname = region_name(region)
    n = len(hs)
    top = hs[0]
    rows = [f'<tr><td><a class="p-hill" href="/hills/{slug(h)}.html">{esc(h["name"])}</a></td><td class="num">{rm(h["height"]):,} m</td>'
            f'<td class="num hide-sm">{rank_words(ranks[(code, h["id"])]).capitalize()} of {totals[code]:,}</td></tr>' for h in hs]
    title = f"{plural} in {rname}: all {n} | Summit"
    if len(title) > 65:
        title = f"{plural} in {rname} | Summit"
    desc = f"All {n} {plural} in {rname}, highest first, from {top['name']} ({rm(top['height']):,} m). Heights, ranks and a page for each hill."
    if len(desc) > 158:
        desc = f"All {n} {plural} in {rname}, highest first, with heights, ranks and a page for each hill."
    body = f"""<main class="p-main">
  <p class="p-crumbs"><a href="/lists/">Hill lists</a> › <a href="{list_url(code)}">{plural}</a> › {esc(rname)}</p>
  <h1>{plural} in {esc(rname)}</h1>
  <p class="p-lede">{n} of the {totals[code]:,} {plural} are in {esc(rname)}. The highest is <a href="/hills/{slug(top)}.html">{esc(top['name'])}</a> at {rm(top['height']):,} m.</p>
  {hill_table(rows, [("Hill", ""), ("Height", "num"), ("Rank on the list", "num hide-sm")])}
  <div class="p-cta-box">
    <h2>How many have you climbed?</h2>
    <p>Summit finds the {plural} you have stood on in your Strava or GPS history, with the date.</p>
    <a class="p-btn" href="/gpx.html">Check your tracks free</a><a class="p-link" href="/#waitlist">Join the waitlist</a>
  </div>
  <p class="p-muted"><a href="{list_url(code)}#by-area">Other areas</a> · <a href="{list_url(code)}">All {plural}</a></p>
</main>"""
    return page(title, desc, f"{SITE}{area_url(code, region)}", body)


def sitemap(hills):
    base = [
        ("/", "1.0", "weekly"), ("/munro-tracker.html", "0.9", "monthly"), ("/corbett-tracker.html", "0.8", "monthly"),
        ("/wainwright-tracker.html", "0.8", "monthly"), ("/marilyn-tracker.html", "0.8", "monthly"),
        ("/hill-bagging-app.html", "0.8", "monthly"), ("/gpx.html", "0.8", "monthly"), ("/year.html", "0.7", "monthly"), ("/demo.html", "0.6", "monthly"),
        ("/hills/", "0.8", "monthly"), ("/lists/", "0.9", "monthly"), ("/contact.html", "0.5", "monthly"), ("/privacy.html", "0.3", "yearly"), ("/credits.html", "0.2", "yearly"),
        ("/terms.html", "0.3", "yearly"), ("/blog.html", "0.8", "weekly"),
        ("/blog/how-to-track-munros-with-strava.html", "0.8", "monthly"),
        ("/blog/best-munro-bagging-apps.html", "0.8", "monthly"),
        ("/blog/munro-vs-corbett.html", "0.8", "monthly"),
        ("/blog/how-many-munros-have-i-climbed.html", "0.8", "monthly"),
    ]
    base += [(list_url(c), "0.8" if c in ("M", "C", "G", "W", "H", "Ma") else "0.7", "monthly") for c in LIST_ORDER]
    base += [("/near/", "0.7", "monthly")] + [(near_url(c, t[0]), "0.7", "monthly") for t in TOWNS for c in t[4]]
    base += [(area_url(c, r), "0.6", "monthly") for c in AREA_LISTS for r in area_groups(c, hills)]
    today = datetime.date.today().isoformat()
    rows = [f"  <url><loc>{SITE}{p}</loc><lastmod>{today}</lastmod><priority>{pr}</priority><changefreq>{cf}</changefreq></url>" for p, pr, cf in base]
    for h in sorted(hills, key=slug):
        pr = "0.6" if any(l in h["lists"] for l in ("M", "C", "W", "H", "F")) else "0.4"
        rows.append(f"  <url><loc>{SITE}/hills/{slug(h)}.html</loc><lastmod>{today}</lastmod><priority>{pr}</priority><changefreq>yearly</changefreq></url>")
    return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + "\n".join(rows) + "\n</urlset>\n"


def main():
    hills = json.load(open(os.path.join(ROOT, "hills.json"), encoding="utf-8"))
    os.makedirs(OUT, exist_ok=True)
    for f in os.listdir(OUT):
        if f.endswith(".html"):
            os.remove(os.path.join(OUT, f))
    grid = {}
    for h in hills:
        grid.setdefault((int(h["lat"] * 5), int(h["lng"] * 5)), []).append(h)
    ranks, totals = build_ranks(hills)
    slugs = set()
    for h in hills:
        s = slug(h)
        assert s not in slugs, s
        slugs.add(s)
        with open(os.path.join(OUT, s + ".html"), "w", encoding="utf-8") as f:
            f.write(hill_page(h, hills, grid, ranks, totals))
    with open(os.path.join(OUT, "index.html"), "w", encoding="utf-8") as f:
        f.write(index_page(hills))
    lists_dir = os.path.join(ROOT, "lists")
    os.makedirs(lists_dir, exist_ok=True)
    for code in LIST_ORDER:
        with open(os.path.join(ROOT, list_url(code).lstrip("/")), "w", encoding="utf-8") as f:
            f.write(list_page(code, hills, ranks))
    with open(os.path.join(lists_dir, "index.html"), "w", encoding="utf-8") as f:
        f.write(lists_index(hills, totals))
    for code in AREA_LISTS:
        d = os.path.join(lists_dir, LIST_INFO[code][0])
        if os.path.isdir(d):
            for f0 in os.listdir(d):
                if f0.endswith(".html"):
                    os.remove(os.path.join(d, f0))
        os.makedirs(d, exist_ok=True)
        for r, hs in area_groups(code, hills).items():
            with open(os.path.join(ROOT, area_url(code, r).lstrip("/")), "w", encoding="utf-8") as f:
                f.write(area_page(code, r, hs, ranks, totals))
    near_dir = os.path.join(ROOT, "near")
    os.makedirs(near_dir, exist_ok=True)
    for t in TOWNS:
        for c in t[4]:
            with open(os.path.join(ROOT, near_url(c, t[0]).lstrip("/")), "w", encoding="utf-8") as f:
                f.write(near_page(t, c, hills, ranks))
    with open(os.path.join(near_dir, "index.html"), "w", encoding="utf-8") as f:
        f.write(near_index())
    with open(os.path.join(ROOT, "sitemap.xml"), "w", encoding="utf-8") as f:
        f.write(sitemap(hills))
    print(f"{len(hills)} hill pages, index and sitemap written")


if __name__ == "__main__":
    main()
