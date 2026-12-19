import React from 'react';
import { UI, CAPTIONS, CITY_F, CITY_V, COL, CORN, DISK_F, DISK_V, DUST_F, DUST_V, EMBER, FOLD, GLOW_F, GLOW_V, HF, HR, KF, LENS_F, LENS_V, LF, LIFE, LR, MONS, NOTES, PULSE_F, PULSE_V, Q1, Q2, RELATED, SPARK_F, SPARK_V, STAIR, STX, TESS_F, TESS_V, THEMES, TKEYS, TLEN, TTL_T, T_F, WALL, WDN, WINDOWS, along, band, cl, fromT, lerp, sm, toLine, toT, tokens, Q3 } from './data';
import Window from './Window';
import { S } from './style';
import { REPO_URL } from '../data/site';

const IB_LINES = UI.install.map(c => ({ words: c.split(" ").map((w, k, a) => ({ chars: [...w].map(ch => ({ ch })), sp: k < a.length - 1 ? " " : "" })) }));

export default class MemoryHero extends React.Component {
  state = { copied: false, phone: false, open: -1, ibHov: false, ib2Hov: false };
  rootRef = React.createRef(); scrollRef = React.createRef(); hostRef = React.createRef(); viewRef = React.createRef(); camRef = React.createRef();
  heroRef = React.createRef(); searchRef = React.createRef(); inputRef = React.createRef(); countRef = React.createRef(); endRef = React.createRef();
  rwRef = React.createRef(); rwScanRef = React.createRef(); rwHudRef = React.createRef(); rwDateRef = React.createRef(); rwClockRef = React.createRef(); cueRef = React.createRef(); heroTextRef = React.createRef(); barRef = React.createRef();
  s2Ref = React.createRef(); s2TextRef = React.createRef(); s2CountRef = React.createRef(); modalRef = React.createRef();
  pullRef = React.createRef(); ibWrapRef = React.createRef(); ibRef = React.createRef(); ibCanvasRef = React.createRef(); ibCellRef = React.createRef();
  ib2Ref = React.createRef(); ib2CanvasRef = React.createRef(); ib2CellRef = React.createRef(); fallCueRef = React.createRef();
  componentDidMount() {
    this.alive = true;
    this.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.applyTheme(0);
    this.onKey = e => { if (e.key === "Escape" && this.state.open >= 0) this.closeModal(); };
    window.addEventListener("keydown", this.onKey);
    this.ibInit();
    import("three").then(T => { if (this.alive) this.init(T); }).catch(e => console.error("three failed", e));
  }
  phoneStart(H) {
    const el = this.heroTextRef.current, top = el ? el.offsetTop : H * 0.45, avail = Math.max(40, top - 64 - 12);
    const focal = (H / 2) / 0.4663, rs = Math.max(26, Math.min(94, avail * 0.46)), D = 470 * focal / rs, dy = H / 2 - (64 + avail / 2);
    return [[0, [0, -dy * 470 / rs, 6000 + D], [0, -dy * 470 / rs, 6000]], [0.07, [0, 200, 8600], [0, -300, 6000]]];
  }
  deskStart(H, W) {
    const root = this.heroTextRef.current, host = this.hostRef.current, focal = (H / 2) / 0.4663;
    let right = W * 0.55, top = H * 0.3, bot = H * 0.7;
    if (root && host) {
      const hb = host.getBoundingClientRect(), ty = this.heroTY || 0, rg = document.createRange(); let r0 = -1e9, t0 = 1e9, b0 = -1e9;
      const add = b => { if (b && b.width) { r0 = Math.max(r0, b.right); t0 = Math.min(t0, b.top); b0 = Math.max(b0, b.bottom); } };
      root.querySelectorAll("[data-pull]").forEach(el => { rg.selectNodeContents(el); add(rg.getBoundingClientRect()); });
      if (this.ibRef.current) add(this.ibRef.current.getBoundingClientRect());
      if (r0 > -1e9) { right = r0 - hb.left; top = t0 - hb.top - ty; bot = b0 - hb.top - ty; }
    }
    const x0 = right + 40, x1 = W - 36, rs = Math.max(40, Math.min((x1 - x0) / 3.8, H * 0.19, 150));
    const hx = Math.max(x0 + 1.6 * rs, (x0 + x1) / 2), hy = Math.max(70 + 1.8 * rs, Math.min(H - 40 - 1.8 * rs, (top + bot) / 2));
    const D = 470 * focal / rs, u = 470 / rs, lx = -(hx - W / 2) * u, ly = (hy - H / 2) * u;
    this.pullRank = false;
    return [[0, [lx, ly + 0.1 * D, 6000 + D], [lx, ly, 6000]], KF[1]];
  }
  componentDidUpdate(pp, ps) {
    if (ps && ps.phone !== this.state.phone && this.buildKF) this.buildKF(this.H, this.W);
    if (pp && pp.jump !== this.props.jump) this.jumpTo(this.props.jump);
    if (ps && ps.open !== this.state.open) { this.stopModal(); if (this.state.open >= 0) this.typeModal(); }
  }
  componentWillUnmount() {
    this.alive = false; cancelAnimationFrame(this.raf); cancelAnimationFrame(this.ibRaf); this.pullMO?.disconnect(); this.pullRO?.disconnect(); clearInterval(this.demoI); this.ro?.disconnect(); this.stopModal();
    window.removeEventListener("keydown", this.onKey); window.removeEventListener("wheel", this.onUser); window.removeEventListener("touchstart", this.onUser); window.removeEventListener("resize", this.onResize); window.removeEventListener("scroll", this.onScroll); window.removeEventListener("pointermove", this.onMove);
    if (this.renderer) { this.renderer.dispose(); this.renderer.domElement.remove(); }
    this.hud2?.remove();
    document.body.style.background = "";
  }
  jumpTo(j) {
    const R = { "06 recall": 0.4685, "08 private": 0.5946, "09 self-host": 0.6924, "10 company": 0.7902, "11 access": 0.888 }[j], el = this.scrollRef.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    window.scrollTo(0, top + (R || 0) * (el.offsetHeight - window.innerHeight)); this.onScroll?.(); this.snap = true;
  }
  applyTheme(tt) {
    let i = 0; while (i < TTL_T.length - 2 && tt > TTL_T[i + 1][0]) i++;
    const [p0, a] = TTL_T[i], [p1, b] = TTL_T[i + 1], f = a === b ? 0 : sm(p0, p1, tt), key = a + b + Math.round(f * 60);
    if (key === this.thKey) return; this.thKey = key;
    const A = THEMES[a].n, B = THEMES[b].n, mix = k => A[k].map((v, j) => v + (B[k][j] - v) * f);
    const css = c => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${+c[3].toFixed(3)})`;
    const root = this.rootRef.current;
    if (root) TKEYS.forEach(k => root.style.setProperty("--" + k, css(mix(k))));
    const bg = mix("bg"); document.body.style.background = css(bg);
    this.th = { bg, fg: mix("fg"), a3: mix("a3"), da: THEMES[a].da + (THEMES[b].da - THEMES[a].da) * f };
    this.themeDirty = true;
  }
  paint3D() {
    const T = this.T, th = this.th; if (!T || !th || !this.renderer) return; this.themeDirty = false;
    const s = c => [c[0] / 255, c[1] / 255, c[2] / 255], b = s(th.bg), f = s(th.fg), a = s(th.a3);
    this.clr.setRGB(b[0], b[1], b[2], T.SRGBColorSpace); this.renderer.setClearColor(this.clr, 1);
    this.inkMats.forEach(m => m.color.setRGB(f[0], f[1], f[2], T.SRGBColorSpace));
    this.accMats.forEach(m => m.color.setRGB(a[0], a[1], a[2], T.SRGBColorSpace));
    this.dustMat.uniforms.uCol.value.set(f[0], f[1], f[2]); this.dustMat.uniforms.uAcc.value.set(a[0], a[1], a[2]); this.dustMat.uniforms.uA.value = th.da;
    this.cityLineM.uniforms.uCol.value.set(f[0], f[1], f[2]);
  }
  init(T) {
    this.T = T;
    const host = this.hostRef.current; if (!host) return;
    const phone = window.innerWidth < 760; this.phone = phone;
    if (phone !== this.state.phone) this.setState({ phone });
    T.ColorManagement.enabled = false;
    const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.outputColorSpace = T.LinearSRGBColorSpace;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75)); renderer.setClearColor(0xF4F2EE, 1);
    renderer.domElement.style.cssText = "display:block;width:100%;height:100%";
    host.appendChild(renderer.domElement);
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(50, 1, 1, 26000), PR = renderer.getPixelRatio();
    this.clr = new T.Color(); this.inkMats = []; this.accMats = [];
    const lm = (list, base) => { const m = new T.LineBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }); m.userData.base = base || 0; list.push(m); return m; };
    const rng = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(11);
    const X = phone ? 300 : 560, Y = phone ? 430 : 340, GAP = 420, Z0 = 1200;
    const ZR = Z0 - 9 * GAP - 1100, cy = phone ? 40 : 0, Sz = ZR - 3200, SR = phone ? 420 : 700, sx = phone ? 0.62 : 1;
    const L = new T.Vector3(0, -1100, Sz - 3600), C = new T.Vector3(0, -1100, Sz - 7000), F = new T.Vector3(0, -1100, Sz - 10400), E = new T.Vector3(0, -900, F.z - 19500);
    Object.assign(this, { ZR, Sz, SR, L, C, F, E, sx });
    const Yf = F.y - 1300, Zh = F.z - 8200, Lw = phone ? 2600 : 2800, Df = 4400, Lc = 4400, Wc = phone ? 1300 : 2900, xs = phone ? 0.3 : 1;
    const Tc = new T.Vector3(0, Yf + 1250, Zh - 1500);
    this.W8 = { Yf, Zh, Lw, Tc };
    const v3 = (x, y, z) => new T.Vector3(x, y, z);
    this.rooms = phone ? { lap: Tc.clone().add(v3(0, 900, 500)), srv: Tc.clone().add(v3(0, 0, -1300)), desk: Tc.clone().add(v3(0, -900, 500)) } : { lap: Tc.clone().add(v3(-1300, -150, 600)), srv: Tc.clone().add(v3(0, 450, -1300)), desk: Tc.clone().add(v3(1300, -150, 600)) };
    this.Cc = Tc.clone().add(v3(0, 0, -3300));
    this.coSrc = new Set(["src", "eng", "leg", "sup"]);
    this.coL = phone
      ? { b1: { src: [0, 10], eng: [0, -100], leg: [0, -210], sup: [0, -320], des: [0, -430], ans: [0, -60], ana: [0, -290] }, b2: { src: [0, 10], eng: [0, -100], leg: [0, -210], sup: [0, -320], des: [0, -430], ans: [0, -60], ana: [0, -290] }, sc: { src: 1, eng: 1, leg: 1, sup: 1 } }
      : { b1: { src: [-250, 200], eng: [150, 260], leg: [230, -130], sup: [560, -60], des: [520, 220], ans: [275, 120], ana: [275, 330] }, b2: { src: [-40, -170], eng: [170, -170], leg: [380, -170], sup: [590, -170], des: [520, 220], ans: [275, 120], ana: [275, 330] }, sc: { src: 0.68, eng: 0.68, leg: 0.68, sup: 0.68 } };
    this.Ac = Tc.clone().add(v3(0, 0, -6100));
    this.acL = phone
      ? { ace: [-30, 120], acl: [-30, 10], acs: [-30, -100], acd: [-30, -210], gate: { ace: [165, 120], acl: [165, 10], acs: [165, -100], acd: [165, -210] }, adm: [-30, 245], anaFrom: [-165, -330], sc: 0.8 }
      : { ace: [-100, 90], acl: [135, 90], acs: [370, 90], acd: [605, 90], gate: { ace: [-100, 215], acl: [135, 215], acs: [370, 215], acd: [605, 215] }, adm: [-250, 315], anaFrom: [-250, 270], sc: 0.9 };
    const H2w = phone ? 616 : 248;
    this.nowP = phone ? v3(C.x, C.y - H2w - 190, C.z + 300) : v3(C.x + 230, C.y - H2w - 200, C.z + 320);
    this.dock = phone ? v3(C.x, this.nowP.y - 330, C.z + 330) : v3(this.nowP.x + 20, this.nowP.y + 200, C.z + 340);
    const ND = phone ? 14000 : 34000, NR = phone ? 3000 : 7000, NT = ND + NR;
    const aR = new Float32Array(NT), aA = new Float32Array(NT), aY = new Float32Array(NT), aS = new Float32Array(NT), aK = new Float32Array(NT);
    for (let i = 0; i < NT; i++) { const ring = Math.random() < NR / NT, r = ring ? 580 + Math.pow(Math.random(), 1.6) * 170 : 560 + Math.pow(Math.random(), 1.8) * 1300; aR[i] = r; aA[i] = Math.random() * Math.PI * 2; aY[i] = (Math.random() - 0.5) * (ring ? 10 : 26 * (r / 1200)); aS[i] = (ring ? 1.4 : 1.1) + Math.random() * 1.6; aK[i] = ring ? 1 : 0; }
    const dg = new T.BufferGeometry(); this.dg = dg; this.NT = NT;
    dg.setAttribute("position", new T.BufferAttribute(new Float32Array(NT * 3), 3));
    [["aR", aR], ["aA", aA], ["aY", aY], ["aS", aS], ["aK", aK]].forEach(([n, a]) => dg.setAttribute(n, new T.BufferAttribute(a, 1)));
    dg.boundingSphere = new T.Sphere(new T.Vector3(), 2200);
    const sphG = new T.SphereGeometry(470, 64, 48), glowG = new T.PlaneGeometry(4200, 4200);
    const mkHole = (pos, mode) => {
      const blending = mode ? T.AdditiveBlending : T.NormalBlending;
      const B = new T.Group(); B.position.copy(pos); B.rotation.x = 0.14; scene.add(B);
      const mat = new T.ShaderMaterial({ vertexShader: DISK_V, fragmentShader: DISK_F, transparent: true, depthWrite: false, blending, uniforms: { uTime: { value: 0 }, uPixel: { value: PR }, uFade: { value: 1 }, uMode: { value: mode }, uSide: { value: 1 }, uBoost: { value: 1 } } });
      const disk = new T.Points(dg, mat); disk.renderOrder = 2; disk.frustumCulled = false; B.add(disk);
      const matF = mat.clone(); matF.uniforms.uSide.value = -1; matF.uniforms.uBoost.value = 1.6; const diskF = new T.Points(dg, matF); diskF.renderOrder = 2; diskF.frustumCulled = false; B.add(diskF);
      const sph = new T.Mesh(sphG, new T.MeshBasicMaterial({ color: 0x000000, side: T.DoubleSide })); sph.renderOrder = 1; B.add(sph);
      const gm = new T.ShaderMaterial({ vertexShader: GLOW_V, fragmentShader: GLOW_F, transparent: true, depthWrite: false, blending, uniforms: { uFade: { value: 1 }, uMode: { value: mode } } });
      const glow = new T.Mesh(glowG, gm); glow.renderOrder = 0; glow.position.copy(pos); scene.add(glow);
      return { B, mat, matF, diskF, gm, glow };
    };
    this.h0 = mkHole(new T.Vector3(0, 0, 6000), 0); this.h1 = mkHole(E, 1);
    [this.h0, this.h1].forEach(h => { h.B.traverse(o => o.layers.set(1)); h.glow.layers.set(0); h.diskF.layers.set(0); });
    camera.layers.enable(1);
    this.rt = new T.WebGLRenderTarget(2, 2, { samples: 4 });
    this.lensM = new T.ShaderMaterial({ vertexShader: LENS_V, fragmentShader: LENS_F, depthTest: false, depthWrite: false, uniforms: { tScene: { value: this.rt.texture }, uRes: { value: new T.Vector2(2, 2) }, uL0: { value: new T.Vector4() }, uL1: { value: new T.Vector4() } } });
    this.lensScene = new T.Scene(); const lq = new T.Mesh(new T.PlaneGeometry(2, 2), this.lensM); lq.frustumCulled = false; this.lensScene.add(lq);
    this.lensCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const NDu = phone ? 5000 : 11800, dp = new Float32Array(NDu * 3), ds = new Float32Array(NDu), dsd = new Float32Array(NDu);
    for (let i = 0; i < NDu; i++) { dp[i * 3] = (Math.random() - 0.5) * 3600; dp[i * 3 + 1] = (Math.random() - 0.5) * 3200 - 300; dp[i * 3 + 2] = 6500 - Math.random() * 48500; ds[i] = 0.8 + Math.random() * 1.8; dsd[i] = Math.random(); }
    const dug = new T.BufferGeometry(); this.dug = dug; this.NDu = NDu; dug.setAttribute("position", new T.BufferAttribute(dp, 3)); dug.setAttribute("aS", new T.BufferAttribute(ds, 1)); dug.setAttribute("aSeed", new T.BufferAttribute(dsd, 1));
    this.dustMat = new T.ShaderMaterial({ vertexShader: DUST_V, fragmentShader: DUST_F, transparent: true, depthWrite: false, uniforms: { uTime: { value: 0 }, uPixel: { value: PR }, uCol: { value: new T.Vector3(0.05, 0.05, 0.05) }, uAcc: { value: new T.Vector3(1, 0.56, 0.25) }, uA: { value: 0.3 } } });
    const dust = new T.Points(dug, this.dustMat); dust.frustumCulled = false; scene.add(dust);
    const NS = phone ? 500 : 1100, sp = new Float32Array(NS * 6), sc = new Float32Array(NS * 6);
    for (let i = 0; i < NS; i++) { const a = Math.random() * 6.28, r = 260 + Math.random() * 1400, x = Math.cos(a) * r, y = Math.sin(a) * r * 0.7, z = 1600 + Math.random() * 3800, len = 120 + Math.random() * 380, e = Math.random() < 0.25; sp.set([x, y, z, x, y, z - len], i * 6); const c = e ? [0.94, 0.484, 0.172] : [0.112, 0.106, 0.1]; sc.set([...c, ...c], i * 6); }
    const sg = new T.BufferGeometry(); sg.setAttribute("position", new T.BufferAttribute(sp, 3)); sg.setAttribute("color", new T.BufferAttribute(sc, 3));
    this.streakMat = new T.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, depthWrite: false });
    scene.add(new T.LineSegments(sg, this.streakMat));
    const corr = new T.Group(); scene.add(corr); this.corrMats = [];
    const edge = lm(this.inkMats, 0.2); this.corrMats.push(edge);
    [[-X, -Y], [X, -Y], [-X, Y], [X, Y]].forEach(([x, y]) => corr.add(new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(x, y, Z0 + 400), new T.Vector3(x, y, Z0 - 10 * GAP)]), edge)));
    for (let s = 0; s <= 10; s++) { const z = Z0 + GAP / 2 - s * GAP, hot = s % 3 === 0, m = hot ? lm(this.accMats, 0.5) : lm(this.inkMats, 0.1); this.corrMats.push(m); corr.add(new T.LineLoop(new T.BufferGeometry().setFromPoints([new T.Vector3(-X, -Y, z), new T.Vector3(X, -Y, z), new T.Vector3(X, Y, z), new T.Vector3(-X, Y, z)]), m)); }
    const lat = [], LX = phone ? 900 : 1500, LY = phone ? 1300 : 900, ST = 300;
    for (let x = -LX; x <= LX; x += ST) for (let y = -LY; y <= LY; y += ST) lat.push(x, y, ZR + 700, x, y, ZR - 2600);
    for (let z = ZR + 600; z >= ZR - 2600; z -= 400) for (let y = -LY; y <= LY; y += ST) lat.push(-LX, y, z, LX, y, z);
    const lg = new T.BufferGeometry(); lg.setAttribute("position", new T.BufferAttribute(new Float32Array(lat), 3));
    this.latMat = lm(this.inkMats); scene.add(new T.LineSegments(lg, this.latMat));
    const hp = []; for (let t = -0.4; t <= 6.6; t += 0.05) { const a = t * 0.9; hp.push(new T.Vector3(Math.sin(a) * (SR + 40), 600 - t * 220 - 160, Sz + Math.cos(a) * (SR + 40))); }
    this.helixMat = lm(this.accMats); scene.add(new T.Line(new T.BufferGeometry().setFromPoints(hp), this.helixMat));
    const LZ = [L.z, L.z - 620], LYA = [L.y + 330, L.y + 640], LSAG = [110, 90], LX0 = [-2300 * sx, -2100 * sx], LX1 = [2500 * sx, 2700 * sx];
    const lineY = (j, x) => { const c = (LX0[j] + LX1[j]) / 2, h = (LX1[j] - LX0[j]) / 2, u = (x - c) / h; return LYA[j] - LSAG[j] * (1 - u * u); };
    this.lifeMats = [0, 1].map(j => { const m = lm(this.inkMats), pts = []; for (let x = LX0[j]; x <= LX1[j]; x += 40) pts.push(new T.Vector3(L.x + x, lineY(j, x), LZ[j])); scene.add(new T.Line(new T.BufferGeometry().setFromPoints(pts), m)); return m; });
    this.fileMat = lm(this.inkMats); scene.add(new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(F.x, F.y + 1100, F.z - 120), new T.Vector3(F.x, F.y - 1100, F.z - 120)]), this.fileMat));

    const city = new T.Group(); city.position.set(0, Yf, Zh); scene.add(city);
    const wallP = new T.Group(); city.add(wallP);
    const ceilP = new T.Group(); ceilP.position.set(0, 0, -Lw); wallP.add(ceilP);
    this.fold = { city, wallP, ceilP };
    const mkCity = col => new T.ShaderMaterial({ vertexShader: CITY_V, fragmentShader: CITY_F, transparent: true, depthWrite: false, side: T.DoubleSide, uniforms: { uCr: { value: 0 }, uA: { value: 0 }, uCol: { value: new T.Vector3(...col) }, uAcc: { value: new T.Vector3(1, 0.56, 0.25) } } });
    this.cityFillM = mkCity([0.043, 0.047, 0.059]); this.cityLineM = mkCity([0.9, 0.92, 0.94]);
    const citySeg = (len, sgn, skip) => {
      const fp = [], fo = [], fc = [], lp = [], lo = [], lc = [];
      const PX = phone ? 330 : 520, PZ = phone ? 330 : 360, cw = phone ? 280 : 420, chh = phone ? 190 : 250, NX = Math.floor(Wc / PX);
      for (let ix = -NX; ix <= NX; ix++) for (let d = 260; d <= len - 160; d += PZ) {
        const x = ix * PX + (rng() - 0.5) * 50, dd = d + (rng() - 0.5) * 40, z = sgn * dd;
        if (skip.some(s => Math.abs(s.x - x) < cw * 1.05 && Math.abs(s.d - dd) < chh * 1.35)) continue;
        const a = rng() * 6.283, off = [Math.cos(a) * (0.4 + rng()) * 1000, -(700 + rng() * 2300), Math.sin(a) * (0.4 + rng()) * 900];
        const x0 = x - cw / 2, x1 = x + cw / 2, z0 = z - chh / 2, z1 = z + chh / 2;
        [[x0, z0], [x1, z0], [x1, z1], [x0, z0], [x1, z1], [x0, z1]].forEach(([px, pz]) => { fp.push(px, 0, pz); fo.push(...off); fc.push(0); });
        const seg = (ax, az, bx, bz, c) => { lp.push(ax, 0, az, bx, 0, bz); lo.push(...off, ...off); lc.push(c, c); };
        seg(x0, z0, x1, z0, 0); seg(x1, z0, x1, z1, 0); seg(x1, z1, x0, z1, 0); seg(x0, z1, x0, z0, 0);
        seg(x0, z0 + 34, x1, z0 + 34, 0);
        const hot = rng() < 0.16 ? Math.floor(rng() * 3) : -1;
        for (let r = 0; r < 3; r++) seg(x0 + 22, z0 + 66 + r * 42, x0 + 22 + (0.3 + rng() * 0.55) * (cw - 44), z0 + 66 + r * 42, r === hot ? 1 : 0);
      }
      const geo = (p, o, c) => { const g = new T.BufferGeometry(); g.setAttribute("position", new T.BufferAttribute(new Float32Array(p), 3)); g.setAttribute("aOff", new T.BufferAttribute(new Float32Array(o), 3)); g.setAttribute("aC", new T.BufferAttribute(new Float32Array(c), 1)); return g; };
      return { fill: geo(fp, fo, fc), line: geo(lp, lo, lc) };
    };
    [["f", city, 1, Df], ["w", wallP, -1, Lw], ["c", ceilP, -1, Lc]].forEach(([s, par, sgn, len]) => {
      const g = citySeg(len, sgn, FOLD.filter(f => f.seg === s).map(f => (phone && f.px !== undefined ? { x: f.px, d: f.pd } : { x: f.x * xs, d: f.d })));
      const fm = new T.Mesh(g.fill, this.cityFillM); fm.frustumCulled = false; fm.renderOrder = 0; par.add(fm);
      const lmh = new T.LineSegments(g.line, this.cityLineM); lmh.frustumCulled = false; lmh.renderOrder = 1; par.add(lmh);
    });
    const NSp = 420, spR = new Float32Array(NSp * 3), spD = new Float32Array(NSp * 3);
    for (let i = 0; i < NSp; i++) { spR.set([rng(), rng(), rng()], i * 3); const a = rng() * 6.283, b = rng() - 0.5; spD.set([Math.cos(a) * 0.8, b * 0.9, Math.sin(a) * 0.8 + 0.4], i * 3); }
    const spg = new T.BufferGeometry(); spg.setAttribute("position", new T.BufferAttribute(new Float32Array(NSp * 3), 3)); spg.setAttribute("aR", new T.BufferAttribute(spR, 3)); spg.setAttribute("aDir", new T.BufferAttribute(spD, 3));
    this.sparkM = new T.ShaderMaterial({ vertexShader: SPARK_V, fragmentShader: SPARK_F, transparent: true, depthWrite: false, uniforms: { uO: { value: new T.Vector3() }, uAx: { value: new T.Vector3(1, 0, 0) }, uAy: { value: new T.Vector3(0, 1, 0) }, uW: { value: 400 }, uH: { value: 40 }, uT: { value: 0 }, uPixel: { value: PR } } });
    this.spark = new T.Points(spg, this.sparkM); this.spark.frustumCulled = false; this.spark.visible = false; scene.add(this.spark);

    const tessMat = () => new T.ShaderMaterial({ vertexShader: TESS_V, fragmentShader: TESS_F, transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: { uCol: { value: new T.Vector3(1, 0.56, 0.25) }, uA: { value: 0 } } });
    const lineGeo = (P, B) => { const g = new T.BufferGeometry(); g.setAttribute("position", new T.BufferAttribute(new Float32Array(P), 3)); g.setAttribute("aB", new T.BufferAttribute(new Float32Array(B), 1)); return g; };
    const addLines = (P, B, m) => { const ls = new T.LineSegments(lineGeo(P, B), m); ls.frustumCulled = false; scene.add(ls); return ls; };
    const tP = [], tB = [], push = (a, b, br) => { tP.push(...a, ...b); tB.push(br, br); };
    const SPx = 400, SPy = 400, NXs = phone ? 4 : 9, NYs = phone ? 8 : 6;
    for (let ix = -NXs; ix <= NXs; ix++) for (let iy = -NYs; iy <= NYs; iy++) { const x = Tc.x + ix * SPx, y = Tc.y + iy * SPy, br = ix % 3 === 0 && iy % 3 === 0 ? 0.8 : 0.16 + rng() * 0.24; push([x, y, Tc.z + 7000], [x, y, Tc.z - 9500], br); }
    for (let k = 0; k < 6; k++) { const z = Tc.z - 900 - k * 1700; for (let iy = -NYs; iy <= NYs; iy++) push([Tc.x - NXs * SPx, Tc.y + iy * SPy, z], [Tc.x + NXs * SPx, Tc.y + iy * SPy, z], 0.14); for (let ix = -NXs; ix <= NXs; ix++) push([Tc.x + ix * SPx, Tc.y - NYs * SPy, z], [Tc.x + ix * SPx, Tc.y + NYs * SPy, z], 0.14); }
    this.tessM = tessMat(); this.tessL = addLines(tP, tB, this.tessM);
    const rect = (P, B, cx, cy2, cz, w, h, br) => { const a = [cx - w / 2, cy2 - h / 2, cz], b = [cx + w / 2, cy2 - h / 2, cz], c = [cx + w / 2, cy2 + h / 2, cz], d = [cx - w / 2, cy2 + h / 2, cz]; [[a, b], [b, c], [c, d], [d, a]].forEach(([u, v]) => { P.push(...u, ...v); B.push(br, br); }); };
    const deck = (P, B, c, w, h, br) => { rect(P, B, c.x, c.y, c.z - 30, w + 150, h + 150, br); for (let i = 1; i <= 6; i++) rect(P, B, c.x + i * 16, c.y + i * 16, c.z - i * 90, w, h, br * 0.75 * Math.pow(0.8, i)); };
    const RS = phone ? { lap: [300, 170], srv: [300, 140], desk: [320, 240] } : { lap: [420, 150], srv: [420, 130], desk: [460, 220] };
    this.roomMs = []; this.roomLs = [];
    ["lap", "srv", "desk"].forEach(id => { const P = [], B = []; deck(P, B, this.rooms[id], ...RS[id], 1); const m = tessMat(); this.roomMs.push(m); this.roomLs.push(addLines(P, B, m)); });
    const cP = [], cB = [];
    ["lap", "srv", "desk"].forEach(id => { const c = this.rooms[id]; for (let j = 0; j <= 3; j++) for (const dy of [-1, 0, 1]) { if (!j && !dy) continue; deck(cP, cB, { x: c.x, y: c.y + dy * (phone ? 2700 : 1500), z: c.z - j * 2600 }, ...RS[id], 0.34 * Math.pow(0.62, j)); } });
    this.copyM = tessMat(); this.copyL = addLines(cP, cB, this.copyM);
    const NP = phone ? 220 : 480, pa = new Float32Array(NP * 3), psd = new Float32Array(NP), psz = new Float32Array(NP);
    for (let i = 0; i < NP; i++) { const ix = Math.round((rng() * 2 - 1) * NXs), iy = Math.round((rng() * 2 - 1) * NYs); pa.set([Tc.x + ix * SPx, Tc.y + iy * SPy, rng() * 16500], i * 3); psd[i] = 250 + rng() * 900; psz[i] = 2 + rng() * 3.5; }
    const pg = new T.BufferGeometry(); pg.setAttribute("position", new T.BufferAttribute(pa, 3)); pg.setAttribute("aSpd", new T.BufferAttribute(psd, 1)); pg.setAttribute("aS", new T.BufferAttribute(psz, 1));
    this.pulseM = new T.ShaderMaterial({ vertexShader: PULSE_V, fragmentShader: PULSE_F, transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: { uTime: { value: 0 }, uZ0: { value: Tc.z - 9500 }, uLen: { value: 16500 }, uA: { value: 0 }, uPixel: { value: PR } } });
    this.pulses = new T.Points(pg, this.pulseM); this.pulses.frustumCulled = false; scene.add(this.pulses);
    this.acGates = [0, 1, 2, 3].map(() => { const pts = []; for (let a = 0; a < 72; a++) pts.push(new T.Vector3(Math.cos(a / 72 * 6.2832), Math.sin(a / 72 * 6.2832), 0)); const l = new T.LineLoop(new T.BufferGeometry().setFromPoints(pts), lm(this.accMats)); l.frustumCulled = false; l.visible = false; scene.add(l); return l; });
    this.coDots = [0, 1, 2, 3, 4].map(() => { const m = new T.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }); this.accMats.push(m); const dm = new T.Mesh(new T.SphereGeometry(14, 14, 10), m); dm.frustumCulled = false; dm.visible = false; scene.add(dm); return dm; });
    this.coRings = [0, 1, 2, 3].map(() => { const pts = []; for (let a = 0; a < 72; a++) pts.push(new T.Vector3(Math.cos(a / 72 * 6.2832), Math.sin(a / 72 * 6.2832), 0)); const l = new T.LineLoop(new T.BufferGeometry().setFromPoints(pts), lm(this.accMats)); l.frustumCulled = false; l.visible = false; scene.add(l); return l; });
    const R0 = this.rooms, up = phone ? 150 : 190;
    const pA = R0.lap.clone().add(v3(0, up, 40)), pB = R0.srv.clone().add(v3(0, up, 40)), pD = R0.desk.clone().add(v3(0, up + 20, 40));
    this.path1 = [pA, v3(pA.x, pB.y, pB.z), pB]; this.path2 = [pB, v3(pD.x, pB.y, pB.z), pD];
    const routeM = lm(this.accMats); this.routeM = routeM;
    const route = new T.Line(new T.BufferGeometry().setFromPoints([...this.path1, ...this.path2.slice(1)]), routeM); route.frustumCulled = false; scene.add(route);
    this.trailG = new T.BufferGeometry(); this.trailG.setAttribute("position", new T.BufferAttribute(new Float32Array(10 * 3), 3));
    this.trailM = lm(this.accMats); const trail = new T.Line(this.trailG, this.trailM); trail.frustumCulled = false; scene.add(trail);

    this.buildKF = (H, Wd) => {
      const hold = 2.1445 * H / 2 * (phone ? 1.05 : 1), k = 0.4663, asp = (Wd || window.innerWidth) / H, topMax = 1 - 160 / H;
      const k0 = phone ? this.phoneStart(H) : this.deskStart(H, Wd || window.innerWidth);
      this.KF = [...k0, ...KF.slice(2), [0.58, [0, cy, ZR + hold], [0, cy, ZR]], [0.8, [0, cy, ZR + hold * 0.86], [0, cy, ZR]], [1, [0, cy, ZR + hold * 0.86], [0, cy, ZR]]];
      const st = [];
      for (let k = 0; k < 7; k++) { const a = k * 0.9, y = 600 - k * 220; st.push([0.465 + k * 0.019, [-Math.sin(a) * 160, y + 30, Sz - Math.cos(a) * 160], [Math.sin(a) * SR, y, Sz + Math.cos(a) * SR]]); }
      const ld = Math.max(hold * (phone ? 1.2 : 1.35), 1.05 * (730 - k * topMax * 620) / (k * (0.45 + topMax))), ly = Math.max(-40, 650 - k * topMax * (ld + 620)), lz = L.z + ld;
      const cd = 1.03 * Math.max((695 + topMax * k * 80) / ((0.6 + topMax) * k), 110 + 705 / (0.88 * k * asp)), cyl = 415 - topMax * k * (cd - 80), cyu = 0.6 * k * cd - 280, cyc = cyl + Math.max(0, cyu - cyl) * 0.35, tr = Math.max(0, Math.min(250, k * (cd - 110) * asp * 0.88 - 705));
      const cz = C.z + (phone ? hold * 1.3 : cd);
      const cal = phone ? [[0.73, [0, C.y + 560, cz], [0, C.y + 520, C.z]], [HR, [0, C.y - 560, cz], [0, C.y - 600, C.z]]] : [[0.73, [C.x - tr, C.y + cyc + 80, cz], [C.x - tr, C.y + cyc, C.z]], [HR, [C.x + tr, C.y + cyc + 80, cz], [C.x + tr, C.y + cyc, C.z]]];
      this.KF2 = [
        [0.4, [0, cy, ZR + hold * 0.86], [0, cy, ZR]],
        [0.445, [0, 1500, Sz + 2200], [0, 300, Sz]],
        ...st,
        [0.612, [L.x - 1150 * sx, L.y + ly + 80, lz], [L.x - 1150 * sx, L.y + ly, L.z]],
        [0.7, [L.x + 1500 * sx, L.y + ly + 80, lz], [L.x + 1500 * sx, L.y + ly, L.z]],
        ...cal,
        [0.832, [0, F.y + 520, F.z + hold * 1.5], [0, F.y + 450, F.z]],
        [0.858, [0, F.y + 20, F.z + hold * 1.2], [0, F.y, F.z]],
        [HF, [0, F.y - 560, F.z + hold * 1.5], [0, F.y - 500, F.z]],
        [0.935, [0, E.y + 350, E.z + 3400], [0, E.y - 450, E.z]],
        [1, [0, E.y + 300, E.z + 2900], [0, E.y - 450, E.z]],
      ];
      const nw = this.nowP, rl = phone ? [[nw.x, nw.y - 60, nw.z + hold * 1.45], [nw.x, nw.y - 100, nw.z]] : [[nw.x - 300, nw.y + 150, nw.z + hold * 1.3], [nw.x - 300, nw.y + 90, nw.z]];
      const RK = [[0.3, ...rl], [0.62, ...rl], [0.95, [rl[0][0], rl[0][1] - 20, rl[0][2] - (phone ? 120 : 200)], rl[1]]];
      const fy = Yf, fz = Zh, sd = phone ? 2.3 : 1.75, R = this.rooms;
      const cu = (c, dx, dy, kk) => [[c.x + dx, c.y + dy + 40, c.z + hold * kk], [c.x + dx, c.y + dy, c.z]];
      const wideT = phone ? [[Tc.x, Tc.y, Tc.z + 5200], [Tc.x, Tc.y, Tc.z - 300]] : [[Tc.x, Tc.y + 150, Tc.z + 4300], [Tc.x, Tc.y, Tc.z - 300]];
      const ox = phone ? 0 : -260, oy = phone ? 130 : -110, sy = phone ? 1414 : 1105, ry = 1350 + oy;
      const W2 = Wd || window.innerWidth, up9 = phone ? 150 : 200;
      const frame = (c, cw, kk) => {
        const k2 = phone ? kk : Math.max(kk, cw / (0.42 * W2)), cpx = cw / k2;
        const cxs = phone ? W2 / 2 : Math.min(W2 - 28 - cpx / 2, W2 / 2 + 0.22 * W2);
        const cys = phone ? Math.max(H * 0.62, 360 + up9 / k2) : Math.max(H * 0.42, 112 + up9 / k2);
        const fx = -(cxs - W2 / 2) * k2, fyo = (cys - H / 2) * k2;
        return [[c.x + fx, c.y + fyo + 40, c.z + hold * k2], [c.x + fx, c.y + fyo, c.z]];
      };
      const FK = [
        [0.05, [0, fy + 650, fz + 4300], [0, fy + 150, fz - 2600]],
        [0.11, [0, fy + 760, fz + 4200], [0, fy + 1500, fz - 600]],
        [0.17, [0, fy + 950, fz + 4050], [0, fy + 2700, fz + 1500]],
        [0.22, [0, fy + 1250, fz + 3900], [0, fy + 1350, fz]],
        [0.26, [0, fy + sy + 30, fz + hold * sd], [0, fy + sy, fz]],
        [0.285, [0, fy + sy + 30, fz + hold * sd * 0.96], [0, fy + sy, fz]],
        [0.32, [ox, fy + ry + 30, fz + hold * (phone ? 1.5 : 1.3)], [ox, fy + ry, fz]],
        [0.39, [ox, fy + ry + 20, fz + hold * (phone ? 1.3 : 1.12)], [ox, fy + ry, fz]],
        [0.44, [ox, fy + ry + 10, fz + hold * (phone ? 1.6 : 1.4)], [ox, fy + ry, fz - 300]],
        [0.53, ...wideT],
        [0.6, ...frame(R.lap, phone ? 300 : 420, 1.2)],
        [0.645, ...frame(R.lap, phone ? 300 : 420, 1.15)],
        [0.73, ...frame(R.srv, phone ? 300 : 420, 1.25)],
        [0.775, ...frame(R.srv, phone ? 300 : 420, 1.2)],
        [0.835, ...frame(R.desk, phone ? 320 : 460, 1.2)],
        [0.94, ...frame(R.desk, phone ? 320 : 460, 1.1)],
        [1, ...(phone ? [[Tc.x, Tc.y, Tc.z + 4600], [Tc.x, Tc.y, Tc.z - 600]] : [[Tc.x + 200, Tc.y + 120, Tc.z + 3800], [Tc.x + 300, Tc.y, Tc.z - 600]])],
      ];
      const Cc = this.Cc, d10 = phone ? hold * 1.3 : hold * Math.max(1, 1500 / (Wd || window.innerWidth), 950 / H), po = phone ? 90 : 0, ck = (kk, dd) => [kk, [Cc.x, Cc.y + po + 20, Cc.z + dd], [Cc.x, Cc.y + po, Cc.z]];
      const d11 = phone ? hold * 1.25 : hold * Math.max(1, 1200 / (Wd || window.innerWidth)), Ac = this.Ac, ac3 = (kk, cy, dd) => [kk, [Ac.x, Ac.y + cy + 20, Ac.z + dd], [Ac.x, Ac.y + cy, Ac.z]], cyA = phone ? 70 : 150;
      const FK2 = [...FK.map(r => [r[0] * 0.5, r[1], r[2]]), ck(0.54, d10 * 1.18), ck(0.58, d10), ck(0.66, d10 * 0.96), ck(0.7, d10), ck(0.73, d10 * 0.94), ac3(0.78, cyA, d11 * 1.15), ac3(0.84, cyA, d11), ac3(0.97, cyA, d11 * 0.94), ac3(1, cyA, d11 * 1.1)];
      const K = [];
      this.KF2.forEach(kf => {
        K.push([toT(kf[0]), kf[1], kf[2]]);
        if (kf[0] === HR) RK.forEach(r => K.push([HR + r[0] * LR, r[1], r[2]]));
        if (kf[0] === HF) FK2.forEach(r => K.push([T_F + r[0] * LF, r[1], r[2]]));
      });
      this.K2 = K;
    };
    this.buildKF(host.clientHeight || window.innerHeight, host.clientWidth || window.innerWidth);
    const REL_P = phone ? [[-200, 520], [210, 560], [-230, -480], [220, -520], [0, 900], [0, -900], [0, 1250]] : [[-760, 300], [760, 320], [-800, -260], [780, -280], [0, 520], [0, -520], [-1240, 0]];
    const DEC_P = phone ? [[-220, 1300], [230, 1380], [-230, -1300], [220, -1380], [0, 1750]] : [[645, 922], [-645, 922], [-645, -922], [645, -922], [1525, 0]];
    this.objs = WINDOWS.map(w => {
      const o = new T.Object3D(), k = w.k;
      if (w.kind === "corr") {
        const z = Z0 - w.s * GAP;
        if (w.wall === 0) { o.position.set(-X, 0, z); o.rotation.y = Math.PI / 2; }
        if (w.wall === 1) { o.position.set(X, 0, z); o.rotation.y = -Math.PI / 2; }
        if (w.wall === 2) { o.position.set(0, -Y, z); o.rotation.x = -Math.PI / 2; }
        if (w.wall === 3) { o.position.set(0, Y, z); o.rotation.x = Math.PI / 2; }
        corr.add(o);
      } else if (w.kind === "center") { o.position.set(0, cy, ZR); scene.add(o); }
      else if (w.kind === "slice") { o.position.set(k * 30, cy - k * 22, ZR - k * 150); scene.add(o); }
      else if (w.kind === "rel" || w.kind === "dec") { const [x, y] = (w.kind === "rel" ? REL_P : DEC_P)[k]; o.position.set(x, y, ZR - (w.kind === "rel" ? 280 : 1300)); o.rotation.y = -x / 2600; o.rotation.x = y / 2600; scene.add(o); }
      else if (w.kind === "stair") { const a = k * 0.9; o.position.set(Math.sin(a) * SR, 600 - k * 220, Sz + Math.cos(a) * SR); o.lookAt(0, o.position.y, Sz); scene.add(o); }
      else if (w.kind === "stx") { const a = 1.8, y = 160 + STX[k].dy; o.position.set(Math.sin(a) * SR, y, Sz + Math.cos(a) * SR); o.lookAt(0, y, Sz); scene.add(o); }
      else if (w.kind === "life") { const it = LIFE[k], j = it.line, x = it.x * sx, pv = new T.Object3D(); pv.position.set(L.x + x, lineY(j, x), LZ[j] + ((k % 3) - 1) * 30); scene.add(pv); pv.add(o); o.userData.pv = pv; }
      else if (w.kind === "wall") { o.position.copy(C); scene.add(o); }
      else if (w.kind === "note") { o.position.set(C.x + (k - 2) * 280, C.y + 300, C.z + 80); scene.add(o); }
      else if (w.kind === "file") { o.position.copy(F); scene.add(o); }
      else if (w.kind === "col") { const side = k % 2 ? 1 : -1; if (phone) o.position.set(0, F.y + 950 - k * 420 + (k >= 2 ? -380 : 0), F.z - 200); else { o.position.set(side * 470, F.y + [640, 340, -300, -600, -900][k], F.z - 140); o.rotation.y = -side * 0.14; } scene.add(o); }
      else if (w.kind === "now") { o.position.copy(this.nowP); scene.add(o); }
      else if (w.kind === "fold" || w.kind === "priv") {
        const par = w.seg === "f" ? city : w.seg === "w" ? wallP : ceilP, sgn = w.seg === "f" ? 1 : -1, a = (k * 2.399 + 0.7) % 6.283;
        o.userData.base = phone && w.fpx !== undefined ? new T.Vector3(w.fpx, 0, sgn * w.fpd) : new T.Vector3(w.fx * xs, 0, sgn * w.fd); o.userData.cd = new T.Vector3(Math.cos(a) * 0.55, -(0.75 + (k % 3) * 0.35), Math.sin(a) * 0.45);
        o.position.copy(o.userData.base); o.rotation.x = -Math.PI / 2; par.add(o);
      }
      else if (w.kind === "tess") { o.position.copy(this.rooms[w.id]); scene.add(o); }
      else if (w.kind === "pill") { o.position.copy(this.path1[0]); scene.add(o); }
      else if (w.kind === "co") { o.position.set(this.Cc.x, this.Cc.y, this.Cc.z); scene.add(o); }
      else if (w.kind === "ac") { o.position.set(this.Ac.x, this.Ac.y, this.Ac.z); scene.add(o); }
      return o;
    });
    const mkLine = () => { const g = new T.BufferGeometry(); g.setAttribute("position", new T.BufferAttribute(new Float32Array(6), 3)); const m = lm(this.accMats); const l = new T.Line(g, m); l.frustumCulled = false; scene.add(l); return { g, m, p: 0, target: -1 }; };
    this.sThreads = Array.from({ length: 18 }, mkLine);
    this.rThreads = RELATED.map(mkLine); this.stThreads = STAIR.map(mkLine); this.nThreads = NOTES.map(mkLine); this.cThreads = COL.map(mkLine);
    this.fThreads = [0, 1, 2].map(mkLine); this.rcThread = mkLine(); this.coThreads = Array.from({ length: 12 }, mkLine);
    const ix = (kind, k) => WINDOWS.findIndex(w => w.kind === kind && (k === undefined || w.k === k));
    this.ix = { center: ix("center"), rel: RELATED.map((_, k) => ix("rel", k)), fix: ix("stair", 2), stair: STAIR.map((_, k) => ix("stair", k)), life: LIFE.map((_, k) => ix("life", k)), wall: ix("wall"), note: NOTES.map((_, k) => ix("note", k)), file: ix("file"), col: COL.map((_, k) => ix("col", k)), now: ix("now"), priv: ix("priv"), pill: ix("pill"), hits: WINDOWS.map((w, i) => (w.kind === "fold" && w.hit ? i : -1)).filter(i => i >= 0), fold: WINDOWS.map((w, i) => (w.kind === "fold" || w.kind === "priv" ? i : -1)).filter(i => i >= 0) };
    this.cx = {}; this.ax = {}; WINDOWS.forEach((w, i) => { if (w.kind === "co") this.cx[w.id] = i; if (w.kind === "ac") this.ax[w.id] = i; });
    const sqG = new T.BufferGeometry().setFromPoints([new T.Vector3(-0.5, -0.5, 0), new T.Vector3(0.5, -0.5, 0), new T.Vector3(0.5, 0.5, 0), new T.Vector3(-0.5, 0.5, 0)]);
    const nowO = this.objs[this.ix.now];
    this.ripples = [0, 1, 2].map(() => { const l = new T.LineLoop(sqG, lm(this.accMats)); l.position.z = -6; l.visible = false; l.frustumCulled = false; nowO.add(l); return l; });
    Object.assign(this, { renderer, scene, camera, corr });
    this.camPos = new T.Vector3(...this.KF[0][1]); this.camLook = new T.Vector3(...this.KF[0][2]); this.prevCam = this.camPos.clone();
    this.mouse = { x: 0, y: 0 };
    this.matches = new Set(); this.query = ""; this.userTyped = false; this.revealed = new Set();
    this.onResize = () => {
      this.measureScroll();
      const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
      this.W = w; this.H = h; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
      this.sizeLens(); this.pullDirty = true;
      this.buildKF(h, w);
      if ((window.innerWidth < 760) !== this.phone) this.rebuildPending = true;
    };
    this.onScroll = () => { if (this._sH == null) this.measureScroll(); this.r = cl((window.scrollY - this._sTop) / Math.max(1, this._sH - window.innerHeight)); this.tt = this.r * TLEN; this.p = fromT(this.tt); };
    this.onMove = e => { this.mouse.x = e.clientX / window.innerWidth * 2 - 1; this.mouse.y = -(e.clientY / window.innerHeight) * 2 + 1; };
    if (window.ResizeObserver) { this.ro = new ResizeObserver(() => this.onResize()); this.ro.observe(host); if (this.heroTextRef.current) this.ro.observe(this.heroTextRef.current); }
    window.addEventListener("resize", this.onResize); window.addEventListener("scroll", this.onScroll, { passive: true }); window.addEventListener("pointermove", this.onMove, { passive: true });
    this.onUser = () => { this.rw = null; };
    window.addEventListener("wheel", this.onUser, { passive: true }); window.addEventListener("touchstart", this.onUser, { passive: true });
    this.onResize(); this.onScroll();
    this.thKey = ""; this.applyTheme(this.tt || 0); this.paint3D();
    const dm = navigator.deviceMemory || 8, hc = navigator.hardwareConcurrency || 8, sd = navigator.connection && navigator.connection.saveData;
    const tier0 = this.tier ?? (sd ? 2 : dm <= 4 || hc <= 4 ? 1 : 0);
    const qs = new URLSearchParams(location.search), pin = qs.get("tier");
    this.noGl = qs.has("nogl"); if (qs.has("nodom") && this.camRef.current) this.camRef.current.style.display = "none";
    this.tier = 0; this._pinned = pin !== null; if (this._pinned) this.setTier(Math.max(0, Math.min(3, +pin || 0))); else if (tier0) this.setTier(tier0);
    if (/[?&]perf\b/.test(location.search) && !this.hud2) { const hd = document.createElement("div"); hd.style.cssText = "position:fixed;left:8px;top:72px;z-index:99;padding:6px 8px;border-radius:6px;background:rgba(0,0,0,.72);color:#9f9;font:11px/1.5 monospace;pointer-events:none;white-space:pre"; document.body.appendChild(hd); this.hud2 = hd; }
    const off = []; scene.traverse(o => { if (!o.visible) { off.push(o); o.visible = true; } });
    const gen = (this._gen = (this._gen || 0) + 1);
    let started = false;
    const start = () => {
      if (started || !this.alive || gen !== this._gen) return;
      started = true; this.t0 = performance.now();
      const loop = now => { this.raf = requestAnimationFrame(loop); const t1 = performance.now(); try { this.tick(now); } catch (e) { if (!this.tickErr) { this.tickErr = true; console.error("tick failed", e); } } this.watch(now, performance.now() - t1); };
      this.raf = requestAnimationFrame(loop);
    };
    try { renderer.compile(this.lensScene, this.lensCam); } catch (e) { console.warn("lens precompile failed", e); }
    try { renderer.compileAsync(scene, camera).then(start, start); } catch (e) { console.warn("shader precompile failed", e); start(); }
    off.forEach(o => { o.visible = false; });
    setTimeout(start, 1500);
    if (this.props.jump && this.props.jump !== "top") setTimeout(() => this.jumpTo(this.props.jump), 60);
  }
  watch(now, tickMs) {
    const dt = this._wn ? now - this._wn : 0; this._wn = now;
    if (dt > 0 && dt < 120) { this._base = Math.min(this._base || 99, Math.max(dt, 6)); this._ema = this._ema ? this._ema * 0.92 + dt * 0.08 : dt; }
    this._tk = this._tk ? this._tk * 0.92 + tickMs * 0.08 : tickMs;
    if (this.hud2 && dt > 34 && dt < 250 && !document.hidden && now - this.t0 > 2500) {
      const i = this.renderer.info.render, sp = this._spikes || (this._spikes = []);
      sp.unshift({ ms: Math.round(dt), js: +tickMs.toFixed(1), at: this._where + " @" + ((this.r || 0) * 100).toFixed(1) + "%", cards: this._visN, calls: i.calls, tier: this.tier });
      if (sp.length > 40) sp.length = 40;
    }
    if (now - (this._wc || 0) > 1000) {
      this._wc = now;
      const at = performance.now(), since = at - (this._tierAt || 0), base = this._base || 16;
      const slow = this._ema > Math.max(24, base * 1.5), calm = this._ema < base * 1.15 && this._tk < 6;
      this._calm = calm ? (this._calm || 0) + 1 : 0;
      if (!this.reduced && !this._pinned && at - this.t0 > 3000) {
        if (slow && this.tier < 3 && since > 2500) { if (this._upAt && at - this._upAt < 20000) this._maxQ = this.tier + 1; this.setTier(this.tier + 1); }
        else if (this._calm >= 10 && this.tier > (this._maxQ || 0) && since > 12000) { this._upAt = at; this._calm = 0; this.setTier(this.tier - 1); }
      }
    }
    if (this.hud2 && now - (this._hn || 0) > 500) {
      this._hn = now; const i = this.renderer.info.render;
      const sp = this._spikes || [], worst = sp.slice().sort((x, y) => y.ms - x.ms).slice(0, 4), line = e => e.ms + "ms js " + e.js + "  " + e.at + "  c" + e.cards + " k" + e.calls + " t" + e.tier;
      this.hud2.textContent = (1000 / (this._ema || 16)).toFixed(0) + " fps  frame " + (this._ema || 0).toFixed(1) + " ms  scene " + this._tk.toFixed(1) + " ms  tier " + this.tier + "\nat " + this._where + "  @" + ((this.r || 0) * 100).toFixed(1) + "%\ncalls " + i.calls + "  pts " + i.points + "  lines " + i.lines + "  cards " + this._visN + "/" + WINDOWS.length + "\nslow frames " + sp.length + (worst.length ? "  worst:\n" + worst.map(line).join("\n") : "");
    }
  }
  setTier(t) {
    this.tier = t; this._tierAt = performance.now(); this.rootRef.current?.classList.toggle("lite", t >= 2);
    const pr0 = Math.min(window.devicePixelRatio || 1, 1.75), f = [1, 0.6, 0.35, 0.2][t];
    this.setPR([pr0, Math.min(pr0, 1.25), 1, 0.75][t]);
    this.dg.setDrawRange(0, Math.floor(this.NT * f)); this.dug.setDrawRange(0, Math.floor(this.NDu * f));
  }
  sizeLens() {
    if (!this.rt || !this.renderer) return;
    const db = this.renderer.getDrawingBufferSize(new this.T.Vector2()); this.rt.setSize(db.x, db.y); this.lensM.uniforms.uRes.value.copy(db);
  }
  setPR(pr) {
    this.renderer.setPixelRatio(pr); if (this.W && this.H) this.renderer.setSize(this.W, this.H, false);
    this.sizeLens();
    [this.h0.mat, this.h0.matF, this.h1.mat, this.h1.matF, this.dustMat, this.sparkM, this.pulseM].forEach(m => { m.uniforms.uPixel.value = pr; });
  }
  teardown() {
    cancelAnimationFrame(this.raf); this.ro?.disconnect();
    window.removeEventListener("resize", this.onResize); window.removeEventListener("scroll", this.onScroll); window.removeEventListener("pointermove", this.onMove); window.removeEventListener("wheel", this.onUser); window.removeEventListener("touchstart", this.onUser);
    this.scene?.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
    this.rt?.dispose(); this.lensM?.dispose();
    this.renderer?.dispose(); this.renderer?.domElement.remove();
    this.wEls = null;
  }
  els() {
    if (!this.wEls || !this.wEls[0]?.isConnected) {
      this.wEls = Array.from(this.camRef.current?.querySelectorAll("[data-w]") ?? []);
      this.wEls.forEach((el, i) => {
        el._lines = Array.from(el.querySelectorAll("[data-l]")); el._glow = el.querySelector("[data-glow]"); el._tagA = el.querySelector('[data-tag="a"]'); el._tagB = el.querySelector('[data-tag="b"]'); el._bs = [];
        if (!this.revealed.has(i) && !this.reduced) el._lines.forEach(l => { l.style.opacity = "0"; l.style.transform = "translateY(6px)"; l.querySelector("[data-r]").style.visibility = "hidden"; });
      });
      this.capEls = Array.from(document.querySelectorAll("[data-cap]"));
      this.measure();
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (this.alive) this.measure(); });
    }
  }
  reveal(i) {
    if (this.revealed.has(i)) return; this.revealed.add(i);
    const el = this.wEls[i]; if (!el) return;
    let at = 150;
    el._lines.forEach(l => {
      const h = l.querySelector("[data-h]"), r = l.querySelector("[data-r]"), tx = l.dataset.tx, typed = l.dataset.ty === "1" && !this.reduced && this.tier < 2 && !(this.phone && this.typers >= 2), start = at;
      at += (typed ? tx.length * 22 : 0) + 320;
      const show = () => {
        l.style.opacity = "1"
        l.style.transform = "none"
        if (l === el._lines.at(-1)) el.toggleAttribute("data-saved", true)
      }
      const done = () => { h.textContent = tx; r.textContent = ""; };
      if (this.reduced) { show(); done(); return; }
      setTimeout(() => {
        show();
        if (!typed) return done();
        r.textContent = tx; let n = 0; this.typers = (this.typers || 0) + 1;
        const id = setInterval(() => { n++; h.textContent = tx.slice(0, n); r.textContent = tx.slice(n); if (n >= tx.length) { clearInterval(id); this.typers--; } }, 22);
      }, start);
    });
  }
  beat(i, u) {
    const el = this.wEls[i], w = WINDOWS[i]; if (!el || !w.at) return;
    const bs = el._bs;
    el._lines.forEach((l, k) => {
      const on = u >= w.at[k]; if (on === !!bs[k]) return; bs[k] = on;
      if (k === el._lines.length - 1) el.toggleAttribute("data-saved", on)
      clearInterval(l._ti);
      const h = l.querySelector("[data-h]"), r = l.querySelector("[data-r]"), tx = l.dataset.tx;
      if (!on) { l.style.opacity = "0"; l.style.transform = "translateY(6px)"; h.textContent = ""; r.textContent = tx; r.style.visibility = "hidden"; return; }
      l.style.opacity = "1"; l.style.transform = "none";
      if (l.dataset.ty !== "1" || this.tier >= 2) { h.textContent = tx; r.textContent = ""; return; }
      let n = 0; h.textContent = ""; r.textContent = tx; r.style.visibility = "hidden";
      l._ti = setInterval(() => { n++; h.textContent = tx.slice(0, n); r.textContent = tx.slice(n); if (n >= tx.length) clearInterval(l._ti); }, 22);
    });
  }
  setQuery(q) {
    this.query = q;
    const toks = tokens(q), m = new Set();
    if (toks.length) WINDOWS.forEach((w, i) => { if (w.kind !== "corr") return; const txt = w.lines.map(l => l[1]).join(" ").toLowerCase(); if (toks.some(t => txt.includes(t))) m.add(i); });
    this.matches = m;
    const list = [...m].slice(0, this.sThreads.length);
    this.sThreads.forEach((th, k) => { const t = list[k] ?? -1; if (t !== th.target) { th.target = t; th.p = 0; } });
    if (this.countRef.current) this.countRef.current.textContent = q.trim() ? (m.size ? m.size + " " + UI.found : UI.noMatch) : "";
  }
  camAt(P, tt, outPos, outLook) {
    const first = P <= 0.4, K = first ? this.KF : this.K2, x = first ? Math.min(P * 2.1, 0.8) : tt;
    let i = 0; while (i < K.length - 2 && x > K[i + 1][0]) i++;
    const [p0, a0, l0] = K[i], [p1, a1, l1] = K[i + 1];
    const f = sm(0, 1, (x - p0) / Math.max(1e-6, p1 - p0));
    outPos.set(a0[0] + (a1[0] - a0[0]) * f, a0[1] + (a1[1] - a0[1]) * f, a0[2] + (a1[2] - a0[2]) * f);
    outLook.set(l0[0] + (l1[0] - l0[0]) * f, l0[1] + (l1[1] - l0[1]) * f, l0[2] + (l1[2] - l0[2]) * f);
  }
  placeCo(e) {
    const Cc = this.Cc, L = this.coL;
    WINDOWS.forEach((w, i) => {
      if (w.kind !== "co") return;
      const o = this.objs[i], a = L.b1[w.id], b = L.b2[w.id], sc = L.sc[w.id] || 1;
      o.position.set(Cc.x + lerp(a[0], b[0], e), Cc.y + lerp(a[1], b[1], e), Cc.z + (w.id === "ans" ? 40 : 0));
      const tp = { src: 0.68, eng: 0.74, leg: 0.8, sup: 0.86 }[w.id], pl = tp ? Math.exp(-Math.pow((this.u10 - tp) / 0.025, 2)) * 0.12 * e : 0;
      o.scale.setScalar(lerp(1, sc, e) * (1 + pl)); o.updateMatrixWorld(true);
    });
  }
  measureScroll() { const el = this.scrollRef.current; if (!el) return; this._sTop = el.getBoundingClientRect().top + window.scrollY; this._sH = el.offsetHeight; }
  measure() {
    if (!this.wEls) return;
    this.wEls.forEach(el => { if (el.offsetWidth) { el._hw = el.offsetWidth / 2; el._hh = el.offsetHeight / 2; } else if (!el._hw) { el._hw = 220; el._hh = 140; } });
    this.hotL = null; this.measureWall();
  }
  measureWall() {
    const T = this.T, wi = this.ix.wall, wEl = this.wEls && this.wEls[wi]; if (!T || !wEl) return;
      const W2 = wEl.offsetWidth / 2, H2 = wEl.offsetHeight / 2; if (!W2) return;
      const pts = [];
      wEl.querySelectorAll("[data-hot]").forEach(c => { if (!c.dataset.hot) return; let x = c.offsetWidth / 2, y = c.offsetHeight / 2, e = c; while (e && e !== wEl) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent; } pts[+c.dataset.hot] = new T.Vector3(x - W2, -(y - H2), 0); });
      this.hotL = { w: wEl.offsetWidth, pts, H2 };
  }
  placeNotes(uR) {
    const T = this.T, wi = this.ix.wall, wEl = this.wEls[wi], wo = this.objs[wi]; if (!wEl || !wo) return;
    if (!this.hotL) this.measureWall();
    if (!this.hotL) return;
    wo.updateMatrixWorld(true);
    this.ix.note.forEach((ni, k) => {
      const o = this.objs[ni], lp = this.hotL.pts[k]; if (!lp) return;
      const cw = wo.localToWorld(lp.clone()); o.userData.cell = cw;
      if (this.phone) o.position.set(cw.x + (k % 2 ? 70 : -70), cw.y + 60, cw.z + 300);
      else o.position.set(this.C.x + (k - 2) * 280, this.C.y + this.hotL.H2 + 20 + [0, 30, 45, 30, 0][k], this.C.z + 80 + [0, 15, 30, 15, 0][k]);
      if (uR > 0) {
        const s = 0.22 + k * 0.03, e = sm(s, s + 0.16, uR), b = 4 - k, D = this.dock, p0 = o.position.clone();
        o.position.set(lerp(p0.x, D.x - b * 12, e), lerp(p0.y, D.y + (this.phone ? 0 : 80) + b * 14, e) + Math.sin(Math.PI * e) * (this.phone ? 110 : 190), lerp(p0.z, D.z - b * 8, e));
        o.rotation.z = -0.18 * Math.sin(Math.PI * e);
      } else o.rotation.z = 0;
      o.updateMatrixWorld(true);
    });
  }
  capOp(c, P, p, uR, uF, u8, u9, u10, u11) {
    switch (c.ch) {
      case "cal": return band(P, c.a, c.b) * (1 - sm(0.27, 0.35, uR));
      case "R": return band(uR, c.a, c.b, 0.03);
      case "file": return band(P, c.a, c.b) * (1 - sm(0, 0.04, uF)) * sm(0.95, 1, uR);
      case "8": return band(u8, c.a, c.b, 0.03);
      case "9": return band(u9, c.a, c.b, 0.03);
      case "10": return band(u10, c.a, c.b, 0.03) * (1 - sm(0, 0.1, u11)) * (1 - sm(0.884, 0.91, P));
      case "11": return band(u11, c.a, c.b, 0.03) * (1 - sm(0.884, 0.91, P));
      default: return band(c.abs ? P : p, c.a, c.b);
    }
  }
  tick(now) {
    const T = this.T, host = this.hostRef.current; if (!T) return;
    if (this.rebuildPending) { this.rebuildPending = false; this.teardown(); this.init(T); return; }
    if (host && !this.renderer.domElement.isConnected) host.appendChild(this.renderer.domElement);
    if (!this.ro && host && (host.clientWidth !== this.W || host.clientHeight !== this.H)) this.onResize();
    this.els();
    if (this.rw) { const r = this.rw, u = Math.min(1, (now - r.t0) / r.D); r.e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; window.scrollTo(0, r.top + (r.y0 - r.top) * (1 - r.e)); this.onScroll(); if (u >= 1) this.rw = null; }
    this.rwAmt = (this.rwAmt || 0) + ((this.rw ? 1 : 0) - (this.rwAmt || 0)) * (this.rw ? 0.18 : 0.07);
    const dt = Math.min(0.05, (now - (this.lastNow || now)) / 1000); this.lastNow = now; this.clockT = (this.clockT || 0) + dt * (1 - 4 * this.rwAmt);
    const time = this.reduced ? 0 : this.clockT, tt = this.tt || 0, P = this.p || 0, p = Math.min(P * 2.1, 0.84), cam = this.camera;
    const uR = cl((tt - HR) / LR), uF = cl((tt - T_F) / LF), u8 = cl(uF * 4), u9 = cl(uF * 4 - 1), u10 = cl(uF * 4 - 2), u11 = cl(uF * 4 - 3);
    this.applyTheme(tt); if (this.themeDirty) this.paint3D();
    const V = this.V || (this.V = { dPos: new T.Vector3(), dLook: new T.Vector3(), fwd: new T.Vector3(), wp: new T.Vector3(), tmpV: new T.Vector3(), d: new T.Vector3(), anchor: new T.Vector3(), tmp: new T.Vector3(), ax: new T.Vector3(), ay: new T.Vector3() });
    const { dPos, dLook } = V; this.camAt(P, tt, dPos, dLook);
    const damp = this.reduced || this.snap ? 1 : this.rw ? 0.2 : 0.07; this.snap = false;
    this.camPos.lerp(dPos, damp); this.camLook.lerp(dLook, damp);
    const par = this.reduced ? 0 : (p > 0.52 ? 60 : 30);
    cam.position.set(this.camPos.x + this.mouse.x * par, this.camPos.y + this.mouse.y * par * 0.7, this.camPos.z);
    cam.lookAt(this.camLook);
    const fv = 50 + 16 * this.rwAmt; if (Math.abs(cam.fov - fv) > 0.01) { cam.fov = fv; cam.updateProjectionMatrix(); }
    const latOut = 1 - sm(HF, 0.915, P), latOn = sm(0.86, 0.99, u8) * latOut;
    const roll = (this.rwAmt > 0.01 ? Math.sin(now * 0.031) * 0.02 * this.rwAmt : 0) + (this.reduced ? 0 : Math.sin(Math.PI * sm(0.12, 0.44, u8)) * 0.07 + latOn * (0.045 * Math.sin(u9 * 3.4 + 0.5) + 0.012 * Math.sin(time * 0.35)));
    if (roll) cam.rotateZ(roll);
    cam.updateMatrixWorld();
    const speed = cam.position.distanceTo(this.prevCam); this.prevCam.copy(cam.position);
    this.corr.rotation.z = this.reduced ? 0 : sm(0.26, 0.47, p) * Math.PI * 2;
    this.corr.updateMatrixWorld(true);
    const fileGate = sm(0.95, 1, uR) * (1 - sm(0, 0.06, uF));
    const stairOn = band(P, 0.44, 0.592), lifeOn = band(P, 0.59, 0.712), calOn = band(P, 0.708, 0.83), nOn = band(P, 0.74, 0.815), fileOn = band(P, 0.81, 0.9, 0.025) * fileGate;
    if (lifeOn > 0.001) this.ix.life.forEach((wi, k) => { const o = this.objs[wi], el = this.wEls[wi], pv = o.userData.pv; o.position.y = -((el && el._hh) || 180) + 8; pv.rotation.z = (k % 2 ? 0.022 : -0.026) + (this.reduced ? 0 : Math.sin(time * 0.8 + k * 1.7) * 0.028); pv.updateMatrixWorld(true); });
    if (calOn > 0.001) this.placeNotes(uR);
    if (band(P, 0.79, 0.92, 0.03) > 0 && !this.phone) this.ix.col.forEach((wi, k) => { const o = this.objs[wi], a = k * 1.25 + P * Math.PI * 5, F = this.F; o.position.set(F.x + Math.sin(a) * 520, F.y + [640, 340, -300, -600, -900][k], F.z + Math.cos(a) * 520 - 140); o.lookAt(cam.position); o.updateMatrixWorld(true); });
    const cityOn = sm(0, 0.1, u8) * (1 - sm(0.97, 1, u8)), cr = sm(0.84, 0.99, u8), cityA = cityOn * (1 - cr);
    this.fold.city.visible = cityA > 0.002;
    if (cityOn > 0.001) {
      this.fold.wallP.rotation.x = Math.PI / 2 * sm(0.12, 0.3, u8); this.fold.ceilP.rotation.x = Math.PI / 2 * sm(0.2, 0.42, u8);
      this.ix.fold.forEach(i => { const o = this.objs[i], b = o.userData.base, c = o.userData.cd, kk = (WINDOWS[i].kind === "priv" ? 600 : 1700) * cr; o.position.set(b.x + c.x * kk, b.y + c.y * kk, b.z + c.z * kk); o.rotation.set(-Math.PI / 2 + c.z * cr * 0.8, c.x * cr * 0.4, c.x * cr * 0.6); });
      this.fold.city.updateMatrixWorld(true);
    }
    [this.cityFillM, this.cityLineM].forEach((m, k) => { m.uniforms.uCr.value = cr; m.uniforms.uA.value = (k ? (this.tier < 3 ? 0.24 : 0) : 0.92) * cityA; });
    const s2On = Math.max(band(u8, 0.44, 0.7), band(u10, 0.5, 0.93) * (1 - sm(0.884, 0.91, P))), q3n = Math.round(cl((u10 - 0.52) / 0.08) * Q3.length), inCo = u10 > 0.01, q2n = Math.round(cl((u8 - 0.47) / 0.07) * Q2.length), hon = q2n >= Q2.length && u8 < 0.86 ? 1 : 0;
    const dz = sm(0.7, 0.8, u8), tagA = sm(0.6, 0.64, u8) * (1 - sm(0.7, 0.73, u8)), tagB = sm(0.74, 0.78, u8);
    const roomOn = sm(0, 0.1, u9) * latOut, flash = [band(u9, 0.27, 0.33, 0.015), band(u9, 0.46, 0.54, 0.015), band(u9, 0.66, 0.73, 0.015)];
    this.tessM.uniforms.uA.value = latOn; this.tessL.visible = latOn > 0.002;
    this.copyM.uniforms.uA.value = roomOn; this.copyL.visible = roomOn > 0.002 && this.tier < 3;
    this.roomMs.forEach((m, k) => { m.uniforms.uA.value = roomOn * (0.75 + 1.8 * flash[k]); this.roomLs[k].visible = roomOn > 0.002; });
    this.pulseM.uniforms.uA.value = latOn; this.pulseM.uniforms.uTime.value = time; this.pulses.visible = latOn > 0.002 && this.tier < 3;
    const l1 = sm(0.29, 0.46, u9), l2 = sm(0.555, 0.665, u9), pillOn = band(u9, 0.29, 0.67, 0.012) * roomOn;
    const at1 = along(this.path1, l1), at2 = along(this.path2, l2), pp = u9 < 0.5 ? at1.p : at2.p;
    if (pillOn > 0.001) { const po = this.objs[this.ix.pill]; po.position.copy(pp); po.lookAt(cam.position); po.updateMatrixWorld(true); }
    const tr = [...this.path1.slice(0, at1.i + 1), at1.p, ...(u9 >= 0.5 && l2 > 0 ? [...this.path2.slice(1, at2.i + 1), at2.p] : [])], ta = this.trailG.attributes.position.array;
    tr.slice(0, 10).forEach((v, k) => ta.set([v.x, v.y, v.z], k * 3)); this.trailG.attributes.position.needsUpdate = true; this.trailG.setDrawRange(0, Math.min(10, tr.length));
    this.trailM.opacity = 0.95 * roomOn * (u9 > 0.29 ? 1 : 0); this.routeM.opacity = 0.2 * roomOn;
    const coOn = sm(0, 0.06, u10) * (1 - sm(0.02, 0.14, u11)) * latOut, e10 = sm(0.46, 0.6, u10), acOn = sm(0.02, 0.1, u11) * latOut;
    this.u10 = u10; if (coOn > 0.001) this.placeCo(e10);
    const srcO = this.objs[this.cx.src];
    this.coRings.forEach((rg, k) => { const t = cl(u10 * 2.1 - 0.05 - k * 0.22), on = t > 0 && t < 1 && coOn > 0.01 && u10 < 0.56; rg.visible = on; if (!on) return; const r = 120 + t * 2300; rg.position.copy(srcO.position); rg.scale.set(r, r, 1); rg.material.opacity = (1 - t) * 0.8 * coOn; });
    const open = { acd: sm(0.5, 0.62, u11), ace: 0, acl: 0, acs: 0 }, L11 = this.acL, A11 = this.Ac, ok = ["ace", "acl", "acs", "acd"];
    if (acOn > 0.001) {
      ok.forEach((id, k) => { const o = this.objs[this.ax[id]], pos = L11[id]; o.position.set(A11.x + pos[0], A11.y + pos[1], A11.z); o.scale.setScalar(L11.sc); o.updateMatrixWorld(true);
        const g = this.acGates[k], gp = L11.gate[id], r = 20 + (this.phone ? 36 : 46) * open[id]; g.visible = true; g.position.set(A11.x + gp[0], A11.y + gp[1], A11.z); g.scale.set(r, r, 1); g.material.opacity = (0.45 + 0.4 * open[id]) * acOn; });
      const ad = this.objs[this.ax.adm], aTarget = L11.gate.acd, ae = sm(0.2, 0.5, u11);
      ad.position.set(A11.x + lerp(L11.adm[0], aTarget[0], ae), A11.y + L11.adm[1] + (this.phone ? 0 : 0), A11.z + 20); ad.scale.setScalar(L11.sc); ad.updateMatrixWorld(true);
      const an = this.objs[this.ax.ana], ap = sm(0.62, 0.9, u11), gd = L11.gate.acd, cd = L11.acd, from = L11.anaFrom;
      const ax = ap < 0.55 ? lerp(from[0], gd[0], ap / 0.55) : gd[0] + (cd[0] - gd[0]) * ((ap - 0.55) / 0.45), ay = ap < 0.55 ? from[1] + (gd[1] - from[1]) * sm(0.35, 0.55, ap / 0.55) : lerp(gd[1], cd[1], (ap - 0.55) / 0.45);
      an.position.set(A11.x + ax, A11.y + ay, A11.z + 20); an.scale.setScalar(L11.sc); an.updateMatrixWorld(true);
      const sp = this.objs[this.ax.stp], gl = L11.gate.acl; sp.position.set(A11.x + gl[0], A11.y + gl[1] - 60, A11.z + 20); sp.scale.setScalar(L11.sc); sp.updateMatrixWorld(true);
    } else this.acGates.forEach(g => { g.visible = false; });
    [[this.h0, 1 - sm(0.13, 0.19, p)], [this.h1, uF >= 1 ? sm(0.89, 0.93, P) : 0]].forEach(([h, f]) => { h.mat.uniforms.uTime.value = time; h.mat.uniforms.uFade.value = f; h.matF.uniforms.uTime.value = time; h.matF.uniforms.uFade.value = f; h.gm.uniforms.uFade.value = f; h.B.visible = f > 0.001; h.glow.visible = f > 0.001 && this.tier < 2; if (h.glow.visible) h.glow.lookAt(cam.position); });
    this.lens0 = this.lensOf(this.h0, 1 - sm(0.13, 0.19, p)); this.lens1 = this.lensOf(this.h1, uF >= 1 ? sm(0.89, 0.93, P) : 0);
    this.dustMat.uniforms.uTime.value = time;
    this.streakMat.opacity = Math.min(0.6, speed / 60) * (1 - sm(0.3, 0.36, p));
    const corrF = sm(0.1, 0.16, p) * (1 - sm(0.24, 0.27, P)); this.corrMats.forEach(m => (m.opacity = m.userData.base * corrF)); this.corr.visible = corrF > 0.001;
    this.latMat.opacity = 0.13 * sm(0.5, 0.6, p) * (1 - sm(0.405, 0.44, P));
    this.helixMat.opacity = 0.6 * stairOn;
    this.lifeMats.forEach(m => (m.opacity = 0.8 * lifeOn));
    this.fileMat.opacity = 0.24 * fileOn;
    const W = this.W, H = this.H, fov = cam.projectionMatrix.elements[5] * H / 2;
    const view = this.viewRef.current, camEl = this.camRef.current;
    if (view && camEl) {
      view.style.perspective = fov + "px";
      const e = cam.matrixWorldInverse.elements, ep = v => (Math.abs(v) < 1e-10 ? 0 : v);
      camEl.style.transform = `translateZ(${fov}px) matrix3d(${ep(e[0])},${ep(-e[1])},${ep(e[2])},${ep(e[3])},${ep(e[4])},${ep(-e[5])},${ep(e[6])},${ep(e[7])},${ep(e[8])},${ep(-e[9])},${ep(e[10])},${ep(e[11])},${ep(e[12])},${ep(-e[13])},${ep(e[14])},${ep(e[15])}) translate(${W / 2}px,${H / 2}px)`;
    }
    const { fwd, wp, tmpV } = V; cam.getWorldDirection(fwd);
    const searchOn = band(p, 0.335, 0.52), anyQ = this.matches.size > 0 && searchOn > 0.2, roomF = 1 - sm(0.4, 0.425, P), roomIn = sm(0.5, 0.58, p);
    let sparkOn = false; this._visN = 0; this._newN = 0;
    const gate = { corr: roomF, center: roomIn * roomF, rel: roomIn * roomF, slice: roomIn * roomF, dec: roomF, stair: stairOn, stx: stairOn, life: lifeOn, wall: calOn, note: calOn, now: calOn, fold: cityOn, priv: cityOn, tess: roomOn, pill: pillOn, co: coOn, ac: acOn };
    this.wEls.forEach((el, i) => {
      const o = this.objs[i], w = WINDOWS[i]; if (!o) return;
      if (el._hid && (gate[w.kind] ?? fileOn) < 0.002) return;
      o.getWorldPosition(wp);
      const d = V.d.copy(wp).sub(cam.position).dot(fwd);
      const hw = el._hw || (el._hw = el.offsetWidth / 2 || 220), hh = el._hh || (el._hh = el.offsetHeight / 2 || 140);
      let md = 1e9; for (const c of CORN) { tmpV.set(c[0] * hw, c[1] * hh, 0); o.localToWorld(tmpV); md = Math.min(md, tmpV.sub(cam.position).dot(fwd)); }
      const near = md > 120 ? sm(120, 520, md) : 0, dv = near * (1 - sm(4200, 6000, d));
      let op = near * (1 - sm(3600, 5200, d));
      switch (w.kind) {
        case "corr": if (anyQ && !this.matches.has(i)) op *= 0.35; op *= roomF; if (this.tier >= 1 && w.s > (this.tier >= 3 ? 3 : 5)) op = 0; break;
        case "center": case "rel": op *= roomIn * roomF; break;
        case "slice": op *= roomIn * roomF * Math.pow(0.62, w.k); break;
        case "dec": op = dv * sm(0.53, 0.62, p) * roomF * 0.95; break;
        case "stair": case "stx": op = dv * stairOn; break;
        case "life": op = dv * lifeOn; break;
        case "wall": op = dv * calOn; break;
        case "note": op = dv * calOn; break;
        case "now": op = dv * calOn * sm(0.16, 0.24, uR); break;
        case "fold": if (this.tier >= 2 && !w.hit) { op = 0; break; } op = dv * cityOn * (1 - sm(0.15, 0.7, cr)) * (hon && s2On > 0.2 && !w.hit ? 0.4 : 1); break;
        case "priv": op = dv * cityOn * (1 - sm(0.5, 1, cr)); break;
        case "tess": op = dv * roomOn; break;
        case "pill": op = dv * pillOn; break;
        case "ac": op = dv * acOn * (w.id === "stp" ? band(u11, 0.64, 0.86, 0.02) : w.id === "ana" ? sm(0.6, 0.66, u11) : w.id === "adm" ? sm(0.14, 0.22, u11) * (1 - sm(0.6, 0.7, u11) * 0.5) : 1); break;
        case "co": op = dv * coOn * (w.id === "ans" ? sm(0.52, 0.6, u10) : w.id === "ana" ? sm(0.88, 0.94, u10) : 1) * (w.id === "des" ? (this.phone ? 0 : 1 - sm(0.5, 0.58, u10)) : this.phone && this.coSrc.has(w.id) ? 1 - sm(0.46, 0.58, u10) : 1); break;
        default: op = dv * fileOn;
      }
      if (op < 0.01) { if (el.style.display !== "none") el.style.display = "none"; el._hid = true; return; }
      if (el._hid) { const room = this.tier === 0 && this._calm >= 3 ? 99 : this.tier >= 2 ? 1 : this.tier >= 1 || this.phone ? 2 : 3; if (this._newN >= room) return; this._newN++; }
      if (el.style.display === "none") el.style.display = "";
      if (el.style.visibility !== "visible") el.style.visibility = "visible";
      el._hid = false; this._visN++;
      const q = Math.round(op * 250) / 250; if (el._op !== q) { el._op = q; el.style.opacity = q; }
      if (w.at) { if (!this.reduced) this.beat(i, w.ch === "R" ? uR : w.ch === "8" ? u8 : w.ch === "11" ? u11 : w.ch === "10" ? u10 : u9); }
      else if (d < 2600) this.reveal(i);
      if (w.kind === "ac" && el._tagA) { const ov = open[w.id] || 0, ta = (1 - ov) * sm(0.1, 0.18, u11), tb = ov; if (el._ta !== ta) { el._ta = ta; el._tagA.style.opacity = ta.toFixed(3); } if (el._tb !== tb) { el._tb = tb; el._tagB.style.opacity = tb.toFixed(3); } }
      if (w.kind === "priv") {
        if (el._tagA && el._ta !== tagA) { el._ta = tagA; el._tagA.style.opacity = tagA.toFixed(3); }
        if (el._tagB && el._tb !== tagB) { el._tb = tagB; el._tagB.style.opacity = tagB.toFixed(3); }
        if (el._dz !== dz) {
          el._dz = dz;
          [0, 1].forEach(k => { const l = el._lines[k]; if (!l) return; if (dz > 0) { l.style.opacity = (1 - sm(0, 0.8, dz)).toFixed(3); l.style.filter = `blur(${(dz * 7).toFixed(1)}px)`; l.style.transform = `translateY(${(-dz * 10).toFixed(1)}px)`; } else { l.style.filter = ""; if (el._bs[k] || this.reduced) { l.style.opacity = "1"; l.style.transform = "none"; } } });
        }
        if (dz > 0 && dz < 1) {
          const l0 = el._lines[0], l1e = el._lines[1];
          if (!el._rm && l0 && l1e && l1e.offsetHeight) { const top = l0.offsetTop, bot = l1e.offsetTop + l1e.offsetHeight; el._rm = { y: hh - (top + bot) / 2, h: bot - top, w: hw * 2 - 40 }; }
          if (el._rm) {
            const u = this.sparkM.uniforms, m = o.matrixWorld.elements;
            u.uO.value.set(0, el._rm.y, 4); o.localToWorld(u.uO.value);
            u.uAx.value.set(m[0], m[1], m[2]).normalize(); u.uAy.value.set(m[4], m[5], m[6]).normalize();
            u.uW.value = el._rm.w; u.uH.value = el._rm.h; u.uT.value = dz; sparkOn = true;
          }
        }
      }
      let m = o.matrixWorld.elements; let moved = !el._m;
      if (this.lens0 && this.lens0.k > 0.01) { const off = this.pullWorld(wp, d, Math.min(hw, hh)); if (off) { const mm = el._mm || (el._mm = new Array(16)); for (let k = 0; k < 16; k++) mm[k] = m[k]; mm[12] += off.x; mm[13] += off.y; mm[14] += off.z; m = mm; } }
      if (!moved) for (let k = 0; k < 16; k++) if (Math.abs(m[k] - el._m[k]) > (k > 11 ? 0.05 : 1e-5)) { moved = true; break; }
      if (moved) {
        el._m = el._m || new Array(16); for (let k = 0; k < 16; k++) el._m[k] = m[k];
        el.style.transform = `translate(-50%,-50%) matrix3d(${m[0]},${m[1]},${m[2]},${m[3]},${-m[4]},${-m[5]},${-m[6]},${-m[7]},${m[8]},${m[9]},${m[10]},${m[11]},${m[12]},${m[13]},${m[14]},${m[15]})`;
      }
      const g = (w.kind === "corr" && anyQ && this.matches.has(i)) || (w.kind === "center" && p > 0.56 && P < 0.4) || ((w.kind === "stx" || (w.kind === "stair" && w.hit)) && band(P, 0.475, 0.58) > 0.5) || (w.kind === "life" && w.hit && band(P, 0.63, 0.7) > 0.5) || (w.kind === "note" && nOn > 0.5) || (w.kind === "file" && band(P, 0.835, 0.89) * fileGate > 0.5)
        || (w.kind === "now" && uR > 0.72 && calOn > 0.5) || (w.kind === "ac" && w.id === "acd" && u11 > 0.55 && acOn > 0.5) || (w.kind === "co" && w.hit && coOn > 0.5 && u10 > w.at[0] + 0.02 && !(w.id === "des" && u10 > 0.5)) || (w.kind === "fold" && w.hit && hon && s2On > 0.5) || (w.kind === "tess" && ((w.id === "desk" && u9 > 0.84 && u9 < 0.98) || (w.id === "srv" && flash[1] > 0.5) || (w.id === "lap" && flash[0] > 0.5))) ? 1 : 0;
      if (el._glow && el._g !== g) { el._g = g; el._glow.style.opacity = String(g); }
    });
    this.spark.visible = sparkOn && !this.reduced;
    const { anchor, tmp } = V; anchor.set(0, -0.8, 0.2).unproject(cam);
    this.sThreads.forEach(th => {
      if (th.target < 0 || !anyQ) { th.m.opacity += (0 - th.m.opacity) * 0.2; return; }
      th.p += (1 - th.p) * (this.reduced ? 1 : 0.06);
      this.objs[th.target].getWorldPosition(tmp);
      const end = anchor.clone().lerp(tmp, th.p), a = th.g.attributes.position.array;
      a.set([anchor.x, anchor.y, anchor.z, end.x, end.y, end.z]); th.g.attributes.position.needsUpdate = true;
      th.m.opacity += (0.85 * searchOn - th.m.opacity) * 0.2;
    });
    const link = (th, a0, b0, on, max = 0.75) => { th.p += ((on > 0.5 ? 1 : 0) - th.p) * (this.reduced ? 1 : 0.045); const e = a0.clone().lerp(b0, th.p); th.g.attributes.position.array.set([a0.x, a0.y, a0.z, e.x, e.y, e.z]); th.g.attributes.position.needsUpdate = true; th.m.opacity = max * on; };
    const wpos = i => this.objs[i].getWorldPosition(new T.Vector3());
    const roomOn3 = sm(0.56, 0.62, p) * (1 - sm(0.405, 0.44, P)), c0 = wpos(this.ix.center);
    this.rThreads.forEach((th, k) => link(th, c0, wpos(this.ix.rel[k]), roomOn3, 0.7));
    const stOn = band(P, 0.475, 0.58);
    this.stThreads.forEach((th, k) => { if (k === 2) { th.m.opacity = 0; return; } link(th, wpos(this.ix.stair[k]), wpos(this.ix.fix), stOn); });
    this.nThreads.forEach((th, k) => { const c = this.objs[this.ix.note[k]].userData.cell; if (!c) { th.m.opacity = 0; return; } link(th, c, wpos(this.ix.note[k]), nOn * (1 - sm(0.2, 0.3, uR)), 0.85); });
    link(this.rcThread, wpos(this.ix.note[4]), wpos(this.ix.now), calOn * (uR > 0.5 ? 1 : 0), 0.9);
    const cOn = band(P, 0.835, 0.89) * fileGate;
    this.cThreads.forEach((th, k) => link(th, wpos(this.ix.file), wpos(this.ix.col[k]), cOn));
    this.fThreads.forEach((th, k) => link(th, anchor.clone(), wpos(this.ix.hits[k]), hon * s2On, 0.85));
    const cxw = id => wpos(this.cx[id]), r1 = coOn * (1 - sm(0.5, 0.58, u10)), r2 = coOn * sm(0.6, 0.68, u10) * (this.phone ? 0 : 1);
    ["eng", "leg", "sup", "des"].forEach((id, k) => link(this.coThreads[k], cxw("src"), cxw(id), r1 * (u10 > 0.1 + k * 0.07 && !(this.phone && id === "des") ? 1 : 0), 0.85));
    ["src", "eng", "leg", "sup"].forEach((id, k) => link(this.coThreads[4 + k], cxw(id), cxw("ans"), r2, 0.85));
    ["eng", "leg", "sup", "des"].forEach((id, k) => { const t = cl((u10 - 0.08 - k * 0.07) / 0.12), dm = this.coDots[k], on = t > 0 && t < 1 && coOn > 0.01 && !(this.phone && id === "des"); dm.visible = on; if (!on) return; dm.position.copy(cxw("src")).lerp(cxw(id), sm(0, 1, t)); this.coDots[k].material.opacity = Math.sin(Math.PI * t) * coOn; });
    const axw = id => wpos(this.ax[id]), gpos = k => this.acGates[k].position;
    link(this.coThreads[8], axw("adm"), gpos(3), acOn * (u11 > 0.38 ? 1 : 0), 0.9);
    link(this.coThreads[9], axw("ana"), gpos(1).clone().lerp(axw("ana"), 0.3), acOn * band(u11, 0.64, 0.86, 0.02), 0.7);
    const dm4 = this.coDots[4], at = cl((u11 - 0.64) / 0.18), onA = at > 0 && at < 1 && acOn > 0.01; dm4.visible = onA; if (onA) { dm4.position.copy(axw("ana")).lerp(gpos(1), 0.7 * sm(0, 1, at)); this.coDots[4].material.opacity = 0.9 * Math.sin(Math.PI * at) * acOn; }
    const nEl = this.wEls[this.ix.now], rp = sm(0.7, 0.97, uR);
    this.ripples.forEach((rg, k) => { const t = cl(rp * 1.5 - k * 0.25), on = t > 0 && t < 1 && calOn > 0.01 && !!nEl; rg.visible = on; if (!on) return; const s = 1 + t * 0.9; rg.scale.set((nEl._hw || 210) * 2 * s + 30, (nEl._hh || 90) * 2 * s + 30, 1); rg.material.opacity = (1 - t) * 0.75 * calOn; });
    const cue = this.cueRef.current; if (cue) cue.style.opacity = (band(P, 0.045, 0.15, 0.012) * (1 - this.rwAmt)).toFixed(3);
    const bar = this.barRef.current; if (bar) bar.style.transform = `scaleX(${(this.r || 0).toFixed(4)})`;
    const fc = this.fallCueRef.current; if (fc) fc.style.opacity = (1 - sm(0.015, 0.04, p)).toFixed(3);
    const hero = this.heroRef.current; if (hero) { const o = 1 - sm(0.095, 0.11, p); hero.style.opacity = o.toFixed(3); hero.style.visibility = o < 0.01 ? "hidden" : "visible"; hero.style.transform = `translateY(${(-p * 600).toFixed(1)}px)`; }
    this.heroTY = +(-p * 600).toFixed(1); this.heroOn = 1 - sm(0.095, 0.11, p) > 0.01; this.pullTick(p, time, now);
    this.capEls.forEach((el, k) => { const o = this.capOp(CAPTIONS[k], P, p, uR, uF, u8, u9, u10, u11) * (1 - this.rwAmt); el.style.opacity = o.toFixed(3); el.style.transform = `translateY(${((1 - o) * 16).toFixed(1)}px)`; });
    const s = this.searchRef.current; if (s) s.style.opacity = (searchOn * (1 - this.rwAmt)).toFixed(3);
    const q1n = this.reduced ? (searchOn > 0.5 ? Q1.length : 0) : Math.round(cl((p - 0.35) / 0.08) * Q1.length);
    if (this._q1n !== q1n) { this._q1n = q1n; const q = Q1.slice(0, q1n); if (this.inputRef.current) this.inputRef.current.textContent = q; this.setQuery(q); }
    const s2 = this.s2Ref.current; if (s2) s2.style.opacity = (s2On * (1 - this.rwAmt)).toFixed(3);
    const sTxt = inCo ? Q3.slice(0, q3n) : Q2.slice(0, q2n); if (this.s2TextRef.current && this._sTxt !== sTxt) { this._sTxt = sTxt; this.s2TextRef.current.textContent = sTxt; }
    const sCnt = inCo ? (q3n >= Q3.length ? UI.teamsHits : "") : hon ? this.ix.hits.length + " " + UI.found : ""; if (this.s2CountRef.current && this._sCnt !== sCnt) { this._sCnt = sCnt; this.s2CountRef.current.textContent = sCnt; }
    const end = this.endRef.current; if (end) { const o = sm(0.925, 0.955, P) * (1 - this.rwAmt); end.style.opacity = o.toFixed(3); end.style.pointerEvents = o > 0.5 ? "auto" : "none"; }
    const pc = u => Math.round(u * 100) + "%";
    this._where = P < 0.035 ? "hero" : P < 0.117 ? "fall into the hole" : P < 0.16 ? "01 corridor" : P < 0.25 ? "02 search" : P < 0.4 ? "03 decisions" : P < 0.44 ? "to 04" : P < 0.592 ? "04 bug" : P < 0.71 ? "05 life" : tt < HR ? "06 calendar" : tt < HR + LR ? "06 recall " + pc(uR) : tt < T_F ? "07 file" : uF < 0.25 ? "08 fold " + pc(u8) : uF < 0.5 ? "09 tesseract " + pc(u9) : uF < 0.75 ? (u10 < 0.5 ? "10a ripple " : "10b ask ") + pc(u10) : uF < 1 ? "11 access " + pc(u11) : "end";
    this.hud(now);
    if (this.noGl) return;
    const L0 = this.lens0 && this.lens0.k > 0.002 ? this.lens0 : null, L1 = this.lens1 && this.lens1.k > 0.002 ? this.lens1 : null, rd = this.renderer;
    if ((L0 || L1) && this.tier < 2) {
      const u = this.lensM.uniforms, pr = rd.getPixelRatio(), Hh = this.H, put = (v, L) => (L ? v.set(L.cx * pr, (Hh - L.cy) * pr, L.E * pr, L.S * 0.94 * pr) : v.set(0, 0, 0, 0));
      put(u.uL0.value, L0); put(u.uL1.value, L1);
      cam.layers.set(0); rd.setRenderTarget(this.rt); rd.render(this.scene, cam);
      rd.setRenderTarget(null); rd.render(this.lensScene, this.lensCam);
      cam.layers.set(1); rd.autoClear = false; rd.render(this.scene, cam); rd.autoClear = true; cam.layers.enable(0);
    } else rd.render(this.scene, cam);
  }
  rewind = e => {
    e?.preventDefault?.(); e?.stopPropagation?.();
    const el = this.scrollRef.current; if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY, y0 = window.scrollY;
    if (y0 - top < 8) return;
    if (this.reduced || !this.T) { window.scrollTo(0, top); return; }
    this.rw = { t0: performance.now(), D: 1500 + 3500 * (this.r || 0), y0, top, e: 0 };
  };
  hud(now) {
    const rw = this.rwRef.current, a = this.rwAmt || 0; if (!rw) return;
    if (a < 0.003) { if (rw.style.visibility !== "hidden") { rw.style.visibility = "hidden"; rw.style.opacity = "0"; } return; }
    rw.style.visibility = "visible"; rw.style.opacity = Math.min(1, a * 1.2).toFixed(3);
    const e = this.rw ? this.rw.e : 1, day = new Date(2026, 0, 1 + Math.round((1 - e) * 299)), sec = Math.floor((1 - e) * 86400 * 37) % 86400, z = n => String(n).padStart(2, "0");
    if (this.rwDateRef.current) this.rwDateRef.current.textContent = WDN[day.getDay()] + " " + day.getDate() + " " + MONS[day.getMonth()];
    if (this.rwClockRef.current) this.rwClockRef.current.textContent = z(Math.floor(sec / 3600)) + ":" + z(Math.floor(sec / 60) % 60) + ":" + z(sec % 60);
    if (this.rwScanRef.current) this.rwScanRef.current.style.transform = `translateY(${((now / 14) % 4).toFixed(1)}px)`;
    if (this.rwHudRef.current) this.rwHudRef.current.style.transform = `translateX(${((Math.random() - 0.5) * 6 * a).toFixed(1)}px)`;
    if (!this.bandEls) this.bandEls = Array.from(rw.querySelectorAll("[data-band]"));
    this.bandEls.forEach(b => { if (Math.random() < 0.2) { b.style.top = (Math.random() * 100).toFixed(1) + "%"; b.style.height = Math.round(2 + Math.random() * 18) + "px"; b.style.opacity = (Math.random() * a).toFixed(2); } });
  }
  typeModal() {
    const box = this.modalRef.current; if (!box) return;
    const ls = Array.from(box.querySelectorAll("[data-ml]")), ec = box.querySelector("[data-mend]");
    let at = 0; this.mTimers = [];
    ls.forEach(l => {
      const h = l.querySelector("[data-h]"), c = l.querySelector("[data-c]"), r = l.querySelector("[data-r]"), tx = l.dataset.tx, typed = l.dataset.ty === "1", start = at;
      at += (typed ? tx.length * 28 : 0) + 380;
      if (this.reduced) { h.textContent = tx; r.textContent = ""; return; }
      l.style.opacity = "0"; h.textContent = ""; r.textContent = tx;
      this.mTimers.push(setTimeout(() => {
        l.style.opacity = "1";
        if (!typed) { h.textContent = tx; r.textContent = ""; return; }
        let n = 0; c.style.display = "inline-block";
        const id = setInterval(() => { n++; h.textContent = tx.slice(0, n); r.textContent = tx.slice(n); if (n >= tx.length) { clearInterval(id); c.style.display = "none"; } }, 28);
        this.mTimers.push(id);
      }, start));
    });
    if (ec) { ec.style.opacity = this.reduced ? "1" : "0"; if (!this.reduced) this.mTimers.push(setTimeout(() => (ec.style.opacity = "1"), at)); }
  }
  stopModal() { (this.mTimers || []).forEach(t => { clearTimeout(t); clearInterval(t); }); this.mTimers = []; }
  closeModal = () => this.setState({ open: -1 });
  lensOf(h, f) {
    if (!h || f < 0.002) return null;
    const cam = this.camera, c = h.B.position, dist = c.distanceTo(cam.position), k = f * sm(2.4, 5, dist / 470);
    const q = this.V.lq || (this.V.lq = new this.T.Vector3()); q.copy(c).applyMatrix4(cam.matrixWorldInverse);
    if (q.z > -300) return null;
    q.applyMatrix4(cam.projectionMatrix);
    const foc = cam.projectionMatrix.elements[5] * this.H / 2, S = 470 * foc / Math.sqrt(Math.max(1, dist * dist - 470 * 470));
    return { cx: (q.x + 1) / 2 * this.W, cy: (1 - q.y) / 2 * this.H, S, E: 1.32 * S * Math.sqrt(k), k };
  }
  gField(sx, sy, L, A, wave, pad) {
    const vx = L.cx - sx, vy = L.cy - sy, r = Math.hypot(vx, vy); if (r < 1) return null;
    const S = L.S, keep = 1.2 * S + (pad || 0), b = -0.24, ux = vx / r, uy = vy / r;
    const m = Math.min(A * L.k * S * S / Math.max(r, S) * (wave || 1), 0.3 * r, 22) * sm(keep, keep + 70, r);
    return [(ux * Math.cos(b) - uy * Math.sin(b)) * m, (ux * Math.sin(b) + uy * Math.cos(b)) * m, 0, 1];
  }
  pullWorld(wp, d, half) {
    const L = this.lens0, cam = this.camera, V = this.V; if (d < 60) return null;
    const q = V.pq || (V.pq = new this.T.Vector3()); q.copy(wp).project(cam);
    const foc = cam.projectionMatrix.elements[5] * this.H / 2, g = this.gField((q.x + 1) / 2 * this.W, (1 - q.y) / 2 * this.H, L, 0.07, 1, (half || 0) * foc / d); if (!g) return null;
    const s = d / foc, e = cam.matrixWorld.elements, o = V.po || (V.po = new this.T.Vector3());
    return o.set((e[0] * g[0] - e[4] * g[1]) * s, (e[1] * g[0] - e[5] * g[1]) * s, (e[2] * g[0] - e[6] * g[1]) * s);
  }
  inspiral(sx, sy, L, tc, tau) {
    const S = L.S, dx = sx - L.cx, dy = sy - L.cy, rho0 = Math.max(1.05, Math.hypot(dx, dy) / S), ph0 = Math.atan2(dy, dx);
    const u = Math.min(1, tau / tc), w = 1 - u, rho = 1 + (rho0 - 1) * Math.pow(w, 0.25);
    const dph = 26 * Math.pow(rho0, -1.5) * tc * 1.6 * (1 - Math.pow(w, 0.625)), ph = ph0 + dph;
    return { dx: L.cx + Math.cos(ph) * rho * S - sx, dy: L.cy + Math.sin(ph) * rho * S - sy, rot: dph, sc: Math.pow(rho / rho0, 0.45), op: 1 - sm(0.82, 1, u), red: sm(2.6, 1.15, rho) * sm(0, 0.2, tau) };
  }
  rebuildPull() {
    const root = this.heroTextRef.current, ov = this.pullRef.current; if (!root || !ov || this.reduced) return;
    const els = Array.from(root.querySelectorAll("[data-pull]")), all = [];
    els.forEach(el => all.push(el, ...el.querySelectorAll("*")));
    this.pullMO?.disconnect();
    all.forEach(e => { if (e._pv) { if (e.style.color === "transparent") e.style.color = e._pv.c; if (e.style.backgroundColor === "transparent") e.style.backgroundColor = e._pv.b; e._pv = null; } });
    const wrap = this.ibWrapRef.current; if (wrap) { wrap.style.transform = ""; wrap.style.opacity = ""; this.pullWO = {}; }
    const rb = root.getBoundingClientRect(), items = [], rg = document.createRange(), sty = new Map(), bgOf = new Map();
    this.pullO = { x: rb.left, y: rb.top - (this.heroTY || 0) };
    const bg = e => { if (!bgOf.has(e)) { const cs = getComputedStyle(e), b = cs.backgroundColor; bgOf.set(e, b && b !== "transparent" && !/rgba\(0, 0, 0, 0\)/.test(b) ? { c: b, pl: parseFloat(cs.paddingLeft) || 0, pr: parseFloat(cs.paddingRight) || 0 } : null); } return bgOf.get(e); };
    let wid = 0;
    els.forEach(el => {
      wid++; let base = 0;
      const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n;
      while ((n = tw.nextNode())) {
        const par = n.parentElement;
        if (!sty.has(par)) { const cs = getComputedStyle(par); sty.set(par, { st: `font-family:${cs.fontFamily};font-size:${cs.fontSize};font-weight:${cs.fontWeight};font-style:${cs.fontStyle}`, col: cs.color, rgb: (cs.color.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number) }); }
        let hl = null; for (let e = par; e && e !== el.parentElement; e = e.parentElement) { if (bg(e)) { hl = e; break; } }
        const s = n.nodeValue, sp = sty.get(par);
        for (let i = 0; i < s.length; i++) {
          if (/\s/.test(s[i])) { wid++; continue; }
          rg.setStart(n, i); rg.setEnd(n, i + 1); const r = rg.getClientRects()[0]; if (!r || !r.width) continue;
          items.push({ ch: s[i], x: r.left - rb.left, y: r.top - rb.top, w: r.width, h: r.height, st: sp.st, col: sp.col, rgb: sp.rgb, hl, wid, host: el, ti: base + i });
        }
        base += s.length;
      }
    });
    const blocks = [];
    items.forEach((it, k) => { if (!it.hl) return; const p0 = items[k - 1]; if (p0 && p0.hl === it.hl && Math.abs(p0.y - it.y) < 2) blocks[blocks.length - 1].iR = it; else blocks.push({ hl: it.hl, iL: it, iR: it }); });
    ov.textContent = "";
    const frag = document.createDocumentFragment();
    blocks.forEach(b => { const s = bg(b.hl), x0 = b.iL.x - s.pl, x1 = b.iR.x + b.iR.w + s.pr, el = document.createElement("span"); el.style.cssText = `position:absolute;left:${x0.toFixed(2)}px;top:${b.iL.y.toFixed(2)}px;width:${(x1 - x0).toFixed(2)}px;height:${b.iL.h.toFixed(2)}px;will-change:transform;background:${s.c}`; frag.appendChild(el); b.el = el; });
    items.forEach(it => {
      const sp = document.createElement("span"); sp.textContent = it.ch;
      sp.style.cssText = `position:absolute;left:${it.x.toFixed(2)}px;top:${it.y.toFixed(2)}px;width:${it.w.toFixed(2)}px;height:${it.h.toFixed(2)}px;line-height:${it.h.toFixed(2)}px;white-space:pre;will-change:transform;${it.st};color:${it.col}`;
      frag.appendChild(sp); it.el = sp; it.cx = it.x + it.w / 2; it.cy = it.y + it.h / 2;
    });
    ov.appendChild(frag);
    this.swapSetup(root, items, ov);
    if (wrap) { const r = wrap.getBoundingClientRect(); this.pullW = { cx: r.left - rb.left + r.width / 2, cy: r.top - rb.top + r.height / 2, h: r.height }; }
    all.forEach(e => { e._pv = { c: e.style.color, b: e.style.backgroundColor }; e.style.color = "transparent"; if (bgOf.get(e)) e.style.backgroundColor = "transparent"; });
    this.pullItems = items; this.pullBlocks = blocks; this.pullRank = false;
    if (!this.pullMO) this.pullMO = new MutationObserver(() => { this.pullDirty = true; });
    els.forEach(el => this.pullMO.observe(el, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["style"] }));
    if (!this.pullRO && window.ResizeObserver) { this.pullRO = new ResizeObserver(() => { this.pullDirty = true; }); this.pullRO.observe(root); }
    if (this.buildKF && this.H) this.buildKF(this.H, this.W);
  }
  swapSetup(root, items, ov) {
    this.swap = null;
    const NM = ["Claude Code", "Codex"], h1 = root.querySelector("h1[data-pull]"); if (!h1) return;
    const at = h1.textContent.indexOf(NM[0]); if (at < 0) return;
    const inA = it => it.host === h1 && it.ti >= at && it.ti < at + NM[0].length;
    const cl = h1.cloneNode(true); cl.removeAttribute("data-pull");
    Object.assign(cl.style, { position: "absolute", left: h1.offsetLeft + "px", top: h1.offsetTop + "px", width: h1.offsetWidth + "px", margin: "0", visibility: "hidden", pointerEvents: "none" });
    let tw = document.createTreeWalker(cl, NodeFilter.SHOW_TEXT), n, base = 0, ok = false;
    while ((n = tw.nextNode())) { const s = n.nodeValue; if (!ok && at >= base && at + NM[0].length <= base + s.length) { n.nodeValue = s.slice(0, at - base) + NM[1] + s.slice(at - base + NM[0].length); ok = true; } base += s.length; }
    if (!ok) return;
    root.appendChild(cl);
    const rb = root.getBoundingClientRect(), rg = document.createRange(), B = [];
    tw = document.createTreeWalker(cl, NodeFilter.SHOW_TEXT); base = 0;
    while ((n = tw.nextNode())) { const s = n.nodeValue; for (let i = 0; i < s.length; i++) { if (/\s/.test(s[i])) continue; rg.setStart(n, i); rg.setEnd(n, i + 1); const r = rg.getClientRects()[0]; if (r && r.width) B.push({ ch: s[i], ti: base + i, x: r.left - rb.left, y: r.top - rb.top, w: r.width, h: r.height }); } base += s.length; }
    cl.remove();
    const aName = items.filter(inA), aRest = items.filter(it => it.host === h1 && !inA(it));
    const bName = B.filter(g => g.ti >= at && g.ti < at + NM[1].length), bRest = B.filter(g => !(g.ti >= at && g.ti < at + NM[1].length));
    if (!aName.length || aRest.length !== bRest.length) return;
    aRest.forEach((it, k) => { it.dB = [bRest[k].x - it.x, bRest[k].y - it.y]; });
    aName.forEach(it => { it.nm = 1; });
    const ref = aName[0], bItems = bName.map(g => {
      const el = document.createElement("span"); el.textContent = g.ch;
      el.style.cssText = `position:absolute;left:${g.x.toFixed(2)}px;top:${g.y.toFixed(2)}px;width:${g.w.toFixed(2)}px;height:${g.h.toFixed(2)}px;line-height:${g.h.toFixed(2)}px;white-space:pre;opacity:0;will-change:transform,opacity;${ref.st};color:${ref.col}`;
      ov.appendChild(el);
      return { ...g, el, st: ref.st, col: ref.col, rgb: ref.rgb, hl: null, nm: 2, cx: g.x + g.w / 2, cy: g.y + g.h / 2 };
    });
    this.swap = { names: [aName, bItems], cur: 0, lay: 0, phase: "hold", t: 0, hold: 3.2 };
  }
  fall(s, dt) {
    for (let k = 0; k < 4; k++) {
      const r = Math.hypot(s.x, s.y), hh = dt / 4 * Math.max(0.03, Math.sqrt(Math.max(0, 1 - 0.95 / r))), ux = s.x / r, uy = s.y / r, g = 200 / Math.pow(Math.max(0.05, r - 0.4), 2), lt = 6 / (r * r * r);
      s.vx += (-g * ux - lt * uy - 0.9 * s.vx) * hh; s.vy += (-g * uy + lt * ux - 0.9 * s.vy) * hh;
      s.x += s.vx * hh; s.y += s.vy * hh;
    }
  }
  launch(x, y) {
    const r0 = Math.hypot(x, y) || 1, vc = Math.sqrt(200 * r0) / Math.max(0.3, r0 - 0.4), ux = x / r0, uy = y / r0;
    return { x, y, vx: (-uy * 0.38 - ux * 0.34) * vc, vy: (ux * 0.38 - uy * 0.34) * vc, r0, ph0: Math.atan2(y, x) };
  }
  fallLook(v, x, y, L, hx, hy) {
    const S = L.S, r = Math.hypot(x, y), ph = Math.atan2(y, x), str = 1 + 0.8 * sm(2.2, 1.05, r), sh = 0.4 + 0.6 * cl((r - 1) / Math.max(0.1, v.r0 - 1));
    return { g: [L.cx + x * S - hx, L.cy + y * S - hy, ph - v.ph0, sh], red: sm(v.r0 * 0.9, 1.3, r), st: [ph, str, 1 / Math.sqrt(str)], r };
  }
  swapStep(sw, L, dt, p, O, ty) {
    const S = L.S, Z = [0, 0, 0, 1], out = sw.names[sw.cur], inn = sw.names[1 - sw.cur], at = it => [O.x + it.cx, O.y + ty + it.cy];
    if (sw.phase === "hold") {
      if (p > 0.004 || document.hidden) return;
      sw.t += dt; if (sw.t < sw.hold) return;
      sw.phase = "swap"; sw.t = 0;
      out.map(it => { const [hx, hy] = at(it); return [it, Math.hypot(hx - L.cx, hy - L.cy)]; }).sort((u, v) => u[1] - v[1]).forEach(([it], k) => { it.sv = { rel: 0.3 + k * 0.05 }; });
      inn.forEach((it, k) => { it.sv = { at: 1.45 + k * 0.12 }; });
      return;
    }
    if (p > 0.004) { this.swapEnd(sw); return; }
    sw.t += dt; const t = sw.t; let busy = false;
    sw.lay = lerp(sw.cur, 1 - sw.cur, sm(0.6, 1.5, t));
    for (const it of out) {
      const v = it.sv; if (!v || v.done) continue; busy = true;
      const [hx, hy] = at(it);
      if (!v.s) {
        const u = cl((t - v.rel + 0.4) / 0.4), dx = L.cx - hx, dy = L.cy - hy, r = Math.hypot(dx, dy) || 1, g0 = this.gField(hx, hy, L, 0.16, 1, Math.max(it.w, it.h) / 2) || Z;
        it.sg = [g0[0] + dx / r * 7 * u * u, g0[1] + dy / r * 7 * u * u, 0, 1]; it.sop = 1; it.sred = 0; it.sst = [Math.atan2(dy, dx), 1 + 0.2 * u * u, 1];
        if (t >= v.rel) { v.s = this.launch((hx + it.sg[0] - L.cx) / S, (hy + it.sg[1] - L.cy) / S); v.age = 0; }
        continue;
      }
      this.fall(v.s, dt); v.age += dt;
      const lk = this.fallLook(v.s, v.s.x, v.s.y, L, hx, hy);
      it.sg = lk.g; it.sred = lk.red; it.sst = lk.st; it.sop = sm(1.0, 1.5, lk.r) * (1 - sm(2.2, 3, v.age));
      if (it.sop < 0.01) { v.done = true; it.sop = 0; }
    }
    for (const it of inn) {
      const v = it.sv; if (!v || v.done) continue; busy = true;
      if (t < v.at) { it.sg = [0, 0, 0, 1]; it.sop = 0; it.sst = null; continue; }
      const [hx, hy] = at(it);
      if (!v.path) {
        const g0 = this.gField(hx, hy, L, 0.16, 1, Math.max(it.w, it.h) / 2) || [0, 0], s = this.launch((hx + g0[0] - L.cx) / S, (hy + g0[1] - L.cy) / S), path = [];
        for (let k = 0; k < 240; k++) { path.push([s.x, s.y]); this.fall(s, 1 / 60); if (Math.hypot(s.x, s.y) < 1.08) break; }
        v.path = path; v.s = s; v.s.r0 = Math.hypot(path[0][0], path[0][1]); v.s.ph0 = Math.atan2(path[0][1], path[0][0]);
      }
      const n = v.path.length - 1, u = cl((t - v.at) / (n / 60 * 1.35)), fk = n * Math.pow(1 - u, 2.2), k0 = Math.floor(fk), fr = fk - k0;
      if (u >= 1 || fk <= 0.001) { v.done = true; it.sg = null; it.sst = null; continue; }
      const pa = v.path[k0], pb = v.path[Math.min(n, k0 + 1)];
      const lk = this.fallLook(v.s, pa[0] + (pb[0] - pa[0]) * fr, pa[1] + (pb[1] - pa[1]) * fr, L, hx, hy);
      it.sg = lk.g; it.sred = lk.red; it.sst = lk.st; it.sop = sm(1.0, 1.6, lk.r);
    }
    if (!busy) this.swapEnd(sw);
  }
  swapEnd(sw) {
    sw.names.forEach(set => set.forEach(it => { it.sv = null; it.sg = null; it.sst = null; }));
    if (sw.phase === "swap") sw.cur = 1 - sw.cur;
    sw.lay = sw.cur; sw.phase = "hold"; sw.t = 0; sw.hold = 4.5;
  }
  pullTick(p, time, now) {
    const L = this.lens0; if (this.reduced) return;
    if (!this.pullItems) { if (L && !this.pullWait) { this.pullWait = true; (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(() => { if (this.alive) this.rebuildPull(); }); } return; }
    if (!this.heroOn) return;
    if (this.pullDirty) { this.pullDirty = false; this.rebuildPull(); }
    const dt = Math.min(0.05, Math.max(0, (now - (this.pt || now)) / 1000)); this.pt = now;
    const items = this.pullItems, O = this.pullO, ty = this.heroTY || 0, Z = [0, 0, 0, 1], tau = L ? sm(0.008, 0.1, p) : 0, hlA = Math.round(sm(0, 0.2, tau) * 20) / 20, PW = this.pullW, sw = this.swap;
    if (L && !this.pullRank) {
      this.pullRank = true; let lo = 1e9, hi = 0; const all = sw ? [...items, ...sw.names[1]] : items, dist = (x, y) => Math.hypot(L.cx - O.x - x, L.cy - O.y - ty - y);
      all.forEach(it => { it.r0 = dist(it.cx, it.cy); lo = Math.min(lo, it.r0); hi = Math.max(hi, it.r0); });
      const tcOf = r => 0.22 + 0.78 * Math.pow(cl((r - lo) / Math.max(1, hi - lo)), 1.2);
      all.forEach(it => { it.tc = tcOf(it.r0); }); if (PW) PW.tc = tcOf(dist(PW.cx, PW.cy));
    }
    if (sw && L) this.swapStep(sw, L, dt, p, O, ty);
    const lay = sw ? sw.lay : 0;
    const put = (el, g, o, op, col, bgc, st) => {
      const key = Math.round(g[0] * 8) + ":" + Math.round(g[1] * 8) + ":" + Math.round(g[2] * 1000) + ":" + Math.round(g[3] * 1000) + ":" + (op * 100 | 0) + ":" + (col || "") + ":" + (bgc || "") + ":" + (st ? (st[0] * 100 | 0) + "," + (st[1] * 100 | 0) : "");
      if (o.k === key) return; o.k = key;
      el.style.transform = st ? `translate(${g[0].toFixed(2)}px,${g[1].toFixed(2)}px) rotate(${st[0].toFixed(4)}rad) scale(${st[1].toFixed(3)},${st[2].toFixed(3)}) rotate(${(g[2] - st[0]).toFixed(4)}rad) scale(${g[3].toFixed(4)})` : g[0] || g[1] || g[2] || g[3] !== 1 ? `translate(${g[0].toFixed(2)}px,${g[1].toFixed(2)}px) rotate(${g[2].toFixed(4)}rad) scale(${g[3].toFixed(4)})` : "";
      el.style.opacity = op < 1 ? op.toFixed(2) : "";
      if (col !== undefined) el.style.color = col;
      if (bgc !== undefined) el.style.background = bgc;
    };
    const tint = (it, red) => { const c = it.rgb; return red > 0 ? `rgb(${Math.round(c[0] + (255 - c[0]) * red)},${Math.round(c[1] + (143 - c[1]) * red)},${Math.round(c[2] + (63 - c[2]) * red)})` : it.col; };
    const rest = (it, lx, lyy) => {
      if (!L) return { g: [lx, lyy, 0, 1], op: 1, red: 0 };
      const sx = O.x + it.cx + lx, sy = O.y + ty + it.cy + lyy, g0 = this.gField(sx, sy, L, 0.16, 1, Math.max(it.w, it.h) / 2) || Z;
      if (tau <= 0) return { g: [lx + g0[0], lyy + g0[1], 0, 1], op: 1, red: 0 };
      const q = this.inspiral(sx + g0[0], sy + g0[1], L, it.tc || 1, tau);
      return { g: [lx + g0[0] + q.dx, lyy + g0[1] + q.dy, q.rot, q.sc], op: q.op, red: Math.round(q.red * 20) / 20 };
    };
    for (const it of items) {
      if (it.nm) continue;
      const r = rest(it, it.dB ? it.dB[0] * lay : 0, it.dB ? it.dB[1] * lay : 0);
      it.g = r.g; put(it.el, r.g, it, r.op, tint(it, r.red), it.hl ? (hlA > 0 ? `rgba(255,143,63,${hlA})` : "") : undefined);
    }
    if (sw) sw.names.forEach((set, s) => set.forEach(it => {
      if (it.sg) { put(it.el, it.sg, it, it.sop, tint(it, Math.round((it.sred || 0) * 20) / 20), undefined, it.sst); return; }
      if (sw.phase === "hold" && s !== sw.cur) { put(it.el, Z, it, 0); return; }
      const r = rest(it, 0, 0); put(it.el, r.g, it, r.op, tint(it, r.red));
    }));
    for (const b of this.pullBlocks || []) {
      const a = b.iL, c = b.iR, ga = a.g || Z, gc = c.g || Z;
      let g = [ga[0], ga[1], 0, 1];
      if (a !== c) { const vx = c.cx - a.cx, vy = c.cy - a.cy, wx = vx + gc[0] - ga[0], wy = vy + gc[1] - ga[1]; g = [(ga[0] + gc[0]) / 2, (ga[1] + gc[1]) / 2, Math.atan2(wy, wx) - Math.atan2(vy, vx), Math.hypot(wx, wy) / Math.max(1, Math.hypot(vx, vy))]; }
      put(b.el, g, b, 1 - hlA);
    }
    const wrap = this.ibWrapRef.current;
    if (wrap && PW) {
      let g = Z, op = 1;
      if (L) { const sx = O.x + PW.cx, sy = O.y + ty + PW.cy; g = this.gField(sx, sy, L, 0.1, 1, PW.h / 2) || Z; if (tau > 0) { const q = this.inspiral(sx + g[0], sy + g[1], L, PW.tc || 1, tau); g = [g[0] + q.dx, g[1] + q.dy, q.rot, q.sc]; op = q.op; } }
      put(wrap, g, this.pullWO || (this.pullWO = {}), op);
    }
  }
  ibInit() {
    this.ibs = [[this.ibRef, this.ibCanvasRef, this.ibCellRef, true], [this.ib2Ref, this.ib2CanvasRef, this.ib2CellRef, false]].map(([b, c, cell, hero]) => ({ b, c, cell, hero, t: 0, hv: 0, n: 0 }));
    const loop = now => { this.ibRaf = requestAnimationFrame(loop); for (const o of this.ibs) { try { this.ibDraw(o, now); } catch (e) { if (!this.ibErr) { this.ibErr = true; console.error("install box failed", e); } } } };
    this.ibRaf = requestAnimationFrame(loop);
  }
  ibSeed(o, W, H) {
    const R = Math.random;
    o.dust = Array.from({ length: Math.round(Math.min(70, W / 6)) }, () => ({ x: R() * W, y: R() * H, al: 0.14 + R() * 0.3, em: R() < 0.16, s: 0.7 + R() * 0.8, v: 0.5 + R(), ph: R() * 6.283 }));
    o.box = this.ibRR(0, 0, W, H, 12, 240);
  }
  ibRR(x0, y0, w, h, rad, n) {
    rad = Math.max(0.5, Math.min(rad, w / 2, h / 2));
    const tw = w - 2 * rad, th = h - 2 * rad, q = Math.PI * rad / 2, L = 2 * tw + 2 * th + 4 * q, pts = [];
    for (let i = 0; i < n; i++) {
      let s = i / n * L, a;
      if (s < tw) { pts.push([x0 + rad + s, y0]); continue; } s -= tw;
      if (s < q) { a = -Math.PI / 2 + s / rad; pts.push([x0 + w - rad + Math.cos(a) * rad, y0 + rad + Math.sin(a) * rad]); continue; } s -= q;
      if (s < th) { pts.push([x0 + w, y0 + rad + s]); continue; } s -= th;
      if (s < q) { a = s / rad; pts.push([x0 + w - rad + Math.cos(a) * rad, y0 + h - rad + Math.sin(a) * rad]); continue; } s -= q;
      if (s < tw) { pts.push([x0 + w - rad - s, y0 + h]); continue; } s -= tw;
      if (s < q) { a = Math.PI / 2 + s / rad; pts.push([x0 + rad + Math.cos(a) * rad, y0 + h - rad + Math.sin(a) * rad]); continue; } s -= q;
      if (s < th) { pts.push([x0, y0 + h - rad - s]); continue; } s -= th;
      a = Math.PI + Math.min(s, q) / rad; pts.push([x0 + rad + Math.cos(a) * rad, y0 + rad + Math.sin(a) * rad]);
    }
    return pts;
  }
  ibStrain(s) {
    if (s <= 0) return 0;
    const Tc = 0.6, Tm = 0.58, f0 = 3.2, A0 = 0.014, ph = q => 2 * Math.PI * f0 * Tc * 1.6 * (1 - Math.pow(q, 0.625));
    if (s < Tm) { const q = 1 - s / Tc, f = f0 * Math.pow(q, -0.375); return A0 * Math.pow(f / f0, 2 / 3) * Math.sin(ph(q)); }
    const q = 1 - Tm / Tc, fm = f0 * Math.pow(q, -0.375);
    return A0 * Math.pow(fm / f0, 2 / 3) * Math.exp(-(s - Tm) / 0.13) * Math.sin(ph(q) + 2 * Math.PI * fm * 1.1 * (s - Tm));
  }
  ibDraw(o, now) {
    const cv = o.c.current, btn = o.b.current, cell = o.cell.current; if (!cv || !btn || !cell) return;
    const dt = Math.min(0.05, (now - (o.last || now)) / 1000); o.last = now;
    const P = this.p || 0; if ((o.hero ? P > 0.08 : P < 0.92) || document.hidden) return;
    if (!o.W || o.n++ % 24 === 0) { o.W = btn.offsetWidth; o.H = btn.offsetHeight; o.ex = cell.offsetLeft; o.cx = cell.offsetLeft + cell.offsetWidth / 2; const r = btn.getBoundingClientRect(); o.sx = r.left + r.width / 2; o.sy = r.top + r.height / 2; }
    const W = o.W, H = o.H, M = 28, dpr = Math.min(2, window.devicePixelRatio || 1); if (!W || !H) return;
    if (W !== o.cw || H !== o.ch || dpr !== o.dpr) { o.cw = W; o.ch = H; o.dpr = dpr; cv.width = Math.round((W + 2 * M) * dpr); cv.height = Math.round((H + 2 * M) * dpr); this.ibSeed(o, W, H); o.drawn = false; }
    const chirp = o.c0 ? (now - o.c0) / 1000 : -1;
    if (this.reduced && o.drawn && chirp < 0) return;
    o.drawn = true;
    o.hv += ((o.hover ? 1 : 0) - o.hv) * Math.min(1, dt * 7); if (!this.reduced) o.t += dt;
    const L = o.hero ? this.lens0 : this.lens1; let ux = 0.97, uy = -0.24;
    if (L) { const vx = L.cx - o.sx, vy = L.cy - o.sy, r = Math.hypot(vx, vy) || 1; ux = vx / r; uy = vy / r; }
    const t = o.t, hv = o.hv, ctx = cv.getContext("2d"), cx0 = o.cx, cy0 = H / 2;
    const hAt = (x, y) => (chirp < 0 ? 0 : this.ibStrain(chirp - Math.hypot(x - cx0, y - cy0) / 900));
    const warp = (x, y) => { const h = hAt(x, y); return [x + 0.5 * h * (x - cx0), y - 0.5 * h * (y - cy0)]; };
    const path = pts => { ctx.beginPath(); pts.forEach(([x, y], i) => { const q = warp(x, y); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); ctx.closePath(); };
    ctx.setTransform(dpr, 0, 0, dpr, dpr * M, dpr * M); ctx.clearRect(-M, -M, W + 2 * M, H + 2 * M);
    path(o.box); ctx.fillStyle = "#0B0C0F"; ctx.fill();
    ctx.save(); ctx.clip();
    const ex = W / 2 + ux * W / 2, ey = H / 2 + uy * H / 2, br = 0.5 + 0.5 * Math.sin(t * 1.1);
    const gl = ctx.createRadialGradient(ex, ey, 0, ex, ey, Math.max(W, H) * 0.55); gl.addColorStop(0, `rgba(255,143,63,${(0.15 + 0.06 * br + 0.1 * hv).toFixed(3)})`); gl.addColorStop(1, "rgba(255,143,63,0)"); ctx.fillStyle = gl; ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = "lighter";
    for (const d of o.dust) {
      if (!this.reduced) { const sp = (10 + 16 * hv) * d.v, cw = Math.sin(t * 0.8 + d.ph) * 4; d.x += (ux * sp - uy * cw) * dt; d.y += (uy * sp + ux * cw) * dt; }
      if (d.x < -2) d.x += W + 4; else if (d.x > W + 2) d.x -= W + 4;
      if (d.y < -2) d.y += H + 4; else if (d.y > H + 2) d.y -= H + 4;
      const lit = Math.max(0, ((d.x - W / 2) * ux + (d.y - H / 2) * uy) / (Math.abs(ux) * W / 2 + Math.abs(uy) * H / 2 || 1)), al = d.al * (0.55 + 0.75 * lit), q = warp(d.x, d.y);
      ctx.fillStyle = d.em ? `rgba(255,143,63,${Math.min(1, al * 1.3).toFixed(3)})` : `rgba(237,233,226,${al.toFixed(3)})`;
      ctx.fillRect(q[0] - d.s / 2, q[1] - d.s / 2, d.s, d.s);
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.lineWidth = 1; ctx.strokeStyle = "rgba(237,233,226,0.1)"; ctx.beginPath(); for (let i = 0; i <= 24; i++) { const q = warp(o.ex, i / 24 * H); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); } ctx.stroke();
    ctx.restore();
    const flash = chirp > 0 ? band(chirp, 0.45, 0.85, 0.1) : 0;
    path(o.box); ctx.lineWidth = 1; ctx.strokeStyle = `rgba(237,233,226,${((o.hero ? 0.16 : 0.26) + 0.3 * hv).toFixed(3)})`; ctx.stroke();
    const rim = ctx.createLinearGradient(W / 2 - ux * W / 2, H / 2 - uy * H / 2, ex, ey);
    rim.addColorStop(0, "rgba(255,143,63,0)"); rim.addColorStop(1, `rgba(255,143,63,${Math.min(1, 0.55 + 0.25 * br + 0.3 * hv).toFixed(3)})`);
    path(o.box); ctx.lineWidth = 1.25; ctx.strokeStyle = rim; ctx.stroke();
    if (flash > 0.01) { path(o.box); ctx.strokeStyle = `rgba(255,143,63,${(0.75 * flash).toFixed(3)})`; ctx.stroke(); }
    if (chirp >= 0) {
      if (!o.chars) { const bb = btn.getBoundingClientRect(), k = bb.width / (W || bb.width); o.chars = Array.from(btn.querySelectorAll("[data-ch]")).map(s => { const r = s.getBoundingClientRect(); return { s, x: (r.left + r.width / 2 - bb.left) / k, y: (r.top + r.height / 2 - bb.top) / k }; }); }
      const done = chirp > 1.5;
      for (const c of o.chars) { const h = done ? 0 : hAt(c.x, c.y); c.s.style.transform = h ? `translate(${(0.5 * h * (c.x - cx0)).toFixed(2)}px,${(-0.5 * h * (c.y - cy0)).toFixed(2)}px)` : ""; }
      if (done) { o.c0 = 0; o.chars = null; }
    }
  }
  ibChirp(i) {
    const o = this.ibs && this.ibs[i]; if (!o || this.reduced) return;
    o.c0 = performance.now(); o.chars = null;
  }
  winView(w, i, phone) {
    const sk = w.sk, k = w.kind;
    const BASE = { cli: [440, 300], dec: [380, 300], commit: [430, 310], pr: [380, 300], cal: [190, 170], msg: [360, 290], moment: [300, 250], wall: [1432, 496], pill: [360, 300] };
    let width = BASE[sk][phone ? 1 : 0];
    if (k === "center") width = phone ? 340 : 600; else if (k === "file") width = phone ? 340 : 560; else if (k === "note") width = phone ? 260 : 270; else if (k === "dec") width = phone ? 290 : 360; else if (k === "stair" && w.title) width = phone ? 320 : 480; else if (k === "priv") width = phone ? 300 : 460; else if (k === "tess" && w.id === "desk") width = phone ? 320 : 460; else if (k === "co") width = w.id === "ans" ? (phone ? 330 : 760) : w.id === "ana" ? (phone ? 300 : 380) : 300; else if (k !== "corr" && sk === "cli") width = phone ? 300 : 420;
    const q = w.q || "", noOpen = sk === "wall" || sk === "pill";
    return {
      i: String(i), width: width + "px", cursor: noOpen ? "default" : "pointer",
      isCli: sk === "cli", isDec: sk === "dec", isCommit: sk === "commit", isPr: sk === "pr", isCal: sk === "cal", isMsg: sk === "msg", isMoment: sk === "moment", isWall: sk === "wall", isPill: sk === "pill", hang: k === "life",
      hasTag: !!w.hasTag, tagA: w.tagA || "", tagB: w.tagB || "",
      rad: ({ cli: 12, dec: 6, commit: 12, pr: 12, cal: 12, msg: 22, moment: 8, wall: 16, pill: 999 })[sk] + "px",
      title: w.title || "claude · ~/" + w.p, date: w.date, dateColor: w.dc || (w.hit ? EMBER : "#8E8A83"),
      fs: k === "center" ? "14px" : "12.5px", caret: k === "center" || k === "corr" ? 1 : 0,
      lines: sk === "cli" ? w.lines.map(toLine) : [],
      showFooter: sk === "cli" && !w.hasTag && w.lines.some(([role]) => role === "c") &&
        ["c", "t"].includes(w.lines.at(-1)[0]),
      q, qfs: q.length < 36 ? "29px" : q.length < 58 ? "24px" : "21px", proj: w.p, time: w.time || "", sha: w.sha || "", msg: w.msg || "", num: w.num || "", t: w.t || "", st: w.st || "", diff: w.diff || "", wd: w.wd, day: w.day, mon: w.mon, ev: w.ev || "", reply: w.reply || "", hasReply: !!w.reply,
      months: sk === "wall" ? WALL : [], wallDir: phone ? "column" : "row", wallGap: phone ? "26px" : "40px",
      open: noOpen ? undefined : () => this.setState({ open: i }),
    };
  }
  render() {
    const { copied, phone, open } = this.state, mw = open >= 0 ? WINDOWS[open] : null;
    const modal = mw ? { title: mw.title || "claude · ~/" + mw.p, date: mw.date, lines: mw.lines.map(toLine) } : null;
    const copyLabel = copied ? UI.copied : UI.copy;
    const copyInstall = e => {
      e?.stopPropagation?.();
      const txt = UI.install.join("\n");
      try { navigator.clipboard.writeText(txt).catch(() => {}); } catch (err) {}
      this.setState({ copied: true }); this.ibChirp(e && e.currentTarget === this.ib2Ref.current ? 1 : 0);
      clearTimeout(this.copyT);
      this.copyT = setTimeout(() => this.setState({ copied: false }), 1600);
    };
    const mono = "font-family:'Fragment Mono',monospace;";
    const labelCol = hov => (copied ? "#FF8F3F" : hov ? "#EDE9E2" : "#8E8A83");
    const installBox = (ref, canvasRef, cellRef, hov, enter, leave, extra) => (
      <button ref={ref} onClick={copyInstall} aria-label={copyLabel + ": " + UI.install.join("; ")} onMouseEnter={enter} onMouseLeave={leave} className="ib-install" style={S("all:unset;box-sizing:border-box;cursor:pointer;position:relative;" + extra + "display:flex;align-items:stretch;max-width:100%;border-radius:12px;background:#0B0C0F;color:#EDE9E2;" + mono + "font-size:clamp(11.5px,0.95vw,13px);line-height:1.8;text-align:left")}>
        <canvas ref={canvasRef} aria-hidden="true" style={S("position:absolute;left:-28px;top:-28px;width:calc(100% + 56px);height:calc(100% + 56px);pointer-events:none")} />
        <span style={S("position:relative;flex:1;min-width:0;padding:13px 6px 13px 18px;display:flex;flex-direction:column")}>
          {IB_LINES.map((ln, li) => (
            <span key={li} style={S("display:block")}><span data-ch="1" style={S("display:inline-block;white-space:pre;color:#FF8F3F")}>{"$ "}</span>{ln.words.map((wd, wi) => (
              <React.Fragment key={wi}><span style={S("white-space:nowrap")}>{wd.chars.map((c, ci) => <span key={ci} data-ch="1" style={S("display:inline-block")}>{c.ch}</span>)}</span><span>{wd.sp}</span></React.Fragment>
            ))}</span>
          ))}
        </span>
        <span ref={cellRef} style={S("position:relative;flex:none;min-width:80px;display:flex;align-items:center;justify-content:center;padding:0 16px;font-size:11px;line-height:1;letter-spacing:0.12em;color:" + labelCol(hov))}>{copyLabel}</span>
      </button>
    );
    const ibHover = (k, on) => () => { if (this.ibs) this.ibs[k].hover = on; this.setState({ [k ? "ib2Hov" : "ibHov"]: on }); };
    return (
      <div ref={this.rootRef} style={S("position:relative;background:var(--bg,#F4F2EE);color:var(--fg,#0E0D0C)")}>
        <div ref={this.scrollRef} style={S("position:relative;height:3780vh")}>
          <div style={S("position:sticky;top:0;height:100vh;overflow:hidden;background:var(--bg,#F4F2EE)")}>
            <div ref={this.hostRef} style={S("position:absolute;inset:0")} />

            <div ref={this.viewRef} style={S("position:absolute;inset:0;overflow:hidden")}>
              <div ref={this.camRef} style={S("position:absolute;left:0;top:0;width:100%;height:100%;transform-style:preserve-3d;pointer-events:none")}>
                {WINDOWS.map((w, i) => (
                  <Window key={i} v={this.winView(w, i, phone)} onOpen={() => this.setState({ open: i })} />
                ))}
              </div>
            </div>

            <div ref={this.heroRef} style={S(`position:absolute;inset:0;display:flex;flex-direction:column;justify-content:${phone ? "flex-end" : "center"};padding:96px clamp(20px,6vw,96px) ${phone ? "76px" : "80px"};pointer-events:none;color:#0E0D0C`)}>
              <div ref={this.heroTextRef} style={S("position:relative;max-width:720px;pointer-events:auto")}>
                <div data-pull="1" style={S(mono + "font-size:12px;letter-spacing:0.14em;color:#5F5B55")}>{UI.hero.kicker}</div>
                <h1 data-pull="1" style={S("margin:18px 0 0;font-weight:600;font-size:clamp(44px,6.4vw,98px);line-height:0.98;letter-spacing:-0.05em;text-wrap:balance")}>{UI.hero.titleA}<span style={S("background:#FF8F3F;padding:0 0.08em;-webkit-box-decoration-break:clone;box-decoration-break:clone")}>{UI.hero.titleB}</span></h1>
                <p data-pull="1" style={S("margin:24px 0 0;max-width:30em;font-size:clamp(16px,1.3vw,19px);line-height:1.55;font-weight:400;color:#5F5B55;text-wrap:pretty")}>{UI.hero.body}</p>
                <div ref={this.ibWrapRef} style={S("margin-top:30px;display:flex;flex-direction:column;gap:12px;align-items:flex-start;transform-origin:50% 50%")}>
                  {installBox(this.ibRef, this.ibCanvasRef, this.ibCellRef, this.state.ibHov, ibHover(0, true), ibHover(0, false), "")}
                  <div data-pull="1" style={S(mono + "font-size:12px;color:#5F5B55")}>
                    <span style={{ color: "#167447" }}>{UI.hero.mark}</span> {UI.hero.note}
                  </div>
                </div>
                <div ref={this.pullRef} aria-hidden="true" style={S("position:absolute;left:0;top:0;width:0;height:0;pointer-events:none")} />
              </div>
              <div ref={this.fallCueRef} style={S("position:absolute;left:50%;bottom:24px;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px;" + mono + "font-size:11px;letter-spacing:0.14em;color:#5F5B55;white-space:nowrap")}>
                <span>{UI.hero.scrollIn}</span>
                <span style={S("animation:nudge 1.8s ease-in-out infinite")}>↓</span>
              </div>
            </div>

            {CAPTIONS.map((c, i) => (
              <div key={i} data-cap={i} style={S(`position:absolute;left:clamp(20px,6vw,96px);top:${phone ? "84px" : "auto"};bottom:${phone ? "auto" : "clamp(110px,16vh,150px)"};max-width:min(460px,calc(100vw - 16px));padding:18px 20px;margin:0 0 -18px -20px;border-radius:16px;background:color-mix(in srgb,var(--bg) 80%,transparent);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);opacity:0;pointer-events:none`)}>
                <div style={S(mono + "font-size:12px;letter-spacing:0.14em;color:var(--acc)")}>{c.num}</div>
                <h2 style={S("margin:12px 0 0;font-weight:600;font-size:clamp(28px,3.2vw,46px);line-height:1.04;letter-spacing:-0.04em;text-wrap:balance;color:var(--fg)")}>{c.title}</h2>
                <p style={S("margin:14px 0 0;font-size:15.5px;line-height:1.6;font-weight:400;color:var(--mut);text-wrap:pretty")}>{c.body}</p>
              </div>
            ))}

            <div ref={this.cueRef} style={S(`position:absolute;left:50%;bottom:${phone ? "28px" : "24px"};transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px;` + mono + "font-size:11px;letter-spacing:0.14em;color:var(--mut);white-space:nowrap;opacity:0;pointer-events:none")}>
              <span>{UI.keepScrolling}</span>
              <span style={S("animation:nudge 1.8s ease-in-out infinite")}>↓</span>
            </div>
            <div ref={this.barRef} style={S("position:absolute;left:0;top:0;width:100%;height:2px;transform-origin:left;transform:scaleX(0);background:var(--acc);z-index:26;pointer-events:none")} />

            <div ref={this.searchRef} style={S("position:absolute;left:50%;bottom:clamp(20px,5vh,44px);transform:translateX(-50%);width:min(560px,calc(100vw - 32px));opacity:0;pointer-events:none")}>
              <div style={S("display:flex;align-items:center;gap:12px;height:56px;padding:0 16px;border-radius:14px;border:1.5px solid #FF8F3F;background:#FFFFFF;box-shadow:0 0 0 5px rgba(255,143,63,0.14),0 24px 60px -24px rgba(184,72,13,0.45)")}>
                <span style={S(mono + "font-size:16px;color:#B8480D")}>›</span>
                <span style={S("flex:1;min-width:0;display:flex;align-items:center;" + mono + "font-size:15px;color:#0E0D0C;white-space:nowrap;overflow:hidden")}><span ref={this.inputRef} /><span style={S("flex:none;width:8px;height:16px;margin-left:2px;background:#FF8F3F;animation:blink 1s steps(1) infinite")} /></span>
                <span ref={this.countRef} style={S("flex:none;white-space:nowrap;" + mono + "font-size:10.5px;letter-spacing:0.12em;color:#5F5B55")} />
              </div>
            </div>

            <div ref={this.s2Ref} style={S("position:absolute;left:50%;bottom:clamp(20px,5vh,44px);transform:translateX(-50%);width:min(560px,calc(100vw - 32px));opacity:0;pointer-events:none")}>
              <div style={S("display:flex;align-items:center;gap:12px;height:56px;padding:0 16px;border-radius:14px;border:1.5px solid #FF8F3F;background:#FFFFFF;box-shadow:0 0 0 5px rgba(255,143,63,0.14),0 24px 60px -24px rgba(0,0,0,0.6)")}>
                <span style={S(mono + "font-size:16px;color:#B8480D")}>›</span>
                <span style={S("flex:1;min-width:0;display:flex;align-items:center;" + mono + "font-size:15px;color:#0E0D0C;white-space:nowrap;overflow:hidden")}><span ref={this.s2TextRef} /><span style={S("flex:none;width:8px;height:16px;margin-left:2px;background:#FF8F3F;animation:blink 1s steps(1) infinite")} /></span>
                <span ref={this.s2CountRef} style={S("flex:none;white-space:nowrap;" + mono + "font-size:10.5px;letter-spacing:0.12em;color:#5F5B55")} />
              </div>
            </div>

            <div ref={this.endRef} style={S("position:absolute;inset:0;display:flex;align-items:flex-end;justify-content:center;padding:96px 20px clamp(40px,11vh,110px);text-align:center;opacity:0;pointer-events:none")}>
              <div style={S("max-width:660px;display:flex;flex-direction:column;align-items:center")}>
                <h2 style={S("margin:0;font-weight:600;font-size:clamp(34px,4.6vw,68px);line-height:1;letter-spacing:-0.045em;text-wrap:balance;color:#EDE9E2")}>{UI.end.titleA}<span style={S("color:#FF8F3F")}>{UI.end.titleB}</span></h2>
                <p style={S("margin:20px 0 0;font-size:17px;line-height:1.6;font-weight:300;color:#A8A49C")}>{UI.end.body}</p>
                {installBox(this.ib2Ref, this.ib2CanvasRef, this.ib2CellRef, this.state.ib2Hov, ibHover(1, true), ibHover(1, false), "margin-top:30px;")}
                <button className="hv-rewind" onClick={this.rewind} style={S("all:unset;box-sizing:border-box;cursor:pointer;margin-top:16px;display:flex;align-items:center;gap:10px;padding:10px 18px;border-radius:999px;border:1px solid rgba(237,233,226,0.22);" + mono + "font-size:11.5px;letter-spacing:0.16em;color:#EDE9E2;white-space:nowrap;transition:border-color .2s,color .2s")}><span style={S("color:#FF8F3F")}>◀◀</span>{UI.end.rewind}</button>
                <div style={S(mono + "margin-top:30px;font-size:12px;line-height:1.7;color:#8E8A83")}>
                  <div>{UI.end.work}</div>
                  <a href={UI.end.licenceUrl} style={S("color:#EDE9E2;text-decoration:underline;text-underline-offset:3px")}>{UI.end.licence}</a>
                  <div><a href={REPO_URL} style={S("color:#EDE9E2;text-decoration:underline;text-underline-offset:3px")}>{UI.end.github}</a></div>
                </div>
              </div>
            </div>

            <div ref={this.rwRef} style={S("position:absolute;inset:0;z-index:25;pointer-events:none;opacity:0;visibility:hidden;overflow:hidden")}>
              <div ref={this.rwScanRef} style={S("position:absolute;inset:-8px 0;background:repeating-linear-gradient(0deg,rgba(128,128,128,0.16) 0 1px,transparent 1px 4px)")} />
              <div data-band="1" style={S("position:absolute;left:0;right:0;top:30%;height:6px;background:linear-gradient(90deg,transparent,rgba(255,143,63,0.55) 30%,rgba(255,255,255,0.5) 62%,transparent)")} />
              <div data-band="1" style={S("position:absolute;left:0;right:0;top:62%;height:14px;background:linear-gradient(90deg,transparent 5%,rgba(255,255,255,0.4) 40%,rgba(255,143,63,0.5) 75%,transparent)")} />
              <div data-band="1" style={S("position:absolute;left:0;right:0;top:80%;height:3px;background:linear-gradient(90deg,rgba(255,143,63,0.6),transparent 70%)")} />
              <div style={S("position:absolute;left:clamp(20px,3vw,44px);top:84px;display:flex;align-items:center;gap:10px;" + mono + "font-size:13px;letter-spacing:0.2em;color:var(--fg)")}><span style={S("color:#FF8F3F;animation:blink .8s steps(1) infinite")}>◀◀</span>{UI.rewind}</div>
              <div ref={this.rwHudRef} style={S("position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center")}>
                <div ref={this.rwDateRef} style={S("font-weight:300;font-size:clamp(56px,10vw,156px);line-height:0.9;letter-spacing:-0.055em;color:var(--fg);text-shadow:0 0 50px var(--bg)")}>TUE 27 OCT</div>
                <div ref={this.rwClockRef} style={S(mono + "font-size:14px;letter-spacing:0.22em;color:var(--mut)")}>14:02:37</div>
              </div>
            </div>

            {modal && (
              <div onClick={this.closeModal} style={S("position:absolute;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(3,3,4,0.72)")}>
                <div style={S("width:min(720px,100%);border-radius:14px;border:1px solid rgba(255,143,63,0.6);background:#0A0B0E;box-shadow:0 40px 120px -30px rgba(255,143,63,0.35);overflow:hidden")}>
                  <div style={S("display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-bottom:1px solid rgba(237,233,226,0.08);" + mono + "font-size:11.5px;color:#A8A49C")}><span>{modal.title} · {modal.date}</span><span style={S("color:#EDE9E2")}>{UI.modalClose}</span></div>
                  <div ref={this.modalRef} style={S("padding:18px 20px 22px;" + mono + "font-size:14px;line-height:1.75")}>
                    {modal.lines.map((l, i) => (
                      <div key={i} data-ml="1" data-ty={l.ty} data-tx={l.t} style={S(`display:grid;grid-template-columns:20px minmax(0,1fr);gap:6px;padding:2px 6px;margin:0 -6px;border-radius:4px;background:${l.bg};color:${l.color}`)}><span style={S(`color:${l.symColor}`)}>{l.sym}</span><span><span data-h="1" /><span data-c="1" style={S("display:none;width:8px;height:15px;margin-left:2px;vertical-align:-2px;background:#FF8F3F;animation:blink 1s steps(1) infinite")} /><span data-r="1" style={S("visibility:hidden")}>{l.t}</span></span></div>
                    ))}
                    <div data-mend="1" style={S("margin:2px 0 0 26px;width:8px;height:15px;background:#FF8F3F;animation:blink 1s steps(1) infinite;opacity:0")} />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <header style={S("position:fixed;left:0;right:0;top:0;z-index:30;height:64px;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 clamp(20px,3vw,44px);background:linear-gradient(var(--bg,#F4F2EE),transparent);pointer-events:none")}>
          <a href="#" onClick={this.rewind} style={S("display:flex;align-items:center;gap:4px;font-weight:700;font-size:20px;letter-spacing:-0.04em;color:var(--fg,#0E0D0C);pointer-events:auto")}>memhole<span style={S("display:inline-block;width:9px;height:18px;background:var(--logo,#FF8F3F)")} /></a>
          <nav style={S("display:flex;gap:clamp(14px,2.4vw,28px);font-size:14px;pointer-events:auto")}>
            <a href="/docs/" style={S("color:var(--mut,#5F5B55)")}>{UI.nav.docs}</a>
            <a href="/blog/" style={S("color:var(--mut,#5F5B55)")}>{UI.nav.blog}</a>
            <a href={REPO_URL} style={S("color:var(--mut,#5F5B55)")}>{UI.nav.github}</a>
          </nav>
        </header>
      </div>
    );
  }
}
