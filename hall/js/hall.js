import * as THREE from './three.module.min.js';

/* ================= 配置与数据 ================= */
const SB = 'https://kcthejkzkafucfbxsixs.supabase.co';
const KEY = 'sb_publishable_1BmprGWRpClNjXSHVRyO6A_Pwim2lYz';
const CURATE = new URLSearchParams(location.search).has('curate');
const USER = (() => { try { return JSON.parse(localStorage.getItem('user') || 'null'); } catch (_) { return null; } })();
let authToken = (USER && USER.jwt) || KEY;

const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const r3 = (v) => Math.round(Number(v || 0) * 1000) / 1000;
const numOr = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const uid = (p) => p + Math.random().toString(36).slice(2, 7) + Date.now().toString(36).slice(-3);
const fmtDate = (d) => { if (!d) return ''; const m = String(d).slice(0, 10); return m ? m.replace(/-/g, '.') : ''; };
const rotXZ = (x, z, rot) => { const c = Math.cos(rot), s = Math.sin(rot); return [x * c + z * s, -x * s + z * c]; };

async function refreshSession() {
  if (!USER || !USER.refresh) return false;
  try {
    const r = await fetch(`${SB}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: USER.refresh }),
    });
    if (!r.ok) return false;
    const j = await r.json();
    if (!j.access_token) return false;
    USER.jwt = j.access_token;
    USER.refresh = j.refresh_token || USER.refresh;
    authToken = j.access_token;
    try { localStorage.setItem('user', JSON.stringify(USER)); } catch (_) { /* 忽略 */ }
    return true;
  } catch (_) { return false; }
}

async function api(q, opts = {}) {
  const send = () => {
    const headers = { apikey: KEY, Authorization: 'Bearer ' + authToken };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.prefer) headers.Prefer = opts.prefer;
    return fetch(`${SB}/rest/v1/${q}`, {
      method: opts.method || 'GET', headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  };
  let res = await send();
  if (res.status === 401 && USER && USER.refresh) {
    if (await refreshSession()) res = await send();
  }
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const txt = await res.text();
  if (!txt) return null;
  try { return JSON.parse(txt); } catch (_) { return null; }
}

const fileUrl = (p) => `${SB}/storage/v1/object/public/uploads/` + String(p || '').split('/').map(encodeURIComponent).join('/');

async function fetchData() {
  const [works, files, profiles, posts] = await Promise.all([
    api('works?select=id,title,body,tags,shot_at,created_at,owner,batch_id,view_count&is_hidden=eq.false&order=sort_at.desc&limit=300'),
    api('files?select=id,name,path,thumb_path,mime,size,batch_id,created_at&is_hidden=eq.false&order=created_at.asc&limit=1500'),
    api('profiles?select=id,nickname,bio,avatar_url&limit=300'),
    api('posts?select=id,title,body,nickname,owner,created_at&is_hidden=eq.false&order=created_at.desc&limit=80'),
  ]);
  const filesByBatch = {};
  files.forEach((f) => { (filesByBatch[f.batch_id] = filesByBatch[f.batch_id] || []).push(f); });
  const fileById = new Map(files.map((f) => [f.id, f]));
  const profById = {}; profiles.forEach((p) => { profById[p.id] = p; });
  const isImg = (f) => /^image\//.test(f.mime || '') || /\.(jpe?g|png|webp|a?gif|avif)$/i.test(f.name || '');
  const exhibition = works.find((w) => /我们的摄影展/.test(w.title || ''));
  const philia = profiles.find((p) => p.nickname === 'Philia');
  const philiaId = philia ? philia.id : null;
  const authorWorks = {};
  works.forEach((w) => {
    if (w === exhibition) return;
    const key = w.owner || 'anon';
    (authorWorks[key] = authorWorks[key] || []).push(w);
  });
  const fileByIdFor = (w) => (filesByBatch[w && w.batch_id] || []).filter(isImg);
  return { works, files, profiles, posts, filesByBatch, fileById, profById, isImg, exhibition, philiaId, authorWorks, fileByIdFor };
}
const imagesForWork = (work, data) => (work ? (data.filesByBatch[work.batch_id] || []).filter(data.isImg) : []);

async function fetchPublicLayouts() {
  try {
    const rows = await api('hall_layouts?select=owner,layout,updated_at&is_public=eq.true&limit=300');
    return Array.isArray(rows) ? rows : [];
  } catch (_) { return []; }
}
function layoutsByOwner(rows) {
  const map = {};
  (rows || []).forEach((r) => { if (r && r.owner && r.layout) map[r.owner] = r.layout; });
  return map;
}

/* ================= 渲染器 ================= */
const canvas = $('#scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance', stencil: false });
} catch (e) {
  const el = $('#boot-error'); el.hidden = false;
  el.textContent = '这个浏览器无法开启 WebGL，三维展厅无法显示。请换用较新版本的 Chrome / Safari。';
  throw e;
}
renderer.setClearColor(0x0d0b09, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;

const TARGET_RATIO = Math.min(window.devicePixelRatio || 1, 2);
let pixelRatio = TARGET_RATIO;
renderer.setPixelRatio(pixelRatio);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d0b09);
scene.fog = new THREE.FogExp2(0x0d0b09, 0.0045);
const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.12, 420);
camera.rotation.order = 'YXZ';

function applyPixelRatio() {
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
}
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h; camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 250));

/* 环境光照：让墙面/地面带一点暖色反射，画面不再平 */
function buildEnvironment() {
  const envScene = new THREE.Scene();
  const box = new THREE.Mesh(new THREE.BoxGeometry(60, 16, 100), new THREE.MeshBasicMaterial({ color: 0xcfc7b8, side: THREE.BackSide }));
  box.position.y = 8; envScene.add(box);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(60, 100), new THREE.MeshBasicMaterial({ color: 0xfff5e6 }));
  ceil.rotation.x = Math.PI / 2; ceil.position.set(0, 15.4, 0); envScene.add(ceil);
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(4, 80), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  strip.rotation.x = Math.PI / 2; strip.position.set(0, 15.2, -6); envScene.add(strip);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.02, 0.1, 200);
  pmrem.dispose();
  scene.environment = rt.texture;
  scene.environmentIntensity = 0.5;
}
try { buildEnvironment(); } catch (_) { /* 环境贴图失败无妨 */ }

scene.add(new THREE.HemisphereLight(0xfff6ea, 0x7a6f60, 0.9));
scene.add(new THREE.AmbientLight(0xfff4e6, 0.24));
const sun = new THREE.DirectionalLight(0xfff0dc, 1.05); sun.position.set(-7, 11, 5); scene.add(sun);
const fill = new THREE.DirectionalLight(0xffe8d0, 0.38); fill.position.set(6, 9, -32); scene.add(fill);

/* ================= 贴图工具 ================= */
let maxAniso = 1;
try { maxAniso = renderer.capabilities.getMaxAnisotropy(); } catch (_) { /* 忽略 */ }
const ANISO = Math.min(8, maxAniso);

function tuneTexture(t, aniso = ANISO) {
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(aniso, maxAniso);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/* 作品标题牌：640×640，红条 + 衬线标题 + 日期/标签 */
function makeLabelTexture(title, sub) {
  const S = 640;
  const c = document.createElement('canvas'); c.width = c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f4eee1'; ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = '#c8102e'; ctx.fillRect(0, 0, S, 10);
  ctx.fillStyle = '#221d18'; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
  const pad = 46, maxW = S - pad * 2;
  const t = String(title || '无题');
  const size = t.length > 34 ? 42 : t.length > 18 ? 48 : 54;
  ctx.font = `600 ${size}px "Gallery Serif", "Songti SC", serif`;
  const lineH = Math.round(size * 1.34);
  let y = 78, lines = 0, line = '';
  const put = (s) => { ctx.fillText(s, pad, y); y += lineH; lines++; };
  outer: for (const ch of t) {
    if (ch === '\n') { put(line); line = ''; }
    else if (ctx.measureText(line + ch).width > maxW) { put(line); line = ch; }
    else line += ch;
    if (lines >= 5) break outer;
  }
  if (line && lines < 5) put(line);
  y += 8;
  ctx.fillStyle = '#c8102e'; ctx.fillRect(pad, y, 48, 3); y += 20;
  ctx.fillStyle = '#7b7268'; ctx.font = '26px "Noto Sans SC", sans-serif';
  for (const sl of String(sub || '').split('\n')) {
    let l = '', n = 0;
    for (const ch of sl) {
      if (ctx.measureText(l + ch).width > maxW) { ctx.fillText(l, pad, y); y += 34; l = ch; if (++n >= 4) break; }
      else l += ch;
      if (y > S - 46) break;
    }
    if (l && y <= S - 46) { ctx.fillText(l, pad, y); y += 34; }
    if (y > S - 46) break;
  }
  return tuneTexture(new THREE.CanvasTexture(c));
}

/* 论坛文字牌 */
function makePostTexture(p) {
  const S = 640;
  const c = document.createElement('canvas'); c.width = c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f6f0e3'; ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = '#c8102e'; ctx.fillRect(0, 0, S, 9);
  ctx.textBaseline = 'top'; ctx.textAlign = 'left';
  const pad = 44, maxW = S - pad * 2;
  let y = 66;
  ctx.fillStyle = '#221d18'; ctx.font = '600 46px "Gallery Serif", "Songti SC", serif';
  let line = '', lines = 0;
  outer: for (const ch of String(p.title || '（无题）')) {
    if (ctx.measureText(line + ch).width > maxW) { ctx.fillText(line, pad, y); y += 60; line = ch; if (++lines >= 3) break outer; }
    else line += ch;
  }
  if (line && lines < 3) { ctx.fillText(line, pad, y); y += 60; }
  ctx.fillStyle = '#7b7268'; ctx.font = '26px "Noto Sans SC", sans-serif';
  ctx.fillText(p.nickname || '', pad, y); y += 42;
  ctx.fillStyle = '#3c352c'; ctx.font = '26px "Noto Sans SC", sans-serif';
  line = '';
  for (const ch of String(p.body || '').replace(/\n/g, ' ')) {
    if (ctx.measureText(line + ch).width > maxW) { ctx.fillText(line, pad, y); y += 38; line = ch; if (y > S - 54) break; }
    else line += ch;
  }
  if (line && y <= S - 40) ctx.fillText(line, pad, y);
  return tuneTexture(new THREE.CanvasTexture(c));
}

/* 大厅横幅 */
function makeBannerTexture(title, sub, w = 1024, h = 256) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f1eadc'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#c8102e'; ctx.fillRect(0, 0, w, 12);
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#221d18';
  let fs = Math.round(h * 0.3);
  ctx.font = `600 ${fs}px "Gallery Serif", "Songti SC", serif`;
  while (ctx.measureText(title).width > w - 112 && fs > 24) { fs -= 4; ctx.font = `600 ${fs}px "Gallery Serif", "Songti SC", serif`; }
  ctx.fillText(title, 56, h * 0.44);
  ctx.fillStyle = '#7b7268'; ctx.font = `${Math.round(h * 0.13)}px "Noto Sans SC", sans-serif`;
  ctx.fillText(sub || '', 58, h * 0.75);
  return tuneTexture(new THREE.CanvasTexture(c), 4);
}

/* ================= 布局：数据模型 ================= */
/*
 * 布局 layout = { v:1, lx, lz, units:[], objects:[] }，坐标相对房间中心；约定门在 +x 方向。
 * unit = { id, workId, x, z, rot, hostId?, items:[ {kind:'title'|'image', workId, fileId?, lx, ly, lz, w, h, rz, ry} ] }
 * object = board { id, type:'board', x, z, rot, w, h } 或 redline { id, type:'redline', x, z, rot, len, wave, seed }
 */
const WALL_H = 5.6;
const DOOR_H = 3.2;
const DOOR_W = 3;
const ROOM_LZ = 18;         // 所有作者厅 / 摄影展厅的宽度（z 方向）
const CORRIDOR_W = 6;
const BOARD_LEN = 12;
const BOARD_THICK = 0.12;
const UNIT_ROWS = [{ h: 2.2, y: 1.5 }, { h: 1.7, y: 3.6 }, { h: 1.3, y: 4.9 }];
const ITEM_GAP = 0.25;
const IMG_BOX_ASPECT = 1.5;
const UNIT_LIMIT_H = 5.5;
const UNIT_LIMIT_D = 2.4;

function rowItemWidth(ri, kind) { const h = UNIT_ROWS[ri].h; return kind === 'title' ? h : h * IMG_BOX_ASPECT; }

/* 把一个作品的所有画面（标题 + 图片）排进单元：最多三排，宽度尽量小 */
function packUnitItems(items) {
  if (!items.length) return { width: 0, items: [] };
  const fits = (T) => {
    let ri = 0, cur = 0;
    for (const it of items) {
      let w = rowItemWidth(ri, it.kind);
      if (w > T + 1e-6) return false;
      if (cur > 1e-6 && cur + ITEM_GAP + w > T + 1e-6) {
        ri += 1; if (ri >= UNIT_ROWS.length) return false; cur = 0;
      }
      cur = cur > 1e-6 ? cur + ITEM_GAP + w : w;
    }
    return true;
  };
  let lo = 0.3, hi = 140;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
  const T = Math.ceil(hi * 100) / 100 + 0.02;
  const placed = items.map((it) => ({ ...it }));
  let ri = 0, cur = 0, row = [];
  const flush = () => {
    if (!row.length) return;
    let x = -cur / 2;
    for (const { it, w } of row) {
      it.lx = r3(x + w / 2); it.ly = UNIT_ROWS[ri].y; it.lz = 0.03;
      it.w = r3(w); it.h = UNIT_ROWS[ri].h; it.rz = 0; it.ry = 0;
      x += w + ITEM_GAP;
    }
    row = []; cur = 0; ri += 1;
  };
  for (const it of placed) {
    if (ri >= UNIT_ROWS.length) break;
    let w = rowItemWidth(ri, it.kind);
    if (cur > 1e-6 && cur + ITEM_GAP + w > T + 1e-6) {
      flush();
      if (ri >= UNIT_ROWS.length) break;
      w = rowItemWidth(ri, it.kind);
    }
    row.push({ it, w });
    cur = cur > 1e-6 ? cur + ITEM_GAP + w : w;
  }
  flush();
  return { width: T, items: placed };
}

function unitLimitWidth(unit) {
  const n = (unit.items || []).filter((it) => it.kind === 'image').length;
  const cap = (typeof ed !== 'undefined' && ed && ed.layout) ? Math.max(8, ed.layout.lx, ed.layout.lz) : 60;
  return Math.max(4, Math.min(60, cap, 2.8 + 1.15 * (n + 1)));
}
function unitLimit(unit) { return { w: unitLimitWidth(unit), h: UNIT_LIMIT_H, d: UNIT_LIMIT_D }; }

/* 单元内容当前占多大（用来把单元限制在房间内，而不是用理论最大尺寸） */
function unitContentHalf(unit) {
  let hw = 0, hd = 0;
  for (const it of unit.items) {
    hw = Math.max(hw, Math.abs(it.lx) + it.w / 2);
    hd = Math.max(hd, Math.abs(it.lz || 0) + 0.12);
  }
  return { hw: Math.max(hw, 0.6), hd: Math.max(hd, 0.3) };
}
function clampUnitCenter(unit, x, z) {
  if (!ed.layout) return { x, z };
  const { hw, hd } = unitContentHalf(unit);
  const c = Math.abs(Math.cos(unit.rot || 0)), s = Math.abs(Math.sin(unit.rot || 0));
  const ex = Math.min(c * hw + s * hd, ed.layout.lx / 2);
  const ez = Math.min(s * hw + c * hd, ed.layout.lz / 2);
  return {
    x: clamp(x, -ed.layout.lx / 2 + ex, ed.layout.lx / 2 - ex),
    z: clamp(z, -ed.layout.lz / 2 + ez, ed.layout.lz / 2 - ez),
  };
}

function defaultUnitForWork(work, data) {
  const imgs = imagesForWork(work, data);
  const items = [{ kind: 'title', workId: work.id }].concat(imgs.map((f) => ({ kind: 'image', workId: work.id, fileId: f.id })));
  const packed = packUnitItems(items);
  return { id: 'u' + work.id, workId: work.id, x: 0, z: 0, rot: 0, hostId: null, width: packed.width, items: packed.items };
}

function boardPositions(nb) {
  if (nb === 1) return [0];
  if (nb === 2) return [-3, 3];
  if (nb === 3) return [-4.5, 0, 4.5];
  if (nb >= 4) return [-6, -2, 2, 6];
  return [];
}

/* 房间可挂画的“面”：四面墙 + 展板两面 */
function makeSurfaces(nb, D, objects) {
  const LZ = ROOM_LZ;
  const surfaces = [];
  surfaces.push({ kind: 'wall', len: D, ox: -D / 2, oz: -LZ / 2 + 0.06, dx: 1, dz: 0, nx: 0, nz: 1, rot: 0 });
  surfaces.push({ kind: 'wall', len: D, ox: D / 2, oz: LZ / 2 - 0.06, dx: -1, dz: 0, nx: 0, nz: -1, rot: Math.PI });
  surfaces.push({ kind: 'wall', len: LZ, ox: -D / 2 + 0.06, oz: LZ / 2, dx: 0, dz: -1, nx: 1, nz: 0, rot: Math.PI / 2 });
  const boardLen = Math.min(BOARD_LEN, Math.max(4, D - 4));
  boardPositions(nb).forEach((bz, i) => {
    const board = { id: 'b' + i, type: 'board', x: 0, z: bz, rot: 0, w: boardLen, h: WALL_H };
    objects.push(board);
    const off = BOARD_THICK / 2 + 0.06;
    surfaces.push({ kind: 'board', hostId: board.id, len: boardLen, ox: -boardLen / 2, oz: bz + off, dx: 1, dz: 0, nx: 0, nz: 1, rot: 0 });
    surfaces.push({ kind: 'board', hostId: board.id, len: boardLen, ox: boardLen / 2, oz: bz - off, dx: -1, dz: 0, nx: 0, nz: -1, rot: Math.PI });
  });
  return surfaces;
}

/* 自动把单元排进房间；房间长度随着作品增多而变长，空间不够就加长或加展板 */
function packIntoRoom(units) {
  const LZ = ROOM_LZ;
  const gap = 0.4;
  const need = units.reduce((s, u) => s + u.width + gap, 0.6);
  const capacity = (nb, D) => 2 * D + LZ + nb * 2 * Math.min(BOARD_LEN, Math.max(4, D - 4));
  let best = null;
  for (let nb = 0; nb <= 4; nb++) {
    for (let D = 16; D <= 320; D += 2) {
      if (capacity(nb, D) >= need * 1.15) {
        if (!best || D < best.D || (D === best.D && nb < best.nb)) best = { D, nb };
        break;
      }
    }
  }
  if (!best) best = { D: 320, nb: 4 };
  for (let attempt = 0; attempt < 20; attempt++) {
    const objects = [];
    const surfaces = makeSurfaces(best.nb, best.D, objects);
    const used = surfaces.map(() => 0.35);
    const placed = [];
    let ok = true;
    for (const u of units) {
      let done = false;
      for (let i = 0; i < surfaces.length; i++) {
        const s = surfaces[i];
        if (used[i] + u.width + 0.35 <= s.len) {
          const t = used[i] + u.width / 2;
          const x = s.ox + s.dx * t + s.nx * 0.03;
          const z = s.oz + s.dz * t + s.nz * 0.03;
          placed.push({ ...u, x: r3(x), z: r3(z), rot: r3(s.rot), hostId: s.hostId || null });
          used[i] += u.width + gap;
          done = true;
          break;
        }
      }
      if (!done) { ok = false; break; }
    }
    if (ok) return { v: 1, lx: best.D, lz: LZ, units: placed, objects };
    best.D += 4;
  }
  return { v: 1, lx: best.D, lz: LZ, units, objects: [] };
}

function buildDefaultAuthorLayout(works, data) {
  return packIntoRoom(works.map((w) => defaultUnitForWork(w, data)));
}

/* 把「我们的摄影展」做成和原版一样有红线的展厅：图片分组成单元，尽量铺开 */
function buildExhibitionLayout(data) {
  const ex = data.exhibition;
  const units = [];
  if (ex) {
    units.push({
      id: 'ex-title', workId: ex.id, x: 0, z: 0, rot: 0, hostId: null, width: 3.4,
      items: [{ kind: 'title', workId: ex.id, lx: 0, ly: 2.4, lz: 0.03, w: 3.3, h: 3.3, rz: 0, ry: 0 }],
    });
    const imgs = imagesForWork(ex, data);
    const CH = 6;
    for (let i = 0, k = 0; i < imgs.length; i += CH, k++) {
      const files = imgs.slice(i, i + CH);
      const packed = packUnitItems(files.map((f) => ({ kind: 'image', workId: ex.id, fileId: f.id })));
      units.push({ id: 'ex-' + k, workId: ex.id, x: 0, z: 0, rot: 0, hostId: null, width: packed.width, items: packed.items });
    }
  }
  const layout = packIntoRoom(units);
  if (ex) {
    const zs = layout.objects.filter((o) => o.type === 'board').map((b) => b.z).sort((a, b) => a - b);
    let aisle = 0;
    if (zs.length >= 2) aisle = (zs[0] + zs[1]) / 2;
    else if (zs.length === 1) aisle = (zs[0] + ROOM_LZ / 2) / 2;
    layout.objects.push({
      id: 'ex-redline', type: 'redline', x: 0, z: r3(aisle), rot: 0,
      len: Math.max(6, layout.lx - 5), wave: Math.max(0.35, Math.min(0.7, ROOM_LZ / 26)), seed: 1.2,
    });
  }
  return layout;
}

function normalizeObject(o) {
  if (!o || typeof o !== 'object') return null;
  if (o.type === 'board') {
    return { id: String(o.id || uid('b')), type: 'board', x: numOr(o.x, 0), z: numOr(o.z, 0), rot: numOr(o.rot, 0), w: clamp(numOr(o.w, 6), 1.5, 16), h: clamp(numOr(o.h, WALL_H), 2, WALL_H) };
  }
  if (o.type === 'redline') {
    return { id: String(o.id || uid('l')), type: 'redline', x: numOr(o.x, 0), z: numOr(o.z, 0), rot: numOr(o.rot, 0), len: clamp(numOr(o.len, 8), 2, 120), wave: clamp(numOr(o.wave, 0.4), 0, 1.8), seed: numOr(o.seed, 0) };
  }
  return null;
}

/* 用户曾经策展过：保留他们的摆放；新发布的作品自动补进去，老作品里的新图也会补上 */
function resolveSavedLayout(saved, works, data) {
  const def = buildDefaultAuthorLayout(works, data);
  if (!saved || !Array.isArray(saved.units)) return def;
  const savedByWork = {};
  saved.units.forEach((u) => { if (u && u.workId != null) savedByWork[u.workId] = u; });
  const units = [];
  for (const du of def.units) {
    const su = savedByWork[du.workId];
    if (!su) { units.push(du); continue; }
    const work = works.find((w) => w.id === du.workId);
    const valid = new Set(imagesForWork(work, data).map((f) => f.id));
    const defKey = (it) => (it.kind === 'title' ? 'title' : 'f' + it.fileId);
    const defMap = new Map(du.items.map((it) => [defKey(it), it]));
    const picked = [];
    const seen = new Set();
    for (const raw of (Array.isArray(su.items) ? su.items : [])) {
      if (!raw || typeof raw !== 'object') continue;
      const key = raw.kind === 'title' ? 'title' : (raw.kind === 'image' && valid.has(raw.fileId)) ? 'f' + raw.fileId : null;
      if (!key || seen.has(key)) continue;
      const base = defMap.get(key) || {};
      picked.push({
        kind: raw.kind, workId: du.workId, fileId: raw.fileId,
        lx: numOr(raw.lx, base.lx ?? 0), ly: numOr(raw.ly, base.ly ?? 1.5), lz: numOr(raw.lz, base.lz ?? 0.03),
        w: numOr(raw.w, base.w ?? 1.6), h: numOr(raw.h, base.h ?? 1.6),
        rz: numOr(raw.rz, 0), ry: numOr(raw.ry, 0),
      });
      seen.add(key);
    }
    for (const [key, base] of defMap) {
      if (seen.has(key)) continue;
      picked.push({ ...base });
      seen.add(key);
    }
    const ordered = [];
    for (const base of du.items) {
      const k = defKey(base);
      const found = picked.find((p) => defKey(p) === k);
      if (found) ordered.push(found);
    }
    units.push({
      id: du.id, workId: du.workId, width: du.width,
      x: numOr(su.x, du.x), z: numOr(su.z, du.z), rot: numOr(su.rot, 0),
      hostId: su.hostId || null, items: ordered,
    });
  }
  let objects;
  if (Array.isArray(saved.objects)) {
    objects = saved.objects.map(normalizeObject).filter(Boolean);
  } else {
    objects = def.objects;
  }
  const seenIds = new Set();
  objects.forEach((o) => { while (seenIds.has(o.id)) o.id = uid(o.type[0]); seenIds.add(o.id); });
  return {
    v: 1,
    lx: Math.max(def.lx, numOr(saved.lx, 0)),
    lz: Math.max(def.lz, numOr(saved.lz, 0)),
    units,
    objects,
  };
}

/* ================= 静态场景材料 ================= */
const WALL_MAT = new THREE.MeshStandardMaterial({ color: 0xb4aa98, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
const FLOOR_MAT = new THREE.MeshStandardMaterial({ color: 0x5c5245, roughness: 0.82, metalness: 0.05, side: THREE.DoubleSide, envMapIntensity: 0.9 });
const CEIL_MAT = new THREE.MeshStandardMaterial({ color: 0x3b332a, roughness: 1, metalness: 0, side: THREE.DoubleSide });
const LIGHT_MAT = new THREE.MeshBasicMaterial({ color: 0xffe9c4, side: THREE.DoubleSide });
const BOARD_MAT = new THREE.MeshStandardMaterial({ color: 0xe3dbcb, roughness: 0.92, metalness: 0, envMapIntensity: 0.5 });
const BOARD_FRAME_MAT = new THREE.MeshStandardMaterial({ color: 0x2a231c, roughness: 0.65, metalness: 0.2 });
[WALL_MAT, FLOOR_MAT, CEIL_MAT, BOARD_MAT, BOARD_FRAME_MAT].forEach((m) => { m.userData.shared = true; });

const sceneRoot = new THREE.Group();
scene.add(sceneRoot);
const state = { data: null, sig: '', rooms: [], walk: [], obstacles: [], panels: [], interactive: [], currentRoom: null, built: false, unitSpots: new Map(), postSpots: new Map(), savedLayouts: {} };

/* ================= 图像面板（按距离自动换清晰度） ================= */
const panelQueue = [];
let panelActive = 0;
function loadImageQueued(url) {
  return new Promise((resolve, reject) => { panelQueue.push({ url, resolve, reject }); pumpPanelQueue(); });
}
function pumpPanelQueue() {
  while (panelActive < 8 && panelQueue.length) {
    const job = panelQueue.shift(); panelActive += 1;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => { panelActive -= 1; job.resolve(img); pumpPanelQueue(); };
    img.onerror = () => { panelActive -= 1; job.reject(new Error('image')); pumpPanelQueue(); };
    img.src = job.url;
  }
}

function smallTexture(img, max) {
  const sc = Math.min(1, max / Math.max(img.width || 1, img.height || 1));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round((img.width || 1) * sc));
  c.height = Math.max(1, Math.round((img.height || 1) * sc));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return tuneTexture(new THREE.CanvasTexture(c), 4);
}
function imageTexture(img) {
  return tuneTexture(new THREE.CanvasTexture(img), 8);
}

function registerPanel(rec) { state.panels.push(rec); return rec; }

function makePanelRec(mesh, work, file, w, h) {
  const rec = {
    mesh, mat: mesh.material, work, file, w, h,
    thumbUrl: fileUrl(file.thumb_path || file.path), fullUrl: fileUrl(file.path),
    aspect: null, img: null, farTex: null, midTex: null, fullTex: null,
    loading: false, loadingFull: false, fullFailedAt: 0, failed: false, tier: 0, shownMap: null,
  };
  mesh.scale.set(w, h, 1);
  return registerPanel(rec);
}

function applyPanelFit(rec) {
  if (!rec.aspect) return;
  const fit = Math.min(rec.w / rec.aspect, rec.h);
  rec.mesh.scale.set(fit * rec.aspect, fit, 1);
}
function setPanelMap(rec, tex) {
  if (rec.shownMap === tex) return;
  rec.shownMap = tex;
  rec.mat.map = tex || null;
  rec.mat.color.set(tex ? 0xffffff : 0x1a1612);
  rec.mat.needsUpdate = true;
}
function beginPanelLoad(rec) {
  if (rec.loading || rec.img || rec.failed) return;
  rec.loading = true;
  const main = loadImageQueued(rec.thumbUrl).catch(() => (rec.fullUrl !== rec.thumbUrl ? loadImageQueued(rec.fullUrl) : Promise.reject(new Error('image'))));
  main.then((img) => {
    rec.loading = false; rec.img = img;
    rec.aspect = (img.width || 3) / (img.height || 4);
    applyPanelFit(rec);
    rec.farTex = smallTexture(img, 224);
  }).catch(() => { rec.loading = false; rec.failed = true; });
}
function beginFullLoad(rec) {
  if (rec.loadingFull || rec.fullTex || rec.failed || !rec.fullUrl || rec.fullUrl === rec.thumbUrl) return;
  if (performance.now() - rec.fullFailedAt < 8000) return;
  rec.loadingFull = true;
  loadImageQueued(rec.fullUrl).then((img) => {
    rec.loadingFull = false;
    rec.fullTex = smallTexture(img, 1280);
  }).catch(() => { rec.loadingFull = false; rec.fullFailedAt = performance.now(); });
}

const _v3 = new THREE.Vector3();
function updatePanelLOD() {
  const cam = camera.position;
  const now = performance.now();
  for (const rec of state.panels) {
    if (rec.failed) continue;
    const d = rec.mesh.getWorldPosition(_v3).distanceTo(cam);
    if (!rec.img) { if (d < 90) beginPanelLoad(rec); continue; }
    if (!rec.farTex) rec.farTex = smallTexture(rec.img, 224);
    let tier = rec.tier || 1;
    if (tier === 1 && d < 15) tier = 2;
    if (tier === 2 && d > 22) tier = 1;
    if (tier === 2 && d < 6) tier = 3;
    if (tier === 3 && d > 10) tier = 2;
    if (tier === 1 && d < 5.5) tier = 3;
    if (tier === 3 && rec.fullTex) setPanelMap(rec, rec.fullTex);
    else if (tier >= 2) {
      if (!rec.midTex) rec.midTex = imageTexture(rec.img);
      setPanelMap(rec, rec.midTex);
      if (tier === 3) beginFullLoad(rec);
    } else setPanelMap(rec, rec.farTex);
    rec.tier = tier;
    if (rec.fullTex && tier < 3) { rec.fullTex.dispose(); rec.fullTex = null; }
    if (rec.midTex && tier === 1) { rec.midTex.dispose(); rec.midTex = null; }
    if (rec.tier === 3 && !rec.fullTex) rec.fullTick = now;
  }
}

/* ================= 场景几何 ================= */
function addWallSegment(x0, z0, x1, z1, y0 = 0, y1 = WALL_H) {
  const dx = x1 - x0, dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.01 || y1 - y0 < 0.01) return;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(len, y1 - y0), WALL_MAT);
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  mesh.rotation.y = -Math.atan2(dz, dx);
  sceneRoot.add(mesh);
}
function subtractSegs(segs, a, b) {
  const out = [];
  for (const [s, e] of segs) {
    if (b <= s || a >= e) { out.push([s, e]); continue; }
    if (a > s) out.push([s, a]);
    if (b < e) out.push([b, e]);
  }
  return out;
}
function addRoomSide(b, side, doors = []) {
  const x0 = b.x0, x1 = b.x1, z0 = b.z0, z1 = b.z1;
  if (side === 'w' || side === 'e') {
    const x = side === 'w' ? x0 - 0.012 : x1 + 0.012;
    let segs = [[z0, z1]];
    const ds = doors.filter((d) => d.side === side);
    ds.forEach((d) => { segs = subtractSegs(segs, d.a, d.b); });
    segs.forEach(([a, e]) => addWallSegment(x, a, x, e));
    ds.forEach((d) => addWallSegment(x, d.a, x, d.b, DOOR_H, WALL_H));
  } else {
    const z = side === 'n' ? z0 - 0.012 : z1 + 0.012;
    let segs = [[x0, x1]];
    const ds = doors.filter((d) => d.side === side);
    ds.forEach((d) => { segs = subtractSegs(segs, d.a, d.b); });
    segs.forEach(([a, e]) => addWallSegment(a, z, e, z));
    ds.forEach((d) => addWallSegment(d.a, z, d.b, z, DOOR_H, WALL_H));
  }
}
function addFloorCeil(x0, x1, z0, z1, h = WALL_H) {
  const w = x1 - x0, d = z1 - z0;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, d), FLOOR_MAT);
  floor.rotation.x = -Math.PI / 2; floor.position.set((x0 + x1) / 2, 0.01, (z0 + z1) / 2);
  sceneRoot.add(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(w, d), CEIL_MAT);
  ceil.rotation.x = Math.PI / 2; ceil.position.set((x0 + x1) / 2, h, (z0 + z1) / 2);
  sceneRoot.add(ceil);
}
function addFloorOnly(x0, x1, z0, z1) {
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), FLOOR_MAT);
  floor.rotation.x = -Math.PI / 2; floor.position.set((x0 + x1) / 2, 0.01, (z0 + z1) / 2);
  sceneRoot.add(floor);
}
function roomBounds(room) { return { x0: room.cx - room.lx / 2, x1: room.cx + room.lx / 2, z0: room.cz - room.lz / 2, z1: room.cz + room.lz / 2 }; }

/* 天花上的条灯：让空间更像展厅，也给画面一点层次 */
function addCeilingLights(room) {
  const b = roomBounds(room);
  const strip = (w, h, x, y, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), LIGHT_MAT);
    m.rotation.x = Math.PI / 2; m.position.set(x, y, z);
    sceneRoot.add(m);
  };
  if (room.corridor) {
    const n = Math.max(1, Math.floor((room.lz - 2) / 5));
    for (let i = 0; i < n; i++) {
      const z = b.z0 + 2.5 + (i + 0.5) * (room.lz - 5) / n;
      for (const x of [-1.4, 1.4]) strip(0.16, 2.6, x, WALL_H - 0.03, z);
    }
    return;
  }
  const rows = room.lz >= 12 ? [room.cz - room.lz / 4, room.cz + room.lz / 4] : [room.cz];
  const n = Math.max(1, Math.floor((room.lx - 2) / 4.5));
  for (let i = 0; i < n; i++) {
    const x = b.x0 + 1.5 + (i + 0.5) * (room.lx - 3) / n;
    for (const z of rows) strip(Math.min(2.4, (room.lx - 3) / n * 0.5), 0.22, x, WALL_H - 0.03, z);
  }
}

/* 标题 / 图片贴到墙上时使用：房间本地坐标里的四面墙 */
function wallSpec(room, side) {
  const lx = room.lx, lz = room.lz;
  if (side === 'n') return { len: lx, ox: room.cx - lx / 2, oz: room.cz - lz / 2, dx: 1, dz: 0, rotY: 0, nx: 0, nz: 1 };
  if (side === 's') return { len: lx, ox: room.cx + lx / 2, oz: room.cz + lz / 2, dx: -1, dz: 0, rotY: Math.PI, nx: 0, nz: -1 };
  if (side === 'w') return { len: lz, ox: room.cx - lx / 2, oz: room.cz + lz / 2, dx: 0, dz: -1, rotY: Math.PI / 2, nx: 1, nz: 0 };
  return { len: lz, ox: room.cx + lx / 2, oz: room.cz - lz / 2, dx: 0, dz: 1, rotY: -Math.PI / 2, nx: -1, nz: 0 };
}

/* ================= 场景对象：展板 / 红线 / 作品单元 ================= */
function makeBoardGroup(board) {
  const g = new THREE.Group();
  const panel = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), BOARD_MAT);
  g.add(panel);
  const frame = [];
  for (let i = 0; i < 4; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), BOARD_FRAME_MAT); g.add(m); frame.push(m); }
  g.userData.panel = panel; g.userData.frame = frame;
  syncBoardGroup(g, board);
  return g;
}
function syncBoardGroup(g, board) {
  const panel = g.userData.panel, frame = g.userData.frame;
  g.position.set(board.x, 0, board.z);
  g.rotation.y = board.rot;
  panel.position.set(0, board.h / 2, 0);
  panel.scale.set(board.w, board.h, BOARD_THICK);
  const fw = 0.06, ft = BOARD_THICK + 0.03;
  frame[0].position.set(0, board.h - fw / 2, 0); frame[0].scale.set(board.w + fw, fw, ft);
  frame[1].position.set(0, fw / 2, 0); frame[1].scale.set(board.w + fw, fw, ft);
  frame[2].position.set(-(board.w / 2), board.h / 2, 0); frame[2].scale.set(fw, board.h, ft);
  frame[3].position.set(board.w / 2, board.h / 2, 0); frame[3].scale.set(fw, board.h, ft);
}

function redlinePoints(o) {
  const len = Math.max(2, o.len || 8);
  const wave = Math.max(0, o.wave ?? 0.4);
  const seed = o.seed || 0;
  const waves = Math.max(1, len / 8);
  const n = Math.max(16, Math.round(len * 1.4));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const lx = (t - 0.5) * len;
    const envelope = 0.72 + 0.28 * Math.sin(Math.PI * t);
    const lz = wave * Math.sin(t * Math.PI * 2 * waves + seed) * envelope;
    pts.push(new THREE.Vector3(lx, 0.028, lz));
  }
  return pts;
}
function makeRedlineMesh(o) {
  const curve = new THREE.CatmullRomCurve3(redlinePoints(o), false, 'catmullrom', 0.4);
  const segs = Math.max(30, Math.round((o.len || 8) * 6));
  const geo = new THREE.TubeGeometry(curve, segs, 0.02, 6, false);
  const mat = new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: 0.45, metalness: 0, emissive: 0x2c0005, emissiveIntensity: 0.55 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(o.x, 0, o.z);
  mesh.rotation.y = o.rot;
  return mesh;
}

function createItemMesh(item, work, data, opts) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x1a1612 }));
  mesh.position.set(item.lx, item.ly, item.lz);
  mesh.rotation.set(0, item.ry || 0, item.rz || 0);
  mesh.userData.workId = work.id;
  mesh.userData.fileId = item.fileId;
  let panelRec = null;
  if (item.kind === 'title') {
    const meta = [fmtDate(work.shot_at || work.created_at), (work.tags || []).join(' · ')].filter(Boolean).join('  ');
    const tex = makeLabelTexture(work.title || '无题', meta);
    mesh.material.map = tex; mesh.material.color.set(0xffffff); mesh.material.needsUpdate = true;
    mesh.scale.set(item.w, item.h, 1);
    mesh.userData.kind = 'title';
  } else {
    const file = data.fileById.get(item.fileId);
    if (file) { panelRec = makePanelRec(mesh, work, file, item.w, item.h); }
    else { mesh.scale.set(item.w, item.h, 1); }
    mesh.userData.kind = 'image';
  }
  if (opts && opts.roomName) mesh.userData.roomName = opts.roomName;
  return { mesh, panelRec };
}

/* opts.mode: 'public' | 'editor' */
function buildUnitGroup(unit, work, data, opts) {
  const group = new THREE.Group();
  group.position.set(unit.x, 0, unit.z);
  group.rotation.y = unit.rot;
  const items = [];
  unit.items.forEach((item, idx) => {
    const { mesh, panelRec } = createItemMesh(item, work, data, opts);
    group.add(mesh);
    items.push({ item, mesh, panelRec, idx });
    mesh.userData.unitId = unit.id;
    if (opts.mode === 'editor') {
      mesh.userData.pick = { type: 'item', unitId: unit.id, itemIdx: idx };
      ed.picks.push(mesh);
    } else {
      state.interactive.push(mesh);
    }
  });
  return { group, items };
}

/* 把布局里的展板 / 红线 / 单元加进一个 Group（公共展厅与编辑器共用） */
function addLayoutObjects(layout, data, parent, opts) {
  const roomsLike = { cx: 0, cz: 0 };
  const boardRecs = new Map(), lineRecs = new Map(), unitRecs = new Map();
  for (const o of (layout.objects || [])) {
    if (!o) continue;
    if (o.type === 'board') {
      const g = makeBoardGroup(o);
      parent.add(g);
      if (opts.mode === 'editor') {
        const panel = g.userData.panel;
        panel.userData.pick = { type: 'board', objectId: o.id };
        ed.picks.push(panel);
      }
      boardRecs.set(o.id, { board: o, group: g });
    } else if (o.type === 'redline') {
      const mesh = makeRedlineMesh(o);
      parent.add(mesh);
      if (opts.mode === 'editor') {
        mesh.userData.pick = { type: 'redline', objectId: o.id };
        ed.picks.push(mesh);
      }
      lineRecs.set(o.id, { obj: o, mesh });
    }
  }
  layout.units.forEach((unit) => {
    const work = data.works.find((w) => w.id === unit.workId);
    if (!work) return;
    const rec = buildUnitGroup(unit, work, data, opts);
    parent.add(rec.group);
    unitRecs.set(unit.id, { unit, work, group: rec.group, items: rec.items });
  });
  return { boardRecs, lineRecs, unitRecs, roomsLike };
}

/* ================= 房间规划（公共展厅） ================= */
function planHalls(data, savedLayouts) {
  const rooms = [];
  const corridorHalf = CORRIDOR_W / 2;
  const lobby = {
    key: 'lobby', kind: 'lobby', name: '序厅', cx: 0, cz: 0, lx: 14, lz: 18, rot: 0,
    doors: [{ side: 'w', a: -1.5, b: 1.5 }, { side: 'e', a: -1.5, b: 1.5 }, { side: 'n', a: -1.5, b: 1.5 }],
    wallSides: ['n', 's', 'w', 'e'], works: [],
  };
  rooms.push(lobby);

  const phWorks = data.philiaId ? (data.authorWorks[data.philiaId] || []) : [];
  const phSaved = data.philiaId && savedLayouts ? savedLayouts[data.philiaId] : null;
  const phLayout = phSaved ? resolveSavedLayout(phSaved, phWorks, data) : buildDefaultAuthorLayout(phWorks, data);
  const ph = {
    key: 'philia', kind: 'philia', name: 'Philia · 缺席与在场',
    cx: -7 - phLayout.lx / 2, cz: 0, lx: phLayout.lx, lz: phLayout.lz, rot: 0,
    layout: phLayout, works: phWorks,
    doors: [{ side: 'e', a: -1.5, b: 1.5 }], wallSides: ['n', 's', 'w', 'e'],
  };
  rooms.push(ph);

  const exLayout = buildExhibitionLayout(data);
  const ex = {
    key: 'ex', kind: 'ex', name: '我们的摄影展',
    cx: 7 + exLayout.lx / 2, cz: 0, lx: exLayout.lx, lz: exLayout.lz, rot: Math.PI,
    layout: exLayout, works: data.exhibition ? [data.exhibition] : [],
    doors: [{ side: 'w', a: -1.5, b: 1.5 }], wallSides: ['n', 's', 'w', 'e'],
  };
  rooms.push(ex);

  // 各作者厅：沿走廊两侧，按侧分别向下排，互不重叠
  const otherKeys = Object.keys(data.authorWorks).filter((k) => k !== data.philiaId && data.authorWorks[k].length);
  const sideTop = { '-1': -9 - 2, '1': -9 - 2 };
  const corridorDoors = [];
  otherKeys.forEach((key, i) => {
    const works = data.authorWorks[key];
    const layout = savedLayouts && savedLayouts[key] ? resolveSavedLayout(savedLayouts[key], works, data) : buildDefaultAuthorLayout(works, data);
    const side = i % 2 === 0 ? -1 : 1;
    const lz = layout.lz;
    const cz = sideTop[String(side)] - lz / 2;
    sideTop[String(side)] = cz - lz / 2 - 2;
    const lx = layout.lx;
    const cx = side < 0 ? (-corridorHalf - lx / 2) : (corridorHalf + lx / 2);
    const prof = data.profById[key];
    const name = prof && prof.nickname ? prof.nickname : (key === 'anon' ? 'LuDao 文学社' : '匿名');
    const doorSide = side < 0 ? 'e' : 'w';
    const room = {
      key, kind: 'author', owner: key, name,
      cx, cz, lx, lz, rot: side < 0 ? 0 : Math.PI,
      layout, works,
      doors: [{ side: doorSide, a: cz - 1.5, b: cz + 1.5 }], wallSides: ['n', 's', 'w', 'e'],
    };
    rooms.push(room);
    corridorDoors.push({ side: side < 0 ? 'w' : 'e', a: cz - 1.5, b: cz + 1.5 });
  });

  const corridorEnd = Math.min(sideTop['-1'], sideTop['1']);
  const corridor = {
    key: 'corridor', kind: 'corridor', name: '走廊', cx: 0, cz: (-9 + corridorEnd) / 2, lx: CORRIDOR_W, lz: (-9 - corridorEnd), rot: 0,
    corridor: true, wallSides: ['w', 'e'], doors: corridorDoors, works: [],
  };
  rooms.push(corridor);

  const forumLz = 16, forumLx = 24;
  const forum = {
    key: 'forum', kind: 'forum', name: '论坛', cx: 0, cz: corridorEnd - forumLz / 2, lx: forumLx, lz: forumLz, rot: 0,
    doors: [{ side: 's', a: -1.5, b: 1.5 }], wallSides: ['n', 's', 'w', 'e'], works: [],
  };
  rooms.push(forum);

  return { rooms, lobby, ph, ex, corridor, forum, corridorEnd };
}

/* 本房间的入口位置（刚进门），用来传送 */
function entryFor(room) {
  if (room.kind === 'lobby') return { x: 0, z: 4, yaw: 0 };
  if (room.kind === 'forum') return { x: 0, z: room.cz - room.lz / 2 + 2.4, yaw: 0 };
  if (room.kind === 'corridor') return { x: 0, z: -12, yaw: 0 };
  const localX = room.lx / 2 - 1.2;
  const [wx, wz] = rotXZ(localX, 0, room.rot);
  const yaw = room.rot === 0 ? Math.PI / 2 : -Math.PI / 2;
  return { x: room.cx + wx, z: room.cz + wz, yaw };
}

/* 论坛：把帖子做成文字牌铺到墙上 */
function placePosts(forum, posts, data) {
  const walls = [wallSpec({ cx: forum.cx, cz: forum.cz, lx: forum.lx, lz: forum.lz }, 'n'),
    wallSpec({ cx: forum.cx, cz: forum.cz, lx: forum.lx, lz: forum.lz }, 'w'),
    wallSpec({ cx: forum.cx, cz: forum.cz, lx: forum.lx, lz: forum.lz }, 'e')];
  const spots = new Map();
  let wi = 0, ri = 0, cur = 0.55;
  for (const p of posts) {
    if (wi >= walls.length) break;
    let wall = walls[wi];
    let w = UNIT_ROWS[ri].h * 0.82;
    while (cur + w > wall.len - 0.55) {
      ri += 1;
      if (ri >= UNIT_ROWS.length) { wi += 1; ri = 0; cur = 0.55; if (wi >= walls.length) break; wall = walls[wi]; }
      else { cur = 0.55; }
      w = UNIT_ROWS[ri].h * 0.82;
    }
    if (wi >= walls.length) break;
    const y = UNIT_ROWS[ri].y;
    const tx = wall.ox + wall.dx * (cur + w / 2) + wall.nx * 0.055;
    const tz = wall.oz + wall.dz * (cur + w / 2) + wall.nz * 0.055;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: makePostTexture(p) }));
    mesh.position.set(tx, y, tz);
    mesh.rotation.y = wall.rotY;
    mesh.scale.set(w, UNIT_ROWS[ri].h, 1);
    mesh.userData = { kind: 'post', postId: p.id };
    sceneRoot.add(mesh);
    state.interactive.push(mesh);
    spots.set(p.id, { x: tx, z: tz, nx: wall.nx, nz: wall.nz });
    cur += w + 0.3;
  }
  return spots;
}

function addBanner(texture, w, h, x, y, z, rot) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: texture }));
  mesh.position.set(x, y, z);
  mesh.rotation.y = rot;
  sceneRoot.add(mesh);
}

function computeBoardObstacles(room, layout, obstacles) {
  for (const o of (layout.objects || [])) {
    if (!o || o.type !== 'board') continue;
    const [bcx, bcz] = rotXZ(o.x, o.z, room.rot);
    const wx = room.cx + bcx, wz = room.cz + bcz;
    const tot = room.rot + o.rot;
    const ax = Math.cos(tot), az = -Math.sin(tot);
    const bx = Math.sin(tot), bz = Math.cos(tot);
    const hw = o.w / 2, ht = BOARD_THICK / 2;
    const corners = [[-hw, -ht], [hw, -ht], [hw, ht], [-hw, ht]].map(([u, v]) => [wx + ax * u + bx * v, wz + az * u + bz * v]);
    const xs = corners.map((c) => c[0]), zs = corners.map((c) => c[1]);
    obstacles.push({ x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) });
  }
}

function addRoomContent(room, data, obstacles) {
  if (!room.layout) return;
  const parent = new THREE.Group();
  parent.position.set(room.cx, 0, room.cz);
  parent.rotation.y = room.rot;
  sceneRoot.add(parent);
  const res = addLayoutObjects(room.layout, data, parent, { mode: 'public', roomName: room.name });
  parent.updateMatrixWorld(true);
  for (const unit of room.layout.units) {
    const work = data.works.find((w) => w.id === unit.workId);
    if (!work) continue;
    const pos = parent.localToWorld(new THREE.Vector3(unit.x, 0, unit.z));
    const totalRot = room.rot + unit.rot;
    const nx = Math.sin(totalRot), nz = Math.cos(totalRot);
    if (!state.unitSpots.has(work.id)) state.unitSpots.set(work.id, []);
    state.unitSpots.get(work.id).push({ x: pos.x, z: pos.z, nx, nz, room });
  }
  computeBoardObstacles(room, room.layout, obstacles);
}

function buildWalk(rooms) {
  const walk = [];
  for (const r of rooms) {
    const b = roomBounds(r);
    const m = 0.35;
    walk.push({ x0: b.x0 + m, x1: b.x1 - m, z0: b.z0 + m, z1: b.z1 - m });
    for (const d of (r.doors || [])) {
      if (d.side === 'w' || d.side === 'e') {
        const x = d.side === 'w' ? b.x0 : b.x1;
        walk.push({ x0: x - 0.9, x1: x + 0.9, z0: d.a + 0.3, z1: d.b - 0.3 });
      } else {
        const z = d.side === 'n' ? b.z0 : b.z1;
        walk.push({ x0: d.a + 0.3, x1: d.b - 0.3, z0: z - 0.9, z1: z + 0.9 });
      }
    }
  }
  return walk;
}

function disposeSceneContents() {
  const disposeMat = (m) => {
    if (!m) return;
    if (m.userData && m.userData.shared) return;
    if (m.map && m.map.dispose) m.map.dispose();
    m.dispose();
  };
  sceneRoot.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(disposeMat);
  });
  for (const rec of state.panels) {
    for (const k of ['farTex', 'midTex', 'fullTex']) { if (rec[k] && rec[k].dispose) rec[k].dispose(); rec[k] = null; }
  }
  sceneRoot.clear();
  state.panels.length = 0;
  state.interactive.length = 0;
  state.unitSpots = new Map();
  state.postSpots = new Map();
  state.obstacles = [];
}

/* ================= 世界构建 ================= */
function buildPublicHall(data, layoutRows) {
  const wasBuilt = state.built;
  disposeSceneContents();
  const saved = layoutsByOwner(layoutRows);
  state.savedLayouts = saved;
  const plan = planHalls(data, saved);
  const { rooms, lobby, ph, ex, corridor, forum } = plan;

  for (const r of rooms) {
    const b = roomBounds(r);
    addFloorCeil(b.x0, b.x1, b.z0, b.z1, WALL_H);
    for (const side of r.wallSides) addRoomSide(b, side, r.doors || []);
    addCeilingLights(r);
  }

  // 序厅横幅
  addBanner(makeBannerTexture('LuDao 文学社 · 三维展厅', '每个人的作品，都在自己的展厅里'), 6.2, 1.55, 0, 4.35, -9 + 0.05, 0);
  addBanner(makeBannerTexture('Philia · 缺席与在场', '西厅 · WEST GALLERY    个人展厅'), 4.6, 1.15, -7 + 0.05, 4.45, 0, Math.PI / 2);
  addBanner(makeBannerTexture('我们的摄影展', '东厅 · EAST GALLERY    58 个版面'), 4.6, 1.15, 7 - 0.05, 4.45, 0, -Math.PI / 2);
  addBanner(makeBannerTexture('文字与影像', 'LuDao Literature Society'), 6.6, 1.65, 0, 4.1, 9 - 0.05, Math.PI);

  // 论坛文字牌
  state.postSpots = placePosts(forum, data.posts || [], data);
  addBanner(makeBannerTexture('论坛', '每个人都在说点什么'), 4.4, 1.1, 0, 4.35, forum.cz + forum.lz / 2 - 0.05, Math.PI);

  // 展厅内容
  for (const r of rooms) {
    if (r.kind === 'lobby' || r.kind === 'corridor' || r.kind === 'forum') continue;
    addRoomContent(r, data, state.obstacles);
  }

  state.rooms = rooms;
  state.walk = buildWalk(rooms);
  state.built = true;
  state.layoutPlan = plan;

  // 位置：首次进入在序厅，重建时保留玩家位置
  if (!wasBuilt) {
    player.x = 0; player.z = 4; player.yaw = 0; player.pitch = 0;
  } else if (!isWalkable(player.x, player.z)) {
    player.x = 0; player.z = 4; player.yaw = 0; player.pitch = 0;
  }

  buildIndex(data);
  updatePanelLOD();
  const enter = $('#enter-btn');
  if (enter) enter.disabled = false;
  const ls = $('#load-state'); if (ls) ls.textContent = '展厅已就绪';
  const lb = $('#load-bar'); if (lb) lb.style.width = '100%';
}

/* ================= 行走控制器 ================= */
const player = { x: 0, z: 4, yaw: 0, pitch: 0, h: 1.65 };
const keys = new Set();
let joy = { x: 0, y: 0, active: false, id: null };
let dragging = false, lastX = 0, lastY = 0, moved = 0, lastPointerId = null;

function isWalkable(x, z) {
  let inside = false;
  for (const w of state.walk) {
    if (x > w.x0 && x < w.x1 && z > w.z0 && z < w.z1) { inside = true; break; }
  }
  if (!inside) return false;
  for (const o of state.obstacles) {
    if (x > o.x0 - 0.28 && x < o.x1 + 0.28 && z > o.z0 - 0.28 && z < o.z1 + 0.28) return false;
  }
  return true;
}

function teleportTo(px, pz, yaw, pitch = 0) {
  if (!isWalkable(px, pz)) {
    const tries = [[0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7], [1.4, 0], [-1.4, 0], [0, 1.4], [0, -1.4], [2, 0], [-2, 0], [0, 2], [0, -2]];
    let ok = false;
    for (const [dx, dz] of tries) { if (isWalkable(px + dx, pz + dz)) { px += dx; pz += dz; ok = true; break; } }
    if (!ok) return false;
  }
  player.x = px; player.z = pz; player.yaw = yaw; if (pitch != null) player.pitch = pitch;
  return true;
}

function lookYawTo(tx, tz, fromX, fromZ) { return Math.atan2(-(tx - fromX), -(tz - fromZ)); }

function teleportToRoom(room) {
  const e = entryFor(room);
  teleportTo(e.x, e.z, e.yaw, 0);
}
function teleportToWork(workId) {
  const spots = state.unitSpots.get(workId) || [];
  for (const s of spots) {
    for (const d of [3.6, 2.4, 1.6]) {
      const px = s.x + s.nx * d, pz = s.z + s.nz * d;
      if (isWalkable(px, pz)) {
        const yaw = lookYawTo(s.x, s.z, px, pz);
        teleportTo(px, pz, yaw, clamp(Math.atan2(2.2 - player.h, d), -0.25, 0.35));
        return true;
      }
    }
  }
  const w = state.data && state.data.works.find((x) => x.id === workId);
  if (w) { const sp = state.unitSpots.get(workId); if (sp && sp[0]) { teleportToRoom(sp[0].room); return true; } }
  return false;
}
function teleportToPost(postId) {
  const s = state.postSpots.get(postId);
  if (s) {
    for (const d of [2.6, 1.8, 1.2]) {
      const px = s.x + s.nx * d, pz = s.z + s.nz * d;
      if (isWalkable(px, pz)) {
        teleportTo(px, pz, lookYawTo(s.x, s.z, px, pz), clamp(Math.atan2(2.2 - player.h, d), -0.2, 0.35));
        return true;
      }
    }
  }
  const f = state.rooms.find((r) => r.kind === 'forum');
  if (f) teleportToRoom(f);
}

if (!CURATE) {
  window.addEventListener('keydown', (e) => {
    keys.add(e.code);
    if (e.code === 'Escape') { closeViewer(); $('#index-panel').hidden = true; }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' && e.clientX < window.innerWidth * 0.36 && e.clientY > window.innerHeight * 0.6) return;
    dragging = true; lastX = e.clientX; lastY = e.clientY; moved = 0; lastPointerId = e.pointerId;
    canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging || e.pointerId !== lastPointerId) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
    player.yaw -= dx * 0.0032;
    player.pitch = clamp(player.pitch - dy * 0.0028, -1.1, 1.1);
  });
  canvas.addEventListener('pointerup', (e) => {
    if (e.pointerId !== lastPointerId) return;
    dragging = false; lastPointerId = null;
    if (moved < 8) handleTap(e.clientX, e.clientY);
  });
  canvas.addEventListener('pointercancel', () => { dragging = false; lastPointerId = null; });

  const joyEl = $('#joystick'), knobEl = $('#joy-knob');
  function setJoy(e) {
    const rect = joyEl.getBoundingClientRect();
    let dx = e.clientX - (rect.left + rect.width / 2);
    let dy = e.clientY - (rect.top + rect.height / 2);
    const max = rect.width * 0.36;
    const d = Math.hypot(dx, dy) || 1;
    dx = (dx / d) * Math.min(d, max); dy = (dy / d) * Math.min(d, max);
    joy.x = dx / max; joy.y = dy / max;
    knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
  }
  if (joyEl) {
    joyEl.addEventListener('pointerdown', (e) => {
      joy.active = true; joy.id = e.pointerId; joyEl.setPointerCapture(e.pointerId); setJoy(e); e.preventDefault();
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    });
    joyEl.addEventListener('pointermove', (e) => { if (joy.active && e.pointerId === joy.id) setJoy(e); });
    const endJoy = (e) => {
      if (e.pointerId !== joy.id) return;
      joy.active = false; joy.id = null; joy.x = 0; joy.y = 0; knobEl.style.transform = '';
    };
    joyEl.addEventListener('pointerup', endJoy);
    joyEl.addEventListener('pointercancel', endJoy);
  }
}

function handleTap(clientX, clientY) {
  if (!state.built) return;
  const rect = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(state.interactive, false);
  if (!hits.length) return;
  const obj = hits[0].object;
  const ud = obj.userData || {};
  if (ud.kind === 'post') { openViewer({ post: (state.data.posts || []).find((p) => p.id === ud.postId) }); return; }
  if (ud.workId) openWorkViewer(ud.workId, ud.fileId);
}

/* ================= 查看器 ================= */
let viewerList = [], viewerIdx = 0, viewerWork = null;
function viewerEls() { return { root: $('#viewer'), img: $('#viewer-img'), title: $('#viewer-title'), kicker: $('#viewer-kicker'), count: $('#viewer-count'), meta: $('#viewer-meta'), text: $('#viewer-text') }; }
function openViewer({ post }) {
  const v = viewerEls();
  v.root.hidden = false;
  v.kicker.textContent = '论坛';
  v.title.textContent = (post && (post.title || '（无题）')) || '';
  v.count.textContent = '';
  v.meta.textContent = (post && post.nickname) || '';
  v.text.textContent = (post && post.body) || '';
  v.img.style.display = 'none';
  $('#viewer-prev').style.display = 'none';
  $('#viewer-next').style.display = 'none';
}
function openWorkViewer(workId, fileId) {
  const data = state.data;
  const work = data.works.find((w) => w.id === workId);
  if (!work) return;
  const files = imagesForWork(work, data);
  if (!files.length) return;
  viewerWork = work;
  viewerList = files.map((f) => fileUrl(f.path));
  viewerIdx = Math.max(0, files.findIndex((f) => f.id === fileId));
  if (viewerIdx < 0) viewerIdx = 0;
  showViewer();
}
function showViewer() {
  const v = viewerEls();
  const w = viewerWork;
  v.root.hidden = false;
  $('#viewer-prev').style.display = viewerList.length > 1 ? '' : 'none';
  $('#viewer-next').style.display = viewerList.length > 1 ? '' : 'none';
  v.kicker.textContent = w ? (((w.tags || [])[0]) || '作品') : '';
  v.title.textContent = (w && w.title) || '（无题）';
  v.count.textContent = viewerList.length > 1 ? `${viewerIdx + 1} / ${viewerList.length}` : '';
  const owner = w && state.data.profById[w.owner];
  v.meta.textContent = [fmtDate(w && (w.shot_at || w.created_at)), owner ? owner.nickname : ''].filter(Boolean).join(' · ');
  v.text.textContent = (w && w.body) || '';
  v.img.style.display = '';
  v.img.src = viewerList[viewerIdx] || '';
  v.img.alt = (w && w.title) || '';
}
function closeViewer() { const v = viewerEls(); v.root.hidden = true; v.img.src = ''; viewerList = []; viewerWork = null; }
$('#viewer-close').addEventListener('click', closeViewer);
$('#viewer-prev').addEventListener('click', () => { if (!viewerList.length) return; viewerIdx = (viewerIdx - 1 + viewerList.length) % viewerList.length; showViewer(); });
$('#viewer-next').addEventListener('click', () => { if (!viewerList.length) return; viewerIdx = (viewerIdx + 1) % viewerList.length; showViewer(); });
window.addEventListener('keydown', (e) => {
  if ($('#viewer').hidden) return;
  if (e.key === 'ArrowLeft') $('#viewer-prev').click();
  if (e.key === 'ArrowRight') $('#viewer-next').click();
  if (e.key === 'Escape') closeViewer();
});

/* ================= 目录 ================= */
function buildIndex(data) {
  const list = $('#index-list'); list.replaceChildren();
  const addGroup = (name) => { const d = document.createElement('div'); d.className = 'side-group'; d.textContent = name; list.append(d); };
  const addItem = (label, sub, fn) => {
    const b = document.createElement('button'); b.className = 'side-item'; b.type = 'button';
    b.textContent = label; if (sub) { const s = document.createElement('small'); s.textContent = sub; b.append(s); }
    b.addEventListener('click', () => { fn(); $('#index-panel').hidden = true; });
    list.append(b);
  };
  const lobby = state.rooms.find((r) => r.kind === 'lobby');
  if (lobby) { addGroup('入口'); addItem('序厅', '从这里开始', () => teleportToRoom(lobby)); }
  state.rooms.forEach((r) => {
    if (r.kind === 'lobby' || r.kind === 'corridor') return;
    addGroup(r.name);
    if (r.kind === 'forum') {
      (data.posts || []).forEach((p) => addItem(p.title || '（无题）', p.nickname || '', () => teleportToPost(p.id)));
      if (!(data.posts || []).length) addItem('论坛暂时没有帖子', '', () => teleportToRoom(r));
      return;
    }
    (r.works || []).forEach((w) => addItem(w.title || '（无题）', fmtDate(w.shot_at || w.created_at), () => { if (!teleportToWork(w.id)) teleportToRoom(r); }));
    if (!(r.works || []).length) addItem('这个展厅还空着', '', () => teleportToRoom(r));
  });
}
$('#btn-index').addEventListener('click', () => { if (CURATE) return; const p = $('#index-panel'); p.hidden = !p.hidden; });
$('#index-close').addEventListener('click', () => { $('#index-panel').hidden = true; });

/* ================= HUD / 动画 ================= */
function roomAt(x, z) {
  return state.rooms.find((r) => x >= r.cx - r.lx / 2 && x <= r.cx + r.lx / 2 && z >= r.cz - r.lz / 2 && z <= r.cz + r.lz / 2) || null;
}
function updateZone() {
  const r = roomAt(player.x, player.z);
  const name = r ? r.name : '走廊';
  if (state.currentRoom !== name) {
    state.currentRoom = name;
    const zn = $('#zone-name'); if (zn) zn.textContent = name;
    const toast = $('#zone-toast');
    if (toast) { toast.textContent = name; toast.classList.add('show'); clearTimeout(updateZone._t); updateZone._t = setTimeout(() => toast.classList.remove('show'), 1800); }
  }
}

let last = performance.now();
let fpsT = performance.now(), fpsN = 0, lastRatioChange = 0, lodT = 0;
function tickFps(now) {
  fpsN += 1;
  if (now - fpsT > 2500) {
    const fps = fpsN * 1000 / (now - fpsT);
    fpsT = now; fpsN = 0;
    if (document.hidden) return;
    if (fps < 26 && pixelRatio > 1 && now - lastRatioChange > 3000) {
      pixelRatio = Math.max(1, pixelRatio - 0.25);
      lastRatioChange = now; applyPixelRatio(); resize();
    } else if (fps > 56 && pixelRatio < TARGET_RATIO && now - lastRatioChange > 8000) {
      pixelRatio = Math.min(TARGET_RATIO, pixelRatio + 0.25);
      lastRatioChange = now; applyPixelRatio(); resize();
    }
  }
  if (now - lodT > 420) { lodT = now; updatePanelLOD(); }
}

function animateWalk(now) {
  requestAnimationFrame(animateWalk);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;

  const speed = (keys.has('ShiftLeft') || keys.has('ShiftRight')) ? 6.2 : 3.5;
  let fwd = 0, strafe = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) fwd += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) fwd -= 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) strafe -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) strafe += 1;
  if (joy.active) { fwd -= joy.y; strafe += joy.x; }
  const len = Math.hypot(fwd, strafe);
  if (len > 1) { fwd /= len; strafe /= len; }
  if (fwd || strafe) {
    const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
    const vx = (-sin * fwd + cos * strafe) * speed * dt;
    const vz = (-cos * fwd - sin * strafe) * speed * dt;
    const nx = player.x + vx, nz = player.z + vz;
    if (isWalkable(nx, player.z)) player.x = nx;
    if (isWalkable(player.x, nz)) player.z = nz;
  }

  camera.position.set(player.x, player.h, player.z);
  camera.rotation.y = player.yaw;
  camera.rotation.x = player.pitch;
  updateZone();
  renderer.render(scene, camera);
  tickFps(now);
}

/* ================= 作品单元在编辑器的数据同步 ================= */
const ed = {
  on: false, user: null, layout: null, group: null,
  picks: [], unitRecs: new Map(), boardRecs: new Map(), lineRecs: new Map(),
  selection: null, orbit: { yaw: Math.PI / 2, pitch: 0.9, dist: 30 },
  target: new THREE.Vector3(0, 2.4, 0),
  itemOutline: null, pointers: new Map(), press: null, drag: null, pinch: null,
  dirty: false, saving: false, saveTimer: 0, loading: false,
};

function unitLimitFor(unit) { return unitLimit(unit); }

function syncUnitGroup(rec) {
  const { unit, group } = rec;
  group.position.set(unit.x, 0, unit.z);
  group.rotation.y = unit.rot;
  rec.items.forEach(({ item, mesh, panelRec }) => {
    mesh.position.set(item.lx, item.ly, item.lz);
    mesh.rotation.set(0, item.ry || 0, item.rz || 0);
    if (item.kind === 'title') mesh.scale.set(item.w, item.h, 1);
    else {
      if (panelRec) { panelRec.w = item.w; panelRec.h = item.h; applyPanelFit(panelRec); }
      else mesh.scale.set(item.w, item.h, 1);
    }
  });
  if (rec.outline) {
    const lim = unitLimit(unit);
    rec.outline.scale.set(lim.w / 8, lim.h / 5.5, lim.d / 2.4);
  }
}
function syncBoardRec(rec) {
  syncBoardGroup(rec.group, rec.board);
  if (rec.outline) {
    rec.outline.scale.set((rec.board.w + 0.04) / 8, (rec.board.h + 0.04) / 5.5, (BOARD_THICK + 0.04) / 0.14);
    rec.outline.position.y = rec.board.h / 2;
  }
}
function syncLineRec(rec) {
  rec.mesh.position.set(rec.obj.x, 0, rec.obj.z);
  rec.mesh.rotation.y = rec.obj.rot;
}
function rebuildLineGeometry(rec) {
  const o = rec.obj;
  const curve = new THREE.CatmullRomCurve3(redlinePoints(o), false, 'catmullrom', 0.4);
  const segs = Math.max(30, Math.round((o.len || 8) * 6));
  const geo = new THREE.TubeGeometry(curve, segs, 0.02, 6, false);
  rec.mesh.geometry.dispose();
  rec.mesh.geometry = geo;
}
function rebuildBoardGeometry(rec) { syncBoardRec(rec); }

function createEditorRecs(layout) {
  ed.unitRecs = new Map(); ed.boardRecs = new Map(); ed.lineRecs = new Map(); ed.picks = [];
  ed.group = new THREE.Group();
  sceneRoot.add(ed.group);
  // 展板
  for (const o of layout.objects) {
    if (o.type === 'board') {
      const g = makeBoardGroup(o);
      ed.group.add(g);
      const panel = g.userData.panel;
      panel.userData.pick = { type: 'board', objectId: o.id };
      ed.picks.push(panel);
      const outline = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(8, 5.5, 0.14)),
        new THREE.LineBasicMaterial({ color: 0xffc26b, transparent: true, opacity: 0.95, depthTest: false })
      );
      outline.visible = false; outline.renderOrder = 10;
      g.add(outline);
      const rec = { board: o, group: g, panel, outline };
      ed.boardRecs.set(o.id, rec); syncBoardRec(rec);
    }
  }
  // 红线
  for (const o of layout.objects) {
    if (o.type === 'redline') {
      const mesh = makeRedlineMesh(o);
      ed.group.add(mesh);
      mesh.userData.pick = { type: 'redline', objectId: o.id };
      ed.picks.push(mesh);
      ed.lineRecs.set(o.id, { obj: o, mesh });
    }
  }
  // 作品单元
  const data = state.data;
  for (const unit of layout.units) {
    const work = data.works.find((w) => w.id === unit.workId);
    if (!work) continue;
    const rec = buildUnitGroup(unit, work, data, { mode: 'editor' });
    ed.group.add(rec.group);
    const lim = unitLimit(unit);
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(8, 5.5, 2.4)),
      new THREE.LineBasicMaterial({ color: 0xffc26b, transparent: true, opacity: 0.85, depthTest: false })
    );
    outline.position.y = lim.h / 2;
    outline.scale.set(lim.w / 8, lim.h / 5.5, lim.d / 2.4);
    outline.visible = false; outline.renderOrder = 10;
    rec.group.add(outline);
    const r = { unit, work, group: rec.group, items: rec.items, outline };
    ed.unitRecs.set(unit.id, r);
    syncUnitGroup(r);
  }
  ed.itemOutline = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.PlaneGeometry(1.06, 1.06)),
    new THREE.LineBasicMaterial({ color: 0xffd28a, transparent: true, opacity: 1, depthTest: false })
  );
  ed.itemOutline.visible = false; ed.itemOutline.renderOrder = 12;
  ed.itemOutline.position.z = 0.02;
}

/* ================= 编辑器 UI ================= */
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
function setStatus(msg) { const el = $('#cu-status'); if (el) el.textContent = msg; }
function fmtNum(v, d = 2) { return Number(v).toFixed(d); }

function rangeField(label, value, min, max, step, fmt, onInput, onDone) {
  const wrap = h('label', { class: 'cu-field range' });
  wrap.append(h('span', {}, label));
  const valEl = h('em', {}, fmt(value));
  const input = h('input', { type: 'range', min, max, step, value });
  input.addEventListener('input', () => {
    const v = Number(input.value);
    valEl.textContent = fmt(v);
    onInput(v);
  });
  if (onDone) input.addEventListener('change', () => onDone());
  wrap.append(h('div', { class: 'cu-range' }, input, valEl));
  return wrap;
}
function numField(label, value, min, max, step, unit, onChange) {
  const wrap = h('label', { class: 'cu-field' });
  wrap.append(h('span', {}, unit ? `${label}（${unit}）` : label));
  const input = h('input', { type: 'number', min, max, step, value: fmtNum(value, 2) });
  input.addEventListener('change', () => {
    let v = Number(input.value); if (!Number.isFinite(v)) v = value;
    v = clamp(v, min, max);
    input.value = fmtNum(v, 2);
    onChange(v);
  });
  wrap.append(input);
  return wrap;
}

function setSelection(sel) {
  ed.selection = sel || null;
  refreshUI();
}

function focusSelection() {
  const sel = ed.selection;
  if (!sel) { frameRoom(); return; }
  if (sel.type === 'unit' || sel.type === 'item') {
    const rec = ed.unitRecs.get(sel.unitId);
    if (!rec) return;
    ed.target.set(rec.group.position.x, 2.3, rec.group.position.z);
    ed.orbit.dist = clamp(ed.orbit.dist, 6, 14);
  } else if (sel.type === 'board') {
    const rec = ed.boardRecs.get(sel.objectId);
    if (!rec) return;
    ed.target.set(rec.group.position.x, Math.min(2.4, rec.board.h / 2), rec.group.position.z);
    ed.orbit.dist = clamp(ed.orbit.dist, 8, 18);
  } else if (sel.type === 'redline') {
    const rec = ed.lineRecs.get(sel.objectId);
    if (!rec) return;
    ed.target.set(rec.obj.x, 0.4, rec.obj.z);
    ed.orbit.dist = clamp(ed.orbit.dist, 8, 20);
  }
}

function refreshHighlights() {
  const sel = ed.selection;
  for (const rec of ed.unitRecs.values()) rec.outline.visible = !!(sel && (sel.type === 'unit' || sel.type === 'item') && sel.unitId === rec.unit.id);
  for (const rec of ed.boardRecs.values()) rec.outline.visible = !!(sel && sel.type === 'board' && sel.objectId === rec.board.id);
  for (const rec of ed.lineRecs.values()) {
    const on = !!(sel && sel.type === 'redline' && sel.objectId === rec.obj.id);
    rec.mesh.material.emissive.set(on ? 0x5a0008 : 0x2c0005);
    rec.mesh.material.emissiveIntensity = on ? 1.3 : 0.55;
  }
  if (ed.itemOutline.parent) ed.itemOutline.parent.remove(ed.itemOutline);
  ed.itemOutline.visible = false;
  if (sel && sel.type === 'item') {
    const rec = ed.unitRecs.get(sel.unitId);
    const it = rec && rec.items.find((x) => x.idx === sel.itemIdx);
    if (it) { it.mesh.add(ed.itemOutline); ed.itemOutline.visible = true; }
  }
}

function selectUnit(id) { setSelection({ type: 'unit', unitId: id }); }
function selectItem(unitId, itemIdx) { setSelection({ type: 'item', unitId, itemIdx }); }
function selectBoard(id) { setSelection({ type: 'board', objectId: id }); }
function selectLine(id) { setSelection({ type: 'redline', objectId: id }); }
function clearSelection() { setSelection(null); }

function rebuildChips() {
  const box = $('#cu-chips'); if (!box) return;
  box.replaceChildren();
  const sel = ed.selection;
  let bn = 0, ln = 0;
  for (const o of ed.layout.objects) {
    if (o.type === 'board') {
      bn += 1;
      const b = h('button', { class: 'cu-chip' + (sel && sel.type === 'board' && sel.objectId === o.id ? ' on' : ''), type: 'button', onclick: () => selectBoard(o.id) }, `展板 ${bn}`);
      box.append(b);
    }
  }
  for (const o of ed.layout.objects) {
    if (o.type === 'redline') {
      ln += 1;
      const b = h('button', { class: 'cu-chip' + (sel && sel.type === 'redline' && sel.objectId === o.id ? ' on' : ''), type: 'button', onclick: () => selectLine(o.id) }, `红线 ${ln}`);
      box.append(b);
    }
  }
  box.hidden = !box.children.length;
}

function markDirty() {
  ed.dirty = true;
  setStatus('已改动，正在保存…');
  clearTimeout(ed.saveTimer);
  ed.saveTimer = setTimeout(() => { saveNow(); }, 900);
}

function buildInspector() {
  const box = $('#cu-inspector'); if (!box) return;
  box.replaceChildren();
  const sel = ed.selection;
  if (!sel) { box.hidden = true; return; }
  box.hidden = false;
  const add = (...nodes) => box.append(...nodes.flat(Infinity).filter(Boolean));
  const head = (title, ...extra) => h('div', { class: 'cu-head' }, h('h3', {}, title), h('div', { class: 'cu-row', style: 'margin:0' }, ...extra));
  const back = (label, fn) => h('button', { class: 'cu-btn', type: 'button', onclick: fn }, label);
  const focusBtn = h('button', { class: 'cu-btn', type: 'button', onclick: focusSelection }, '聚焦');

  if (sel.type === 'unit') {
    const rec = ed.unitRecs.get(sel.unitId); if (!rec) return;
    const u = rec.unit, lim = unitLimit(u);
    add(head(`作品单元 · 《${rec.work.title || '无题'}》`, focusBtn));
    add(h('p', { class: 'cu-hint' }, '拖动画面里的作品可以整体移动这个单元。轻点任意一张图，可以单独调整它的位置、大小和角度。'));
    add(h('div', { class: 'cu-fields' },
      numField('位置 X', u.x, -ed.layout.lx / 2, ed.layout.lx / 2, 0.1, 'm', (v) => { const p = clampUnitCenter(u, v, u.z); u.x = p.x; u.hostId = null; syncUnitGroup(rec); markDirty(); }),
      numField('位置 Z', u.z, -ed.layout.lz / 2, ed.layout.lz / 2, 0.1, 'm', (v) => { const p = clampUnitCenter(u, u.x, v); u.z = p.z; u.hostId = null; syncUnitGroup(rec); markDirty(); }),
      rangeField('整体旋转', u.rot, -Math.PI, Math.PI, 0.01, (v) => Math.round(v * 180 / Math.PI) + '°', (v) => { u.rot = v; const p = clampUnitCenter(u, u.x, u.z); u.x = p.x; u.z = p.z; syncUnitGroup(rec); markDirty(); }),
    ));
    add(h('p', { class: 'cu-hint' }, `单元范围：宽 ${fmtNum(lim.w, 1)}m × 高 ${lim.h}m × 深 ${lim.d}m（随作品内容多少而定）`));
    const btns = h('div', { class: 'cu-row' },
      h('button', { class: 'cu-btn', type: 'button', onclick: () => { snapUnitToNearestBoard(rec); } }, '贴到最近展板'),
    );
    add(btns);
    return;
  }

  if (sel.type === 'item') {
    const rec = ed.unitRecs.get(sel.unitId); if (!rec) return;
    const it = rec.items.find((x) => x.idx === sel.itemIdx); if (!it) return;
    const item = it.item, u = rec.unit, lim = unitLimit(u);
    const isTitle = item.kind === 'title';
    const what = isTitle ? '标题牌' : '图片';
    add(head(`${what} · 《${rec.work.title || '无题'}》`,
      back('← 整体单元', () => selectUnit(u.id)), focusBtn));
    add(h('p', { class: 'cu-hint' }, '拖动这张画面可以移动它；下面的滑杆可以调大小、平面旋转和朝向。'));
    const ratio = item.w / item.h;
    const setW = (w) => {
      let nw = clamp(w, 0.35, Math.min(6.5, lim.w));
      let nh = nw / ratio;
      if (nh > lim.h - 0.2) { nh = lim.h - 0.2; nw = nh * ratio; }
      item.w = nw; item.h = nh;
      item.lx = clamp(item.lx, -(lim.w / 2 - nw / 2), lim.w / 2 - nw / 2);
      item.ly = clamp(item.ly, nh / 2 + 0.1, lim.h - nh / 2 - 0.05);
      syncUnitGroup(rec);
      markDirty();
    };
    add(h('div', { class: 'cu-fields' },
      rangeField('水平位置', item.lx, -(lim.w / 2), lim.w / 2, 0.01, (v) => fmtNum(v, 2) + 'm', (v) => { item.lx = clamp(v, -(lim.w / 2 - item.w / 2), lim.w / 2 - item.w / 2); syncUnitGroup(rec); markDirty(); }),
      rangeField('中心高度', item.ly, 0.2, lim.h - 0.1, 0.01, (v) => fmtNum(v, 2) + 'm', (v) => { item.ly = clamp(v, item.h / 2 + 0.08, lim.h - item.h / 2 - 0.03); syncUnitGroup(rec); markDirty(); }),
      rangeField('前后位置', item.lz, -1.1, 1.1, 0.01, (v) => fmtNum(v, 2) + 'm', (v) => { item.lz = v; syncUnitGroup(rec); markDirty(); }),
      rangeField('大小', item.w, 0.35, Math.min(6.5, lim.w), 0.01, (v) => fmtNum(v, 2) + 'm', (v) => setW(v), () => buildInspector()),
      rangeField('平面旋转', item.rz, -Math.PI, Math.PI, 0.01, (v) => Math.round(v * 180 / Math.PI) + '°', (v) => { item.rz = v; syncUnitGroup(rec); markDirty(); }),
      rangeField('朝向旋转', item.ry, -Math.PI / 2, Math.PI / 2, 0.01, (v) => Math.round(v * 180 / Math.PI) + '°', (v) => { item.ry = v; syncUnitGroup(rec); markDirty(); }),
    ));
    add(h('div', { class: 'cu-row' },
      h('button', { class: 'cu-btn', type: 'button', onclick: () => { item.rz = 0; item.ry = 0; syncUnitGroup(rec); markDirty(); buildInspector(); } }, '摆正'),
    ));
    return;
  }

  if (sel.type === 'board') {
    const rec = ed.boardRecs.get(sel.objectId); if (!rec) return;
    const b = rec.board;
    add(head(`展板 ${[...ed.boardRecs.keys()].indexOf(b.id) + 1}`, focusBtn));
    add(h('p', { class: 'cu-hint' }, '把作品单元移到展板附近，选中单元再点「贴到最近展板」，作品就会贴在展板上，展板移动时它们会跟着走。'));
    add(h('div', { class: 'cu-fields' },
      numField('位置 X', b.x, -ed.layout.lx / 2, ed.layout.lx / 2, 0.1, 'm', (v) => { applyBoardDelta(rec, v - b.x, 0); }),
      numField('位置 Z', b.z, -ed.layout.lz / 2, ed.layout.lz / 2, 0.1, 'm', (v) => { applyBoardDelta(rec, 0, v - b.z); }),
      rangeField('旋转', b.rot, -Math.PI, Math.PI, 0.01, (v) => Math.round(v * 180 / Math.PI) + '°', (v) => { rotateBoard(rec, v); }),
      rangeField('宽度', b.w, 1.5, Math.max(2, ed.layout.lx - 1), 0.05, (v) => fmtNum(v, 1) + 'm', (v) => { b.w = v; syncBoardRec(rec); markDirty(); }),
      rangeField('高度', b.h, 2, WALL_H, 0.05, (v) => fmtNum(v, 1) + 'm', (v) => { b.h = v; syncBoardRec(rec); markDirty(); }),
    ));
    add(h('div', { class: 'cu-row' },
      h('button', { class: 'cu-btn danger', type: 'button', onclick: () => deleteObject(b.id) }, '删除展板'),
    ));
    return;
  }

  if (sel.type === 'redline') {
    const rec = ed.lineRecs.get(sel.objectId); if (!rec) return;
    const o = rec.obj;
    add(head(`红线 ${[...ed.lineRecs.keys()].indexOf(o.id) + 1}`, focusBtn));
    add(h('p', { class: 'cu-hint' }, '红线像原版摄影展厅那样贴在地面上，可以拖动、转向、拉长和改变起伏。'));
    add(h('div', { class: 'cu-fields' },
      numField('位置 X', o.x, -ed.layout.lx / 2, ed.layout.lx / 2, 0.1, 'm', (v) => { o.x = v; syncLineRec(rec); markDirty(); }),
      numField('位置 Z', o.z, -ed.layout.lz / 2, ed.layout.lz / 2, 0.1, 'm', (v) => { o.z = v; syncLineRec(rec); markDirty(); }),
      rangeField('角度', o.rot, -Math.PI, Math.PI, 0.01, (v) => Math.round(v * 180 / Math.PI) + '°', (v) => { o.rot = v; syncLineRec(rec); markDirty(); }),
      rangeField('长度', o.len, 2, Math.max(4, ed.layout.lx - 1), 0.05, (v) => fmtNum(v, 1) + 'm', (v) => { o.len = v; rebuildLineGeometry(rec); markDirty(); }),
      rangeField('起伏', o.wave, 0, 1.6, 0.01, (v) => fmtNum(v, 2), (v) => { o.wave = v; rebuildLineGeometry(rec); markDirty(); }),
    ));
    add(h('div', { class: 'cu-row' },
      h('button', { class: 'cu-btn', type: 'button', onclick: () => { o.seed = Math.random() * 6; rebuildLineGeometry(rec); markDirty(); } }, '换一种走势'),
      h('button', { class: 'cu-btn danger', type: 'button', onclick: () => deleteObject(o.id) }, '删除红线'),
    ));
    return;
  }
}

function refreshUI() {
  buildInspector();
  rebuildChips();
  refreshHighlights();
}

/* 编辑器：贴到最近展板 / 移动 / 旋转 / 删除 */
function boardLocal(b, x, z) {
  const dx = x - b.x, dz = z - b.z;
  const [lx, lz] = rotXZ(dx, dz, -b.rot);
  return { lx, lz };
}
function snapUnitToNearestBoard(rec) {
  const u = rec.unit;
  let best = null, bestD = Infinity;
  for (const bRec of ed.boardRecs.values()) {
    const b = bRec.board;
    const d = Math.hypot(u.x - b.x, u.z - b.z);
    if (d < bestD) { bestD = d; best = bRec; }
  }
  if (!best) { setStatus('还没有展板，先点「＋ 展板」加一块'); return; }
  const b = best.board;
  const local = boardLocal(b, u.x, u.z);
  const face = local.lz >= 0 ? 1 : -1;
  const lim = unitLimit(u);
  const half = Math.min(lim.w / 2, Math.max(0.6, b.w / 2 - 0.2));
  const lx = clamp(local.lx, -b.w / 2 + half, b.w / 2 - half);
  const off = face * (BOARD_THICK / 2 + 0.07);
  const [ox, oz] = rotXZ(lx, off, b.rot);
  u.x = clamp(b.x + ox, -ed.layout.lx / 2 + 0.2, ed.layout.lx / 2 - 0.2);
  u.z = clamp(b.z + oz, -ed.layout.lz / 2 + 0.2, ed.layout.lz / 2 - 0.2);
  u.rot = b.rot + (face > 0 ? 0 : Math.PI);
  u.hostId = b.id;
  syncUnitGroup(rec);
  markDirty();
  setStatus('已贴到展板，移动展板时这个单元会跟着走');
}

function applyBoardDelta(rec, dx, dz) {
  const b = rec.board;
  const b2 = { ...b, x: clamp(b.x + dx, -ed.layout.lx / 2, ed.layout.lx / 2), z: clamp(b.z + dz, -ed.layout.lz / 2, ed.layout.lz / 2) };
  const adx = b2.x - b.x, adz = b2.z - b.z;
  b.x = b2.x; b.z = b2.z;
  syncBoardRec(rec);
  for (const uRec of ed.unitRecs.values()) {
    if (uRec.unit.hostId === b.id) { uRec.unit.x += adx; uRec.unit.z += adz; syncUnitGroup(uRec); }
  }
  markDirty();
  return { dx: adx, dz: adz };
}
function rotateBoard(rec, rot) {
  const b = rec.board;
  const old = b.rot, d = rot - old;
  for (const uRec of ed.unitRecs.values()) {
    if (uRec.unit.hostId !== b.id) continue;
    const u = uRec.unit;
    const [lx, lz] = rotXZ(u.x - b.x, u.z - b.z, -old);
    const [nx, nz] = rotXZ(lx, lz, rot);
    u.x = b.x + nx; u.z = b.z + nz; u.rot += d;
    syncUnitGroup(uRec);
  }
  b.rot = rot;
  syncBoardRec(rec);
  markDirty();
}
function deleteObject(id) {
  const bRec = ed.boardRecs.get(id);
  if (bRec) {
    for (const uRec of ed.unitRecs.values()) if (uRec.unit.hostId === id) uRec.unit.hostId = null;
    disposeObject3D(bRec.group);
    ed.boardRecs.delete(id);
    ed.layout.objects = ed.layout.objects.filter((o) => o.id !== id);
    ed.picks = ed.picks.filter((m) => !(m.userData.pick && m.userData.pick.objectId === id));
  }
  const lRec = ed.lineRecs.get(id);
  if (lRec) {
    disposeObject3D(lRec.mesh);
    ed.lineRecs.delete(id);
    ed.layout.objects = ed.layout.objects.filter((o) => o.id !== id);
    ed.picks = ed.picks.filter((m) => !(m.userData.pick && m.userData.pick.objectId === id));
  }
  clearSelection(); markDirty();
}
function disposeObject3D(obj) {
  const dm = (m) => {
    if (!m) return;
    if (m.userData && m.userData.shared) return;
    if (m.map && m.map.dispose) m.map.dispose();
    m.dispose();
  };
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(dm);
  });
  if (obj.parent) obj.parent.remove(obj);
}

function addBoard() {
  const id = uid('b');
  const zCandidates = [-6, 0, 6, -3, 3];
  let z = 0;
  for (const c of zCandidates) {
    if (Math.abs(c) > ed.layout.lz / 2 - 2) continue;
    if ([...ed.boardRecs.values()].every((r) => Math.abs(r.board.z - c) > 2.2)) { z = c; break; }
  }
  const board = { id, type: 'board', x: 0, z, rot: 0, w: Math.min(6, Math.max(2, ed.layout.lx - 4)), h: WALL_H };
  ed.layout.objects.push(board);
  const g = makeBoardGroup(board);
  ed.group.add(g);
  const panel = g.userData.panel;
  panel.userData.pick = { type: 'board', objectId: id };
  ed.picks.push(panel);
  const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(8, 5.5, 0.14)),
    new THREE.LineBasicMaterial({ color: 0xffc26b, transparent: true, opacity: 0.95, depthTest: false }));
  outline.visible = false; outline.renderOrder = 10; g.add(outline);
  const rec = { board, group: g, panel, outline };
  ed.boardRecs.set(id, rec); syncBoardRec(rec);
  selectBoard(id); markDirty();
}
function addRedline() {
  const id = uid('l');
  const o = { id, type: 'redline', x: 0, z: 0, rot: 0, len: Math.min(10, Math.max(4, ed.layout.lx - 4)), wave: 0.5, seed: Math.random() * 6 };
  ed.layout.objects.push(o);
  const mesh = makeRedlineMesh(o);
  ed.group.add(mesh);
  mesh.userData.pick = { type: 'redline', objectId: id };
  ed.picks.push(mesh);
  ed.lineRecs.set(id, { obj: o, mesh });
  selectLine(id); markDirty();
}

function serializeLayout() {
  const units = ed.layout.units.map((u) => ({
    id: u.id, workId: u.workId, x: r3(u.x), z: r3(u.z), rot: r3(u.rot), hostId: u.hostId || null,
    items: u.items.map((it) => ({ kind: it.kind, workId: it.workId, fileId: it.fileId, lx: r3(it.lx), ly: r3(it.ly), lz: r3(it.lz), w: r3(it.w), h: r3(it.h), rz: r3(it.rz || 0), ry: r3(it.ry || 0) })),
  }));
  const objects = ed.layout.objects.map((o) => o.type === 'board'
    ? { id: o.id, type: 'board', x: r3(o.x), z: r3(o.z), rot: r3(o.rot), w: r3(o.w), h: r3(o.h) }
    : { id: o.id, type: 'redline', x: r3(o.x), z: r3(o.z), rot: r3(o.rot), len: r3(o.len), wave: r3(o.wave), seed: r3(o.seed) });
  return { v: 1, lx: ed.layout.lx, lz: ed.layout.lz, units, objects };
}

async function saveNow(force) {
  if (ed.saving) { clearTimeout(ed.saveTimer); ed.saveTimer = setTimeout(() => saveNow(force), 500); return; }
  if (!force && !ed.dirty) return;
  ed.saving = true;
  setStatus('保存中…');
  try {
    await api('hall_layouts?on_conflict=owner', {
      method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
      body: { owner: ed.user.id, layout: serializeLayout(), updated_at: new Date().toISOString() },
    });
    ed.dirty = false;
    const t = new Date();
    setStatus(`已保存 · ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`);
  } catch (e) {
    setStatus('保存失败：' + (e && e.message || e));
  } finally { ed.saving = false; }
}

/* ================= 编辑器：相机与操作 ================= */
function rayFromEvent(e) {
  const rect = canvas.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  const y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  const rc = new THREE.Raycaster();
  rc.setFromCamera(new THREE.Vector2(x, y), camera);
  return rc;
}
function pickEditor(e) {
  const rc = rayFromEvent(e);
  const hits = rc.intersectObjects(ed.picks, false);
  return hits.length ? hits[0] : null;
}
function updateOrbitCamera() {
  const { yaw, pitch, dist } = ed.orbit;
  camera.position.set(
    ed.target.x + Math.sin(yaw) * Math.cos(pitch) * dist,
    ed.target.y + Math.sin(pitch) * dist,
    ed.target.z + Math.cos(yaw) * Math.cos(pitch) * dist
  );
  camera.lookAt(ed.target);
  camera.updateMatrixWorld();
}
function frameRoom() {
  // 无天花板剖面：从房间东南角上方斜看全厅
  ed.target.set(0, 2.1, 0);
  const camX = ed.layout.lx / 2 + 2;
  const camZ = ed.layout.lz / 2 + 2;
  const camY = 10;
  const dx = camX, dz = camZ, dy = camY - ed.target.y;
  ed.orbit.yaw = Math.atan2(dx, dz);
  ed.orbit.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  ed.orbit.dist = clamp(Math.hypot(dx, dy, dz), 12, 80);
}

function dragStartGround(e, targetX, targetZ) {
  const rc = rayFromEvent(e);
  const hit = new THREE.Vector3();
  if (!rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)) return null;
  return { x: targetX - hit.x, z: targetZ - hit.z };
}
function dragStartItem(e, rec, itemIdx) {
  const it = rec.items.find((x) => x.idx === itemIdx);
  if (!it) return null;
  const rc = rayFromEvent(e);
  const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(rec.group.quaternion).normalize();
  const world = rec.group.localToWorld(new THREE.Vector3(it.item.lx, it.item.ly, it.item.lz));
  const hit = new THREE.Vector3();
  if (!rc.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(normal, world), hit)) return null;
  return { plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, world), grab: world.clone().sub(hit) };
}
function onCurateDown(e) {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
  ed.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ed.pointers.size === 2) {
    const [a, b] = [...ed.pointers.values()];
    ed.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    ed.press = null; ed.drag = null;
    return;
  }
  if (ed.pointers.size > 2) return;
  const rect = canvas.getBoundingClientRect();
  const hit = pickEditor(e);
  ed.press = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, hit, drillItem: null, orbit: false };
  if (hit) {
    const p = hit.object.userData.pick;
    if (p.type === 'item') {
      const sel = ed.selection;
      let kind = 'unit';
      if (sel && sel.type === 'item' && sel.unitId === p.unitId) {
        if (sel.itemIdx !== p.itemIdx) selectItem(p.unitId, p.itemIdx);
        kind = 'item';
      } else if (sel && sel.type === 'unit' && sel.unitId === p.unitId) {
        kind = 'unit'; ed.press.drillItem = p.itemIdx;
      } else {
        selectUnit(p.unitId); kind = 'unit';
      }
      const rec = ed.unitRecs.get(p.unitId);
      if (!rec) { ed.press = null; return; }
      if (kind === 'item') {
        const g = dragStartItem(e, rec, p.itemIdx);
        if (g) ed.drag = { kind: 'item', unitId: p.unitId, itemIdx: p.itemIdx, plane: g.plane, grab: g.grab };
      } else {
        const g = dragStartGround(e, rec.unit.x, rec.unit.z);
        if (g) ed.drag = { kind: 'unit', unitId: p.unitId, gx: g.x, gz: g.z };
      }
      return;
    }
    if (p.type === 'board') {
      const rec = ed.boardRecs.get(p.objectId); if (!rec) { ed.press = null; return; }
      selectBoard(p.objectId);
      const g = dragStartGround(e, rec.board.x, rec.board.z);
      if (g) ed.drag = { kind: 'board', objectId: p.objectId, gx: g.x, gz: g.z };
      return;
    }
    if (p.type === 'redline') {
      const rec = ed.lineRecs.get(p.objectId); if (!rec) { ed.press = null; return; }
      selectLine(p.objectId);
      const g = dragStartGround(e, rec.obj.x, rec.obj.z);
      if (g) ed.drag = { kind: 'redline', objectId: p.objectId, gx: g.x, gz: g.z };
      return;
    }
  }
  ed.press.orbit = true;
}
function onCurateMove(e) {
  if (!ed.pointers.has(e.pointerId)) return;
  ed.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ed.pointers.size === 2 && ed.pinch) {
    const [a, b] = [...ed.pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (ed.pinch.dist > 0) ed.orbit.dist = clamp(ed.orbit.dist * ed.pinch.dist / Math.max(1, dist), 3, 160);
    const dx = mid.x - ed.pinch.mid.x, dy = mid.y - ed.pinch.mid.y;
    if (dx || dy) {
      const fov = THREE.MathUtils.degToRad(camera.fov);
      const perPx = (2 * ed.orbit.dist * Math.tan(fov / 2)) / Math.max(1, window.innerHeight);
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const fwd = new THREE.Vector3(); camera.getWorldDirection(fwd); fwd.y = 0;
      if (fwd.lengthSq() > 1e-6) fwd.normalize();
      ed.target.addScaledVector(right, -dx * perPx);
      ed.target.addScaledVector(fwd, dy * perPx);
      ed.target.x = clamp(ed.target.x, -ed.layout.lx / 2, ed.layout.lx / 2);
      ed.target.z = clamp(ed.target.z, -ed.layout.lz / 2, ed.layout.lz / 2);
    }
    ed.pinch.dist = dist; ed.pinch.mid = mid;
    return;
  }
  if (ed.press && ed.press.id === e.pointerId) {
    if (!ed.press.moved && Math.hypot(e.clientX - ed.press.x, e.clientY - ed.press.y) > 4) ed.press.moved = true;
    if (!ed.press.moved) return;
  }
  if (ed.drag) {
    const rc = rayFromEvent(e);
    if (ed.drag.kind === 'unit') {
      const rec = ed.unitRecs.get(ed.drag.unitId); if (!rec) return;
      const hit = new THREE.Vector3();
      if (!rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)) return;
      const p = clampUnitCenter(rec.unit, hit.x + ed.drag.gx, hit.z + ed.drag.gz);
      rec.unit.x = p.x; rec.unit.z = p.z;
      rec.unit.hostId = null;
      syncUnitGroup(rec);
    } else if (ed.drag.kind === 'item') {
      const rec = ed.unitRecs.get(ed.drag.unitId); if (!rec) return;
      const it = rec.items.find((x) => x.idx === ed.drag.itemIdx); if (!it) return;
      const hit = new THREE.Vector3();
      if (!rc.ray.intersectPlane(ed.drag.plane, hit)) return;
      hit.add(ed.drag.grab);
      const local = rec.group.worldToLocal(hit.clone());
      const lim = unitLimit(rec.unit);
      it.item.lx = clamp(local.x, -(lim.w / 2 - it.item.w / 2), lim.w / 2 - it.item.w / 2);
      it.item.ly = clamp(local.y, it.item.h / 2 + 0.08, lim.h - it.item.h / 2 - 0.03);
      syncUnitGroup(rec);
    } else if (ed.drag.kind === 'board') {
      const rec = ed.boardRecs.get(ed.drag.objectId); if (!rec) return;
      const hit = new THREE.Vector3();
      if (!rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)) return;
      const tx = hit.x + ed.drag.gx, tz = hit.z + ed.drag.gz;
      applyBoardDelta(rec, tx - rec.board.x, tz - rec.board.z);
    } else if (ed.drag.kind === 'redline') {
      const rec = ed.lineRecs.get(ed.drag.objectId); if (!rec) return;
      const hit = new THREE.Vector3();
      if (!rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)) return;
      rec.obj.x = clamp(hit.x + ed.drag.gx, -ed.layout.lx / 2, ed.layout.lx / 2);
      rec.obj.z = clamp(hit.z + ed.drag.gz, -ed.layout.lz / 2, ed.layout.lz / 2);
      syncLineRec(rec);
    }
    return;
  }
  if (ed.press && ed.press.orbit && ed.press.moved) {
    const dx = e.clientX - ed.press.x, dy = e.clientY - ed.press.y;
    ed.orbit.yaw -= dx * 0.006;
    ed.orbit.pitch = clamp(ed.orbit.pitch + dy * 0.004, 0.12, 1.45);
    ed.press.x = e.clientX; ed.press.y = e.clientY;
  }
}
function onCurateUp(e) {
  const press = ed.press;
  const p = press && press.id === e.pointerId ? press : null;
  ed.pointers.delete(e.pointerId);
  if (ed.pointers.size < 2) ed.pinch = null;
  if (p) {
    if (!p.moved) {
      if (p.drillItem != null) selectItem(p.hit.object.userData.pick.unitId, p.drillItem);
      else if (p.orbit) clearSelection();
    } else {
      if (ed.drag) {
        if (ed.drag.kind === 'unit' || ed.drag.kind === 'board' || ed.drag.kind === 'redline' || ed.drag.kind === 'item') markDirty();
        buildInspector();
      }
    }
    ed.press = null;
  }
  ed.drag = null;
}
function onCurateWheel(e) {
  e.preventDefault();
  ed.orbit.dist = clamp(ed.orbit.dist * (1 + e.deltaY * 0.0012), 3, 160);
}

function animateCurate(now) {
  requestAnimationFrame(animateCurate);
  last = now;
  updateOrbitCamera();
  renderer.render(scene, camera);
  tickFps(now);
}

/* ================= 编辑器：开始 ================= */
function failCurate(msg) {
  const el = $('#curate-loading');
  el.hidden = false;
  el.replaceChildren();
  el.append(h('div', {}, h('div', { style: 'margin-bottom:14px' }, msg),
    h('a', { href: '../#/me' }, '← 回个人中心')));
}

function mountEditorLayout(layout) {
  disposeSceneContents();
  state.built = false;
  const room = { cx: 0, cz: 0, lx: layout.lx, lz: layout.lz, rot: 0, doors: [{ side: 'e', a: -1.5, b: 1.5 }], wallSides: ['n', 's', 'w', 'e'] };
  const b = roomBounds(room);
  addFloorOnly(b.x0, b.x1, b.z0, b.z1);
  for (const side of room.wallSides) addRoomSide(b, side, room.doors);
  ed.layout = layout;
  ed.room = room;
  ed.selection = null;
  createEditorRecs(layout);
  for (const rec of state.panels) beginPanelLoad(rec);
  frameRoom();
  refreshUI();
}

async function startCurate() {
  document.body.classList.add('curate');
  const intro = $('#intro'); if (intro) intro.hidden = true;
  const hud = $('#hud'); if (hud) hud.hidden = true;
  const loading = $('#curate-loading'); loading.hidden = false; loading.textContent = '正在布置你的展厅…';

  if (!USER || !USER.id) {
    failCurate('请先在网站登录账号，再从个人中心的「自主策展」进来。');
    return;
  }
  ed.user = USER;
  try { await loadTexturesPreload(); } catch (_) {}
  try {
    state.data = await fetchData();
    const works = state.data.authorWorks[USER.id] || state.data.works.filter((w) => w.owner === USER.id);
    if (!works.length) { failCurate('你还没有发布过作品，发布之后再回来策展吧。'); return; }
    const rows = await api(`hall_layouts?select=owner,layout&owner=eq.${encodeURIComponent(USER.id)}&limit=1`).catch(() => []);
    const saved = rows && rows[0] ? rows[0].layout : null;
    const layout = saved && saved.v === 1 && Array.isArray(saved.units)
      ? resolveSavedLayout(saved, works, state.data)
      : buildDefaultAuthorLayout(works, state.data);
    // 编辑器里始终是“门在 +x”的本地坐标系
    ed.on = true;
    mountEditorLayout(layout);
    loading.hidden = true;
    const ui = $('#curate-ui'); ui.hidden = false;
    const title = $('#cu-title');
    const prof = state.data.profById[USER.id];
    title.textContent = `${(prof && prof.nickname) || USER.nickname || '我'} 的展厅 · 自主策展`;
    setStatus('拖动空白处旋转视角 · 双指缩放 / 拖动平移 · 点作品开始调整');
    requestAnimationFrame(animateCurate);
    updatePanelLOD();
  } catch (e) {
    failCurate('展厅加载失败：' + (e && e.message || e));
  }
}

/* ================= 启动 ================= */
async function loadTexturesPreload() {
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  try { await document.fonts.load('600 40px "Gallery Serif"'); } catch (_) { /* 字体失败无妨 */ }
}

/* 音效：极简风噪 */
let audioCtx = null;
function initAudio() {
  if (CURATE) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = new AC();
    const buf = audioCtx.createBuffer(1, audioCtx.sampleRate * 2, audioCtx.sampleRate);
    const d = buf.getChannelData(0);
    let lastV = 0;
    for (let i = 0; i < d.length; i++) { const white = Math.random() * 2 - 1; lastV = (lastV + 0.02 * white) / 1.02; d[i] = lastV * 0.5; }
    const src = audioCtx.createBufferSource(); src.buffer = buf; src.loop = true;
    const g = audioCtx.createGain(); g.gain.value = 0.02;
    src.connect(g).connect(audioCtx.destination); src.start();
  } catch (_) { /* 忽略 */ }
}
initAudio();

function signatureOf(data, rows) {
  return JSON.stringify([
    data.works.length, data.files.length, data.posts.length,
    data.works.slice(0, 3).map((w) => w.id).join(','),
    (rows || []).map((r) => r.owner + ':' + (r.updated_at || '')).join('|'),
  ]);
}

async function start() {
  resize();
  if (CURATE) { await startCurate(); return; }
  const hud = $('#hud'); if (hud) hud.classList.add('hidden');
  try { await loadTexturesPreload(); } catch (_) {}
  try {
    state.data = await fetchData();
    const rows = await fetchPublicLayouts();
    state.sig = signatureOf(state.data, rows);
    buildPublicHall(state.data, rows);
  } catch (e) {
    const el = $('#boot-error'); el.hidden = false;
    el.textContent = '展厅加载失败：' + (e && e.message || e);
    return;
  }
  requestAnimationFrame(animateWalk);
  setInterval(async () => {
    try {
      if (document.hidden) return;
      const d = await fetchData();
      const rows = await fetchPublicLayouts();
      const sig = signatureOf(d, rows);
      if (sig !== state.sig) {
        state.data = d; state.sig = sig;
        buildPublicHall(d, rows);
        state.currentRoom = null;
      }
    } catch (_) { /* 静默 */ }
  }, 30000);
}

/* 进入按钮 */
const enterBtn = $('#enter-btn');
if (enterBtn) enterBtn.addEventListener('click', () => {
  $('#intro').classList.add('hidden');
  $('#hud').classList.remove('hidden');
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
});

/* ================= 编辑器事件绑定 ================= */
function bindCurateUI() {
  if (!CURATE) return;
  $('#cu-save').addEventListener('click', () => saveNow(true));
  $('#cu-add-board').addEventListener('click', addBoard);
  $('#cu-add-line').addEventListener('click', addRedline);
  $('#cu-frame').addEventListener('click', () => { frameRoom(); refreshUI(); });
  $('#cu-back').addEventListener('click', async (e) => {
    e.preventDefault();
    if (ed.dirty) await saveNow(true);
    location.href = '../#/me';
  });
  $('#cu-reset').addEventListener('click', async () => {
    if (!confirm('恢复默认布局？你自己摆放的位置、展板和红线都会被清掉。')) return;
    ed.layout = buildDefaultAuthorLayout(state.data.authorWorks[USER.id] || state.data.works.filter((w) => w.owner === USER.id), state.data);
    try {
      await api(`hall_layouts?owner=eq.${encodeURIComponent(USER.id)}`, { method: 'DELETE', prefer: 'return=minimal' });
    } catch (_) { /* 忽略 */ }
    ed.dirty = false;
    mountEditorLayout(ed.layout);
    setStatus('已恢复默认布局');
  });
  canvas.addEventListener('pointerdown', onCurateDown);
  canvas.addEventListener('pointermove', onCurateMove);
  canvas.addEventListener('pointerup', onCurateUp);
  canvas.addEventListener('pointercancel', (e) => { ed.pointers.delete(e.pointerId); ed.press = null; ed.drag = null; ed.pinch = null; });
  canvas.addEventListener('wheel', onCurateWheel, { passive: false });
  document.addEventListener('visibilitychange', () => { if (document.hidden && ed.dirty) saveNow(); });
  window.addEventListener('beforeunload', (e) => { if (ed.dirty) { e.preventDefault(); e.returnValue = ''; } });
}
bindCurateUI();

/* 调试与测试用的小把手（不影响正常使用） */
window.__hall = { state, player, camera, renderer, scene, teleportTo, teleportToWork, teleportToRoom, ed, canvas };

start().catch((e) => {
  if (CURATE) { failCurate('展厅加载失败：' + (e && e.message || e)); return; }
  const el = $('#boot-error'); el.hidden = false;
  el.textContent = '展厅加载失败：' + (e && e.message || e);
});
