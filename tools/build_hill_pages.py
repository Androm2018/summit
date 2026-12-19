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
<meta property="og:image" content="{SITE}/summit-og-1200x630.jpg"/>
<link rel="preconnect" href="https://fonts.googleapis.com"/>
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700&family=Barlow:ital,wght@0,400;0,500;0,600;1,400&family=Newsreader:opsz,wght@6..72,400&display=swap" rel="stylesheet"/>
<link rel="stylesheet" href="/pages.css"/>
<script defer src="/analytics.js"></script>
<link rel="stylesheet" href="/site.css"/>
<script src="/theme.js"></script>
{extra_head}</head>
<body>
<nav class="p-nav">
  <a href="/" class="p-logo">{HEAD_LOGO} Summit</a>
  <div class="p-nav-links">
    <a href="/hills/">All hills</a>
    <a href="/gpx.html">Import your tracks</a>
    <a href="/#waitlist" class="p-cta">Join the waitlist</a>
  </div>
</nav>
{body}
<footer class="p-foot">
  <div class="p-foot-inner">
    <nav aria-label="Footer">
      <a href="/">Home</a><a href="/hills/">All hills</a><a href="/demo.html">Example logbook</a><a href="/privacy.html">Privacy</a><a href="/credits.html">Credits</a><a href="/contact.html">Contact</a>
    </nav>
    <a class="p-powered" href="https://www.strava.com" target="_blank" rel="noopener"><img src="/img/strava/api_logo_pwrdBy_strava_horiz_white.svg" alt="Powered by Strava" width="216" height="22"/></a>
  </div>
</footer>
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


def hill_page(h, hills, grid_cells):
    name, height = h["name"], h["height"]
    feet = round(height * 3.28084)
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

    title = f"{name} ({round(height)} m) — {primary} in {region}"
    if len(title) > 70:
        title = f"{name} ({round(height)} m) — {primary}"
    title += " | Summit"
    desc = (f"{name} is {article(lists_text)} {lists_text} in {region}, {country}, {round(height)} m "
            f"({feet} ft) high. Location, grid reference and nearby hills, and how to log it automatically from Strava.")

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
            f'<li><a href="/hills/{slug(o)}.html">{esc(o["name"])}</a><span>{round(o["height"])} m · {d:.1f} km</span></li>'
            for d, o in near)
        near_block = f"<h2>Nearby hills</h2>\n<ul class=\"p-near\">{near_html}</ul>"
    else:
        near_sentence, near_block = "", ""

    osm = f"https://www.openstreetmap.org/?mlat={h['lat']:.5f}&amp;mlon={h['lng']:.5f}#map=14/{h['lat']:.5f}/{h['lng']:.5f}"
    ld = {
        "@context": "https://schema.org", "@type": "Mountain", "name": name,
        "description": f"{lists_text} in {region}, {country}",
        "geo": {"@type": "GeoCoordinates", "latitude": h["lat"], "longitude": h["lng"], "elevation": f"{height:g} m"},
        "url": f"{SITE}/hills/{slug(h)}.html",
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
             + "</script>\n")

    body = f"""<main class="p-main p-narrow">
  <p class="p-crumbs"><a href="/hills/">All hills</a> › {esc(region)}</p>
  <h1>{esc(name)}</h1>
  <p class="p-lede">{esc(name)} is {article(lists_text)} {esc(lists_text)} in {esc(region)}, {esc(country)}, standing {round(height):,} metres high.{near_sentence}</p>
  <dl class="p-facts">{facts_html}</dl>
  <p><a href="{osm}" target="_blank" rel="noopener">See it on OpenStreetMap</a>{(' · ' + list_links) if list_links else ''}</p>
  {near_block}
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
            f'<li><a href="/hills/{slug(h)}.html">{esc(h["name"])}</a> <span>{round(h["height"])} m</span></li>'
            for h in by_letter[l])
        sections.append(f'<h2 id="l-{l}">{l}</h2>\n<ul class="p-az">{items}</ul>')
    counts = {l: sum(1 for h in hills if l in h["lists"]) for l in LIST_ORDER}
    body = f"""<main class="p-main">
  <img class="p-banner" src="/img/photos/sunset-river-1000.webp" srcset="/img/photos/sunset-river-600.webp 600w, /img/photos/sunset-river-1000.webp 1000w" sizes="(max-width:960px) 100vw, 960px" width="1000" height="1333" style="object-position:50% 38%" alt="" decoding="async"/>
  <h1>Every hill, A to Z</h1>
  <p class="p-lede">{len(hills):,} hills across Scotland, England, Wales, Ireland and the Isle of Man: {counts['M']} Munros, {counts['C']} Corbetts, {counts['G']} Grahams, {counts['D']} Donalds, {counts['W']} Wainwrights, {counts['H']} Hewitts, {counts['N']} Nuttalls, {counts['B']} Birketts, {counts['Sy']} Synges and {counts['Ma']:,} Marilyns.</p>
  <p class="p-muted" style="margin-bottom:1rem">Jump to: {jump}</p>
  {''.join(sections)}
  <p class="p-muted" style="margin-top:2rem">Hill data from <a href="https://www.hills-database.co.uk" target="_blank" rel="noopener">The Database of British and Irish Hills v18.5</a>, used under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>. See <a href="/credits.html">Credits</a> for every source.</p>
</main>"""
    return page("Every hill A to Z: Munros, Wainwrights, Hewitts and more | Summit",
                f"Heights, locations and nearby hills for all {len(hills):,} Munros, Corbetts, Wainwrights, Hewitts, Nuttalls, Birketts, Synges and Marilyns.",
                f"{SITE}/hills/", body)


def sitemap(hills):
    base = [
        ("/", "1.0", "weekly"), ("/munro-tracker.html", "0.9", "monthly"), ("/corbett-tracker.html", "0.8", "monthly"),
        ("/wainwright-tracker.html", "0.8", "monthly"), ("/marilyn-tracker.html", "0.8", "monthly"),
        ("/hill-bagging-app.html", "0.8", "monthly"), ("/gpx.html", "0.8", "monthly"), ("/year.html", "0.7", "monthly"), ("/demo.html", "0.6", "monthly"),
        ("/hills/", "0.8", "monthly"), ("/contact.html", "0.5", "monthly"), ("/privacy.html", "0.3", "yearly"), ("/credits.html", "0.2", "yearly"),
        ("/terms.html", "0.3", "yearly"), ("/blog.html", "0.8", "weekly"),
        ("/blog/how-to-track-munros-with-strava.html", "0.8", "monthly"),
        ("/blog/best-munro-bagging-apps.html", "0.8", "monthly"),
        ("/blog/munro-vs-corbett.html", "0.8", "monthly"),
        ("/blog/how-many-munros-have-i-climbed.html", "0.8", "monthly"),
    ]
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
    slugs = set()
    for h in hills:
        s = slug(h)
        assert s not in slugs, s
        slugs.add(s)
        with open(os.path.join(OUT, s + ".html"), "w", encoding="utf-8") as f:
            f.write(hill_page(h, hills, grid))
    with open(os.path.join(OUT, "index.html"), "w", encoding="utf-8") as f:
        f.write(index_page(hills))
    with open(os.path.join(ROOT, "sitemap.xml"), "w", encoding="utf-8") as f:
        f.write(sitemap(hills))
    print(f"{len(hills)} hill pages, index and sitemap written")


if __name__ == "__main__":
    main()
