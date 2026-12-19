"""memhole memory provider for Hermes Agent.

memhole keeps one local index of this machine's coding-agent chats (Hermes, Claude Code, Codex, pi, opencode,
Antigravity) and searches it on the CPU, with no API key and no network call per search. This provider runs the
`memhole` command, which is installed separately with npm:

- The tools are memhole's own: one `memhole mcp` tool server runs per Hermes process, and every tool it lists
  (memory_search, memory_timeline, memory_zoom, memory_forget and the rest) reaches the model unchanged, the same set
  Codex gets. Each call names the Hermes session, so memhole keeps private mode per chat and forgets the right one.
- After each primary turn, and when a session ends, `memhole index` asks memhole's own background worker to index
  new chats. memhole reads Hermes's state.db itself, so this provider sends it no turn text.
- The tools are off when Hermes runs as a messaging gateway, because the index holds the owner's private chats.
- A chat memory_forget forgot gets no more turns: a `pre_llm_call` hook blocks each later prompt in it, which
  Hermes keeps in display metadata. The hook reads the forget list in memhole's config file.

Nothing here reads a secret, writes a file or opens a network connection. memhole's first search downloads its
search models from Hugging Face; after that it works offline.
"""

from __future__ import annotations

import atexit
import collections
import json
import logging
import os
import re
import shutil
import subprocess
import threading
import time
import weakref
from pathlib import Path
from typing import Any, Optional

from agent.memory_provider import MemoryProvider, spawn_context_thread

logger = logging.getLogger(__name__)

NAME = "memhole"
# The tool server answers its handshake before it loads any model; a cold start of node takes a few seconds.
START_TIMEOUT = 30
CALL_TIMEOUT = 90
# memory_refresh waits up to 150 s for the sweep it asks for (core/refresh.ts).
TOOL_TIMEOUTS = {"memory_refresh": 180}
RETRY_AFTER = 30
# The first memhole whose tool server reads the Hermes session from each call (mem-hermes: request ids).
MIN_MEMHOLE = (1, 21, 0)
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


def _start(cmd: list[str], args: list[str]) -> subprocess.Popen:
    return subprocess.Popen(
        cmd + args,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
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
    """One `memhole mcp` per Hermes process, shared by its main agent and subagents and spoken to over stdio
    (JSON-RPC, one message per line). It starts on the first need and starts again after it stops; a start that
    failed is not tried again for RETRY_AFTER seconds, so a broken install costs one wait, not one per call."""

    def __init__(self, cmd: list[str]) -> None:
        self._cmd = cmd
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
        try:
            have = tuple(int(n) for n in self.version.split("-")[0].split(".")[:3])
        except ValueError:
            have = ()
        if have >= MIN_MEMHOLE:
            return ""
        need = ".".join(map(str, MIN_MEMHOLE))
        return (f"memhole {self.version or '(unknown version)'} is older than {need}, the first that knows Hermes chats "
                f"apart. Run `npm install -g memhole@latest`, then restart Hermes.")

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
            child, self._child = self._child, None
        if child is None or child.poll() is not None:
            return
        try:
            child.stdin.close()
            child.wait(timeout=5)
        except (OSError, ValueError, subprocess.TimeoutExpired):
            child.kill()


_servers: dict[tuple, _Server] = {}
_servers_lock = threading.Lock()


def _acquire(cmd: list[str]) -> _Server:
    with _servers_lock:
        server = _servers.get(tuple(cmd))
        if server is None:
            server = _servers[tuple(cmd)] = _Server(cmd)
        server.users += 1
        return server


def _release(server: _Server) -> None:
    with _servers_lock:
        server.users -= 1
        last = server.users <= 0
    if last:
        server.stop()


@atexit.register
def _stop_all() -> None:
    for server in list(_servers.values()):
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
    path = Path(home).expanduser()
    return str(path.parent.parent if path.parent.name == "profiles" else path)


def _setup_notes(config: dict, root: str) -> list[str]:
    """What in memhole's own settings keeps this Hermes's chats out of the index."""
    notes = []
    settings = {s.get("key"): s for s in config.get("settings") or [] if isinstance(s, dict)}
    agents = (settings.get("index.agents") or {}).get("value", "all")
    chosen = agents if isinstance(agents, list) else [a.strip() for a in str(agents).split(",")]
    if "all" not in chosen and "hermes" not in chosen:
        notes.append(
            "memhole does not index Hermes chats: its agent list is " + ", ".join(chosen)
            + ". Run `memhole setup --agents " + ",".join(chosen + ["hermes"]) + "` to add them."
        )
    row = settings.get("hermesHome") or {}
    configured = str(row.get("value") or "")
    if not configured:
        return notes
    same = Path(_layout_root(configured)).resolve() == Path(root).resolve()
    if row.get("from") == "env":
        # The variable beats memhole's saved setting, but only processes Hermes starts can see it.
        if not same:
            notes.append(
                f"HERMES_HOME names {configured}, but this Hermes keeps its chats in {root}, and memhole follows the "
                "variable. Point HERMES_HOME at that folder, or unset it, so they are indexed."
            )
        elif Path(root).resolve() != Path("~/.hermes").expanduser().resolve():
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
        self._root = ""
        self._notes: list[str] = []
        self._checked = False
        self._index_thread: Optional[threading.Thread] = None
        # `memhole config --json`, asked once: the setup check and the seal both read it. An answer that named no
        # file is asked again after CONFIG_RETRY seconds, so a broken memhole costs one start a minute, not one a turn.
        self._config: dict = {}
        self._config_at = -CONFIG_RETRY
        self._config_lock = threading.Lock()

    @property
    def name(self) -> str:
        return NAME

    # ---------- lifecycle ----------

    def is_available(self) -> bool:
        return _command() is not None

    def unavailable_reason(self) -> str:
        return "" if self.is_available() else f"The memhole command was not found. {INSTALL_HINT}"

    def initialize(self, session_id: str, **kwargs) -> None:
        self._cmd = _command()
        self._session = str(session_id or "")
        # The session's own workspace: one Desktop or gateway backend serves several, so not the process cwd when
        # Hermes names one (memory-provider-plugin.md, Initialization context).
        cwd = str(kwargs.get("cwd") or os.getcwd())
        self._cwd = cwd if os.path.isabs(cwd) else ""
        self._root = _layout_root(str(kwargs.get("hermes_home") or "~/.hermes"))
        platform = str(kwargs.get("platform") or "").strip().lower()
        self._gateway = platform not in LOCAL_PLATFORMS or (not platform and any(kwargs.get(k) for k in GATEWAY_KEYS))
        # Subagents, cron runs and flushes write to the same state.db, which the primary's next index reads.
        self._writes = kwargs.get("agent_context", "primary") == "primary"
        if self._cmd is not None and not self._gateway and self._server is None:
            self._server = _acquire(self._cmd)

    def on_session_switch(self, new_session_id: str, **kwargs) -> None:
        # /new, /resume, /branch and compression keep the provider; private mode follows the session id.
        self._session = str(new_session_id or self._session)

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
        return (
            "Long-term memory: memory_search and the other memory_* tools from memhole search earlier chats with "
            "Hermes and the other coding agents on this machine. Search before answering a question about past work, "
            "decisions or anything not in context; use memory_timeline for how a topic went over time, and open the "
            "hits an answer rests on with memory_zoom."
        )

    # ---------- tools ----------

    def get_tool_schemas(self) -> list[dict[str, Any]]:
        return [_schema(t) for t in self._tools()]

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

        def _index() -> None:
            if not self._checked:
                self._checked = True
                self._check_setup()
            self._run_quietly(cmd, ["index"])

        self._index_thread = spawn_context_thread(_index, name="memhole-index")
        self._index_thread.start()

    def _memhole_config(self) -> dict:
        with self._config_lock:
            if not self._config.get("file") and time.monotonic() - self._config_at >= CONFIG_RETRY:
                self._config_at = time.monotonic()
                try:
                    # Hermes can discover the hook separately from the initialized provider.
                    cmd = self._cmd or _command()
                    if not cmd:
                        return {}
                    found = json.loads(self._run_quietly(cmd, ["config", "--json"]) or "{}")
                except ValueError:
                    found = {}
                self._config = found if isinstance(found, dict) else {}
            return self._config

    def _check_setup(self) -> None:
        config = self._memhole_config()
        if not config:
            return
        self._notes = _setup_notes(config, self._root)
        for note in self._notes:
            logger.warning("memhole: %s", note)

    def seal(self, session_id: str = "", **kwargs) -> Optional[dict]:
        """pre_llm_call: a prompt in a chat on memhole's forget list is blocked before any model call. Any error lets
        it through, because this runs on every turn."""
        session = str(session_id or "")
        file = str(self._memhole_config().get("file") or "") if session else ""
        if not file:
            return None
        try:
            with open(file, encoding="utf-8") as f:
                forget = json.load(f).get("forget")
        except (OSError, ValueError, AttributeError):
            return None
        if isinstance(forget, list) and any(isinstance(e, dict) and e.get("session") == session for e in forget):
            return {"action": "block", "message": SEALED}
        return None

    @staticmethod
    def _run_quietly(cmd: list[str], argv: list[str]) -> str:
        try:
            child = _start(cmd, argv)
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
