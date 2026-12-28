"""python build-drone-tunnels.py korea.osm.pbf (osmium).
OpenStreetMap contributors, ODbL. Only public road geometry and dimensions.
Seoul project lengths include approaches https://news.seoul.go.kr/citybuild/archives/511115
"""
import sys,json,math,re
from pathlib import Path
import osmium
out=[]
def number(t):
 m=re.match(r'^([0-9]+(?:\.[0-9]+)?)\s*m?$',t or '')
 return float(m[1]) if m else 0
for w in osmium.FileProcessor(sys.argv[1]).with_locations().with_filter(osmium.filter.TagFilter(('tunnel','yes'))):
 if not w.is_way():continue
 t=w.tags
 road=t.get('highway')
 if road not in ['motorway','trunk','primary','secondary','tertiary','unclassified','motorway_link','trunk_link','primary_link','secondary_link','residential']:continue
 pts=[]
 for n in w.nodes:
  if not n.location.valid():continue
  p=[round(n.lon,6),round(n.lat,6)]
  if not pts or p!=pts[-1]:pts.append(p)
 if len(pts)<2:continue
 length=sum(math.hypot(111320*math.cos(math.radians(b))*(a-c),110990*(b-e)) for (a,b),(c,e) in zip(pts,pts[1:]))
 if length<12:continue
 title=t.get('tunnel:name') or ''
 street=t.get('name') or ''
 box='지하' in title or ('터널' not in title and length<160)
 lanes=int(number(t.get('lanes')))
 width=number(t.get('width'))
 maxh=number(t.get('maxheight'))
 one=t.get('oneway') in ['yes','1','-1'] or road=='motorway'
 if t.get('oneway')=='-1':pts.reverse()
 total={830250852:2990,871551501:402}.get(w.id)
 if total:lanes=3
 out.append(dict(id=w.id,name=title or street or ('지하차도' if box else '도로 터널'),street=street if title else '',box=box,one=one,lanes=lanes,width=width,limit=maxh,line=pts,total=total))
out.sort(key=lambda r:0 if r['id']==830250852 else 1 if r['id']==871551501 else 2 if '터널' in r['name'] and len(r['line'])>12 else 3)
root=Path(__file__).resolve().parents[1]/'public/geo/underground'
root.mkdir(exist_ok=True,parents=True)
(root/'roads-v1.json').write_text(json.dumps({'license':'© OpenStreetMap contributors · ODbL 1.0 https://www.openstreetmap.org/copyright','roads':out},ensure_ascii=False,separators=(',',':')),encoding='utf8')
print(len(out))