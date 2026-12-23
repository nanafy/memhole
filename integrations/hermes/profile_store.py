"""Per-profile storage, scope opt-in, clone/rename safety, and forget continuity for Hermes memhole."""

from __future__ import annotations

import json
import logging
import os
import shutil
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger(__name__)
SCOPE_FILE, DATA_DIR_NAME, OWNER_FILE = "memhole.json", "memhole-data", ".hermes-owner"
FORGET_KEYS = ("session", "agent", "scope", "at", "from")


def norm_path(path: str | Path) -> str:
    try:
        return str(Path(path).expanduser().resolve())
    except (OSError, RuntimeError):
        return os.path.normpath(os.path.expanduser(str(path)))


def same_path(a: str | Path, b: str | Path) -> bool:
    na, nb = norm_path(a), norm_path(b)
    return na.casefold() == nb.casefold() if os.name == "nt" else na == nb


def default_hermes_home() -> Path:
    try:
        from hermes_constants import get_hermes_home
        return Path(get_hermes_home())
    except Exception:
        env = (os.environ.get("HERMES_HOME") or "").strip()
        return Path(env).expanduser() if env else Path.home() / ".hermes"


def shared_default_home() -> Path:
    before = Path.home() / ".memory-search"
    return before if before.exists() else Path.home() / ".memhole"


def default_memhole_home() -> Path:
    env_home = (os.environ.get("MEMHOLE_HOME") or "").strip()
    return Path(env_home).expanduser() if env_home else shared_default_home()


def shared_config_path() -> Path:
    env_cfg = (os.environ.get("MEMHOLE_CONFIG") or "").strip()
    return Path(env_cfg).expanduser() if env_cfg else default_memhole_home() / "config.json"


def cache_dir() -> str:
    env_cache = (os.environ.get("MEMHOLE_CACHE_DIR") or "").strip()
    return norm_path(env_cache) if env_cache else norm_path(shared_default_home())


def read_json_dict(path: Path) -> Optional[dict]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def atomic_write_json(path: Path, data: dict, mode: Optional[int] = None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    try:
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode if mode is not None else 0o666)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
        if mode is not None and os.name != "nt":
            try:
                os.chmod(tmp, mode)
            except OSError:
                pass
        for attempt in range(10):
            try:
                os.replace(tmp, path)
                return
            except PermissionError:
                if os.name != "nt" or attempt == 9:
                    raise
                time.sleep(0.02 * (attempt + 1))
    except BaseException:
        try:
            tmp.unlink()
        except OSError:
            pass
        raise


def with_config_lock(cfg_path: Path, fn) -> None:
    """Match memhole's SQLite lock protocol (core/file-lock.mjs) on `<config.json>.lock`."""
    cfg_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(cfg_path) + ".lock", timeout=5.0, isolation_level=None)
    try:
        conn.execute("BEGIN IMMEDIATE")
        try:
            fn()
        finally:
            try:
                conn.execute("ROLLBACK")
            except sqlite3.Error:
                pass
    finally:
        conn.close()


def read_scope(hermes_home: Path) -> str:
    data = read_json_dict(hermes_home / SCOPE_FILE)
    rec = data.get("hermes_home") if data and data.get("index_scope") == "shared" else None
    return "shared" if isinstance(rec, str) and rec.strip() and same_path(rec, hermes_home) else "isolated"


def write_scope(hermes_home: Path, scope: str) -> None:
    chosen = "shared" if scope == "shared" else "isolated"
    atomic_write_json(hermes_home / SCOPE_FILE, {"index_scope": chosen, "hermes_home": norm_path(hermes_home)}, mode=0o600)


def _profile_session_ids(hermes_home: Path) -> Optional[set[str]]:
    """Return this profile's session IDs from `state.db`, empty set if absent, or None on read error."""
    db_path = hermes_home / "state.db"
    if not db_path.is_file():
        return set()
    try:
        conn = sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True, timeout=5.0)
        try:
            return {str(r[0]) for r in conn.execute("SELECT id FROM sessions") if r and r[0]}
        finally:
            conn.close()
    except (OSError, sqlite3.Error) as e:
        logger.warning("memhole: could not read %s for forget carryover: %s", db_path, e)
        return None


def _extract_hermes_forgets(cfg: dict, known_sids: Optional[set[str]] = None) -> tuple[list[dict], dict[str, list[str]]]:
    forgets = [
        {k: e[k] for k in FORGET_KEYS if k in e}
        for e in (cfg.get("forget") or [])
        if isinstance(e, dict) and e.get("agent") == "hermes" and isinstance(e.get("session"), str)
        and (known_sids is None or e["session"] in known_sids)
    ]
    cuts = {
        sid: [h for h in hashes if isinstance(h, str)]
        for sid, hashes in (cfg.get("partCuts") or {}).items()
        if isinstance(cfg.get("partCuts"), dict) and isinstance(sid, str) and isinstance(hashes, list)
        and (known_sids is None or sid in known_sids) and any(isinstance(h, str) for h in hashes)
    }
    return forgets, cuts


def merge_hermes_forgets(src_cfg: Path, dst_cfg: Path, *, create_dir: bool, known_sids: Optional[set[str]] = None) -> None:
    """Carry Hermes forget entries and partCuts (IDs/hashes only) from `src_cfg` into `dst_cfg`."""
    if same_path(src_cfg, dst_cfg):
        return
    src = read_json_dict(src_cfg)
    if not src:
        return
    forgets, cuts = _extract_hermes_forgets(src, known_sids=known_sids)
    if (not forgets and not cuts) or (not create_dir and not (dst_cfg.is_file() or (dst_cfg.parent / "memory.db").is_file())):
        return

    def _apply() -> None:
        dst = read_json_dict(dst_cfg)
        if dst is None:
            logger.warning("memhole: skipping forget mirror because %s does not parse", dst_cfg)
            return
        forgets_changed = cuts_changed = False
        if forgets:
            existing = list(dst.get("forget")) if isinstance(dst.get("forget"), list) else []
            by_sid = {e["session"]: i for i, e in enumerate(existing) if isinstance(e, dict) and isinstance(e.get("session"), str)}
            for entry in forgets:
                sid = entry["session"]
                if sid not in by_sid:
                    by_sid[sid] = len(existing)
                    existing.append(entry)
                    forgets_changed = True
                elif "from" in existing[by_sid[sid]] and "from" not in entry:
                    existing[by_sid[sid]] = entry
                    forgets_changed = True
            if forgets_changed:
                dst["forget"] = existing
        if cuts:
            dst_cuts = dict(dst.get("partCuts")) if isinstance(dst.get("partCuts"), dict) else {}
            for sid, hashes in cuts.items():
                cur = list(dst_cuts.get(sid)) if isinstance(dst_cuts.get(sid), list) else []
                merged = list(dict.fromkeys([*cur, *hashes]))
                if merged != cur:
                    dst_cuts[sid] = merged
                    cuts_changed = True
            if cuts_changed:
                dst["partCuts"] = dst_cuts
        if forgets_changed or cuts_changed:
            atomic_write_json(dst_cfg, dst)

    try:
        with_config_lock(dst_cfg, _apply)
    except (OSError, sqlite3.Error) as e:
        logger.warning("memhole: could not mirror Hermes forgets to %s: %s", dst_cfg, e)


def _purge_dir_contents(data_dir: Path) -> None:
    """Delete every copied file and subdirectory under `data_dir` except the active lock file."""
    for child in list(data_dir.iterdir()):
        if child.name == "config.json.lock":
            continue
        try:
            if child.is_symlink() or child.is_file():
                child.unlink()
            elif child.is_dir():
                shutil.rmtree(child, ignore_errors=True)
        except OSError:
            pass


def ensure_isolated_store(hermes_home: Path, data_dir: Path) -> None:
    """Initialize `<hermes_home>/memhole-data`, purging `--clone-all` leftovers and carrying over
    this profile's existing Hermes forget/private/hidden rules on first isolated start."""
    data_dir.mkdir(parents=True, exist_ok=True)
    cfg_path, owner_path = data_dir / "config.json", data_dir / OWNER_FILE

    def _init() -> None:
        if owner_path.is_file():
            owner = read_json_dict(owner_path)
            if not owner or not _owned(owner.get("hermes_home"), hermes_home):
                _purge_dir_contents(data_dir)
        if cfg_path.is_file():
            cur = read_json_dict(cfg_path)
            if cur is not None and cur.get("hermesProfileOnly") is not True:
                cur["hermesProfileOnly"] = True
                atomic_write_json(cfg_path, cur)
            atomic_write_json(owner_path, {"hermes_home": norm_path(hermes_home)})
            return
        initial: dict[str, Any] = {"hermesProfileOnly": True, "index": {"agents": ["hermes"]}}
        sids = _profile_session_ids(hermes_home)
        src = read_json_dict(shared_default_home() / "config.json") if (sids is None or sids) else None
        if src:
            forgets, cuts = _extract_hermes_forgets(src, known_sids=sids)
            if forgets:
                initial["forget"] = forgets
            if cuts:
                initial["partCuts"] = cuts
            hidden = [h for h in src["hidden"] if isinstance(h, str)] if isinstance(src.get("hidden"), list) else []
            if hidden:
                initial["hidden"] = hidden
            priv = src.get("private")
            if isinstance(priv, dict):
                carried = {k: [v for v in priv[k] if isinstance(v, str)] for k in ("folders", "projects", "turns") if isinstance(priv.get(k), list)}
                if isinstance(priv.get("sessions"), list):
                    carried["sessions"] = [v for v in priv["sessions"] if isinstance(v, str) and (sids is None or v in sids)]
                carried = {k: v for k, v in carried.items() if v}
                if carried:
                    initial["private"] = carried
        atomic_write_json(cfg_path, initial)
        atomic_write_json(owner_path, {"hermes_home": norm_path(hermes_home)})

    try:
        with_config_lock(cfg_path, _init)
    except (OSError, sqlite3.Error) as e:
        logger.warning("memhole: could not initialize isolated store %s: %s", data_dir, e)


def sync_forgets_into_isolated(hermes_home: Path) -> None:
    """Import forgets/partCuts made while in shared mode back into this profile's isolated config."""
    sids = _profile_session_ids(hermes_home)
    if sids is not None and not sids:
        return
    dst = hermes_home / DATA_DIR_NAME / "config.json"
    for src in (shared_config_path(), shared_default_home() / "config.json"):
        merge_hermes_forgets(src, dst, create_dir=False, known_sids=sids)


def _owned(recorded: Any, hermes_home: Path, expected_old: Optional[Path] = None) -> bool:
    return isinstance(recorded, str) and bool(recorded.strip()) and (
        same_path(recorded, hermes_home) or (expected_old is not None and same_path(recorded, expected_old))
    )


def handle_profile_created(hermes_home: Path) -> None:
    sd = read_json_dict(hermes_home / SCOPE_FILE)
    if sd and isinstance(sd.get("hermes_home"), str) and not same_path(sd["hermes_home"], hermes_home):
        write_scope(hermes_home, "isolated")
    data_dir = hermes_home / DATA_DIR_NAME
    if (data_dir / OWNER_FILE).is_file():
        owner = read_json_dict(data_dir / OWNER_FILE)
        if not owner or not _owned(owner.get("hermes_home"), hermes_home):
            ensure_isolated_store(hermes_home, data_dir)


def handle_profile_renamed(hermes_home: Path, old_name: str = "") -> None:
    norm = norm_path(hermes_home)
    expected_old = hermes_home.parent / old_name if (old_name and hermes_home.parent.name == "profiles") else None
    scope_path, data_dir = hermes_home / SCOPE_FILE, hermes_home / DATA_DIR_NAME
    if scope_path.is_file():
        sd = read_json_dict(scope_path)
        if sd and sd.get("index_scope") in ("isolated", "shared") and _owned(sd.get("hermes_home"), hermes_home, expected_old):
            atomic_write_json(scope_path, {"index_scope": sd["index_scope"], "hermes_home": norm}, mode=0o600)
        else:
            write_scope(hermes_home, "isolated")
    owner_path = data_dir / OWNER_FILE
    if owner_path.is_file():
        owner = read_json_dict(owner_path)
        if owner and _owned(owner.get("hermes_home"), hermes_home, expected_old):
            atomic_write_json(owner_path, {"hermes_home": norm})
        else:
            ensure_isolated_store(hermes_home, data_dir)
