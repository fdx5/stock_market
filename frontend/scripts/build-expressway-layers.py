"""Extract only official OSM way geometry and layer tags, no contributor metadata.
Run with python + osmium and the public Geofabrik South Korea .osm.pbf extract.
Example: python scripts/build-expressway-layers.py south-korea-latest.osm.pbf public/geo/motorway-v1
"""
from pathlib import Path
from collections import defaultdict
import sys,json,math

def extract(src):
    if src.suffix=='.json':
        for i,(tags,points) in enumerate(json.loads(src.read_text())):
            yield i,tags,points
    else:
        import osmium
        roads=osmium.filter.TagFilter(('highway','motorway'),('highway','motorway_link'))
        stream=osmium.FileProcessor(str(src)).with_locations().with_filter(roads)
        for w in stream:
            if w.is_way() and w.tags.get('bridge') not in (None,'no'):
                yield w.id,dict(w.tags),[(n.lon,n.lat) for n in w.nodes if n.location.valid()]

def main(src,out):
    regions=defaultdict(list)
    n=0
    for id,t,p in extract(src):
        h=t.get('highway')
        if h not in ('motorway','motorway_link') or t.get('bridge') in (None,'no') or len(p)<2: continue
        if t.get('tunnel') not in (None,'no') or t.get('oneway') in ('no','-1'): continue
        try: layer=int(t.get('layer','1'))
        except ValueError:continue
        if not 1<=layer<=6: continue
        # Decimetre coordinates. Duplicate whole ways at cell edges.
        coords=[round(v*1e6) for point in p for v in point]
        x,y=zip(*p)
        for a in range(math.floor(min(x)*4),math.floor(max(x)*4)+1):
            for b in range(math.floor(min(y)*4),math.floor(max(y)*4)+1):
                regions[f'{a}-{b}'].append([id,layer,int(h.endswith('_link')),*coords])
        n+=1
    out.mkdir(parents=True,exist_ok=True)
    for name,rows in regions.items():
        (out/(name+'.json')).write_text(json.dumps(rows,separators=(',',':')),encoding='utf8')
    (out/'index.json').write_text(json.dumps(sorted(regions)),encoding='utf8')
    print(n,'bridge ways in',len(regions),'regions')
if __name__=='__main__':main(Path(sys.argv[1]),Path(sys.argv[2]))