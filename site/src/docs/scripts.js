import { CODEX_COMMANDS, INSTALL_COMMANDS, INSTALL_OUTPUT, skill } from '../data/site';

export const SCRIPTS = {
  install: [
    { k: 'cmd', s: INSTALL_COMMANDS[0] },
    { k: 'ok', s: INSTALL_OUTPUT.marketplace },
    { k: 'cmd', s: INSTALL_COMMANDS[1] },
    { k: 'dim', s: INSTALL_OUTPUT.installing },
    { k: 'bar', dur: 1500 },
    { k: 'ok', s: INSTALL_OUTPUT.installed },
    { k: 'dim', s: 'indexing ~/.claude/projects · 1,245 transcripts' },
    { k: 'bar', dur: 2100 },
    { k: 'ok', s: '48,213 messages indexed' },
    { k: 'hl', s: 'Claude Code can now remember.' },
  ],
  codex: [
    { k: 'cmd', s: CODEX_COMMANDS[0] },
    { k: 'cmd', s: CODEX_COMMANDS[1] },
    { k: 'rule', s: 'in Codex' },
    { k: 'u', s: '/hooks' },
    { k: 'dim', s: "trust memhole's hooks" },
  ],
  continuity: [
    { k: 'rule', s: 'new session · ~/acme-api' },
    { k: 'a', s: 'Recap of your last session: the users table moved to SQLite. The migration is not merged yet.' },
    { k: 'u', s: skill('checkpoint') },
    { k: 'a', s: 'Full catch-up, checked against feat/users.' },
    { k: 'u', s: skill('save') },
    { k: 'a', s: 'You keep asking for pnpm here. Save it as a rule? (y/n)' },
    { k: 'u', s: 'y' },
    { k: 'ok', s: 'saved as a rule' },
  ],
};

export const IDLE = { install: 'cmd', codex: 'u', continuity: 'u' };
