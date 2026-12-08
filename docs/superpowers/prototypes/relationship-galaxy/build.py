"""Builds galaxy-v5.html from the public Star Wars world on api.loreum.app.

Run from anywhere: python -I build.py [--refresh]
--refresh re-downloads the API responses and portraits into raw/.
The output is one self-contained HTML file; portraits are inlined as
cropped 160px JPEG data URIs, so only Three.js and fonts load from CDNs.
"""
import base64, io, json, os, sys, urllib.request
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "raw")
API = "https://api.loreum.app/v1/worlds/star-wars"
ENDPOINTS = {"ents": "/entities", "rels": "/relationships", "tl": "/timeline", "eras": "/eras", "world": ""}


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "relmap-prototype"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def load(name, refresh):
    path = os.path.join(RAW, name + ".json")
    if refresh or not os.path.exists(path):
        os.makedirs(RAW, exist_ok=True)
        with open(path, "wb") as f:
            f.write(fetch(API + ENDPOINTS[name]))
    with open(path, encoding="utf-8") as f:
        return json.load(f)


# Mirrors entityPath() in apps/web/lib/references.ts: built-in types have fixed segments,
# items use their item type's slug.
ENTITY_ROUTE = {"CHARACTER": "characters", "LOCATION": "locations", "ORGANIZATION": "organizations"}


def entity_href(e):
    item_type = ((e.get("item") or {}).get("itemType") or {}).get("slug")
    segment = ENTITY_ROUTE.get(e["type"]) or item_type or "items"
    return f"https://loreum.app/projects/star-wars/entities/{segment}/{e['slug']}"


def plain(text):
    """The prototype's copy rules exclude em and en dashes, so world text is rewritten with commas."""
    return (text or "").replace(" — ", ", ").replace("—", ", ").replace(" – ", ", ").replace("–", " to ")


def portrait(url, crop, refresh):
    """Square-crops around the entity's focal point and returns a data URI."""
    path = os.path.join(RAW, "img", url.rsplit("/", 1)[-1])
    if refresh or not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(fetch(url))
    im = Image.open(path).convert("RGB")
    w, h = im.size
    side = min(w, h)
    fx, fy = (crop or {}).get("x", 50), (crop or {}).get("y", 50)
    left, top = round((w - side) * fx / 100), round((h - side) * fy / 100)
    im = im.crop((left, top, left + side, top + side)).resize((160, 160), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=82)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


# Prototype-only data: two-sided labels and periods (years) that the real model would store.
P = {  # (src,label,tgt): (sourceSide, targetSide, start, end)
 ('resistance','At war','first-order'):('At war with','At war with',28,35),
 ('han-solo','Captain','millennium-falcon'):('Captain of','Captained by',-10,34),
 ('galactic-republic','Clone Wars','confederacy-of-independent-systems'):('At war with','At war with',-22,-19),
 ('han-solo','Co-pilot & life debt','chewbacca'):('Co-pilot is','Co-pilot of',-10,34),
 ('poe-dameron','Commander','resistance'):('Commander in','Commanded by',28,None),
 ('galactic-empire','Constructed','death-star'):('Built','Built by',-19,0),
 ('finn','Deserter','first-order'):('Deserted','Deserted by',34,None),
 ('luke-skywalker','Destined confrontation','anakin-skywalker'):('Confronted','Confronted by',3,4),
 ('rey','Dyad in the Force','kylo-ren'):('Dyad with','Dyad with',34,35),
 ('han-solo','Father','kylo-ren'):('Father of','Son of',None,None),
 ('anakin-skywalker','Father','luke-skywalker'):('Father of','Son of',-19,None),
 ('anakin-skywalker','Father (unknown)','leia-organa'):('Father of','Daughter of',-19,None),
 ('luke-skywalker','Former master','kylo-ren'):('Master of','Apprentice of',22,28),
 ('finn','Friends','poe-dameron'):('Friends with','Friends with',34,None),
 ('rebel-alliance','Galactic Civil War','galactic-empire'):('At war with','At war with',-2,4),
 ('leia-organa','General','resistance'):('General of','Led by',28,35),
 ('emperor-palpatine','Grandfather','rey'):('Grandfather of','Granddaughter of',None,None),
 ('count-dooku','Head of state','confederacy-of-independent-systems'):('Head of','Headed by',-24,-19),
 ('mace-windu','High Council','jedi-order'):('Councilor of','Has councilor',None,-19),
 ('leia-organa','Homeworld','alderaan'):('Raised on','Home of',-19,0),
 ('darth-maul','Killed','qui-gon-jinn'):('Killed','Killed by',-32,None),
 ('leia-organa','Leader','rebel-alliance'):('Leader of','Led by',-2,4),
 ('han-solo','Love interest','leia-organa'):('Loves','Loves',3,None),
 ('anakin-skywalker','Married','padme-amidala'):('Married to','Married to',-22,-19),
 ('qui-gon-jinn','Master','obi-wan-kenobi'):('Master of','Apprentice of',None,-32),
 ('yoda','Master','luke-skywalker'):('Master of','Apprentice of',3,4),
 ('obi-wan-kenobi','Master of Anakin','anakin-skywalker'):('Master of','Apprentice of',-32,-19),
 ('obi-wan-kenobi','Mentor','luke-skywalker'):('Mentor of','Mentored by',0,None),
 ('padme-amidala','Mother','luke-skywalker'):('Mother of','Son of',-19,None),
 ('leia-organa','Mother','kylo-ren'):('Mother of','Son of',None,None),
 ('padme-amidala','Mother','leia-organa'):('Mother of','Daughter of',-19,None),
 ('han-solo','Old friend / betrayer / ally','lando-calrissian'):('Friends with','Friends with',None,None),
 ('luke-skywalker','Pilot / Commander','rebel-alliance'):('Member of','Has member',0,4),
 ('emperor-palpatine','Sith Master','count-dooku'):('Master of','Apprentice of',-24,-19),
 ('emperor-palpatine','Sith Master','anakin-skywalker'):('Master of','Apprentice of',-19,4),
 ('emperor-palpatine','Sith Master','darth-maul'):('Master of','Apprentice of',None,-32),
 ('galactic-empire','Succeeded by','first-order'):('Succeeded by','Successor of',5,None),
 ('anakin-skywalker','Supreme Commander','galactic-empire'):('Commander in','Commanded by',-19,4),
 ('kylo-ren','Supreme Leader','first-order'):('Supreme Leader of','Ruled by',34,35),
 ('luke-skywalker','Teacher','rey'):('Teacher of','Student of',34,34),
 ('luke-skywalker','Twin siblings','leia-organa'):('Twin of','Twin of',-19,None),
}
DEATH = {'anakin-skywalker':4,'padme-amidala':-19,'qui-gon-jinn':-32,'count-dooku':-19,'mace-windu':-19,'obi-wan-kenobi':0,'yoda':4,'emperor-palpatine':35,'han-solo':34,'luke-skywalker':34,'leia-organa':35,'kylo-ren':35,'alderaan':0,'death-star':0,'galactic-empire':5,'confederacy-of-independent-systems':-19,'galactic-republic':-19,'rebel-alliance':5,'starkiller-base':34}
BIRTH = {'luke-skywalker':-19,'leia-organa':-19,'rey':15,'finn':11,'poe-dameron':2,'kylo-ren':5,'rebel-alliance':-2,'galactic-empire':-19,'first-order':5,'resistance':28,'confederacy-of-independent-systems':-24}


def main():
    refresh = "--refresh" in sys.argv
    ents, rels, tl, eras, world = (load(n, refresh) for n in ("ents", "rels", "tl", "eras", "world"))

    nodes = {}
    for e in ents:
        nodes[e["slug"]] = {
            "id": e["slug"], "name": e["name"], "type": e["type"], "summary": plain(e.get("summary")),
            "tags": [t["tag"]["name"] for t in e.get("entityTags", [])],
            "aka": [n["name"] for n in e.get("names", [])],
            "img": portrait(e["imageUrl"], e.get("imageCrop"), refresh) if e.get("imageUrl") else None,
            "href": entity_href(e), "born": BIRTH.get(e["slug"]), "died": DEATH.get(e["slug"]), "events": [],
        }

    edges, unlabelled = [], []
    for x in rels:
        s, t = x["sourceEntity"]["slug"], x["targetEntity"]["slug"]
        key = (s, x["label"], t)
        if key in P:
            a, b, start, end = P[key]
        else:  # A relationship added after the hand-made table: show its label on both sides.
            unlabelled.append(key)
            a = b = x["label"]; start = end = None
        edges.append({"s": s, "t": t, "a": a, "b": b, "from": start, "to": end})

    events = []
    for i, e in enumerate(sorted(tl, key=lambda e: (e["dateValue"], e["sortOrder"]))):
        slugs = [x["entity"]["slug"] for x in e["entities"]] + [c["entity"]["slug"] for c in e["statusChanges"]]
        slugs = list(dict.fromkeys(s for s in slugs if s in nodes))
        events.append({"y": e["dateValue"], "n": plain(e["name"]), "sig": e["significance"],
                       "era": (e.get("era") or {}).get("slug"), "ents": slugs,
                       "status": [[c["entity"]["slug"], c["status"]] for c in e["statusChanges"]]})
        for s in slugs:
            nodes[s]["events"].append(i)
    for n in nodes.values():
        years = [events[i]["y"] for i in n["events"]] + ([n["born"]] if n["born"] is not None else [])
        n["first"] = min(years) if years else None

    data = {
        "world": {"name": world["name"], "slug": world["slug"], "description": plain(world["description"])},
        "nodes": list(nodes.values()), "edges": edges, "events": events,
        "eras": [{"slug": e["slug"], "name": e["name"], "color": e["color"], "from": e["startDate"],
                  "to": e["endDate"], "desc": plain(e["description"])} for e in sorted(eras, key=lambda e: e["sortOrder"])],
    }
    with open(os.path.join(HERE, "template.html"), encoding="utf-8") as f:
        html = f.read()
    payload = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    with open(os.path.join(HERE, "galaxy-v5.html"), "w", encoding="utf-8") as f:
        f.write(html.replace("__DATA__", payload))
    print(f"{len(nodes)} entities, {len(edges)} relationships, {len(events)} events, {len(data['eras'])} eras")
    if unlabelled:
        print("relationships without hand-made labels:", unlabelled)


if __name__ == "__main__":
    main()
