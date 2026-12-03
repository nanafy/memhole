const cache = new Map();

const camel = k => (k.startsWith('--') ? k : k.replace(/^-webkit-/, 'Webkit-').replace(/-([a-z])/g, (_, c) => c.toUpperCase()));

export const S = css => {
  let o = cache.get(css);
  if (o) return o;
  o = {};
  css.split(';').forEach(d => {
    const i = d.indexOf(':');
    if (i > 0) o[camel(d.slice(0, i).trim())] = d.slice(i + 1).trim();
  });
  cache.set(css, o);
  return o;
};
