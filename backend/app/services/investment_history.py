"""Append-only usage metrics. Opt-in prices and returns are encrypted separately.
No quantities, names, device fingerprints, raw referrals or account identifiers.
"""
import base64
import hashlib
import json
import os
import threading
from datetime import datetime, timedelta, timezone

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.services import my_heatmap_store, page_view_store

_SCHEMA = (
    """CREATE TABLE IF NOT EXISTS investment_events (
       id TEXT PRIMARY KEY, created TEXT NOT NULL, owner TEXT NOT NULL, session TEXT NOT NULL,
       action TEXT NOT NULL, device TEXT NOT NULL, source TEXT NOT NULL, traffic TEXT NOT NULL,
       kr INTEGER NOT NULL, kr_etf INTEGER NOT NULL, us INTEGER NOT NULL, us_etf INTEGER NOT NULL,
       protected_data TEXT
    )""",
    "CREATE INDEX IF NOT EXISTS investment_created ON investment_events(created)",
    "CREATE INDEX IF NOT EXISTS investment_owner ON investment_events(owner,created)",
)
_ready = None
_lock = threading.Lock()


def _use(fn):
    def run(conn):
        global _ready
        with _lock:
            if _ready is not conn:
                for sql in _SCHEMA:
                    conn.execute(sql)
                conn.commit()
                _ready = conn
        return fn(conn)
    return page_view_store._with_connection(run)


def _key():
    raw = os.environ.get("INVESTMENT_HISTORY_KEY") or os.environ.get("AUDIENCE_HMAC_KEY", "")
    if len(raw) < 32:
        return None
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=None,
                info=b"portfolio/history/aesgcm/v1").derive(raw.encode())


def _alias(value):
    return hashlib.sha256(("investment:v1:" + str(value)).encode()).hexdigest()


def record(event, agent):
    eid = str(event.event_id)
    owner = _alias(event.owner)
    traffic, _ = my_heatmap_store.classify_client(agent[:500], event.automated)
    encrypted = None
    if event.details:
        key = _key()
        if key is None:
            return {"ok": False, "reason": "unavailable"}
        nonce = os.urandom(12)
        data = json.dumps([item.model_dump() for item in event.details], separators=(",", ":")).encode()
        aad = (eid + ":" + owner).encode()
        encrypted = "v1:" + base64.urlsafe_b64encode(nonce + AESGCM(key).encrypt(nonce, data, aad)).decode()
    now = datetime.now(timezone.utc).isoformat()

    def write(conn):
        conn.execute("""INSERT OR IGNORE INTO investment_events
                     (id,created,owner,session,action,device,source,traffic,kr,kr_etf,us,us_etf,protected_data)
                     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                     (eid, now, owner, _alias(event.session), event.action, event.device, event.source,
                      traffic, *event.counts, encrypted))
        conn.commit()
        return {"ok": True, "history": bool(_key())}
    return _use(write)


def stats(days):
    now = datetime.now(timezone.utc)
    start = (now - timedelta(days=days)).isoformat()

    def read(conn):
        def query(columns, tail="", humans=True):
            condition = " AND traffic='human'" if humans else ""
            stmt = f"SELECT {columns} FROM investment_events WHERE created>=?{condition} {tail}"
            return [list(row) for row in conn.execute(stmt, (start,)).fetchall()]

        return {
            "days": days, "at": now.isoformat(), "history": bool(_key()),
            "actions": query("action,count(*),count(distinct owner)", "GROUP BY action ORDER BY 2 DESC"),
            "devices": query("device,count(*),count(distinct owner)", "AND action='visit' GROUP BY device"),
            "sources": query("source,count(*),count(distinct owner)", "AND action='visit' GROUP BY source"),
            "traffic": query("traffic,count(*),count(distinct owner)", "AND action='visit' GROUP BY traffic", False),
            "daysData": query("""date(created,'+9 hours'),sum(action='visit'),
                              count(distinct case when action='visit' then owner end),
                              count(distinct case when action IN ('add','import','edit') then owner end),
                              sum(action='snapshot')""", "GROUP BY 1 ORDER BY 1 DESC"),
            "visits": query("count(*),count(distinct session),count(distinct owner),"
                            "count(distinct case when kr+kr_etf+us+us_etf>0 then owner end)",
                            "AND action='visit'")[0],
            "returning": conn.execute("""SELECT count(*) FROM
                (SELECT owner FROM investment_events WHERE created>=? AND traffic='human' AND action='visit'
                 GROUP BY owner HAVING count(distinct date(created,'+9 hours'))>1)""", (start,)).fetchone()[0],
            "mix": conn.execute("""WITH ranked AS (SELECT kr,kr_etf,us,us_etf,
                    row_number() OVER (PARTITION BY owner ORDER BY created DESC) AS seq
                    FROM investment_events WHERE created>=? AND traffic='human')
                    SELECT sum(kr),sum(kr_etf),sum(us),sum(us_etf),sum(kr+kr_etf+us+us_etf>0)
                    FROM ranked WHERE seq=1""", (start,)).fetchone()[:],
            "recent": query("created,substr(owner,1,8),device,action,kr,kr_etf,us,us_etf,source",
                            "ORDER BY created DESC LIMIT 60"),
        }
    return _use(read)
