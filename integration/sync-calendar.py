"""Mirror the two already-public SOB Knowledge Base feeds into Supabase.

Run from GitHub Actions; don't use the integration token in browser code.
A failed or invalid fetch never sends an incomplete snapshot.
"""
import json
import os
import re
from datetime import datetime
from urllib.parse import urlparse
from urllib.request import Request, urlopen

import yaml

BASE = "https://raw.githubusercontent.com/Rowdy-Rodent-Industries/sob-docs/main/"
MAX_BYTES = 1_000_000


def read_feed(path):
    with urlopen(Request(BASE + path, headers={"User-Agent": "SOBCalendarSync/1.0"}), timeout=30) as response:
        body = response.read(MAX_BYTES + 1)
    if len(body) > MAX_BYTES:
        raise ValueError("Calendar feed exceeds size limit")
    return body.decode("utf-8")


def timestamp(value):
    if not isinstance(value, str):
        raise ValueError("Calendar timestamps must be quoted ISO strings")
    date = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if date.tzinfo is None:
        raise ValueError("Calendar timestamp has no time zone")
    return date


def normalize(manual, discord):
    if not isinstance(manual, list) or not isinstance(discord, dict) or not isinstance(discord.get("events"), list):
        raise ValueError("Unexpected calendar feed format")
    result = []
    for source, rows in (("manual", manual), ("discord", discord["events"])):
        for event in rows:
            if not isinstance(event, dict):
                raise ValueError("Invalid event")
            if source == "manual" and event.get("enabled") is not True:
                continue
            event_id = event.get("id")
            if not isinstance(event_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", event_id):
                raise ValueError("Invalid event ID")
            if source == "discord":
                if not re.fullmatch(r"discord-[0-9]{17,20}", event_id):
                    raise ValueError("Invalid Discord event ID")
            else:
                event_id = "manual-" + event_id
            title = event.get("title")
            if not isinstance(title, str) or not 1 <= len(title.strip()) <= 200:
                raise ValueError("Invalid event title")
            start = timestamp(event.get("starts_at"))
            end = timestamp(event["ends_at"]) if event.get("ends_at") else None
            if end and end < start:
                raise ValueError("Event ends before it starts")
            link = event.get("link") or None
            if link is not None and (not isinstance(link, str) or len(link) > 500 or urlparse(link).scheme != "https" or not urlparse(link).hostname or any(c.isspace() for c in link)):
                raise ValueError("Invalid event link")
            description = event.get("description") or None
            if description is not None and (not isinstance(description, str) or len(description) > 2000):
                raise ValueError("Invalid description")
            result.append(dict(id=event_id, title=title.strip(), starts_at=start.isoformat(),
                               ends_at=end.isoformat() if end else None, description=description, link=link))
    if len(result) > 500 or len({e["id"] for e in result}) != len(result):
        raise ValueError("Duplicate or oversized calendar feed")
    return result


def main():
    events = normalize(yaml.safe_load(read_feed("_data/events.yml")), json.loads(read_feed("assets/data/discord-events.json")))
    url = os.environ["SUPABASE_URL"].rstrip("/")
    if not re.fullmatch(r"https://[a-z0-9]+\.supabase\.co", url):
        raise ValueError("Invalid Supabase project URL")
    request = Request(url + "/rest/v1/rpc/sob_calendar_sync", method="POST",
                      headers={"apikey": os.environ["SUPABASE_PUBLISHABLE_KEY"], "Content-Type": "application/json"},
                      data=json.dumps({"p_secret": os.environ["SOB_RAIDHELPER_SYNC_SECRET"], "p_events": events}).encode())
    with urlopen(request, timeout=30) as response:
        outcome = json.load(response)
    if outcome.get("saved") is not True:
        raise RuntimeError("Calendar import not confirmed")
    print(f"Calendar synchronized: {len(events)} public events")


if __name__ == "__main__":
    main()
