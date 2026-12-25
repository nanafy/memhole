import { NAMES, NPM_COMMANDS, REPO_URL, skill } from './site';

export const INTRO = "Every agent chat still on your disk, across every project, as memories you can search. The index stays on your machine, and search runs on your CPU.";

export const DOCS_SECTIONS = [
  { id: 'introduction', title: 'Quickstart' },
  { id: 'install', title: 'Install', group: 'GETTING STARTED' },
  { id: 'setup', title: `Optional: ${skill('setup')}` },
  { id: 'codex', title: 'Codex' },
  { id: 'other-agents', title: 'Hermes, Antigravity, pi and opencode' },
  { id: 'memhole', title: 'The memhole command', group: 'GUIDES' },
  { id: 'tools', title: 'Tools' },
  { id: 'continuity', title: 'Picking up where you left off', group: 'FEATURES' },
  { id: 'claude-extras', title: 'Extras on Claude Code 2.1.287' },
  { id: 'repeats', title: 'Repeats' },
  { id: 'privacy', title: 'Private chats and forgetting' },
  { id: 'notes', title: 'Notes folders and PDFs' },
  { id: 'tool-output', title: 'Tool output' },
  { id: 'sync', title: 'Sync across machines' },
  { id: 'shared-server', title: 'One server for every terminal' },
  { id: 'gpu', title: 'The GPU (Optional)' },
  { id: 'retrieval', title: 'How retrieval works', group: 'REFERENCE' },
  { id: 'configuration', title: 'Configuration' },
  { id: 'requirements', title: 'Requirements' },
  { id: 'companies', title: 'Using it at work', group: 'AT WORK' },
];

export const SIDE_GROUPS = [
  {
    label: 'GETTING STARTED',
    items: [
      { t: 'Quickstart', href: '#introduction' },
      { t: 'Install', href: '#install' },
      { t: skill('setup'), href: '#setup' },
      { t: 'Codex', href: '#codex' },
      { t: 'Other agents', href: '#other-agents' },
    ],
  },
  {
    label: 'FEATURES',
    items: [
      { t: 'Picking up where you left off', href: '#continuity' },
      { t: 'Extras on 2.1.287', href: '#claude-extras' },
      { t: 'Repeats', href: '#repeats' },
      { t: 'Private chats', href: '#privacy' },
      { t: 'Notes and PDFs', href: '#notes' },
      { t: 'Tool output', href: '#tool-output' },
      { t: 'Sync', href: '#sync' },
      { t: 'Shared server', href: '#shared-server' },
      { t: 'The GPU (Optional)', href: '#gpu' },
    ],
  },
  {
    label: 'GUIDES',
    items: [
      { t: 'The memhole command', href: '#memhole' },
      { t: 'How retrieval works', href: '#retrieval' },
      { t: 'Configuration', href: '#configuration' },
    ],
  },
  {
    label: 'REFERENCE',
    items: [
      { t: 'Tools', href: '#tools' },
      { t: 'Requirements', href: '#requirements' },
      {
        t: 'Full README',
        href: `${REPO_URL}#readme`,
      },
    ],
  },
  {
    label: 'AT WORK',
    items: [{ t: 'Using it at work', href: '#companies' }],
  },
];

export const SETUP_DEMO = [
  {
    k: "q",
    s: "Which coding agents' chats should memhole index? It only lists the ones it found on this computer."
  },
  {
    k: "o",
    s: "found: claude, codex"
  },
  {
    k: "p",
    s: "agents, comma separated [claude,codex]: ",
    a: "claude,codex"
  },
  {
    k: "q",
    s: "Should tool output be searchable? That's what your agent's tools gave back: files it read, command output, app data."
  },
  {
    k: "o",
    s: "none: No (default). Search finds your chats and notes only. Tool output still gets saved, so you can turn this on later."
  },
  {
    k: "o",
    s: "apps: Connected apps only (MCP tools). It's kept separate, so your normal searches don't change. Search it with source 'tool'."
  },
  {
    k: "o",
    s: "all: Everything, also kept separate. Your index gets bigger (about 3x your chats where we measured it), and the first index of it does about 6 messages a second on the CPU."
  },
  {
    k: "p",
    s: "tools [none]: ",
    a: "none"
  },
  {
    k: "q",
    s: "Hide API keys, tokens and private keys in tool output before it's saved?"
  },
  {
    k: "o",
    s: "no: No (default). Tool output is saved exactly as it was, so you can still find an exact key or command later."
  },
  {
    k: "o",
    s: "yes: Yes. New tool output gets them swapped for [REDACTED:<kind>]. Stuff already saved stays as it is."
  },
  {
    k: "p",
    s: "redact secrets [no]: ",
    a: "no"
  },
  {
    k: "q",
    s: "Should old tool output you can't search get deleted, to save space?"
  },
  {
    k: "o",
    s: "forever: No, keep it forever (default). Nothing gets deleted."
  },
  {
    k: "o",
    s: "days: A number of days, like 180. Older tool output from tools you can't search gets deleted. Your chats and notes never do. Once the original chat file is gone too, it can't come back."
  },
  {
    k: "p",
    s: "keep tool output, days or forever [forever]: ",
    a: "forever"
  },
  {
    k: "q",
    s: "When should indexing use the GPU?"
  },
  {
    k: "o",
    s: "auto: Auto (default). The GPU does the big first index of all your old chats, and any later job over 3,000 chunks of text, like a big sync or a new notes folder. The first time, it downloads llama.cpp (10-30 MB) and the model (333 MB). Smaller jobs stay on the CPU."
  },
  {
    k: "o",
    s: "on: Always. The GPU takes 15-30 s to start, then does about 100 chunks a second on an RTX 3060. The CPU does about 6."
  },
  {
    k: "o",
    s: "off: Never. Everything runs on the CPU and nothing gets downloaded."
  },
  {
    k: "p",
    s: "gpu [auto]: ",
    a: "auto"
  },
  {
    k: "q",
    s: "Make a folder, ~/mem, where anything you drop in gets searched? Notes, exports, a whole vault."
  },
  {
    k: "o",
    s: "yes: Yes (default the first time). memhole makes the folder and searches it."
  },
  {
    k: "o",
    s: "no: No. You can add folders you already have instead, right where they are."
  },
  {
    k: "p",
    s: "drop-in folder ~/mem [yes]: ",
    a: "yes"
  },
  {
    k: "q",
    s: "Any other folders of notes to search next to your chats, like an Obsidian vault? You add or remove one at a time."
  },
  {
    k: "o",
    s: "keep: Leave the list as it is (default)."
  },
  {
    k: "o",
    s: "add: Add a folder by its full path. It reads .md, .markdown and .txt files, plus PDFs (search those with source document). It skips hidden folders like .obsidian and .git, package folders, text files over 256 KB, and PDFs over 50 MB, 200 pages or 256 KB of text. Edit or delete a note and the index catches up next time it runs. A folder that goes missing for a while keeps its notes."
  },
  {
    k: "o",
    s: "remove: Take a folder off the list. Its notes drop out of search next time memhole indexes. Your files aren't touched."
  },
  {
    k: "o",
    s: "listed now: none"
  },
  {
    k: "o",
    s: "to take one off: memhole folders remove <folder>"
  },
  {
    k: "p",
    s: "add a notes folder [Enter to go on]: ",
    a: ""
  },
  {
    k: "q",
    s: "Saved. It kicks in the next time memhole indexes, when your session ends."
  }
];

export const TOOLS = [
  { n: 'memory_search', d: 'Searches all your old chats and notes, by meaning and by exact words.' },
  { n: 'memory_timeline', d: 'Shows how a decision changed over time, with the original messages in date order.' },
  { n: 'memory_rerank', d: 'Ranks the hits from several searches against one question.' },
  { n: 'memory_zoom', d: 'Zooms in on a specific chunk and looks around that region.' },
  { n: 'memory_about', d: 'Give it a file, a ticket or a PR. It shows every chat about it. List your project folders in config.json and it shows the code and its git history too.' },
  { n: 'memory_stats', d: "Shows how much is indexed, and how sync is doing." },
  { n: 'memory_refresh', d: "Indexes the chat you're in right now." },
  { n: 'memory_setup', d: `The ${skill('setup')} questions, for your agent.` },
  { n: 'memory_config', d: 'Reads and changes settings.' },
  { n: 'memory_private', d: 'Marks a chat private.' },
  { n: 'memory_forget', d: 'Forgets this chat, one topic or the last few minutes. In pi and opencode V1, use the memhole_forget add-on tool.' },
  { n: 'memory_repeats', d: 'Lists what you keep asking across chats.' },
  { n: 'memory_repeats_mark', d: 'Saves your answer on one repeat: saved, dismissed or seen.' },
];

export const INDEX_KEYS = [
  {
    key: 'agents',
    def: '"all"',
    values: '"all", or a list such as ["claude", "codex"]',
    what: "Which agents' chats get indexed.",
  },
  {
    key: 'tools',
    def: '[]',
    values: '[] none, ["mcp__*"] connected apps, ["*"] all, or tool names with *',
    what: "Which tool output you can search, with source 'tool'.",
  },
  {
    key: 'redactSecrets',
    def: 'false',
    values: 'true, false',
    what: "Hides API keys, tokens and private keys in new tool output.",
  },
  {
    key: 'keepToolDays',
    def: '"forever"',
    values: '"forever", or 1 to 36500',
    what: "Deletes tool output you can't search after this many days.",
  },
  {
    key: 'gpu',
    def: '"auto"',
    values: '"auto", "on", "off"',
    what: "When indexing uses the GPU. Auto means the first index and any big job.",
  },
  {
    key: 'gpuAbove',
    def: '3000',
    values: 'a whole number, 0 or more',
    what: "Under auto, jobs bigger than this many chunks use the GPU. A short message is one chunk.",
  },
  {
    key: 'folders',
    def: '[]',
    values: 'absolute folder paths; a leading ~ is your home folder',
    what: "Folders of your own notes to search next to your chats, like an Obsidian vault.",
  },
];

export const SETTINGS = [
  {
    key: 'home',
    env: 'MEMHOLE_HOME',
    def: NAMES.home,
    what: "The folder memhole keeps everything in. A machine that had memhole before 1.7.0 keeps ~/.memory-search.",
    envOnly: true,
  },
  {
    key: 'configPath',
    env: 'MEMHOLE_CONFIG',
    def: '<home>/config.json',
    what: "The config file.",
    envOnly: true,
  },
  {
    key: 'dbPath',
    env: 'MEMHOLE_DB',
    def: '<home>/memory.db',
    what: "The index.",
  },
  {
    key: 'claudeHome',
    env: 'CLAUDE_HOME',
    def: '~/.claude',
    what: "Where Claude Code keeps its chats and prompt history.",
  },
  {
    key: 'projectsDir',
    env: 'CLAUDE_PROJECTS_DIR',
    def: '<claudeHome>/projects',
    what: "The Claude Code chats to index.",
  },
  {
    key: 'codexHome',
    env: 'CODEX_HOME',
    def: '~/.codex',
    what: "Where Codex keeps its chats.",
  },
  {
    key: 'piHome',
    env: 'PI_CODING_AGENT_DIR',
    def: '~/.pi/agent',
    what: "Where pi keeps its settings and chats.",
  },
  {
    key: 'piSessionsDir',
    env: 'PI_CODING_AGENT_SESSION_DIR',
    def: '<piHome>/sessions',
    what: "The pi chats to index. Set it if you moved them with pi's own sessionDir setting.",
  },
  {
    key: 'opencodeDb',
    env: 'OPENCODE_DB',
    def: '~/.local/share/opencode/opencode.db',
    what: "The opencode database to index. It follows XDG_DATA_HOME, the same as opencode does.",
  },
  {
    key: 'antigravityHome',
    env: 'MEMHOLE_ANTIGRAVITY_HOME',
    def: '~/.gemini/antigravity-cli',
    what: "Antigravity CLI's (agy's) data folder, holding brain/ with each chat's log.",
  },
  {
    key: 'historyFile',
    env: 'CLAUDE_HISTORY_FILE',
    def: '<claudeHome>/history.jsonl',
    what: "Your Claude Code prompt history.",
  },
  {
    key: 'embedUrl',
    env: 'EMBED_URL',
    def: 'http://127.0.0.1:8090/v1/embeddings',
    what: "Where the embed server answers, if you run one.",
  },
  {
    key: 'llamaServerBin',
    env: 'LLAMA_SERVER_BIN',
    def: '(none, index.gpu downloads one)',
    what: "The llama.cpp server for GPU indexing. memhole downloads one if this is empty.",
  },
  {
    key: 'embedModelPath',
    env: 'EMBED_MODEL_PATH',
    def: "<home>/models/<the model's GGUF>",
    what: "The model file for GPU indexing.",
  },
  {
    key: 'onnxCacheDir',
    env: 'ONNX_CACHE_DIR',
    def: '<home>/models/onnx',
    what: "Where the search models get downloaded.",
  },
  {
    key: 'embedBackend',
    env: 'EMBED_BACKEND',
    def: 'auto',
    what: "How indexing turns text into vectors: auto, server or onnx.",
  },
  {
    key: 'embedModel',
    env: 'MEMHOLE_EMBED_MODEL',
    def: 'embeddinggemma-300m',
    what: "The model that turns text into vectors. Changing it means building every vector again, from a clone of the repo.",
  },
  {
    key: 'server',
    env: 'MEMHOLE_SERVER',
    def: 'on',
    what: "Off turns search off, and every tool says mem is off. The plugin stays installed.",
  },
  {
    key: 'searchFast',
    env: 'SEARCH_FAST',
    def: 'off',
    what: "On uses about 100 MB more per session and makes each search 10-25 ms faster.",
  },
  {
    key: 'sharedServer',
    env: 'SHARED_SERVER',
    def: 'off',
    what: "On makes every terminal share one search server.",
  },
  {
    key: 'syncServer',
    env: 'MEMHOLE_SYNC_SERVER',
    def: '(off)',
    what: "The sync server for all your computers. memhole sync login saves it.",
  },
  {
    key: 'syncNotes',
    env: 'MEMHOLE_SYNC_NOTES',
    def: 'off',
    what: "On also syncs notes folders and their PDFs.",
  },
  {
    key: 'syncTools',
    env: 'MEMHOLE_SYNC_TOOLS',
    def: 'off',
    what: "On also syncs tool output. Needs redactSecrets on.",
  },
  {
    key: 'checkpointLevel',
    env: 'CHECKPOINT_LEVEL',
    def: 'balanced',
    what: "How much of your last session the start-of-session recap includes.",
  },
  {
    key: 'deepResults',
    env: 'MEMHOLE_DEEP_K',
    def: '30',
    what: "How many hits a search returns when it gets no count. 1 to 30.",
  },
  {
    key: 'normalResults',
    env: 'MEMHOLE_NORMAL_K',
    def: '8',
    what: "How many hits a normal search returns when it gets no count. 1 to 30.",
  },
  {
    key: 'snippetChars',
    env: 'MEMHOLE_SNIPPET_CHARS',
    def: '400',
    what: "How many characters of a hit search shows. Zoom shows all of it. 100 to 20000.",
  },
  {
    key: 'aboutLines',
    env: 'MEMHOLE_ABOUT_LINES',
    def: '15',
    what: "Lines memory_about shows on each side of the line you name. 1 to 200.",
  },
  {
    key: 'tracePath',
    env: 'MEMHOLE_TRACE',
    def: '(off)',
    what: "Writes the ids each search returned to this file, for testing search quality.",
  },
  {
    key: 'sweepWindow',
    env: 'MEMHOLE_SWEEP_WINDOW',
    def: 'off',
    what: "From 1.26.4. On shows the indexing in a small window on Windows when a Claude Code session ends, for debugging.",
  },
];

export const CHAPTERS = [
  {
    id: 'install',
    blocks: [
      { p: 'Run these two lines in your terminal.' },
    ],
  },
  {
    id: 'setup',
    blocks: [
      { p: 'It asks a few questions about what to index. You can skip it. Indexing starts by itself with the defaults. Your agent keeps reminding you until you run it. Or run `memhole setup` in your terminal:' },
      { p: 'Either way it runs by itself. Every time a session ends, your chats get indexed.' },
    ],
  },
  {
    id: 'codex',
    blocks: [
      { p: "memhole works in Codex too. Install it, then open `/hooks` in Codex and trust memhole's hooks." },
      { p: 'Tested on Windows with Codex CLI 0.167.1: native tools, indexing, private spans, prompt references and manual compaction. SessionEnd has a three-second platform limit; startup catches up from saved rollouts if a hook times out.' },
    ],
  },
  {
    id: 'other-agents',
    blocks: [
      { p: 'For Hermes Agent, install the memhole CLI and the provider. Choose memhole in setup and restart Hermes.' },
      { code: [{ cmd: 'npm install -g memhole' }, { cmd: 'hermes plugins install nanafy/memhole/integrations/hermes' }, { cmd: 'hermes memory setup' }] },
      { p: 'Using pi, opencode, Cursor or something else? Install the `memhole` command, then add `memhole mcp` as an MCP server. Your agent gets the same tools.' },
      { code: NPM_COMMANDS },
      { code: [{ cmd: 'pi mcp add memhole --exposure direct -- memhole mcp', note: 'pi' }] },
      { p: "Without `--exposure direct`, pi hides the tools from the model and only reaches them from its own code-mode scripts." },
      { p: 'In opencode it goes in `opencode.json`: `{ "mcp": { "memhole": { "type": "local", "command": ["memhole", "mcp"] } } }`. In Cursor or Claude Desktop, add `"memhole": { "command": "memhole", "args": ["mcp"] }` under `mcpServers`.' },
      { p: "Every time `memhole mcp` starts, it indexes in the background and downloads the models if they're missing. The first time that's about 400 MB, so give it a minute before you search. It reads Claude Code, Codex, Hermes, Antigravity CLI, pi and opencode chats and your notes folders. With sync on, every machine gets the same index." },
      { p: 'Want pi, opencode or Antigravity to index and sync after every reply, like Claude Code and Codex do? Add its add-on once, then restart the agent (or run `/reload` in pi). The Antigravity add-on is a plugin that also gives agy the tools, the last chat in that folder as each chat starts, memhole\'s skills, @mem references, the searches a shortened chat dropped, and a repeats side pane.' },
      { code: [{ cmd: 'memhole hooks add pi', note: 'pi' }, { cmd: 'memhole hooks add opencode', note: 'opencode' }, { cmd: 'memhole hooks add antigravity', note: 'Antigravity CLI (agy)' }] },
      { p: '`memhole hooks` shows which ones are on, and `memhole hooks remove pi` takes one away.' },
      { p: 'pi and opencode get the memory tools and saved-chat readers. Their add-ons request indexing after replies. The startup timeline, compaction restoration, @mem prompt expansion and bundled skills are Claude Code, Codex and Antigravity plugin features. The panes and automatic repeat offers require Claude Code 2.1.287+.' },
      { p: 'Recorded native smoke runs on October 31–November 1, 2026 used pi 1.4.0 and opencode 1.19.5 on Windows and Linux (WSL), with short chats and scripted model replies. Reader and add-on regression tests are repeatable. Long working sessions, other versions and native macOS runs remain unverified. Cursor and other MCP clients have connection examples but no recorded native acceptance test here.' },
    ],
  },
  {
    id: 'memhole',
    blocks: [
      { p: 'Search your memories from your terminal. `memhole index` reads your chats in the background, and the first time takes a while.' },
      { code: [...NPM_COMMANDS, 'memhole index'] },
      { p: 'On Linux x64, put `ONNXRUNTIME_NODE_INSTALL=skip` in front of the install.' },
      { p: `Installed it before 1.10.0, as \`${NAMES.oldNpmPackage}\` or \`@nanafy/memsearch\`? Run \`npm uninstall -g ${NAMES.oldNpmPackage} @nanafy/memsearch\` first. The old packages install the same commands, and npm refuses the new one while they are there. \`memsearch\` still works until 2.0.0, after a line that names memhole.` },
      {
        examples: [
          { cmd: 'memhole "how did we fix the blank terminal window" --k 5' },
          { cmd: 'memhole zoom 106781 --before 2 --after 2', note: 'one hit in full' },
          { cmd: 'memhole "rollout format" --agent codex --sort recent' },
          { cmd: 'memhole "query" --json', note: 'what the MCP tool returns' },
        ],
      },
      { p: 'Flags: `--k --project --agent --source --since --until --sort --no-rerank --deep --private --json`. Run `memhole zoom <id>` to read a hit in full.' },
    ],
  },
  {
    id: 'tools',
    blocks: [{ p: 'The tools the agent is handed.' }, { tools: true }],
  },
  {
    id: 'continuity',
    blocks: [
      { p: 'New sessions start with a short recap of your last one.' },
      { p: `\`${skill('checkpoint')}\` gives you a full catch-up, checked against your git branch.` },
      { p: 'When a long chat gets summarized, the search results your agent found survive it.' },
      { p: `Keep asking for the same thing? \`${skill('save')}\` turns it into a skill or a rule. It asks before it saves.` },
    ],
  },
  {
    id: 'claude-extras',
    blocks: [
      { p: 'On Claude Code 2.1.287 or newer you also get:' },
      {
        list: [
          'Search with no permission prompt every time.',
          `Your chat gets indexed after every reply. The bottom bar shows \`${NAMES.addon} ✓\` when it is done.`,
          `\`@${NAMES.addon}:4211\` in a message hands your agent that hit.`,
          `\`/${NAMES.plugin} some words\` opens a panel with the top hits.`,
          'A small line under each answer shows how much memory it used.',
          'Once a week at most, a line tells you how many drafts wait for asks you keep repeating. /memhole repeats opens them.',
        ],
      },
    ],
  },
  {
    id: 'repeats',
    blocks: [
      { p: "Ask for the same thing in ten chats and memhole offers to save it: a task as a skill, a correction as a rule, a question as a note with its answer." },
      { p: `Start with \`${skill('repeats')}\` once. Your agent goes through what you've already repeated, and you keep the good ones. After that, on Claude Code 2.1.287 or newer, your own Claude model drafts the new ones once a week, and one line tells you how many wait. Nothing is saved until you click Save.` },
      { p: `\`/${NAMES.plugin} repeats\` opens the drafts, then every saved skill, rule and note, with Open, Edit, Off and Remove, and On for the ones you switched off. In a terminal:` },
      { code: [{ cmd: 'memhole repeats', note: 'what you keep asking' }, { cmd: 'memhole saved', note: 'what is saved' }] },
    ],
  },
  {
    id: 'privacy',
    blocks: [
      { p: 'Ask your agent to forget this chat, a topic or the last few minutes. Check the preview before you confirm. A whole chat leaves search immediately and stops indexing. Start a new chat to continue.' },
      { p: "Forgetting a part keeps the chat open. Outside Claude Code it removes visible indexed messages and leaves the agent's own copy. A whole chat stays in Hermes, pi and opencode too. For standalone Codex chats with trusted hooks, the preview can offer to delete the original after close." },
      { p: 'For individual turns you can also use the command line.' },
      {
        code: [
          { cmd: 'memhole rm 4211 4212', note: 'removes the selected turns after confirmation' },
          { cmd: 'memhole hide 4211', note: 'kept, but never shown' },
          { cmd: 'memhole private 4211', note: 'only shown in private mode' },
          { cmd: 'memhole private ~/journal', note: 'every chat in this folder is private' },
        ],
      },
      { p: '`rm` asks first. `unhide` and `unprivate` undo the other two.' },
      { p: `Type \`${skill('private')}\` in a chat to make it private. Your agent also does it when a chat gets personal.` },
    ],
  },
  {
    id: 'notes',
    blocks: [
      {
        code: [
          { cmd: 'memhole folders add "~/notes/vault"', note: 'search a folder next to your chats' },
          { cmd: 'memhole folders', note: 'list them' },
        ],
      },
      { p: 'Point it at any folder of notes, like an Obsidian vault. It reads `.md` and `.txt` files and PDFs.' },
      { p: 'Or just drop files in `~/mem`.' },
    ],
  },
  {
    id: 'tool-output',
    blocks: [
      { p: `What your agent's tools gave back, like files it read and command output. It's always saved. \`${skill('setup')}\` decides if you can search it.` },
      { p: 'Turn on `redactSecrets` to hide keys and tokens. Set `keepToolDays` to delete old tool output you can\'t search.' },
      { controls: true },
    ],
  },
  {
    id: 'sync',
    blocks: [
      {
        code: [
          { cmd: 'memhole sync serve', note: 'on the computer that runs the server' },
          { cmd: 'memhole sync add-user sam', note: "prints sam's token, once" },
          { cmd: 'memhole sync login https://sync.example.com', note: 'on each of their computers' },
        ],
      },
      { p: 'Use more than one computer? Sync gives them all the same memory. Each one keeps a full copy and searches it locally.' },
      { p: 'The sync server can read what it stores, so run it somewhere you trust. The Docker image is the easiest way, and it sets up HTTPS for you. Steps are in the reference.' },
    ],
  },
  {
    id: 'shared-server',
    blocks: [
      { p: 'Lots of terminals open? Turn on `sharedServer` and they share one search server, so the models load once.' },
      { code: ['memhole config sharedServer on'] },
      { p: "`memhole config server off` turns off the plugin's search tools. Indexing goes on. `memhole mcp` doesn't read that setting, so to stop it, take it out of your agent's config." },
    ],
  },
  {
    id: 'gpu',
    blocks: [
      { p: 'Search never needs a GPU. Indexing uses one for big jobs, like your first index, if it finds one. The first time, it downloads about 350 MB.' },
      { code: [{ cmd: 'memhole setup --gpu off', note: 'or on, or auto' }] },
      { controls: true },
    ],
  },
  {
    id: 'retrieval',
    blocks: [
      { p: 'Every search looks for the same meaning and the same words. Then a small model puts the best hits on top.' },
      { p: 'memhole keeps your chats word for word. No AI rewrites them.' },
      { link: true },
    ],
  },
  {
    id: 'configuration',
    blocks: [
      { p: `Every setting has a default. Yours live in \`${NAMES.home}/config.json\`.` },
      {
        code: [
          { cmd: 'memhole config', note: 'every setting, its value, and where it came from' },
          { cmd: 'memhole config searchFast on', note: 'save one' },
          { cmd: 'memhole config searchFast default', note: 'back to the default' },
        ],
      },
      { p: "Had memhole before 1.7.0? Your stuff stays in `~/.memory-search`, so nothing moves. The old `MEMORY_` variable names keep working until 2.0.0, and each one tells you its new `MEMHOLE_` name." },
    ],
  },
  {
    id: 'requirements',
    blocks: [{ reqs: true }],
  },
  {
    id: 'companies',
    blocks: [
      { p: "memhole is free for everyone, companies included, under the Apache License 2.0. There is no trial, no seat count and no licence to buy." },
      {
        list: [
          `memhole's copy of your chats lives in \`${NAMES.home}\` on your machine, and a short copy of your last session in the temp folder. The index leaves only through sync, if you set it up.`,
          "What a search finds goes to the agent that asked, and so to its model. On Claude Code 2.1.287 or newer, memhole also sends the asks you keep repeating, with a few of the replies, to your own Claude model once a week, to draft a skill, a rule or a note. Private turns stay out of it.",
          'No account, no API key, and no usage data sent anywhere.',
          'No AI rewrites or summarizes your chats. Search runs on your own CPU.',
          "Apart from that and your sync server, it goes online only to download: its packages from npm, with the database engine's file from GitHub and, on Linux x64, GPU files from NuGet unless you skip them, the models from Hugging Face, and a 10-30 MB llama.cpp build from GitHub on the first index, to check for a GPU, unless the GPU setting is off. It also asks GitHub, through your own `gh`, when you look up a pull request.",
          'Sync runs on a server you host, and that server can read what it holds. Only text travels: each turn with its project, path and time, never vectors or files. Private and hidden turns go too, and their marks hide them on every machine.',
        ],
      },
    ],
  },
];

export const REQUIREMENTS = [
  { t: "Node 22 or newer", d: "That is all you need to install." },
  { t: "Tested on four platforms", d: "Windows x64, Linux x64, Linux arm64 and macOS on Apple Silicon." },
  { t: "Not macOS on Intel, not Windows on ARM", d: "Two of the libraries it uses do not ship builds for those." },
  { t: "No server, no GPU needed", d: "Search and indexing run on your CPU. A GPU just makes indexing faster." },
];
