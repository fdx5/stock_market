"""Turn a public SEMAS quarterly shop ZIP into small, independent gzip cells.

python scripts/build-drone-shops.py <public ZIP> <new empty output directory>
Source https://www.data.go.kr/data/15083033/fileData.do, snapshot 2026-09-30.
No address strings, business IDs, phone numbers or other source columns shipped.
"""
import csv
import gzip
import io
import json
import re
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

def collect(archive):
    groups=defaultdict(list)
    for path in archive.namelist():
        if not path.lower().endswith('.csv'):
            continue
        with archive.open(path) as file:
            rows=csv.reader(io.TextIOWrapper(file,encoding='utf-8-sig'))
            header=next(rows)
            fields=[header.index(k) for k in ('상호명','지점명','경도','위도','층정보','상권업종대분류명','상권업종소분류명','지번코드')]
            for row in rows:
                if len(row)<len(header):
                    continue
                name,branch,lon,lat,floor,cat,detail,parcel=(row[i].strip() for i in fields)
                if not name or floor not in ('1','1층','01') or not re.fullmatch('[0-9]{19}',parcel):
                    continue
                try:
                    x=round(float(lon)*1e6)
                    y=round(float(lat)*1e6)
                except (ValueError,OverflowError):
                    continue
                if not (124000000<=x<132000000 and 33000000<=y<39000000):
                    continue
                if branch and not name.endswith(branch):
                    name+=' '+branch
                name=' '.join(name.split())
                if not (2<=len(name)<=26):
                    name=''
                kind='c' if '카페' in detail or '커피' in detail else 'p' if '약국' in detail else 'f' if '음식' in cat else 's' if '소매' in cat else 'o'
                groups[(y//50000,x//50000)].append([x%50000,y%50000,parcel,kind,name])
    return groups

def publish(groups,out):
    out.mkdir(parents=True,exist_ok=False)
    manifest=[]
    shown=0
    for (i,j),rows in groups:
        # One unambiguous first-floor occupant per parcel. Keep a blank
        # blocker if multiple parcels overlap a larger building footprint.
        by_parcel=defaultdict(list)
        for row in rows:
            by_parcel[row[2]].append(row)
        records=[]
        for group in by_parcel.values():
            x,y,parcel,kind,title=group[0]
            if len(group)>1 or not title or re.search(r'[@<>]|[0-9]{5}|(?:\d\D*){9}|https?://|[\x00-\x1f]',title):
                title=''
            shown+=bool(title)
            records.append([x,y,parcel,kind,title])
        if not records:
            continue
        raw=json.dumps(records,ensure_ascii=False,separators=(',',':')).encode()
        key=f'{i}_{j}'
        enc=gzip.compress(raw,compresslevel=7,mtime=0)
        assert len(enc)<600000 and len(raw)<3000000
        (out/(key+'.json.gz')).write_bytes(enc)
        manifest.append(key)
    (out/'manifest.json').write_text(json.dumps(sorted(manifest),separators=(',',':')),encoding='utf8')
    (out/'SOURCE.txt').write_text('소상공인시장진흥공단 상가(상권)정보 2026-09-30. 1층 상호와 위치를 격자로 가공. 다중 업소 필지 등은 상호 생략. 현장 간판 사진 또는 영업 보증이 아님. https://www.data.go.kr/data/15083033/fileData.do',encoding='utf8')
    print(len(manifest),'cells',shown,'titles')

if __name__=='__main__':
    with zipfile.ZipFile(sys.argv[1]) as data:
        publish(collect(data).items(),Path(sys.argv[2]))
