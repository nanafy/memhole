import { useEffect, useRef } from 'react';

const cl = (x) => Math.max(0, Math.min(1, x));
const spawn = (p, edge) => Object.assign(p, {
  a: Math.random() * 6.2832, r: edge ? 2.3 + Math.random() * 0.8 : 1.06 + Math.pow(Math.random(), 1.6) * 2.1,
  s: 0.5 + Math.random() * 1.1, o: 0.18 + Math.random() * 0.7, d: Math.random() < 0.22, z: 0.8 + Math.random() * 1.1,
});

export default function Hole({ pointer, reduced }) {
  const ref = useRef(null);
  useEffect(() => {
    const cv = ref.current, ctx = cv && cv.getContext('2d');
    if (!ctx) return undefined;
    const P = Array.from({ length: 1500 }, () => spawn({}, false));
    const H = Array.from({ length: 280 }, () => ({ a: Math.random() * 6.2832, r: 1.02 + Math.random() * 0.1, s: 0.25 + Math.random() * 0.4, o: 0.2 + Math.random() * 0.55 }));
    let W = 0, Hh = 0, last = performance.now(), raf = 0;
    const size = () => {
      const d = Math.min(2, window.devicePixelRatio || 1);
      W = cv.clientWidth; Hh = cv.clientHeight;
      cv.width = Math.max(1, W * d); cv.height = Math.max(1, Hh * d);
      ctx.setTransform(d, 0, 0, d, 0, 0);
    };
    const draw = (now) => {
      if (cv.clientWidth !== W || cv.clientHeight !== Hh) size();
      const dt = reduced ? 0 : Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!W || !Hh || window.scrollY > window.innerHeight * 1.3) return;
      const { mx, my, fall } = pointer.current, wide = W > 900;
      const R = Math.min(W * (wide ? 0.13 : 0.24), Hh * 0.2) * (1 + fall * 0.9);
      const cx = W * (wide ? 0.72 : 0.64) + mx * 18, cy = Hh * (wide ? 0.48 : 0.28) + my * 12 - fall * Hh * 0.08;
      ctx.clearRect(0, 0, W, Hh);
      const g = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 4.6);
      g.addColorStop(0, 'rgba(255,143,63,0.42)'); g.addColorStop(0.35, 'rgba(255,143,63,0.14)'); g.addColorStop(1, 'rgba(255,143,63,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, Hh);
      for (const p of P) {
        p.a += (dt * p.s * 1.1) / Math.pow(p.r, 1.5);
        p.r -= dt * 0.035 * p.r;
        if (p.r < 1.02) spawn(p, true);
      }
      const dots = (front) => {
        for (const p of P) {
          const s = Math.sin(p.a);
          if ((s >= 0) !== front) continue;
          ctx.globalAlpha = p.o * cl((3.1 - p.r) * 1.2);
          ctx.fillStyle = p.d ? '#B8480D' : '#FF8F3F';
          ctx.fillRect(cx + Math.cos(p.a) * p.r * R, cy + s * p.r * R * 0.3, p.z, p.z);
        }
      };
      dots(false);
      ctx.globalAlpha = 1; ctx.fillStyle = '#000';
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.2832); ctx.fill();
      for (const h of H) {
        h.a += dt * h.s;
        ctx.globalAlpha = h.o; ctx.fillStyle = '#FF8F3F';
        ctx.fillRect(cx + Math.cos(h.a) * R * h.r, cy + Math.sin(h.a) * R * h.r, 1.1, 1.1);
      }
      dots(true);
      ctx.globalAlpha = 1;
    };
    size();
    if (reduced) {
      const still = () => draw(performance.now());
      still();
      window.addEventListener('scroll', still, { passive: true });
      window.addEventListener('resize', still, { passive: true });
      return () => { window.removeEventListener('scroll', still); window.removeEventListener('resize', still); };
    }
    const loop = (now) => { raf = requestAnimationFrame(loop); draw(now); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [pointer, reduced]);
  return <canvas ref={ref} aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} />;
}
