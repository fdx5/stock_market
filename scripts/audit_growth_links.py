"""Read sent posts, append a daily public UTM summary. Never sends a social post."""
import base64
import datetime as dt
import json
import os
from urllib.error import HTTPError
from urllib.parse import parse_qsl, urlsplit

try:
    import social_publish as sp
except ModuleNotFoundError:
    from scripts import social_publish as sp


def summarise(posts, checked_at):
    platforms, missing, dates = {}, [], []
    for service, post in posts:
        row = platforms.setdefault(service, {"posts": 0, "links": 0, "complete": 0})
        row["posts"] += 1
        if post.get("sentAt"):
            dates.append(post["sentAt"])
        for match in sp._SITE_LINK.finditer(post.get("text") or ""):
            row["links"] += 1
            raw = match.group(0)
            query = dict(parse_qsl(urlsplit(raw if raw.startswith("http") else "https://" + raw).query))
            if all(query.get(k, "").strip() for k in ("utm_source", "utm_medium", "utm_campaign")):
                row["complete"] += 1
            else:
                missing.append({"platform": service, "date": post.get("sentAt"), "url": raw})
    return {"checked_at": checked_at, "posts": len(posts),
            "links": sum(p["links"] for p in platforms.values()),
            "complete": sum(p["complete"] for p in platforms.values()),
            "platforms": platforms, "missing": missing[:20],
            "from": min(dates) if dates else checked_at, "to": max(dates) if dates else checked_at,
            "scope": "Buffer 발행 완료 게시물 플랫폼별 최대 50건 표본 · 프로필·외부 수동 게시 제외",
            "note": "기존 SNS 작업에서 하루 한 번 점검한 표본입니다. 링크 태그 존재 여부이며 도착 방문 수가 아닙니다."}


def main():
    now = dt.datetime.now(sp.KST)
    path = f"growth-audits/{now.date().isoformat()}.json"
    repo = os.environ["GITHUB_REPOSITORY"]
    endpoint = f"https://api.github.com/repos/{repo}/contents/{path}"
    token = os.environ["GITHUB_TOKEN"]
    try:
        sp.request(f"{endpoint}?ref={sp.ASSETS_BRANCH}", token=token)
        print("Daily UTM audit already exists; preserved unchanged")
        return
    except HTTPError as exc:
        if exc.code != 404:
            raise RuntimeError("Could not check daily audit receipt") from None
    posts = []
    for service, channel in sp.connected_profiles().items():
        result = sp.buffer(f'''{{ posts(first: 50, input: {{organizationId: "{sp.ORG}",
            filter: {{channelIds: [{json.dumps(channel)}], status: [sent]}}
        }}) {{ edges {{ node {{ text sentAt }} }} }} }}''')
        posts.extend((service, edge["node"]) for edge in result["posts"]["edges"])
    if not posts:
        raise RuntimeError("No sent posts available for audit")
    summary = summarise(posts, now.isoformat())
    body = json.dumps(summary, ensure_ascii=False, indent=2).encode()
    sp.request(endpoint, token=token, method="PUT", data={
        "message": f"Append {now.date()} UTM link audit", "branch": sp.ASSETS_BRANCH,
        "content": base64.b64encode(body).decode()})
    print(f"Audited {summary['posts']} posts; {summary['complete']}/{summary['links']} complete links")


if __name__ == "__main__":
    main()
