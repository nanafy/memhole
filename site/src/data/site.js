export const NAMES = {
  repo: 'nanafy/memhole',
  plugin: 'memhole',
  oldPlugin: 'mem',
  addon: 'mem',
  marketplace: 'nanafy',
  npmPackage: 'memhole',
  oldNpmPackage: '@nanafy/memhole',
  home: '~/.memhole',
};

export const skill = (name) => `/${NAMES.plugin}:${name}`;

export const REPO_URL = `https://github.com/${NAMES.repo}`;
export const CONTACT_EMAIL = 'hello@memhole.dev';

const PLUGIN_ID = `${NAMES.plugin}@${NAMES.marketplace}`;

export const INSTALL_COMMANDS = [
  `claude plugin marketplace add ${NAMES.repo}`,
  `claude plugin install ${PLUGIN_ID}`,
];

export const CODEX_COMMANDS = [
  `codex plugin marketplace add ${NAMES.repo}`,
  `codex plugin add ${PLUGIN_ID}`,
];

export const NPM_COMMANDS = [
  `npm i -g ${NAMES.npmPackage}`,
];

export const INSTALL_OUTPUT = {
  marketplace: `marketplace ${NAMES.marketplace} added`,
  installing: `installing ${PLUGIN_ID}`,
  installed: `${NAMES.plugin} installed`,
};
