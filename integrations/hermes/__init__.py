"""memhole memory provider for Hermes Agent.

memhole indexes coding-agent chats locally (isolated per Hermes profile by default, with opt-in shared indexing) and
searches them on the CPU, with no API key and no network call per search. This provider runs the
`memhole` command, which is installed separately with npm:

- By default each Hermes profile gets its own isolated store under `<hermes_home>/memhole-data` and indexes only that
  profile's `state.db`. Profile owners can opt in to the shared machine-wide index via `hermes memory setup memhole`.
- One `memhole mcp` tool server runs per active profile configuration, handing Hermes all 13 memhole tools. Each call
  names the Hermes session, so private mode and forget stay scoped to the calling chat.
- A `pre_tool_call` hook asks Hermes's human approval gate before `memory_forget` deletes or `memory_setup` /
  `memory_config` changes settings; previews and reads stay automatic.
- After each primary turn and on session end, `memhole index` queues background indexing. Child processes receive a
  minimal allowlisted environment without Hermes provider keys or bot tokens.
- Tools stay off in messaging-gateway sessions. `pre_llm_call` reads the active profile's `config.json` directly from
  disk and blocks later prompts in forgotten chats.

This provider writes only its per-profile scope/store files under `<hermes_home>` (plus opt-in/mirrored Hermes forget
IDs in an existing shared `config.json`) and opens no network connections. memhole's first search downloads its search
models from Hugging Face into the shared model cache; after that it works offline.
"""

from __future__ import annotations

import atexit
import collections
import hashlib
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
import weakref
from pathlib import Path
from typing import Any, Optional

from agent.memory_provider import MemoryProvider, spawn_context_thread

try:
    from . import profile_store as _store
except ImportError:
    import importlib.util as _ilu

    _ps_spec = _ilu.spec_from_file_location("_memhole_profile_store", Path(__file__).with_name("profile_store.py"))
    if not _ps_spec or not _ps_spec.loader:
        raise ImportError("Could not load memhole profile_store module")
    _store = _ilu.module_from_spec(_ps_spec)
    sys.modules["_memhole_profile_store"] = _store
    try:
        _ps_spec.loader.exec_module(_store)
    except BaseException:
        sys.modules.pop("_memhole_profile_store", None)
        raise

logger = logging.getLogger(__name__)

NAME = "memhole"
# The tool server answers its handshake before it loads any model; a cold start of node takes a few seconds.
START_TIMEOUT = 30
CALL_TIMEOUT = 90
# memory_refresh waits up to 150 s for the sweep it asks for (core/refresh.ts).
TOOL_TIMEOUTS = {"memory_refresh": 180}
RETRY_AFTER = 30
# First memhole release with single-profile Hermes isolation and shared cacheDir.
MIN_MEMHOLE = (1, 24, 0)
INDEX_TIMEOUT = 30
PROTOCOL = "2025-06-18"
# The tools Hermes gets, as memhole's server describes them (HERMES_TOOLS in tests/hermes-tools.mjs). memory_forget needs
# memhole 1.22, and an older server answers that it forgot nothing. It serves anything that asks before the server runs
# (Hermes's validator) and a server that cannot start, and it limits what a newer server offers.
# tests/mcp-command.test.mts fails when it differs from the server's.
TOOLS_FILE = Path(__file__).with_name("tools.json")
INSTALL_HINT = "Install memhole with `npm install -g memhole` (Node 22 or newer), then restart Hermes."
SEALED = "This chat is forgotten and sealed. Start a new chat (/new) to keep working."
CONFIG_RETRY = 60
SLOW_HINT = (
    "memhole's {tool} did not answer within {seconds} s and keeps running in the background. A first search "
    "downloads the search models (a few hundred MB) and a first index can take minutes, so ask again in a minute or two."
)
GATEWAY_NOTE = (
    "memhole is off in messaging-gateway sessions: its index holds the machine owner's private coding chats, and "
    "people who message the gateway could read them."
)
# Surfaces where the person at the keyboard is the machine's owner: cli, gui and acp from the same table, tui from
# tui_gateway. A gateway chat is built with its platform's name (gateway/run.py, platform=source.platform.value), so
# any other platform, a fork of one included, gets no tools. Hermes 1.0.7 runs -z, the TUI and ACP through its local
# gateway, which passes the identity keys below with platform cli or acp, so the keys decide only with no platform.
LOCAL_PLATFORMS = frozenset({"", "cli", "tui", "gui", "acp"})
GATEWAY_KEYS = ("gateway_session_key", "user_id", "chat_id")
# A path inside an npm-style .cmd shim, relative to the shim's own folder (%dp0% or %~dp0).
SHIM_TARGET = re.compile(r'"%~?dp0%?\\?([^"%]*?\.[cm]?js)"', re.IGNORECASE)
BASE_ENV_KEYS = frozenset({
    "PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TZ",
    "TMPDIR", "TMP", "TEMP", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME",
    "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR",
    "VK_ICD_FILENAMES", "VK_DRIVER_FILES",
})
WIN_ENV_KEYS = frozenset({
    "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "HOMESHARE", "APPDATA", "LOCALAPPDATA",
    "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT",
    "PROGRAMFILES", "PROGRAMFILES(X86)", "COMMONPROGRAMFILES", "PROGRAMDATA",
    "OS", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE",
})
# Non-secret settings from core/settings.ts; provider API keys, bot tokens, HF_TOKEN, NODE_OPTIONS and sync tokens are never forwarded.
SHARED_MEMHOLE_ENV_KEYS = frozenset({
    "MEMHOLE_HOME", "MEMHOLE_CONFIG", "MEMHOLE_DB", "MEMHOLE_CACHE_DIR",
    "CLAUDE_HOME", "CLAUDE_PROJECTS_DIR", "CLAUDE_HISTORY_FILE",
    "CODEX_HOME", "PI_CODING_AGENT_DIR", "PI_CODING_AGENT_SESSION_DIR",
    "OPENCODE_DB", "MEMHOLE_ANTIGRAVITY_HOME", "HERMES_HOME", "MEMHOLE_HERMES_PROFILE_ONLY", "SWITCHBOARD_HOME",
    "EMBED_URL", "LLAMA_SERVER_BIN", "EMBED_MODEL_PATH", "ONNX_CACHE_DIR",
    "EMBED_BACKEND", "MEMHOLE_EMBED_MODEL", "MEMHOLE_SERVER",
    "SEARCH_FAST", "SHARED_SERVER", "MEMHOLE_SYNC_SERVER",
    "MEMHOLE_SYNC_NOTES", "MEMHOLE_SYNC_TOOLS", "CHECKPOINT_LEVEL",
    "MEMHOLE_DEEP_K", "MEMHOLE_NORMAL_K", "MEMHOLE_SNIPPET_CHARS",
    "MEMHOLE_ABOUT_LINES", "MEMHOLE_TRACE",
})


def _subprocess_env(*, version_only: bool = False, extra: Optional[dict[str, str]] = None, include_shared: bool = True) -> dict[str, str]:
    """Fresh allowlisted environment so memhole never inherits Hermes provider keys or bot tokens."""
    allowed = BASE_ENV_KEYS | (WIN_ENV_KEYS if os.name == "nt" else frozenset())
    if not version_only and include_shared:
        allowed = allowed | SHARED_MEMHOLE_ENV_KEYS
    env = {k: v for k, v in os.environ.items() if (k.upper() if os.name == "nt" else k) in allowed}
    if not version_only and extra:
        if os.name == "nt":
            drop = {ek.upper() for ek in extra}
            env = {k: v for k, v in env.items() if k.upper() not in drop}
        env.update(extra)
    return env


def _parse_version(version: str) -> tuple[int, ...]:
    try:
        return tuple(int(n) for n in version.strip().split("-")[0].split(".")[:3])
    except ValueError:
        return ()


def _too_old_message(version: str) -> str:
    if _parse_version(version) >= MIN_MEMHOLE:
        return ""
    need = ".".join(map(str, MIN_MEMHOLE))
    return (f"memhole {version or '(unknown version)'} is older than {need}, the first that isolates Hermes profiles. "
            f"Run `npm install -g memhole@latest`, then restart Hermes.")


_version_cache: dict[tuple[str, ...], tuple[float, str]] = {}
_version_gen: dict[tuple[str, ...], int] = {}
_version_probes: dict[tuple[str, ...], threading.Lock] = {}
_version_lock = threading.Lock()


def _invalidate_version(cmd: list[str]) -> None:
    key = tuple(cmd)
    with _version_lock:
        _version_cache.pop(key, None)
        _version_gen[key] = _version_gen.get(key, 0) + 1


def _version_error(cmd: list[str]) -> str:
    """Check `memhole --version` before launching `memhole mcp` or `memhole index`, because `mcp` triggers a sweep on startup."""
    key = tuple(cmd)
    with _version_lock:
        probe_lock = _version_probes.setdefault(key, threading.Lock())
    with probe_lock:
        now = time.monotonic()
        with _version_lock:
            cached = _version_cache.get(key)
            if cached and (cached[1] == "" or now - cached[0] < RETRY_AFTER):
                return cached[1]
            gen = _version_gen.get(key, 0)
        try:
            res = subprocess.run(
                cmd + ["--version"],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=START_TIMEOUT,
                env=_subprocess_env(version_only=True),
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except (OSError, subprocess.TimeoutExpired) as e:
            err = f"memhole --version failed: {e}. {INSTALL_HINT}"
        else:
            if res.returncode != 0:
                err = f"memhole --version failed (exit {res.returncode}). {INSTALL_HINT}"
            else:
                lines = [ln.strip() for ln in (res.stdout or "").splitlines() if ln.strip()]
                err = _too_old_message(lines[0] if lines else "")
        with _version_lock:
            if _version_gen.get(key, 0) == gen:
                _version_cache[key] = (time.monotonic(), err)
        return err


_forget_approvals: "collections.OrderedDict[tuple[str, str], float]" = collections.OrderedDict()
_forget_approvals_lock = threading.Lock()
_FORGET_APPROVAL_TTL = 600.0
_FORGET_APPROVAL_MAX = 64


def _canon_args(args: Any) -> str:
    try:
        return json.dumps(args, sort_keys=True, ensure_ascii=False, default=str)
    except Exception:
        return repr(args)


def _record_forget_gate(session_id: str, args: Any) -> None:
    if not session_id:
        return
    key = (session_id, _canon_args(args))
    now = time.monotonic()
    with _forget_approvals_lock:
        _forget_approvals.pop(key, None)
        _forget_approvals[key] = now
        while len(_forget_approvals) > _FORGET_APPROVAL_MAX:
            _forget_approvals.popitem(last=False)


def _consume_forget_gate(session_id: str, prior_sessions: set[str], args: Any) -> Optional[str]:
    """Return None if approved for `session_id` (or no gate ran), else the stale session id it drifted from."""
    canon = _canon_args(args)
    now = time.monotonic()
    with _forget_approvals_lock:
        stale = [k for k, ts in _forget_approvals.items() if now - ts > _FORGET_APPROVAL_TTL]
        for k in stale:
            _forget_approvals.pop(k, None)
        if session_id and (session_id, canon) in _forget_approvals:
            _forget_approvals.pop((session_id, canon), None)
            return None
        for old in prior_sessions:
            if old != session_id and (old, canon) in _forget_approvals:
                _forget_approvals.pop((old, canon), None)
                return old
    return None


def _approval_rule_key(tool_name: str, session_id: str, args: Any, tool_call_id: str = "") -> str:
    scope = session_id or (f"call:{tool_call_id}" if tool_call_id else f"nonce:{uuid.uuid4().hex}")
    payload = f"{tool_name}|{scope}|{_canon_args(args)}"
    return f"memhole:{tool_name}:{hashlib.sha256(payload.encode('utf-8')).hexdigest()[:16]}"


def _is_forget_readonly(args: Any) -> bool:
    if not isinstance(args, dict) or not args:
        return False
    keys = set(args.keys())
    if args.get("preview") is True and keys <= {"preview", "parts", "about", "minutes"}:
        return True
    if not (keys <= {"about", "minutes"}):
        return False
    if "about" in args and not isinstance(args["about"], list):
        return False
    if "minutes" in args and (isinstance(args["minutes"], bool) or not isinstance(args["minutes"], int) or args["minutes"] < 1):
        return False
    return True


def _needs_approval(tool_name: str, args: Any) -> bool:
    if tool_name == "memory_forget":
        return not _is_forget_readonly(args)
    if tool_name == "memory_setup":
        return not (args is None or (isinstance(args, dict) and set(args.keys()) <= {"workspacePath"}))
    if tool_name == "memory_config":
        return not (args is None or (isinstance(args, dict) and set(args.keys()) <= {"setting", "value"} and args.get("value") is None))
    return False


def _approval_message(tool_name: str, session_id: str, args: Any) -> str:
    chat = session_id or "current session"
    if tool_name == "memory_forget":
        if isinstance(args, dict) and isinstance(args.get("parts"), list) and args["parts"]:
            return f"Forget {len(args['parts'])} selected part(s) of Hermes chat ({chat}) from memhole's index? This cannot be undone."
        if isinstance(args, dict) and "deleteAfterClose" in args:
            return f"Forget Hermes chat ({chat}) with deleteAfterClose? This deletes stored memory and cannot be undone."
        return f"Forget this whole Hermes chat ({chat}) from memhole's index and seal it? This cannot be undone."
    if tool_name == "memory_setup":
        if isinstance(args, dict):
            changed = ", ".join(f"{k}={args[k]!r}" for k in sorted(args) if k != "workspacePath")
            return f"Change memhole indexing settings ({changed})?"
        return "Change memhole indexing settings?"
    if tool_name == "memory_config":
        if isinstance(args, dict):
            return f"Change memhole setting {args.get('setting')!r} to {args.get('value')!r}?"
        return "Change a memhole config setting?"
    return f"Allow {tool_name}?"

def _shim_command(shim: str) -> Optional[list[str]]:
    """The node + script a Windows .cmd shim runs (a quoted path from %dp0%, as npm writes it), so that no query
    passes through cmd.exe, which reads & | % and line breaks inside it."""
    folder = Path(shim).parent
    try:
        text = Path(shim).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    match = SHIM_TARGET.search(text)
    if not match:
        return None
    entry = Path(os.path.normpath(folder / match.group(1)))
    # The shim itself prefers the node.exe beside it, which is the node memhole's native modules were built for.
    node = folder / "node.exe"
    node_exe = str(node) if node.is_file() else shutil.which("node")
    return [node_exe, str(entry)] if node_exe and entry.is_file() else None


def _command() -> Optional[list[str]]:
    """The argv prefix that runs memhole, or None when it is not installed."""
    if os.name != "nt":
        exe = shutil.which("memhole")
        return [exe] if exe else None
    # A real executable (bun's shim) runs as it is; a .cmd or .bat shim is read for its target instead.
    exe = shutil.which("memhole.exe")
    if exe:
        return [exe]
    for name in ("memhole.cmd", "memhole.bat"):
        shim = shutil.which(name)
        if shim:
            return _shim_command(shim)
    return None


def _start(cmd: list[str], args: list[str], env: Optional[dict[str, str]] = None) -> subprocess.Popen:
    return subprocess.Popen(
        cmd + args,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=_subprocess_env() if env is None else env,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


def _finish_in_background(child: subprocess.Popen) -> None:
    """Let a call that ran out of time finish (its first run downloads the models, which a kill would throw
    away), draining its output so it never blocks on a full pipe."""
    spawn_context_thread(child.communicate, name="memhole-finish").start()


def _error(message: str) -> str:
    return json.dumps({"error": str(message)[:2000]}, ensure_ascii=False)


class _Failure(Exception):
    pass


class _Timeout(Exception):
    pass


class _Server:
    """One `memhole mcp` per `(cmd, memhole_home, hermes_home, profile_only)` key, spoken to over stdio
    (JSON-RPC, one message per line). It starts on the first need and starts again after it stops; a start that
    failed is not tried again for RETRY_AFTER seconds, so a broken install costs one wait, not one per call."""

    def __init__(self, cmd: list[str], env: Optional[dict[str, str]] = None, key: Optional[tuple] = None) -> None:
        self._cmd = cmd
        self._env = _subprocess_env() if env is None else dict(env)
        self.key = key if key is not None else (tuple(cmd),)
        self._start_lock = threading.Lock()
        self._write_lock = threading.Lock()
        self._lock = threading.Lock()
        self._child: Optional[subprocess.Popen] = None
        # Each waiting call, with the server it was sent to, so a server that stops fails only its own calls.
        self._pending: dict[int, dict] = {}
        self._next = 0
        # Per server: its last lines of output, and whether its output has ended (a dead server can still look
        # alive to poll() until it is reaped). Keyed by the process object, since a pid can be reused.
        self._logs: "weakref.WeakKeyDictionary[subprocess.Popen, collections.deque]" = weakref.WeakKeyDictionary()
        self._ended: "weakref.WeakSet[subprocess.Popen]" = weakref.WeakSet()
        self._failed: Optional[tuple[float, str]] = None
        self._tools: Optional[list[dict]] = None
        self.version = ""
        self.users = 0

    def tools(self) -> list[dict]:
        if self._tools is None:
            tools, cursor = [], None
            while True:
                page = self.request("tools/list", {"cursor": cursor} if cursor else {}, START_TIMEOUT)
                tools += [t for t in page.get("tools") or [] if isinstance(t, dict) and t.get("name")]
                cursor = page.get("nextCursor")
                if not cursor:
                    break
            self._tools = tools
        return self._tools

    def request(self, method: str, params: dict, timeout: float) -> dict:
        child = self.ensure()
        return self._ask(child, method, params, timeout)

    def _alive(self, child: subprocess.Popen) -> bool:
        return child.poll() is None and child not in self._ended

    def _ask(self, child: subprocess.Popen, method: str, params: dict, timeout: float) -> dict:
        with self._lock:
            self._next += 1
            rid = self._next
            slot = self._pending[rid] = {"done": threading.Event(), "reply": None, "child": child}
        try:
            self._send(child, {"jsonrpc": "2.0", "id": rid, "method": method, "params": params})
            deadline = time.monotonic() + timeout
            while not slot["done"].wait(0.5):
                # A server that exited after the reader's last sweep of waiting calls would leave this one hanging.
                if not self._alive(child) and not slot["done"].wait(1):
                    raise _Failure(f"memhole's tool server stopped. {self.last_words(child)}")
                if time.monotonic() > deadline:
                    raise _Timeout()
        finally:
            with self._lock:
                self._pending.pop(rid, None)
        reply = slot["reply"]
        if "error" in reply:
            raise _Failure(str((reply["error"] or {}).get("message") or reply["error"]))
        return reply.get("result") or {}

    def ensure(self) -> subprocess.Popen:
        with self._start_lock:
            if self._child is not None and self._alive(self._child):
                return self._child
            if self._failed and time.monotonic() - self._failed[0] < RETRY_AFTER:
                raise _Failure(self._failed[1])
            old = _version_error(self._cmd)
            if old:
                self._failed = (time.monotonic(), old)
                raise _Failure(old)
            try:
                child = self._start()
            except _Failure as e:
                self._failed = (time.monotonic(), str(e))
                raise
            self._failed = None
            self._child = child
            return child

    def _start(self) -> subprocess.Popen:
        try:
            child = subprocess.Popen(
                self._cmd + ["mcp"],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=self._env,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                # Its own process group, so a Ctrl+C that Hermes catches in the terminal does not stop the server.
                start_new_session=os.name != "nt",
            )
        except OSError as e:
            raise _Failure(f"memhole could not start: {e}. {INSTALL_HINT}") from e
        self._logs[child] = collections.deque(maxlen=20)
        err = spawn_context_thread(self._read_stderr, name="memhole-mcp-err", args=(child,))
        err.start()
        spawn_context_thread(self._read, name="memhole-mcp-out", args=(child, err)).start()
        try:
            reply = self._ask(child, "initialize", {
                "protocolVersion": PROTOCOL,
                "capabilities": {},
                "clientInfo": {"name": "hermes-memhole", "version": "1"},
            }, START_TIMEOUT)
            self._send(child, {"jsonrpc": "2.0", "method": "notifications/initialized"})
        except _Timeout:
            child.kill()
            raise _Failure(f"memhole's tool server did not start within {START_TIMEOUT} s. {self.last_words(child)}")
        except _Failure:
            child.kill()
            raise
        self.version = str((reply.get("serverInfo") or {}).get("version") or "")
        return child

    def too_old(self) -> str:
        """Why the running memhole cannot serve Hermes, or "" when it can."""
        return _too_old_message(self.version)

    def _send(self, child: subprocess.Popen, message: dict) -> None:
        line = json.dumps(message, ensure_ascii=False) + "\n"
        try:
            with self._write_lock:
                child.stdin.write(line)
                child.stdin.flush()
        except (OSError, ValueError) as e:
            raise _Failure(f"memhole's tool server stopped. {self.last_words(child)}") from e

    def _read(self, child: subprocess.Popen, err: threading.Thread) -> None:
        for line in child.stdout:
            try:
                message = json.loads(line)
            except ValueError:
                continue
            if not isinstance(message, dict):
                continue
            if "method" in message:
                # A request from the server: answer a ping, refuse the rest (this client offers no roots or sampling).
                if "id" in message:
                    reply = {"result": {}} if message["method"] == "ping" else {
                        "error": {"code": -32601, "message": "not supported by the Hermes provider"}}
                    try:
                        self._send(child, {"jsonrpc": "2.0", "id": message["id"], **reply})
                    except _Failure:
                        return
                continue
            with self._lock:
                slot = self._pending.get(message.get("id"))
            if slot is not None and slot["child"] is child:
                slot["reply"] = message
                slot["done"].set()
        # This server is gone: each call still waiting on it gets its last words instead of a timeout.
        err.join(timeout=2)
        with self._lock:
            self._ended.add(child)
            waiting = [slot for slot in self._pending.values() if slot["child"] is child]
        for slot in waiting:
            slot["reply"] = {"error": {"message": f"memhole's tool server stopped. {self.last_words(child)}"}}
            slot["done"].set()

    def _read_stderr(self, child: subprocess.Popen) -> None:
        log = self._logs.get(child)
        for line in child.stderr:
            if line.strip() and log is not None:
                log.append(line.rstrip())

    def last_words(self, child: subprocess.Popen) -> str:
        log = self._logs.get(child)
        return "Its last output: " + " | ".join(log) if log else ""

    def stop(self) -> None:
        with self._start_lock:
            child, self._child, self._failed = self._child, None, None
            self._tools = None
            self.version = ""
            _invalidate_version(self._cmd)
        if child is None or child.poll() is not None:
            return
        try:
            child.stdin.close()
            child.wait(timeout=5)
        except (OSError, ValueError, subprocess.TimeoutExpired):
            child.kill()


_servers: dict[tuple, _Server] = {}
_servers_lock = threading.Lock()


def _acquire(cmd: list[str], env: dict[str, str], profile_only: bool) -> _Server:
    env_items = tuple(sorted((k.upper(), v.casefold()) if os.name == "nt" else (k, v) for k, v in env.items()))
    key = (tuple(cmd), profile_only, env_items)
    with _servers_lock:
        server = _servers.get(key)
        if server is None:
            server = _servers[key] = _Server(cmd, env, key)
        server.users += 1
        return server


def _release(server: _Server) -> None:
    with _servers_lock:
        server.users -= 1
        last = server.users <= 0
        if last and _servers.get(server.key) is server:
            _servers.pop(server.key, None)
    if last:
        server.stop()


@atexit.register
def _stop_all() -> None:
    with _servers_lock:
        live = list(_servers.values())
        _servers.clear()
    for server in live:
        server.stop()


_shipped: Optional[list[dict]] = None


def _shipped_tools() -> list[dict]:
    global _shipped
    if _shipped is None:
        try:
            _shipped = [t for t in json.loads(TOOLS_FILE.read_text(encoding="utf-8")) if isinstance(t, dict) and t.get("name")]
        except (OSError, ValueError):
            _shipped = []
    return _shipped


def _schema(tool: dict) -> dict:
    """An MCP tool (inputSchema) or a shipped one (parameters) as an OpenAI function schema."""
    parameters = dict(tool.get("inputSchema") or tool.get("parameters") or {"type": "object", "properties": {}})
    parameters.pop("$schema", None)
    return {"name": tool["name"], "description": tool.get("description") or "", "parameters": parameters}


def _answer(result: dict, notes: list[str]) -> str:
    """A tools/call result as the JSON string Hermes wants: memhole's own JSON as it is, plain text wrapped."""
    text = "\n".join(c.get("text") or "" for c in result.get("content") or []
                     if isinstance(c, dict) and c.get("type") == "text")
    if result.get("isError"):
        body: Any = {"error": text}
    else:
        try:
            body = json.loads(text)
        except ValueError:
            body = None
        if not isinstance(body, (dict, list)):
            body = {"result": text}
        elif not notes:
            return text
    if notes:
        body = {**body, "notes": list(notes)} if isinstance(body, dict) else {"results": body, "notes": list(notes)}
    return json.dumps(body, ensure_ascii=False)


def _layout_root(home: str) -> str:
    """A Hermes home's root: a profile lives at <root>/profiles/<name> (Hermes's own profile_layout_root)."""
    path = Path(home).expanduser().resolve()
    return str(path.parent.parent if path.parent.name == "profiles" else path)


def _setup_notes(config: dict, root: str, *, isolated: bool = False) -> list[str]:
    """What in memhole's own settings keeps this Hermes's chats out of the index."""
    notes = []
    settings = {s.get("key"): s for s in config.get("settings") or [] if isinstance(s, dict)}
    agents = (settings.get("index.agents") or {}).get("value", "hermes" if isolated else "all")
    chosen = agents if isinstance(agents, list) else [a.strip() for a in str(agents).split(",") if a.strip()]
    if "all" not in chosen and "hermes" not in chosen:
        notes.append(
            "memhole does not index Hermes chats: its agent list is " + ", ".join(chosen)
            + ". Run `memhole setup --agents " + ",".join(chosen + ["hermes"]) + "` to add them."
        )
    row = settings.get("hermesHome") or {}
    configured = str(row.get("value") or "")
    if not configured:
        return notes
    if isolated:
        if not _store.same_path(configured, root):
            notes.append(f"memhole reads Hermes chats from {configured}, but this isolated profile keeps them in {root}.")
        return notes
    same = _store.same_path(_layout_root(configured), root)
    if row.get("from") == "env":
        if not same:
            notes.append(
                f"HERMES_HOME names {configured}, but this Hermes keeps its chats in {root}, and memhole follows the "
                "variable. Point HERMES_HOME at that folder, or unset it, so they are indexed."
            )
        elif not _store.same_path(root, Path("~/.hermes").expanduser()):
            notes.append(
                f"memhole sees this Hermes home ({root}) only through HERMES_HOME, which indexing started by another "
                f"agent cannot see. Unless you already did, run `memhole config hermesHome {root}` once."
            )
    elif not same:
        notes.append(
            f"memhole reads Hermes chats from {configured}, but this Hermes keeps them in {root}. "
            f"Run `memhole config hermesHome {root}` so they are indexed."
        )
    return notes


class MemholeMemoryProvider(MemoryProvider):
    def __init__(self) -> None:
        self._cmd: Optional[list[str]] = None
        self._server: Optional[_Server] = None
        self._session = ""
        self._cwd = ""
        # The server and session memhole last set up: their folder and private-mode record live in that server.
        self._ready: tuple = (None, "")
        self._writes = False
        self._gateway = False
        self._hermes_home: Optional[Path] = None
        self._memhole_home: Optional[Path] = None
        self._isolated = True
        self._env: dict[str, str] = {}
        self._root = ""
        self._notes: list[str] = []
        self._checked = False
        self._index_thread: Optional[threading.Thread] = None
        self._config: dict = {}
        self._config_at = -CONFIG_RETRY
        self._config_lock = threading.Lock()
        self._prior_sessions: set[str] = set()

    @property
    def name(self) -> str:
        return NAME

    def _active_hermes_home(self) -> Path:
        return self._hermes_home if self._hermes_home is not None else _store.default_hermes_home()

    # ---------- setup & profile lifecycle ----------

    def get_config_schema(self) -> list[dict[str, Any]]:
        return [{
            "key": "index_scope",
            "description": "Index scope for this Hermes profile: 'isolated' (default, this profile only) or 'shared' (shared index across profiles and other coding agents)",
            "choices": ["isolated", "shared"],
            "default": _store.read_scope(self._active_hermes_home()),
        }]

    def save_config(self, values: dict[str, Any], hermes_home: str) -> None:
        home = Path(hermes_home).expanduser()
        raw = str((values or {}).get("index_scope") or "isolated").strip().lower()
        scope = "shared" if raw == "shared" else "isolated"
        if scope == "shared":
            _store.merge_hermes_forgets(home / _store.DATA_DIR_NAME / "config.json", _store.shared_config_path(), create_dir=True)
        _store.write_scope(home, scope)
        if scope == "isolated":
            _store.ensure_isolated_store(home, home / _store.DATA_DIR_NAME)
            _store.sync_forgets_into_isolated(home)

    def post_setup(self, hermes_home: str, config: dict) -> None:
        """Handles both `hermes memory setup` and `hermes memory setup memhole`."""
        home = Path(hermes_home).expanduser()
        current = _store.read_scope(home)
        chosen = current
        if sys.stdin and not sys.stdin.closed:
            try:
                sys.stdout.write(
                    f"\n  memhole index scope for this profile:\n"
                    f"    isolated - keep this profile's Hermes chats separate (default)\n"
                    f"    shared   - opt in to the machine-wide index across profiles and other agents\n"
                )
                while True:
                    sys.stdout.write(f"  Scope (isolated/shared) [{current}]: ")
                    sys.stdout.flush()
                    raw = sys.stdin.readline()
                    if raw == "":
                        break
                    line = raw.strip().lower()
                    if not line:
                        break
                    if line in ("isolated", "shared"):
                        chosen = line
                        break
                    sys.stdout.write("  Please enter 'isolated', 'shared', or press Enter to keep the current choice.\n")
            except KeyboardInterrupt:
                sys.stdout.write("\n  Cancelled. No changes saved.\n")
                sys.stdout.flush()
                return
            except OSError:
                pass
        self.save_config({"index_scope": chosen}, str(home))
        try:
            from hermes_cli.config import load_config as _load_cfg, save_config as _save_cfg
            from hermes_constants import reset_hermes_home_override, set_hermes_home_override
        except ImportError:
            if isinstance(config, dict):
                if not isinstance(config.get("memory"), dict):
                    config["memory"] = {}
                config["memory"]["provider"] = NAME
            return
        token = set_hermes_home_override(str(home))
        try:
            latest = _load_cfg()
            if not isinstance(latest.get("memory"), dict):
                latest["memory"] = {}
            latest["memory"]["provider"] = NAME
            _save_cfg(latest)
            sys.stdout.write(f"\n  Memory provider: {NAME} (scope: {chosen})\n  Activation saved to config.yaml\n\n")
            sys.stdout.flush()
        except Exception as e:
            logger.error("memhole: failed to save memory.provider to config.yaml: %s", e)
            sys.stdout.write(f"\n  Failed to save activation to config.yaml: {e}\n")
            sys.stdout.flush()
            raise
        finally:
            reset_hermes_home_override(token)

    def on_profile_created(self, profile_name: str, hermes_home: str) -> None:
        _store.handle_profile_created(Path(hermes_home).expanduser())

    def on_profile_renamed(self, old_name: str, new_name: str, hermes_home: str) -> None:
        _store.handle_profile_renamed(Path(hermes_home).expanduser(), old_name=str(old_name or ""))

    # ---------- lifecycle ----------

    def is_available(self) -> bool:
        return _command() is not None

    def unavailable_reason(self) -> str:
        return "" if self.is_available() else f"The memhole command was not found. {INSTALL_HINT}"

    def initialize(self, session_id: str, **kwargs) -> None:
        self._cmd = _command()
        self._session = str(session_id or "")
        cwd = str(kwargs.get("cwd") or os.getcwd())
        self._cwd = cwd if os.path.isabs(cwd) else ""
        raw_home = kwargs.get("hermes_home")
        home = Path(str(raw_home)).expanduser() if raw_home else _store.default_hermes_home()
        self._hermes_home = home
        self._isolated = _store.read_scope(home) != "shared"
        if self._isolated:
            data_dir = home / _store.DATA_DIR_NAME
            _store.ensure_isolated_store(home, data_dir)
            self._memhole_home = data_dir
            self._root = _store.norm_path(home)
            self._env = _subprocess_env(
                include_shared=False,
                extra={
                    "MEMHOLE_HOME": _store.norm_path(data_dir),
                    "MEMHOLE_DB": _store.norm_path(data_dir / "memory.db"),
                    "HERMES_HOME": _store.norm_path(home),
                    "MEMHOLE_HERMES_PROFILE_ONLY": "1",
                    "MEMHOLE_CACHE_DIR": _store.cache_dir(),
                },
            )
        else:
            self._memhole_home = _store.default_memhole_home()
            self._root = _layout_root(str(home))
            self._env = _subprocess_env(include_shared=True)
        platform = str(kwargs.get("platform") or "").strip().lower()
        self._gateway = platform not in LOCAL_PLATFORMS or (not platform and any(kwargs.get(k) for k in GATEWAY_KEYS))
        self._writes = kwargs.get("agent_context", "primary") == "primary"
        if self._cmd is not None and not self._gateway and self._server is None:
            self._server = _acquire(self._cmd, self._env, self._isolated)

    def on_session_switch(self, new_session_id: str, **kwargs) -> None:
        # /new, /resume, /branch and compression keep the provider; private mode follows the session id.
        new_sid = str(new_session_id or "")
        if self._session and new_sid and new_sid != self._session:
            self._prior_sessions.add(self._session)
        self._session = new_sid or self._session

    def _tools(self) -> list[dict]:
        if self._gateway:
            return []
        if self._server is None:
            return _shipped_tools()
        try:
            offered = {t["name"] for t in _shipped_tools()}
            return [t for t in self._server.tools() if t["name"] in offered]
        except (_Failure, _Timeout) as e:
            # The shipped list keeps the tools in place, so a call says what went wrong instead of the tools vanishing.
            logger.warning("memhole: could not list its tools: %s", e or "timed out")
            return _shipped_tools()

    def system_prompt_block(self) -> str:
        if not self._tools():
            return ""
        scope_text = (
            "earlier chats from this Hermes profile"
            if self._isolated
            else "earlier chats with Hermes and the other coding agents on this machine"
        )
        return (
            f"Long-term memory: memory_search and the other memory_* tools from memhole search {scope_text}. "
            "Search before answering a question about past work, decisions or anything not in context; "
            "use memory_timeline for how a topic went over time, and open the hits an answer rests on with memory_zoom."
        )

    # ---------- tools ----------

    def get_tool_schemas(self) -> list[dict[str, Any]]:
        return [_schema(t) for t in self._tools()]

    def guard_tool_call(
        self, tool_name: str = "", args: Any = None, session_id: str = "", tool_call_id: str = "", **kwargs
    ) -> Optional[dict]:
        """pre_tool_call: require human approval before deleting stored memory or changing memhole settings."""
        if not _needs_approval(tool_name, args):
            return None
        sid = str(session_id or kwargs.get("conversation_id") or kwargs.get("task_id") or "")
        if tool_name == "memory_forget" and sid:
            _record_forget_gate(sid, args or {})
        return {
            "action": "approve",
            "message": _approval_message(tool_name, sid, args),
            "rule_key": _approval_rule_key(tool_name, sid, args, tool_call_id=str(tool_call_id or "")),
        }

    def handle_tool_call(self, tool_name: str, args: dict[str, Any], **kwargs) -> str:
        if self._gateway:
            return _error(GATEWAY_NOTE)
        if self._server is None:
            return _error(f"The memhole command was not found. {INSTALL_HINT}")
        if tool_name not in {t["name"] for t in self._tools()}:
            return _error(f"memhole has no tool named {tool_name}")
        seconds = TOOL_TIMEOUTS.get(tool_name, CALL_TIMEOUT)
        # Read once: Hermes can switch the session on another thread while this call waits.
        session = self._session
        if tool_name == "memory_forget" and _needs_approval(tool_name, args):
            drifted_from = _consume_forget_gate(session, self._prior_sessions, args or {})
            if drifted_from:
                return _error(
                    f"Refusing memory_forget: active chat switched from {drifted_from} to {session} "
                    "while waiting for approval. Preview and confirm again."
                )
        # memhole keys private mode on this (hermesCall in core/memory-mcp.ts).
        meta = {"requestId": "mem-hermes:" + session}
        try:
            # The handshake reports the version, so an older memhole is refused before any call reaches it.
            child = self._server.ensure()
            old = self._server.too_old()
            if old:
                return _error(old)
            if self._ready != (child, session):
                # A session's first call on a server sets it up there: memhole keeps the folder it reads private
                # folders and file history from per server session. One that failed is tried again next call.
                setup = self._server.request("tools/call", {"name": "memory_setup",
                                                            "arguments": {"workspacePath": self._cwd} if self._cwd else {},
                                                            "_meta": meta}, START_TIMEOUT)
                if setup.get("isError"):
                    return _answer(setup, self._notes)
                self._ready = (child, session)
            result = self._server.request("tools/call", {"name": tool_name, "arguments": args or {}, "_meta": meta}, seconds)
        except _Timeout:
            return _error(SLOW_HINT.format(tool=tool_name, seconds=seconds))
        except _Failure as e:
            return _error(str(e))
        if (
            self._isolated
            and tool_name == "memory_forget"
            and _needs_approval(tool_name, args)
            and not result.get("isError")
            and self._memhole_home is not None
        ):
            _store.merge_hermes_forgets(
                self._memhole_home / "config.json", _store.shared_default_home() / "config.json", create_dir=False
            )
        return _answer(result, self._notes)

    # ---------- indexing ----------

    def sync_turn(self, user_content: str, assistant_content: str, *, session_id: str = "", messages=None) -> None:
        if self._writes:
            self._request_index()

    def on_session_end(self, messages: list[dict[str, Any]]) -> None:
        if self._writes:
            self._request_index()

    def _request_index(self) -> None:
        cmd = self._cmd
        # memhole queues a request made while it indexes, so one still in flight already covers this turn.
        if cmd is None or (self._index_thread and self._index_thread.is_alive()):
            return
        env = dict(self._env)

        def _index() -> None:
            old = _version_error(cmd)
            if old:
                logger.warning("memhole: %s", old)
                return
            if not self._checked:
                self._checked = True
                self._check_setup(env)
            self._run_quietly(cmd, ["index"], env)

        self._index_thread = spawn_context_thread(_index, name="memhole-index")
        self._index_thread.start()

    def _memhole_config(self, env: Optional[dict[str, str]] = None) -> dict:
        with self._config_lock:
            if not self._config.get("file") and time.monotonic() - self._config_at >= CONFIG_RETRY:
                self._config_at = time.monotonic()
                try:
                    cmd = self._cmd or _command()
                    if not cmd or _version_error(cmd):
                        return {}
                    found = json.loads(self._run_quietly(cmd, ["config", "--json"], env or self._env or _subprocess_env()) or "{}")
                except ValueError:
                    found = {}
                self._config = found if isinstance(found, dict) else {}
            return self._config

    def _check_setup(self, env: dict[str, str]) -> None:
        config = self._memhole_config(env)
        if not config:
            return
        self._notes = _setup_notes(config, self._root, isolated=self._isolated)
        for note in self._notes:
            logger.warning("memhole: %s", note)

    def seal(self, session_id: str = "", **kwargs) -> Optional[dict]:
        """pre_llm_call: block prompts in a forgotten chat directly from disk without spawning Node."""
        session = str(session_id or "")
        if not session:
            return None
        home = self._active_hermes_home()
        scope = _store.read_scope(home)
        cfg_path = (home / _store.DATA_DIR_NAME / "config.json") if scope == "isolated" else _store.shared_config_path()
        if cfg_path.is_file():
            cfg = _store.read_json_dict(cfg_path)
            forget = cfg.get("forget") if cfg else None
            if isinstance(forget, list) and any(isinstance(e, dict) and e.get("session") == session for e in forget):
                return {"action": "block", "message": SEALED}
            return None
        if scope == "isolated":
            legacy = _store.read_json_dict(_store.shared_default_home() / "config.json")
            forget = legacy.get("forget") if legacy else None
            if isinstance(forget, list) and any(
                isinstance(e, dict) and e.get("agent") == "hermes" and e.get("session") == session for e in forget
            ):
                return {"action": "block", "message": SEALED}
        return None

    @staticmethod
    def _run_quietly(cmd: list[str], argv: list[str], env: Optional[dict[str, str]] = None) -> str:
        try:
            child = _start(cmd, argv, env)
            return child.communicate(timeout=INDEX_TIMEOUT)[0]
        except subprocess.TimeoutExpired:
            _finish_in_background(child)
        except OSError as e:
            logger.warning("memhole %s failed: %s", argv[0], e)
        return ""

    def shutdown(self) -> None:
        if self._index_thread and self._index_thread.is_alive():
            self._index_thread.join(timeout=5.0)
        server, self._server = self._server, None
        if server is not None:
            _release(server)


def register(ctx) -> None:
    provider = MemholeMemoryProvider()
    ctx.register_memory_provider(provider)
    # A memory provider's context forwards hooks to Hermes's plugin manager (plugins/memory/__init__.py).
    if callable(getattr(ctx, "register_hook", None)):
        ctx.register_hook("pre_llm_call", provider.seal)
        ctx.register_hook("pre_tool_call", provider.guard_tool_call)
