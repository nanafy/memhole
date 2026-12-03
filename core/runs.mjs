export const RUN = 12;

export const words = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export const runsOf = (text) => {
  const w = words(text), out = [];
  for (let i = 0; i + RUN <= w.length; i++) out.push(w.slice(i, i + RUN).join(" "));
  return out;
};
