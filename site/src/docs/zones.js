import { THEMES, pc } from '../hero/data';

const ZONE = {
  introduction: 'white', install: 'white', setup: 'white', codex: 'white', 'other-agents': 'white',
  memhole: 'paper', tools: 'paper',
  continuity: 'ember', 'claude-extras': 'ember', repeats: 'ember',
  privacy: 'dusk', notes: 'dusk', 'tool-output': 'dusk',
  sync: 'night', 'shared-server': 'night', gpu: 'night',
  retrieval: 'black', configuration: 'black', requirements: 'black', companies: 'black',
};

const OWN = {
  white: ['rgba(14,13,12,0.14)', 'rgba(14,13,12,0.07)', 'rgba(40,28,16,0.42)'],
  paper: ['rgba(20,18,16,0.15)', 'rgba(20,18,16,0.08)', 'rgba(60,40,20,0.45)'],
  ember: ['rgba(10,7,5,0.22)', 'rgba(10,7,5,0.1)', 'rgba(110,40,0,0.55)'],
  dusk: ['rgba(246,232,220,0.18)', 'rgba(246,232,220,0.1)', 'rgba(0,0,0,0.6)'],
  night: ['rgba(230,233,240,0.16)', 'rgba(230,233,240,0.1)', 'rgba(0,0,0,0.65)'],
  black: ['rgba(237,233,226,0.16)', 'rgba(237,233,226,0.1)', 'rgba(0,0,0,0.75)'],
};
const KEYS = ['bg', 'fg', 'mut', 'acc', 'line', 'code', 'sh'];
const RGBA = Object.fromEntries(Object.keys(OWN).map((k) => [k, [...KEYS.slice(0, 4).map((c) => THEMES[k].n[c]), ...OWN[k].map(pc)]]));
const css = (c) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${(+c[3]).toFixed(3)})`;

export function paintZone(root, from, to, t) {
  const a = RGBA[ZONE[from]], b = RGBA[ZONE[to ?? from]];
  KEYS.forEach((k, j) => root.style.setProperty(`--${k}`, css(a[j].map((v, q) => v + (b[j][q] - v) * t))));
}
