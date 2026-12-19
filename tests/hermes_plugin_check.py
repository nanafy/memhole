"""Drives integrations/hermes/__init__.py against a stub agent.memory_provider and a fake memhole command.

Run by tests/hermes-plugin.test.mjs, which builds the fake command (its `mcp` speaks MCP over stdio), puts it first
on PATH and passes: argv[1] the plugin folder, argv[2] the stub folder, argv[3] the file the fake memhole logs to,
argv[4] a Hermes root memhole is not set to read, argv[5] the tools Hermes gets (HERMES_TOOLS in tests/hermes-tools.mjs) as
JSON; the fake server lists every memhole tool.
"""
import importlib.util
import json
import os
import sys
import threading
import time
from pathlib import Path

plugin_dir, stub_dir, calls_file = Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3])
hermes_root, tool_names = sys.argv[4], json.loads(sys.argv[5])
sys.path.insert(0, stub_dir)

spec = importlib.util.spec_from_file_location("memhole_hermes", plugin_dir / "__init__.py",
                                              submodule_search_locations=[str(plugin_dir)])
plugin = importlib.util.module_from_spec(spec)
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
ok([(n, cb.__self__) for n, cb in ctx.hooks] == [("pre_llm_call", a), ("pre_llm_call", b)],
   "each provider seals its forgotten chats with a pre_llm_call hook")
shipped = json.loads((plugin_dir / "tools.json").read_text(encoding="utf-8"))
ok([s["name"] for s in a.get_tool_schemas()] == [t["name"] for t in shipped] == tool_names and not kind("spawn"),
   "before initialize(), as Hermes's validator asks, the tools come from the shipped list and no server starts")
ok(a.is_available() and a.unavailable_reason() == "", "the provider is available with memhole on PATH")

project = str(Path(hermes_root).parent / "project")
a.initialize("s1", hermes_home=str(Path(hermes_root) / "profiles" / "work"), platform="cli", cwd=project)
sub = plugin.MemholeMemoryProvider()
sub.initialize("s1-sub", hermes_home=stub_dir, platform="cli", agent_context="subagent", parent_session_id="s1")

schemas = a.get_tool_schemas()
ok([s["name"] for s in schemas] == tool_names,
   f"every tool the server lists reaches Hermes, across both pages ({len(schemas)} of {len(tool_names)})")
ok(all("$schema" not in s["parameters"] and s["parameters"]["properties"] == {"query": {"type": "string"}}
       and s["description"] == "fake " + s["name"] for s in schemas),
   "each tool keeps memhole's own description and input schema, minus the $schema key")
ok([s["name"] for s in sub.get_tool_schemas()] == tool_names and len(kind("spawn")) == 1,
   "a subagent gets the same tools from the same server: one memhole mcp per Hermes process")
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
broken.initialize("bk1", hermes_home=stub_dir, platform="cli", cwd=str(Path(project).parent / "broken"))
out = json.loads(broken.handle_tool_call("memory_stats", {}))
broken.handle_tool_call("memory_stats", {})
ok("cannot write the config folder" in out.get("error", "") and len(setups()) == 2 and not calls(),
   f"a set-up the server refused says why, and the next call sets up again ({out})")
broken.shutdown()

reset()
racy = plugin.MemholeMemoryProvider()
racy.initialize("r1", hermes_home=stub_dir, platform="cli", cwd=str(Path(project).parent / "slow"))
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
out = json.loads(a.handle_tool_call("memory_search", {"query": "after setup"}))
notes = " ".join(out.get("notes", []))
ok("memhole setup --agents claude,codex,hermes" in notes, f"an agent list without hermes comes back as a note on a result ({notes})")
ok(f"memhole config hermesHome {hermes_root}" in notes,
   "a Hermes root memhole does not read comes back as a note, named as the root even inside a profile")
out = json.loads(a.handle_tool_call("memory_search", {"query": "list me"}))
ok(out.get("results") == [{"id": 8, "query": "list me"}] and len(out.get("notes", [])) == 2,
   f"a bare list of hits keeps the notes, wrapped as results ({out})")
reset()
a.sync_turn("again", "ok", session_id="s1")
wait_index(a)
ok([e["argv"] for e in kind("argv")] == [["index"]], f"the setup check runs once per provider ({kind('argv')})")

# The seal reads the forget list from the file memhole's config names, on every turn, and asks memhole nothing more.
forget_file = Path(json.loads(os.environ["FAKE_MEMHOLE_CONFIG"])["file"])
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
local.initialize("l1", hermes_home=stub_dir, platform="tui")
ok(len(local.get_tool_schemas()) == len(tool_names) and not kind("spawn"), "a local surface (tui) gets every tool from the running server")
# Hermes 1.0.7's own CLI: hermes -z, the TUI and ACP run through its local gateway, which passes the gateway's
# identity keys with platform cli (seen in a live Hermes on 2026-12-18).
own = plugin.MemholeMemoryProvider()
own.initialize("local-6b05e6a7", hermes_home=stub_dir, platform="cli", user_id="sid:S-1-5-21-1-1004",
               chat_id="local-6b05e6a7", chat_type="dm", gateway_session_key="agent:main:local:dm:local-6b05e6a7")
ok(len(own.get_tool_schemas()) == len(tool_names) and "messaging-gateway" not in own.handle_tool_call("memory_stats", {}),
   "Hermes's own CLI, run through its local gateway, gets every tool")
bare = plugin.MemholeMemoryProvider()
bare.initialize("b1", hermes_home=stub_dir, gateway_session_key="tg:42", user_id="42")
ok(bare.get_tool_schemas() == [], "a session that names no platform but carries a gateway's identity gets no tools")

# An older memhole on PATH, found when the server starts again: every call is refused with the way to update.
os.environ["FAKE_MEMHOLE_VERSION"] = "1.20.1"
a.handle_tool_call("memory_search", {"query": "crash"})
out = json.loads(a.handle_tool_call("memory_private", {"action": "chat"}))
ok("memhole 1.20.1 is older than 1.21.0" in out.get("error", "") and "npm install -g memhole@latest" in out["error"]
   and not [e for e in calls() if e["call"] == "memory_private"], f"a memhole older than 1.21.0 gets no call ({out})")
del os.environ["FAKE_MEMHOLE_VERSION"]
# Restarting Hermes starts the server again.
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

reset()
for p in (gw, fork, local, own, bare, sub):
    p.shutdown()
ok(not kind("exit"), "the server keeps running while one provider still uses it")
a.shutdown()
ok(wait_for(lambda: kind("exit")), "the last provider's shutdown stops the server")

# A memhole whose server cannot start is tried once, then not again for RETRY_AFTER seconds.
starts = []
real_popen = plugin.subprocess.Popen
def counting_popen(argv, **kw):
    if argv[-1] == "mcp":
        starts.append(argv)
    return real_popen(argv, **kw)
plugin.subprocess.Popen = counting_popen
broken = plugin._Server([sys.executable, "-c", "import sys; sys.stderr.write('index is stale\\n'); sys.exit(1)"])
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
