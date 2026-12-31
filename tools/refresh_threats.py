"""Refresh the public live-threat layer for the trunk shipping lanes.

Two free public sources, both cited on every record:

  GDACS      - the UN/EU disaster alert feed: hazard type, alert level,
               coordinates, dates and a public report URL per event.
  NASA FIRMS - satellite fire detections for the last 24 hours.

Every event is scored against the trunk lanes and the ports on them. Nothing
is invented: each record carries its source, its date and its URL, and the
score is printed in the record so anyone can check the arithmetic.

Run:  python3 tools/refresh_threats.py [--lanes data/trunk-lanes.json] [--out threats.json]
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import math
import os
import urllib.error
import urllib.parse
import re
import urllib.request
from datetime import date, datetime, timedelta, timezone

GDACS_URL = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH"
FIRMS_AREA = "https://firms.modaps.eosdis.nasa.gov/api/area/csv/{key}/{source}/{bbox}/1"

GDACS_KINDS = {
    "TC": ("tropical cyclone", 1.00),
    "FL": ("flood", 0.80),
    "WF": ("wildfire", 0.90),
    "EP": ("epidemic", 0.75),
    "EQ": ("earthquake", 0.55),
    "VO": ("volcano", 0.55),
    "DR": ("drought", 0.35),
}
ALERT_WEIGHT = {"Red": 1.0, "Orange": 0.7, "Green": 0.35}

MITIGATION = {
    "tropical cyclone": "Ports shut ahead of landfall and the queue behind the closure is what costs the week. Book the alternate routing before the terminal closes and add a week of cover on this lane.",
    "flood": "Inland road and rail delays run a fortnight past the water dropping. Expect the terminal to work through a backlog and hold two extra weeks on this lane.",
    "wildfire": "Near a port or a factory cluster, fire shows up first as power cuts and road closures. Check the terminal's status and hold two extra weeks on this lane.",
    "epidemic": "Labour availability and screening slow throughput before anything closes. Add a week to the transit time on this lane and watch the port's dwell times.",
    "earthquake": "Even without damage, inland transport and terminal systems slow for a week or more. Check the port's status before the next booking.",
    "volcano": "Ash closes air freight and reroutes sea freight. Confirm the lane's alternate port before the next booking.",
    "drought": "Drought rarely stops a shipment but it raises power and water costs at the terminals. Worth a line in the quarterly review, not an action today.",
    "conflict": "Conflict risk on a lane shows up as war-risk insurance premiums and reroutes before it shows up as a delay. Price the alternate routing now and check whether your cover still applies on this lane.",
    "port or dock strike": "A strike is a queue: berths stop, then the backlog takes weeks to clear. Book the alternate port before the deadline and hold two extra weeks on this lane.",
    "sanctions or export controls": "Sanctions change what can legally move and who can carry it. Check the goods and the counterparty against the current list before the next booking, and keep the paperwork for the shipment you already have at sea.",
    "canal or strait restriction": "A restriction at a chokepoint adds transit days or forces the long way round. Price the Cape or the alternate canal routing now, and hold a week of cover on this lane.",
    "trade restriction": "A restriction or ban reroutes volume and changes the landed cost. Confirm which tariff code and origin the next shipment will clear under before it sails.",
    "tariff change": "A tariff change moves the landed cost on this lane. Rerun the model with the new rate before the next purchase order, and check whether the origin can be shifted.",
    "freight rate spike": "Rates on this lane are moving. Lock the rate for the shipments you know about and price the rest at the higher number, so the margin is not a surprise.",
    "currency shock": "A currency move changes both the landed cost and what your customer can pay. Recheck the price list against the current rate before the next quote goes out.",
    "fuel price spike": "Fuel is a direct surcharge on every box. Expect the bunker adjustment on the next invoice and pass it through rather than absorbing it.",
    "fire detection": "Satellite picked up fire activity near this port in the last 24 hours. Confirm with the terminal whether it is affecting power, roads or berths before the next booking.",
}

NEWS_KINDS = {
    "conflict": ("conflict", 0.90),
    "strike": ("port or dock strike", 0.80),
    "sanctions": ("sanctions or export controls", 0.75),
    "chokepoint": ("canal or strait restriction", 0.80),
    "trade restriction": ("trade restriction", 0.65),
    "tariff": ("tariff change", 0.60),
    "freight spike": ("freight rate spike", 0.60),
    "currency": ("currency shock", 0.55),
    "fuel": ("fuel price spike", 0.60),
}

CATEGORY = {
    "tropical cyclone": "environmental", "flood": "environmental", "wildfire": "environmental",
    "epidemic": "environmental", "earthquake": "environmental", "volcano": "environmental",
    "drought": "environmental", "fire detection": "environmental",
    "conflict": "political", "port or dock strike": "political", "sanctions or export controls": "political",
    "canal or strait restriction": "political", "trade restriction": "political",
    "tariff change": "economic", "freight rate spike": "economic", "currency shock": "economic",
    "fuel price spike": "economic",
}

NEWS_QUERIES = [
    ("conflict", "shipping attacked Red Sea Houthi"),
    ("strike", "port strike dockworkers"),
    ("sanctions", "shipping sanctions export controls"),
    ("chokepoint", "Suez Canal restrictions shipping"),
    ("trade restriction", "import ban shipping trade restrictions"),
    ("tariff", "tariffs imports container shipping"),
    ("freight spike", "container freight rates surge"),
    ("currency", "currency devaluation exports"),
    ("fuel", "bunker fuel prices shipping"),
]

# Place names that put a news story on the map. Longest match wins, so
# "Panama Canal" beats "Panama".
PLACES = {
    "red sea": (15.0, 41.0), "suez canal": (30.5, 32.3), "suez": (30.0, 32.5),
    "panama canal": (9.1, -79.7), "strait of hormuz": (26.5, 56.5), "hormuz": (26.5, 56.5),
    "strait of malacca": (2.5, 101.0), "malacca": (2.5, 101.0),
    "south china sea": (15.0, 115.0), "east china sea": (28.0, 124.0),
    "black sea": (43.0, 34.0), "mediterranean": (35.0, 18.0), "baltic": (58.0, 20.0),
    "shanghai": (31.2, 121.5), "ningbo": (29.9, 121.6), "yantian": (22.6, 114.3),
    "hong kong": (22.3, 114.2), "shenzhen": (22.5, 114.1), "busan": (35.1, 129.0),
    "singapore": (1.3, 103.8), "port klang": (3.0, 101.4), "colombo": (6.95, 79.85),
    "jebel ali": (25.0, 55.06), "dubai": (25.2, 55.3), "rotterdam": (51.95, 4.14),
    "antwerp": (51.26, 4.4), "hamburg": (53.55, 9.99), "felixstowe": (51.96, 1.35),
    "los angeles": (33.74, -118.27), "long beach": (33.75, -118.2), "new york": (40.67, -74.04),
    "savannah": (32.08, -81.09), "houston": (29.76, -95.37), "vancouver": (49.28, -123.12),
    "montreal": (45.5, -73.57), "santos": (-23.96, -46.3), "callao": (-12.05, -77.15),
    "china": (35.0, 105.0), "taiwan": (23.7, 121.0), "japan": (36.0, 138.0),
    "south korea": (36.0, 128.0), "vietnam": (16.0, 107.0), "indonesia": (0.0, 115.0),
    "malaysia": (4.0, 102.0), "philippines": (12.0, 122.0), "bangladesh": (24.0, 90.0),
    "pakistan": (30.0, 70.0), "sri lanka": (7.8, 80.7), "india": (20.0, 78.0),
    "turkey": (39.0, 35.0), "egypt": (27.0, 30.0), "greece": (39.0, 22.0),
    "italy": (42.0, 12.0), "spain": (40.0, -4.0), "germany": (51.0, 10.0),
    "netherlands": (52.0, 5.0), "united kingdom": (54.0, -2.0), "france": (46.0, 2.0),
    "united states": (39.0, -98.0), "canada": (56.0, -106.0), "mexico": (23.0, -102.0),
    "brazil": (-10.0, -52.0), "argentina": (-34.0, -64.0), "chile": (-33.0, -71.0),
    "south africa": (-29.0, 24.0), "nigeria": (9.0, 8.0), "kenya": (0.0, 37.0),
    "djibouti": (11.6, 43.0), "yemen": (15.5, 48.0), "israel": (31.5, 35.0),
    "lebanon": (33.9, 35.5), "iran": (32.0, 53.0), "iraq": (33.0, 44.0),
    "saudi arabia": (24.0, 45.0), "united arab emirates": (24.0, 54.0), "qatar": (25.3, 51.2),
    "oman": (21.0, 57.0), "russia": (60.0, 90.0), "ukraine": (49.0, 32.0), "poland": (52.0, 19.0),
}

BANDS = [(55, "High"), (35, "Elevated"), (18, "Moderate"), (8, "Low")]
LEVEL_WEIGHT = {"High": 25, "Elevated": 12, "Moderate": 5, "Low": 1}

LANE_RADIUS_KM = 400
PORT_RADIUS_KM = 250
FIRE_RADIUS_KM = 120


def haversine(a, b):
    lat1, lon1, lat2, lon2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    d = 2 * math.asin(math.sqrt(
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2))
    return 6371.0 * d


def fetch(url, timeout=30):
    request = urllib.request.Request(url, headers={"User-Agent": "supply-shock live lane risk"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read().decode("utf-8", "replace")


def _seg_distance(p, a, b):
    """Distance in km from a point to a segment, in a local flat frame.

    Longitudes are unwrapped against the segment start, otherwise a leg that
    crosses the date line is measured the long way round the planet.
    """
    lat0 = math.radians((a[0] + b[0]) / 2)
    kx = 111.32 * math.cos(lat0)
    ky = 110.57

    def unwrap(lon, near):
        while lon - near > 180:
            lon -= 360
        while near - lon > 180:
            lon += 360
        return lon

    ax, ay = a[1] * kx, a[0] * ky
    bx, by = unwrap(b[1], a[1]) * kx, b[0] * ky
    px, py = unwrap(p[1], a[1]) * kx, p[0] * ky
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def nearest_lane(lat, lon, lanes):
    best = None
    for lane in lanes:
        points = lane["waypoints"]
        for i in range(len(points) - 1):
            distance = _seg_distance((lat, lon), points[i], points[i + 1])
            if best is None or distance < best[0]:
                best = (distance, lane)
    return best


def nearest_port(lat, lon, ports):
    best = None
    for port in ports:
        distance = haversine((lat, lon), (port["lat"], port["lon"]))
        if best is None or distance < best[0]:
            best = (distance, port)
    return best


def parse_rss(xml):
    """Tiny RSS reader: title, link, pubDate and description per item."""
    import re
    items = []
    for raw in re.findall(r"<item>(.*?)</item>", xml, re.S):
        def take(tag):
            found = re.search(r"<" + tag + r"[^>]*>(.*?)</" + tag + ">", raw, re.S)
            if not found:
                return ""
            text = found.group(1)
            text = re.sub(r"<!\[CDATA\[(.*?)\]\]>", r"\1", text, flags=re.S)
            text = re.sub(r"<[^>]+>", " ", text)
            import html as _html
            return _html.unescape(text).strip()
        items.append({
            "title": take("title"),
            "link": take("link"),
            "pub": take("pubDate"),
            "desc": take("description"),
            "source": take("source"),
        })
    return items


MARITIME = re.compile(r"\b(ship|ships|shipping|vessel|vessels|port|ports|container|containers|freight|cargo|"
                      r"tanker|tankers|canal|strait|terminal|terminals|maritime|tariff|tariffs|duty|duties|"
                      r"imports|exports|supply chain|trade route|carrier|carriers|dockworkers?|customs)\b", re.I)


def find_place(text):
    low = text.lower()
    best = None
    for name, coords in PLACES.items():
        if name in low and (best is None or len(name) > len(best[0])):
            best = (name, coords)
    return best


def _direct_link(link):
    """Bing's RSS hands back a click wrapper; the real article URL rides in it."""
    if not link:
        return ""
    if "bing.com/news/apiclick" in link:
        query = urllib.parse.parse_qs(urllib.parse.urlparse(link).query)
        target = (query.get("url") or [""])[0]
        return target if target.startswith("http") else ""
    return link if link.startswith("http") else ""


def _fetch_news(url, timeout=25):
    request = urllib.request.Request(url, headers={"User-Agent": 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36'})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read().decode("utf-8", "replace")


def news_threats(lanes, ports, days=21, keep=10):
    """Political and economic threats from free news feeds.

    Every record keeps the headline, the outlet, the date and the article link,
    so a reader can check the claim. These are reports, not official alerts, and
    the record says so.
    """
    from email.utils import parsedate_to_datetime
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    found = {}
    for kind, query in NEWS_QUERIES:
        url = ("https://www.bing.com/news/search?q=" + urllib.parse.quote(query)
               + "&format=RSS&count=30")
        try:
            xml = _fetch_news(url)
        except Exception:
            continue
        for item in parse_rss(xml):
            item["link"] = _direct_link(item["link"])
            if not item["link"]:
                continue
            title = item["title"]
            if not title or title in found:
                continue
            try:
                published = parsedate_to_datetime(item["pub"])
            except Exception:
                continue
            if published.tzinfo is None:
                published = published.replace(tzinfo=timezone.utc)
            if published < cutoff:
                continue
            if not MARITIME.search(title + " " + item["desc"]):
                continue
            place = find_place(title + " " + item["desc"])
            if not place:
                continue
            lane_km, lane = nearest_lane(place[1][0], place[1][1], lanes)
            port_km, port = nearest_port(place[1][0], place[1][1], ports)
            found[title] = (kind, place, published, item, lane_km, lane, port_km, port)

    threats = []
    for title, (kind, place, published, item, lane_km, lane, port_km, port) in found.items():
        label, hazard = NEWS_KINDS[kind]
        age_days = max(0, (datetime.now(timezone.utc) - published).days)
        recency = 1.0 if age_days <= 7 else 0.8 if age_days <= 14 else 0.6
        proximity = max(0.0, 1 - min(1.0, min(lane_km / LANE_RADIUS_KM, port_km / PORT_RADIUS_KM)))
        score = round(100 * hazard * recency * (0.35 + 0.65 * proximity), 1)
        level = band(score)
        if not level:
            continue
        outlet = item["source"] or ""
        if not outlet:
            host = urllib.parse.urlparse(item["link"]).netloc
            outlet = host.replace("www.", "").split(".")[0].title() if host else "News report"
        clean_title = title
        if outlet and clean_title.endswith(" - " + outlet):
            clean_title = clean_title[: -(len(outlet) + 3)]
        threats.append({
            "id": "news-" + str(abs(hash(title)) % 10**12),
            "source": outlet,
            "source_url": item["link"],
            "date": published.date().isoformat(),
            "updated": published.date().isoformat(),
            "kind": label,
            "category": CATEGORY.get(label, "political"),
            "title": clean_title,
            "place": place[0].title(),
            "lat": place[1][0],
            "lon": place[1][1],
            "lane": lane["id"],
            "lane_name": lane["name"],
            "lane_km": round(lane_km),
            "port": port["name"],
            "port_km": round(port_km),
            "alert": "reported",
            "score": score,
            "level": level,
            "basis": (f"Reported by {outlet or 'a news feed'} on {published.date().isoformat()}: a {label} story "
                      f"naming {place[0].title()}, which sits {round(lane_km)} km from the {lane['name']} lane and "
                      f"{round(port_km)} km from {port['name']}. This is a news report, not an official alert."),
            "mitigation": MITIGATION.get(label, MITIGATION["flood"]),
        })
    threats.sort(key=lambda t: -t["score"])
    return threats[:keep]


def band(score):
    for floor, name in BANDS:
        if score >= floor:
            return name
    return None


def gdacs_threats(lanes, ports, days=45):
    today = date.today()
    query = urllib.parse.urlencode({
        "fromDate": (today - timedelta(days=days)).isoformat(),
        "toDate": today.isoformat(),
        "alertlevel": "Green;Orange;Red",
    })
    payload = json.loads(fetch(GDACS_URL + "?" + query))
    threats = []
    for feature in payload.get("features", []):
        props = feature.get("properties", {})
        coords = (feature.get("geometry") or {}).get("coordinates") or []
        if len(coords) < 2:
            continue
        lon, lat = coords[0], coords[1]
        lane_km, lane = nearest_lane(lat, lon, lanes)
        port_km, port = nearest_port(lat, lon, ports)
        if lane_km > LANE_RADIUS_KM and port_km > PORT_RADIUS_KM:
            continue
        reach = min(lane_km / LANE_RADIUS_KM, port_km / PORT_RADIUS_KM)
        code = props.get("eventtype", "")
        kind, hazard = GDACS_KINDS.get(code, (props.get("eventtype", "event").lower(), 0.5))
        alert = props.get("alertlevel", "Green")
        proximity = max(0.0, 1 - min(1.0, reach))
        score = round(100 * hazard * ALERT_WEIGHT.get(alert, 0.35) * (0.35 + 0.65 * proximity), 1)
        level = band(score)
        if not level:
            continue
        url = (props.get("url") or {}).get("report") or "https://www.gdacs.org/"
        on_lane = lane_km <= LANE_RADIUS_KM
        threats.append({
            "id": "gdacs-" + str(props.get("eventid")) + "-" + str(props.get("episodeid")),
            "source": "GDACS",
            "source_url": url,
            "date": (props.get("fromdate") or "")[:10],
            "updated": (props.get("todate") or "")[:10],
            "kind": kind,
            "title": props.get("eventname") or props.get("name") or kind,
            "place": props.get("country") or "",
            "lat": lat,
            "lon": lon,
            "lane": lane["id"],
            "lane_name": lane["name"],
            "lane_km": round(lane_km),
            "port": port["name"],
            "port_km": round(port_km),
            "alert": alert,
            "score": score,
            "level": level,
            "basis": (f"{alert} alert {kind} from GDACS, {round(lane_km)} km from the {lane['name']} lane "
                      f"and {round(port_km)} km from {port['name']}."),
            "mitigation": MITIGATION.get(kind, MITIGATION["flood"]),
        })
    return threats


def firms_threats(lanes, ports, watch, key, box=1.5):
    if not key:
        return []
    clusters = []
    for name in watch:
        port = next((p for p in ports if p["name"] == name), None)
        if not port:
            continue
        west, east = port["lon"] - box, port["lon"] + box
        south, north = port["lat"] - box, port["lat"] + box
        bbox = f"{west:.2f},{south:.2f},{east:.2f},{north:.2f}"
        url = FIRMS_AREA.format(key=key, source="VIIRS_SNPP_NRT", bbox=bbox)
        try:
            text = fetch(url, timeout=30)
        except urllib.error.HTTPError:
            continue
        rows = list(csv.DictReader(io.StringIO(text)))
        near = [row for row in rows if row.get("latitude")
                and haversine((float(row["latitude"]), float(row["longitude"])),
                              (port["lat"], port["lon"])) <= FIRE_RADIUS_KM]
        if len(near) < 5:
            continue
        lat = sum(float(r["latitude"]) for r in near) / len(near)
        lon = sum(float(r["longitude"]) for r in near) / len(near)
        lane_km, lane = nearest_lane(lat, lon, lanes)
        count = len(near)
        score = min(100.0, round(12 + 4.5 * count, 1))
        level = band(score)
        if not level:
            continue
        clusters.append({
            "id": "firms-" + port["name"].lower().replace(" ", "-"),
            "source": "NASA FIRMS",
            "source_url": "https://firms.modaps.eosdis.nasa.gov/map/#d:24hrs;@" + f"{lon:.2f},{lat:.2f},8z",
            "date": max(r.get("acq_date", "") for r in near),
            "updated": max(r.get("acq_date", "") for r in near),
            "kind": "fire detection",
            "title": f"{count} fire detections near {port['name']}",
            "place": port["name"],
            "lat": lat,
            "lon": lon,
            "lane": lane["id"],
            "lane_name": lane["name"],
            "lane_km": round(lane_km),
            "port": port["name"],
            "port_km": 0,
            "alert": "satellite",
            "score": score,
            "level": level,
            "basis": f"NASA FIRMS VIIRS picked up {count} thermal detections within {FIRE_RADIUS_KM} km of {port['name']} in the last 24 hours.",
            "mitigation": MITIGATION["fire detection"],
        })
    return clusters


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--lanes", default="data/trunk-lanes.json")
    parser.add_argument("--out", default="threats.json")
    parser.add_argument("--key", default=os.environ.get("FIRMS_MAP_KEY", ""))
    args = parser.parse_args()

    with open(args.lanes) as handle:
        config = json.load(handle)
    lanes = config["lanes"]
    ports = config["ports"]

    threats = []
    problems = []
    try:
        threats += gdacs_threats(lanes, ports)
    except Exception as exc:  # a dead feed must not blank the layer
        problems.append(f"GDACS: {exc}")
    try:
        threats += firms_threats(lanes, ports, config.get("fire_watch", []), args.key)
    except Exception as exc:
        problems.append(f"FIRMS: {exc}")
    try:
        threats += news_threats(lanes, ports)
    except Exception as exc:
        problems.append(f"News: {exc}")

    for threat in threats:
        threat.setdefault("category", CATEGORY.get(threat["kind"], "environmental"))

    # Standing conditions: structural cost and routing facts that stay on the
    # map whether or not they are in the news this week. They carry the same
    # citation discipline, and they are kept out of the live index so the number
    # still says what is happening now.
    standing = []
    standing_as_of = ""
    standing_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                                 "data", "standing-threats.json")
    try:
        with open(standing_path) as handle:
            standing_doc = json.load(handle)
        standing_as_of = standing_doc.get("as_of", "")
        lane_names = {lane["id"]: lane.get("name", lane["id"]) for lane in lanes}
        for item in standing_doc.get("threats", []):
            record = dict(item)
            record["standing"] = True
            record["alert"] = "standing"
            record["score"] = 0
            record["lane"] = (record.get("lanes") or [""])[0]
            record["lane_name"] = lane_names.get(record["lane"], record["lane"])
            record["lane_km"] = record.get("lane_km", 0)
            record["lanes"] = record.get("lanes", [])
            standing.append(record)
    except Exception as exc:
        problems.append(f"standing: {exc}")

    merged = 0
    deduped = {}
    for threat in threats:
        if threat["source"] == "GDACS":
            key = (threat["title"], threat["date"])
            if key in deduped:
                merged += 1
                if threat["score"] > deduped[key]["score"]:
                    deduped[key] = threat
                continue
            deduped[key] = threat
        else:
            deduped[threat["id"]] = threat
    threats = sorted(deduped.values(), key=lambda t: -t["score"])

    lane_rows = []
    for lane in lanes:
        own = [t for t in threats if t["lane"] == lane["id"]]
        counts = {name: sum(1 for t in own if t["level"] == name) for name in ("High", "Elevated", "Moderate", "Low")}
        by_category = {cat: sum(1 for t in own if t.get("category") == cat) for cat in ("environmental", "political", "economic")}
        worst = next((name for name in ("High", "Elevated", "Moderate", "Low") if counts[name]), None)
        lane_rows.append({
            "id": lane["id"],
            "name": lane["name"],
            "detail": lane.get("detail", ""),
            "level": worst,
            "counts": counts,
            "by_category": by_category,
            "events": len(own),
        })

    counts = {name: sum(1 for t in threats if t["level"] == name) for name in ("High", "Elevated", "Moderate", "Low")}
    top = sorted((t["score"] for t in threats), reverse=True)[:5]
    index = round(sum(top) / len(top), 1) if top else 0
    index_band = ("High" if index >= 60 else "Elevated" if index >= 35 else "Moderate" if index >= 15 else "Low")
    index = int(round(index))

    payload = {
        "generated_at": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
        "index": {"value": index, "band": index_band, "counts": counts, "events": len(threats),
                  "by_category": {cat: sum(1 for t in threats if t.get("category") == cat)
                                  for cat in ("environmental", "political", "economic")}},
        "radius_km": {"lane": LANE_RADIUS_KM, "port": PORT_RADIUS_KM, "fire": FIRE_RADIUS_KM},
        "sources": [
            {"name": "GDACS", "url": "https://www.gdacs.org/",
             "what": "UN and EU disaster alerts, every hazard type, with alert levels"},
            {"name": "NASA FIRMS", "url": "https://firms.modaps.eosdis.nasa.gov/",
             "what": "satellite fire detections, last 24 hours"},
        ],
        "problems": problems,
        "merged_duplicates": merged,
        "standing_as_of": standing_as_of,
        "standing_count": len(standing),
        "lanes": lane_rows,
        "threats": threats + standing,
    }
    with open(args.out, "w") as handle:
        json.dump(payload, handle, indent=1)
    print(f"wrote {args.out}: {len(threats)} threats, index {index} ({index_band}), {len(problems)} source problems")
    for threat in threats[:6]:
        print(" ", threat["level"], threat["score"], threat["kind"], "|", threat["lane_name"], "|", threat["date"])


if __name__ == "__main__":
    main()
