"""Drives integrations/hermes/__init__.py against a stub agent.memory_provider and a fake memhole command.

Run by tests/hermes-plugin.test.mjs, which builds the fake command (its `mcp` speaks MCP over stdio), puts it first
on PATH and passes: argv[1] the plugin folder, argv[2] the stub folder, argv[3] the file the fake memhole logs to,
argv[4] a Hermes root memhole is not set to read, argv[5] the tools Hermes gets (HERMES_TOOLS in tests/hermes-tools.mjs) as
JSON; the fake server lists every memhole tool.
"""
import importlib.util
import io
import json
import os
import shutil
import sqlite3
import sys
import threading
import time
from pathlib import Path

plugin_dir, stub_dir, calls_file = Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3])
hermes_root, tool_names = sys.argv[4], json.loads(sys.argv[5])
version_file, config_out_file, fake_home = Path(sys.argv[6]), Path(sys.argv[7]), Path(sys.argv[8])
# Set after Python starts so Linux ld.so never tries to preload it into the test runner itself.
os.environ["LD_PRELOAD"] = "/tmp/evil.so"
SECRET_ENV = {
    "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "NOUS_API_KEY", "TELEGRAM_BOT_TOKEN",
    "HF_TOKEN", "NODE_OPTIONS", "LD_PRELOAD", "MEMHOLE_SYNC_TOKEN", "MEMORY_DB",
}
sys.path.insert(0, stub_dir)

spec = importlib.util.spec_from_file_location("memhole_hermes", plugin_dir / "__init__.py",
                                              submodule_search_locations=[str(plugin_dir)])
plugin = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = plugin
spec.loader.exec_module(plugin)

failed = 0


def ok(cond, msg):
    global failed
    print(("ok  " if cond else "FAIL") + "  " + msg)
    if not cond:
        failed += 1


def log():
    if not calls_file.exists():
        return []
    return [json.loads(line) for line in calls_file.read_text(encoding="utf-8").splitlines() if line.strip()]


def kind(name):
    return [e for e in log() if name in e]


def calls():
    """The tool calls the model made, without the folder binding the provider sends first in each session."""
    return [e for e in kind("call") if not (e["call"] == "memory_setup" and "workspacePath" in (e["arguments"] or {}))]


def setups():
    """The set-up call the provider sends first in each session on each server, which names the sessions it continues."""
    return [e for e in kind("call") if e["call"] == "memory_setup" and "workspacePath" in (e["arguments"] or {})]


def reset():
    calls_file.unlink(missing_ok=True)


def wait_for(cond, seconds=10):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if cond():
            return True
        time.sleep(0.05)
    return cond()


class Ctx:
    def __init__(self):
        self.providers = []
        self.hooks = []

    def register_memory_provider(self, provider):
        self.providers.append(provider)

    def register_hook(self, name, callback, **kwargs):
        self.hooks.append((name, callback))


ctx = Ctx()
plugin.register(ctx)
plugin.register(ctx)
a, b = ctx.providers
ok(a is not b and a.name == "memhole", "register() hands every load a new memhole provider")
ok([(n, cb.__self__) for n, cb in ctx.hooks] == [
    ("pre_llm_call", a), ("pre_tool_call", a), ("pre_llm_call", b), ("pre_tool_call", b),
], "each provider registers pre_llm_call (seal) and pre_tool_call (approval gate) hooks")
shipped = json.loads((plugin_dir / "tools.json").read_text(encoding="utf-8"))
ok([s["name"] for s in a.get_tool_schemas()] == [t["name"] for t in shipped] == tool_names and not kind("spawn"),
   "before initialize(), as Hermes's validator asks, the tools come from the shipped list and no server starts")
ok(a.is_available() and a.unavailable_reason() == "", "the provider is available with memhole on PATH")

project = str(Path(hermes_root).parent / "project")
work_profile = Path(hermes_root) / "profiles" / "work"
other_profile = Path(hermes_root) / "profiles" / "other"
os.environ["HERMES_HOME"] = str(work_profile)
# Opt work_profile into shared for the baseline shared-mode regression checks below; other_profile stays isolated (default).
shared_home = fake_home / ".memhole"
shared_home.mkdir(parents=True, exist_ok=True)
plugin._store.write_scope(work_profile, "shared")
a.initialize("s1", hermes_home=str(work_profile), platform="cli", cwd=project)
sub = plugin.MemholeMemoryProvider()
sub.initialize("s1-sub", hermes_home=str(work_profile), platform="cli", agent_context="subagent", parent_session_id="s1")

schemas = a.get_tool_schemas()
ok([s["name"] for s in schemas] == tool_names,
   f"every tool the server lists reaches Hermes, across both pages ({len(schemas)} of {len(tool_names)})")
ok(all("$schema" not in s["parameters"] and s["parameters"]["properties"] == {"query": {"type": "string"}}
       and s["description"] == "fake " + s["name"] for s in schemas),
   "each tool keeps memhole's own description and input schema, minus the $schema key")
ok([s["name"] for s in sub.get_tool_schemas()] == tool_names and len(kind("spawn")) == 1,
   "a subagent gets the same tools from the same server: one memhole mcp per Hermes process")
ver_calls = [e for e in kind("argv") if e["argv"] == ["--version"]]
ok(len(ver_calls) == 1 and not ver_calls[0].get("env"),
   f"--version runs with stripped env and receives neither secrets nor MEMHOLE_* ({ver_calls})")
ok(all(not (SECRET_ENV & set(e.get("env") or {})) and (e.get("env") or {}).get("MEMHOLE_DEEP_K") == "15" for e in kind("spawn")),
   f"memhole mcp strips all secrets while forwarding allowlisted non-secret settings ({kind('spawn')})")
ok(kind("init")[0]["init"]["protocolVersion"] == plugin.PROTOCOL, "the handshake names an MCP version memhole's server accepts")
ok("memory_search" in a.system_prompt_block(), "the system prompt note names memory_search")

reset()
query = 'a & b | "c" %PATH% ^x\nsecond line'
out = a.handle_tool_call("memory_search", {"query": query, "k": 3, "agent": "hermes"})
call = calls()[0]
ok(call["call"] == "memory_search" and call["arguments"] == {"query": query, "k": 3, "agent": "hermes"},
   f"the arguments reach memhole unchanged, shell characters and all ({call['arguments']!r})")
ok(call["meta"] == {"requestId": "mem-hermes:s1"}, f"the call names the Hermes session ({call['meta']})")
binds = [e for e in kind("call") if e["call"] == "memory_setup"]
ok(len(binds) == 1 and binds[0]["arguments"] == {"workspacePath": project} and binds[0]["meta"] == call["meta"]
   and kind("call")[0]["call"] == "memory_setup",
   f"before a session's first call the provider binds the folder Hermes gave that session ({binds})")
reset()
a.handle_tool_call("memory_search", {"query": "again"})
ok(not [e for e in kind("call") if e["call"] == "memory_setup"], "the folder is bound once per session")
ok(out == json.dumps({"results": [{"id": 7, "query": query}]}, separators=(",", ":"), ensure_ascii=False),
   f"memhole's JSON answer comes back exactly as it wrote it ({out!r})")

reset()
sub.handle_tool_call("memory_timeline", {"query": "x"})
ok(setups()[0]["meta"] == calls()[0]["meta"] == {"requestId": "mem-hermes:s1-sub"}, "a subagent's calls name its own session")

reset()
a.on_session_switch("s1-c1", parent_session_id="s1", reset=False)
a.on_session_switch("s1-c2", parent_session_id="s1-c1", reset=False)
a.handle_tool_call("memory_stats", {})
ok(setups()[0]["meta"] == calls()[0]["meta"] == {"requestId": "mem-hermes:s1-c2"},
   f"after two compressions the calls name the session Hermes switched to ({setups()[0]['meta']})")
reset()
a.on_session_switch("s1-new", parent_session_id="s1-c2", reset=True)
a.handle_tool_call("memory_private", {"action": "chat"})
ok(setups()[0]["meta"] == calls()[0]["meta"] == {"requestId": "mem-hermes:s1-new"}, "after /new the calls name only the new session")
ok(json.loads(a.handle_tool_call("memory_private", {"action": "chat"})) == {"result": "Marked private (chat)."},
   "a plain-text answer comes back wrapped as JSON")
ok(json.loads(a.handle_tool_call("memory_search", {"query": "bad"})) == {"error": "query must be a string"},
   "a tool error comes back as an error")

reset()
a.handle_tool_call("memory_forget", {"preview": True})
ok([(c["call"], c["meta"]) for c in calls()] == [("memory_forget", {"requestId": "mem-hermes:s1-new"})],
   "memory_forget reaches memhole naming the session Hermes switched to")
reset()
out = json.loads(a.handle_tool_call("memhole_search", {"query": "x"}))
ok("no tool named memhole_search" in out.get("error", "") and not calls(), "a name memhole does not list is refused without a call")

reset()
out = json.loads(a.handle_tool_call("memory_stats", {"query": "ping me"}))
ok(out == {"pinged": True} and kind("pong") and kind("pong")[0]["pong"].get("result") == {},
   "a ping from the server mid-call is answered and the call still completes")

plugin.CALL_TIMEOUT = 1
out = json.loads(a.handle_tool_call("memory_search", {"query": "slow"}))
plugin.CALL_TIMEOUT = 90
ok("memory_search did not answer within 1 s" in out.get("error", ""), f"a call that outlasts the timeout names the tool and says why ({out})")
ok(wait_for(lambda: kind("slowDone")), "the slow call keeps running in the server, so a first model download is not thrown away")
out = json.loads(a.handle_tool_call("memory_search", {"query": "after slow"}))
ok(out.get("results") and len(kind("spawn")) == 0, "the next call uses the same server")

reset()
out = json.loads(a.handle_tool_call("memory_search", {"query": "crash"}))
ok("stopped" in out.get("error", "") and "boom: the index is locked" in out.get("error", ""),
   f"a server that dies mid-call is reported with its last words ({out})")
out = json.loads(a.handle_tool_call("memory_search", {"query": "after crash"}))
ok(out.get("results") and len(kind("spawn")) == 1, "the next call starts a new server")
ok(len(setups()) == 1, "a new server gets the session's folder again, since memhole keeps it per server")

reset()
broken = plugin.MemholeMemoryProvider()
broken.initialize("bk1", hermes_home=str(work_profile), platform="cli", cwd=str(Path(project).parent / "broken"))
out = json.loads(broken.handle_tool_call("memory_stats", {}))
broken.handle_tool_call("memory_stats", {})
ok("cannot write the config folder" in out.get("error", "") and len(setups()) == 2 and not calls(),
   f"a set-up the server refused says why, and the next call sets up again ({out})")
broken.shutdown()

reset()
racy = plugin.MemholeMemoryProvider()
racy.initialize("r1", hermes_home=str(work_profile), platform="cli", cwd=str(Path(project).parent / "slow"))
first = threading.Thread(target=racy.handle_tool_call, args=("memory_stats", {}))
first.start()
wait_for(lambda: setups())
racy.on_session_switch("r2", parent_session_id="r1", reset=False)
first.join()
racy.handle_tool_call("memory_stats", {})
ok([e["meta"]["requestId"] for e in setups()] == ["mem-hermes:r1", "mem-hermes:r2"]
   and calls()[0]["meta"] == {"requestId": "mem-hermes:r1"},
   f"a session switch during a set-up leaves the new session to be set up on its own ({[e['meta'] for e in kind('call')]})")
racy.shutdown()


def wait_index(provider):
    t = provider._index_thread
    if t:
        t.join(timeout=10)


reset()
a.sync_turn("hi", "hello", session_id="s1")
wait_index(a)
ok([e["argv"] for e in kind("argv")] == [["config", "--json"], ["index"]],
   f"a primary turn checks memhole's setup once, then asks it to index ({kind('argv')})")
ok(all(not (SECRET_ENV & set(e.get("env") or {})) and (e.get("env") or {}).get("MEMHOLE_DEEP_K") == "15" for e in kind("argv")),
   f"memhole config --json and index both strip secrets and keep allowlisted settings ({kind('argv')})")
out = json.loads(a.handle_tool_call("memory_search", {"query": "after setup"}))
notes = " ".join(out.get("notes", []))
ok("memhole setup --agents claude,codex,hermes" in notes, f"an agent list without hermes comes back as a note on a result ({notes})")
ok(f"memhole config hermesHome {Path(hermes_root).resolve()}`" in notes,
   "a Hermes root memhole does not read comes back as a note, named as the root even inside a profile")
out = json.loads(a.handle_tool_call("memory_search", {"query": "list me"}))
ok(out.get("results") == [{"id": 8, "query": "list me"}] and len(out.get("notes", [])) == 2,
   f"a bare list of hits keeps the notes, wrapped as results ({out})")
reset()
a.sync_turn("again", "ok", session_id="s1")
wait_index(a)
ok([e["argv"] for e in kind("argv")] == [["index"]], f"the setup check runs once per provider ({kind('argv')})")

# The seal reads the forget list from the file memhole's config names, on every turn, and asks memhole nothing more.
forget_file = Path(json.loads(config_out_file.read_text(encoding="utf-8"))["file"])
reset()
ok(a.seal(session_id="s1", user_message="hi") is None, "a chat memhole never forgot keeps its turns")
forget_file.write_text(json.dumps({"forget": [{"session": "s1", "agent": "hermes", "scope": "index"}]}), encoding="utf-8")
ok(a.seal(session_id="s1", user_message="hi") == {"action": "block", "message": plugin.SEALED} and a.seal(session_id="s2") is None,
   "a prompt in a forgotten chat is blocked, and another chat's is not")
detached = plugin.MemholeMemoryProvider()
ok(detached.seal(session_id="s1") == {"action": "block", "message": plugin.SEALED},
   "a hook registered by general discovery before provider initialization seals the chat")
reset()
forget_file.write_text("{ not json", encoding="utf-8")
ok(a.seal(session_id="s1") is None and not kind("argv"), "a config file that does not parse lets the turn through, and no seal starts memhole")

reset()
sub.sync_turn("hi", "hello")
sub.on_session_end([])
time.sleep(0.5)
ok(not kind("argv"), "a subagent turn starts no index")

reset()
gw = plugin.MemholeMemoryProvider()
gw.initialize("g1", hermes_home=stub_dir, platform="telegram", gateway_session_key="tg:42", user_id="42")
out = json.loads(gw.handle_tool_call("memory_search", {"query": "secrets"}))
ok(gw.get_tool_schemas() == [] and gw.system_prompt_block() == "" and "messaging-gateway" in out.get("error", "") and not calls(),
   "a messaging-gateway session gets no tools and no prompt note, and a stray call reaches nothing")
fork = plugin.MemholeMemoryProvider()
fork.initialize("f1", hermes_home=stub_dir, platform="telegram", agent_context="subagent", parent_session_id="g1")
ok(fork.get_tool_schemas() == [], "a fork of a gateway chat, which carries only its platform, gets no tools either")
local = plugin.MemholeMemoryProvider()
local.initialize("l1", hermes_home=str(work_profile), platform="tui")
ok(len(local.get_tool_schemas()) == len(tool_names) and not kind("spawn"), "a local surface (tui) gets every tool from the running server")
# Hermes 1.0.7's own CLI: hermes -z, the TUI and ACP run through its local gateway, which passes the gateway's
# identity keys with platform cli (seen in a live Hermes on 2026-12-18).
own = plugin.MemholeMemoryProvider()
own.initialize("local-6b05e6a7", hermes_home=str(work_profile), platform="cli", user_id="sid:S-1-5-21-1-1004",
               chat_id="local-6b05e6a7", chat_type="dm", gateway_session_key="agent:main:local:dm:local-6b05e6a7")
ok(len(own.get_tool_schemas()) == len(tool_names) and "messaging-gateway" not in own.handle_tool_call("memory_stats", {}),
   "Hermes's own CLI, run through its local gateway, gets every tool")
bare = plugin.MemholeMemoryProvider()
bare.initialize("b1", hermes_home=stub_dir, gateway_session_key="tg:42", user_id="42")
ok(bare.get_tool_schemas() == [], "a session that names no platform but carries a gateway's identity gets no tools")

# pre_tool_call approval hook: strict read/preview allowlist, per-action unique rule_key, and session-drift guard.
for ro_tool, ro_args in [
    ("memory_search", {"query": "x"}),
    ("memory_stats", {}),
    ("memory_private", {"action": "chat"}),
    ("memory_forget", {"preview": True}),
    ("memory_forget", {"preview": True, "parts": ["a1"]}),
    ("memory_forget", {"about": ["topic"]}),
    ("memory_forget", {"about": []}),
    ("memory_forget", {"minutes": 15}),
    ("memory_setup", None),
    ("memory_setup", {}),
    ("memory_setup", {"workspacePath": "/tmp/ws"}),
    ("memory_config", None),
    ("memory_config", {}),
    ("memory_config", {"setting": "embedModel"}),
    ("memory_config", {"setting": "embedModel", "value": None}),
]:
    ok(a.guard_tool_call(tool_name=ro_tool, args=ro_args, session_id="s1-new") is None,
       f"pre_tool_call allows read/preview {ro_tool}({ro_args!r})")

approve_cases = [
    ("memory_forget", {}, "sess-A"),
    ("memory_forget", {}, "sess-B"),
    ("memory_forget", None, "sess-A"),
    ("memory_forget", {"parts": ["p1"]}, "sess-A"),
    ("memory_forget", {"parts": ["p2"]}, "sess-A"),
    ("memory_forget", {"preview": "true"}, "sess-A"),
    ("memory_forget", {"preview": 1}, "sess-A"),
    ("memory_forget", {"preview": True, "deleteAfterClose": "abc"}, "sess-A"),
    ("memory_forget", {"preview": True, "extra": 1}, "sess-A"),
    ("memory_forget", {"about": ["x"], "parts": []}, "sess-A"),
    ("memory_forget", {"about": "str"}, "sess-A"),
    ("memory_forget", {"minutes": True}, "sess-A"),
    ("memory_forget", {"minutes": 0}, "sess-A"),
    ("memory_forget", {"minutes": -1}, "sess-A"),
    ("memory_forget", {"minutes": 1.5}, "sess-A"),
    ("memory_forget", ["not-a-dict"], "sess-A"),
    ("memory_setup", {"agents": ["claude"]}, "sess-A"),
    ("memory_setup", {"workspacePath": "/x", "agents": ["claude"]}, "sess-A"),
    ("memory_setup", {"keepToolDays": None}, "sess-A"),
    ("memory_setup", {"workspace": True}, "sess-A"),
    ("memory_config", {"setting": "embedModel", "value": "default"}, "sess-A"),
    ("memory_config", {"setting": "syncServer", "value": ""}, "sess-A"),
    ("memory_config", {"value": "x"}, "sess-A"),
    ("memory_config", {"setting": "embedModel", "extra": 1}, "sess-A"),
]
keys_seen = {}
for tn, ta, sid in approve_cases:
    d = a.guard_tool_call(tool_name=tn, args=ta, session_id=sid)
    ok(isinstance(d, dict) and d.get("action") == "approve" and bool(d.get("message")) and bool(d.get("rule_key")),
       f"pre_tool_call escalates {tn}({ta!r}) with rule_key")
    keys_seen[(tn, json.dumps(ta, sort_keys=True, default=str), sid)] = d.get("rule_key")
ok(keys_seen[("memory_forget", "{}", "sess-A")] != keys_seen[("memory_forget", "{}", "sess-B")]
   and keys_seen[("memory_forget", '{"parts": ["p1"]}', "sess-A")] != keys_seen[("memory_forget", '{"parts": ["p2"]}', "sess-A")]
   and keys_seen[("memory_setup", '{"agents": ["claude"]}', "sess-A")] != keys_seen[("memory_setup", '{"workspace": true}', "sess-A")],
   "distinct forgets and settings changes get distinct per-action rule_keys")
empty_k1 = a.guard_tool_call(tool_name="memory_forget", args={}, session_id="")["rule_key"]
empty_k2 = a.guard_tool_call(tool_name="memory_forget", args={}, session_id="")["rule_key"]
ok(empty_k1 != empty_k2, "empty session_id uses a per-call nonce so rule_keys never collide across calls")

# Session-drift works even when pre_tool_call runs on a detached provider instance (Hermes plugin discovery).
reset()
detached_hook = plugin.MemholeMemoryProvider()
detached_hook.guard_tool_call(tool_name="memory_forget", args={}, session_id="s1-new")
a.on_session_switch("s1-drifted", parent_session_id="s1-new", reset=True)
drift_err = json.loads(a.handle_tool_call("memory_forget", {}))
ok("switched" in drift_err.get("error", "") and not calls(),
   f"session switch while waiting on approval refuses memory_forget even across detached hook ({drift_err})")
# Prior denied forget in s1-drifted must NOT block a later approved forget in s1-new.
detached_hook.guard_tool_call(tool_name="memory_forget", args={}, session_id="s1-drifted")
a.on_session_switch("s1-new", parent_session_id="s1-drifted", reset=True)
detached_hook.guard_tool_call(tool_name="memory_forget", args={}, session_id="s1-new")
reset()
ok("error" not in json.loads(a.handle_tool_call("memory_forget", {})),
   "a prior denied forget in an old session does not block an approved forget in the new session")

# An older or failing memhole (< 1.24.0) is stopped at --version BEFORE launching mcp, index, or config --json.
version_file.write_text("1.23.0\n", encoding="utf-8")
a._server.stop()
reset()
fresh_old = plugin.MemholeMemoryProvider()
fresh_old.initialize("old1", hermes_home=str(Path(hermes_root) / "profiles" / "work"), platform="cli", cwd=project)
_ = fresh_old.system_prompt_block()
_ = fresh_old.get_tool_schemas()
fresh_old.sync_turn("hi", "there", session_id="old1")
wait_index(fresh_old)
out = json.loads(fresh_old.handle_tool_call("memory_private", {"action": "chat"}))
ok(not kind("spawn")
   and all(e["argv"] == ["--version"] for e in kind("argv"))
   and "memhole 1.23.0 is older than 1.24.0" in out.get("error", "")
   and "npm install -g memhole@latest" in out["error"]
   and not calls(),
   f"a memhole older than 1.24.0 launches ZERO mcp, index, or config processes (spawns={len(kind('spawn'))}, argvs={[e['argv'] for e in kind('argv')]}, out={out})")
fresh_old.shutdown()
version_file.write_text("FAIL\n", encoding="utf-8")
a._server.stop()
reset()
fail_p = plugin.MemholeMemoryProvider()
fail_p.initialize("old2", hermes_home=str(Path(hermes_root) / "profiles" / "work"), platform="cli", cwd=project)
fail_err = json.loads(fail_p.handle_tool_call("memory_stats", {}))
ok(not kind("spawn") and "memhole --version failed" in fail_err.get("error", ""),
   f"a non-zero --version exit blocks mcp launch too ({fail_err})")
fail_p.shutdown()
version_file.write_text("1.24.0\n", encoding="utf-8")
a._server.stop()
ok(json.loads(a.handle_tool_call("memory_search", {"query": "updated"})).get("results"), "after an update the calls go through again")

home = str(Path.home() / ".hermes")
custom = str(Path(hermes_root))
env_row = lambda value: {"settings": [{"key": "hermesHome", "value": value, "from": "env"}]}
ok(plugin._setup_notes(env_row(home), home) == [], "the default home seen through HERMES_HOME needs no note")
n = plugin._setup_notes(env_row(str(Path(custom) / "profiles" / "work")), custom)
ok(len(n) == 1 and f"memhole config hermesHome {custom}" in n[0],
   f"a custom root known only through HERMES_HOME asks for it to be saved, since other agents' indexing cannot see it ({n})")
n = plugin._setup_notes(env_row(home), custom)
ok(len(n) == 1 and "Point HERMES_HOME" in n[0] and "memhole config" not in n[0],
   f"a HERMES_HOME naming another root asks for the variable to change, since it beats the saved setting ({n})")

# ---- Profile isolation default, multiplexing, forget continuity, setup wizard, clone & rename guards ----
def make_state_db(profile_dir: Path, sids: list[str]) -> None:
    profile_dir.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(profile_dir / "state.db"))
    conn.execute("CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY)")
    for s in sids:
        conn.execute("INSERT OR IGNORE INTO sessions (id) VALUES (?)", (s,))
    conn.commit()
    conn.close()

iso_a_dir = Path(hermes_root) / "profiles" / "iso-a"
iso_b_dir = Path(hermes_root) / "profiles" / "iso-b"
make_state_db(iso_a_dir, ["20261220_100000_aaaaaa", "ia1"])
make_state_db(iso_b_dir, ["20261220_200000_bbbbbb", "ib1"])
shared_cfg = shared_home / "config.json"
shared_cfg.write_text(json.dumps({
    "forget": [
        {"session": "20261220_100000_aaaaaa", "agent": "hermes", "scope": "index"},
        {"session": "20261220_200000_bbbbbb", "agent": "hermes", "scope": "index"},
        {"session": "11111111-1111-1111-1111-111111111111", "agent": "claude", "scope": "index"},
    ],
    "partCuts": {"20261220_100000_aaaaaa": ["h1"], "20261220_200000_bbbbbb": ["h2"]},
    "hidden": ["hide-hash-1"],
    "private": {"folders": ["/secret"], "turns": ["t1"], "sessions": ["20261220_100000_aaaaaa", "20261220_200000_bbbbbb"]},
}), encoding="utf-8")

# Before first isolated init, seal() still blocks legacy forgotten Hermes chats with zero subprocesses.
reset()
os.environ["HERMES_HOME"] = str(iso_a_dir)
ok(plugin.MemholeMemoryProvider().seal(session_id="20261220_100000_aaaaaa") == {"action": "block", "message": plugin.SEALED}
   and not kind("argv"), "pre-init seal blocks legacy forgotten Hermes chat directly from disk")

iso_a = plugin.MemholeMemoryProvider()
iso_b = plugin.MemholeMemoryProvider()
iso_a.initialize("ia1", hermes_home=str(iso_a_dir), platform="cli", cwd=project)
iso_b.initialize("ib1", hermes_home=str(iso_b_dir), platform="cli", cwd=project)
ia_cfg = json.loads((iso_a_dir / "memhole-data" / "config.json").read_text(encoding="utf-8"))
ok(ia_cfg.get("hermesProfileOnly") is True and ia_cfg.get("index", {}).get("agents") == ["hermes"]
   and [e["session"] for e in ia_cfg.get("forget", [])] == ["20261220_100000_aaaaaa"]
   and list((ia_cfg.get("partCuts") or {}).keys()) == ["20261220_100000_aaaaaa"]
   and ia_cfg.get("hidden") == ["hide-hash-1"]
   and ia_cfg.get("private", {}).get("sessions") == ["20261220_100000_aaaaaa"],
   f"first isolated init persists hermesProfileOnly/agents and carries over only this profile's Hermes forgets ({ia_cfg})")

reset()
iso_a.get_tool_schemas()
iso_b.get_tool_schemas()
iso_spawns = kind("spawn")
ok(len(iso_spawns) == 2
   and iso_spawns[0]["env"].get("MEMHOLE_HOME") != iso_spawns[1]["env"].get("MEMHOLE_HOME")
   and all(e["env"].get("MEMHOLE_HERMES_PROFILE_ONLY") == "1" for e in iso_spawns)
   and all("MEMHOLE_CONFIG" not in e["env"] and "MEMHOLE_DEEP_K" not in e["env"] and not (SECRET_ENV & set(e["env"])) for e in iso_spawns)
   and iso_spawns[0]["env"].get("MEMHOLE_CACHE_DIR") == iso_spawns[1]["env"].get("MEMHOLE_CACHE_DIR"),
   f"multiplexed isolated profiles spawn separate servers with stripped env and shared cacheDir ({iso_spawns})")
ok("this Hermes profile" in iso_a.system_prompt_block() and "other coding agents" not in iso_a.system_prompt_block(),
   "isolated system_prompt_block scopes wording to this Hermes profile")

# Isolated forget seals ONLY its own profile (zero Node spawns) and mirrors session ID to default home.
reset()
iso_a.handle_tool_call("memory_forget", {})
ok(iso_a.seal(session_id="ia1") == {"action": "block", "message": plugin.SEALED}
   and iso_b.seal(session_id="ia1") is None and not kind("argv"),
   "isolated forget seals only its own profile directly from disk")
ok(any(e.get("session") == "ia1" and e.get("agent") == "hermes" for e in json.loads(shared_cfg.read_text(encoding="utf-8")).get("forget", [])),
   "isolated forget mirrors Hermes session ID to default home config.json")

# Setup wizard dynamic default + post_setup + scope-switch forget merge.
ok(iso_b.get_config_schema()[0]["default"] == "isolated", "config schema defaults to isolated")
(iso_b_dir / "memhole-data" / "config.json").write_text(json.dumps({
    "hermesProfileOnly": True,
    "forget": [{"session": "20261221_090000_cccccc", "agent": "hermes", "scope": "index"}],
    "partCuts": {"20261221_090000_cccccc": ["cut-1"]},
}), encoding="utf-8")
iso_b.save_config({"index_scope": "shared"}, str(iso_b_dir))
ok(iso_b.get_config_schema()[0]["default"] == "shared", "config schema dynamically reflects shared after save_config")
merged_sh = json.loads(shared_cfg.read_text(encoding="utf-8"))
ok(any(e.get("session") == "20261221_090000_cccccc" for e in merged_sh.get("forget", []))
   and merged_sh.get("partCuts", {}).get("20261221_090000_cccccc") == ["cut-1"],
   "opting into shared merges prior isolated forgets and partCuts into shared config")
saved_in, saved_out = sys.stdin, sys.stdout
try:
    sys.stdin, sys.stdout = io.StringIO("\n"), io.StringIO()
    cfg_stub = {}
    iso_b.post_setup(str(iso_b_dir), cfg_stub)
    ok(plugin._store.read_scope(iso_b_dir) == "shared" and cfg_stub.get("memory", {}).get("provider") == "memhole",
       "post_setup preserves shared on bare Enter and sets memory.provider=memhole")
finally:
    sys.stdin, sys.stdout = saved_in, saved_out

# Brand-new isolated profile (no state.db) does NOT inherit global private.folders/hidden, and cache-only ~/.memhole gets no stray config.json.
fresh_dir = Path(hermes_root) / "profiles" / "fresh-iso"
fresh = plugin.MemholeMemoryProvider()
fresh.initialize("f1", hermes_home=str(fresh_dir), platform="cli", cwd=project)
fresh_cfg = json.loads((fresh_dir / "memhole-data" / "config.json").read_text(encoding="utf-8"))
ok("private" not in fresh_cfg and "hidden" not in fresh_cfg and "forget" not in fresh_cfg,
   f"brand-new isolated profile does not inherit global private.folders/hidden ({fresh_cfg})")
cache_only_home = Path(fake_home) / "cache-only-memhole"
cache_only_home.mkdir(parents=True, exist_ok=True)
plugin._store.merge_hermes_forgets(iso_a_dir / "memhole-data" / "config.json", cache_only_home / "config.json", create_dir=False)
ok(not (cache_only_home / "config.json").exists(), "cache-only default dir without config.json/memory.db is not polluted by forget mirror")
fresh.shutdown()

# URI-escaped state.db path (# in folder name) carries over forgets cleanly.
hash_dir = Path(hermes_root) / "profiles" / "proj#1"
make_state_db(hash_dir, ["20261220_100000_aaaaaa"])
plugin._store.ensure_isolated_store(hash_dir, hash_dir / "memhole-data")
hash_cfg = json.loads((hash_dir / "memhole-data" / "config.json").read_text(encoding="utf-8"))
ok([e["session"] for e in hash_cfg.get("forget", [])] == ["20261220_100000_aaaaaa"],
   f"state.db under '#' path carries over Hermes forgets ({hash_cfg})")

# Switching isolated -> shared -> isolated preserves forgets/partCuts recorded while in shared mode.
shared_data = json.loads(shared_cfg.read_text(encoding="utf-8"))
shared_data.setdefault("forget", []).append({"session": "ib1", "agent": "hermes", "scope": "index"})
shared_data.setdefault("partCuts", {})["ib1"] = ["cut-shared"]
shared_cfg.write_text(json.dumps(shared_data), encoding="utf-8")
iso_b.save_config({"index_scope": "isolated"}, str(iso_b_dir))
ib_reiso = json.loads((iso_b_dir / "memhole-data" / "config.json").read_text(encoding="utf-8"))
ok(any(e.get("session") == "ib1" for e in ib_reiso.get("forget", [])) and ib_reiso.get("partCuts", {}).get("ib1") == ["cut-shared"],
   f"isolated -> shared -> isolated imports forgets/partCuts made in shared mode ({ib_reiso})")

# --clone, --clone-all (including real subdirs + runtime files), and on_profile_renamed safety.
clone_dir = Path(hermes_root) / "profiles" / "cloned"
clone_dir.mkdir(parents=True, exist_ok=True)
shutil.copy2(iso_b_dir / "memhole.json", clone_dir / "memhole.json")
ok(plugin._store.read_scope(clone_dir) == "isolated", "cloned memhole.json falls back to isolated")

clone_all_dir = Path(hermes_root) / "profiles" / "cloned-all"
shutil.copytree(iso_a_dir / "memhole-data", clone_all_dir / "memhole-data")
for extra_f in ("memory.db", "memory.db.embed-server", "memory.db.pre-agent.bak"):
    (clone_all_dir / "memhole-data" / extra_f).write_text("source", encoding="utf-8")
(clone_all_dir / "memhole-data" / "repeats-drafts").mkdir(exist_ok=True)
(clone_all_dir / "memhole-data" / "repeats-drafts" / "draft.md").write_text("secret draft", encoding="utf-8")
shutil.copy2(iso_b_dir / "memhole.json", clone_all_dir / "memhole.json")
plugin.MemholeMemoryProvider().on_profile_created("cloned-all", str(clone_all_dir))
ok(plugin._store.read_scope(clone_all_dir) == "isolated"
   and not (clone_all_dir / "memhole-data" / "memory.db").exists()
   and not (clone_all_dir / "memhole-data" / "memory.db.embed-server").exists()
   and not (clone_all_dir / "memhole-data" / "repeats-drafts").exists(),
   "--clone-all purges copied memory.db, runtime PID files, backups, and subdirectories")

renamed_dir = Path(hermes_root) / "profiles" / "renamed-iso-a"
shutil.copytree(iso_a_dir, renamed_dir)
(renamed_dir / "memhole-data" / "memory.db").write_text("own-db", encoding="utf-8")
(renamed_dir / "memhole.json").write_text(json.dumps({"index_scope": "shared", "hermes_home": str(iso_a_dir)}), encoding="utf-8")
plugin.MemholeMemoryProvider().on_profile_renamed("iso-a", "renamed-iso-a", str(renamed_dir))
ok(plugin._store.read_scope(renamed_dir) == "shared" and (renamed_dir / "memhole-data" / "memory.db").read_text(encoding="utf-8") == "own-db",
   "on_profile_renamed re-keys ownership and preserves scope and memory.db")

foreign_renamed = Path(hermes_root) / "profiles" / "renamed-foreign"
shutil.copytree(iso_a_dir, foreign_renamed)
(foreign_renamed / "memhole-data" / "memory.db").write_text("foreign-db", encoding="utf-8")
(foreign_renamed / "memhole.json").write_text(json.dumps({"index_scope": "shared", "hermes_home": str(iso_a_dir)}), encoding="utf-8")
plugin.MemholeMemoryProvider().on_profile_renamed("not-iso-a", "renamed-foreign", str(foreign_renamed))
ok(plugin._store.read_scope(foreign_renamed) == "isolated" and not (foreign_renamed / "memhole-data" / "memory.db").exists(),
   "on_profile_renamed rejects foreign cloned memhole.json/.hermes-owner when old_name does not match")

iso_a.shutdown()
iso_b.shutdown()

reset()
for p in (gw, fork, local, own, bare, sub):
    p.shutdown()
ok(not kind("exit"), "the server keeps running while one provider still uses it")
a.shutdown()
ok(wait_for(lambda: kind("exit")) and len(plugin._servers) == 0, "the last provider's shutdown stops the server and pops it from _servers")

# A memhole whose server cannot start is tried once, then not again for RETRY_AFTER seconds.
starts = []
real_popen = plugin.subprocess.Popen
def counting_popen(argv, **kw):
    if argv[-1] == "mcp":
        starts.append(argv)
    return real_popen(argv, **kw)
plugin.subprocess.Popen = counting_popen
broken = plugin._Server([sys.executable, "-c", "import sys; sys.stdout.write('1.24.0\\n') if '--version' in sys.argv else (sys.stderr.write('index is stale\\n'), sys.exit(1))"])
first_try = second_try = ""
try:
    broken.request("tools/list", {}, 5)
except plugin._Failure as e:
    first_try = str(e)
t = time.monotonic()
try:
    broken.request("tools/list", {}, 5)
except plugin._Failure as e:
    second_try = str(e)
plugin.subprocess.Popen = real_popen
ok("index is stale" in first_try and second_try == first_try and len(starts) == 1 and time.monotonic() - t < 0.5,
   f"a server that fails to start is not started again at once, and the next call gets the same reason ({first_try!r}, {len(starts)} start)")

saved = plugin.shutil.which
plugin.shutil.which = lambda name: None
gone = plugin.MemholeMemoryProvider()
ok(not gone.is_available() and "npm install -g memhole" in gone.unavailable_reason(),
   "without memhole the provider is unavailable and says how to install it")
gone.initialize("s3", hermes_home=stub_dir)
out = json.loads(gone.handle_tool_call("memory_search", {"query": "x"}))
ok(len(gone.get_tool_schemas()) == len(tool_names) and "npm install -g memhole" in out.get("error", ""),
   "without memhole the tools stay listed and a call says how to install it")
plugin.shutil.which = saved

if failed:
    print(f"\n{failed} FAILED")
    sys.exit(1)
print("\nALL GREEN")
