import * as THREE from './three.module.min.js';

/* ================= 配置与数据 ================= */
const SB = 'https://kcthejkzkafucfbxsixs.supabase.co';
const KEY = 'sb_publishable_1BmprGWRpClNjXSHVRyO6A_Pwim2lYz';
const HALL_OFFLINE = (typeof window !== 'undefined' && window.__HALL_OFFLINE__) || null;
const OFFLINE = !!HALL_OFFLINE;
const CURATE = !OFFLINE && new URLSearchParams(location.search).has('curate');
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

const fileUrl = (p) => {
  const v = String(p || '');
  if (/^data:/.test(v)) return v;
  return `${SB}/storage/v1/object/public/uploads/` + v.split('/').map(encodeURIComponent).join('/');
};

function naturalName(a, b) {
  return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN', { numeric: true, sensitivity: 'base' });
}
function fileSortOrder(f) {
  if (!f || f.sort_order === null || f.sort_order === undefined || f.sort_order === '') return null;
  const n = Number(f.sort_order);
  return Number.isFinite(n) ? n : null;
}
/* 展厅里同一作品的图片顺序：优先上传/编辑界面调整的 sort_order，旧数据退回文件名自然排序 */
function sortFilesInBatch(files) {
  const anyOrder = (files || []).some((f) => fileSortOrder(f) != null);
  return files.slice().sort((a, b) => {
    const oa = fileSortOrder(a), ob = fileSortOrder(b);
    if (anyOrder && (oa != null || ob != null)) {
      if (oa == null) return 1;
      if (ob == null) return -1;
      if (oa !== ob) return oa - ob;
    }
    return naturalName(a, b) || ((a.id || 0) - (b.id || 0));
  });
}

function buildHallData(raw) {
  const works = raw.works || [];
  const files = raw.files || [];
  const profiles = raw.profiles || [];
  const posts = raw.posts || [];
  const replies = raw.replies || [];
  const workComments = raw.workComments || [];
  const likes = raw.likes || [];
  const commentLikes = raw.commentLikes || [];
  const filesByBatch = {};
  files.forEach((f) => { (filesByBatch[f.batch_id] = filesByBatch[f.batch_id] || []).push(f); });
  // 同一作品里的文件名通常带 01/02/03 这样的编号，按文件名自然排序，别按上传时间打乱
  Object.values(filesByBatch).forEach((arr) => sortFilesInBatch(arr).forEach((f, i) => { arr[i] = f; }));
  const fileById = new Map(files.map((f) => [f.id, f]));
  const profById = {}; profiles.forEach((p) => { profById[p.id] = p; });
  const repliesByPost = {};
  replies.forEach((r) => { (repliesByPost[r.post_id] = repliesByPost[r.post_id] || []).push(r); });
  // 作品评论 / 点赞 / 评论点赞（墙上的互动牌和查看器的侧栏共用）
  const workCommentsByWork = {};
  workComments.forEach((c) => {
    const k = String(c.work_id);
    (workCommentsByWork[k] = workCommentsByWork[k] || []).push(c);
  });
  const likeCountByWork = new Map();
  const likedWorkIds = new Set();
  likes.forEach((l) => {
    const k = String(l.work_id);
    likeCountByWork.set(k, (likeCountByWork.get(k) || 0) + 1);
    if (USER && USER.id && String(l.user_id) === String(USER.id)) likedWorkIds.add(k);
  });
  const commentLikeStats = new Map();
  commentLikes.forEach((l) => {
    if (l.kind !== 'work_comment') return;
    const k = String(l.comment_id);
    const st = commentLikeStats.get(k) || { likes: 0, mine: false };
    st.likes += 1;
    if (USER && USER.id && String(l.user_id) === String(USER.id)) st.mine = true;
    commentLikeStats.set(k, st);
  });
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
  const data = { works, files, profiles, posts, replies, repliesByPost, filesByBatch, fileById, profById, isImg, exhibition, philiaId, authorWorks, fileByIdFor, workCommentsByWork, likeCountByWork, likedWorkIds, commentLikeStats };
  if (OFFLINE) applyOfflineLocalLikes(data);
  return data;
}

async function fetchData() {
  if (OFFLINE) return buildHallData(HALL_OFFLINE.data || HALL_OFFLINE);
  const [works, files, profiles, posts, replies, workComments, likes, commentLikes] = await Promise.all([
    api('works?select=id,title,body,tags,shot_at,created_at,owner,batch_id,view_count,sort_at&is_hidden=eq.false&order=sort_at.desc,id.desc&limit=300'),
    api('files?select=id,name,path,thumb_path,mime,size,batch_id,created_at,sort_order&is_hidden=eq.false&order=created_at.asc&limit=1500'),
    api('profiles?select=id,nickname,bio,avatar_url&limit=300'),
    api('posts?select=id,title,body,nickname,owner,created_at&is_hidden=eq.false&order=created_at.desc&limit=60'),
    api('replies?select=id,post_id,nickname,body,created_at&is_hidden=eq.false&order=created_at.asc&limit=2000').catch(() => []),
    api('work_comments?select=id,work_id,nickname,body,parent_id,created_at&is_hidden=eq.false&order=created_at.asc&limit=5000').catch(() => []),
    api('likes?select=work_id,user_id&limit=5000').catch(() => []),
    api('comment_likes?select=kind,comment_id,user_id&limit=5000').catch(() => []),
  ]);
  return buildHallData({ works, files, profiles, posts, replies, workComments, likes, commentLikes });
}

/* 离线版没有账号：点赞保存在这台电脑的 localStorage 里，只影响离线文件本身 */
const OFFLINE_LIKES_KEY = 'hall_offline_liked_works';
const OFFLINE_COMMENT_LIKES_KEY = 'hall_offline_liked_comments';
function readOfflineLikes(key) {
  try { const v = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(v) ? v.map(String) : []; } catch (_) { return []; }
}
function applyOfflineLocalLikes(data) {
  const seenComments = new Set();
  Object.values(data.workCommentsByWork).forEach((rows) => rows.forEach((c) => seenComments.add(String(c.id))));
  readOfflineLikes(OFFLINE_LIKES_KEY).forEach((k) => {
    if (!data.works.some((w) => String(w.id) === k)) return;
    data.likedWorkIds.add(k);
    data.likeCountByWork.set(k, (data.likeCountByWork.get(k) || 0) + 1);
  });
  readOfflineLikes(OFFLINE_COMMENT_LIKES_KEY).forEach((k) => {
    if (!seenComments.has(k)) return;
    const st = data.commentLikeStats.get(k) || { likes: 0, mine: false };
    st.likes += 1; st.mine = true;
    data.commentLikeStats.set(k, st);
  });
}
function persistOfflineLikes(data) {
  if (!OFFLINE) return;
  try {
    localStorage.setItem(OFFLINE_LIKES_KEY, JSON.stringify([...data.likedWorkIds]));
    const comments = [...data.commentLikeStats.entries()].filter(([, st]) => st.mine).map(([id]) => id);
    localStorage.setItem(OFFLINE_COMMENT_LIKES_KEY, JSON.stringify(comments));
  } catch (_) { /* 文件被浏览器禁用本地存储时忽略 */ }
}

/* 一个作品里的图片：按文件名自然顺序（把 01、02、03 排对） */
function imagesForWork(work, data) {
  if (!work || !work.batch_id) return [];
  return sortFilesInBatch((data.filesByBatch[work.batch_id] || []).filter(data.isImg));
}

/* 《我们的摄影展》特有的顺序：版面 01→58，现场照放最后 */
function exhibitionImages(work, data) {
  const imgs = imagesForWork(work, data).slice();
  const numOf = (name) => {
    const m = String(name || '').match(/(\d+)(?!.*\d)/);
    return m ? Number(m[1]) : null;
  };
  return imgs.sort((a, b) => {
    const oa = /现场/.test(a.name || ''), ob = /现场/.test(b.name || '');
    if (oa !== ob) return oa ? 1 : -1;
    const na = numOf(a.name), nb = numOf(b.name);
    if (na != null && nb != null && na !== nb) return na - nb;
    if (na != null && nb == null) return -1;
    if (na == null && nb != null) return 1;
    return naturalName(a, b) || (a.id - b.id);
  });
}

/* 原版 Philia 展厅按四个主题分区；这里沿用它的顺序，让成组的作品挨在一起 */
const PHILIA_ZONE_ORDER = [16, 17, 44, 18, 19, 28, 26, 29, 30, 27, 21, 22, 23, 33, 20, 24, 25, 31, 32, 36, 37];
function orderedAuthorWorks(ownerId, works, data) {
  if (ownerId && ownerId === data.philiaId) {
    const idx = new Map(PHILIA_ZONE_ORDER.map((id, i) => [id, i]));
    return works.slice().sort((a, b) => {
      const ia = idx.has(a.id) ? idx.get(a.id) : 9999;
      const ib = idx.has(b.id) ? idx.get(b.id) : 9999;
      return ia - ib;
    });
  }
  // 其他作者：沿用站点「最新在前」的顺序（sort_at 相同再按 id 倒序），不按上传顺序打乱
  if (!ownerId) return works;
  const t = (w) => {
    const v = Date.parse(w.sort_at || w.created_at || '');
    return Number.isFinite(v) ? v : 0;
  };
  return works.slice().sort((a, b) => (t(b) - t(a)) || ((b.id || 0) - (a.id || 0)));
}

function authorNameOf(work, data) {
  if (!work) return '';
  if (work.owner && data.profById && data.profById[work.owner]) return data.profById[work.owner].nickname || '成员';
  return work.owner ? '成员' : 'LuDao文学社';
}

async function fetchPublicLayouts() {
  if (OFFLINE) {
    const rows = HALL_OFFLINE.layouts || [];
    return Array.isArray(rows) ? rows : [];
  }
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
renderer.setClearColor(0xdedcd7, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;

const TARGET_RATIO = Math.min(window.devicePixelRatio || 1, 2.25);
const MIN_RATIO = Math.min(1.5, TARGET_RATIO);
let pixelRatio = TARGET_RATIO;
renderer.setPixelRatio(pixelRatio);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xdedcd7);
scene.fog = new THREE.FogExp2(0xdedcd7, 0.0022);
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
  const box = new THREE.Mesh(new THREE.BoxGeometry(60, 16, 100), new THREE.MeshBasicMaterial({ color: 0xf7f6f2, side: THREE.BackSide }));
  box.position.y = 8; envScene.add(box);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(60, 100), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  ceil.rotation.x = Math.PI / 2; ceil.position.set(0, 15.4, 0); envScene.add(ceil);
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(4, 80), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  strip.rotation.x = Math.PI / 2; strip.position.set(0, 15.2, -6); envScene.add(strip);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.02, 0.1, 200);
  pmrem.dispose();
  scene.environment = rt.texture;
  scene.environmentIntensity = 0.46;
}
try { buildEnvironment(); } catch (_) { /* 环境贴图失败无妨 */ }

scene.add(new THREE.HemisphereLight(0xffffff, 0xb8b2a8, 0.68));
scene.add(new THREE.AmbientLight(0xffffff, 0.18));
const sun = new THREE.DirectionalLight(0xfffaf0, 1.12); sun.position.set(-7, 11, 5); scene.add(sun);
const fill = new THREE.DirectionalLight(0xebf0ff, 0.55); fill.position.set(6, 9, -32); scene.add(fill);

/* ================= 贴图工具 ================= */
let maxAniso = 1;
try { maxAniso = renderer.capabilities.getMaxAnisotropy(); } catch (_) { /* 忽略 */ }
const ANISO = Math.min(16, maxAniso);

function tuneTexture(t, aniso = ANISO) {
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(aniso, maxAniso);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/* 作品标题牌：640×640 逻辑尺寸，1.5 倍像素渲染，红条 + 衬线标题 + 日期/标签 */
function makeLabelTexture(title, sub, caption) {
  const S = 640, K = 1.5;
  const c = document.createElement('canvas'); c.width = c.height = Math.round(S * K);
  const ctx = c.getContext('2d'); ctx.scale(K, K);
  ctx.fillStyle = '#fbfaf7'; ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = '#c8102e'; ctx.fillRect(0, 0, S, 10);
  ctx.fillStyle = '#141414'; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
  const pad = 46, maxW = S - pad * 2;
  const t = String(title || '无题');
  const size = t.length <= 2 ? 150 : t.length <= 4 ? 110 : t.length <= 8 ? 78 : t.length <= 18 ? 60 : t.length <= 34 ? 50 : 46;
  ctx.font = `600 ${size}px "Gallery Serif", "Songti SC", serif`;
  const lineH = Math.round(size * 1.34);
  const maxTitleLines = t.length <= 8 ? 2 : t.length <= 18 ? 3 : 5;
  let y = 78, lines = 0, line = '';
  const put = (s) => { ctx.fillText(s, pad, y); y += lineH; lines++; };
  outer: for (const ch of t) {
    if (ch === '\n') { put(line); line = ''; }
    else if (ctx.measureText(line + ch).width > maxW) { put(line); line = ch; }
    else line += ch;
    if (lines >= maxTitleLines) break outer;
  }
  if (line && lines < maxTitleLines) put(line);
  y += 8;
  ctx.fillStyle = '#c8102e'; ctx.fillRect(pad, y, 48, 3); y += 18;
  ctx.fillStyle = '#6c6861'; ctx.font = '26px "Noto Sans SC", sans-serif';
  for (const sl of String(sub || '').split('\n')) {
    let l = '', n = 0;
    for (const ch of sl) {
      if (ctx.measureText(l + ch).width > maxW) { ctx.fillText(l, pad, y); y += 34; l = ch; if (++n >= 2) break; }
      else l += ch;
      if (y > S - 46) break;
    }
    if (l && y <= S - 46) { ctx.fillText(l, pad, y); y += 34; }
    if (y > S - 46) break;
  }
  if (caption && y < S - 70) {
    y += 6;
    ctx.fillStyle = '#33312d'; ctx.font = '26px "Songti SC", "Gallery Serif", serif';
    const maxLines = Math.max(1, Math.floor((S - 44 - y) / 35));
    let lines = 0, line = '';
    outer2: for (const para of String(caption).split(/\n+/)) {
      for (const ch of para) {
        if (ctx.measureText(line + ch).width > maxW) {
          ctx.fillText(line, pad, y); y += 35; line = ch;
          if (++lines >= maxLines) break outer2;
        } else line += ch;
      }
      if (line) { ctx.fillText(line, pad, y); y += 35; line = ''; lines += 1; }
      if (lines >= maxLines) break;
    }
  }
  return tuneTexture(new THREE.CanvasTexture(c));
}

/* 作品正文文字牌：让发布时写下的文字也挂到墙上 */
function makeBodyTexture(work, author) {
  const S = 640, K = 1.5;
  const c = document.createElement('canvas'); c.width = c.height = Math.round(S * K);
  const ctx = c.getContext('2d'); ctx.scale(K, K);
  ctx.fillStyle = '#fcfbf8'; ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = '#c8102e'; ctx.fillRect(0, 0, S, 9);
  ctx.textBaseline = 'top'; ctx.textAlign = 'left';
  const pad = 44, maxW = S - pad * 2;
  ctx.fillStyle = '#77736b'; ctx.font = '22px "Noto Sans SC", sans-serif';
  ctx.fillText((author ? author + ' · ' : '') + '文字', pad, 38);
  ctx.fillStyle = '#1d1d1b'; ctx.font = '27px "Songti SC", "Gallery Serif", serif';
  let y = 86, cut = false;
  const body = String(work.body || '').trim();
  const paras = body.split(/\n+/);
  outer: for (const para of paras) {
    let line = '';
    for (const ch of para) {
      if (ctx.measureText(line + ch).width > maxW) {
        ctx.fillText(line, pad, y); y += 38; line = ch;
        if (y > S - 66) { cut = true; break outer; }
      } else line += ch;
    }
    if (line) { ctx.fillText(line, pad, y); y += 38; }
    y += 10;
    if (y > S - 80) { cut = true; break; }
  }
  if (cut) {
    ctx.fillStyle = '#77736b'; ctx.font = '22px "Noto Sans SC", sans-serif';
    ctx.fillText('…… 全文请点开作品查看', pad, S - 44);
  }
  return tuneTexture(new THREE.CanvasTexture(c));
}

/* 论坛文字牌 */
function makePostTexture(p, replies = []) {
  const W = 544, H = 640, K = 1.5;
  const c = document.createElement('canvas'); c.width = Math.round(W * K); c.height = Math.round(H * K);
  const ctx = c.getContext('2d'); ctx.scale(K, K);
  ctx.fillStyle = '#fcfbf8'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#c8102e'; ctx.fillRect(0, 0, W, 8);
  ctx.textBaseline = 'top'; ctx.textAlign = 'left';
  const pad = 36, maxW = W - pad * 2;
  const drawWrapped = (text, y, lineH, maxLines, font, color) => {
    ctx.font = font; ctx.fillStyle = color;
    let line = '', lines = 0;
    for (const ch of String(text || '').replace(/\n/g, ' ')) {
      if (ctx.measureText(line + ch).width > maxW) {
        ctx.fillText(line, pad, y); y += lineH; line = ch;
        if (++lines >= maxLines) return y;
      } else line += ch;
    }
    if (line && lines < maxLines) { ctx.fillText(line, pad, y); y += lineH; }
    return y;
  };
  let y = 44;
  y = drawWrapped(p.title || '（无题）', y, 46, 3, '600 36px "Gallery Serif", "Songti SC", serif', '#141414');
  ctx.fillStyle = '#6c6861'; ctx.font = '21px "Noto Sans SC", sans-serif';
  ctx.fillText(p.nickname || '', pad, y); y += 34;
  const hasReplies = replies && replies.length;
  const bodyLimit = hasReplies ? H - 222 : H - 80;
  const bodyLines = Math.max(2, Math.floor((bodyLimit - y) / 30));
  y = drawWrapped(p.body || '', y, 30, bodyLines, '21px "Noto Sans SC", sans-serif', '#34312c');
  if (hasReplies) {
    y = Math.max(y + 6, H - 214);
    if (y < H - 30) {
      ctx.fillStyle = '#c8102e'; ctx.fillRect(pad, y, 36, 2); y += 14;
      ctx.fillStyle = '#6c6861'; ctx.font = '20px "Noto Sans SC", sans-serif';
      ctx.fillText(`评论（${replies.length}）`, pad, y); y += 30;
      let shown = 0;
      for (const r of replies) {
        if (shown >= 2 || y > H - 60) break;
        ctx.fillStyle = '#77736b'; ctx.font = '17px "Noto Sans SC", sans-serif';
        ctx.fillText(`${r.nickname || '匿名'} · ${fmtDate(r.created_at)}`, pad, y); y += 24;
        y = drawWrapped(r.body || '', y, 25, 2, '19px "Noto Sans SC", sans-serif', '#403c35');
        y += 8; shown += 1;
      }
      if (!shown) { ctx.fillStyle = '#77736b'; ctx.font = '19px "Noto Sans SC", sans-serif'; ctx.fillText('还没有评论', pad, y); }
    }
  }
  return tuneTexture(new THREE.CanvasTexture(c));
}

/* 作品互动牌：显示评论、点赞数，底部是可点击的点赞区（在墙上点一下即可记录） */
const SOCIAL_W = 544, SOCIAL_H = 696, SOCIAL_LIKE_H = 104;
function makeSocialTexture(work, comments, likeCount, liked, commentLikeStats) {
  const W = SOCIAL_W, H = SOCIAL_H, K = 1.5;
  const c = document.createElement('canvas'); c.width = Math.round(W * K); c.height = Math.round(H * K);
  const ctx = c.getContext('2d'); ctx.scale(K, K);
  ctx.fillStyle = '#fcfbf8'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#c8102e'; ctx.fillRect(0, 0, W, 8);
  ctx.textBaseline = 'top'; ctx.textAlign = 'left';
  const pad = 34, maxW = W - pad * 2;
  const wrap = (text, y, lh, maxLines, font, color) => {
    ctx.font = font; ctx.fillStyle = color;
    let line = '', lines = 0;
    for (const ch of String(text || '').replace(/\n/g, ' ')) {
      if (ctx.measureText(line + ch).width > maxW) {
        ctx.fillText(line, pad, y); y += lh; line = ch;
        if (++lines >= maxLines) return y;
      } else line += ch;
    }
    if (line && lines < maxLines) { ctx.fillText(line, pad, y); y += lh; }
    return y;
  };
  const list = comments || [];
  ctx.fillStyle = '#5f5a53'; ctx.font = '25px "Noto Sans SC", sans-serif';
  ctx.fillText(`评论（${list.length}）`, pad, 40);
  let y = 82;
  let shown = 0;
  for (const c1 of list) {
    if (shown >= 4) break;
    const st = commentLikeStats && commentLikeStats.get(String(c1.id)) || { likes: 0, mine: false };
    ctx.fillStyle = '#6f6a62'; ctx.font = '20px "Noto Sans SC", sans-serif';
    ctx.fillText(`${c1.nickname || '匿名'}  ·  ♡ ${st.likes || 0}`, pad, y); y += 28;
    y = wrap(c1.body || '', y, 31, 2, '25px "Noto Sans SC", sans-serif', '#252421');
    y += 16; shown += 1;
  }
  if (!shown) {
    ctx.fillStyle = '#77736b'; ctx.font = '24px "Noto Sans SC", sans-serif';
    ctx.fillText('还没有评论', pad, y);
  } else if (list.length > 4) {
    ctx.fillStyle = '#6c6861'; ctx.font = '21px "Noto Sans SC", sans-serif';
    ctx.fillText(`还有 ${list.length - 4} 条评论，点开查看全部`, pad, Math.min(y + 2, H - SOCIAL_LIKE_H - 46));
  }
  // 底部点赞区：位置固定，和 handleTap 里的点击区域一致
  const top = H - SOCIAL_LIKE_H + 26, bottom = H - 28;
  ctx.strokeStyle = liked ? '#c8102e' : '#1f1f1f'; ctx.lineWidth = 2;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(pad, top, maxW, bottom - top, 18);
  else ctx.rect(pad, top, maxW, bottom - top);
  ctx.stroke();
  ctx.fillStyle = liked ? '#c8102e' : '#141414';
  ctx.font = '600 32px "Noto Sans SC", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(`${liked ? '♥ 已赞' : '♡ 点赞'}  ${likeCount || 0}`, W / 2, (top + bottom) / 2 + 1);
  return tuneTexture(new THREE.CanvasTexture(c), 16);
}


/* ================= 自主策展：涂鸦 / 文字框 / 地面物件 ================= */
function canvasTextLines(ctx, text, maxW) {
  const lines = [];
  for (const para of String(text || '').replace(/\r/g, '').split('\n')) {
    if (!para) { lines.push(''); continue; }
    let line = '';
    for (const ch of para) {
      if (line && ctx.measureText(line + ch).width > maxW) { lines.push(line); line = ch; }
      else line += ch;
    }
    if (line) lines.push(line);
  }
  return lines;
}
function makeCanvasTexture(c, aniso = 8) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return tuneTexture(t, aniso);
}
function makeTextPanelTexture(o) {
  const aspect = Math.max(0.2, (Number(o.w) || 2.2) / Math.max(0.2, Number(o.h) || 1.3));
  let cw = 1024, ch = Math.round(1024 / aspect);
  if (ch > 1024) { ch = 1024; cw = Math.round(1024 * aspect); }
  cw = Math.max(160, cw); ch = Math.max(120, ch);
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const ctx = c.getContext('2d');
  ctx.fillStyle = o.bg || '#fbfaf7'; ctx.fillRect(0, 0, cw, ch);
  const pad = Math.max(24, Math.min(cw, ch) * 0.09);
  ctx.strokeStyle = 'rgba(0,0,0,.13)'; ctx.lineWidth = Math.max(2, Math.min(cw, ch) * 0.004);
  ctx.strokeRect(1.5, 1.5, cw - 3, ch - 3);
  const text = String(o.text || '').trim();
  const family = o.font === 'sans' ? '"Noto Sans SC", "PingFang SC", sans-serif' : '"Gallery Serif", "Songti SC", "Noto Serif SC", serif';
  const weight = o.font === 'sans' ? '500' : '500';
  let chosen = null;
  if (text) {
    for (let size = Math.round(Math.min(cw, ch) * 0.2); size >= 14; size -= 2) {
      ctx.font = `${weight} ${size}px ${family}`;
      const lh = Math.round(size * 1.48);
      const lines = canvasTextLines(ctx, text, cw - pad * 2);
      if (lines.length * lh <= ch - pad * 2) { chosen = { size, lh, lines }; break; }
    }
  }
  if (text) {
    if (!chosen) {
      const size = 14;
      ctx.font = `${weight} ${size}px ${family}`;
      chosen = { size, lh: Math.round(size * 1.48), lines: canvasTextLines(ctx, text, cw - pad * 2) };
    }
    ctx.fillStyle = o.color || '#141414';
    ctx.textBaseline = 'top';
    ctx.textAlign = o.align || 'left';
    const x = ctx.textAlign === 'center' ? cw / 2 : ctx.textAlign === 'right' ? cw - pad : pad;
    const maxLines = Math.max(1, Math.floor((ch - pad * 2) / chosen.lh));
    const lines = chosen.lines.slice(0, maxLines);
    if (chosen.lines.length > maxLines && lines.length) {
      lines[lines.length - 1] = lines[lines.length - 1].replace(/.$/, '…');
    }
    lines.forEach((ln, i) => ctx.fillText(ln, x, pad + i * chosen.lh));
  } else {
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    ctx.font = `500 ${Math.round(Math.min(cw, ch) * 0.09)}px ${family}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('写点什么…', cw / 2, ch / 2);
  }
  return makeCanvasTexture(c, 8);
}
function makeDoodlePlaceholderTexture() {
  const c = document.createElement('canvas'); c.width = 768; c.height = 576;
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fbfaf7'; ctx.fillRect(0, 0, 768, 576);
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.font = '500 40px "Noto Sans SC", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('涂鸦', 384, 288);
  return makeCanvasTexture(c, 8);
}
function makeDecoTexture(o) {
  if (o.type === 'textbox') return makeTextPanelTexture(o);
  if (o.type === 'doodle') {
    if (!o.data) return makeDoodlePlaceholderTexture();
    const tex = new THREE.TextureLoader().load(o.data);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(ANISO, maxAniso);
    return tex;
  }
  return null;
}
function makeRugTexture(color) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = color; ctx.fillRect(0, 0, 256, 256);
  let seed = 9371;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 64; i++) {
    ctx.strokeStyle = rnd() < 0.5 ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.05)';
    ctx.lineWidth = 1;
    const y = rnd() * 256;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(256, y); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(0,0,0,.18)'; ctx.lineWidth = 6; ctx.strokeRect(9, 9, 238, 238);
  ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 2; ctx.strokeRect(20, 20, 216, 216);
  return makeCanvasTexture(c, 4);
}
function colorMat(color, opts = {}) {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(color), side: THREE.DoubleSide, ...opts });
}
function decoBounds(o) {
  const t = o.type;
  if (t === 'doodle' || t === 'textbox') return { w: o.w, y0: 0.02, y1: 0.06 + o.h, d: 0.16 };
  if (t === 'floorArrow') return { w: o.len, y0: 0.02, y1: 0.08, d: o.width };
  if (t === 'floorRing') return { w: o.radius * 2, y0: 0.02, y1: 0.08, d: o.radius * 2 };
  if (t === 'floorRect') return { w: o.w, y0: 0.02, y1: 0.08, d: o.d };
  if (t === 'floorLight') return { w: o.len, y0: 0.02, y1: 0.08, d: o.width * 2.4 };
  if (t === 'plinth') return { w: o.w, y0: 0, y1: o.h, d: o.d };
  if (t === 'bench') return { w: o.w, y0: 0, y1: o.h, d: o.d };
  return null;
}
function makeDecoObject(o) {
  const g = new THREE.Group();
  g.position.set(o.x || 0, 0, o.z || 0);
  g.rotation.y = o.rot || 0;
  const picks = [];
  const addPick = (mesh) => { picks.push(mesh); return mesh; };
  if (o.type === 'doodle' || o.type === 'textbox') {
    const tex = makeDecoTexture(o);
    const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.FrontSide, transparent: false });
    const h = o.h, w = o.w, cy = h / 2 + 0.06;
    const core = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, h + 0.08, 0.08), BOARD_FRAME_MAT);
    core.position.y = cy; g.add(core);
    const front = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    front.position.set(0, cy, 0.041); front.scale.set(w, h, 1); addPick(front); g.add(front);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    back.position.set(0, cy, -0.041); back.rotation.y = Math.PI; back.scale.set(w, h, 1); addPick(back); g.add(back);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(w + 0.26, 0.035, 0.32), BOARD_FRAME_MAT);
    foot.position.y = 0.018; g.add(foot);
    g.userData.decoPanel = { front, back, mat, core };
    return { group: g, picks };
  }
  if (o.type === 'floorArrow') {
    const shape = new THREE.Shape();
    const head = 0.5, tail = 0.16, bodyY = 0.18;
    shape.moveTo(-0.5, -bodyY); shape.lineTo(0.12, -bodyY); shape.lineTo(0.12, -0.5); shape.lineTo(0.5, 0); shape.lineTo(0.12, 0.5); shape.lineTo(0.12, bodyY); shape.lineTo(-0.5, bodyY); shape.closePath();
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), colorMat(o.color));
    mesh.rotation.x = -Math.PI / 2; mesh.scale.set(o.len, o.width, 1); mesh.position.y = 0.023;
    addPick(mesh); g.add(mesh);
    return { group: g, picks };
  }
  if (o.type === 'floorRing') {
    const mesh = new THREE.Mesh(new THREE.RingGeometry(Math.max(0.01, o.radius - o.width / 2), o.radius + o.width / 2, 64), colorMat(o.color, { transparent: true, opacity: 0.95 }));
    mesh.rotation.x = -Math.PI / 2; mesh.position.y = 0.023;
    addPick(mesh); g.add(mesh);
    return { group: g, picks };
  }
  if (o.type === 'floorRect') {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(o.w, o.d), new THREE.MeshBasicMaterial({ map: makeRugTexture(o.color), side: THREE.DoubleSide }));
    mesh.rotation.x = -Math.PI / 2; mesh.position.y = 0.022;
    addPick(mesh); g.add(mesh);
    return { group: g, picks };
  }
  if (o.type === 'floorLight') {
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(o.len * 1.05, o.width * 3.0), new THREE.MeshBasicMaterial({ color: new THREE.Color(o.color), transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false }));
    halo.rotation.x = -Math.PI / 2; halo.position.y = 0.022; g.add(halo);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(o.len, o.width), colorMat(o.color, { transparent: true, opacity: 0.95 }));
    mesh.rotation.x = -Math.PI / 2; mesh.position.y = 0.027;
    addPick(mesh); g.add(mesh);
    return { group: g, picks };
  }
  if (o.type === 'plinth') {
    const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(o.color), roughness: 0.72, metalness: 0.03 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(o.w, o.h, o.d), mat);
    mesh.position.y = o.h / 2; addPick(mesh); g.add(mesh);
    const top = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.05, o.w + 0.02), 0.025, Math.max(0.05, o.d + 0.02)), new THREE.MeshStandardMaterial({ color: 0xe7e3da, roughness: 0.45 }));
    top.position.y = o.h + 0.012; g.add(top);
    return { group: g, picks };
  }
  if (o.type === 'bench') {
    const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(o.color), roughness: 0.55, metalness: 0.02 });
    const seat = new THREE.Mesh(new THREE.BoxGeometry(o.w, 0.07, o.d), mat);
    seat.position.y = o.h; addPick(seat); g.add(seat);
    for (const sx of [-(o.w / 2 - Math.min(0.16, o.w * 0.18)), (o.w / 2 - Math.min(0.16, o.w * 0.18))]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, o.h, o.d * 0.85), mat);
      leg.position.set(sx, o.h / 2, 0); g.add(leg);
    }
    return { group: g, picks };
  }
  return { group: g, picks };
}
function addDecoOutline(g, o) {
  const b = decoBounds(o); if (!b) return null;
  const outline = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(b.w + 0.08, b.y1 - b.y0, b.d + 0.08)),
    new THREE.LineBasicMaterial({ color: 0xffc26b, transparent: true, opacity: 0.95, depthTest: false })
  );
  outline.position.y = (b.y0 + b.y1) / 2; outline.visible = false; outline.renderOrder = 10;
  g.add(outline);
  return outline;
}

/* 大厅横幅 */
function makeBannerTexture(title, sub, w = 1024, h = 256) {
  const K = 1.5;
  const c = document.createElement('canvas'); c.width = Math.round(w * K); c.height = Math.round(h * K);
  const ctx = c.getContext('2d'); ctx.scale(K, K);
  ctx.fillStyle = '#f9f8f4'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#c8102e'; ctx.fillRect(0, 0, w, 12);
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#141414';
  let fs = Math.round(h * 0.3);
  ctx.font = `600 ${fs}px "Gallery Serif", "Songti SC", serif`;
  while (ctx.measureText(title).width > w - 112 && fs > 24) { fs -= 4; ctx.font = `600 ${fs}px "Gallery Serif", "Songti SC", serif`; }
  ctx.fillText(title, 56, h * 0.44);
  ctx.fillStyle = '#6c6861'; ctx.font = `${Math.round(h * 0.13)}px "Noto Sans SC", sans-serif`;
  ctx.fillText(sub || '', 58, h * 0.75);
  return tuneTexture(new THREE.CanvasTexture(c), 4);
}

/* ================= 布局：数据模型 ================= */
/*
 * 布局 layout = { v:1, lx, lz, units:[], objects:[] }，坐标相对房间中心；约定门在 +x 方向。
 * unit = { id, workId, x, z, rot, hostId?, width, items:[ {kind:'title'|'text'|'image', workId, fileId?, lx, ly, lz, w, h, rz, ry} ] }
 * object = board { id, type:'board', x, z, rot, w, h } 或 redline { id, type:'redline', x, z, rot, len, wave, seed }
 */
const WALL_H = 5.0;
const DOOR_H = 3.0;
const DOOR_W = 3;
const ROOM_LZ = 24;          // 每个作者厅的宽度（z 方向），展板间隔更宽
const CORRIDOR_W = 6;
const BOARD_THICK = 0.12;
// 两排：先上排后下排，照片按作品原始顺序从左上读到右下；上下都留白，不再顶满墙
const UNIT_ROWS = [{ h: 1.4, y: 3.58 }, { h: 1.8, y: 1.5 }];
const IMAGE_FIT = 0.78;      // 照片在挂画框内再缩一点，上下左右留出更多墙面
const ITEM_GAP = 0.3;
const IMG_BOX_ASPECT = 1.5;
const TEXT_BOX_ASPECT = 1.0;
const POST_ASPECT = 0.85;
const UNIT_LIMIT_H = 4.7;
const UNIT_LIMIT_D = 2.4;
const HALL_ATTACH_MIN = 3;  // 独立展厅门票：作品附件单位（图片数 + 文字单位）至少 3
const HALL_MIN_WIDTH = 18;   // 作者可选的展厅最小宽度
const HALL_MAX_WIDTH = 36;   // 全局宽度上限，实际还要由附件量决定
const HALL_MIN_LENGTH = 18;  // 自动排布的最短长度
const BODY_INLINE_MAX = 72;  // 短正文印在标题牌上；超过这个长度才单独挂一块文字牌

const workBody = (w) => String((w && w.body) || '').trim();
const bodyIsLong = (w) => workBody(w).length > BODY_INLINE_MAX;

/* 展厅资格与上限：用作品附件量衡量（图片 1 张 = 1；每 200 个正文汉字算 1 个文字单位） */
function workTextUnits(work) {
  const t = workBody(work);
  return t ? Math.max(1, Math.ceil(t.length / 200)) : 0;
}
function authorAttachmentInfo(works, data) {
  let images = 0, textWorks = 0, textChars = 0, textUnits = 0;
  for (const w of works) {
    images += imagesForWork(w, data).length;
    const t = workBody(w);
    if (t) { textWorks += 1; textChars += t.length; textUnits += workTextUnits(w); }
  }
  return { images, textWorks, textChars, textUnits, score: images + textUnits };
}
function authorHallAllowance(works, data) {
  const info = authorAttachmentInfo(works, data);
  const maxWidth = clamp(22 + Math.ceil(Math.sqrt(info.score) * 1.4), 24, HALL_MAX_WIDTH);
  const extraLength = clamp(4 + Math.floor(info.score / 2), 4, 30);
  return {
    ...info,
    minWidth: HALL_MIN_WIDTH,
    defaultWidth: ROOM_LZ,
    maxWidth,
    extraLength,
    eligible: info.score >= HALL_ATTACH_MIN,
  };
}

function rowItemWidth(ri, kind) {
  const h = UNIT_ROWS[ri].h;
  if (kind === 'title' || kind === 'text') return h * (kind === 'text' ? TEXT_BOX_ASPECT : 1);
  if (kind === 'social') return h * (SOCIAL_W / SOCIAL_H);
  return h * IMG_BOX_ASPECT;
}

/* 把同一个作品里的标题、正文、照片排进一个单元：最多两排，整体宽度尽量小 */
function packUnitItems(items) {
  if (!items.length) return { width: 0, items: [] };
  const fits = (T) => {
    let ri = 0, cur = 0;
    for (const it of items) {
      let w = rowItemWidth(ri, it.kind);
      if (w > T + 1e-6) return false;
      if (cur > 1e-6 && cur + ITEM_GAP + w > T + 1e-6) {
        ri += 1; if (ri >= UNIT_ROWS.length) return false; cur = 0;
        // 换排后画框高度会变，宽度也必须按新的一排重算
        w = rowItemWidth(ri, it.kind);
        if (w > T + 1e-6) return false;
      }
      cur = cur > 1e-6 ? cur + ITEM_GAP + w : w;
    }
    return true;
  };
  let lo = 0.3, hi = 600;
  if (!fits(hi)) return { width: 0, items: [] };
  for (let i = 0; i < 44; i++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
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
  // 兜底：万一还有项目没排进去（例如后续加了新的项目类型），把行宽放宽再排一次，绝不能让画面丢在墙外
  if (placed.some((it) => it.ly == null)) {
    const wider = T + 2;
    let ri2 = 0, cur2 = 0, row2 = [];
    const flush2 = () => {
      if (!row2.length) return;
      let x = -cur2 / 2;
      for (const { it, w } of row2) {
        it.lx = r3(x + w / 2); it.ly = UNIT_ROWS[ri2].y; it.lz = 0.03;
        it.w = r3(w); it.h = UNIT_ROWS[ri2].h; it.rz = 0; it.ry = 0;
        x += w + ITEM_GAP;
      }
      row2 = []; cur2 = 0; ri2 += 1;
    };
    for (const it of placed) {
      if (ri2 >= UNIT_ROWS.length) break;
      let w = rowItemWidth(ri2, it.kind);
      if (cur2 > 1e-6 && cur2 + ITEM_GAP + w > wider + 1e-6) {
        flush2(); if (ri2 >= UNIT_ROWS.length) break;
        w = rowItemWidth(ri2, it.kind);
      }
      row2.push({ it, w }); cur2 = cur2 > 1e-6 ? cur2 + ITEM_GAP + w : w;
    }
    flush2();
    return { width: wider, items: placed };
  }
  return { width: T, items: placed };
}

function unitLimitWidth(unit) {
  const cap = (typeof ed !== 'undefined' && ed && ed.layout) ? Math.max(8, ed.layout.lx, ed.layout.lz) : 60;
  const base = Number(unit.width) || 4;
  return clamp(base * 1.3 + 1.2, 4, Math.min(60, cap));
}
function unitLimit(unit) { return { w: unitLimitWidth(unit), h: UNIT_LIMIT_H, d: UNIT_LIMIT_D }; }

/* 当前内容在单元局部坐标里的实际包围盒（含平面旋转） */
function unitContentBounds(unit) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const it of unit.items) {
    const rz = it.rz || 0, c = Math.abs(Math.cos(rz)), sn = Math.abs(Math.sin(rz));
    const hw = (it.w * c + it.h * sn) / 2, hh = (it.w * sn + it.h * c) / 2;
    minX = Math.min(minX, it.lx - hw); maxX = Math.max(maxX, it.lx + hw);
    minY = Math.min(minY, it.ly - hh); maxY = Math.max(maxY, it.ly + hh);
    minZ = Math.min(minZ, (it.lz || 0) - 0.02); maxZ = Math.max(maxZ, (it.lz || 0) + 0.02);
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, maxX, minY, maxY, minZ, maxZ, w: maxX - minX, h: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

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

function workCommentsOf(work, data) {
  return (data && data.workCommentsByWork && data.workCommentsByWork[String(work.id)]) || [];
}

function defaultUnitForWork(work, data) {
  const imgs = imagesForWork(work, data);
  const items = [{ kind: 'title', workId: work.id }];
  if (bodyIsLong(work)) items.push({ kind: 'text', workId: work.id });
  imgs.forEach((f) => items.push({ kind: 'image', workId: work.id, fileId: f.id }));
  // 有评论的作品再挂一块互动牌（显示评论和点赞，并可点一下记录点赞）
  if (workCommentsOf(work, data).length) items.push({ kind: 'social', workId: work.id });
  const packed = packUnitItems(items);
  return {
    id: 'u' + work.id, workId: work.id, x: 0, z: 0, rot: 0, hostId: null,
    width: packed.width || 2.4, items: packed.items,
  };
}

function boardPositions(nb, lz = ROOM_LZ) {
  // 只用两块展板，放在中央通道两侧；宽度变化时跟着挪
  if (nb >= 2) return [-lz / 4, lz / 4];
  return [];
}
function boardLengthFor(D) { return Math.max(8, D - 8); }

/* 房间可挂画的“面”：四面墙 + 展板两面 */
function makeSurfaces(nb, D, objects, lz = ROOM_LZ) {
  const LZ = lz;
  const surfaces = [];
  // 正对门的远墙最先放作品，进门就有东西看
  surfaces.push({ kind: 'wall', len: LZ, ox: -D / 2 + 0.06, oz: LZ / 2, dx: 0, dz: -1, nx: 1, nz: 0, rot: Math.PI / 2 });
  surfaces.push({ kind: 'wall', len: D, ox: -D / 2, oz: -LZ / 2 + 0.06, dx: 1, dz: 0, nx: 0, nz: 1, rot: 0 });
  surfaces.push({ kind: 'wall', len: D, ox: D / 2, oz: LZ / 2 - 0.06, dx: -1, dz: 0, nx: 0, nz: -1, rot: Math.PI });
  if (nb > 0) {
    const p = boardPositions(nb, LZ);
    const boardLen = boardLengthFor(D);
    p.forEach((bz, i) => {
      const board = { id: 'b' + i, type: 'board', x: 0, z: bz, rot: 0, w: boardLen, h: WALL_H };
      objects.push(board);
      const off = BOARD_THICK / 2 + 0.06;
      surfaces.push({ kind: 'board', hostId: board.id, len: boardLen, ox: -boardLen / 2, oz: bz + off, dx: 1, dz: 0, nx: 0, nz: 1, rot: 0 });
      surfaces.push({ kind: 'board', hostId: board.id, len: boardLen, ox: boardLen / 2, oz: bz - off, dx: -1, dz: 0, nx: 0, nz: -1, rot: Math.PI });
    });
  }
  return surfaces;
}

/* 自动把作品单元排进房间；房间长度随作品增多而变长，展板间距固定留宽 */
function packIntoRoom(units, opts = {}) {
  const LZ = clamp(numOr(opts.lz, ROOM_LZ), HALL_MIN_WIDTH, HALL_MAX_WIDTH);
  const gap = 1.4;       // 每个作品单元之间留 1.4m，避免相邻作品混在一起
  const edge = 0.6;      // 墙面两端也留白
  const need = units.reduce((s, u) => s + u.width + gap, edge * 2);
  const capacityFor = (nb, D) => 2 * D + LZ + nb * 2 * (nb > 0 ? boardLengthFor(D) : 0);
  const minD = Math.max(18, Math.ceil(numOr(opts.minLength, 18) / 2) * 2);
  let best = null;
  for (const nb of [0, 2]) {
    for (let D = minD; D <= 500; D += 2) {
      if (capacityFor(nb, D) >= need * 1.08) {
        if (!best || D < best.D || (D === best.D && nb < best.nb)) best = { D, nb };
        break;
      }
    }
  }
  if (!best) best = { D: Math.max(500, minD), nb: 2 };
  for (let attempt = 0; attempt < 60; attempt++) {
    const objects = [];
    const surfaces = makeSurfaces(best.nb, best.D, objects, LZ);
    const used = surfaces.map(() => edge);
    const placed = [];
    let ok = true;
    for (const u of units) {
      let done = false;
      for (let i = 0; i < surfaces.length; i++) {
        const s = surfaces[i];
        if (used[i] + u.width + edge <= s.len) {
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

function buildDefaultAuthorLayout(works, data, opts = {}) {
  return packIntoRoom(works.map((w) => defaultUnitForWork(w, data)), opts);
}

/* 读取用户选择的尺寸（saved.lx / saved.lz），同时保证内容和附件上限 */
function hallSizePlan(works, data, allowance, saved) {
  const width = clamp(numOr(saved && saved.lz, allowance.defaultWidth), allowance.minWidth, allowance.maxWidth);
  const base = buildDefaultAuthorLayout(works, data, { lz: width });
  const maxLength = base.lx + allowance.extraLength;
  const minLength = saved && Number.isFinite(Number(saved.lx))
    ? clamp(Number(saved.lx), base.lx, maxLength)
    : base.lx;
  const def = buildDefaultAuthorLayout(works, data, { lz: width, minLength });
  return { def, width, minLength, maxLength };
}

/* 《我们的摄影展》：恢复最初 HTML 版本的布置——左右两面墙各一长排，01→29 在左、30→58 在右，
   现场照在尽头，前言/尾声立板在入口两侧。展板比原版略大一点。 */
const EX_LZ = 14;            // 摄影展厅宽度（原版 14m）
const EX_H = 4.2;            // 摄影展厅高度（原版 4.2m）
const EX_PANEL_W = 1.22;     // 原版 0.93m，略放大
const EX_PANEL_BOX_H = 0.86;
const EX_START = 2.2;        // 第一块版面离门的距离
const EX_FAR = 1.6;          // 最后一块版面离尽头的距离
const EX_WALL_PANEL_Z = 6.97;
const EX_ONSITE_W = 3.1;
const EX_OLD_LEN = 30.7;

function buildExhibitionLayout(data) {
  const ex = data.exhibition;
  if (!ex) return { v: 1, lx: 18, lz: EX_LZ, units: [], objects: [] };
  const imgs = exhibitionImages(ex, data);
  const panels = imgs.filter((f) => !/现场/.test(f.name || ''));
  const onsite = imgs.find((f) => /现场/.test(f.name || '')) || null;
  const leftCount = Math.ceil(panels.length / 2);
  const rightCount = panels.length - leftCount;
  const spacing = EX_PANEL_W + 0.06;
  const maxRows = Math.max(leftCount, rightCount, 1);
  const L = EX_START + EX_FAR + (maxRows - 1) * spacing;
  const startX = L / 2 - EX_START;
  const units = [];
  const addPhoto = (f, x, z, rot, id) => {
    units.push({
      id, workId: ex.id, x: r3(x), z: r3(z), rot, hostId: null, width: r3(spacing),
      items: [{
        kind: 'image', workId: ex.id, fileId: f.id, lx: 0, ly: 1.62, lz: 0.03,
        w: EX_PANEL_W, h: EX_PANEL_BOX_H, rz: 0, ry: 0, fit: 1,
      }],
    });
  };
  // 左墙 01→29：从门口往尽头走，编号递增
  for (let i = 0; i < leftCount; i++) {
    addPhoto(panels[i], startX - i * spacing, EX_WALL_PANEL_Z, Math.PI, 'ex-l' + i);
  }
  // 右墙 30→58：原作 30 在尽头、58 在门口，从尽头往门口读
  for (let j = 0; j < rightCount; j++) {
    const x = startX - (rightCount - 1 - j) * spacing;
    addPhoto(panels[leftCount + j], x, -EX_WALL_PANEL_Z, 0, 'ex-r' + j);
  }
  // 尽头现场照
  if (onsite) {
    units.push({
      id: 'ex-onsite', workId: ex.id, x: r3(-L / 2 + 0.12), z: 0, rot: Math.PI / 2,
      hostId: null, width: EX_ONSITE_W,
      items: [{
        kind: 'image', workId: ex.id, fileId: onsite.id, lx: 0, ly: 1.62, lz: 0.03,
        w: EX_ONSITE_W, h: 2.5, rz: 0, ry: 0, fit: 1,
      }],
    });
  }
  return { v: 1, lx: r3(L), lz: EX_LZ, units, objects: [] };
}

const DECO_TYPES = ['doodle', 'textbox', 'floorArrow', 'floorRing', 'floorRect', 'floorLight', 'plinth', 'bench'];
const DECO_LABELS = { doodle: '涂鸦', textbox: '文字框', floorArrow: '箭头', floorRing: '圆环', floorRect: '色块', floorLight: '灯带', plinth: '展台', bench: '长凳' };
function isDecoType(type) { return DECO_TYPES.includes(type); }
function normalizeColor(v, fallback) {
  try { const c = new THREE.Color(String(v || '')); return '#' + c.getHexString(); } catch (_) { return fallback; }
}
function normalizeObject(o) {
  if (!o || typeof o !== 'object') return null;
  const base = { id: String(o.id || uid(o.type === 'board' ? 'b' : (o.type || 'o')[0])), type: o.type, x: numOr(o.x, 0), z: numOr(o.z, 0), rot: numOr(o.rot, 0) };
  if (o.type === 'board') {
    return { ...base, type: 'board', w: clamp(numOr(o.w, 6), 1.5, 90), h: clamp(numOr(o.h, WALL_H), 2, WALL_H) };
  }
  if (o.type === 'redline') {
    return { ...base, type: 'redline', len: clamp(numOr(o.len, 8), 2, 120), wave: clamp(numOr(o.wave, 0.4), 0, 1.8), seed: numOr(o.seed, 0),
      color: normalizeColor(o.color, '#c8102e'), thick: clamp(numOr(o.thick, 0.02), 0.008, 0.09), glow: clamp(numOr(o.glow, 0.55), 0, 1.6) };
  }
  if (o.type === 'doodle') {
    const data = typeof o.data === 'string' && /^data:image\//.test(o.data) && o.data.length < 6000000 ? o.data : '';
    return { ...base, type: 'doodle', w: clamp(numOr(o.w, 2.0), 0.6, 4.0), h: clamp(numOr(o.h, 1.5), 0.5, 4.0), data, bg: normalizeColor(o.bg, '#fbfaf7') };
  }
  if (o.type === 'textbox') {
    return { ...base, type: 'textbox', w: clamp(numOr(o.w, 2.2), 0.6, 5.0), h: clamp(numOr(o.h, 1.3), 0.5, 4.0),
      text: String(o.text || '').slice(0, 2000), color: normalizeColor(o.color, '#141414'), bg: normalizeColor(o.bg, '#fbfaf7'),
      align: ['left', 'center', 'right'].includes(o.align) ? o.align : 'left', font: o.font === 'sans' ? 'sans' : 'serif' };
  }
  if (o.type === 'floorArrow') {
    return { ...base, type: 'floorArrow', len: clamp(numOr(o.len, 2.4), 0.4, 6), width: clamp(numOr(o.width, 1.0), 0.15, 2.5), color: normalizeColor(o.color, '#c8102e') };
  }
  if (o.type === 'floorRing') {
    return { ...base, type: 'floorRing', radius: clamp(numOr(o.radius, 0.8), 0.12, 3.5), width: clamp(numOr(o.width, 0.14), 0.02, 1.2), color: normalizeColor(o.color, '#1a1a1a') };
  }
  if (o.type === 'floorRect') {
    return { ...base, type: 'floorRect', w: clamp(numOr(o.w, 3), 0.5, 12), d: clamp(numOr(o.d, 2), 0.5, 12), color: normalizeColor(o.color, '#d9c7a5') };
  }
  if (o.type === 'floorLight') {
    return { ...base, type: 'floorLight', len: clamp(numOr(o.len, 3), 0.4, 10), width: clamp(numOr(o.width, 0.12), 0.03, 0.6), color: normalizeColor(o.color, '#ffd894') };
  }
  if (o.type === 'plinth') {
    return { ...base, type: 'plinth', w: clamp(numOr(o.w, 0.8), 0.25, 3), d: clamp(numOr(o.d, 0.8), 0.25, 3), h: clamp(numOr(o.h, 0.9), 0.2, 1.8), color: normalizeColor(o.color, '#f2f0ea') };
  }
  if (o.type === 'bench') {
    return { ...base, type: 'bench', w: clamp(numOr(o.w, 2.4), 0.6, 5), d: clamp(numOr(o.d, 0.52), 0.3, 1.1), h: clamp(numOr(o.h, 0.45), 0.25, 0.8), color: normalizeColor(o.color, '#b29a7d') };
  }
  return null;
}

/* 用户曾经策展过：保留他们的摆放；新发布的作品自动补进去，老作品里的新图也会补上 */
function resolveSavedLayout(saved, works, data, allowance = authorHallAllowance(works, data)) {
  const sizePlan = hallSizePlan(works, data, allowance, saved);
  const def = sizePlan.def;
  if (!saved || !Array.isArray(saved.units)) return def;
  const savedByWork = {};
  saved.units.forEach((u) => { if (u && u.workId != null) savedByWork[u.workId] = u; });
  const units = [];
  for (const du of def.units) {
    const su = savedByWork[du.workId];
    if (!su) { units.push(du); continue; }
    const work = works.find((w) => w.id === du.workId);
    const valid = new Set(imagesForWork(work, data).map((f) => f.id));
    const defKey = (it) => (it.kind === 'title' || it.kind === 'text' || it.kind === 'social') ? it.kind : 'f' + it.fileId;
    const defMap = new Map(du.items.map((it) => [defKey(it), it]));
    const picked = [];
    const seen = new Set();
    for (const raw of (Array.isArray(su.items) ? su.items : [])) {
      if (!raw || typeof raw !== 'object') continue;
      const key = (raw.kind === 'title' || raw.kind === 'text' || raw.kind === 'social') ? raw.kind : (raw.kind === 'image' && valid.has(raw.fileId)) ? 'f' + raw.fileId : null;
      if (!key || seen.has(key)) continue;
      const base = defMap.get(key) || {};
      picked.push({
        kind: raw.kind, workId: du.workId, fileId: raw.fileId,
        lx: numOr(raw.lx, base.lx ?? 0), ly: numOr(raw.ly, base.ly ?? 1.45), lz: numOr(raw.lz, base.lz ?? 0.03),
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
      id: du.id, workId: du.workId, width: numOr(su.width, du.width),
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
    lx: def.lx,
    lz: sizePlan.width,
    style: normalizeStyle(saved.style),
    units,
    objects,
  };
}

/* ================= 静态场景材料 ================= */
/* 程序生成的灰泥/水泥纹理，避免墙面是一张纯色纸 */
function makeSurfaceTexture(base, opts = {}) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = base; ctx.fillRect(0, 0, 256, 256);
  let seed = opts.seed || 918273;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 55; i++) {
    const x = rnd() * 256, y = rnd() *256, r = 12 + rnd() * 48;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const light = rnd() < 0.5;
    g.addColorStop(0, light ? 'rgba(255,250,238,0.028)' : 'rgba(55,45,35,0.032)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  for (let i = 0; i < 5200; i++) {
    const x = rnd() * 256, y = rnd() * 256;
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(255,250,240,0.04)' : 'rgba(52,43,34,0.035)';
    ctx.fillRect(x, y, 1 + rnd() * 1.6, 1 + rnd() * 1.6);
  }
  if (opts.tile) {
    ctx.strokeStyle = 'rgba(25,20,15,0.13)'; ctx.lineWidth = 2;
    for (let i = 0; i <= 256; i += 128) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 256); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(256, i); ctx.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return tuneTexture(t, ANISO);
}

const WALL_TEX = makeSurfaceTexture('#eae9e4', { seed: 11 });
const FLOOR_TEX = makeSurfaceTexture('#9e9b95', { seed: 29, tile: true });
const BOARD_TEX = makeSurfaceTexture('#f9f8f4', { seed: 47 });
const WALL_MAT = new THREE.MeshStandardMaterial({
  map: WALL_TEX, bumpMap: WALL_TEX, bumpScale: 0.008, roughness: 0.96, metalness: 0, envMapIntensity: 0.35, side: THREE.FrontSide,
});
const FLOOR_MAT = new THREE.MeshStandardMaterial({
  map: FLOOR_TEX, roughness: 0.58, metalness: 0.06, envMapIntensity: 0.9, side: THREE.DoubleSide,
});
const CEIL_MAT = new THREE.MeshBasicMaterial({ color: 0xeeede9, side: THREE.DoubleSide });
const LIGHT_MAT = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
const BOARD_MAT = new THREE.MeshStandardMaterial({ map: BOARD_TEX, roughness: 0.92, metalness: 0, envMapIntensity: 0.5 });
const BOARD_FRAME_MAT = new THREE.MeshStandardMaterial({ color: 0x1d1d1d, roughness: 0.62, metalness: 0.18 });
const BASE_MAT = new THREE.MeshStandardMaterial({ color: 0x202020, roughness: 0.7, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
[WALL_MAT, FLOOR_MAT, CEIL_MAT, BOARD_MAT, BOARD_FRAME_MAT, BASE_MAT].forEach((m) => { m.userData.shared = true; });

/* 作者厅可选风格：只换墙、地、天花、踢脚线和灯带的颜色 */
const HALL_STYLES = {
  white: { label: '白色当代', wall: '#eae9e4', floor: '#9e9b95', ceil: 0xeeede9, base: 0x202020, light: 0xffffff, tile: true, rough: 0.58 },
  warm: { label: '暖砂', wall: '#e4d6c2', floor: '#8e6f51', ceil: 0xebe1d0, base: 0x33261b, light: 0xfff2dc, tile: true, rough: 0.6 },
  concrete: { label: '水泥', wall: '#c8c8c3', floor: '#72736f', ceil: 0xc4c4bf, base: 0x131313, light: 0xf0f5ff, tile: true, rough: 0.52 },
  night: { label: '夜色', wall: '#2c2e34', floor: '#15161a', ceil: 0x1c1d22, base: 0x050506, light: 0xffe0a6, tile: false, rough: 0.4 },
};
const HALL_STYLE_IDS = Object.keys(HALL_STYLES);
function normalizeStyle(style) { return Object.prototype.hasOwnProperty.call(HALL_STYLES, style) ? style : 'white'; }
const styleMatsCache = {};
function getHallStyleMats(style) {
  const id = normalizeStyle(style);
  if (id === 'white') return { wall: WALL_MAT, floor: FLOOR_MAT, ceil: CEIL_MAT, base: BASE_MAT, light: LIGHT_MAT };
  if (styleMatsCache[id]) return styleMatsCache[id];
  const def = HALL_STYLES[id];
  const wallTex = makeSurfaceTexture(def.wall, { seed: id.length * 31 + 13 });
  const floorTex = makeSurfaceTexture(def.floor, { seed: id.length * 17 + 29, tile: def.tile });
  const wall = new THREE.MeshStandardMaterial({ map: wallTex, bumpMap: wallTex, bumpScale: 0.008, roughness: 0.96, metalness: 0, envMapIntensity: 0.35, side: THREE.FrontSide });
  const floor = new THREE.MeshStandardMaterial({ map: floorTex, roughness: def.rough, metalness: 0.06, envMapIntensity: 0.9, side: THREE.DoubleSide });
  const mats = {
    wall, floor,
    ceil: new THREE.MeshBasicMaterial({ color: def.ceil, side: THREE.DoubleSide }),
    base: new THREE.MeshStandardMaterial({ color: def.base, roughness: 0.7, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    light: new THREE.MeshBasicMaterial({ color: def.light, side: THREE.DoubleSide }),
  };
  [mats.wall, mats.floor, mats.ceil, mats.base, mats.light].forEach((m) => { m.userData.shared = true; });
  styleMatsCache[id] = mats;
  return mats;
}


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
  return tuneTexture(new THREE.CanvasTexture(c), 8);
}

function registerPanel(rec) { state.panels.push(rec); return rec; }

function makePanelRec(mesh, work, file, w, h, fit = IMAGE_FIT) {
  const rec = {
    mesh, mat: mesh.material, work, file, w, h, fit,
    thumbUrl: fileUrl(file.thumb_path || file.path), fullUrl: fileUrl(file.path),
    aspect: null, img: null, farTex: null, midTex: null, fullTex: null,
    loading: false, loadingFull: false, fullFailedAt: 0, failed: false, tier: 0, shownMap: null,
  };
  mesh.scale.set(w, h, 1);
  return registerPanel(rec);
}

function applyPanelFit(rec) {
  if (!rec.aspect) return;
  const fit = Math.min(rec.w / rec.aspect, rec.h) * (rec.fit == null ? IMAGE_FIT : rec.fit);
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
    rec.farTex = smallTexture(img, 320);
  }).catch(() => { rec.loading = false; rec.failed = true; });
}
function beginFullLoad(rec) {
  if (rec.loadingFull || rec.fullTex || rec.failed || !rec.fullUrl || rec.fullUrl === rec.thumbUrl) return;
  if (performance.now() - rec.fullFailedAt < 8000) return;
  rec.loadingFull = true;
  loadImageQueued(rec.fullUrl).then((img) => {
    rec.loadingFull = false;
    rec.fullTex = smallTexture(img, 1600);
  }).catch(() => { rec.loadingFull = false; rec.fullFailedAt = performance.now(); });
}

const _v3 = new THREE.Vector3();
function updatePanelLOD() {
  const cam = camera.position;
  const now = performance.now();
  for (const rec of state.panels) {
    if (rec.failed) continue;
    const d = rec.mesh.getWorldPosition(_v3).distanceTo(cam);
    if (!rec.img) { if (d < 110) beginPanelLoad(rec); continue; }
    if (!rec.farTex) rec.farTex = smallTexture(rec.img, 320);
    // 按画面实际宽度决定换档距离：大图更早加载高清，小图不必占显存
    const nearDist = clamp(rec.w * 1.75, 3.5, 8.5);
    const midDist = clamp(rec.w * 8, 9, 36);
    let tier = rec.tier || 1;
    if (tier === 1 && d < midDist) tier = 2;
    if (tier === 2 && d > midDist * 1.25) tier = 1;
    if (tier === 2 && d < nearDist) tier = 3;
    if (tier === 3 && d > nearDist * 1.3) tier = 2;
    if (tier === 3 && rec.fullTex) setPanelMap(rec, rec.fullTex);
    else if (tier >= 2) {
      if (!rec.midTex) rec.midTex = smallTexture(rec.img, 960);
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
function addBox(mat, x0, z0, x1, z1, y0, y1, thick, tile = 0) {
  const dx = x1 - x0, dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.01 || y1 - y0 < 0.01) return null;
  const geo = new THREE.BoxGeometry(len, y1 - y0, thick);
  if (tile) {
    const uv = geo.attributes.uv;
    const su = len / tile, sv = (y1 - y0) / tile;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
    uv.needsUpdate = true;
  }
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  mesh.rotation.y = -Math.atan2(dz, dx);
  sceneRoot.add(mesh);
  return mesh;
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

/* 厚墙 + 踢脚线：墙朝房间外侧长出 thickness，室内表面保持在原来的边界上。
   踢脚线两端各缩 5cm（45mm 厚），转角处刚好拼成直角，避免两个盒子顶面重叠闪烁；
   踢脚线本身再往室内挪 3.5mm，不贴墙面形成共面。 */
function addRoomSide(b, side, doors = [], thick = 0.22, height = WALL_H, mats = null) {
  const wallMat = mats ? mats.wall : WALL_MAT;
  const baseMat = mats ? mats.base : BASE_MAT;
  const x0 = b.x0, x1 = b.x1, z0 = b.z0, z1 = b.z1;
  const TRIM = 0.05;
  const baseSeg = (a, e) => {
    const a2 = a + TRIM, e2 = e - TRIM;
    return e2 - a2 > 0.08 ? [a2, e2] : null;
  };
  if (side === 'w' || side === 'e') {
    const faceX = side === 'w' ? x0 : x1;
    const cx = faceX + (side === 'w' ? -thick / 2 : thick / 2);
    const baseX = faceX + (side === 'w' ? 0.026 : -0.026);
    let segs = [[z0, z1]];
    const ds = doors.filter((d) => d.side === side);
    ds.forEach((d) => { segs = subtractSegs(segs, d.a, d.b); });
    segs.forEach(([a, e]) => {
      addBox(wallMat, cx, a, cx, e, 0, height, thick, 3.2);
      const bs = baseSeg(a, e);
      if (bs) addBox(baseMat, baseX, bs[0], baseX, bs[1], 0.03, 0.17, 0.045, 0);
    });
    ds.forEach((d) => addBox(wallMat, cx, d.a, cx, d.b, DOOR_H, height, thick, 3.2));
  } else {
    const faceZ = side === 'n' ? z0 : z1;
    const cz = faceZ + (side === 'n' ? -thick / 2 : thick / 2);
    const baseZ = faceZ + (side === 'n' ? 0.026 : -0.026);
    let segs = [[x0, x1]];
    const ds = doors.filter((d) => d.side === side);
    ds.forEach((d) => { segs = subtractSegs(segs, d.a, d.b); });
    segs.forEach(([a, e]) => {
      addBox(wallMat, a, cz, e, cz, 0, height, thick, 3.2);
      const bs = baseSeg(a, e);
      if (bs) addBox(baseMat, bs[0], baseZ, bs[1], baseZ, 0.03, 0.17, 0.045, 0);
    });
    ds.forEach((d) => addBox(wallMat, d.a, cz, d.b, cz, DOOR_H, height, thick, 3.2));
  }
}

/* 作者厅和摄影厅的入口墙与走廊/序厅共用：只保留走廊或序厅那一面墙，
   这里补上房间一侧的踢脚线（门洞处断开，两端与侧墙踢脚线留 5cm 转角缝）。 */
function addSharedDoorBase(room, side, sharedThick, mats = null) {
  const b = roomBounds(room);
  let segs;
  if (side === 'w' || side === 'e') {
    const faceX = side === 'w' ? b.x0 + sharedThick : b.x1 - sharedThick;
    const baseX = faceX + (side === 'w' ? 0.026 : -0.026);
    segs = [[b.z0, b.z1]];
    (room.doors || []).filter((d) => d.side === side).forEach((d) => { segs = subtractSegs(segs, d.a, d.b); });
    segs.forEach(([a, e]) => {
      const a2 = a + 0.05, e2 = e - 0.05;
      if (e2 - a2 > 0.08) addBox(mats ? mats.base : BASE_MAT, baseX, a2, baseX, e2, 0.03, 0.17, 0.045, 0);
    });
  }
}

function scalePlaneUv(geo, su, sv) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  uv.needsUpdate = true;
  return geo;
}
function addFloorCeil(x0, x1, z0, z1, h = WALL_H, mats = null) {
  const w = x1 - x0, d = z1 - z0;
  const floor = new THREE.Mesh(scalePlaneUv(new THREE.PlaneGeometry(w, d), w / 2.4, d / 2.4), mats ? mats.floor : FLOOR_MAT);
  floor.rotation.x = -Math.PI / 2; floor.position.set((x0 + x1) / 2, 0.01, (z0 + z1) / 2);
  sceneRoot.add(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mats ? mats.ceil : CEIL_MAT);
  ceil.rotation.x = Math.PI / 2; ceil.position.set((x0 + x1) / 2, h, (z0 + z1) / 2);
  sceneRoot.add(ceil);
}
function addFloorOnly(x0, x1, z0, z1, mats = null) {
  const w = x1 - x0, d = z1 - z0;
  const floor = new THREE.Mesh(scalePlaneUv(new THREE.PlaneGeometry(w, d), w / 2.4, d / 2.4), mats ? mats.floor : FLOOR_MAT);
  floor.rotation.x = -Math.PI / 2; floor.position.set((x0 + x1) / 2, 0.01, (z0 + z1) / 2);
  sceneRoot.add(floor);
}
function roomBounds(room) { return { x0: room.cx - room.lx / 2, x1: room.cx + room.lx / 2, z0: room.cz - room.lz / 2, z1: room.cz + room.lz / 2 }; }

/* 天花上的条灯：让空间更像展厅，也给画面一点层次 */
function addCeilingLights(room, mats = null) {
  const b = roomBounds(room);
  const wallH = room.h || WALL_H;
  const strip = (w, h, x, y, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mats ? mats.light : LIGHT_MAT);
    m.rotation.x = Math.PI / 2; m.position.set(x, y, z);
    sceneRoot.add(m);
  };
  if (room.corridor) {
    const n = Math.max(1, Math.floor((room.lz - 2) / 5));
    for (let i = 0; i < n; i++) {
      const z = b.z0 + 2.5 + (i + 0.5) * (room.lz - 5) / n;
      for (const x of [-1.4, 1.4]) strip(0.16, 2.6, x, wallH - 0.03, z);
    }
    return;
  }
  const rows = room.lz >= 12 ? [room.cz - room.lz / 4, room.cz + room.lz / 4] : [room.cz];
  const n = Math.max(1, Math.floor((room.lx - 2) / 4.5));
  for (let i = 0; i < n; i++) {
    const x = b.x0 + 1.5 + (i + 0.5) * (room.lx - 3) / n;
    for (const z of rows) strip(Math.min(2.4, (room.lx - 3) / n * 0.5), 0.22, x, wallH - 0.03, z);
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
function lineMaterial(o) {
  const base = new THREE.Color(o.color || '#c8102e');
  const emissive = base.clone().multiplyScalar(0.18);
  return new THREE.MeshStandardMaterial({ color: base, roughness: 0.45, metalness: 0, emissive, emissiveIntensity: clamp(numOr(o.glow, 0.55), 0, 1.6) });
}
function makeRedlineMesh(o) {
  const curve = new THREE.CatmullRomCurve3(redlinePoints(o), false, 'catmullrom', 0.4);
  const segs = Math.max(30, Math.round((o.len || 8) * 6));
  const thick = clamp(numOr(o.thick, 0.02), 0.008, 0.09);
  const geo = new THREE.TubeGeometry(curve, segs, thick, 6, false);
  const mesh = new THREE.Mesh(geo, lineMaterial(o));
  mesh.position.set(o.x, 0, o.z);
  mesh.rotation.y = o.rot;
  return mesh;
}

function workLikeCount(work, data) {
  return Number(data && data.likeCountByWork && data.likeCountByWork.get(String(work.id))) || 0;
}
function workLikedByMe(work, data) {
  return !!(data && data.likedWorkIds && data.likedWorkIds.has(String(work.id)));
}
function makeSocialForWork(work, data) {
  return makeSocialTexture(work, workCommentsOf(work, data), workLikeCount(work, data), workLikedByMe(work, data), data && data.commentLikeStats);
}
function workLabelMeta(work, data) {
  const first = [fmtDate(work.shot_at || work.created_at), authorNameOf(work, data)].filter(Boolean).join('  ');
  const tags = (work.tags || []).slice(0, 2).join(' · ');
  const stats = [
    workLikeCount(work, data) ? `♥ ${workLikeCount(work, data)}` : '',
    workCommentsOf(work, data).length ? `评论 ${workCommentsOf(work, data).length}` : '',
  ].filter(Boolean).join('  ·  ');
  return [first, tags, stats].filter(Boolean).join('\n');
}

function createItemMesh(item, work, data, opts) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x1a1612 }));
  mesh.position.set(item.lx, item.ly, item.lz);
  mesh.rotation.set(0, item.ry || 0, item.rz || 0);
  mesh.userData.workId = work.id;
  mesh.userData.fileId = item.fileId;
  let panelRec = null;
  if (item.kind === 'title') {
    const tex = makeLabelTexture(work.title || '无题', workLabelMeta(work, data), bodyIsLong(work) ? '' : workBody(work));
    mesh.material.map = tex; mesh.material.color.set(0xffffff); mesh.material.needsUpdate = true;
    mesh.scale.set(item.w, item.h, 1);
    mesh.userData.kind = 'title';
  } else if (item.kind === 'text') {
    const tex = makeBodyTexture(work, authorNameOf(work, data));
    mesh.material.map = tex; mesh.material.color.set(0xffffff); mesh.material.needsUpdate = true;
    mesh.scale.set(item.w, item.h, 1);
    mesh.userData.kind = 'text';
  } else if (item.kind === 'social') {
    const tex = makeSocialForWork(work, data);
    mesh.material.map = tex; mesh.material.color.set(0xffffff); mesh.material.needsUpdate = true;
    mesh.scale.set(item.w, item.h, 1);
    mesh.userData.kind = 'social';
    mesh.userData.social = { workId: work.id, likeHeight: SOCIAL_LIKE_H / SOCIAL_H };
  } else {
    const file = data.fileById.get(item.fileId);
    if (file) { panelRec = makePanelRec(mesh, work, file, item.w, item.h, item.fit); }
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
    } else if (isDecoType(o.type)) {
      const built = makeDecoObject(o);
      parent.add(built.group);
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
    key: 'lobby', kind: 'lobby', name: '序厅', cx: 0, cz: 0, lx: 14, lz: 18, rot: 0, wallT: 0.24,
    doors: [{ side: 'e', a: -1.5, b: 1.5 }, { side: 'n', a: -1.5, b: 1.5 }],
    wallSides: ['n', 's', 'w', 'e'], works: [],
  };
  rooms.push(lobby);

  const exLayout = buildExhibitionLayout(data);
  const ex = {
    key: 'ex', kind: 'ex', name: '我们的摄影展',
    cx: 7 + exLayout.lx / 2, cz: 0, lx: exLayout.lx, lz: exLayout.lz, rot: Math.PI, wallT: 0.2, h: EX_H,
    layout: exLayout, works: data.exhibition ? [data.exhibition] : [],
    doors: [{ side: 'w', a: -1.5, b: 1.5 }], wallSides: ['n', 's', 'w', 'e'],
  };
  rooms.push(ex);

  // 作者展厅：按附件量（图片 + 文字单位）决定是否单独拥有展厅；Philia 排在走廊最前面
  const keys = Object.keys(data.authorWorks).filter((k) => data.authorWorks[k].length);
  const ordered = data.philiaId && keys.includes(data.philiaId)
    ? [data.philiaId, ...keys.filter((k) => k !== data.philiaId)] : keys;
  const soloHalldefs = [];
  const groupWorks = [];
  for (const key of ordered) {
    const works = orderedAuthorWorks(key, data.authorWorks[key], data);
    const allowance = authorHallAllowance(works, data);
    if (allowance.eligible) {
      const prof = data.profById[key];
      soloHalldefs.push({ key, owner: key, name: (prof && prof.nickname) || (key === 'anon' ? 'LuDao 文学社' : '匿名'), works, allowance });
    } else {
      groupWorks.push(...works);
    }
  }
  if (groupWorks.length) {
    soloHalldefs.push({ key: 'group', owner: null, name: '群展 · 其他作者', works: groupWorks, isGroup: true });
  }

  const sideTop = { '-1': -9 - 2, '1': -9 - 2 };
  const corridorDoors = [];
  soloHalldefs.forEach((def, i) => {
    const layout = savedLayouts && def.owner && savedLayouts[def.owner]
      ? resolveSavedLayout(savedLayouts[def.owner], def.works, data, def.allowance)
      : buildDefaultAuthorLayout(def.works, data);
    const side = i % 2 === 0 ? -1 : 1;
    const lz = layout.lz;
    const cz = sideTop[String(side)] - lz / 2;
    sideTop[String(side)] = cz - lz / 2 - 2;
    const lx = layout.lx;
    const cx = side < 0 ? (-corridorHalf - lx / 2) : (corridorHalf + lx / 2);
    const doorSide = side < 0 ? 'e' : 'w';
    rooms.push({
      key: def.key, kind: 'author', owner: def.owner, name: def.name,
      cx, cz, lx, lz, rot: side < 0 ? 0 : Math.PI, wallT: 0.2,
      layout, works: def.works, isGroup: !!def.isGroup, style: layout.style || 'white',
      doors: [{ side: doorSide, a: cz - 1.5, b: cz + 1.5 }], wallSides: ['n', 's', 'w', 'e'],
    });
    corridorDoors.push({ side: side < 0 ? 'w' : 'e', a: cz - 1.5, b: cz + 1.5 });
  });

  const corridorEnd = Math.min(sideTop['-1'], sideTop['1']);
  const corridor = {
    key: 'corridor', kind: 'corridor', name: '走廊', cx: 0, cz: (-9 + corridorEnd) / 2, lx: CORRIDOR_W, lz: (-9 - corridorEnd), rot: 0,
    wallT: 0.3, corridor: true, wallSides: ['w', 'e'], doors: corridorDoors, works: [],
  };
  rooms.push(corridor);

  const forumLz = 18, forumLx = 26;
  const forum = {
    key: 'forum', kind: 'forum', name: '论坛', cx: 0, cz: corridorEnd - forumLz / 2, lx: forumLx, lz: forumLz, rot: 0, wallT: 0.2,
    doors: [{ side: 's', a: -1.5, b: 1.5 }], wallSides: ['n', 's', 'w', 'e'], works: [],
  };
  rooms.push(forum);

  return { rooms, lobby, ex, corridor, forum, corridorEnd };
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
    let w = UNIT_ROWS[ri].h * POST_ASPECT;
    while (cur + w > wall.len - 0.55) {
      ri += 1;
      if (ri >= UNIT_ROWS.length) { wi += 1; ri = 0; cur = 0.55; if (wi >= walls.length) break; wall = walls[wi]; }
      else { cur = 0.55; }
      w = UNIT_ROWS[ri].h * POST_ASPECT;
    }
    if (wi >= walls.length) break;
    const y = UNIT_ROWS[ri].y;
    const tx = wall.ox + wall.dx * (cur + w / 2) + wall.nx * 0.055;
    const tz = wall.oz + wall.dz * (cur + w / 2) + wall.nz * 0.055;
    const replies = data.repliesByPost && data.repliesByPost[p.id] ? data.repliesByPost[p.id] : [];
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: makePostTexture(p, replies) }));
    mesh.position.set(tx, y, tz);
    mesh.rotation.y = wall.rotY;
    mesh.scale.set(w, UNIT_ROWS[ri].h, 1);
    mesh.userData = { kind: 'post', postId: p.id };
    sceneRoot.add(mesh);
    state.interactive.push(mesh);
    spots.set(p.id, { x: tx, z: tz, nx: wall.nx, nz: wall.nz, postId: p.id });
    cur += w + 0.32;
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
  const addBoxObstacle = (o, halfW, halfD) => {
    const [bcx, bcz] = rotXZ(o.x, o.z, room.rot);
    const wx = room.cx + bcx, wz = room.cz + bcz;
    const tot = room.rot + o.rot;
    const ax = Math.cos(tot), az = -Math.sin(tot);
    const bx = Math.sin(tot), bz = Math.cos(tot);
    const corners = [[-halfW, -halfD], [halfW, -halfD], [halfW, halfD], [-halfW, halfD]].map(([u, v]) => [wx + ax * u + bx * v, wz + az * u + bz * v]);
    const xs = corners.map((c) => c[0]), zs = corners.map((c) => c[1]);
    obstacles.push({ x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) });
  };
  for (const o of (layout.objects || [])) {
    if (!o) continue;
    if (o.type === 'board') addBoxObstacle(o, o.w / 2, BOARD_THICK / 2);
    else if (o.type === 'doodle' || o.type === 'textbox') addBoxObstacle(o, o.w / 2 + 0.08, 0.16);
    else if (o.type === 'plinth') addBoxObstacle(o, o.w / 2, o.d / 2);
    else if (o.type === 'bench') addBoxObstacle(o, o.w / 2, o.d / 2);
  }
}


/* 原版摄影展厅的附加陈设：现场标题、两侧主题字、八条引语、前言/尾声立板、长凳、红线。
   素材直接复用最初 HTML 版本里的透明文字图（存放在 hall/ex/）。 */
const EX_OLD_MID = -38.15;
const EX_QUOTE_SPOTS = [
  { side: 'left', z: -28.8, i: 0 }, { side: 'left', z: -33.6, i: 4 },
  { side: 'left', z: -40.0, i: 1 }, { side: 'left', z: -46.6, i: 5 },
  { side: 'right', z: -30.4, i: 2 }, { side: 'right', z: -35.6, i: 6 },
  { side: 'right', z: -42.2, i: 3 }, { side: 'right', z: -48.6, i: 7 },
];
const EX_REDLINE = [
  [0, -24.5], [0.8, -27], [-0.2, -30], [-2.3, -33], [-2.4, -37], [-0.5, -40],
  [2.3, -42.5], [2.4, -46], [0.6, -49], [0, -52],
];

function exAssetUrl(file) {
  if (OFFLINE && HALL_OFFLINE.exAssets && HALL_OFFLINE.exAssets[file]) return HALL_OFFLINE.exAssets[file];
  return new URL('../ex/' + file, import.meta.url).href;
}
function loadExTexture(file) {
  const t = new THREE.TextureLoader().load(exAssetUrl(file));
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(ANISO, maxAniso);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
function addExArt(parent, url, w, aspect, x, y, z, rotY, interactive) {
  const mat = new THREE.MeshBasicMaterial({
    map: loadExTexture(url), transparent: true, depthWrite: false, toneMapped: false,
    side: THREE.FrontSide,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, w / aspect), mat);
  mesh.position.set(x, y, z);
  mesh.rotation.y = rotY;
  parent.add(mesh);
  if (interactive) { mesh.userData = interactive; state.interactive.push(mesh); }
  return mesh;
}
function addLocalObstacle(parent, obstacles, x, z, hx, hz) {
  const corners = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]]
    .map(([dx, dz]) => parent.localToWorld(new THREE.Vector3(x + dx, 0, z + dz)));
  const xs = corners.map((v) => v.x), zs = corners.map((v) => v.z);
  obstacles.push({ x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) });
}

function addExhibitionExtras(parent, room, data, obstacles) {
  const L = room.lx;
  const K = L / EX_OLD_LEN;
  const ex = data.exhibition;
  const workId = ex ? ex.id : null;
  const farX = -L / 2 + 0.08;
  const sideZ = EX_LZ / 2 - 0.025;
  const qw = 3.0;

  // 尽头：现场标题 + 两列主题字
  addExArt(parent, 'onsite_title.webp', 3.4, 4.1667, farX, 3.33, 0, Math.PI / 2, { kind: 'ex-intro', workId });
  addExArt(parent, 'side_theme_1.webp', 0.92, 0.3182, farX, 2.08, 3.15, Math.PI / 2);
  addExArt(parent, 'side_theme_2.webp', 0.92, 0.3182, farX, 2.08, -3.15, Math.PI / 2);

  // 两侧墙：八条引语
  for (const q of EX_QUOTE_SPOTS) {
    const x = (q.z - EX_OLD_MID) * K;
    const left = q.side === 'left';
    addExArt(parent, `quote_${q.i + 1}.webp`, qw, 5.2941, x, 3.16, left ? sideZ : -sideZ,
      left ? Math.PI : 0);
  }

  // 画轨
  const railMat = new THREE.MeshStandardMaterial({ color: 0xa8a39b, roughness: 0.8 });
  for (const sz of [1, -1]) {
    const rail = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(6, L - 4), 0.018), railMat);
    rail.position.set(0, 2.06, sz * (sideZ - 0.008));
    rail.rotation.y = sz > 0 ? Math.PI : 0;
    parent.add(rail);
  }

  // 入口两侧：前言 / 尾声立板（朝向入口）
  const boardX = L / 2 - 3.4;
  const boardMat = new THREE.MeshStandardMaterial({ color: 0xf7f6f2, roughness: 0.9 });
  const addBoard = (url, aspect, z, width) => {
    const h = width / aspect;
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.12, h + 0.08, width + 0.1), boardMat);
    box.position.set(boardX, h / 2 + 0.05, z);
    parent.add(box);
    addExArt(parent, url, width, aspect, boardX + 0.068, h / 2 + 0.05, z, Math.PI / 2,
      { kind: 'ex-intro', workId });
    // 背面也印上同一段策展文字，避免从展厅里回望时看到两块空白板
    addExArt(parent, url, width, aspect, boardX - 0.068, h / 2 + 0.05, z, -Math.PI / 2,
      { kind: 'ex-intro', workId });
    addLocalObstacle(parent, obstacles, boardX, z, 0.2, width / 2 + 0.12);
  };
  addBoard('ex_preface.webp', 0.8418, 3.85, 2.05);
  addBoard('ex_afterword.webp', 1.2797, -3.85, 2.05);

  // 两条长凳（原版位置按展厅比例缩放）
  const woodMat = new THREE.MeshStandardMaterial({ color: 0xb29a7d, roughness: 0.58, metalness: 0.02 });
  for (const bx of [5.95 * K, -6.35 * K]) {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.075, 2.4), woodMat);
    seat.position.set(bx, 0.455, 0);
    parent.add(seat);
    for (const lz of [-1.02, 1.02]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.07), woodMat);
      leg.position.set(bx, 0.23, lz);
      parent.add(leg);
    }
    addLocalObstacle(parent, obstacles, bx, 0, 0.3, 1.28);
  }

  // 红线：沿用原版在展厅内的折线路径
  const pts = EX_REDLINE.map(([ox, oz]) => new THREE.Vector3((oz - EX_OLD_MID) * K, 0.027, -ox));
  const line = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.35), 240, 0.014, 6, false),
    new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: 0.45, metalness: 0, emissive: 0x260004, emissiveIntensity: 0.4 }),
  );
  parent.add(line);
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
    state.unitSpots.get(work.id).push({ x: pos.x, z: pos.z, nx, nz, room, width: unit.width });
  }
  computeBoardObstacles(room, room.layout, obstacles);
  if (room.kind === 'ex') addExhibitionExtras(parent, room, data, obstacles);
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
  const { rooms, lobby, ex, corridor, forum } = plan;

  for (const r of rooms) {
    const b = roomBounds(r);
    const mats = getHallStyleMats(r.kind === 'author' ? r.style : 'white');
    addFloorCeil(b.x0, b.x1, b.z0, b.z1, r.h || WALL_H, mats);
    // 作者厅/摄影厅靠走廊、序厅的入口墙由走廊/序厅那一侧来建，避免两层墙叠在一起穿模
    const sharedDoor = (r.kind === 'author' || r.kind === 'ex') && r.doors && r.doors[0] ? r.doors[0].side : null;
    for (const side of r.wallSides) {
      if (side === sharedDoor) continue;
      addRoomSide(b, side, r.doors || [], r.wallT || 0.22, r.h || WALL_H, mats);
    }
    if (sharedDoor) addSharedDoorBase(r, sharedDoor, r.kind === 'ex' ? lobby.wallT : corridor.wallT, mats);
    addCeilingLights(r, mats);
  }

  // 序厅横幅
  addBanner(makeBannerTexture('LuDao 文学社 · 三维展厅', '每个人的作品，都在自己的展厅里'), 6.2, 1.3, 0, 3.82, -9 + 0.05, 0);
  addBanner(makeBannerTexture('观展路线', '东 · 摄影展 / 北 · 走廊展厅 / 尽头 · 论坛'), 4.6, 1.0, -7 + 0.05, 3.85, 0, Math.PI / 2);
  // 原版《我们的摄影展》门楣横幅（沿用最初 HTML 里的图）
  {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(4.6, 4.6 / 3.2692),
      new THREE.MeshBasicMaterial({ map: loadExTexture('exbanner.webp') }),
    );
    mesh.position.set(7 - 0.05, 3.78, 0);
    mesh.rotation.y = -Math.PI / 2;
    const exWork = data.exhibition;
    if (exWork) { mesh.userData.workId = exWork.id; mesh.userData.kind = 'ex-banner'; state.interactive.push(mesh); }
    sceneRoot.add(mesh);
  }
  addBanner(makeBannerTexture('文字与影像', 'LuDao Literature Society'), 6.6, 1.4, 0, 3.65, 9 - 0.05, Math.PI);

  // 论坛文字牌（帖子牌上带着评论）
  state.postSpots = placePosts(forum, data.posts || [], data);
  addBanner(makeBannerTexture('论坛', '每个人都在说点什么'), 4.6, 1.0, 0, 3.85, forum.cz + forum.lz / 2 - 0.05, Math.PI);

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
    player.x = 0; player.z = 4; player.yaw = 0; player.pitch = 0; player.y = 0; player.vy = 0;
  } else if (!isWalkable(player.x, player.z)) {
    player.x = 0; player.z = 4; player.yaw = 0; player.pitch = 0; player.y = 0; player.vy = 0;
  }

  buildIndex(data);
  updatePanelLOD();
  const enter = $('#enter-btn');
  if (enter) enter.disabled = false;
  const ls = $('#load-state'); if (ls) ls.textContent = '展厅已就绪';
  const lb = $('#load-bar'); if (lb) lb.style.width = '100%';
}

/* ================= 行走控制器 ================= */
const player = { x: 0, z: 4, yaw: 0, pitch: 0, h: 1.75, y: 0, vy: 0 };
let sprintOn = false;
const JUMP_V = 4.6, GRAVITY = 15.5;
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

function jumpPlayer() {
  if (!state.built) return;
  const viewer = $('#viewer');
  if (viewer && !viewer.hidden) return;
  if (player.y > 0.001 || player.vy > 0) return;
  player.vy = JUMP_V;
}
function teleportTo(px, pz, yaw, pitch = 0) {
  if (!isWalkable(px, pz)) {
    const tries = [[0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7], [1.4, 0], [-1.4, 0], [0, 1.4], [0, -1.4], [2, 0], [-2, 0], [0, 2], [0, -2]];
    let ok = false;
    for (const [dx, dz] of tries) { if (isWalkable(px + dx, pz + dz)) { px += dx; pz += dz; ok = true; break; } }
    if (!ok) return false;
  }
  player.x = px; player.z = pz; player.yaw = yaw; if (pitch != null) player.pitch = pitch;
  player.y = 0; player.vy = 0;
  return true;
}

function lookYawTo(tx, tz, fromX, fromZ) { return Math.atan2(-(tx - fromX), -(tz - fromZ)); }

function teleportToRoom(room) {
  const e = entryFor(room);
  teleportTo(e.x, e.z, e.yaw, 0);
}
/* 检查从观看点到作品之间是否被展板挡住（避免跳转后正对一块展板背面） */
function sightBlockedFrom(x1, z1, x2, z2) {
  const dx = x2 - x1, dz = z2 - z1;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.9) return false;
  const ux = dx / dist, uz = dz / dist;
  const end = dist - 0.7;
  for (let d = 0.3; d < end; d += 0.35) {
    const px = x1 + ux * d, pz = z1 + uz * d;
    for (const o of state.obstacles) {
      if (px > o.x0 - 0.15 && px < o.x1 + 0.15 && pz > o.z0 - 0.15 && pz < o.z1 + 0.15) return true;
    }
  }
  return false;
}

function teleportToWork(workId) {
  // 摄影展有五十九个画面，从目录点进来时站在展厅入口，而不是随机贴到某一块版面前
  if (state.data && state.data.exhibition && state.data.exhibition.id === workId) {
    const exRoom = state.rooms.find((r) => r.kind === 'ex');
    if (exRoom) { teleportToRoom(exRoom); return true; }
  }
  const spots = state.unitSpots.get(workId) || [];
  for (const s of spots) {
    const vTan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const hTan = Math.max(0.08, vTan * Math.max(0.42, camera.aspect));
    const fit = clamp(((s.width || 5) / 2 + 0.8) / hTan, 3.2, 18);
    const candidates = [fit, fit * 0.75, fit * 0.5, 5.5, 3.8, 2.6, 1.6];
    for (const requireSight of [true, false]) {
      for (const d of candidates) {
        const px = s.x + s.nx * d, pz = s.z + s.nz * d;
        if (!isWalkable(px, pz)) continue;
        if (requireSight && sightBlockedFrom(px, pz, s.x, s.z)) continue;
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
    for (const d of [6.2, 4.6, 3.6, 2.6, 1.8, 1.2]) {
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
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.code === 'Space' && !(e.target && e.target.closest && e.target.closest('#viewer'))) e.preventDefault();
    keys.add(e.code);
    if (e.code === 'Space' && !e.repeat) jumpPlayer();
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
  const sprintBtn = $('#btn-sprint');
  if (sprintBtn) {
    sprintBtn.addEventListener('click', () => {
      sprintOn = !sprintOn;
      sprintBtn.classList.toggle('on', sprintOn);
      sprintBtn.setAttribute('aria-pressed', sprintOn ? 'true' : 'false');
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    });
  }
  const jumpBtn = $('#btn-jump');
  if (jumpBtn) {
    jumpBtn.addEventListener('click', () => {
      jumpPlayer();
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    });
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
  if (ud.kind === 'social' && hits[0].point && typeof obj.worldToLocal === 'function') {
    // 互动牌底部（约 15%）是点赞区，其余部分打开查看器
    const local = obj.worldToLocal(hits[0].point.clone());
    const frac = (ud.social && ud.social.likeHeight) || (SOCIAL_LIKE_H / SOCIAL_H);
    if (local.y < -0.5 + frac) { toggleWorkLike(ud.workId); return; }
  }
  if (ud.workId) openWorkViewer(ud.workId, ud.fileId);
}


/* ================= 作品点赞 / 评论点赞（与主站同一张表） ================= */
function hallToast(msg, kind = '') {
  const el = $('#hall-toast');
  if (!el) return;
  el.textContent = msg;
  el.className = 'hall-toast show' + (kind ? ' ' + kind : '');
  clearTimeout(hallToast._t);
  hallToast._t = setTimeout(() => { el.classList.remove('show'); }, 2600);
}
function canLikeNow() {
  if (OFFLINE) return true;
  if (USER && USER.id) return true;
  hallToast('点赞要先在网站登录；点右上角小房子回主站登录后再回来。', 'bad');
  return false;
}
function refreshWorkWallTextures(workId) {
  if (!state.data) return;
  const work = state.data.works.find((w) => w.id === workId);
  if (!work) return;
  for (const mesh of state.interactive) {
    if (!mesh.userData || mesh.userData.workId !== workId) continue;
    let tex = null;
    if (mesh.userData.kind === 'title') tex = makeLabelTexture(work.title || '无题', workLabelMeta(work, state.data), bodyIsLong(work) ? '' : workBody(work));
    else if (mesh.userData.kind === 'social') tex = makeSocialForWork(work, state.data);
    if (!tex) continue;
    const old = mesh.material.map;
    mesh.material.map = tex;
    mesh.material.needsUpdate = true;
    if (old && old.dispose) old.dispose();
  }
}
async function toggleWorkLike(workId) {
  if (!state.data) return;
  if (!canLikeNow()) return;
  const work = state.data.works.find((w) => w.id === workId);
  if (!work) return;
  const k = String(workId);
  const liked = state.data.likedWorkIds.has(k);
  if (OFFLINE) {
    if (liked) {
      state.data.likedWorkIds.delete(k);
      state.data.likeCountByWork.set(k, Math.max(0, (state.data.likeCountByWork.get(k) || 1) - 1));
    } else {
      state.data.likedWorkIds.add(k);
      state.data.likeCountByWork.set(k, (state.data.likeCountByWork.get(k) || 0) + 1);
    }
    work.like_count = state.data.likeCountByWork.get(k) || 0;
    persistOfflineLikes(state.data);
    refreshWorkWallTextures(workId);
    if (viewerMode === 'work' && viewerWork && viewerWork.id === workId) renderWorkReactions(viewerWork);
    hallToast(liked ? '已取消点赞（仅本机）' : '已点赞（离线版只保存在这台电脑）');
    return;
  }
  try {
    if (liked) {
      await api(`likes?work_id=eq.${workId}&user_id=eq.${encodeURIComponent(USER.id)}`, { method: 'DELETE', prefer: 'return=minimal' });
      state.data.likedWorkIds.delete(k);
      state.data.likeCountByWork.set(k, Math.max(0, (state.data.likeCountByWork.get(k) || 1) - 1));
    } else {
      await api('likes', { method: 'POST', prefer: 'return=minimal', body: { work_id: workId, user_id: USER.id } });
      state.data.likedWorkIds.add(k);
      state.data.likeCountByWork.set(k, (state.data.likeCountByWork.get(k) || 0) + 1);
    }
    work.like_count = state.data.likeCountByWork.get(k) || 0;
    refreshWorkWallTextures(workId);
    if (viewerMode === 'work' && viewerWork && viewerWork.id === workId) renderWorkReactions(viewerWork);
    hallToast(liked ? '已取消点赞' : '已点赞，记录在网站里了');
  } catch (e) {
    hallToast('点赞失败：' + (e && e.message || '网络错误'), 'bad');
  }
}
async function toggleCommentLike(kind, commentId) {
  if (!state.data) return;
  if (!canLikeNow()) return;
  const key = String(commentId);
  const st = state.data.commentLikeStats.get(key) || { likes: 0, mine: false };
  if (OFFLINE) {
    if (st.mine) { st.likes = Math.max(0, (st.likes || 1) - 1); st.mine = false; }
    else { st.likes = (st.likes || 0) + 1; st.mine = true; }
    state.data.commentLikeStats.set(key, st);
    persistOfflineLikes(state.data);
    if (viewerMode === 'work' && viewerWork) { renderWorkComments(viewerWork); refreshWorkWallTextures(viewerWork.id); }
    return;
  }
  try {
    if (st.mine) {
      await api(`comment_likes?kind=eq.${encodeURIComponent(kind)}&comment_id=eq.${commentId}&user_id=eq.${encodeURIComponent(USER.id)}`, { method: 'DELETE', prefer: 'return=minimal' });
      st.likes = Math.max(0, (st.likes || 1) - 1); st.mine = false;
    } else {
      await api('comment_likes', { method: 'POST', prefer: 'return=minimal', body: { kind, comment_id: commentId, user_id: USER.id } });
      st.likes = (st.likes || 0) + 1; st.mine = true;
    }
    state.data.commentLikeStats.set(key, st);
    if (viewerMode === 'work' && viewerWork) {
      renderWorkComments(viewerWork);
      refreshWorkWallTextures(viewerWork.id);
    }
  } catch (e) {
    hallToast('评论点赞失败：' + (e && e.message || '网络错误'), 'bad');
  }
}

/* ================= 查看器 ================= */
let viewerList = [], viewerIdx = 0, viewerWork = null, viewerPost = null, viewerMode = 'work';
const vg = {
  scale: 1, tx: 0, ty: 0, pointers: new Map(), mode: 'idle',
  startX: 0, startY: 0, startDist: 1, startScale: 1, lastX: 0, lastY: 0, startTime: 0,
  moved: false, lastTap: 0, lastTapX: 0, lastTapY: 0,
};

function viewerEls() {
  return {
    root: $('#viewer'), stage: $('#viewer-stage'), img: $('#viewer-img'), title: $('#viewer-title'),
    kicker: $('#viewer-kicker'), count: $('#viewer-count'), meta: $('#viewer-meta'), text: $('#viewer-text'),
    comments: $('#viewer-comments'), open: $('#viewer-open'), info: $('#viewer-info'),
    reactions: $('#viewer-reactions'), like: $('#viewer-like'), likeNote: $('#viewer-like-note'),
  };
}

function applyViewerTransform() {
  const img = $('#viewer-img');
  if (!img) return;
  if (vg.scale <= 1.001) { vg.scale = 1; vg.tx = 0; vg.ty = 0; img.style.transform = ''; img.style.cursor = ''; return; }
  const rect = $('#viewer-stage').getBoundingClientRect();
  const maxX = Math.max(0, (rect.width * (vg.scale - 1)) / 2);
  const maxY = Math.max(0, (rect.height * (vg.scale - 1)) / 2);
  vg.tx = clamp(vg.tx, -maxX, maxX);
  vg.ty = clamp(vg.ty, -maxY, maxY);
  img.style.transform = `translate(${vg.tx}px, ${vg.ty}px) scale(${vg.scale})`;
  img.style.cursor = vg.scale > 1 ? 'grab' : 'zoom-in';
}
function resetViewerZoom() {
  vg.scale = 1; vg.tx = 0; vg.ty = 0; vg.pointers.clear(); vg.mode = 'idle';
  const img = $('#viewer-img');
  if (img) { img.style.transform = ''; img.classList.remove('dragging'); }
}
function toggleViewerZoom() {
  if (vg.scale > 1.01) { vg.scale = 1; vg.tx = 0; vg.ty = 0; }
  else { vg.scale = 2.2; vg.tx = 0; vg.ty = 0; }
  applyViewerTransform();
}

function renderViewerComments(post) {
  const v = viewerEls();
  if (!post) { v.comments.hidden = true; v.comments.replaceChildren(); return; }
  const replies = (state.data.repliesByPost && state.data.repliesByPost[post.id]) || [];
  v.comments.hidden = false;
  v.comments.replaceChildren();
  v.comments.append(h('h4', {}, replies.length ? `评论（${replies.length}）` : '评论'));
  if (!replies.length) { v.comments.append(h('div', { class: 'viewer-empty' }, '还没有评论。')); return; }
  replies.forEach((r) => {
    v.comments.append(h('div', { class: 'viewer-comment' },
      h('div', { class: 'vc-meta' }, `${r.nickname || '匿名'} · ${fmtDate(r.created_at)}`),
      h('div', { class: 'vc-body' }, r.body || ''),
    ));
  });
}

function renderWorkReactions(work) {
  const v = viewerEls();
  if (!v.reactions) return;
  if (!work) { v.reactions.hidden = true; return; }
  v.reactions.hidden = false;
  const liked = workLikedByMe(work, state.data);
  v.like.textContent = `${liked ? '♥' : '♡'} ${workLikeCount(work, state.data)}`;
  v.like.classList.toggle('on', liked);
  v.like.setAttribute('aria-pressed', liked ? 'true' : 'false');
  v.likeNote.textContent = OFFLINE ? (liked ? '已喜欢（只保存在这台电脑）' : '离线版：点赞只保存在这台电脑') : (liked ? '已喜欢，记录在网站里' : '点一下点赞（记录在网站里）');
}
function renderWorkComments(work) {
  const v = viewerEls();
  if (!work) { v.comments.hidden = true; v.comments.replaceChildren(); return; }
  const rows = workCommentsOf(work, state.data);
  v.comments.hidden = false;
  v.comments.replaceChildren();
  v.comments.append(h('h4', {}, rows.length ? `评论（${rows.length}）` : '评论'));
  if (!rows.length) { v.comments.append(h('div', { class: 'viewer-empty' }, '还没有评论。')); return; }
  const byId = {};
  rows.forEach((c) => { byId[c.id] = c; });
  const tops = rows.filter((c) => !c.parent_id || !byId[c.parent_id]);
  const kidsOf = (id) => rows.filter((c) => c.parent_id === id);
  const node = (c, isChild) => {
    const parent = c.parent_id ? byId[c.parent_id] : null;
    const st = state.data.commentLikeStats.get(String(c.id)) || { likes: 0, mine: false };
    return h('div', { class: 'viewer-comment' + (isChild ? ' is-child' : '') },
      h('div', { class: 'vc-meta' }, `${c.nickname || '匿名'} · ${fmtDate(c.created_at)}` + (parent ? ` · 回复 @${parent.nickname || '匿名'}` : '')),
      h('div', { class: 'vc-body' }, c.body || ''),
      h('div', { class: 'vc-actions' },
        h('button', {
          class: 'vc-like' + (st.mine ? ' on' : ''), type: 'button', 'aria-label': '点赞这条评论',
          onclick: () => toggleCommentLike('work_comment', c.id),
        }, `${st.mine ? '❤' : '♡'} ${st.likes || 0}`),
      ),
    );
  };
  tops.forEach((c) => { v.comments.append(node(c, false)); kidsOf(c.id).forEach((k) => v.comments.append(node(k, true))); });
}

function openViewer({ post }) {
  const v = viewerEls();
  viewerMode = 'post'; viewerPost = post || null; viewerWork = null; viewerList = []; viewerIdx = -1;
  resetViewerZoom();
  v.root.hidden = false;
  v.root.classList.add('post-mode');
  v.root.classList.remove('hide-info');
  v.kicker.textContent = '论坛';
  v.title.textContent = (post && (post.title || '（无题）')) || '';
  v.count.textContent = '';
  v.meta.textContent = [post && post.nickname, post && fmtDate(post.created_at)].filter(Boolean).join(' · ');
  v.text.textContent = (post && post.body) || '';
  v.img.removeAttribute('src');
  v.open.hidden = true;
  if (v.reactions) v.reactions.hidden = true;
  renderViewerComments(post);
}

function openWorkViewer(workId, fileId) {
  const data = state.data;
  const work = data.works.find((w) => w.id === workId);
  if (!work) return;
  const files = work === data.exhibition ? exhibitionImages(work, data) : imagesForWork(work, data);
  viewerMode = 'work'; viewerPost = null; viewerWork = work;
  viewerList = files.map((f) => fileUrl(f.path));
  viewerIdx = files.length ? Math.max(0, files.findIndex((f) => f.id === fileId)) : -1;
  if (viewerIdx < 0) viewerIdx = 0;
  showViewer();
}

function showViewer() {
  const v = viewerEls();
  const w = viewerWork;
  v.root.hidden = false;
  const hasImg = viewerMode === 'work' && viewerList.length > 0;
  v.root.classList.toggle('post-mode', !hasImg);
  v.root.classList.remove('hide-info');
  v.kicker.textContent = w ? (((w.tags || [])[0]) || '作品') : '论坛';
  v.title.textContent = viewerMode === 'post'
    ? ((viewerPost && (viewerPost.title || '（无题）')) || '')
    : ((w && w.title) || '（无题）');
  $('#viewer-prev').style.display = hasImg && viewerList.length > 1 ? '' : 'none';
  $('#viewer-next').style.display = hasImg && viewerList.length > 1 ? '' : 'none';
  if (viewerMode === 'post') {
    const p = viewerPost;
    v.count.textContent = '';
    v.meta.textContent = [p && p.nickname, p && fmtDate(p.created_at)].filter(Boolean).join(' · ');
    v.text.textContent = (p && p.body) || '';
    v.img.removeAttribute('src');
    v.open.hidden = true;
    if (v.reactions) v.reactions.hidden = true;
    renderViewerComments(p);
    return;
  }
  v.meta.textContent = [fmtDate(w && (w.shot_at || w.created_at)), authorNameOf(w, state.data)].filter(Boolean).join(' · ');
  v.text.textContent = (w && w.body) || '';
  renderWorkReactions(w);
  renderWorkComments(w);
  v.count.textContent = viewerList.length > 1 ? `${viewerIdx + 1} / ${viewerList.length}` : '';
  if (!hasImg) {
    v.img.removeAttribute('src');
    v.open.hidden = true;
    return;
  }
  resetViewerZoom();
  v.img.src = viewerList[viewerIdx] || '';
  v.img.alt = (w && w.title) || '';
  v.open.href = viewerList[viewerIdx] || '#';
  v.open.hidden = false;
}
function closeViewer() {
  const v = viewerEls();
  v.root.hidden = true;
  v.root.classList.remove('post-mode', 'hide-info');
  v.img.removeAttribute('src');
  resetViewerZoom();
  viewerList = []; viewerIdx = 0; viewerWork = null; viewerPost = null;
}
function stepViewer(delta) {
  if (viewerMode !== 'work' || viewerList.length < 2) return;
  viewerIdx = (viewerIdx + delta + viewerList.length) % viewerList.length;
  showViewer();
}

$('#viewer-close').addEventListener('click', closeViewer);
const viewerLikeBtn = $('#viewer-like');
if (viewerLikeBtn) viewerLikeBtn.addEventListener('click', () => { if (viewerMode === 'work' && viewerWork) toggleWorkLike(viewerWork.id); });
$('#viewer-prev').addEventListener('click', () => stepViewer(-1));
$('#viewer-next').addEventListener('click', () => stepViewer(1));
$('#viewer-info-btn').addEventListener('click', () => { $('#viewer').classList.toggle('hide-info'); });
window.addEventListener('keydown', (e) => {
  if ($('#viewer').hidden) return;
  if (e.key === 'ArrowLeft') stepViewer(-1);
  if (e.key === 'ArrowRight') stepViewer(1);
  if (e.key === 'Escape') closeViewer();
});

/* 图片查看器手势：左右滑动切换、双指/双击/滚轮缩放、放大后拖动 */
(function bindViewerGestures() {
  const stage = $('#viewer-stage');
  if (!stage) return;
  const img = () => $('#viewer-img');
  const active = () => !$('#viewer').hidden && viewerMode === 'work' && viewerList.length > 0;
  stage.addEventListener('pointerdown', (e) => {
    if (!active() || e.target.closest('.nav-btn')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    vg.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    stage.setPointerCapture && stage.setPointerCapture(e.pointerId);
    if (vg.pointers.size === 1) {
      if (vg.scale > 1.01) { vg.mode = 'pan'; vg.lastX = e.clientX; vg.lastY = e.clientY; }
      else { vg.mode = 'swipe'; vg.startX = e.clientX; vg.startY = e.clientY; vg.startTime = performance.now(); vg.moved = false; }
    } else if (vg.pointers.size === 2) {
      const arr = [...vg.pointers.values()];
      vg.mode = 'pinch';
      vg.startDist = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y) || 1;
      vg.startScale = vg.scale;
    }
    img().classList.add('dragging');
    e.preventDefault();
  });
  stage.addEventListener('pointermove', (e) => {
    if (!vg.pointers.has(e.pointerId)) return;
    vg.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (vg.mode === 'pinch' && vg.pointers.size >= 2) {
      const arr = [...vg.pointers.values()];
      const dist = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y) || 1;
      vg.scale = clamp(vg.startScale * dist / vg.startDist, 1, 5);
      if (vg.scale < 1.01) { vg.tx = 0; vg.ty = 0; }
      applyViewerTransform();
      e.preventDefault();
      return;
    }
    if (vg.mode === 'pan') {
      const dx = e.clientX - vg.lastX, dy = e.clientY - vg.lastY;
      vg.lastX = e.clientX; vg.lastY = e.clientY;
      vg.tx += dx; vg.ty += dy;
      applyViewerTransform();
      e.preventDefault();
      return;
    }
    if (vg.mode === 'swipe') {
      const dx = e.clientX - vg.startX, dy = e.clientY - vg.startY;
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) vg.moved = true;
      if (vg.moved) img().style.transform = `translate(${dx * 0.35}px, ${dy * 0.18}px) scale(1)`;
      e.preventDefault();
    }
  });
  const end = (e) => {
    if (!vg.pointers.has(e.pointerId)) return;
    vg.pointers.delete(e.pointerId);
    const el = img();
    if (vg.mode === 'pinch') {
      if (vg.pointers.size === 0) { vg.mode = 'idle'; applyViewerTransform(); }
      else if (vg.pointers.size === 1) {
        const p = [...vg.pointers.values()][0];
        vg.mode = vg.scale > 1.01 ? 'pan' : 'swipe';
        vg.lastX = p.x; vg.lastY = p.y; vg.startX = p.x; vg.startY = p.y; vg.startTime = performance.now();
      }
      el.classList.remove('dragging');
      return;
    }
    if (vg.mode === 'swipe' && vg.pointers.size === 0) {
      const dx = e.clientX - vg.startX, dy = e.clientY - vg.startY;
      const dt = performance.now() - vg.startTime;
      el.classList.remove('dragging');
      if (!vg.moved && dt < 320) {
        const now = performance.now();
        if (now - vg.lastTap < 320 && Math.abs(e.clientX - vg.lastTapX) < 28 && Math.abs(e.clientY - vg.lastTapY) < 28) {
          vg.lastTap = 0;
          toggleViewerZoom();
          return;
        }
        vg.lastTap = now; vg.lastTapX = e.clientX; vg.lastTapY = e.clientY;
      }
      if (vg.moved && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        el.style.transform = '';
        stepViewer(dx < 0 ? 1 : -1);
      } else {
        applyViewerTransform();
      }
      vg.mode = 'idle';
      return;
    }
    if (vg.mode === 'pan' && vg.pointers.size === 0) {
      el.classList.remove('dragging');
      vg.mode = 'idle';
      applyViewerTransform();
    }
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('wheel', (e) => {
    if (!active()) return;
    e.preventDefault();
    vg.scale = clamp(vg.scale * Math.exp(-e.deltaY * 0.0015), 1, 5);
    if (vg.scale <= 1.01) { vg.tx = 0; vg.ty = 0; }
    applyViewerTransform();
  }, { passive: false });
})();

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
      (data.posts || []).forEach((p) => { const n = (data.repliesByPost && data.repliesByPost[p.id] || []).length; addItem(p.title || '（无题）', `${p.nickname || '匿名'}${n ? ' · ' + n + ' 条评论' : ''}`, () => teleportToPost(p.id)); });
      if (!(data.posts || []).length) addItem('论坛暂时没有帖子', '', () => teleportToRoom(r));
      return;
    }
    (r.works || []).forEach((w) => {
      const sub = [r.isGroup ? authorNameOf(w, data) : '', fmtDate(w.shot_at || w.created_at)].filter(Boolean).join(' · ');
      addItem(w.title || '（无题）', sub, () => { if (!teleportToWork(w.id)) teleportToRoom(r); });
    });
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
    if (fps < 24 && pixelRatio > MIN_RATIO && now - lastRatioChange > 4000) {
      pixelRatio = Math.max(MIN_RATIO, pixelRatio - 0.25);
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

  const viewing = !$('#viewer').hidden;
  const speed = (sprintOn || keys.has('ShiftLeft') || keys.has('ShiftRight')) ? 6.2 : 3.5;
  let fwd = 0, strafe = 0;
  if (!viewing) {
    if (keys.has('KeyW') || keys.has('ArrowUp')) fwd += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) fwd -= 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) strafe -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) strafe += 1;
    if (joy.active) { fwd -= joy.y; strafe += joy.x; }
  }
  const len = Math.hypot(fwd, strafe);
  if (len > 1) { fwd /= len; strafe /= len; }
  if (player.y > 0 || player.vy > 0) {
    player.vy -= GRAVITY * dt;
    player.y += player.vy * dt;
    if (player.y <= 0) { player.y = 0; player.vy = 0; }
  }
  if (fwd || strafe) {
    const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
    const vx = (-sin * fwd + cos * strafe) * speed * dt;
    const vz = (-cos * fwd - sin * strafe) * speed * dt;
    const nx = player.x + vx, nz = player.z + vz;
    if (isWalkable(nx, player.z)) player.x = nx;
    if (isWalkable(player.x, nz)) player.z = nz;
  }

  camera.position.set(player.x, player.h + player.y, player.z);
  camera.rotation.y = player.yaw;
  camera.rotation.x = player.pitch;
  updateZone();
  renderer.render(scene, camera);
  tickFps(now);
}

/* ================= 作品单元在编辑器的数据同步 ================= */
const PLAN_YAW = Math.PI / 2;      // 俯视：从展厅门口一侧往下看
const PLAN_PITCH = 1.12;          // 约 64°，既俯视又能看见墙面展品
const PLAN_EYE = 1.75;

const ed = {
  on: false, user: null, layout: null, group: null, allowance: null, works: null,
  picks: [], unitRecs: new Map(), boardRecs: new Map(), lineRecs: new Map(), decoRecs: new Map(),
  selection: null, orbit: { yaw: PLAN_YAW, pitch: PLAN_PITCH, dist: 30 },
  target: new THREE.Vector3(0, 1.2, 0),
  itemOutline: null, pointers: new Map(), press: null, drag: null, pinch: null,
  dirty: false, saving: false, saveTimer: 0, loading: false,
  // 视角：俯视 (plan) 与走进展厅 (fly)，以及撤销/重做历史
  viewMode: 'plan',
  fly: { x: 0, y: PLAN_EYE, z: 0, yaw: PLAN_YAW, pitch: 0 },
  savedPlan: null,
  transition: null,
  undoStack: [], redoStack: [], fieldUndo: null, pendingUndo: null, rev: 0,
  // 看展/摆放：看展模式拖动只移视角，摆放模式才拖动物件
  tool: 'view', clipboard: null, inner: null,
};
const cuKeys = new Set();
const cuJoy = { active: false, id: null, x: 0, y: 0 };
const cuHold = { up: false, down: false };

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
function syncDecoRec(rec) {
  rec.group.position.set(rec.obj.x, 0, rec.obj.z);
  rec.group.rotation.y = rec.obj.rot || 0;
}
function rebuildDecoRec(rec) {
  const o = rec.obj;
  const built = makeDecoObject(o);
  const outline = addDecoOutline(built.group, o);
  ed.group.add(built.group);
  for (const pick of built.picks) { pick.userData.pick = { type: 'deco', objectId: o.id }; ed.picks.push(pick); }
  ed.picks = ed.picks.filter((m) => !(m.userData && m.userData.pick && m.userData.pick.objectId === o.id));
  for (const pick of built.picks) ed.picks.push(pick);
  disposeObject3D(rec.group);
  const next = { obj: o, group: built.group, picks: built.picks, outline };
  ed.decoRecs.set(o.id, next);
  return next;
}
function rebuildLineGeometry(rec) {
  const o = rec.obj;
  const curve = new THREE.CatmullRomCurve3(redlinePoints(o), false, 'catmullrom', 0.4);
  const segs = Math.max(30, Math.round((o.len || 8) * 6));
  const geo = new THREE.TubeGeometry(curve, segs, clamp(numOr(o.thick, 0.02), 0.008, 0.09), 6, false);
  rec.mesh.geometry.dispose();
  rec.mesh.geometry = geo;
}
function rebuildBoardGeometry(rec) { syncBoardRec(rec); }

function makeEditorUnitRec(unit) {
  const data = state.data;
  const work = data.works.find((w) => w.id === unit.workId);
  if (!work) return null;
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
  return r;
}

function createEditorRecs(layout) {
  ed.unitRecs = new Map(); ed.boardRecs = new Map(); ed.lineRecs = new Map(); ed.decoRecs = new Map(); ed.picks = [];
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
  // 涂鸦 / 文字框 / 地面物件
  for (const o of layout.objects) {
    if (!isDecoType(o.type)) continue;
    const built = makeDecoObject(o);
    ed.group.add(built.group);
    for (const pick of built.picks) { pick.userData.pick = { type: 'deco', objectId: o.id }; ed.picks.push(pick); }
    const outline = addDecoOutline(built.group, o);
    ed.decoRecs.set(o.id, { obj: o, group: built.group, picks: built.picks, outline });
  }
  // 作品单元
  for (const unit of layout.units) makeEditorUnitRec(unit);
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
  const isDraft = () => ed.selection && ed.selection.type === 'hallSettings';
  input.addEventListener('focus', () => { if (!isDraft()) { ed.fieldUndo = null; beginFieldUndo(label); } });
  input.addEventListener('input', () => {
    const v = Number(input.value);
    valEl.textContent = fmt(v);
    commitFieldUndo(label);
    onInput(v);
  });
  input.addEventListener('change', () => { if (onDone) onDone(); endFieldUndo(); });
  input.addEventListener('blur', () => endFieldUndo());
  input.addEventListener('pointerup', () => endFieldUndo());
  input.addEventListener('pointercancel', () => endFieldUndo());
  input.addEventListener('keyup', () => endFieldUndo());
  wrap.append(h('div', { class: 'cu-range' }, input, valEl));
  return wrap;
}
function colorField(label, value, onChange) {
  const wrap = h('label', { class: 'cu-field' });
  wrap.append(h('span', {}, label));
  const committed = normalizeColor(value, '#141414');
  const input = h('input', { type: 'color', value: committed });
  input.addEventListener('change', () => {
    const next = normalizeColor(input.value, committed);
    if (next !== committed) saveUndo('调整' + label);
    onChange(next);
  });
  wrap.append(input);
  return wrap;
}
function numField(label, value, min, max, step, unit, onChange) {
  const wrap = h('label', { class: 'cu-field' });
  wrap.append(h('span', {}, unit ? `${label}（${unit}）` : label));
  const input = h('input', { type: 'number', min, max, step, value: fmtNum(value, 2) });
  let committed = Number(value);
  input.addEventListener('change', () => {
    let v = Number(input.value); if (!Number.isFinite(v)) v = committed;
    v = clamp(v, min, max);
    input.value = fmtNum(v, 2);
    if (Math.abs(v - committed) > 1e-9) saveUndo('调整' + label);
    committed = v;
    onChange(v);
  });
  wrap.append(input);
  return wrap;
}

function setSelection(sel) {
  endFieldUndo();
  ed.selection = sel || null;
  refreshUI();
}

function selectionFocusPoint(sel) {
  if (!sel) return null;
  if (sel.type === 'unit' || sel.type === 'item') {
    const rec = ed.unitRecs.get(sel.unitId);
    if (!rec) return null;
    if (sel.type === 'item') {
      const it = rec.items.find((x) => x.idx === sel.itemIdx);
      if (it) {
        const p = rec.group.localToWorld(new THREE.Vector3(it.item.lx, it.item.ly, it.item.lz));
        return { x: p.x, y: p.y, z: p.z, kind: 'unit' };
      }
    }
    return { x: rec.unit.x, y: 2.2, z: rec.unit.z, kind: 'unit' };
  }
  if (sel.type === 'board') {
    const rec = ed.boardRecs.get(sel.objectId);
    if (!rec) return null;
    return { x: rec.board.x, y: Math.min(2.4, rec.board.h / 2), z: rec.board.z, kind: 'board' };
  }
  if (sel.type === 'redline') {
    const rec = ed.lineRecs.get(sel.objectId);
    if (!rec) return null;
    return { x: rec.obj.x, y: 0.4, z: rec.obj.z, kind: 'line' };
  }
  if (sel.type === 'deco') {
    const rec = ed.decoRecs.get(sel.objectId);
    if (!rec) return null;
    const y = rec.obj.type === 'plinth' || rec.obj.type === 'bench' ? (rec.obj.h || 1) / 2 : 0.4;
    return { x: rec.obj.x, y, z: rec.obj.z, kind: 'deco' };
  }
  return null;
}
function focusSelection() {
  const sel = ed.selection;
  if (!sel) { if (ed.viewMode === 'plan') frameRoom(); return; }
  const pt = selectionFocusPoint(sel);
  if (!pt) return;
  if (ed.inner) {
    if (sel.type === 'item') {
      ed.target.set(pt.x, pt.y, pt.z);
      const rec = ed.unitRecs.get(sel.unitId);
      const it = rec && rec.items.find((x) => x.idx === sel.itemIdx);
      if (it) {
        const c = Math.abs(Math.cos(it.item.rz || 0)), sn = Math.abs(Math.sin(it.item.rz || 0));
        const hw = (it.item.w * c + it.item.h * sn) / 2, hh = (it.item.w * sn + it.item.h * c) / 2;
        const aspect = Math.max(0.2, camera.aspect || window.innerWidth / Math.max(1, window.innerHeight));
        const vTan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
        ed.orbit.dist = clamp(Math.max((hw * 1.15) / (vTan * aspect), (hh * 1.15) / vTan) / 0.86 + 0.25, 1.2, 80);
      }
      updateOrbitCamera();
    }
    return;
  }
  if (ed.viewMode === 'fly') {
    const dx = pt.x - ed.fly.x, dz = pt.z - ed.fly.z, dy = pt.y - ed.fly.y;
    ed.fly.yaw = Math.atan2(-dx, -dz);
    ed.fly.pitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -1.25, 1.25);
    updateFlyCamera();
    return;
  }
  ed.target.set(pt.x, clamp(pt.y, 0.4, Math.min(WALL_H - 0.2, 3.5)), pt.z);
  ed.orbit.dist = pt.kind === 'board' ? 16 : pt.kind === 'unit' ? 12 : 10;
  updateOrbitCamera();
}
function refreshHighlights() {
  const sel = ed.selection;
  for (const rec of ed.unitRecs.values()) rec.outline.visible = !ed.inner && !!(sel && (sel.type === 'unit' || sel.type === 'item') && sel.unitId === rec.unit.id);
  for (const rec of ed.boardRecs.values()) rec.outline.visible = !!(sel && sel.type === 'board' && sel.objectId === rec.board.id);
  for (const rec of ed.decoRecs.values()) if (rec.outline) rec.outline.visible = !!(sel && sel.type === 'deco' && sel.objectId === rec.obj.id);
  for (const rec of ed.lineRecs.values()) {
    const on = !!(sel && sel.type === 'redline' && sel.objectId === rec.obj.id);
    const base = new THREE.Color(rec.obj.color || '#c8102e');
    rec.mesh.material.color.copy(base);
    rec.mesh.material.emissive.copy(base.clone().multiplyScalar(on ? 0.34 : 0.18));
    rec.mesh.material.emissiveIntensity = on ? 1.25 : clamp(numOr(rec.obj.glow, 0.55), 0, 1.6);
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
function selectDeco(id) { setSelection({ type: 'deco', objectId: id }); }
function clearSelection() { setSelection(null); }
function selectByPick(pick) {
  if (!pick) { clearSelection(); return; }
  if (pick.type === 'item') {
    if (ed.inner) selectItem(pick.unitId, pick.itemIdx);
    else selectUnit(pick.unitId);
  } else if (pick.type === 'board') selectBoard(pick.objectId);
  else if (pick.type === 'redline') selectLine(pick.objectId);
  else if (pick.type === 'deco') selectDeco(pick.objectId);
}

function rebuildChips() {
  const box = $('#cu-chips'); if (!box) return;
  box.replaceChildren();
  const sel = ed.selection;
  if (ed.inner) {
    const rec = ed.unitRecs.get(ed.inner.unitId);
    if (!rec) { box.hidden = true; return; }
    let imgN = 0;
    rec.items.forEach((it) => {
      const itm = it.item;
      let label = '物件';
      if (itm.kind === 'title') label = '标题牌';
      else if (itm.kind === 'text') label = '文字牌';
      else if (itm.kind === 'social') label = '互动牌';
      else if (itm.kind === 'image') { imgN += 1; label = `图片 ${imgN}`; }
      const b = h('button', {
        class: 'cu-chip' + (sel && sel.type === 'item' && sel.unitId === ed.inner.unitId && sel.itemIdx === it.idx ? ' on' : ''),
        type: 'button', onclick: () => selectItem(ed.inner.unitId, it.idx),
      }, label);
      box.append(b);
    });
    box.hidden = !box.children.length;
    return;
  }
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
      const b = h('button', { class: 'cu-chip' + (sel && sel.type === 'redline' && sel.objectId === o.id ? ' on' : ''), type: 'button', onclick: () => selectLine(o.id) }, `线条 ${ln}`);
      box.append(b);
    }
  }
  const dc = {};
  for (const o of ed.layout.objects) {
    if (!isDecoType(o.type)) continue;
    dc[o.type] = (dc[o.type] || 0) + 1;
    const b = h('button', { class: 'cu-chip' + (sel && sel.type === 'deco' && sel.objectId === o.id ? ' on' : ''), type: 'button', onclick: () => selectDeco(o.id) }, `${DECO_LABELS[o.type] || o.type} ${dc[o.type]}`);
    box.append(b);
  }
  box.hidden = !box.children.length;
}


/* ================= 撤销 / 重做 ================= */
function captureLayoutSnapshot() {
  return JSON.stringify(serializeLayout());
}
function refreshUndoUI() {
  const u = $('#cu-undo'), r = $('#cu-redo');
  if (u) u.disabled = !ed.undoStack.length;
  if (r) r.disabled = !ed.redoStack.length;
}
function pushUndoSnapshot(snapshot, label = '编辑') {
  if (!snapshot) return;
  ed.undoStack.push({ snap: snapshot, label });
  if (ed.undoStack.length > 30) ed.undoStack.shift();
  ed.redoStack = [];
  refreshUndoUI();
}
function saveUndo(label = '编辑', snapshot = null) {
  pushUndoSnapshot(snapshot || captureLayoutSnapshot(), label);
  ed.pendingUndo = null;
}
function beginFieldUndo(label) {
  if (ed.selection && ed.selection.type === 'hallSettings') return;
  if (ed.fieldUndo) return;
  ed.fieldUndo = { snap: captureLayoutSnapshot(), label: label || '调整参数', pushed: false };
}
function commitFieldUndo(label) {
  if (ed.selection && ed.selection.type === 'hallSettings') return;
  if (!ed.fieldUndo) ed.fieldUndo = { snap: captureLayoutSnapshot(), label: label || '调整参数', pushed: false };
  if (!ed.fieldUndo.pushed) {
    pushUndoSnapshot(ed.fieldUndo.snap, ed.fieldUndo.label);
    ed.fieldUndo.pushed = true;
  }
}
function endFieldUndo() { ed.fieldUndo = null; }
function selectionExists(sel) {
  if (!sel) return false;
  if (sel.type === 'unit' || sel.type === 'item') return ed.unitRecs.has(sel.unitId);
  if (sel.type === 'board') return ed.boardRecs.has(sel.objectId);
  if (sel.type === 'redline') return ed.lineRecs.has(sel.objectId);
  if (sel.type === 'deco') return ed.decoRecs.has(sel.objectId);
  return sel.type === 'hallSettings' || sel.type === 'addfloor';
}
/* ================= 作品组的内部布局：单独把这一组拎出来排 ================= */
function enterInnerMode(unitId, opts = {}) {
  const rec = ed.unitRecs.get(unitId);
  if (!rec) return false;
  if (ed.inner) {
    if (ed.inner.unitId === unitId) return true;
    exitInnerMode();
  }
  const b = unitContentBounds(rec.unit);
  if (!b) return false;
  const prevView = opts.prevView || captureEditorView();
  const prevTool = opts.prevTool != null ? opts.prevTool : ed.tool;
  const prevTitle = opts.prevTitle != null ? opts.prevTitle : (($('#cu-title') && $('#cu-title').textContent) || '自主策展');
  const hiddenRoot = [];
  for (const c of sceneRoot.children) {
    if (c === ed.group) continue;
    hiddenRoot.push([c, c.visible]); c.visible = false;
  }
  const hiddenGroup = [];
  for (const c of ed.group.children) {
    if (c === rec.group) continue;
    hiddenGroup.push([c, c.visible]); c.visible = false;
  }
  rec.group.visible = true;
  const outlineWas = rec.outline.visible;
  rec.outline.visible = false;
  const margin = 1.3;
  const backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(Math.max(4, b.w + margin * 2), Math.max(3, b.h + margin * 2)),
    new THREE.MeshBasicMaterial({ color: 0x7e7a73, fog: false, toneMapped: false }),
  );
  backdrop.position.set(b.cx, b.cy, b.minZ - 0.16);
  rec.group.add(backdrop);
  ed.inner = { unitId, prevView, prevTool, prevTitle, hiddenRoot, hiddenGroup, outlineWas, backdrop };
  document.body.classList.add('cu-inner');
  const back = $('#cu-back'), done = $('#cu-inner-done'), titleEl = $('#cu-title');
  if (back) back.hidden = true;
  if (done) done.hidden = false;
  if (titleEl) titleEl.textContent = `内部布局 · 《${rec.work.title || '无题'}》`;
  ed.orbit.yaw = rec.unit.rot; ed.orbit.pitch = 0;
  const center = rec.group.localToWorld(new THREE.Vector3(b.cx, b.cy, 0));
  ed.target.copy(center);
  const aspect = Math.max(0.2, camera.aspect || window.innerWidth / Math.max(1, window.innerHeight));
  const vTan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const fitW = (b.w / 2 + 0.9) / (vTan * aspect) / 0.86 + 0.35;
  const fitH = (b.h / 2 + 0.9) / vTan / 0.86 + 0.35;
  // 竖屏手机：宽横幅如果强行全部塞进宽度会小得看不清，改为按高度铺满，左右平移看其余部分；横屏/平板保持全景
  const portraitWide = aspect < 0.85 && (b.w / Math.max(0.1, b.h)) > aspect * 1.15;
  const dist = portraitWide
    ? clamp((b.h / 2 + 0.9) / (vTan * 0.55) + 0.35, 1.4, 120)
    : Math.max(fitW, fitH);
  ed.orbit.dist = clamp(dist, 1.4, 120);
  if (opts.innerView) {
    if (Array.isArray(opts.innerView.target)) ed.target.fromArray(opts.innerView.target);
    if (Number.isFinite(opts.innerView.dist)) ed.orbit.dist = clamp(opts.innerView.dist, 1.2, 120);
  }
  ed.viewMode = 'inner';
  ed.tool = opts.tool === 'view' ? 'view' : 'move';
  ed.selection = null;
  if (opts.selection && opts.selection.type === 'item' && opts.selection.unitId === unitId &&
      rec.items.some((it) => it.idx === opts.selection.itemIdx)) {
    ed.selection = { type: 'item', unitId, itemIdx: opts.selection.itemIdx };
  }
  ed.transition = null; ed.fieldUndo = null; ed.pendingUndo = null;
  refreshUI();
  setStatus(editorModeHint());
  return true;
}

function exitInnerMode(opts = {}) {
  if (!ed.inner) return false;
  const info = ed.inner;
  if (info.backdrop) disposeObject3D(info.backdrop);
  for (const [obj, vis] of info.hiddenRoot) obj.visible = vis;
  for (const [obj, vis] of info.hiddenGroup) obj.visible = vis;
  const rec = ed.unitRecs.get(info.unitId);
  if (rec) rec.outline.visible = info.outlineWas;
  ed.inner = null;
  ed.tool = info.prevTool != null ? info.prevTool : 'view';
  document.body.classList.remove('cu-inner');
  const back = $('#cu-back'), done = $('#cu-inner-done'), titleEl = $('#cu-title');
  if (back) back.hidden = false;
  if (done) done.hidden = true;
  if (titleEl && info.prevTitle != null) titleEl.textContent = info.prevTitle;
  if (opts.remount) {
    // 马上要重建场景，不需要恢复视角
    return true;
  }
  if (info.prevView) applyEditorView(info.prevView); else if (ed.layout) frameRoom();
  ed.selection = rec ? { type: 'unit', unitId: rec.unit.id } : null;
  refreshUI();
  setStatus(editorModeHint());
  return true;
}

function unitMaxScale(unit) {
  const b = unitContentBounds(unit);
  if (!b) return 1;
  let f = Infinity;
  if (b.maxY > b.cy) f = Math.min(f, (WALL_H - 0.12 - b.cy) / (b.maxY - b.cy));
  if (b.minY < b.cy) f = Math.min(f, (b.cy - 0.08) / (b.cy - b.minY));
  const limW = unitLimitWidth(unit);
  if (b.w > 0) f = Math.min(f, Math.max(1, limW / b.w));
  return Math.max(1, f);
}
function scaleUnitGroup(rec, factor) {
  if (!rec || ed.inner) return;
  const b = unitContentBounds(rec.unit);
  if (!b) return;
  let f = factor;
  if (f > 1) f = Math.min(f, unitMaxScale(rec.unit));
  if (!(f > 0.1)) return;
  if (Math.abs(f - 1) < 0.01) {
    setStatus(factor > 1 ? '已经接近这一组能放大的上限了' : '已经缩到很小了');
    return;
  }
  saveUndo('缩放作品组');
  for (const it of rec.unit.items) {
    it.lx = b.cx + (it.lx - b.cx) * f;
    it.ly = b.cy + (it.ly - b.cy) * f;
    it.w *= f; it.h *= f;
  }
  const p = clampUnitCenter(rec.unit, rec.unit.x, rec.unit.z);
  rec.unit.x = p.x; rec.unit.z = p.z;
  syncUnitGroup(rec);
  markDirty();
  buildInspector();
  setStatus(`作品组已${f < 1 ? '缩小' : '放大'}（约 ${Math.round(f * 100)}%），碰到地面或天花板会自动停住。`);
}
function cutUnit(unitId) {
  if (ed.inner) return;
  const rec = ed.unitRecs.get(unitId);
  if (!rec) return;
  saveUndo('剪切作品组');
  const title = rec.work.title || '作品组';
  const copy = JSON.parse(JSON.stringify(rec.unit));
  const unit = rec.unit;
  const originalIndex = ed.layout.units.indexOf(unit);
  ed.layout.units = ed.layout.units.filter((u) => u !== unit);
  ed.picks = ed.picks.filter((o) => {
    const p = o.userData && o.userData.pick;
    return !(p && p.type === 'item' && p.unitId === unit.id);
  });
  if (ed.itemOutline.parent) ed.itemOutline.parent.remove(ed.itemOutline);
  ed.itemOutline.visible = false;
  for (const it of rec.items) {
    if (!it.panelRec) continue;
    const i = state.panels.indexOf(it.panelRec);
    if (i >= 0) state.panels.splice(i, 1);
    for (const k of ['farTex', 'midTex', 'fullTex']) {
      if (it.panelRec[k] && it.panelRec[k].dispose) it.panelRec[k].dispose();
      it.panelRec[k] = null;
    }
  }
  disposeObject3D(rec.group);
  ed.unitRecs.delete(unit.id);
  if (ed.selection && ed.selection.unitId === unit.id) ed.selection = null;
  ed.clipboard = { unit: copy, title, workId: unit.workId, index: originalIndex };
  refreshClipUI();
  refreshUI();
  markDirty();
  setStatus(`已剪切《${title}》。把视角移到想要的位置，再点上方「粘贴到此处」或「恢复原位」。`);
}
function pasteAnchor() {
  if (ed.viewMode === 'fly') {
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    return { x: ed.fly.x + dir.x * 3, z: ed.fly.z + dir.z * 3 };
  }
  return { x: ed.target.x, z: ed.target.z };
}
function pasteUnit() {
  if (ed.inner || !ed.clipboard) return;
  const clip = ed.clipboard;
  if (!clip.unit || !state.data.works.some((w) => w.id === clip.unit.workId)) {
    ed.clipboard = null; refreshClipUI(); refreshUI();
    setStatus('这组作品已经不在数据里了，不能再粘贴');
    return;
  }
  if (ed.layout.units.some((u) => u.workId === clip.unit.workId)) {
    setStatus('这组作品已经在展厅里了；如果刚撤销过剪切，请重新剪切一次再粘贴。');
    return;
  }
  saveUndo('粘贴作品组');
  const unit = JSON.parse(JSON.stringify(clip.unit));
  unit.id = uid('u');
  unit.hostId = null;
  const a = pasteAnchor();
  const pos = clampUnitCenter(unit, a.x, a.z);
  unit.x = pos.x; unit.z = pos.z;
  ed.layout.units.push(unit);
  makeEditorUnitRec(unit);
  ed.clipboard = null;
  ed.tool = 'move';
  ed.selection = { type: 'unit', unitId: unit.id };
  refreshClipUI();
  refreshUI();
  markDirty();
  setStatus(`已把《${clip.title}》放到当前视角；现在可以直接拖到想要的位置。`);
}
function cancelClipboard() {
  if (!ed.clipboard) return;
  ed.clipboard = null;
  refreshClipUI();
  refreshUI();
  setStatus('已放弃粘贴；这组仍保持剪切后的删除状态，想找回可用顶部撤销。');
}
function restoreClipboardUnit() {
  if (ed.inner || !ed.clipboard) return;
  const clip = ed.clipboard;
  if (!clip.unit || !state.data.works.some((w) => w.id === clip.unit.workId)) {
    ed.clipboard = null; refreshClipUI(); refreshUI(); setStatus('这组作品已经不在数据里了，无法恢复'); return;
  }
  if (ed.layout.units.some((u) => u.workId === clip.unit.workId)) {
    setStatus('这组作品已经在展厅里了；如果刚撤销过剪切，请重新剪切一次再恢复。');
    return;
  }
  saveUndo('恢复剪切的作品组');
  const unit = JSON.parse(JSON.stringify(clip.unit));
  if (ed.layout.units.some((u) => u.id === unit.id)) unit.id = uid('u');
  if (unit.hostId && !ed.boardRecs.has(unit.hostId)) unit.hostId = null;
  const pos = clampUnitCenter(unit, unit.x, unit.z);
  unit.x = pos.x; unit.z = pos.z;
  const at = Math.min(clip.index == null ? ed.layout.units.length : clip.index, ed.layout.units.length);
  ed.layout.units.splice(at, 0, unit);
  makeEditorUnitRec(unit);
  ed.clipboard = null;
  ed.selection = { type: 'unit', unitId: unit.id };
  refreshClipUI();
  refreshUI();
  markDirty();
  setStatus(`已把《${clip.title}》恢复原位。`);
}

function restoreLayoutSnapshot(snap) {
  const inner = ed.inner ? {
    unitId: ed.inner.unitId,
    tool: ed.tool,
    selection: ed.selection,
    innerView: { target: [ed.target.x, ed.target.y, ed.target.z], dist: ed.orbit.dist },
    hallView: ed.inner.prevView,
    hallTool: ed.inner.prevTool,
    hallTitle: ed.inner.prevTitle,
  } : null;
  const prevSel = ed.selection;
  const prevView = inner ? inner.hallView : captureEditorView();
  if (inner) exitInnerMode({ remount: true });
  ed.transition = null;
  ed.fieldUndo = null;
  ed.pendingUndo = null;
  ed.layout = JSON.parse(snap);
  mountEditorLayout(ed.layout, { keepView: prevView, selection: inner ? null : prevSel });
  if (inner && ed.unitRecs.has(inner.unitId)) {
    enterInnerMode(inner.unitId, {
      prevView: inner.hallView, prevTool: inner.hallTool, prevTitle: inner.hallTitle,
      tool: inner.tool, innerView: inner.innerView, selection: inner.selection,
    });
  }
  if (ed.clipboard && ed.layout.units.some((u) => u.workId === ed.clipboard.workId)) {
    ed.clipboard = null;
    refreshClipUI();
  }
  markDirty();
}
function undoStep() {
  if (!ed.undoStack.length) return;
  const cur = captureLayoutSnapshot();
  const entry = ed.undoStack.pop();
  ed.fieldUndo = null;
  ed.pendingUndo = null;
  ed.redoStack.push({ snap: cur, label: entry.label });
  if (ed.redoStack.length > 30) ed.redoStack.shift();
  restoreLayoutSnapshot(entry.snap);
  refreshUndoUI();
  setStatus('已撤销：' + entry.label);
}
function redoStep() {
  if (!ed.redoStack.length) return;
  const cur = captureLayoutSnapshot();
  const entry = ed.redoStack.pop();
  ed.fieldUndo = null;
  ed.pendingUndo = null;
  ed.undoStack.push({ snap: cur, label: entry.label });
  if (ed.undoStack.length > 30) ed.undoStack.shift();
  restoreLayoutSnapshot(entry.snap);
  refreshUndoUI();
  setStatus('已重做：' + entry.label);
}

function markDirty() {
  ed.rev = (ed.rev || 0) + 1;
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
    add(head(`作品组 · 《${rec.work.title || '无题'}》`, focusBtn));
    add(h('div', { class: 'cu-row' },
      h('button', { class: 'cu-btn', type: 'button', onclick: () => enterInnerMode(u.id) }, '调整内部布局'),
      h('button', { class: 'cu-btn', type: 'button', onclick: () => cutUnit(u.id) }, '剪切'),
    ));
    add(h('p', { class: 'cu-hint' }, '看展模式点选这组不会挪动它；要挪整组，切到顶部「摆放」再拖。点「调整内部布局」可以单独排这一组里的照片、标题和文字，不会碰到别的组。'));
    const cb = unitContentBounds(u);
    if (cb) {
      add(h('div', { class: 'cu-row' },
        h('button', { class: 'cu-btn', type: 'button', onclick: () => scaleUnitGroup(rec, 0.92) }, '整组缩小'),
        h('button', { class: 'cu-btn', type: 'button', onclick: () => scaleUnitGroup(rec, 1.08) }, '整组放大'),
        h('span', { class: 'cu-scale-read' }, `当前内容 宽 ${fmtNum(cb.w, 1)}m · 高 ${fmtNum(cb.h, 1)}m`),
      ));
      add(h('p', { class: 'cu-hint' }, '整组缩放以内容中心为轴，每次约 8%；碰到地面或天花板时会自动停住。'));
    }
    add(h('div', { class: 'cu-fields' },
      numField('位置 X', u.x, -ed.layout.lx / 2, ed.layout.lx / 2, 0.1, 'm', (v) => { const p = clampUnitCenter(u, v, u.z); u.x = p.x; u.hostId = null; syncUnitGroup(rec); markDirty(); }),
      numField('位置 Z', u.z, -ed.layout.lz / 2, ed.layout.lz / 2, 0.1, 'm', (v) => { const p = clampUnitCenter(u, u.x, v); u.z = p.z; u.hostId = null; syncUnitGroup(rec); markDirty(); }),
      rangeField('整体旋转', u.rot, -Math.PI, Math.PI, 0.01, (v) => Math.round(v * 180 / Math.PI) + '°', (v) => { u.rot = v; const p = clampUnitCenter(u, u.x, u.z); u.x = p.x; u.z = p.z; syncUnitGroup(rec); markDirty(); }),
    ));
    add(h('p', { class: 'cu-hint' }, `单元范围：宽 ${fmtNum(lim.w, 1)}m × 高 ${lim.h}m × 深 ${lim.d}m（随作品内容多少而定）`));
    const btns = h('div', { class: 'cu-row' },
      ed.tool === 'view' ? h('button', { class: 'cu-btn', type: 'button', onclick: () => { setTool('move'); } }, '切到摆放') : null,
      h('button', { class: 'cu-btn', type: 'button', onclick: () => { snapUnitToNearestBoard(rec); } }, '贴到最近展板'),
    );
    add(btns);
    return;
  }

  if (sel.type === 'item') {
    const rec = ed.unitRecs.get(sel.unitId); if (!rec) return;
    const it = rec.items.find((x) => x.idx === sel.itemIdx); if (!it) return;
    const item = it.item, u = rec.unit, lim = unitLimit(u);
    const what = item.kind === 'title' ? '标题牌' : item.kind === 'text' ? '文字牌' : item.kind === 'social' ? '互动牌' : '图片';
    const headExtra = [];
    if (!ed.inner) headExtra.push(back('← 整体单元', () => selectUnit(u.id)));
    headExtra.push(focusBtn);
    add(head(`${what} · 《${rec.work.title || '无题'}》`, ...headExtra));
    add(h('p', { class: 'cu-hint' }, ed.tool === 'move'
      ? '拖动这张画面可以移动它；下面的滑杆可以调大小、平面旋转和朝向。'
      : '看展模式下拖动只移动视角；切到顶部「摆放」后才能拖这张画面。下面的滑杆现在也能直接调位置、大小和角度。'));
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
      h('button', { class: 'cu-btn', type: 'button', onclick: () => { saveUndo('摆正作品'); item.rz = 0; item.ry = 0; syncUnitGroup(rec); markDirty(); buildInspector(); } }, '摆正'),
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
      colorField('颜色', o.color, (v) => { o.color = normalizeColor(v, '#c8102e'); rec.mesh.material = lineMaterial(o); rec.mesh.material.needsUpdate = true; markDirty(); }),
      rangeField('粗细', o.thick, 0.008, 0.09, 0.001, (v) => fmtNum(v, 3), (v) => { o.thick = v; rebuildLineGeometry(rec); markDirty(); }),
      rangeField('发光', o.glow, 0, 1.6, 0.01, (v) => fmtNum(v, 2), (v) => { o.glow = v; rec.mesh.material.emissiveIntensity = v; markDirty(); }),
    ));
    add(h('div', { class: 'cu-row' },
      h('button', { class: 'cu-btn', type: 'button', onclick: () => { saveUndo('换一种走势'); o.seed = Math.random() * 6; rebuildLineGeometry(rec); markDirty(); } }, '换一种走势'),
      h('button', { class: 'cu-btn danger', type: 'button', onclick: () => deleteObject(o.id) }, '删除红线'),
    ));
    return;
  }

  if (sel.type === 'deco') {
    const rec = ed.decoRecs.get(sel.objectId); if (!rec) return;
    const o = rec.obj;
    const label = DECO_LABELS[o.type] || '物件';
    const live = () => { const rr = ed.decoRecs.get(o.id); if (rr) syncDecoRec(rr); markDirty(); };
    const rebuild = () => { const rr = ed.decoRecs.get(o.id); if (!rr) return; rebuildDecoRec(rr); refreshHighlights(); markDirty(); };
    add(head(label, focusBtn));
    const isPanel = o.type === 'doodle' || o.type === 'textbox';
    const hasRot = o.type !== 'floorRing';
    if (o.type === 'doodle') add(h('p', { class: 'cu-hint' }, '一块可以自己画的板子；点「编辑画面」打开画板，画完会挂在这里。可拖动、转向、改大小，前后两面都能看到。'));
    else if (o.type === 'textbox') add(h('p', { class: 'cu-hint' }, '可改文字、字色、底色、字体和对齐。文字框是双面挂板，拖动它选择位置。'));
    else if (o.type === 'floorArrow') add(h('p', { class: 'cu-hint' }, '地面箭头，像导览标识一样指向某个方向。'));
    else if (o.type === 'floorRing') add(h('p', { class: 'cu-hint' }, '地面圆环，可以圈住一个位置或作为路线节点。'));
    else if (o.type === 'floorRect') add(h('p', { class: 'cu-hint' }, '一块地毯/色块，也可以当地面分区。'));
    else if (o.type === 'floorLight') add(h('p', { class: 'cu-hint' }, '贴地灯带，颜色和亮度可以调。'));
    else if (o.type === 'plinth') add(h('p', { class: 'cu-hint' }, '展台，可以用来放作品或作为空间支点。'));
    else if (o.type === 'bench') add(h('p', { class: 'cu-hint' }, '长凳，观众可以在这里停下来。'));
    const fields = h('div', { class: 'cu-fields' },
      numField('位置 X', o.x, -ed.layout.lx / 2, ed.layout.lx / 2, 0.1, 'm', (v) => { o.x = v; live(); }),
      numField('位置 Z', o.z, -ed.layout.lz / 2, ed.layout.lz / 2, 0.1, 'm', (v) => { o.z = v; live(); }),
    );
    if (hasRot) fields.append(rangeField('旋转', o.rot || 0, -Math.PI, Math.PI, 0.01, (v) => Math.round(v * 180 / Math.PI) + '°', (v) => { o.rot = v; live(); }));
    if (isPanel) {
      fields.append(numField('宽度', o.w, 0.6, 4.0, 0.1, 'm', (v) => { o.w = v; rebuild(); }));
      fields.append(numField('高度', o.h, 0.5, 4.0, 0.1, 'm', (v) => { o.h = v; rebuild(); }));
    } else if (o.type === 'floorArrow') {
      fields.append(rangeField('长度', o.len, 0.4, 6, 0.05, (v) => fmtNum(v, 1) + 'm', (v) => { o.len = v; rebuild(); }));
      fields.append(rangeField('宽度', o.width, 0.15, 2.5, 0.05, (v) => fmtNum(v, 2) + 'm', (v) => { o.width = v; rebuild(); }));
    } else if (o.type === 'floorRing') {
      fields.append(rangeField('半径', o.radius, 0.12, 3.5, 0.05, (v) => fmtNum(v, 2) + 'm', (v) => { o.radius = v; rebuild(); }));
      fields.append(rangeField('环宽', o.width, 0.02, 1.2, 0.01, (v) => fmtNum(v, 2) + 'm', (v) => { o.width = v; rebuild(); }));
    } else if (o.type === 'floorRect') {
      fields.append(rangeField('长度', o.w, 0.5, 12, 0.1, (v) => fmtNum(v, 1) + 'm', (v) => { o.w = v; rebuild(); }));
      fields.append(rangeField('宽度', o.d, 0.5, 12, 0.1, (v) => fmtNum(v, 1) + 'm', (v) => { o.d = v; rebuild(); }));
    } else if (o.type === 'floorLight') {
      fields.append(rangeField('长度', o.len, 0.4, 10, 0.1, (v) => fmtNum(v, 1) + 'm', (v) => { o.len = v; rebuild(); }));
      fields.append(rangeField('宽度', o.width, 0.03, 0.6, 0.01, (v) => fmtNum(v, 2) + 'm', (v) => { o.width = v; rebuild(); }));
    } else if (o.type === 'plinth') {
      fields.append(rangeField('宽度', o.w, 0.25, 3, 0.05, (v) => fmtNum(v, 2) + 'm', (v) => { o.w = v; rebuild(); }));
      fields.append(rangeField('深度', o.d, 0.25, 3, 0.05, (v) => fmtNum(v, 2) + 'm', (v) => { o.d = v; rebuild(); }));
      fields.append(rangeField('高度', o.h, 0.2, 1.8, 0.05, (v) => fmtNum(v, 2) + 'm', (v) => { o.h = v; rebuild(); }));
    } else if (o.type === 'bench') {
      fields.append(rangeField('长度', o.w, 0.6, 5, 0.05, (v) => fmtNum(v, 2) + 'm', (v) => { o.w = v; rebuild(); }));
      fields.append(rangeField('深度', o.d, 0.3, 1.1, 0.02, (v) => fmtNum(v, 2) + 'm', (v) => { o.d = v; rebuild(); }));
      fields.append(rangeField('高度', o.h, 0.25, 0.8, 0.02, (v) => fmtNum(v, 2) + 'm', (v) => { o.h = v; rebuild(); }));
    }
    if (isPanel) {
      // 手绘/文字的颜色和底色在弹窗里改；这里不用额外颜色控件
    } else {
      fields.append(colorField('颜色', o.color, (v) => { o.color = normalizeColor(v, '#1a1a1a'); rebuild(); }));
    }
    add(fields);
    const row = h('div', { class: 'cu-row' });
    if (o.type === 'doodle') {
      row.append(h('button', { class: 'cu-btn', type: 'button', onclick: async () => {
        const data = await openDoodleModal(o.data || '', o.bg || '#fbfaf7');
        if (!data) return;
        saveUndo('编辑涂鸦');
        o.data = data; o.bg = o.bg || '#fbfaf7'; rebuild();
      } }, '编辑画面'));
    }
    if (o.type === 'textbox') {
      row.append(h('button', { class: 'cu-btn', type: 'button', onclick: async () => {
        const data = await openTextModal(o);
        if (!data) return;
        saveUndo('编辑文字');
        o.text = data.text.slice(0, 2000); o.color = normalizeColor(data.color, '#141414'); o.bg = normalizeColor(data.bg, '#fbfaf7'); o.align = data.align; o.font = data.font;
        rebuild();
      } }, '编辑文字'));
    }
    row.append(h('button', { class: 'cu-btn danger', type: 'button', onclick: () => deleteObject(o.id) }, '删除'));
    add(row);
    return;
  }

  if (sel.type === 'addfloor') {
    add(head('添加地面物件'));
    add(h('p', { class: 'cu-hint' }, '这些物件都贴在地面上，可以选中后拖动、转向、改颜色和大小。慢慢加，给观众留一条能走的路线。'));
    const row = h('div', { class: 'cu-row' },
      h('button', { class: 'cu-btn', type: 'button', onclick: () => addFloorObject('redline') }, '彩色线条'),
      h('button', { class: 'cu-btn', type: 'button', onclick: () => addFloorObject('floorArrow') }, '箭头'),
      h('button', { class: 'cu-btn', type: 'button', onclick: () => addFloorObject('floorRing') }, '圆环'),
      h('button', { class: 'cu-btn', type: 'button', onclick: () => addFloorObject('floorRect') }, '地毯 / 色块'),
      h('button', { class: 'cu-btn', type: 'button', onclick: () => addFloorObject('floorLight') }, '灯带'),
      h('button', { class: 'cu-btn', type: 'button', onclick: () => addFloorObject('plinth') }, '展台'),
      h('button', { class: 'cu-btn', type: 'button', onclick: () => addFloorObject('bench') }, '长凳'),
    );
    add(row);
    return;
  }

  if (sel.type === 'hallSettings') {
    const a = ed.allowance || (ed.works ? authorHallAllowance(ed.works, state.data) : null);
    if (!a) { box.hidden = true; return; }
    add(head('展厅设置'));
    add(h('p', { class: 'cu-hint' }, `你的展厅资格：图片 ${a.images} 张 + 文字 ${a.textUnits} 单位 = 附件 ${a.score}（独立展厅需 ${HALL_ATTACH_MIN}）。可设置宽度 ${a.minWidth}–${a.maxWidth}m，额外长度最多 ${a.extraLength}m。`));
    add(h('div', { class: 'cu-row', style: 'margin-top:8px' },
      ...HALL_STYLE_IDS.map((sid) => h('button', {
        class: 'cu-btn' + (normalizeStyle(ed.layout.style) === sid ? ' on' : ''),
        type: 'button',
        style: `border-left: 6px solid ${HALL_STYLES[sid].wall}`,
        onclick: () => applyHallStyle(sid),
      }, HALL_STYLES[sid].label)),
    ));
    const w = clamp(numOr(ed.layout.lz, a.defaultWidth), a.minWidth, a.maxWidth);
    const base = buildDefaultAuthorLayout(ed.works, state.data, { lz: w });
    const extra = clamp(numOr(ed.layout.lx - base.lx, 0), 0, a.extraLength);
    const draft = { w, extra };
    const hint = h('p', { class: 'cu-hint' }, `当前宽度 ${fmtNum(w, 1)}m；内容自动需要至少 ${fmtNum(base.lx, 1)}m 长。`);
    add(hint);
    add(h('div', { class: 'cu-fields' },
      rangeField('展厅宽度', w, a.minWidth, a.maxWidth, 0.5, (v) => fmtNum(v, 1) + 'm', (v) => { draft.w = v; }, () => {
        const auto = buildDefaultAuthorLayout(ed.works, state.data, { lz: draft.w });
        hint.textContent = `当前宽度 ${fmtNum(draft.w, 1)}m；内容自动需要至少 ${fmtNum(auto.lx, 1)}m 长。`;
      }),
      rangeField('额外长度', extra, 0, a.extraLength, 0.5, (v) => fmtNum(v, 1) + 'm', (v) => { draft.extra = v; }),
    ));
    add(h('p', { class: 'cu-hint' }, '应用尺寸会按新尺寸重新自动排布作品；你亲手调整过的作品单元位置会重置，但涂鸦、文字框、展板、线条和地面物件会保留。'));
    add(h('div', { class: 'cu-row' },
      h('button', { class: 'cu-btn', type: 'button', onclick: () => applyHallSize(draft.w, draft.extra) }, '应用尺寸并重新排布作品'),
    ));
    return;
  }
}

function refreshUI() {
  buildInspector();
  rebuildChips();
  refreshHighlights();
  refreshUndoUI();
  refreshModeUI();
  refreshClipUI();
  refreshViewUI();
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
  saveUndo('贴到最近展板');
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
  saveUndo('删除物件');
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
  const dRec = ed.decoRecs.get(id);
  if (dRec) {
    disposeObject3D(dRec.group);
    ed.decoRecs.delete(id);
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


/* ================= 编辑器：画板 / 文字框弹窗 ================= */
const DRAW_SWATCHES = ['#c8102e', '#141414', '#fbfaf7', '#e5b532', '#1b4d8f', '#2f7a55', '#d77a9a', '#7a5ac8'];
let drawSession = null, drawStroke = null;
let textSession = null;
function setDrawColor(v) {
  const input = $('#cu-draw-color'); if (input) input.value = v;
  const wrap = $('#cu-draw-swatches');
  if (wrap) [...wrap.children].forEach((b) => b.classList.toggle('on', b.dataset.color === v));
}
function drawUndoPush() {
  if (!drawSession) return;
  const c = $('#cu-draw-canvas');
  try { drawSession.undo.push(c.getContext('2d').getImageData(0, 0, c.width, c.height)); } catch (_) {}
  if (drawSession.undo.length > 8) drawSession.undo.shift();
}
async function openDoodleModal(existingData, bg = '#fbfaf7') {
  const modal = $('#cu-draw-modal'); const canvas = $('#cu-draw-canvas');
  canvas.width = 1024; canvas.height = 768;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg || '#fbfaf7'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (existingData) {
    await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => { ctx.drawImage(img, 0, 0, canvas.width, canvas.height); resolve(); };
      img.onerror = () => resolve();
      img.src = existingData;
    });
  }
  $('#cu-draw-eraser').checked = false;
  $('#cu-draw-size').value = 10;
  setDrawColor('#c8102e');
  drawSession = { undo: [], bg: bg || '#fbfaf7' };
  modal.hidden = false;
  return new Promise((resolve) => { drawSession.resolve = resolve; });
}
function closeDoodleModal(value) {
  const modal = $('#cu-draw-modal'); modal.hidden = true;
  const res = drawSession && drawSession.resolve;
  drawSession = null; drawStroke = null;
  if (res) res(value);
}
function bindDoodleEvents() {
  const canvas = $('#cu-draw-canvas'); if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const point = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * canvas.width, y: (e.clientY - r.top) / r.height * canvas.height };
  };
  const colorNow = () => $('#cu-draw-eraser').checked ? (drawSession ? drawSession.bg : '#fbfaf7') : $('#cu-draw-color').value;
  const strokeNow = () => clamp(Number($('#cu-draw-size').value) || 10, 2, 40) * (canvas.width / Math.max(1, canvas.getBoundingClientRect().width || 512)) * 0.65;
  const start = (e) => {
    if (!drawSession) return;
    e.preventDefault(); canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
    drawUndoPush();
    drawStroke = { id: e.pointerId, last: point(e) };
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = colorNow(); ctx.fillStyle = colorNow(); ctx.lineWidth = strokeNow();
    const p = drawStroke.last; ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1, ctx.lineWidth / 2), 0, Math.PI * 2); ctx.fill();
  };
  const move = (e) => {
    if (!drawSession || !drawStroke || drawStroke.id !== e.pointerId) return;
    e.preventDefault();
    const p = point(e);
    ctx.strokeStyle = colorNow(); ctx.fillStyle = colorNow(); ctx.lineWidth = strokeNow();
    ctx.beginPath(); ctx.moveTo(drawStroke.last.x, drawStroke.last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    drawStroke.last = p;
  };
  const end = (e) => {
    if (drawStroke && drawStroke.id === e.pointerId) drawStroke = null;
  };
  canvas.addEventListener('pointerdown', start);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  const sw = $('#cu-draw-swatches');
  if (sw) {
    for (const c of DRAW_SWATCHES) sw.append(h('button', { class: 'cu-swatch', type: 'button', 'data-color': c, style: `background:${c}`, onclick: () => setDrawColor(c) }));
  }
}
async function openTextModal(init) {
  const modal = $('#cu-text-modal');
  $('#cu-text-input').value = init.text || '';
  $('#cu-text-color').value = init.color || '#141414';
  $('#cu-text-bg').value = init.bg || '#fbfaf7';
  $('#cu-text-font').value = init.font === 'sans' ? 'sans' : 'serif';
  $('#cu-text-align').value = ['left', 'center', 'right'].includes(init.align) ? init.align : 'left';
  modal.hidden = false;
  return new Promise((resolve) => { textSession = { resolve }; });
}
function closeTextModal(value) {
  const modal = $('#cu-text-modal'); modal.hidden = true;
  const res = textSession && textSession.resolve;
  textSession = null;
  if (res) res(value);
}
function bindTextEvents() {
  const save = $('#cu-text-save');
  if (save) save.addEventListener('click', () => {
    const text = $('#cu-text-input').value;
    closeTextModal({ text, color: $('#cu-text-color').value, bg: $('#cu-text-bg').value, align: $('#cu-text-align').value, font: $('#cu-text-font').value });
  });
  const cancel = () => closeTextModal(null);
  ['#cu-text-cancel', '#cu-text-x'].forEach((sel) => { const el = $(sel); if (el) el.addEventListener('click', cancel); });
  $('#cu-text-modal')?.addEventListener('pointerdown', (e) => { if (e.target.id === 'cu-text-modal') cancel(); });
}
function bindDrawEvents() {
  const save = $('#cu-draw-save');
  if (save) save.addEventListener('click', () => {
    try {
      const data = $('#cu-draw-canvas').toDataURL('image/webp', 0.82);
      closeDoodleModal(data);
    } catch (_) { setStatus('图片保存失败，请重试'); }
  });
  const cancel = () => closeDoodleModal(null);
  ['#cu-draw-cancel', '#cu-draw-x'].forEach((sel) => { const el = $(sel); if (el) el.addEventListener('click', cancel); });
  $('#cu-draw-modal')?.addEventListener('pointerdown', (e) => { if (e.target.id === 'cu-draw-modal') cancel(); });
  const clear = $('#cu-draw-clear'); if (clear) clear.addEventListener('click', () => { if (!drawSession) return; drawUndoPush(); const c = $('#cu-draw-canvas'); const x = c.getContext('2d'); x.fillStyle = drawSession.bg; x.fillRect(0, 0, c.width, c.height); });
  const undo = $('#cu-draw-undo'); if (undo) undo.addEventListener('click', () => { if (!drawSession || !drawSession.undo.length) return; const c = $('#cu-draw-canvas'); c.getContext('2d').putImageData(drawSession.undo.pop(), 0, 0); });
  $('#cu-draw-color')?.addEventListener('input', (e) => { if (e.target && e.target.value) setDrawColor(e.target.value); });
  bindDoodleEvents();
  bindTextEvents();
}

/* 添加一个已完成制作的装饰对象 */
function addDecoObject(o, select = true) {
  saveUndo('加' + (DECO_LABELS[o.type] || '物件'));
  const id = o.id || uid(o.type[0] || 'd');
  const obj = { ...o, id };
  const built = makeDecoObject(obj);
  ed.group.add(built.group);
  for (const pick of built.picks) { pick.userData.pick = { type: 'deco', objectId: id }; ed.picks.push(pick); }
  const outline = addDecoOutline(built.group, obj);
  ed.layout.objects.push(obj);
  ed.decoRecs.set(id, { obj, group: built.group, picks: built.picks, outline });
  if (select) selectDeco(id);
  markDirty();
  return obj;
}
function nextDecoSpot() {
  const n = ed.decoRecs.size;
  const x = ((n % 3) - 1) * 2.3;
  const z = (Math.floor(n / 3) % 3 - 1) * 2.0;
  return { x: clamp(x, -ed.layout.lx / 2 + 1.2, ed.layout.lx / 2 - 1.2), z: clamp(z, -ed.layout.lz / 2 + 1.2, ed.layout.lz / 2 - 1.2) };
}
async function addDoodleDialog() {
  const modal = await openDoodleModal('', '#fbfaf7');
  if (!modal) return;
  const p = nextDecoSpot();
  const o = { id: uid('d'), type: 'doodle', x: p.x, z: p.z, rot: 0, w: 2.0, h: 1.5, data: modal, bg: '#fbfaf7' };
  addDecoObject(o);
  setStatus('涂鸦已挂上；拖动它移到喜欢的位置');
}
async function addTextDialog() {
  const data = await openTextModal({ text: '', color: '#141414', bg: '#fbfaf7', align: 'left', font: 'serif' });
  if (!data || !String(data.text || '').trim()) return;
  const p = nextDecoSpot();
  const o = { id: uid('t'), type: 'textbox', x: p.x, z: p.z, rot: 0, w: 2.4, h: 1.2, text: data.text.slice(0, 2000), color: data.color, bg: data.bg, align: data.align, font: data.font };
  addDecoObject(o);
  setStatus('文字框已挂上；拖动它或点「编辑文字」修改');
}
function addFloorObject(kind) {
  const p = nextDecoSpot();
  let o;
  if (kind === 'redline') { addRedline(); return; }
  if (kind === 'floorArrow') o = { id: uid('a'), type: 'floorArrow', x: p.x, z: p.z, rot: 0, len: 1.8, width: 0.9, color: '#c8102e' };
  else if (kind === 'floorRing') o = { id: uid('r'), type: 'floorRing', x: p.x, z: p.z, rot: 0, radius: 0.75, width: 0.12, color: '#1a1a1a' };
  else if (kind === 'floorRect') o = { id: uid('q'), type: 'floorRect', x: p.x, z: p.z, rot: 0, w: 3.0, d: 2.0, color: '#d9c7a5' };
  else if (kind === 'floorLight') o = { id: uid('g'), type: 'floorLight', x: p.x, z: p.z, rot: 0, len: 3.2, width: 0.12, color: '#ffd894' };
  else if (kind === 'plinth') o = { id: uid('p'), type: 'plinth', x: p.x, z: p.z, rot: 0, w: 0.8, d: 0.8, h: 0.9, color: '#f2f0ea' };
  else if (kind === 'bench') o = { id: uid('n'), type: 'bench', x: p.x, z: p.z, rot: 0, w: 2.4, d: 0.52, h: 0.45, color: '#b29a7d' };
  else return;
  addDecoObject(o);
}


function applyHallStyle(style) {
  const next = normalizeStyle(style);
  if (normalizeStyle(ed.layout.style) === next) return;
  saveUndo('换展厅风格');
  ed.layout.style = next;
  mountEditorLayout(ed.layout, { keepView: true, selection: { type: 'hallSettings' } });
  markDirty();
}
function applyHallSize(width, extra) {
  if (!ed.works || !ed.allowance) return;
  const a = ed.allowance;
  const w = clamp(width, a.minWidth, a.maxWidth);
  const auto = buildDefaultAuthorLayout(ed.works, state.data, { lz: w });
  const extraLen = clamp(extra, 0, a.extraLength);
  const wantedLen = auto.lx + extraLen;
  if (!confirm(`按 ${fmtNum(w, 1)}m 宽、最少 ${fmtNum(wantedLen, 1)}m 长重新排布？作品中你亲手摆的单元位置会重置；涂鸦、文字框、展板、线条和地面物件会保留。`)) return;
  saveUndo('调整展厅尺寸');
  const def = buildDefaultAuthorLayout(ed.works, state.data, { lz: w, minLength: wantedLen });
  const old = ed.layout;
  const keep = (old.objects || []).filter((o) => !(o.type === 'board' && (o.id === 'b0' || o.id === 'b1')));
  const usedIds = new Set(def.objects.map((o) => o.id));
  const objects = [...def.objects, ...keep.filter((o) => !usedIds.has(o.id))];
  for (const o of objects) {
    o.x = clamp(numOr(o.x, 0), -def.lx / 2 + 0.5, def.lx / 2 - 0.5);
    o.z = clamp(numOr(o.z, 0), -def.lz / 2 + 0.5, def.lz / 2 - 0.5);
  }
  ed.layout = { ...def, style: normalizeStyle(old.style), objects };
  mountEditorLayout(ed.layout, { selection: { type: 'hallSettings' } });
  markDirty();
  setStatus('尺寸已应用：作品已重新自动化排布，你的创作物件都保留着');
}

function addBoard() {
  saveUndo('加展板');
  const id = uid('b');
  const half = Math.max(2, ed.layout.lz / 2 - 3);
  const zCandidates = [0, -half, half, -half / 2, half / 2];
  let z = 0;
  for (const c of zCandidates) {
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
  saveUndo('加红线');
  const id = uid('l');
  const o = { id, type: 'redline', x: 0, z: 0, rot: 0, len: Math.min(10, Math.max(4, ed.layout.lx - 4)), wave: 0.5, seed: Math.random() * 6, color: '#c8102e', thick: 0.02, glow: 0.55 };
  ed.layout.objects.push(o);
  const mesh = makeRedlineMesh(o);
  ed.group.add(mesh);
  mesh.userData.pick = { type: 'redline', objectId: id };
  ed.picks.push(mesh);
  ed.lineRecs.set(id, { obj: o, mesh });
  selectLine(id); markDirty();
}

function serializeObject(o) {
  const out = { id: o.id, type: o.type, x: r3(o.x), z: r3(o.z), rot: r3(o.rot) };
  if (o.type === 'board') return { ...out, w: r3(o.w), h: r3(o.h) };
  if (o.type === 'redline') return { ...out, len: r3(o.len), wave: r3(o.wave), seed: r3(o.seed), color: normalizeColor(o.color, '#c8102e'), thick: r3(o.thick), glow: r3(o.glow) };
  if (o.type === 'doodle') return { ...out, w: r3(o.w), h: r3(o.h), data: o.data || '', bg: o.bg || '#fbfaf7' };
  if (o.type === 'textbox') return { ...out, w: r3(o.w), h: r3(o.h), text: o.text || '', color: o.color, bg: o.bg, align: o.align, font: o.font };
  if (o.type === 'floorArrow' || o.type === 'floorLight') return { ...out, len: r3(o.len), width: r3(o.width), color: o.color };
  if (o.type === 'floorRing') return { ...out, radius: r3(o.radius), width: r3(o.width), color: o.color };
  if (o.type === 'floorRect') return { ...out, w: r3(o.w), d: r3(o.d), color: o.color };
  if (o.type === 'plinth' || o.type === 'bench') return { ...out, w: r3(o.w), d: r3(o.d), h: r3(o.h), color: o.color };
  return out;
}
function serializeLayout() {
  const units = ed.layout.units.map((u) => ({
    id: u.id, workId: u.workId, width: r3(u.width || 4), x: r3(u.x), z: r3(u.z), rot: r3(u.rot), hostId: u.hostId || null,
    items: u.items.map((it) => ({ kind: it.kind, workId: it.workId, fileId: it.fileId, lx: r3(it.lx), ly: r3(it.ly), lz: r3(it.lz), w: r3(it.w), h: r3(it.h), rz: r3(it.rz || 0), ry: r3(it.ry || 0) })),
  }));
  return { v: 1, lx: r3(ed.layout.lx), lz: r3(ed.layout.lz), style: normalizeStyle(ed.layout.style), units, objects: ed.layout.objects.map(serializeObject) };
}

async function saveNow(force) {
  if (ed.saving) { clearTimeout(ed.saveTimer); ed.saveTimer = setTimeout(() => saveNow(force), 500); return; }
  if (!force && !ed.dirty) return;
  ed.saving = true;
  const rev = ed.rev || 0;
  const layout = serializeLayout();
  setStatus('保存中…');
  try {
    await api('hall_layouts?on_conflict=owner', {
      method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
      body: { owner: ed.user.id, layout, updated_at: new Date().toISOString() },
    });
    if ((ed.rev || 0) === rev) {
      ed.dirty = false;
      const t = new Date();
      setStatus(`已保存 · ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`);
    } else {
      // 保存期间又改了（比如撤销/继续拖动），这一版不能把 dirty 清掉
      ed.dirty = true;
      setStatus('已改动，正在保存…');
      clearTimeout(ed.saveTimer);
      ed.saveTimer = setTimeout(() => saveNow(), 500);
    }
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
  if (ed.inner) {
    const rec = ed.unitRecs.get(ed.inner.unitId);
    if (!rec) return null;
    const hits = rc.intersectObjects(rec.items.map((it) => it.mesh), false);
    return hits.length ? hits[0] : null;
  }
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
function updateFlyCamera() {
  camera.position.set(ed.fly.x, ed.fly.y, ed.fly.z);
  camera.rotation.order = 'YXZ';
  camera.rotation.set(ed.fly.pitch, ed.fly.yaw, 0);
  camera.updateMatrixWorld(true);
}
function fitPlanDistance() {
  const hx = ed.layout.lx / 2, hz = ed.layout.lz / 2;
  const corners = [];
  for (const x of [-hx, hx]) for (const z of [-hz, hz]) for (const y of [0, WALL_H]) corners.push(new THREE.Vector3(x, y, z));
  const fwd = new THREE.Vector3();
  let lo = 6, hi = 160;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    ed.orbit.dist = mid;
    updateOrbitCamera();
    camera.getWorldDirection(fwd);
    let fits = true;
    for (const c of corners) {
      const v = c.clone().sub(camera.position);
      if (v.dot(fwd) <= 0) { fits = false; break; }
      const p = c.clone().project(camera);
      if (!(Math.abs(p.x) <= 0.9 && Math.abs(p.y) <= 0.82 && p.z >= -1 && p.z <= 1)) { fits = false; break; }
    }
    if (fits) hi = mid; else lo = mid;
  }
  ed.orbit.dist = clamp(hi, 8, 160);
  updateOrbitCamera();
}
function frameRoom() {
  ed.transition = null;
  ed.viewMode = 'plan';
  ed.savedPlan = null;
  ed.orbit.yaw = PLAN_YAW;
  ed.orbit.pitch = PLAN_PITCH;
  ed.target.set(0, 1.2, 0);
  camera.updateProjectionMatrix();
  fitPlanDistance();
}
function editorModeHint() {
  const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  if (ed.inner) {
    if (ed.tool === 'move') {
      return coarse ? '内部布局 · 摆放：拖动排位 · 空白平移 · 双指缩放' : '内部布局 · 摆放：拖动画面排位 · 空白处平移 · 滚轮缩放 · Esc 返回';
    }
    return coarse ? '内部布局 · 看展：拖动平移 · 双指缩放 · 点选画面' : '内部布局 · 看展：拖动平移 · 滚轮缩放 · 点选画面 · 切到「摆放」拖动';
  }
  if (ed.viewMode === 'fly') {
    if (ed.tool === 'move') {
      return coarse ? '展厅内 · 摆放：拖动物件 · 空白看四周' : '展厅内 · 摆放：拖动物件/展板 · 空白处看四周 · WASD 移动';
    }
    return coarse ? '展厅内 · 看展：拖动看四周 · 摇杆移动' : '展厅内 · 看展：拖动看四周 · WASD 移动 · 空格升 · Shift 降 · F 俯视';
  }
  if (ed.tool === 'move') {
    return coarse ? '俯视 · 摆放：拖动作品组/展板/线条 · 双指缩放' : '俯视 · 摆放：拖动作品组/展板/线条 · 空白处平移 · 滚轮缩放';
  }
  return coarse ? '俯视 · 看展：拖动只移视角 · 双指缩放 · 点选作品' : '俯视 · 看展：拖动只移动视角 · 滚轮缩放 · 点选作品 · 切到上方「摆放」拖物';
}
function refreshModeUI() {
  const body = document.body;
  if (body) body.classList.toggle('cu-move', ed.tool === 'move');
  const viewBtn = $('#cu-tool-view'), moveBtn = $('#cu-tool-move');
  if (viewBtn) { viewBtn.classList.toggle('on', ed.tool !== 'move'); viewBtn.setAttribute('aria-pressed', ed.tool !== 'move' ? 'true' : 'false'); }
  if (moveBtn) { moveBtn.classList.toggle('on', ed.tool === 'move'); moveBtn.setAttribute('aria-pressed', ed.tool === 'move' ? 'true' : 'false'); }
}
function setTool(tool, opts = {}) {
  ed.tool = tool === 'move' ? 'move' : 'view';
  if (!opts.silent) setStatus(editorModeHint());
  refreshUI();
}
function refreshClipUI() {
  const bar = $('#cu-clipbar'), txt = $('#cu-clip-text');
  if (!bar) return;
  const has = !!ed.clipboard;
  bar.hidden = !has;
  document.body.classList.toggle('has-clip', has);
  if (has && txt) txt.textContent = `已剪切《${(ed.clipboard.title || '作品组')}》· 移到目标位置`;
}
function refreshViewUI() {
  const viewBtn = $('#cu-view');
  if (viewBtn) {
    const flying = ed.viewMode === 'fly';
    viewBtn.textContent = ed.transition ? '切换视角…' : (flying ? '俯视全场' : '走进展厅');
    viewBtn.disabled = !!ed.transition;
    viewBtn.title = flying ? '升到上方看整个展厅' : '从俯视视角飞进展厅内部';
  }
  const frameBtn = $('#cu-frame');
  if (frameBtn) frameBtn.hidden = ed.viewMode === 'fly';
  const flyUI = $('#cu-fly-ui');
  if (flyUI) flyUI.hidden = !(ed.viewMode === 'fly' && !ed.transition);
  refreshUndoUI();
}
function captureEditorView() {
  return {
    viewMode: ed.viewMode,
    target: [ed.target.x, ed.target.y, ed.target.z],
    orbit: { yaw: ed.orbit.yaw, pitch: ed.orbit.pitch, dist: ed.orbit.dist },
    fly: { ...ed.fly },
    savedPlan: ed.savedPlan ? JSON.parse(JSON.stringify(ed.savedPlan)) : null,
  };
}
function applyEditorView(view) {
  if (!view) return;
  ed.transition = null;
  ed.fieldUndo = null;
  ed.pendingUndo = null;
  cuKeys.clear();
  cuHold.up = false; cuHold.down = false;
  ed.viewMode = view.viewMode === 'fly' ? 'fly' : 'plan';
  if (view.target) ed.target.fromArray(view.target);
  if (view.orbit) Object.assign(ed.orbit, view.orbit);
  if (view.fly) Object.assign(ed.fly, view.fly);
  ed.savedPlan = view.savedPlan ? JSON.parse(JSON.stringify(view.savedPlan)) : null;
  const lx = ed.layout ? ed.layout.lx : 18, lz = ed.layout ? ed.layout.lz : 18;
  ed.target.x = clamp(ed.target.x, -lx / 2, lx / 2);
  ed.target.z = clamp(ed.target.z, -lz / 2, lz / 2);
  ed.target.y = clamp(numOr(ed.target.y, 1.2), 0.2, WALL_H);
  ed.orbit.dist = clamp(numOr(ed.orbit.dist, 30), 3, 160);
  ed.fly.x = clamp(numOr(ed.fly.x, 0), -lx / 2 + 0.28, lx / 2 - 0.28);
  ed.fly.z = clamp(numOr(ed.fly.z, 0), -lz / 2 + 0.28, lz / 2 - 0.28);
  ed.fly.y = clamp(numOr(ed.fly.y, PLAN_EYE), 0.35, WALL_H - 0.15);
  if (ed.viewMode === 'fly') updateFlyCamera(); else updateOrbitCamera();
}
function startViewTransition(fromPos, fromAim, toPos, toAim, done) {
  ed.transition = {
    t0: performance.now(), dur: 720,
    fromPos: fromPos.clone(), fromAim: fromAim.clone(),
    toPos: toPos.clone(), toAim: toAim.clone(), done,
  };
  refreshViewUI();
}
function enterFlyView() {
  if (ed.inner || ed.transition || ed.viewMode !== 'plan') return;
  updateOrbitCamera();
  const yaw = ed.orbit.yaw;
  ed.savedPlan = { target: [ed.target.x, ed.target.y, ed.target.z], orbit: { ...ed.orbit } };
  const startPos = camera.position.clone();
  const startAim = ed.target.clone();
  const ex = clamp(ed.target.x, -ed.layout.lx / 2 + 0.28, ed.layout.lx / 2 - 0.28);
  const ez = clamp(ed.target.z, -ed.layout.lz / 2 + 0.28, ed.layout.lz / 2 - 0.28);
  const endPos = new THREE.Vector3(ex, PLAN_EYE, ez);
  const endAim = endPos.clone().add(new THREE.Vector3(-Math.sin(yaw) * 6, 0, -Math.cos(yaw) * 6));
  startViewTransition(startPos, startAim, endPos, endAim, () => {
    ed.viewMode = 'fly';
    ed.fly = { x: ex, y: PLAN_EYE, z: ez, yaw, pitch: 0 };
    updateFlyCamera();
    refreshViewUI();
    setStatus(editorModeHint());
  });
}
function returnToPlanView() {
  if (ed.inner || ed.transition || ed.viewMode !== 'fly') return;
  if (!ed.savedPlan) { frameRoom(); refreshUI(); return; }
  const target = new THREE.Vector3().fromArray(ed.savedPlan.target);
  const orbit = { ...ed.savedPlan.orbit };
  target.x = clamp(target.x, -ed.layout.lx / 2, ed.layout.lx / 2);
  target.z = clamp(target.z, -ed.layout.lz / 2, ed.layout.lz / 2);
  const endPos = new THREE.Vector3(
    target.x + Math.sin(orbit.yaw) * Math.cos(orbit.pitch) * orbit.dist,
    target.y + Math.sin(orbit.pitch) * orbit.dist,
    target.z + Math.cos(orbit.yaw) * Math.cos(orbit.pitch) * orbit.dist
  );
  const startPos = camera.position.clone();
  const dir = new THREE.Vector3();
  camera.getWorldDirection(dir);
  const startAim = startPos.clone().addScaledVector(dir, 8);
  startViewTransition(startPos, startAim, endPos, target.clone(), () => {
    ed.viewMode = 'plan';
    ed.target.copy(target);
    Object.assign(ed.orbit, orbit);
    updateOrbitCamera();
    refreshViewUI();
    setStatus(editorModeHint());
  });
}
function toggleEditorView() {
  if (ed.inner || ed.transition) return;
  if (ed.viewMode === 'plan') enterFlyView(); else returnToPlanView();
}
function stepFly(dt) {
  if (ed.transition || ed.viewMode !== 'fly') return;
  const kd = (...codes) => codes.some((c) => cuKeys.has(c));
  const fwd = (kd('KeyW', 'ArrowUp') ? 1 : 0) - (kd('KeyS', 'ArrowDown') ? 1 : 0) - cuJoy.y;
  const strafe = (kd('KeyD', 'ArrowRight') ? 1 : 0) - (kd('KeyA', 'ArrowLeft') ? 1 : 0) + cuJoy.x;
  const up = (kd('Space', 'KeyE') || cuHold.up) ? 1 : 0;
  const down = (kd('ShiftLeft', 'ShiftRight', 'KeyC', 'KeyQ') || cuHold.down) ? 1 : 0;
  const fast = kd('ControlLeft', 'ControlRight');
  const len = Math.hypot(fwd, strafe);
  let ff = fwd, ss = strafe;
  if (len > 1) { ff /= len; ss /= len; }
  const hSpeed = fast ? 7.5 : 4.2, vSpeed = fast ? 5.0 : 2.9;
  const yaw = ed.fly.yaw;
  const fwdX = -Math.sin(yaw), fwdZ = -Math.cos(yaw);
  const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
  const nx = ed.fly.x + (fwdX * ff + rightX * ss) * hSpeed * dt;
  const nz = ed.fly.z + (fwdZ * ff + rightZ * ss) * hSpeed * dt;
  const ny = ed.fly.y + (up - down) * vSpeed * dt;
  const margin = 0.28;
  ed.fly.x = clamp(nx, -ed.layout.lx / 2 + margin, ed.layout.lx / 2 - margin);
  ed.fly.z = clamp(nz, -ed.layout.lz / 2 + margin, ed.layout.lz / 2 - margin);
  ed.fly.y = clamp(ny, 0.35, WALL_H - 0.15);
}
function groundHit(e) {
  const rc = rayFromEvent(e);
  const hit = new THREE.Vector3();
  if (!rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)) return null;
  return hit;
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
function startCameraDrag(e) {
  if (ed.inner) { ed.press.cam = { mode: 'inner' }; return; }
  if (ed.viewMode === 'plan') {
    const hit0 = groundHit(e);
    ed.press.cam = { mode: 'pan', tx: ed.target.x, tz: ed.target.z, gx: hit0 ? hit0.x : null, gz: hit0 ? hit0.z : null };
  } else {
    ed.press.cam = { mode: 'look' };
  }
}
function beginObjectDrag(e, p) {
  if (!p) return false;
  if (ed.inner) {
    if (p.type !== 'item') return false;
    const rec = ed.unitRecs.get(p.unitId);
    if (!rec) return true;
    selectItem(p.unitId, p.itemIdx);
    const g = dragStartItem(e, rec, p.itemIdx);
    if (g) { ed.drag = { kind: 'item', unitId: p.unitId, itemIdx: p.itemIdx, plane: g.plane, grab: g.grab }; ed.pendingUndo = captureLayoutSnapshot(); }
    return true;
  }
  if (p.type === 'item') {
    const rec = ed.unitRecs.get(p.unitId);
    if (!rec) return true;
    selectUnit(p.unitId);
    const g = dragStartGround(e, rec.unit.x, rec.unit.z);
    if (g) { ed.drag = { kind: 'unit', unitId: p.unitId, gx: g.x, gz: g.z }; ed.pendingUndo = captureLayoutSnapshot(); }
    return true;
  }
  if (p.type === 'board') {
    const rec = ed.boardRecs.get(p.objectId);
    if (!rec) return true;
    selectBoard(p.objectId);
    const g = dragStartGround(e, rec.board.x, rec.board.z);
    if (g) { ed.drag = { kind: 'board', objectId: p.objectId, gx: g.x, gz: g.z }; ed.pendingUndo = captureLayoutSnapshot(); }
    return true;
  }
  if (p.type === 'redline') {
    const rec = ed.lineRecs.get(p.objectId);
    if (!rec) return true;
    selectLine(p.objectId);
    const g = dragStartGround(e, rec.obj.x, rec.obj.z);
    if (g) { ed.drag = { kind: 'redline', objectId: p.objectId, gx: g.x, gz: g.z }; ed.pendingUndo = captureLayoutSnapshot(); }
    return true;
  }
  if (p.type === 'deco') {
    const rec = ed.decoRecs.get(p.objectId);
    if (!rec) return true;
    selectDeco(p.objectId);
    const g = dragStartGround(e, rec.obj.x, rec.obj.z);
    if (g) { ed.drag = { kind: 'deco', objectId: p.objectId, gx: g.x, gz: g.z }; ed.pendingUndo = captureLayoutSnapshot(); }
    return true;
  }
  return false;
}
function panInnerByPixels(dx, dy) {
  if (!ed.inner) return;
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const perPx = (2 * ed.orbit.dist * Math.tan(fov / 2)) / Math.max(1, window.innerHeight);
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  ed.target.addScaledVector(right, -dx * perPx);
  ed.target.addScaledVector(up, dy * perPx);
  updateOrbitCamera();
}

function onCurateDown(e) {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (ed.transition) return;
  const ae = document.activeElement;
  if (ae && ae !== document.body && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) ae.blur();
  ed.fieldUndo = null;
  ed.pendingUndo = null;
  canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
  ed.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ed.pointers.size === 2) {
    const [a, b] = [...ed.pointers.values()];
    ed.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    ed.press = null;
    ed.drag = null;
    ed.pendingUndo = null;
    return;
  }
  if (ed.pointers.size > 2) return;
  const hit = pickEditor(e);
  const pick = hit && hit.object && hit.object.userData ? hit.object.userData.pick : null;
  ed.press = {
    id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, hit, pick,
    tool: ed.tool, inner: !!ed.inner, cam: null,
  };
  // 摆放模式：按在物件上才拖动物件；看展模式：按在任何地方都是移视角
  if (ed.tool === 'move' && pick) {
    if (beginObjectDrag(e, pick)) return;
  }
  startCameraDrag(e);
}
function onCurateMove(e) {
  if (!ed.pointers.has(e.pointerId)) return;
  if (ed.transition) return;
  ed.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ed.pointers.size === 2 && ed.pinch) {
    const [a, b] = [...ed.pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (ed.inner) {
      if (ed.pinch.dist > 0) ed.orbit.dist = clamp(ed.orbit.dist * ed.pinch.dist / Math.max(1, dist), 1.2, 80);
      const dx = mid.x - ed.pinch.mid.x, dy = mid.y - ed.pinch.mid.y;
      if (dx || dy) panInnerByPixels(dx, dy);
      updateOrbitCamera();
    } else if (ed.viewMode === 'plan') {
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
        updateOrbitCamera();
      }
    }
    ed.pinch.dist = dist; ed.pinch.mid = mid;
    return;
  }
  if (ed.press && ed.press.id === e.pointerId) {
    if (!ed.press.moved && Math.hypot(e.clientX - ed.press.x, e.clientY - ed.press.y) > 5) ed.press.moved = true;
    if (!ed.press.moved) return;
  }
  if (ed.drag) {
    if (ed.pendingUndo) {
      const snap = ed.pendingUndo; ed.pendingUndo = null;
      pushUndoSnapshot(snap, ed.drag.kind === 'item' ? '移动作品元素' : '移动');
    }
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
    } else if (ed.drag.kind === 'deco') {
      const rec = ed.decoRecs.get(ed.drag.objectId); if (!rec) return;
      const hit = new THREE.Vector3();
      if (!rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)) return;
      rec.obj.x = clamp(hit.x + ed.drag.gx, -ed.layout.lx / 2 + 0.3, ed.layout.lx / 2 - 0.3);
      rec.obj.z = clamp(hit.z + ed.drag.gz, -ed.layout.lz / 2 + 0.3, ed.layout.lz / 2 - 0.3);
      syncDecoRec(rec);
    }
    return;
  }
  if (ed.press && ed.press.cam && ed.press.moved) {
    if (ed.press.cam.mode === 'inner' && ed.inner) {
      const dx = e.clientX - ed.press.x, dy = e.clientY - ed.press.y;
      panInnerByPixels(dx, dy);
      ed.press.x = e.clientX; ed.press.y = e.clientY;
    } else if (ed.press.cam.mode === 'pan' && ed.viewMode === 'plan') {
      const hit = groundHit(e);
      if (hit && ed.press.cam.gx != null) {
        ed.target.x = clamp(ed.press.cam.tx + (ed.press.cam.gx - hit.x), -ed.layout.lx / 2, ed.layout.lx / 2);
        ed.target.z = clamp(ed.press.cam.tz + (ed.press.cam.gz - hit.z), -ed.layout.lz / 2, ed.layout.lz / 2);
        updateOrbitCamera();
      }
    } else if (ed.press.cam.mode === 'look' && ed.viewMode === 'fly') {
      const dx = e.clientX - ed.press.x, dy = e.clientY - ed.press.y;
      ed.fly.yaw -= dx * 0.0032;
      ed.fly.pitch = clamp(ed.fly.pitch - dy * 0.0028, -1.25, 1.25);
      updateFlyCamera();
      ed.press.x = e.clientX; ed.press.y = e.clientY;
    }
  }
}
function onCurateUp(e) {
  const press = ed.press;
  const p = press && press.id === e.pointerId ? press : null;
  ed.pointers.delete(e.pointerId);
  if (ed.pointers.size < 2) ed.pinch = null;
  if (p) {
    if (!p.moved) {
      if (p.tool === 'view' && p.pick) selectByPick(p.pick);
      else if (!p.pick) clearSelection();
      // 摆放模式下按在物件上时，按下那一刻已经选中了它
    } else if (ed.drag && (p.tool === 'move' || p.inner)) {
      markDirty();
      buildInspector();
    }
    ed.press = null;
  }
  ed.drag = null;
  ed.pendingUndo = null;
}
function onCurateWheel(e) {
  e.preventDefault();
  if (ed.transition) return;
  if (ed.inner) {
    ed.orbit.dist = clamp(ed.orbit.dist * (1 + e.deltaY * 0.0012), 1.2, 80);
    return;
  }
  if (ed.viewMode !== 'plan') return;
  ed.orbit.dist = clamp(ed.orbit.dist * (1 + e.deltaY * 0.0012), 3, 160);
}

function animateCurate(now) {
  requestAnimationFrame(animateCurate);
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  if (ed.transition) {
    const tr = ed.transition;
    const k = clamp((now - tr.t0) / tr.dur, 0, 1);
    const e = k * k * (3 - 2 * k);
    camera.position.lerpVectors(tr.fromPos, tr.toPos, e);
    const aim = tr.fromAim.clone().lerp(tr.toAim, e);
    camera.lookAt(aim);
    camera.updateMatrixWorld(true);
    if (k >= 1) {
      const done = tr.done;
      ed.transition = null;
      if (done) done();
    }
  } else if (ed.viewMode === 'fly') {
    stepFly(dt);
    updateFlyCamera();
  } else {
    updateOrbitCamera();
  }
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

function mountEditorLayout(layout, opts = {}) {
  const view = opts.keepView ? (opts.keepView === true ? captureEditorView() : opts.keepView) : null;
  ed.transition = null;
  ed.fieldUndo = null;
  ed.pendingUndo = null;
  cuKeys.clear();
  cuHold.up = false; cuHold.down = false;
  disposeSceneContents();
  state.built = false;
  const room = { cx: 0, cz: 0, lx: layout.lx, lz: layout.lz, rot: 0, style: normalizeStyle(layout.style), doors: [{ side: 'e', a: -1.5, b: 1.5 }], wallSides: ['n', 's', 'w', 'e'] };
  const b = roomBounds(room);
  const mats = getHallStyleMats(room.style);
  addFloorOnly(b.x0, b.x1, b.z0, b.z1, mats);
  for (const side of room.wallSides) addRoomSide(b, side, room.doors, 0.22, WALL_H, mats);
  ed.layout = layout;
  ed.room = room;
  ed.selection = null;
  createEditorRecs(layout);
  if (view) applyEditorView(view); else frameRoom();
  const wantSel = opts.selection !== undefined ? opts.selection : null;
  ed.selection = wantSel && selectionExists(wantSel) ? wantSel : null;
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
    const rawWorks = state.data.authorWorks[USER.id] || state.data.works.filter((w) => w.owner === USER.id);
    const works = orderedAuthorWorks(USER.id, rawWorks, state.data);
    if (!works.length) { failCurate('你还没有发布过作品，发布之后再回来策展吧。'); return; }
    const allowance = authorHallAllowance(works, state.data);
    ed.allowance = allowance;
    ed.works = works;
    if (!allowance.eligible) {
      failCurate(`你的作品附件还不够多：当前图片 ${allowance.images} 张 + 文字 ${allowance.textUnits} 单位 = ${allowance.score}，达到 ${HALL_ATTACH_MIN} 后会有自己的展厅，就能自主策展。`);
      return;
    }
    const rows = await api(`hall_layouts?select=owner,layout&owner=eq.${encodeURIComponent(USER.id)}&limit=1`).catch(() => []);
    const saved = rows && rows[0] ? rows[0].layout : null;
    const layout = saved && saved.v === 1 && Array.isArray(saved.units)
      ? resolveSavedLayout(saved, works, state.data, allowance)
      : buildDefaultAuthorLayout(works, state.data);
    // 编辑器里始终是“门在 +x”的本地坐标系
    ed.on = true;
    mountEditorLayout(layout);
    loading.hidden = true;
    const ui = $('#curate-ui'); ui.hidden = false;
    const title = $('#cu-title');
    const prof = state.data.profById[USER.id];
    title.textContent = `${(prof && prof.nickname) || USER.nickname || '我'} 的展厅 · 自主策展`;
    setStatus(editorModeHint());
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
  if (!OFFLINE) setInterval(async () => {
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
  $('#cu-inner-done')?.addEventListener('click', () => exitInnerMode());
  $('#cu-paste')?.addEventListener('click', pasteUnit);
  $('#cu-clip-cancel')?.addEventListener('click', cancelClipboard);
  $('#cu-clip-restore')?.addEventListener('click', restoreClipboardUnit);
  $('#cu-tool-view')?.addEventListener('click', () => setTool('view'));
  $('#cu-tool-move')?.addEventListener('click', () => setTool('move'));
  $('#cu-undo')?.addEventListener('click', undoStep);
  $('#cu-redo')?.addEventListener('click', redoStep);
  $('#cu-view')?.addEventListener('click', toggleEditorView);
  $('#cu-add-board').addEventListener('click', addBoard);
  $('#cu-add-line').addEventListener('click', addRedline);
  $('#cu-add-doodle')?.addEventListener('click', addDoodleDialog);
  $('#cu-add-textbox')?.addEventListener('click', addTextDialog);
  $('#cu-add-floor')?.addEventListener('click', () => setSelection({ type: 'addfloor' }));
  $('#cu-settings')?.addEventListener('click', () => setSelection({ type: 'hallSettings' }));
  bindDrawEvents();
  $('#cu-frame').addEventListener('click', () => { if (ed.viewMode === 'fly') { returnToPlanView(); } else { frameRoom(); refreshUI(); setStatus(editorModeHint()); } });
  $('#cu-back').addEventListener('click', async (e) => {
    e.preventDefault();
    if (ed.inner) { exitInnerMode(); return; }
    if (ed.dirty) await saveNow(true);
    location.href = '../#/me';
  });
  $('#cu-reset').addEventListener('click', async () => {
    if (!confirm('恢复默认布局？你自己摆放的位置、涂鸦、文字框、展板、线条和地面物件都会被清掉。')) return;
    saveUndo('恢复默认布局');
    ed.layout = buildDefaultAuthorLayout(orderedAuthorWorks(USER.id, state.data.authorWorks[USER.id] || state.data.works.filter((w) => w.owner === USER.id), state.data), state.data);
    try {
      await api(`hall_layouts?owner=eq.${encodeURIComponent(USER.id)}`, { method: 'DELETE', prefer: 'return=minimal' });
    } catch (_) { /* 忽略 */ }
    ed.dirty = false;
    mountEditorLayout(ed.layout);
    setStatus('已恢复默认布局，点击撤销可找回之前的布置');
  });
  canvas.addEventListener('pointerdown', onCurateDown);
  canvas.addEventListener('pointermove', onCurateMove);
  canvas.addEventListener('pointerup', onCurateUp);
  canvas.addEventListener('pointercancel', (e) => { ed.pointers.delete(e.pointerId); ed.press = null; ed.drag = null; ed.pinch = null; ed.pendingUndo = null; });
  canvas.addEventListener('wheel', onCurateWheel, { passive: false });
  document.addEventListener('visibilitychange', () => { if (document.hidden && ed.dirty) saveNow(); });
  window.addEventListener('beforeunload', (e) => { if (ed.dirty) { e.preventDefault(); e.returnValue = ''; } });

  // 手机飞行摇杆
  const flyJoy = $('#cu-fly-joy'), flyKnob = $('#cu-fly-knob');
  function setCuJoy(e) {
    if (!flyJoy) return;
    const rect = flyJoy.getBoundingClientRect();
    let dx = e.clientX - (rect.left + rect.width / 2);
    let dy = e.clientY - (rect.top + rect.height / 2);
    const max = rect.width * 0.36;
    const d = Math.hypot(dx, dy) || 1;
    dx = (dx / d) * Math.min(d, max); dy = (dy / d) * Math.min(d, max);
    cuJoy.x = dx / max; cuJoy.y = dy / max;
    if (flyKnob) flyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
  }
  const endCuJoy = () => {
    cuJoy.active = false; cuJoy.id = null; cuJoy.x = 0; cuJoy.y = 0;
    if (flyKnob) flyKnob.style.transform = '';
  };
  if (flyJoy) {
    flyJoy.addEventListener('pointerdown', (e) => {
      if (ed.viewMode !== 'fly' || ed.transition) return;
      cuJoy.active = true; cuJoy.id = e.pointerId;
      flyJoy.setPointerCapture && flyJoy.setPointerCapture(e.pointerId);
      setCuJoy(e); e.preventDefault();
    });
    flyJoy.addEventListener('pointermove', (e) => { if (cuJoy.active && e.pointerId === cuJoy.id) { setCuJoy(e); e.preventDefault(); } });
    flyJoy.addEventListener('pointerup', (e) => { if (e.pointerId === cuJoy.id) endCuJoy(); });
    flyJoy.addEventListener('pointercancel', (e) => { if (e.pointerId === cuJoy.id) endCuJoy(); });
  }
  const holdBtn = (sel, key) => {
    const el = $(sel); if (!el) return;
    const end = (e) => { cuHold[key] = false; if (e && e.pointerId != null && el.hasPointerCapture && el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId); };
    el.addEventListener('pointerdown', (e) => { if (ed.viewMode !== 'fly' || ed.transition) return; cuHold[key] = true; el.setPointerCapture && el.setPointerCapture(e.pointerId); e.preventDefault(); });
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', () => { cuHold[key] = false; });
  };
  holdBtn('#cu-fly-up', 'up');
  holdBtn('#cu-fly-down', 'down');

  // 键盘：飞行移动、F 切换俯视、撤销/重做
  const typing = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  const modalOpen = () => [...document.querySelectorAll('.cu-modal')].some((m) => !m.hidden);
  const moveKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'KeyE', 'KeyC', 'KeyQ']);
  window.addEventListener('keydown', (e) => {
    if (!ed.on || typing(e.target)) return;
    if (modalOpen()) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) redoStep(); else undoStep(); return; }
    if (mod && e.code === 'KeyY') { e.preventDefault(); redoStep(); return; }
    if (mod || e.altKey) return;
    if (e.code === 'KeyH') { e.preventDefault(); setTool('view'); return; }
    if (e.code === 'KeyV') { e.preventDefault(); setTool('move'); return; }
    if (e.code === 'Escape') { if (ed.inner) { e.preventDefault(); exitInnerMode(); } return; }
    if (e.code === 'KeyF') { if (!e.repeat) { e.preventDefault(); if (!ed.inner) toggleEditorView(); } return; }
    if (ed.viewMode === 'fly' && moveKeys.has(e.code)) {
      if (e.code === 'Space') e.preventDefault();
      cuKeys.add(e.code);
    }
  });
  window.addEventListener('keyup', (e) => { cuKeys.delete(e.code); });
  window.addEventListener('blur', () => { cuKeys.clear(); cuHold.up = false; cuHold.down = false; endCuJoy(); cuJoy.active = false; });
}
bindCurateUI();

/* 调试与测试用的小把手（不影响正常使用） */
window.__hall = { state, player, camera, renderer, scene, teleportTo, teleportToWork, teleportToRoom, openWorkViewer, openViewer, ed, canvas, selectUnit, selectItem, enterInnerMode, exitInnerMode, cutUnit, pasteUnit, restoreClipboardUnit, scaleUnitGroup, refreshUI, setTool, captureLayoutSnapshot };

start().catch((e) => {
  if (CURATE) { failCurate('展厅加载失败：' + (e && e.message || e)); return; }
  const el = $('#boot-error'); el.hidden = false;
  el.textContent = '展厅加载失败：' + (e && e.message || e);
});
