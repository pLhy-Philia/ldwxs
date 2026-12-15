import * as THREE from './three.module.min.js';

/* ---------------- 配置 ---------------- */
const SB = 'https://kcthejkzkafucfbxsixs.supabase.co';
const KEY = 'sb_publishable_1BmprGWRpClNjXSHVRyO6A_Pwim2lYz';
const HEAD = { apikey: KEY, Authorization: 'Bearer ' + KEY };
const api = (q) => fetch(`${SB}/rest/v1/${q}`, { headers: HEAD }).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
const fileUrl = (p) => `${SB}/storage/v1/object/public/uploads/` + String(p || '').split('/').map(encodeURIComponent).join('/');

const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmtDate = (d) => { if (!d) return ''; const m = String(d).slice(0, 10); return m ? m.replace(/-/g, '.') : ''; };

/* ---------------- 渲染器 ---------------- */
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
renderer.toneMappingExposure = 1.0;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d0b09);
scene.fog = new THREE.FogExp2(0x0d0b09, 0.008);
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.05, 260);
camera.rotation.order = 'YXZ';

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h; camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 250));

scene.add(new THREE.HemisphereLight(0xfff3e2, 0x3a3229, 0.9));
scene.add(new THREE.AmbientLight(0xffeedd, 0.3));
const sun = new THREE.DirectionalLight(0xfff0dc, 1.0); sun.position.set(-6, 12, 6); scene.add(sun);
const fill = new THREE.DirectionalLight(0xffe8d0, 0.35); fill.position.set(5, 8, -30); scene.add(fill);

/* ---------------- 工具 ---------------- */
const texLoader = new THREE.TextureLoader();
const texCache = new Map();
function loadTex(url) {
  if (texCache.has(url)) return texCache.get(url);
  const p = new Promise((resolve) => {
    texLoader.load(url, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
      resolve(t);
    }, undefined, () => resolve(null));
  });
  texCache.set(url, p);
  return p;
}

function makeLabelTexture(title, sub) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f4eee1'; ctx.fillRect(0, 0, 512, 512);
  ctx.fillStyle = '#c8102e'; ctx.fillRect(0, 0, 512, 10);
  ctx.fillStyle = '#221d18';
  ctx.font = '600 52px "Gallery Serif", "Songti SC", serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  const wrap = (text, x, y, maxW, lineH, font) => {
    ctx.font = font;
    let line = '';
    for (const ch of String(text || '')) {
      if (ctx.measureText(line + ch).width > maxW || ch === '\n') { ctx.fillText(line, x, y); y += lineH; line = ch === '\n' ? '' : ch; }
      else line += ch;
    }
    if (line) { ctx.fillText(line, x, y); y += lineH; }
    return y;
  };
  let y = wrap(title || '无题', 44, 74, 424, 66, '600 52px "Gallery Serif", "Songti SC", serif');
  ctx.fillStyle = '#7b7268';
  y += 10;
  wrap(sub || '', 46, Math.min(y, 400), 420, 40, '28px "Noto Sans SC", sans-serif');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return t;
}

/* ---------------- 数据 ---------------- */
const state = { data: null, sig: '', rooms: [], walk: [], panels: [], interactive: [], currentRoom: null, built: false };
let rooms = null; // 当前场景布局

async function fetchData() {
  const [works, files, profiles, posts] = await Promise.all([
    api('works?select=id,title,body,tags,shot_at,created_at,owner,batch_id,view_count&is_hidden=eq.false&order=sort_at.desc&limit=300'),
    api('files?select=id,name,path,thumb_path,mime,size,batch_id,created_at&is_hidden=eq.false&order=created_at.asc&limit=1500'),
    api('profiles?select=id,nickname,bio,avatar_url&limit=300'),
    api('posts?select=id,title,body,nickname,owner,created_at&is_hidden=eq.false&order=created_at.desc&limit=80'),
  ]);
  const filesByBatch = {};
  files.forEach((f) => { (filesByBatch[f.batch_id] = filesByBatch[f.batch_id] || []).push(f); });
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
  return { works, files, profiles, posts, filesByBatch, profById, isImg, exhibition, philiaId, authorWorks };
}

/* ---------------- 场景构建 ---------------- */
const WALL_H = 4.6;
const WALL_MAT = new THREE.MeshStandardMaterial({ color: 0x9c9385, roughness: 0.96, metalness: 0, side: THREE.DoubleSide });
const FLOOR_MAT = new THREE.MeshStandardMaterial({ color: 0x4a4137, roughness: 0.92, metalness: 0.02, side: THREE.DoubleSide });
const CEIL_MAT = new THREE.MeshStandardMaterial({ color: 0x2b241d, roughness: 1, metalness: 0, side: THREE.DoubleSide });
const sceneRoot = new THREE.Group();
scene.add(sceneRoot);

function addWallSegment(x0, z0, x1, z1, h = WALL_H) {
  const dx = x1 - x0, dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.01) return;
  const geo = new THREE.PlaneGeometry(len, h);
  const mesh = new THREE.Mesh(geo, WALL_MAT);
  mesh.position.set((x0 + x1) / 2, h / 2, (z0 + z1) / 2);
  mesh.rotation.y = -Math.atan2(dz, dx);
  sceneRoot.add(mesh);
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

/** 四面墙，doors: [{side:'w'|'e'|'n'|'s', a, b}] 为门洞区间 */
function addWalls(x0, x1, z0, z1, doors = []) {
  const seg = (side) => doors.filter((d) => d.side === side).sort((a, b) => a.a - b.a);
  // 西墙 / 东墙 沿 z（向外偏 1.2cm，避免相邻房间的墙共面闪烁）
  for (const side of ['w', 'e']) {
    const x = side === 'w' ? x0 - 0.012 : x1 + 0.012;
    let segs = [[z0, z1]];
    seg(side).forEach((d) => {
      const out = [];
      segs.forEach(([a, b]) => {
        if (d.b <= a || d.a >= b) { out.push([a, b]); return; }
        if (d.a > a) out.push([a, d.a]);
        if (d.b < b) out.push([d.b, b]);
      });
      segs = out;
    });
    segs.forEach(([a, b]) => addWallSegment(x, a, x, b));
  }
  // 北墙 / 南墙 沿 x（同样向外偏）
  for (const side of ['n', 's']) {
    const z = side === 'n' ? z0 - 0.012 : z1 + 0.012;
    let segs = [[x0, x1]];
    seg(side).forEach((d) => {
      const out = [];
      segs.forEach(([a, b]) => {
        if (d.b <= a || d.a >= b) { out.push([a, b]); return; }
        if (d.a > a) out.push([a, d.a]);
        if (d.b < b) out.push([d.b, b]);
      });
      segs = out;
    });
    segs.forEach(([a, b]) => addWallSegment(a, z, b, z));
  }
}

/* 面板：贴在墙上的画面 */
function placePanel({ work, file, url, wall, t, w, h, y, kind }) {
  const geo = kind === 'title' ? new THREE.PlaneGeometry(w, h) : new THREE.PlaneGeometry(1, 1);
  const mat = new THREE.MeshBasicMaterial({ color: kind === 'title' ? 0xffffff : 0x1a1612 });
  const mesh = new THREE.Mesh(geo, mat);
  // wall: {x,z,rotY,dx,dz}
  const nx = Math.sin(wall.rotY), nz = Math.cos(wall.rotY); // 墙面法线（指向房间内）
  const OFF = 0.05;
  const wx = wall.ox + wall.dx * t + nx * OFF;
  const wz = wall.oz + wall.dz * t + nz * OFF;
  mesh.position.set(wx, y, wz);
  mesh.rotation.y = wall.rotY;
  sceneRoot.add(mesh);

  if (kind === 'title') {
    const labelTex = makeLabelTexture(work.title || '无题', [fmtDate(work.shot_at || work.created_at), (work.tags || []).join(' · ')].filter(Boolean).join('  '));
    mat.map = labelTex; mat.color.set(0xffffff); mat.needsUpdate = true;
    mesh.userData = { kind: 'title', workId: work.id, roomName: work.__roomName };
    state.interactive.push(mesh);
    return mesh;
  }

  // 图片：等比缩放，centered
  const boxW = w, boxH = h;
  mesh.visible = false;
  const texP = loadTex(url);
  texP.then((tex) => {
    if (!tex) { mesh.visible = true; return; }
    mesh.visible = true;
    const img = tex.image;
    const aw = img && img.width ? img.width : 3, ah = img && img.height ? img.height : 4;
    const scale = Math.min(boxW / aw, boxH / ah);
    mesh.scale.set((aw * scale), (ah * scale), 1);
    mat.map = tex; mat.color.set(0xffffff); mat.needsUpdate = true;
  });
  mesh.userData = { kind: 'image', workId: work.id, fileId: file && file.id, roomName: work.__roomName };
  state.interactive.push(mesh);
  return mesh;
}

/** 把 items 铺到若干个无门洞的长墙上（每条墙两排） */
function layoutWallItems(items, walls, slotW = 1.24, rows = 3, ys = [1.05, 2.35, 3.65]) {
  let wi = 0, row = 0, t = 0.6;
  for (const it of items) {
    if (wi >= walls.length) break;
    let wall = walls[wi];
    if (t + slotW > wall.len - 0.4) {
      row++;
      if (row >= rows) { wi++; row = 0; }
      t = 0.6;
      if (wi >= walls.length) break;
      wall = walls[wi];
    }
    placePanel({
      work: it.work, file: it.file,
      url: it.url, wall: wall, t: t + slotW / 2,
      w: slotW - 0.26, h: it.h || 1.2, y: ys[row] ?? ys[ys.length - 1], kind: it.kind,
    });
    t += slotW;
  }
}

function itemsForWorks(works, data, roomName) {
  const items = [];
  for (const w of works) {
    w.__roomName = roomName;
    items.push({ kind: 'title', work: w, h: 1.6 });
    const files = (data.filesByBatch[w.batch_id] || []).filter(data.isImg);
    files.forEach((f) => items.push({ kind: 'image', work: w, file: f, url: fileUrl(f.thumb_path || f.path), h: 1.5 }));
  }
  return items;
}

function roomsLayout(data) {
  // 画面布局规划：入口大厅 + Philia 厅 + 摄影展厅 + 各作者厅 + 走廊 + 论坛
  const rooms = [];
  const L = 6; // 大厅宽
  // 先算各厅需要多长
  const philiaWorks = data.philiaId ? (data.authorWorks[data.philiaId] || []) : [];
  const philiaItems = itemsForWorks(philiaWorks, data, 'Philia');
  const exFiles = data.exhibition ? (data.filesByBatch[data.exhibition.batch_id] || []).filter(data.isImg) : [];
  const exItems = data.exhibition ? ([{ kind: 'title', work: data.exhibition, h: 1.6 }].concat(exFiles.map((f) => ({ kind: 'image', work: data.exhibition, file: f, url: fileUrl(f.thumb_path || f.path), h: 1.5 })))) : [];
  const slots = (n) => Math.max(20, n * 1.24 / (3 * 2.6) + 2);
  const exWallLen = slots(exItems.length);
  const phWallLen = slots(philiaItems.length);

  // 大厅
  const lobby = { name: '序厅', x0: -6, x1: 6, z0: -8, z1: 8, doors: [{ side: 'w', a: -2, b: 2 }, { side: 'e', a: -2, b: 2 }, { side: 'n', a: -2, b: 2 }] };
  rooms.push(lobby);
  // Philia 厅（入口西侧）
  const ph = { name: 'Philia · 缺席与在场', x0: -6 - phWallLen, x1: -6, z0: -8, z1: 8, doors: [{ side: 'e', a: -2, b: 2 }], wallItems: { walls: ['n', 's', 'w'] } };
  rooms.push(ph);
  // 摄影展厅（入口东侧）
  const ex = { name: '我们的摄影展', x0: 6, x1: 6 + exWallLen, z0: -8, z1: 8, doors: [{ side: 'w', a: -2, b: 2 }], wallItems: { walls: ['n', 's', 'e'] } };
  rooms.push(ex);

  // 走廊沿 -z 延伸
  const corridor = { name: '走廊', x0: -2, x1: 2, z0: -80, z1: -8, corridor: true };
  rooms.push(corridor);

  // 各作者厅（除 Philia）
  const otherKeys = Object.keys(data.authorWorks).filter((k) => k !== data.philiaId && data.authorWorks[k].length);
  let cz = -8;
  const corridorDoors = [{ side: 'n', a: -2, b: 2 }, { side: 's', a: -2, b: 2 }];
  otherKeys.forEach((key, i) => {
    const works = data.authorWorks[key];
    const name = (data.profById[key] && data.profById[key].nickname) || '匿名';
    const items = itemsForWorks(works, data, name);
    const wallLen = Math.max(10, Math.ceil((items.length * 1.24) / 6) + 2);
    const depth = wallLen; // x 方向（右侧厅）
    const side = i % 2 === 0 ? -1 : 1;
    const z1 = cz, z0 = cz - 12;
    const door = { side: side < 0 ? 'e' : 'w', a: z0 + 4, b: z0 + 7 };
    corridorDoors.push({ side: side < 0 ? 'w' : 'e', a: door.a, b: door.b });
    const room = {
      name, x0: side < 0 ? -2 - depth : 2, x1: side < 0 ? -2 : 2 + depth,
      z0, z1, doors: [door],
      isAuthor: true,
    };
    room.__items = items;
    rooms.push(room);
    cz = z0 - 2;
  });
  corridor.doors = corridorDoors;
  // 让走廊尽头与论坛相接
  const corridorStart = -8, corridorEnd = cz; // 走廊尾部
  corridor.z0 = corridorEnd;
  corridor.z1 = corridorStart;

  // 论坛（走廊尽头）
  const forum = { name: '论坛', x0: -9, x1: 9, z0: corridorEnd - 16, z1: corridorEnd, doors: [{ side: 's', a: -2, b: 2 }], forum: true };
  rooms.push(forum);

  return { rooms, lobby, ph, ex, corridor, forum, philiaItems, exItems, otherKeys, phWallLen, exWallLen };
}

function wallSpec(room, side) {
  // 面板墙：n/s 长边（沿 x），w/e 沿 z
  if (side === 'n') return { len: room.x1 - room.x0, ox: room.x0, oz: room.z0, dx: 1, dz: 0, rotY: 0 };
  if (side === 's') return { len: room.x1 - room.x0, ox: room.x1, oz: room.z1, dx: -1, dz: 0, rotY: Math.PI };
  if (side === 'w') return { len: room.z1 - room.z0, ox: room.x0, oz: room.z1, dx: 0, dz: -1, rotY: Math.PI / 2 };
  return { len: room.z1 - room.z0, ox: room.x1, oz: room.z0, dx: 0, dz: 1, rotY: -Math.PI / 2 };
}

function buildScene(data) {
  // 清理旧场景
  while (sceneRoot.children.length) {
    const c = sceneRoot.children.pop();
    sceneRoot.remove(c);
    if (c.geometry) c.geometry.dispose();
  }
  state.interactive.length = 0;
  rooms = roomsLayout(data);
  const { ph, ex, corridor, forum, philiaItems, exItems, lobby } = rooms;

  // 所有房间的地板、墙
  [...rooms.rooms].forEach((r) => {
    addFloorCeil(r.x0, r.x1, r.z0, r.z1, WALL_H);
    addWalls(r.x0, r.x1, r.z0, r.z1, r.doors || []);
  });

  // 大厅入口门洞（南墙）与走廊连通（北墙已开）
  // Philia / 摄影展
  if (philiaItems.length) layoutWallItems(philiaItems, [wallSpec(ph, 'n'), wallSpec(ph, 's'), wallSpec(ph, 'w')]);
  if (exItems.length) layoutWallItems(exItems, [wallSpec(ex, 'n'), wallSpec(ex, 's'), wallSpec(ex, 'e')]);

  // 作者厅
  rooms.rooms.filter((r) => r.isAuthor).forEach((r) => {
    const items = r.__items || [];
    const sides = r.x0 < 0 ? ['n', 's', 'w'] : ['n', 's', 'e'];
    layoutWallItems(items, sides.map((s) => wallSpec(r, s)));
  });

  // 论坛：帖子作为文字面板
  buildForum(forum, data);

  // 可走区域（房间 + 走廊 + 门洞）
  state.walk = rooms.rooms.map((r) => ({ x0: r.x0 + 0.4, x1: r.x1 - 0.4, z0: r.z0 + 0.4, z1: r.z1 - 0.4, r: 0.1 }));
  // 门洞连接件：把相邻空间连通
  rooms.rooms.forEach((r) => {
    (r.doors || []).forEach((d) => {
      const c = 0.8;
      if (d.side === 'w') state.walk.push({ x0: r.x0 - c, x1: r.x0 + c, z0: d.a + 0.3, z1: d.b - 0.3, r: 0 });
      else if (d.side === 'e') state.walk.push({ x0: r.x1 - c, x1: r.x1 + c, z0: d.a + 0.3, z1: d.b - 0.3, r: 0 });
      else if (d.side === 'n') state.walk.push({ x0: d.a + 0.3, x1: d.b - 0.3, z0: r.z0 - c, z1: r.z0 + c, r: 0 });
      else state.walk.push({ x0: d.a + 0.3, x1: d.b - 0.3, z0: r.z1 - c, z1: r.z1 + c, r: 0 });
    });
  });

  state.rooms = rooms.rooms;
  buildIndex(data);
  state.built = true;
  $('#enter-btn').disabled = false;
  $('#load-state').textContent = '展厅已就绪';
  $('#load-bar').style.width = '100%';
}

function buildForum(forum, data) {
  // 论坛墙上：每篇文章一个文字面板
  const posts = data.posts || [];
  const walls = [wallSpec(forum, 'n'), wallSpec(forum, 'w'), wallSpec(forum, 'e'), wallSpec(forum, 's')];
  let wi = 0, t = 0.8;
  posts.forEach((p) => {
    if (wi >= walls.length) return;
    let wall = walls[wi];
    if (t + 2.0 > wall.len - 0.5) { wi++; t = 0.8; if (wi >= walls.length) return; wall = walls[wi]; }
    const holdText = [p.title || '（无题）', p.nickname || '', (p.body || '').slice(0, 160)].filter(Boolean).join('\n');
    const tex = makeTextPanel(p);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 2.4), new THREE.MeshBasicMaterial({ map: tex }));
    const FNX = Math.sin(wall.rotY), FNZ = Math.cos(wall.rotY);
    const wx = wall.ox + wall.dx * (t + 1.0) + FNX * 0.05, wz = wall.oz + wall.dz * (t + 1.0) + FNZ * 0.05;
    mesh.position.set(wx, 2.2, wz);
    mesh.rotation.y = wall.rotY;
    mesh.userData = { kind: 'post', postId: p.id };
    sceneRoot.add(mesh);
    state.interactive.push(mesh);
    t += 2.1;
  });
}

function makeTextPanel(p) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 640;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f6f0e3'; ctx.fillRect(0, 0, 512, 640);
  ctx.fillStyle = '#c8102e'; ctx.fillRect(0, 0, 512, 8);
  ctx.fillStyle = '#221d18';
  let y = 54;
  ctx.font = '600 34px "Gallery Serif", "Songti SC", serif';
  const lines = [];
  let line = '';
  for (const ch of (p.title || '（无题）')) {
    if (ctx.measureText(line + ch).width > 420) { lines.push(line); line = ch; } else line += ch;
  }
  if (line) lines.push(line);
  lines.slice(0, 2).forEach((l) => { ctx.fillText(l, 44, y); y += 48; });
  ctx.fillStyle = '#7b7268'; ctx.font = '24px "Noto Sans SC", sans-serif';
  ctx.fillText(p.nickname || '', 44, y + 4); y += 52;
  ctx.fillStyle = '#3c352c'; ctx.font = '24px "Noto Sans SC", sans-serif';
  let textLine = '';
  for (const ch of (p.body || '').replace(/\n/g, ' ')) {
    if (ctx.measureText(textLine + ch).width > 420) { ctx.fillText(textLine, 44, y); y += 36; textLine = ch; if (y > 590) break; }
    else textLine += ch;
  }
  if (y <= 590) ctx.fillText(textLine, 44, y);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

/* ---------------- 控制器 ---------------- */
const player = { x: 0, z: 3, yaw: 0, pitch: 0, h: 1.65 };
const keys = new Set();
let joy = { x: 0, y: 0, active: false, id: null };

window.addEventListener('keydown', (e) => { keys.add(e.code); if (e.code === 'Escape') closeOverlays(); });
window.addEventListener('keyup', (e) => keys.delete(e.code));

function isWalkable(x, z) {
  return state.walk.some((w) => {
    const r = w.r = (w.r === undefined ? 0.1 : w.r);
    return x > w.x0 + r && x < w.x1 - r && z > w.z0 + r && z < w.z1 - r;
  });
}

let dragging = false, lastX = 0, lastY = 0, moved = 0, lastPointerId = null;
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch' && e.clientX < window.innerWidth * 0.36 && e.clientY > window.innerHeight * 0.6) return; // joystick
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

/* 摇杆 */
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

/* ---------------- 查看器 ---------------- */
let viewerList = [], viewerIdx = 0, viewerWork = null;
function viewerEls() { return { root: $('#viewer'), img: $('#viewer-img'), title: $('#viewer-title'), kicker: $('#viewer-kicker'), count: $('#viewer-count'), meta: $('#viewer-meta'), text: $('#viewer-text') }; }
function openViewer({ post }) {
  const v = viewerEls();
  v.root.hidden = false;
  v.kicker.textContent = '论坛';
  v.title.textContent = post && (post.title || '（无题）') || '';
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
  const files = (data.filesByBatch[work.batch_id] || []).filter(data.isImg);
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
  v.kicker.textContent = w ? ((w.tags || [])[0] || '作品') : '';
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

function closeOverlays() {
  closeViewer();
  $('#index-panel').hidden = true;
  $('#intro').classList.add('hidden');
  $('#hud').classList.remove('hidden');
}

/* ---------------- 目录 ---------------- */
function buildIndex(data) {
  const list = $('#index-list'); list.replaceChildren();
  const addGroup = (name) => { const d = document.createElement('div'); d.className = 'side-group'; d.textContent = name; list.append(d); };
  const addItem = (label, sub, fn) => {
    const b = document.createElement('button'); b.className = 'side-item'; b.type = 'button';
    b.textContent = label; if (sub) { const s = document.createElement('small'); s.textContent = sub; b.append(s); }
    b.addEventListener('click', () => { fn(); $('#index-panel').hidden = true; });
    list.append(b);
  };
  rooms.rooms.filter((r) => !r.corridor).forEach((r) => {
    addGroup(r.name);
    if (r.corridor) return;
    const items = [];
    // 列出该房间里的作品
    if (r === rooms.ph) philiaWorks().forEach((w) => items.push(w));
    else if (r === rooms.ex && data.exhibition) items.push(data.exhibition);
    else if (r.isAuthor) (data.authorWorks[Object.keys(data.authorWorks).find((k) => ((data.profById[k] && data.profById[k].nickname) || '匿名') === r.name)] || []).forEach((w) => items.push(w));
    items.forEach((w) => addItem(w.title || '（无题）', fmtDate(w.shot_at || w.created_at), () => { teleportToRoom(r); }));
    if (r.forum) (data.posts || []).forEach((p) => addItem(p.title || '（无题）', p.nickname || '', () => { teleportToRoom(r); }));
  });
  addGroup('入口');
  $('#index-list').prepend(Object.assign(document.createElement('button'), { className: 'side-item', type: 'button', textContent: '序厅（入口）', onclick: () => teleportToRoom(rooms.lobby) }));
}
function philiaWorks() { const d = state.data; return d ? (d.authorWorks[d.philiaId] || []) : []; }

function teleportToRoom(r) {
  player.x = (r.x0 + r.x1) / 2; player.z = (r.z0 + r.z1) / 2; player.yaw = Math.PI; player.pitch = 0;
  if (r === rooms.lobby) { player.x = 0; player.z = 2; player.yaw = 0; }
  if (r.corridor) { player.x = 0; player.z = -20; player.yaw = Math.PI; }
}

$('#btn-index').addEventListener('click', () => { const p = $('#index-panel'); p.hidden = !p.hidden; });
$('#index-close').addEventListener('click', () => { $('#index-panel').hidden = true; });

/* ---------------- HUD ---------------- */
function roomAt(x, z) {
  return rooms.rooms.find((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) || null;
}
function updateZone() {
  const r = roomAt(player.x, player.z);
  const name = r ? r.name : '走廊';
  if (state.currentRoom !== name) {
    state.currentRoom = name;
    $('#zone-name').textContent = name;
    const toast = $('#zone-toast'); toast.textContent = name; toast.classList.add('show');
    clearTimeout(updateZone._t); updateZone._t = setTimeout(() => toast.classList.remove('show'), 1800);
  }
}

/* ---------------- 动画 ---------------- */
let last = performance.now();
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;

  // 移动
  const speed = (keys.has('ShiftLeft') || keys.has('ShiftRight')) ? 5.2 : 3.0;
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
}

/* ---------------- 启动 ---------------- */
async function start() {
  resize();
  $('#hud').classList.add('hidden');
  try {
    await loadTexturesPreload();
  } catch (e) { /* 预热失败无妨 */ }
  state.data = await fetchData();
  state.sig = JSON.stringify([state.data.works.length, state.data.files.length, state.data.posts.length]);
  buildScene(state.data);
  requestAnimationFrame(animate);
  // 实时更新：30 秒检查一次，有变化就重建
  setInterval(async () => {
    try {
      if (document.hidden) return;
      const d = await fetchData();
      const sig = JSON.stringify([d.works.length, d.files.length, d.posts.length, d.works.slice(0, 3).map((w) => w.id).join(',')]);
      if (sig !== state.sig) {
        state.data = d; state.sig = sig;
        buildScene(d);
      }
    } catch (_) { /* 静默 */ }
  }, 30000);
}
async function loadTexturesPreload() {
  // 占位：预留字体加载
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
}

/* 进入 */
$('#enter-btn').addEventListener('click', () => {
  $('#intro').classList.add('hidden');
  $('#hud').classList.remove('hidden');
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
});

/* 环境音（极简风噪） */
let audioCtx = null;
function initAudio() {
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
  } catch (_) {}
}
initAudio();
$('#enter-btn').addEventListener('click', () => { if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {}); });

start().catch((e) => {
  const el = $('#boot-error'); el.hidden = false;
  el.textContent = '展厅加载失败：' + (e && e.message || e);
});
