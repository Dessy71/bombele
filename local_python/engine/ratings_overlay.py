"""Rolling-strength overlay — read-only client for the Supabase statedge_ratings blob.

The write path lives in the Vercel cron (api/cron/refresh-strength.js); this module only
READS the blob so the Python engine prices off the same rolling pool. Best-effort by
design: unconfigured/unreachable/absent ⇒ returns None and the caller falls back to the
committed curated snapshot — never an error, never a fabricated overlay.

blend_strength and normalize_name MUST match lib/ratingsEngine.js exactly — the overlay
blob keys are produced by the JS normalizeName.
"""

import json
import os
import re
import time
import unicodedata
import urllib.request

MIN_SAMPLE = 4
PRIOR_N0 = 12.0
_CACHE_TTL_S = 60
_cache = {"ts": 0.0, "value": None, "loaded": False}


def normalize_name(name):
    s = str(name or "").lower()
    s = unicodedata.normalize("NFD", s)
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    s = re.sub(r"\s+", " ", s)
    return s


def blend_strength(observed, prior, n0=PRIOR_N0):
    pa = prior["attack"] if prior else 1.0
    pd = prior["defence"] if prior else 1.0
    if not observed or observed.get("n", 0) < MIN_SAMPLE:
        return {"used": "prior", "weight": 0.0, "attack": pa, "defence": pd, "n": (observed or {}).get("n", 0)}
    w = observed["n"] / (observed["n"] + n0)
    return {
        "used": "blend" if prior else "rolling",
        "weight": round(w, 4),
        "attack": round(w * observed["attack"] + (1 - w) * pa, 4),
        "defence": round(w * observed["defence"] + (1 - w) * pd, 4),
        "n": observed["n"],
    }


def pick_team(teams, raw_name):
    if not teams or not isinstance(teams, dict):
        return None
    return teams.get(normalize_name(raw_name))


def _creds():
    url = (os.environ.get("STATEDGE_SUPABASE_URL") or "").rstrip("/")
    key = os.environ.get("STATEDGE_SUPABASE_SERVICE_ROLE_KEY") or ""
    return url, key


def read_ratings_overlay():
    """Cached read (60s). Returns the payload dict or None. NEVER raises."""
    global _cache
    url, key = _creds()
    if not url or not key:
        return None
    now = time.time()
    if _cache["loaded"] and now - _cache["ts"] < _CACHE_TTL_S:
        return _cache["value"]
    value = None
    try:
        req = urllib.request.Request(
            f"{url}/rest/v1/statedge_ratings?id=eq.1&select=payload,updated_utc",
            headers={"apikey": key, "Authorization": f"Bearer {key}"},
        )
        with urllib.request.urlopen(req, timeout=4) as resp:
            rows = json.loads(resp.read().decode("utf-8") or "[]")
        row = rows[0] if rows else None
        if row and row.get("payload"):
            value = {**row["payload"], "updated_utc": row.get("updated_utc")}
    except Exception:
        value = None
    _cache = {"ts": now, "value": value, "loaded": True}
    return value
