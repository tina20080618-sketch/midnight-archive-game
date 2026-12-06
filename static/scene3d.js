// scene3d.js —— 3D 畫面（依學習單的鏡頭與動畫規格）。只負責畫面，遊戲規則仍在後端。
// 白天的太難大學校園 → 舊圖書館 → 空蕩蕩的手稿展示櫃 → 嫌疑人介紹 → 桌上翻牌 → 保存箱 → 指認 → 結局。
// 全部用程式產生模型與材質（不用外部模型檔、不用付費 API）。
import * as THREE from "./vendor/three.module.min.js";

const V3 = THREE.Vector3;
const FORCE_FLAT = /[?&]flat=1/.test(location.search);
const IS_MOBILE = matchMedia("(pointer: coarse)").matches || Math.min(screen.width, screen.height) < 700;
const FONT = '"Noto Sans TC","Noto Sans CJK TC","PingFang TC","Microsoft JhengHei",sans-serif';

function ready(api) {
  window.Scene3D = api;
  document.dispatchEvent(new Event("scene3d-ready"));
}
function webglOK() {
  try {
    const c = document.createElement("canvas");
    return !!(window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl")));
  } catch (e) {
    return false;
  }
}
if (FORCE_FLAT) ready({ active: false, reason: "flat" });
else if (!webglOK()) ready({ active: false, reason: "nowebgl" });
else {
  try {
    ready(build());
  } catch (e) {
    console.warn("3D 初始化失敗，改用平面版：", e);
    ready({ active: false, reason: "error" });
  }
}

function build() {
  // ================= 基本設定 =================
  const container = document.getElementById("scene3d");
  const renderer = new THREE.WebGLRenderer({ antialias: !IS_MOBILE, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, IS_MOBILE ? 1.5 : 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = !IS_MOBILE;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const SKY = new THREE.Color(0x9fd0f5);
  scene.background = SKY;
  scene.fog = new THREE.Fog(0xcfe6f7, 90, 300);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.2, 500);

  // ================= 補間動畫 =================
  const tweens = [];
  let clockT = 0;
  const easeInOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
  const easeOut = (k) => 1 - Math.pow(1 - k, 3);
  const smooth = (k) => k * k * (3 - 2 * k);
  function tween(dur, fn, ease = easeInOut, token = null) {
    return new Promise((resolve) => {
      tweens.push({ t0: clockT, dur: Math.max(0.001, dur), fn, ease, resolve, token });
    });
  }
  function updateTweens() {
    for (let i = tweens.length - 1; i >= 0; i--) {
      const tw = tweens[i];
      const cancelled = tw.token && tw.token.cancel;
      const k = cancelled ? 1 : Math.min(1, (clockT - tw.t0) / tw.dur);
      if (!cancelled) tw.fn(tw.ease(k));
      if (k >= 1) {
        tweens.splice(i, 1);
        tw.resolve();
      }
    }
  }
  const wait = (s, token) => tween(s, () => {}, (k) => k, token);

  // ================= 程式產生的貼圖 =================
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  function canvasTex(w, h, draw, repeat, sharp) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    draw(g, w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = maxAniso;
    t.magFilter = THREE.LinearFilter;
    if (sharp) {          // 文字貼圖：關掉 mipmap，避免斜看或縮小時字被糊掉
      t.minFilter = THREE.LinearFilter;
      t.generateMipmaps = false;
    }
    if (repeat) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeat[0], repeat[1]);
    }
    return t;
  }
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  function woodTex(base, grain, repeat, planks = false) {
    return canvasTex(512, 512, (g, w, h) => {
      g.fillStyle = base;
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 110; i++) {
        g.strokeStyle = `rgba(${grain},${rnd(0.05, 0.2)})`;
        g.lineWidth = rnd(1, 3.5);
        g.beginPath();
        const y = Math.random() * h;
        g.moveTo(0, y);
        for (let x = 0; x <= w; x += 32) g.lineTo(x, y + Math.sin(x / 70 + i) * 5 + rnd(-1.5, 1.5));
        g.stroke();
      }
      if (planks) {
        g.strokeStyle = "rgba(10,5,2,.45)";
        g.lineWidth = 4;
        for (let y = 0; y <= h; y += 64) {
          g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
          const off = (y / 64) % 2 ? 180 : 380;
          g.beginPath(); g.moveTo(off, y); g.lineTo(off, y + 64); g.stroke();
        }
      }
    }, repeat);
  }
  function noiseTex(base, speck, n, repeat, size = 256) {
    return canvasTex(size, size, (g, w, h) => {
      g.fillStyle = base;
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < n; i++) {
        g.fillStyle = speck(i);
        g.fillRect(Math.random() * w, Math.random() * h, rnd(1, 3), rnd(1, 3));
      }
    }, repeat);
  }
  function metalTex() {
    return canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#c3c8cf";
      g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 2) {   // 拉絲金屬
        g.fillStyle = `rgba(255,255,255,${rnd(0, 0.08)})`;
        g.fillRect(0, y, w, 1);
      }
      for (let i = 0; i < 6; i++) {
        const x = Math.random() * w, y = Math.random() * h, r = rnd(4, 12);
        const grd = g.createRadialGradient(x, y, 0, x, y, r);
        grd.addColorStop(0, "rgba(120,80,40,.25)");
        grd.addColorStop(1, "rgba(120,80,40,0)");
        g.fillStyle = grd;
        g.fillRect(x - r, y - r, r * 2, r * 2);
      }
    });
  }
  function plasterTex() {   // 舊圖書館的米色牆（下半部木牆裙）
    return canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#e9dcc0";
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 1400; i++) {
        g.fillStyle = `rgba(120,90,50,${rnd(0.02, 0.07)})`;
        g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
      }
      g.fillStyle = "#7a5233";
      g.fillRect(0, h * 0.78, w, h * 0.22);
      g.fillStyle = "#5c3b22";
      g.fillRect(0, h * 0.77, w, 6);
      for (let x = 0; x < w; x += 64) g.fillRect(x, h * 0.78, 3, h * 0.22);
    }, [6, 1]);
  }
  function brickTex(repeat) {
    return canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#d8cbb4";
      g.fillRect(0, 0, w, h);
      const bh = 16, bw = 48;
      for (let r = 0; r < h / bh; r++) {
        for (let c = -1; c < w / bw + 1; c++) {
          const x = c * bw + (r % 2 ? bw / 2 : 0);
          const v = rnd(-14, 14);
          g.fillStyle = `rgb(${160 + v | 0},${74 + v * 0.5 | 0},${52 + v * 0.3 | 0})`;
          g.fillRect(x + 1.5, r * bh + 1.5, bw - 3, bh - 3);
        }
      }
    }, repeat);
  }
  function windowsTex(cols, rows, wallCol) {
    return canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = wallCol;
      g.fillRect(0, 0, w, h);
      const cw = w / cols, rh = h / rows;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        g.fillStyle = Math.random() < 0.3 ? "#cfe8ff" : "#7fa6c8";
        g.fillRect(c * cw + cw * 0.22, r * rh + rh * 0.2, cw * 0.56, rh * 0.55);
      }
    });
  }
  function wrapLines(g, text, maxW) {
    const lines = [];
    let line = "";
    const noStart = "，。、：；！？」）》…";
    for (const ch of text) {
      const t = line + ch;
      if (g.measureText(t).width > maxW && line && !noStart.includes(ch)) {
        lines.push(line);
        line = ch;
      } else line = t;
    }
    if (line) lines.push(line);
    return lines;
  }
  function paperBg(g, w, h, tint = 1) {
    const grd = g.createRadialGradient(w * 0.3, h * 0.25, 10, w * 0.5, h * 0.5, w * 0.75);
    grd.addColorStop(0, `rgb(${248 * tint | 0},${238 * tint | 0},${212 * tint | 0})`);
    grd.addColorStop(1, `rgb(${222 * tint | 0},${200 * tint | 0},${152 * tint | 0})`);
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(120,90,40,.08)";
    g.lineWidth = Math.max(1, w / 512);
    const step = Math.max(8, h / 45);
    for (let y = step; y < h; y += step) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    g.strokeStyle = "rgba(150,115,60,.85)";
    g.lineWidth = Math.max(6, w / 85);
    const b = Math.max(3, w / 170);
    g.strokeRect(b, b, w - b * 2, h - b * 2);
  }
  function textBlock(g, text, w, h, maxSize, minSize, color, y0 = 0) {
    g.fillStyle = color;
    g.textAlign = "center";
    g.textBaseline = "middle";
    const pad = Math.round(w * 0.1);
    let size = maxSize, lines = [];
    for (; size >= minSize; size -= 2) {
      g.font = `bold ${size}px ${FONT}`;
      lines = wrapLines(g, text, w - pad * 2);
      if (lines.length * size * 1.28 <= h - y0 - pad) break;
    }
    const lh = size * 1.28;
    const yc = y0 + (h - y0) / 2 - ((lines.length - 1) * lh) / 2;
    lines.forEach((ln, i) => g.fillText(ln, w / 2, yc + i * lh));
  }

  const backTexCache = {};
  function backTex(num) {
    if (backTexCache[num]) return backTexCache[num];
    return (backTexCache[num] = canvasTex(1024, 720, (g, w, h) => {
      const grd = g.createLinearGradient(0, 0, w, h);
      grd.addColorStop(0, "#2c4a7a");
      grd.addColorStop(1, "#142544");
      g.fillStyle = grd;
      g.fillRect(0, 0, w, h);
      g.strokeStyle = "rgba(255,255,255,.06)";
      for (let i = -h; i < w; i += 36) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + h, h); g.stroke(); }
      g.strokeStyle = "#c99a48";
      g.lineWidth = 24;
      g.strokeRect(24, 24, w - 48, h - 48);
      g.beginPath();
      g.arc(w / 2, h / 2 + 16, 192, 0, Math.PI * 2);
      g.strokeStyle = "rgba(255,214,140,.8)";
      g.lineWidth = 16;
      g.stroke();
      g.fillStyle = "#ffdc96";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `bold 208px ${FONT}`;
      g.fillText(String(num), w / 2, h / 2 + 8);
      g.font = `bold 80px ${FONT}`;
      g.fillText("檔案室", w / 2, h - 96);
    }, null, true));
  }
  const frontTexCache = {};
  function frontTex(text, num) {
    const key = num + "|" + text;
    if (frontTexCache[key]) return frontTexCache[key];
    return (frontTexCache[key] = canvasTex(1536, 1074, (g, w, h) => {
      paperBg(g, w, h);
      textBlock(g, text, w, h, 252, 96, "#2a1c0e", 120);
      g.font = `bold 78px ${FONT}`;
      g.fillStyle = "rgba(110,70,20,.95)";
      g.textAlign = "left";
      g.textBaseline = "alphabetic";
      g.fillText("No." + num, 54, 90);
    }, null, true));
  }
  const matchedTexCache = {};
  function matchedTex(name) {
    if (matchedTexCache[name]) return matchedTexCache[name];
    return (matchedTexCache[name] = canvasTex(1024, 716, (g, w, h) => {
      paperBg(g, w, h, 0.85);
      g.save();
      g.translate(w / 2, h / 2);
      g.rotate(-0.12);
      g.strokeStyle = "rgba(170,40,30,.9)";
      g.lineWidth = 16;
      g.strokeRect(-340, -140, 680, 280);
      g.fillStyle = "rgba(170,40,30,.95)";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `bold 116px ${FONT}`;
      g.fillText("已配對", 0, -36);
      g.font = `bold 72px ${FONT}`;
      g.fillText("（" + name + "）", 0, 76);
      g.restore();
    }, null, true));
  }
  function chalkTex() {
    return canvasTex(1024, 600, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.fillStyle = "#f6f7f1";
      g.strokeStyle = "#f6f7f1";
      g.textAlign = "center";
      g.textBaseline = "middle";
      const S = w / 512;
      for (let i = 0; i < 4; i++) {
        g.save();
        g.translate(rnd(-1.5, 1.5) * S, rnd(-1.5, 1.5) * S);
        g.globalAlpha = 0.35;
        g.font = `bold ${84 * S}px ${FONT}`;
        g.fillText("↙", 130 * S, 56 * S);
        g.fillText("↖", 256 * S, 56 * S);
        g.fillText("⬇", 382 * S, 56 * S);
        g.font = `bold ${76 * S}px "Courier New", monospace`;
        g.fillStyle = "#f6f7f1";
        g.fillText("6847", 220 * S, 155 * S);
        g.fillText("3014", 220 * S, 250 * S);
        g.fillStyle = "#ff8f84";
        g.fillText("✗", 420 * S, 155 * S);
        g.fillText("✗", 420 * S, 250 * S);
        g.lineWidth = 7 * S;
        g.beginPath();
        g.arc(128 * S, 250 * S, 40 * S, 0, Math.PI * 2);
        g.stroke();
        g.restore();
      }
    });
  }
  function labelTex(text, bg = "rgba(255,248,230,.95)", fg = "#5a3412") {
    return canvasTex(1024, 288, (g, w, h) => {
      g.fillStyle = bg;
      g.beginPath();
      g.roundRect(16, 24, w - 32, h - 48, 72);
      g.fill();
      g.strokeStyle = "#c99a48";
      g.lineWidth = 12;
      g.stroke();
      g.fillStyle = fg;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `bold 136px ${FONT}`;
      g.fillText(text, w / 2, h / 2 + 4);
    }, null, true);
  }
  function dotTex() {
    return canvasTex(64, 64, (g, w, h) => {
      const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grd.addColorStop(0, "rgba(255,255,255,1)");
      grd.addColorStop(0.4, "rgba(255,255,255,.5)");
      grd.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = grd;
      g.fillRect(0, 0, w, h);
    });
  }
  function signTex(text, bg, fg, w = 512, h = 128, size = 72) {
    const sc = 2;
    return canvasTex(w * sc, h * sc, (g, cw, ch) => {
      g.fillStyle = bg;
      g.fillRect(0, 0, cw, ch);
      g.strokeStyle = "rgba(255,255,255,.7)";
      g.lineWidth = 12;
      g.strokeRect(12, 12, cw - 24, ch - 24);
      g.fillStyle = fg;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `bold ${size * sc}px ${FONT}`;
      g.fillText(text, cw / 2, ch / 2 + 6);
    }, null, true);
  }
  function stripeTex(a, b) {
    return canvasTex(128, 32, (g, w, h) => {
      for (let x = 0; x < w; x += 16) { g.fillStyle = (x / 16) % 2 ? a : b; g.fillRect(x, 0, 16, h); }
    });
  }

  // ================= 材質 =================
  const std = (color, rough = 0.7, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, ...extra });
  const M = {
    floor: new THREE.MeshStandardMaterial({ map: woodTex("#8a5a34", "40,20,8", [3, 3], true), roughness: 0.75 }),
    wall: new THREE.MeshStandardMaterial({ map: plasterTex(), roughness: 0.95 }),
    ceiling: std(0xe8dcc4, 1),
    darkWood: new THREE.MeshStandardMaterial({ map: woodTex("#5a3820", "20,10,4", [1, 1]), roughness: 0.75 }),
    tableWood: new THREE.MeshStandardMaterial({ map: woodTex("#8a5a32", "40,18,6", [2, 1.5]), roughness: 0.6 }),
    cabinet: std(0x6f8a74, 0.6, { metalness: 0.25 }),
    brass: std(0xd4ab55, 0.35, { metalness: 0.85 }),
    safe: new THREE.MeshStandardMaterial({ map: metalTex(), color: 0xd0d6de, roughness: 0.32, metalness: 0.55 }),
    black: std(0x1c1d22, 0.5),
    brick: new THREE.MeshStandardMaterial({ map: brickTex([6, 2]), roughness: 0.9 }),
    stone: std(0xe9e1d0, 0.85),
    roof: std(0x4f6b5a, 0.7),
    grass: new THREE.MeshStandardMaterial({ map: noiseTex("#79b35a", () => `rgba(${pick([40, 60, 140])},${pick([110, 150, 190])},40,.35)`, 2500, [60, 60]), roughness: 1 }),
    paving: new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, (g, w, h) => {
      g.fillStyle = "#cdbfa8"; g.fillRect(0, 0, w, h);
      g.strokeStyle = "#a99a82"; g.lineWidth = 3;
      for (let i = 0; i <= w; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, h); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(w, i); g.stroke(); }
    }, [10, 14]), roughness: 0.95 }),
    track: std(0xb5523b, 0.95),
    white: std(0xf4f4f0, 0.8),
  };

  // ================= 舊圖書館（室內 16×14×5，門在 +z 面中央） =================
  const ROOM = { w: 16, d: 14, h: 5 };
  const RX = ROOM.w / 2, FZ = ROOM.d / 2;
  const DOOR = { x0: -1.2, x1: 1.2, h: 3.3 };
  const WIN = { z0: -2.6, z1: 0.4, y0: 1.5, y1: 3.7 };
  const library = new THREE.Group();
  scene.add(library);

  function box(w, h, d, mat, x, y, z, parent = library) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }
  function plane(w, h, mat, x, y, z, ry, parent = library) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    parent.add(m);
    return m;
  }
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.w, ROOM.d), M.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.01;
  floor.receiveShadow = true;
  library.add(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.w, ROOM.d), M.ceiling);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = ROOM.h;
  library.add(ceil);
  const beams = new THREE.Group();   // 天花板木樑（鏡頭在天花板上方俯視牌桌時會先隱藏）
  library.add(beams);
  for (let i = -2; i <= 2; i++) box(ROOM.w, 0.22, 0.3, M.darkWood, 0, ROOM.h - 0.11, i * 2.8, beams);

  plane(ROOM.w, ROOM.h, M.wall, 0, ROOM.h / 2, -FZ, 0);                     // 後牆
  plane(ROOM.d, ROOM.h, M.wall, -RX, ROOM.h / 2, 0, Math.PI / 2);           // 左牆
  // 前牆（中間有門）
  plane(RX + DOOR.x0, ROOM.h, M.wall, (-RX + DOOR.x0) / 2, ROOM.h / 2, FZ, Math.PI);
  plane(RX - DOOR.x1, ROOM.h, M.wall, (RX + DOOR.x1) / 2, ROOM.h / 2, FZ, Math.PI);
  plane(DOOR.x1 - DOOR.x0, ROOM.h - DOOR.h, M.wall, 0, (ROOM.h + DOOR.h) / 2, FZ, Math.PI);
  // 右牆（有窗）
  function rwall(z0, z1, y0, y1) { plane(z1 - z0, y1 - y0, M.wall, RX, (y0 + y1) / 2, (z0 + z1) / 2, -Math.PI / 2); }
  rwall(-FZ, WIN.z0, 0, ROOM.h);
  rwall(WIN.z1, FZ, 0, ROOM.h);
  rwall(WIN.z0, WIN.z1, 0, WIN.y0);
  rwall(WIN.z0, WIN.z1, WIN.y1, ROOM.h);
  const winCx = (WIN.z0 + WIN.z1) / 2, winCy = (WIN.y0 + WIN.y1) / 2;
  const winW = WIN.z1 - WIN.z0, winH = WIN.y1 - WIN.y0;
  box(0.2, 0.14, winW + 0.3, M.darkWood, RX - 0.05, WIN.y0, winCx);
  box(0.2, 0.14, winW + 0.3, M.darkWood, RX - 0.05, WIN.y1, winCx);
  box(0.2, winH, 0.14, M.darkWood, RX - 0.05, winCy, WIN.z0);
  box(0.2, winH, 0.14, M.darkWood, RX - 0.05, winCy, WIN.z1);
  box(0.12, winH, 0.07, M.darkWood, RX - 0.05, winCy, winCx);
  box(0.12, 0.07, winW, M.darkWood, RX - 0.05, winCy, winCx);
  box(0.4, 0.08, winW + 0.5, M.darkWood, RX - 0.2, WIN.y0 - 0.06, winCx);
  const glass = plane(winW, winH, new THREE.MeshBasicMaterial({ color: 0xdff1ff, transparent: true, opacity: 0.18, depthWrite: false }), RX - 0.03, winCy, winCx, -Math.PI / 2);
  // 窗外的白天風景（在室內時用一張圖代替整個校園，比較省效能）
  const backdrop = plane(26, 14, new THREE.MeshBasicMaterial({ fog: false, map: canvasTex(512, 256, (g, w, h) => {
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, "#7fc0f0"); grd.addColorStop(0.65, "#cfe9fb"); grd.addColorStop(0.66, "#8cc06a"); grd.addColorStop(1, "#6fa452");
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    g.fillStyle = "rgba(255,255,255,.85)";
    [[90, 50], [300, 70], [420, 40]].forEach(([x, y]) => { g.beginPath(); g.ellipse(x, y, 46, 16, 0, 0, Math.PI * 2); g.fill(); });
    for (let i = 0; i < 16; i++) { g.fillStyle = pick(["#4f8a3c", "#5d9a45", "#3f7a33"]); g.beginPath(); g.arc(i * 34 + rnd(-6, 6), 168 + rnd(-6, 6), rnd(16, 26), 0, Math.PI * 2); g.fill(); }
    ["#ff6b6b", "#ffd166", "#06d6a0", "#118ab2"].forEach((c, i) => { g.fillStyle = c; g.beginPath(); g.moveTo(60 + i * 110, 120); g.lineTo(110 + i * 110, 120); g.lineTo(85 + i * 110, 100); g.fill(); });
  }) }), RX + 6, 2.5, winCx, -Math.PI / 2, scene);

  // 門（兩扇，打開的）
  const doorL = new THREE.Group(), doorR = new THREE.Group();
  box(1.18, DOOR.h - 0.05, 0.08, M.darkWood, 0.59, (DOOR.h - 0.05) / 2, 0, doorL);
  box(1.18, DOOR.h - 0.05, 0.08, M.darkWood, -0.59, (DOOR.h - 0.05) / 2, 0, doorR);
  box(0.08, 0.08, 0.1, M.brass, 1.0, 1.4, 0.06, doorL);
  box(0.08, 0.08, 0.1, M.brass, -1.0, 1.4, 0.06, doorR);
  doorL.position.set(DOOR.x0, 0, FZ);
  doorR.position.set(DOOR.x1, 0, FZ);
  doorL.rotation.y = -1.25;
  doorR.rotation.y = 1.25;
  library.add(doorL, doorR);
  box(DOOR.x1 - DOOR.x0 + 0.3, 0.18, 0.25, M.darkWood, 0, DOOR.h + 0.09, FZ - 0.05);

  // 外觀：紅磚、白色柱廊、三角山牆、招牌「太難大學 舊圖書館」（復古風格）
  const exterior = new THREE.Group();   // 在室內時隱藏，鏡頭才能從上方看牌桌
  scene.add(exterior);
  const extStart = library.children.length;
  const T = 0.35;
  function shell(w, h, x, y, z, d) { const m = box(w, h, d, M.brick, x, y, z); return m; }
  shell(RX + DOOR.x0 + T, ROOM.h, (-RX - T + DOOR.x0) / 2, ROOM.h / 2, FZ + T / 2 + 0.01, T);
  shell(RX - DOOR.x1 + T, ROOM.h, (RX + T + DOOR.x1) / 2, ROOM.h / 2, FZ + T / 2 + 0.01, T);
  shell(DOOR.x1 - DOOR.x0, ROOM.h - DOOR.h, 0, (ROOM.h + DOOR.h) / 2, FZ + T / 2 + 0.01, T);
  shell(ROOM.w + 2 * T, ROOM.h, 0, ROOM.h / 2, -FZ - T / 2 - 0.01, T);
  box(T, ROOM.h, ROOM.d, M.brick, -RX - T / 2 - 0.01, ROOM.h / 2, 0);
  box(T, ROOM.h, -FZ - WIN.z0 + 0, M.brick, RX + T / 2 + 0.01, ROOM.h / 2, (-FZ + WIN.z0) / 2);
  box(T, ROOM.h, FZ - WIN.z1, M.brick, RX + T / 2 + 0.01, ROOM.h / 2, (FZ + WIN.z1) / 2);
  box(T, WIN.y0, winW, M.brick, RX + T / 2 + 0.01, WIN.y0 / 2, winCx);
  box(T, ROOM.h - WIN.y1, winW, M.brick, RX + T / 2 + 0.01, (ROOM.h + WIN.y1) / 2, winCx);
  box(ROOM.w + 1.2, 0.4, ROOM.d + 1.2, M.stone, 0, ROOM.h + 0.2, 0);              // 簷口
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-RX - 0.6, 0); roofShape.lineTo(RX + 0.6, 0); roofShape.lineTo(0, 2.6); roofShape.lineTo(-RX - 0.6, 0);
  const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(roofShape, { depth: ROOM.d + 1.2, bevelEnabled: false }), M.roof);
  roof.position.set(0, ROOM.h + 0.4, -FZ - 0.6);
  library.add(roof);
  // 柱廊與山牆
  const PZ = FZ + 2.0;
  for (const x of [-3.6, -1.8, 1.8, 3.6]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 4.2, 16), M.stone);
    col.position.set(x, 0.55 + 2.1, PZ);
    library.add(col);
  }
  box(9.2, 0.45, 2.6, M.stone, 0, 4.95, FZ + 1.4);
  const ped = new THREE.Shape();
  ped.moveTo(-4.6, 0); ped.lineTo(4.6, 0); ped.lineTo(0, 1.6); ped.lineTo(-4.6, 0);
  const pediment = new THREE.Mesh(new THREE.ExtrudeGeometry(ped, { depth: 0.4, bevelEnabled: false }), M.stone);
  pediment.position.set(0, 5.18, PZ - 0.1);
  library.add(pediment);
  plane(5.2, 0.8, new THREE.MeshStandardMaterial({ map: signTex("太難大學　舊圖書館", "#2f4f3e", "#f5e6b8", 640, 100, 60), roughness: 0.6 }), 0, 4.35, FZ + 0.37, 0);
  for (let i = 0; i < 3; i++) box(9.6 - i * 0.4, 0.18, 1.2 - i * 0.3 + 2.2, M.stone, 0, 0.09 + i * 0.18, PZ + 0.4 - i * 0.15);   // 台階

  library.children.slice(extStart).forEach((m) => exterior.add(m));

  // ================= 書架、舊資料夾 =================
  const folderColors = [0x8a3a2e, 0x6b4a26, 0x3f6b4f, 0xb38a3a, 0x4d4a7a, 0x7d5f38, 0xa8885a, 0x5a3426, 0x2f5f7a];
  function shelfUnit(x, z, ry) {
    const g = new THREE.Group();
    const W = 2.9, H = 3.7, D = 0.7;
    box(0.1, H, D, M.darkWood, -W / 2, H / 2, 0, g);
    box(0.1, H, D, M.darkWood, W / 2, H / 2, 0, g);
    box(W, H, 0.06, M.darkWood, 0, H / 2, -D / 2 + 0.03, g);
    box(W + 0.2, 0.12, D + 0.06, M.darkWood, 0, H + 0.06, 0, g);
    const levels = 5;
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.85 }), levels * 18);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new V3(), p = new V3(), c = new THREE.Color();
    let n = 0;
    for (let l = 0; l <= levels; l++) {
      const y = 0.08 + l * (H - 0.16) / levels;
      box(W, 0.06, D, M.darkWood, 0, y, 0, g);
      if (l === levels) break;
      let xx = -W / 2 + 0.1;
      while (xx < W / 2 - 0.25 && n < inst.count) {
        const fw = rnd(0.07, 0.2), fh = rnd(0.42, 0.62);
        if (Math.random() < 0.08) { xx += rnd(0.1, 0.3); continue; }
        const tilt = Math.random() < 0.1 ? rnd(-0.25, 0.25) : 0;
        p.set(xx + fw / 2, y + 0.03 + fh / 2, rnd(-0.05, 0.05));
        q.setFromAxisAngle(new V3(0, 0, 1), tilt);
        s.set(fw, fh, rnd(0.42, 0.55));
        m4.compose(p, q, s);
        inst.setMatrixAt(n, m4);
        c.setHex(pick(folderColors)).multiplyScalar(rnd(0.75, 1.1));
        inst.setColorAt(n, c);
        n++;
        xx += fw + 0.01;
      }
    }
    inst.count = n;
    g.add(inst);
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    library.add(g);
  }
  shelfUnit(-5.8, -FZ + 0.4, 0);
  shelfUnit(-2.7, -FZ + 0.4, 0);
  shelfUnit(0.4, -FZ + 0.4, 0);
  shelfUnit(-RX + 0.4, -3.6, Math.PI / 2);
  shelfUnit(-RX + 0.4, -0.5, Math.PI / 2);
  shelfUnit(-RX + 0.4, 2.6, Math.PI / 2);
  shelfUnit(-RX + 0.4, 5.3, Math.PI / 2);

  // 窗邊的舊保存櫃
  const drawerMat = new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = "#6f8a74"; g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(20,30,20,.6)"; g.lineWidth = 5;
    for (let y = 0; y < h; y += h / 3) g.strokeRect(10, y + 8, w - 20, h / 3 - 16);
    g.fillStyle = "rgba(245,235,205,.9)";
    for (let i = 0; i < 3; i++) g.fillRect(w / 2 - 30, i * h / 3 + 26, 60, 22);
  }), roughness: 0.6, metalness: 0.2 });
  for (let i = 0; i < 4; i++) {
    const zc = 1.3 + i * 1.35;
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.55, 1.25), [M.cabinet, drawerMat, M.cabinet, M.cabinet, M.cabinet, M.cabinet]);
    cab.position.set(RX - 0.42, 0.78, zc);
    cab.rotation.y = Math.PI;
    library.add(cab);
  }

  // ================= 中央木桌與檯燈 =================
  const TABLE_Y = 1.0;
  const top = box(8.4, 0.16, 6.4, M.tableWood, 0, TABLE_Y - 0.08, 0);
  top.receiveShadow = true;
  [[-3.9, -2.9], [3.9, -2.9], [-3.9, 2.9], [3.9, 2.9]].forEach(([x, z]) => box(0.22, TABLE_Y - 0.16, 0.22, M.darkWood, x, (TABLE_Y - 0.16) / 2, z));
  const lamp = new THREE.Group();
  const lb = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.07, 24), M.brass); lb.position.y = 0.035; lamp.add(lb);
  const arm1 = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.0, 10), M.brass); arm1.position.set(0, 0.55, 0); arm1.rotation.z = 0.25; lamp.add(arm1);
  const arm2 = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.8, 10), M.brass); arm2.position.set(0.32, 1.1, 0); arm2.rotation.z = -1.0; lamp.add(arm2);
  const shade = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.32, 28, 1, true), std(0x2f6a4c, 0.45, { side: THREE.DoubleSide, metalness: 0.3 }));
  shade.position.set(0.68, 1.22, 0); shade.rotation.z = -0.5; lamp.add(shade);
  const bulbMat = new THREE.MeshStandardMaterial({ color: 0xfff2c8, emissive: 0xffc56a, emissiveIntensity: 2.2 });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 12), bulbMat); bulb.position.set(0.74, 1.12, 0); lamp.add(bulb);
  lamp.position.set(-3.75, TABLE_Y, -2.75);
  lamp.rotation.y = -0.65;
  library.add(lamp);
  lamp.updateMatrixWorld(true);
  const bulbWorld = bulb.getWorldPosition(new V3());

  // ================= 燈光（白天：暖色日光＋檯燈） =================
  const LIGHT = { sun: 2.6, hemi: 1.25, lamp: 6, spot: 26, fill: 10 };
  const sun = new THREE.DirectionalLight(0xffe7c0, LIGHT.sun);
  sun.position.set(40, 60, 25);
  sun.target.position.set(0, 0, 0);
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xfff3dc, 0x8a6a48, LIGHT.hemi);
  scene.add(hemi);
  const lampLight = new THREE.PointLight(0xffc477, LIGHT.lamp, 12, 1.5);
  lampLight.position.copy(bulbWorld);
  scene.add(lampLight);
  const spot = new THREE.SpotLight(0xffe0a8, LIGHT.spot, 20, 1.1, 0.8, 1.2);
  spot.position.set(0.5, 4.7, 2.5);
  spot.target.position.set(0.2, TABLE_Y, 0.3);
  spot.castShadow = !IS_MOBILE;
  spot.shadow.mapSize.set(1024, 1024);
  spot.shadow.bias = -0.0006;
  scene.add(spot, spot.target);
  const winLight = new THREE.PointLight(0xfff0d0, LIGHT.fill, 14, 1.3);   // 窗邊透進來的日光
  winLight.position.set(RX - 1.2, 3.2, winCx);
  scene.add(winLight);
  // 日光光束
  const beamMat = new THREE.MeshBasicMaterial({ map: canvasTex(64, 256, (g, w, h) => {
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, "rgba(255,240,200,.9)"); grd.addColorStop(1, "rgba(255,240,200,0)");
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
  }), transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const beam = new THREE.Mesh(new THREE.PlaneGeometry(winW, 6), beamMat);
  beam.position.set(RX - 2.4, 1.4, winCx);
  beam.rotation.set(0, Math.PI / 2, -0.95);
  library.add(beam);

  // ================= 手稿展示櫃（開場是空的，結局放回手稿） =================
  const CASE_POS = new V3(-5.5, 0, -4.7);
  const showcase = new THREE.Group();
  box(1.4, 0.95, 0.9, M.darkWood, 0, 0.475, 0, showcase);
  box(1.5, 0.06, 1.0, M.brass, 0, 0.98, 0, showcase);
  const cushion = box(0.9, 0.06, 0.55, std(0x8a2433, 0.9), 0, 1.04, 0, showcase);
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xdff3ff, transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0.1, depthWrite: false });
  box(1.36, 0.7, 0.86, glassMat, 0, 1.36, 0, showcase);
  for (const [x, z] of [[-0.68, -0.43], [0.68, -0.43], [-0.68, 0.43], [0.68, 0.43]]) box(0.04, 0.72, 0.04, M.brass, x, 1.36, z, showcase);
  box(1.4, 0.04, 0.9, M.brass, 0, 1.72, 0, showcase);
  const plaque = plane(0.7, 0.16, new THREE.MeshStandardMaterial({ map: signTex("六十年前的研究手稿", "#3a2a18", "#f2d58a", 512, 110, 54), roughness: 0.5 }), 0, 0.7, 0.452, 0, showcase);
  const emptyTag = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.22), new THREE.MeshStandardMaterial({ map: signTex("展品失蹤", "#f6efe0", "#b03a2e", 320, 140, 64), roughness: 0.8 }));
  emptyTag.rotation.x = -Math.PI / 2 + 0.3;
  emptyTag.position.set(0, 1.09, 0.05);
  showcase.add(emptyTag);
  const manuscript = new THREE.Group();
  const msCover = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.36), [std(0xe9dcbc), std(0xe9dcbc), new THREE.MeshStandardMaterial({ map: canvasTex(512, 360, (g, w, h) => {
    paperBg(g, w, h); g.fillStyle = "#4a3018"; g.textAlign = "center"; g.font = `bold 68px ${FONT}`; g.fillText("研究手稿", w / 2, 160); g.font = `44px ${FONT}`; g.fillText("（未署名）", w / 2, 248);
  }, null, true) }), std(0xe9dcbc), std(0xe9dcbc), std(0xe9dcbc)]);
  manuscript.add(msCover);
  manuscript.position.set(0, 1.1, 0);
  manuscript.rotation.y = 0.12;
  manuscript.visible = false;
  showcase.add(manuscript);
  const caseLight = new THREE.PointLight(0xffe2a0, 0, 3, 1.5);
  caseLight.position.set(0, 1.9, 0.3);
  showcase.add(caseLight);
  showcase.position.copy(CASE_POS);
  showcase.rotation.y = 0.35;
  library.add(showcase);
  const caseTop = () => showcase.localToWorld(new V3(0, 1.1, 0));
  function setCaseRestored(on) {
    manuscript.visible = on;
    emptyTag.visible = !on;
    caseLight.intensity = on ? 3 : 0;
  }

  // ================= 保存箱（銀灰色、四位數轉盤、粉筆字） =================
  const SAFE_POS = new V3(5.0, 0, -FZ + 1.05);
  const safe = new THREE.Group();
  const SB = { w: 1.6, h: 1.9, d: 1.3 };
  // 空心箱體（五面牆＋正面開口），門關上時裡面的東西不會嵌在實心方塊裡或從門板穿出
  const WALL = 0.09;
  const BODY_Y = SB.h / 2 + 0.1;
  const DOOR_INNER_Z = SB.d / 2 + 0.05 - 0.09 - 0.04; // 關閉時門內側最裡面 ≈ 0.57
  const INTERIOR_Z_MAX = DOOR_INNER_Z - 0.06;          // 手稿／架子最前端必須再往內縮
  function safeWall(w, h, d, x, y, z) {
    const m = box(w, h, d, M.safe, x, y, z, safe);
    m.castShadow = !IS_MOBILE;
    return m;
  }
  safeWall(SB.w, SB.h, WALL, 0, BODY_Y, -SB.d / 2 + WALL / 2);
  safeWall(WALL, SB.h, SB.d, -SB.w / 2 + WALL / 2, BODY_Y, 0);
  safeWall(WALL, SB.h, SB.d, SB.w / 2 - WALL / 2, BODY_Y, 0);
  safeWall(SB.w, WALL, SB.d, 0, 0.1 + WALL / 2, 0);
  safeWall(SB.w, WALL, SB.d, 0, 0.1 + SB.h - WALL / 2, 0);
  box(SB.w + 0.1, 0.1, SB.d + 0.1, M.black, 0, 0.05, 0, safe);
  const safeInterior = new THREE.Group();
  safeInterior.name = "safeInterior";
  safeInterior.visible = false;
  safe.add(safeInterior);
  const interiorMat = new THREE.MeshStandardMaterial({ color: 0x3a3226, emissive: 0xffc35a, emissiveIntensity: 0 });
  const INSET = WALL + 0.012;
  box(SB.w - 2 * INSET, SB.h - 2 * INSET, 0.02, interiorMat, 0, BODY_Y, -SB.d / 2 + INSET + 0.01, safeInterior);
  box(0.02, SB.h - 2 * INSET, SB.d - 2 * INSET - 0.08, interiorMat, -SB.w / 2 + INSET, BODY_Y, -0.04, safeInterior);
  box(0.02, SB.h - 2 * INSET, SB.d - 2 * INSET - 0.08, interiorMat, SB.w / 2 - INSET, BODY_Y, -0.04, safeInterior);
  // 箱口內側層板與裝飾書：全部縮在關閉門板的內側之後
  const frontShelfY = SB.h / 2 + 0.05;
  const frontShelfZ = INTERIOR_Z_MAX - 0.08;
  box(SB.w - 2 * INSET - 0.06, 0.045, 0.22, M.darkWood, 0, frontShelfY, frontShelfZ, safeInterior);
  [[-0.52, 0x8b2a20, 0.4], [-0.38, 0x2f5a7a, 0.35], [-0.22, 0x3d5a2e, 0.32], [-0.08, 0x5a3a1a, 0.26]].forEach(([x, col, hgt]) => {
    const m = new THREE.MeshStandardMaterial({ color: col, roughness: 0.8, emissive: 0xffb84a, emissiveIntensity: 0.06 });
    box(0.11, hgt, 0.16, m, x, frontShelfY + 0.022 + hgt / 2, frontShelfZ, safeInterior);
  });
  const doorPivot = new THREE.Group();
  doorPivot.position.set(-SB.w / 2 + 0.06, SB.h / 2 + 0.1, SB.d / 2 + 0.05);
  safe.add(doorPivot);
  const DW = SB.w - 0.12, DH = SB.h - 0.12;
  const doorMesh = new THREE.Mesh(new THREE.BoxGeometry(DW, DH, 0.1), M.safe);
  doorMesh.position.set(DW / 2, 0, 0);
  doorPivot.add(doorMesh);
  const doorInner = new THREE.Mesh(new THREE.BoxGeometry(DW - 0.08, DH - 0.08, 0.08), M.safe);   // 門內側加厚，蓋住轉盤背面
  doorInner.position.set(DW / 2, 0, -0.09);
  doorPivot.add(doorInner);
  const chalk = new THREE.Mesh(new THREE.PlaneGeometry(DW * 0.86, DW * 0.86 * 300 / 512),
    new THREE.MeshBasicMaterial({ map: chalkTex(), transparent: true, depthWrite: false, color: 0x9aa0a8 }));
  chalk.position.set(DW / 2, DH * 0.27, 0.056);
  doorPivot.add(chalk);
  // 四位數轉盤：每一個是十面的滾輪，數字跟著玩家輸入轉動
  const digitTex = [];
  for (let d = 0; d < 10; d++) digitTex.push(canvasTex(256, 192, (g, w, h) => {
    g.fillStyle = "#f2f0ea"; g.fillRect(0, 0, w, h);
    g.fillStyle = "#1b1e24"; g.textAlign = "center"; g.textBaseline = "middle"; g.font = `bold 160px "Courier New", monospace`; g.fillText(String(d), w / 2, h / 2 + 8);
  }));
  const wheels = [];
  const WR = 0.13, faceH = 2 * WR * Math.tan(Math.PI / 10) * 1.02;
  const wheelFrame = box(0.86, 0.34, 0.06, M.black, DW / 2, -DH * 0.06, 0.07, doorPivot);
  for (let i = 0; i < 4; i++) {
    const wg = new THREE.Group();
    for (let d = 0; d < 10; d++) {
      const th = (d * Math.PI * 2) / 10;
      const pm = new THREE.Mesh(new THREE.PlaneGeometry(0.15, faceH), new THREE.MeshStandardMaterial({ map: digitTex[d], roughness: 0.5 }));
      pm.position.set(0, Math.sin(th) * WR, Math.cos(th) * WR);
      pm.rotation.x = -th;
      wg.add(pm);
    }
    wg.position.set(DW / 2 + (i - 1.5) * 0.19, -DH * 0.06, 0.04);
    doorPivot.add(wg);
    wheels.push({ g: wg, value: 0, angle: 0 });
  }
  const wheelGlowMat = new THREE.MeshBasicMaterial({ color: 0xffd36a, transparent: true, opacity: 0, depthWrite: false });
  const wheelGlow = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.1), wheelGlowMat);
  wheelGlow.position.set(DW / 2, -DH * 0.06, 0.19);
  doorPivot.add(wheelGlow);
  const handle = new THREE.Group();
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.06, 20), M.brass);
  hub.rotation.x = Math.PI / 2;
  handle.add(hub);
  for (let k = 0; k < 3; k++) {
    const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.42, 8), M.brass);
    spoke.rotation.z = (k * Math.PI) / 3;
    handle.add(spoke);
  }
  handle.position.set(DW / 2, -DH * 0.34, 0.1);
  doorPivot.add(handle);
  const safeLight = new THREE.PointLight(0xffc860, 0, 6, 1.4);
  safeLight.position.set(0, SB.h / 2 + 0.1, SB.d / 2 + 0.7);
  safe.add(safeLight);
  safe.position.copy(SAFE_POS);
  safe.rotation.y = -0.18;
  library.add(safe);
  const safeFrontCenter = () => safe.localToWorld(new V3(0, SB.h / 2 + 0.15, SB.d / 2));

  // ------- 箱內可點的東西：冰涼箱壁、研究手稿、劃線的那段話 -------
  const inspectHits = [];
  function hintLabel(text) {
    const t = canvasTex(512, 128, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.fillStyle = "rgba(20,14,8,.82)";
      g.beginPath(); g.roundRect(16, 16, w - 32, h - 32, 40); g.fill();
      g.strokeStyle = "#ffd36a"; g.lineWidth = 8; g.stroke();
      g.fillStyle = "#fff6d6"; g.textAlign = "center"; g.textBaseline = "middle";
      g.font = `bold 64px ${FONT}`; g.fillText(text, w / 2, h / 2 + 4);
    }, null, true);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.18), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
    return m;
  }
  // 箱壁（摸起來冰涼）：整面內壁，加厚便於點到；手稿命中區只略大於本體
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x9eb8c8, transparent: true, opacity: 0.0, roughness: 0.3 });
  const bookHits = [];
  const wallHits = [];
  const propHits = [];
  const glowMats = [];
  function addGlowOn(mesh, sx, sy, sz) {
    const g = new THREE.Mesh(mesh.geometry.clone ? mesh.geometry : mesh.geometry, new THREE.MeshBasicMaterial({
      color: 0xffe08a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false
    }));
    g.scale.set(sx || 1.03, sy || 1.03, sz || 1.03);
    g.raycast = function () {};
    mesh.add(g);
    mesh.userData.glow = g;
    glowMats.push(g.material);
    return g;
  }
  function setGlow(mesh, a) {
    if (mesh && mesh.userData.glow) mesh.userData.glow.material.opacity = a;
  }
  function clearGlows(except) {
    [...wallHits, ...metalHits, ...propHits, msHit, docCover].forEach((m) => { if (m !== except) setGlow(m, 0); });
  }
  function addInspectHit(mesh, item, list) {
    mesh.userData.inspect = item;
    safe.add(mesh);
    inspectHits.push(mesh);
    list.push(mesh);
    addGlowOn(mesh);
  }
  const coldBack = new THREE.Mesh(new THREE.BoxGeometry(SB.w - 0.18, SB.h - 0.22, 0.22), wallMat);
  coldBack.position.set(0, SB.h / 2 + 0.1, -SB.d / 2 + 0.16);
  addInspectHit(coldBack, "cold", wallHits);
  const coldLeft = new THREE.Mesh(new THREE.BoxGeometry(0.22, SB.h - 0.22, SB.d - 0.2), wallMat.clone());
  coldLeft.position.set(-SB.w / 2 + 0.16, SB.h / 2 + 0.1, 0);
  addInspectHit(coldLeft, "cold", wallHits);
  const coldRight = new THREE.Mesh(new THREE.BoxGeometry(0.22, SB.h - 0.22, SB.d - 0.2), wallMat.clone());
  coldRight.position.set(SB.w / 2 - 0.16, SB.h / 2 + 0.1, 0);
  addInspectHit(coldRight, "cold", wallHits);
  const frost = new THREE.Mesh(new THREE.PlaneGeometry(SB.w - 0.4, SB.h - 0.5),
    new THREE.MeshBasicMaterial({ color: 0xd8eefa, transparent: true, opacity: 0, depthWrite: false }));
  frost.position.set(0, SB.h / 2 + 0.1, -SB.d / 2 + 0.22);
  safe.add(frost);
  const coldFloor = new THREE.Mesh(new THREE.BoxGeometry(SB.w - 0.22, 0.16, SB.d - 0.22), wallMat.clone());
  coldFloor.position.set(0, 0.2, 0);
  addInspectHit(coldFloor, "cold", wallHits);
  const coldCeil = new THREE.Mesh(new THREE.BoxGeometry(SB.w - 0.22, 0.14, SB.d - 0.22), wallMat.clone());
  coldCeil.position.set(0, SB.h - 0.02, 0);
  addInspectHit(coldCeil, "cold", wallHits);
  const metalHits = [];
  function addMetal(w, h, d, x, y, z) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ visible: false }));
    m.position.set(x, y, z);
    m.userData.inspect = "metal";
    safe.add(m);
    metalHits.push(m);
    addGlowOn(m);
  }
  addMetal(SB.w + 0.08, SB.h + 0.08, 0.08, 0, SB.h / 2 + 0.1, -SB.d / 2 - 0.06);
  addMetal(0.1, SB.h + 0.08, SB.d + 0.08, -SB.w / 2 - 0.06, SB.h / 2 + 0.1, 0);
  addMetal(0.1, SB.h + 0.08, SB.d + 0.08, SB.w / 2 + 0.06, SB.h / 2 + 0.1, 0);
  addMetal(SB.w + 0.08, 0.08, SB.d + 0.08, 0, 0.08, 0);
  addMetal(SB.w + 0.08, 0.08, SB.d + 0.08, 0, SB.h + 0.12, 0);
  addMetal(0.18, SB.h + 0.08, 0.1, -SB.w / 2 + 0.05, SB.h / 2 + 0.1, SB.d / 2 + 0.04);
  addMetal(0.18, SB.h + 0.08, 0.1, SB.w / 2 - 0.05, SB.h / 2 + 0.1, SB.d / 2 + 0.04);
  const coldHint = hintLabel("摸摸看");
  coldHint.position.set(-0.62, SB.h / 2 + 0.55, SB.d / 2 - 0.35);
  coldHint.visible = false;
  safe.add(coldHint);
  const coldHit = coldLeft;
  const frostMarks = [];
  function frostAt(world) {
    if (!world) return;
    burst(world, 16, 0.55, 0.5);
    const mark = new THREE.Mesh(new THREE.CircleGeometry(0.14, 18),
      new THREE.MeshBasicMaterial({ color: 0xd8eefa, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide }));
    const local = safe.worldToLocal(world.clone());
    mark.position.copy(local);
    mark.lookAt(safe.worldToLocal(camera.position.clone()));
    safe.add(mark);
    frostMarks.push(mark);
    tween(0.35, (k) => { mark.material.opacity = 0.2 + 0.55 * k; mark.scale.setScalar(0.6 + 0.6 * k); });
  }

  // 內層木架與雜書（擋住一點手稿，要轉／拉近才容易拿到）
  const SHELF_Y = 0.82;
  const shelfBoard = box(SB.w - 0.38, 0.045, SB.d - 0.50, M.darkWood, 0, SHELF_Y, -0.08, safeInterior);
  shelfBoard.userData.inspect = "prop";
  propHits.push(shelfBoard);
  addGlowOn(shelfBoard);
  const decoColors = [0x6b2a22, 0x2c4a6a, 0x3d5a2e, 0x5a3a1a, 0x4a2e5a];
  for (let i = 0; i < 5; i++) {
    const bw = 0.09, bh = 0.28 + (i % 3) * 0.04, bd = 0.16;
    const bk = box(bw, bh, bd, std(decoColors[i], 0.85), -0.42 + i * 0.12, SHELF_Y + bh / 2 + 0.02, 0.10, safeInterior);
    bk.rotation.y = (i - 2) * 0.04;
    bk.userData.inspect = "prop";
    propHits.push(bk);
    addGlowOn(bk);
  }

  // 研究手稿：看得見的紙疊，在架子右後方、被書擋住一部分
  const msDoc = new THREE.Group();
  const coverTex = canvasTex(512, 360, (g, w, h) => {
    paperBg(g, w, h);
    g.fillStyle = "#4a3018"; g.textAlign = "center"; g.font = `bold 72px ${FONT}`;
    g.fillText("研究手稿", w / 2, 150);
    g.font = `40px ${FONT}`; g.fillText("人員名冊（節錄）", w / 2, 230);
  }, null, true);
  const leather = std(0x5c2e18, 0.9);
  const pages = std(0xf4ead2);
  const titled = new THREE.MeshStandardMaterial({ map: coverTex });
  // 封面朝向箱口（+Z）與略抬的頂面，深色皮面＋書名，才不會跟箱壁奶油色混在一起
  const docCover = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.04, 0.32), [
    pages, pages, titled, leather, titled, leather
  ]);
  docCover.position.y = 0.05;
  msDoc.add(docCover);
  addGlowOn(docCover, 1.04, 1.2, 1.04);
  const stack = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.07, 0.30), pages);
  stack.position.y = 0.015;
  msDoc.add(stack);
  const pageOpen = canvasTex(1024, 720, (g, w, h) => {
    paperBg(g, w, h);
    g.fillStyle = "rgba(58,42,24,.18)";
    for (let i = 0; i < 16; i++) g.fillRect(60, 50 + i * 40, 700 + (i % 3) * 40, 8);
  }, null, true);
  const pagePassage = pageOpen;
  const msPage = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.28), new THREE.MeshBasicMaterial({ map: pageOpen }));
  msPage.rotation.x = -Math.PI / 2; msPage.position.y = 0.055; msPage.visible = false;
  msDoc.add(msPage);
  // 命中區只略大於紙疊（不可蓋到箱壁／雜書）
  const msHit = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.12, 0.32), new THREE.MeshBasicMaterial({ visible: false }));
  msHit.position.set(0, 0.04, 0); msHit.userData.inspect = "manuscript";
  msDoc.add(msHit); inspectHits.push(msHit); bookHits.push(msHit);
  const passHit = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.08, 0.16), new THREE.MeshBasicMaterial({ visible: false }));
  passHit.position.set(0.14, 0.08, -0.08); passHit.userData.inspect = "passage";
  passHit.visible = false;
  msDoc.add(passHit); inspectHits.push(passHit); bookHits.push(passHit);
  const dogEar = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.1),
    new THREE.MeshBasicMaterial({ color: 0xf3e6c4, side: THREE.DoubleSide }));
  dogEar.rotation.x = -Math.PI / 2;
  dogEar.position.set(0.16, 0.056, 0.1);
  dogEar.visible = false;
  msDoc.add(dogEar);
  // 放在右側層板、略抬起朝向箱口；傾斜後的最前端仍必須 < INTERIOR_Z_MAX
  const msHome = { x: 0.36, y: frontShelfY + 0.06, z: INTERIOR_Z_MAX - 0.22, ry: 0.10, rx: -0.28 };
  msDoc.position.set(msHome.x, msHome.y, msHome.z);
  msDoc.rotation.set(msHome.rx || 0, msHome.ry, 0);
  msDoc.visible = false;
  safeInterior.add(msDoc);
  const msHint = hintLabel("翻開看看");
  msHint.visible = false;
  safe.add(msHint);
  const passHint = hintLabel("讀讀這段");
  passHint.visible = false;
  safe.add(passHint);
  let inspectOn = false, bookOpen = false, foundSet = { cold: false, manuscript: false, passage: false };
  let inspectHook = null, lastInspectPt = null, holdHook = null;
  let holdMs = { on: false, opened: false, busy: false, yaw: 0, pitch: 0 };
  function manuscriptSafeBox() {
    // setFromObject 會跳過 visible=false，關閉時仍要量真實包圍盒
    const wasI = safeInterior.visible, wasM = msDoc.visible;
    safeInterior.visible = true; msDoc.visible = true;
    msDoc.updateWorldMatrix(true, true);
    const box = new THREE.Box3();
    // 只量看得見的紙疊／封面，不要把隱形命中盒算進去
    [docCover, stack].forEach((m) => {
      m.updateWorldMatrix(true, false);
      box.expandByObject(m);
    });
    safeInterior.visible = wasI; msDoc.visible = wasM;
    const pts = [
      new V3(box.min.x, box.min.y, box.min.z), new V3(box.max.x, box.min.y, box.min.z),
      new V3(box.min.x, box.max.y, box.min.z), new V3(box.max.x, box.max.y, box.min.z),
      new V3(box.min.x, box.min.y, box.max.z), new V3(box.max.x, box.min.y, box.max.z),
      new V3(box.min.x, box.max.y, box.max.z), new V3(box.max.x, box.max.y, box.max.z)
    ].map((p) => safe.worldToLocal(p));
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    pts.forEach((p) => { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); });
    const xLim = SB.w / 2 - WALL - 0.02;
    const yLo = 0.1 + WALL + 0.02, yHi = 0.1 + SB.h - WALL - 0.02;
    const inside = z1 <= INTERIOR_Z_MAX + 1e-3 && z0 >= -SB.d / 2 + WALL &&
      x0 >= -xLim && x1 <= xLim && y0 >= yLo && y1 <= yHi;
    return { x0: +x0.toFixed(3), x1: +x1.toFixed(3), y0: +y0.toFixed(3), y1: +y1.toFixed(3),
      z0: +z0.toFixed(3), z1: +z1.toFixed(3), doorInnerZ: +DOOR_INNER_Z.toFixed(3),
      zMaxAllowed: +INTERIOR_Z_MAX.toFixed(3), inside };
  }
  function setSafeInteriorVisible(on) {
    safeInterior.visible = !!on;
    if (holdMs.on) msDoc.visible = false;
    else msDoc.visible = !!on;
  }
  const INSP_YAW_LIM = 35 * Math.PI / 180;
  const INSP_PITCH_MIN = -10 * Math.PI / 180;
  const INSP_PITCH_MAX = 25 * Math.PI / 180;
  const INSP_YAWS = [-INSP_YAW_LIM, 0, INSP_YAW_LIM];
  const ZOOM_STEPS = [3.55, 2.45, 1.8];
  let inspCam = { yaw: 0, pitch: 18 * Math.PI / 180, dist: ZOOM_STEPS[0], yawT: 0, pitchT: 18 * Math.PI / 180, zoomI: 0, vYaw: 0, vPitch: 0, framed: false };
  function hideInspectHints() { coldHint.visible = false; msHint.visible = false; passHint.visible = false; }
  function safeOrbitCenter() {
    const z = SB.d / 2 + 0.02;
    const y = inspCam.zoomI >= 2 ? SB.h / 2 + 0.18 : SB.h / 2 + 0.08;
    const x = inspCam.zoomI >= 2 ? 0.28 : 0.08;
    return safe.localToWorld(new V3(x, y, z));
  }
  function clampInsp() {
    inspCam.yawT = Math.max(-INSP_YAW_LIM, Math.min(INSP_YAW_LIM, inspCam.yawT));
    inspCam.pitchT = Math.max(INSP_PITCH_MIN, Math.min(INSP_PITCH_MAX, inspCam.pitchT));
  }
  function applyInspectCam(instant, dt) {
    if (instant) {
      inspCam.yaw = inspCam.yawT; inspCam.pitch = inspCam.pitchT;
      inspCam.dist = ZOOM_STEPS[inspCam.zoomI];
      inspCam.vYaw = inspCam.vPitch = 0;
    } else {
      const k = 1 - Math.exp(-(dt || 0.16) * 7);
      inspCam.yaw += (inspCam.yawT - inspCam.yaw) * k + inspCam.vYaw * (dt || 0);
      inspCam.pitch += (inspCam.pitchT - inspCam.pitch) * k + inspCam.vPitch * (dt || 0);
      inspCam.vYaw *= Math.exp(-(dt || 0.16) * 5.5);
      inspCam.vPitch *= Math.exp(-(dt || 0.16) * 5.5);
      inspCam.dist += (ZOOM_STEPS[inspCam.zoomI] - inspCam.dist) * (1 - Math.exp(-(dt || 0.16) * 6.5));
    }
    const t = safeOrbitCenter();
    const yaw = inspCam.yaw + safe.rotation.y;
    const cp = Math.cos(inspCam.pitch), sp = Math.sin(inspCam.pitch);
    const want = new V3(t.x + Math.sin(yaw) * cp * inspCam.dist, t.y + sp * inspCam.dist + 0.12, t.z + Math.cos(yaw) * cp * inspCam.dist);
    if (instant) { cam.pos.copy(want); cam.target.copy(t); camera.position.copy(cam.pos); camera.lookAt(cam.target); return; }
    const a = 1 - Math.exp(-(dt || 0.16) * 10);
    cam.pos.lerp(want, a);
    cam.target.lerp(t, a);
  }
  function resetInspectOrbit() {
    inspCam.yawT = inspCam.yaw = 0;
    inspCam.pitchT = inspCam.pitch = 18 * Math.PI / 180;
    inspCam.zoomI = 0; inspCam.dist = ZOOM_STEPS[0];
    inspCam.vYaw = inspCam.vPitch = 0;
  }
  function inspectZoomStep(dir) {
    inspCam.zoomI = Math.max(0, Math.min(2, inspCam.zoomI + dir));
  }
  function inspectNudgeView(dir) {
    if (holdMs.on && !holdMs.opened) {
      if (holdHook) holdHook("flip");
      return;
    }
    // dir>0 = 左（正 yaw），dir<0 = 右
    let i = 0, best = 99;
    INSP_YAWS.forEach((y, k) => { const d = Math.abs(y - inspCam.yawT); if (d < best) { best = d; i = k; } });
    i = Math.max(0, Math.min(2, i + dir));
    inspCam.yawT = INSP_YAWS[i];
    clampInsp();
  }
  function sparkleTouchables() {
    const items = [...wallHits, ...propHits, msHit, docCover];
    items.forEach((m) => setGlow(m, 0.35));
    const pts = [coldBack, coldLeft, msDoc].map((o) => o.getWorldPosition(new V3()));
    pts.forEach((pt) => burst(pt, 10, 0.45, 0.4));
    let t = 0;
    const iv = setInterval(() => {
      t += 0.08;
      const a = Math.max(0, 0.35 * (1 - t / 1.3) + (t < 0.6 ? Math.sin(t * 10) * 0.05 : 0));
      items.forEach((m) => setGlow(m, a));
      if (t >= 1.3) { clearInterval(iv); clearGlows(); }
    }, 80);
  }
  const dimHold = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 40),
    new THREE.MeshBasicMaterial({ color: 0x05070c, transparent: true, opacity: 0.62, depthTest: false, depthWrite: false, side: THREE.DoubleSide })
  );
  dimHold.position.set(0, 0, -2.4);
  dimHold.renderOrder = 18;
  dimHold.frustumCulled = false;
  dimHold.visible = false;
  dimHold.raycast = function () {};
  function setHeldMaterials(on) {
    msDoc.traverse((o) => {
      o.frustumCulled = !on;
      o.renderOrder = on ? 20 : 0;
      const mats = o.material ? [].concat(o.material) : [];
      mats.forEach((m) => {
        if (!m) return;
        if (m.userData._holdDepth == null) {
          m.userData._holdDepth = { depthTest: m.depthTest, depthWrite: m.depthWrite };
        }
        if (on) { m.depthTest = false; m.depthWrite = false; }
        else if (m.userData._holdDepth) {
          m.depthTest = m.userData._holdDepth.depthTest;
          m.depthWrite = m.userData._holdDepth.depthWrite;
        }
        m.needsUpdate = true;
      });
    });
  }
  function holdFaceSize() {
    // 封面轉向鏡頭後，可見高度是紙疊的深度 0.32
    return 0.32;
  }
  function placeHeldManuscript() {
    if (!holdMs.on) return;
    if (msDoc.parent !== camera) camera.add(msDoc);
    if (dimHold.parent !== camera) camera.add(dimHold);
    dimHold.visible = true;
    const W = (vp && vp.W) || window.innerWidth || 1;
    const H = (vp && vp.H) || window.innerHeight || 1;
    const Wf = (vp && vp.Wf) || W;
    const Hf = (vp && vp.Hf) || H;
    const ox = (vp && vp.ox != null) ? vp.ox : Math.max(0, (Wf - W) / 2);
    const oy = (vp && vp.oy != null) ? vp.oy : Math.max(0, (Hf - H) / 2);
    const top = Math.min((insets && insets.top) || 0, H * 0.45);
    const bot = Math.min((insets && insets.bottom) || 0, H * 0.4);
    const availH = Math.max(H * 0.4, H - top - bot);
    const cx = W / 2;
    const cy = top + availH / 2;
    const dist = 1.05;
    const fov = THREE.MathUtils.degToRad(camera.fov);
    const fullH = 2 * dist * Math.tan(fov / 2);
    const fullW = fullH * (camera.aspect || (Wf / Hf) || 1);
    const ndcX = 2 * (ox + cx) / Wf - 1;
    const ndcY = 1 - 2 * (oy + cy) / Hf;
    msDoc.position.set(ndcX * fullW / 2, ndcY * fullH / 2, -dist);
    const visibleH = fullH * (H / Hf);
    const scale = (0.55 * visibleH) / holdFaceSize();
    msDoc.scale.setScalar(Math.max(0.2, Math.min(8, scale)));
    // -PI/2 讓封面（+Y）朝向鏡頭（-Z）；玩家拖曳再疊加
    msDoc.rotation.set(-Math.PI / 2 + (holdMs.pitch || 0), holdMs.yaw || 0, 0);
    dimHold.position.set(ndcX * (2 * dist * Math.tan(fov / 2) * (camera.aspect || 1)) / 2 * 0, ndcY * fullH / 2, -2.3);
  }
  function releaseHeldManuscript() {
    dimHold.visible = false;
    if (dimHold.parent) dimHold.parent.remove(dimHold);
    setHeldMaterials(false);
    msDoc.scale.set(1, 1, 1);
  }
  function holdWorldPos() {
    placeHeldManuscript();
    const v = new V3();
    msDoc.getWorldPosition(v);
    return v;
  }
  function pickUpManuscript() {
    if (holdMs.on || holdMs.busy) return;
    holdMs.yaw = 0;
    holdMs.pitch = 0;
    // 3D 紙疊在鏡頭前不可靠；拿起來改用 2D 封面卡（和打開的閱讀頁同一套 DOM）
    msDoc.visible = false;
    if (dimHold) dimHold.visible = false;
    holdMs.on = true; holdMs.opened = false; holdMs.busy = false;
    if (holdHook) holdHook("up");
  }
  function putBackManuscript() {
    if (!holdMs.on && !holdMs.busy) { if (holdHook) holdHook("back"); return; }
    docCover.rotation.x = 0; msPage.visible = false; bookOpen = false;
    if (msDoc.parent && msDoc.parent !== safeInterior) {
      msDoc.parent.remove(msDoc);
      safeInterior.add(msDoc);
    }
    msDoc.position.set(msHome.x, msHome.y, msHome.z);
    msDoc.rotation.set(msHome.rx || 0, msHome.ry, 0);
    msDoc.scale.set(1, 1, 1);
    msDoc.visible = !!safeIsOpen;
    releaseHeldManuscript();
    holdMs.on = false; holdMs.opened = false; holdMs.busy = false;
    if (holdHook) holdHook("back");
  }
  function openHeldCover() {
    if (!holdMs.on || holdMs.opened || holdMs.busy) return;
    holdMs.opened = true; bookOpen = true;
    if (holdHook) holdHook("open");
  }
  function updateHoldRig() {
    if (!holdMs.on) return;
    placeHeldManuscript();
  }
  function coverDomBox() {
    const el = document.getElementById("ms-cover-card");
    if (!el || el.closest("[hidden]")) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) return null;
    return { l: +r.left.toFixed(1), t: +r.top.toFixed(1), r: +r.right.toFixed(1), b: +r.bottom.toFixed(1),
      w: +r.width.toFixed(1), h: +r.height.toFixed(1), vw: window.innerWidth, vh: window.innerHeight };
  }
  function heldScreenBox() {
    if (!holdMs.on) return null;
    const dom = coverDomBox();
    if (dom) return dom;
    msDoc.updateWorldMatrix(true, true);
    const rect = renderer.domElement.getBoundingClientRect();
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, n = 0;
    const v = new V3();
    msDoc.traverse((o) => {
      if (!o.geometry || !o.geometry.attributes || !o.geometry.attributes.position) return;
      if (o === dimHold) return;
      const pos = o.geometry.attributes.position;
      for (let i = 0; i < pos.count; i += 3) {
        v.fromBufferAttribute(pos, i);
        o.localToWorld(v);
        v.project(camera);
        const x = rect.left + (v.x + 1) / 2 * rect.width;
        const y = rect.top + (1 - v.y) / 2 * rect.height;
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        n++;
      }
    });
    if (!n || !isFinite(minX)) return null;
    return { l: +minX.toFixed(1), t: +minY.toFixed(1), r: +maxX.toFixed(1), b: +maxY.toFixed(1),
      w: +(maxX - minX).toFixed(1), h: +(maxY - minY).toFixed(1), vw: rect.width, vh: rect.height };
  }
  function setInspect(on) {
    inspectOn = !!on;
    hideInspectHints();
    if (on) {
      if (!inspCam.framed) { resetInspectOrbit(); applyInspectCam(true); inspCam.framed = true; sparkleTouchables(); }
    } else {
      inspCam.framed = false;
      if (holdMs.on) {
        if (msDoc.parent && msDoc.parent !== safeInterior) { msDoc.parent.remove(msDoc); safeInterior.add(msDoc); }
        releaseHeldManuscript();
        msDoc.position.set(msHome.x, msHome.y, msHome.z);
        msDoc.rotation.set(msHome.rx || 0, msHome.ry, 0);
        msDoc.visible = !!safeIsOpen;
        docCover.rotation.x = 0; msPage.visible = false;
        holdMs.on = false; holdMs.opened = false;
        if (holdHook) holdHook("back");
      }
    }
    syncBookHits();
  }
  function holdSafeView() {
    resetInspectOrbit();
    applyInspectCam(true);
    inspCam.framed = true;
  }
  function syncBookHits() {
    hideInspectHints();
    passHit.visible = false;
    dogEar.visible = false;
    msHit.visible = !!(inspectOn && !holdMs.on);
  }
  function setFoundItems(items) {
    foundSet = { cold: false, manuscript: false, passage: false, ...(items || {}) };
    frost.material.opacity = foundSet.cold ? 0.45 : 0;
    if (!holdMs.on) { bookOpen = false; docCover.rotation.x = 0; msPage.visible = false; }
    syncBookHits();
  }
  function playDiscover(item) {
    return runSeq(async () => {
      scripted = true;
      if (item === "cold") {
        foundSet.cold = true;
        const at = lastInspectPt || safe.localToWorld(new V3(0, SB.h / 2 + 0.3, 0));
        frostAt(at);
        for (let k = 0; k < 3; k++) { burst(at, 14, 0.7, 0.6); await wait(0.1); }
        await tween(0.5, (k) => { frost.material.opacity = 0.45 * k; });
      } else if (item === "manuscript") {
        foundSet.manuscript = true;
      } else if (item === "passage") {
        foundSet.passage = true;
      }
    });
  }

  // 白色寒氣（箱壁）與攤位乾冰共用 sparks 不夠白，另外做一小撮
  function mistAt(world, n = 20) {
    burst(world, n, 0.7, 0.6);
  }

  function setDial(codeStr, dur = 0.35) {
    wheels.forEach((w, i) => {
      const v = codeStr && i < codeStr.length ? +codeStr[i] : 0;
      if (v === w.value) return;
      let steps = (v - w.value + 10) % 10;   // 一律往前轉
      w.value = v;
      const a0 = w.g.rotation.x, a1 = w.angle + (steps * Math.PI * 2) / 10;
      w.angle = a1;
      tween(dur + steps * 0.03, (k) => { w.g.rotation.x = a0 + (a1 - a0) * k; }, easeOut);
    });
  }

  // ================= 三位嫌疑人立牌（卡通造型） =================
  const SUSPECT_IDS = ["lin", "zhou", "xu"];
  const suspects = {};
  function makeSuspect(o) {
    const g = new THREE.Group();
    const body = new THREE.Group();
    g.add(body);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.5, 0.07, 28), M.darkWood);
    base.position.y = 0.035;
    g.add(base);
    const skin = std(0xf6d3b5, 0.7);
    [-0.12, 0.12].forEach((x) => {
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.4, 4, 10), std(o.pants));
      leg.position.set(x, 0.33, 0);
      body.add(leg);
    });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.42, 6, 16), std(o.shirt));
    torso.position.y = 0.92;
    body.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 24, 18), skin);
    head.position.y = 1.5;
    body.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.315, 24, 18, 0, Math.PI * 2, 0, Math.PI * 0.55), std(o.hair, 0.8));
    hair.position.y = 1.52;
    hair.rotation.x = -0.25;
    body.add(hair);
    if (o.longHair) {
      const back = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.35, 4, 12), std(o.hair, 0.8));
      back.position.set(0, 1.28, -0.16);
      body.add(back);
    }
    [-0.1, 0.1].forEach((x) => {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), M.black);
      eye.position.set(x, 1.52, 0.27);
      body.add(eye);
      const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), std(0xf29a9a));
      cheek.position.set(x * 1.5, 1.44, 0.26);
      cheek.scale.set(1, 0.6, 0.4);
      body.add(cheek);
    });
    const handMat = o.gloves ? std(0xf8f8f4, 0.9) : skin;
    [-1, 1].forEach((sd) => {
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.38, 4, 10), std(o.shirt));
      arm.position.set(sd * 0.33, 0.95, 0.1);
      arm.rotation.set(-0.9, 0, sd * 0.35);
      body.add(arm);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(o.gloves ? 0.095 : 0.08, 12, 10), handMat);
      hand.position.set(sd * 0.2, 0.88, 0.33);
      body.add(hand);
    });
    o.prop(body);
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTex(o.name), depthTest: false, transparent: true }));
    label.scale.set(0.95, 0.27, 1);
    label.position.y = 2.05;
    label.renderOrder = 10;
    g.add(label);
    g.userData = { body, phase: Math.random() * 6 };
    return g;
  }
  const bookTex = canvasTex(128, 160, (g, w, h) => {
    g.fillStyle = "#7a2e2a"; g.fillRect(0, 0, w, h);
    g.strokeStyle = "#e0c27a"; g.lineWidth = 5; g.strokeRect(8, 8, w - 16, h - 16);
    g.fillStyle = "#f2dc9a"; g.textAlign = "center"; g.font = `bold 34px ${FONT}`;
    g.fillText("校史", w / 2, 80); g.font = `20px ${FONT}`; g.fillText("六十年", w / 2, 116);
  });
  const SUSPECT_X = [-2.5, 0, 2.5];
  const SUSPECT_Z = -4.3;
  const defs = [
    { id: "lin", name: "林知夏", shirt: 0xc0485a, pants: 0x2f3550, hair: 0x1c1416, longHair: true,
      prop: (b) => { const pc = std(0xe8dcc0); const bk = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.44, 0.07), [pc, pc, pc, pc, new THREE.MeshStandardMaterial({ map: bookTex }), std(0x7a2e2a)]); bk.position.set(0, 0.95, 0.36); bk.rotation.x = -0.25; b.add(bk); } },
    { id: "zhou", name: "周以衡", shirt: 0x3a68a8, pants: 0x3a3a3a, hair: 0x4a2e1c,
      prop: (b) => {
        const nb = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.36, 0.04), std(0xf2efe6)); nb.position.set(0.25, 0.9, 0.36); nb.rotation.set(-0.3, 0, -0.2); b.add(nb);
        const cam = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.18, 0.12), std(0x1b1b1f, 0.4)); cam.position.set(-0.12, 1.08, 0.31); b.add(cam);
        const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 16), std(0x3a3d44, 0.3)); lens.rotation.x = Math.PI / 2; lens.position.set(-0.12, 1.08, 0.41); b.add(lens);
      } },
    { id: "xu", name: "許明澄", shirt: 0x7a7e84, pants: 0x262a33, hair: 0x221a14, gloves: true,
      prop: (b) => { const fd = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 0.04), std(0xd9b46a)); fd.position.set(0.05, 0.9, 0.38); fd.rotation.x = -0.35; b.add(fd); } },
  ];
  defs.forEach((d, i) => {
    const s = makeSuspect(d);
    s.position.set(SUSPECT_X[i], 0, SUSPECT_Z);
    s.traverse((m) => { if (m.isMesh) m.castShadow = !IS_MOBILE; });
    library.add(s);
    suspects[d.id] = s;
  });
  const suspectSpot = new THREE.SpotLight(0xfff0c8, 0, 9, 0.35, 0.6, 1.2);
  suspectSpot.position.set(0, 4.6, -2.2);
  suspectSpot.target.position.set(0, 1, SUSPECT_Z);
  scene.add(suspectSpot, suspectSpot.target);

  // ================= 白天的太難大學校園 =================
  const campus = new THREE.Group();
  scene.add(campus);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), M.grass);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  campus.add(ground);
  const plaza = new THREE.Mesh(new THREE.PlaneGeometry(22, 38), M.paving);
  plaza.rotation.x = -Math.PI / 2;
  plaza.position.set(0, 0, FZ + 3 + 19);
  campus.add(plaza);
  const road = new THREE.Mesh(new THREE.PlaneGeometry(10, 120), std(0x8f8a80, 1));
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, -0.01, 105);
  campus.add(road);
  // 校門與「60 週年校慶」布條
  const GATE_Z = 44;
  for (const x of [-7.5, 7.5]) {
    box(1.2, 7, 1.2, M.stone, x, 3.5, GATE_Z, campus);
    for (let k = 0; k < 5; k++) {   // 氣球
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.45, 14, 10), std(pick([0xff5a6e, 0xffc93c, 0x4cc9f0, 0x7ae582, 0xb388ff]), 0.4));
      b.position.set(x + rnd(-0.9, 0.9), 7.6 + rnd(0, 1.4), GATE_Z + rnd(-0.6, 0.6));
      b.scale.y = 1.2;
      campus.add(b);
    }
  }
  box(16.4, 0.9, 1.0, M.stone, 0, 7.2, GATE_Z, campus);
  const bannerTex = canvasTex(2048, 400, (g, w, h) => {
    const grd = g.createLinearGradient(0, 0, w, 0);
    grd.addColorStop(0, "#c0392b"); grd.addColorStop(0.5, "#e74c3c"); grd.addColorStop(1, "#c0392b");
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    g.strokeStyle = "#ffd36a"; g.lineWidth = 20; g.strokeRect(20, 20, w - 40, h - 40);
    g.fillStyle = "#fff4c2"; g.textAlign = "center"; g.textBaseline = "middle"; g.font = `bold 192px ${FONT}`;
    g.fillText("太難大學 60 週年校慶", w / 2, h / 2 + 8);
  }, null, true);
  const banner = plane(14, 2.4, new THREE.MeshStandardMaterial({ map: bannerTex, side: THREE.DoubleSide, roughness: 0.8 }), 0, 5.4, GATE_Z + 0.55, 0, campus);
  // 大大的「60」立牌
  const sixty = plane(7, 5, new THREE.MeshStandardMaterial({ transparent: true, side: THREE.DoubleSide, map: canvasTex(1024, 720, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = "#ffd36a"; g.strokeStyle = "#c0392b"; g.lineWidth = 28; g.textAlign = "center"; g.textBaseline = "middle";
    g.font = `bold 520px ${FONT}`; g.strokeText("60", w / 2, h / 2 - 40); g.fillText("60", w / 2, h / 2 - 40);
    g.font = `bold 112px ${FONT}`; g.fillStyle = "#c0392b"; g.fillText("週年快樂", w / 2, h - 80);
  }, null, true) }), -15, 3.0, GATE_Z - 4, 0.35, campus);
  box(6, 0.5, 1.2, std(0xd94f4f), -15, 0.25, GATE_Z - 4.2, campus);
  // 彩旗（橫越廣場）
  const flagGeo = new THREE.BufferGeometry();
  flagGeo.setAttribute("position", new THREE.Float32BufferAttribute([-0.25, 0, 0, 0.25, 0, 0, 0, -0.55, 0], 3));
  flagGeo.computeVertexNormals();
  const flagColors = [0xff5a6e, 0xffc93c, 0x4cc9f0, 0x7ae582, 0xb388ff, 0xff9f43];
  const FLAG_ROWS = [14, 22, 30, 38];
  const flags = new THREE.InstancedMesh(flagGeo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), FLAG_ROWS.length * 34);
  {
    const m4 = new THREE.Matrix4(), c = new THREE.Color();
    let n = 0;
    FLAG_ROWS.forEach((z) => {
      for (let i = 0; i < 34; i++) {
        const x = -10 + i * 0.6;
        const y = 5.2 - Math.sin((i / 33) * Math.PI) * 0.9;
        m4.makeTranslation(x, y, z);
        flags.setMatrixAt(n, m4);
        flags.setColorAt(n, c.setHex(flagColors[i % flagColors.length]));
        n++;
      }
      box(0.15, 5.4, 0.15, M.white, -10.3, 2.7, z, campus);
      box(0.15, 5.4, 0.15, M.white, 10.3, 2.7, z, campus);
    });
  }
  campus.add(flags);
  // 園遊會攤位
  let sodaStall = null, sodaFog = null, sodaCups = [];
  function decorateSoda(g, side) {
    // 杯子＋不斷滾落的乾冰白煙（在攤位本地座標）
    const cups = new THREE.Group();
    for (let i = 0; i < 5; i++) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.07, 0.22, 10), std(0xf4f7fb, 0.4));
      cup.position.set(-0.7 + i * 0.35, 1.12, 0.35);
      cups.add(cup);
      const drink = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.04, 10),
        new THREE.MeshStandardMaterial({ color: 0x7ad3ff, transparent: true, opacity: 0.7, emissive: 0x9ee7ff, emissiveIntensity: 0.2 }));
      drink.position.set(-0.7 + i * 0.35, 1.2, 0.35);
      cups.add(drink);
    }
    g.add(cups);
    sodaCups = cups.children;
    const N = 160;
    const pos = new Float32Array(N * 3), vel = new Float32Array(N * 3), life = new Float32Array(N);
    for (let i = 0; i < N; i++) { life[i] = Math.random(); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const fog = new THREE.Points(geo, new THREE.PointsMaterial({
      size: 0.22, map: dotTex(), color: 0xffffff, transparent: true, opacity: 0.7,
      depthWrite: false, blending: THREE.AdditiveBlending
    }));
    fog.position.set(0, 1.25, 0.4);
    g.add(fog);
    sodaFog = { pos, vel, life, geo, mesh: fog, N };
    return g;
  }
  const STALLS = [["烤香腸", 0xe74c3c], ["棉花糖", 0xff8fb1], ["乾冰汽水", 0x3fa7d6], ["章魚燒", 0xf39c12], ["珍珠奶茶", 0x8e5a3c], ["套圈圈", 0x27ae60], ["射氣球", 0x9b59b6], ["校慶紀念品", 0xd35400]];
  const stallSpots = [];
  const stallSigns = [];
  const stallObstacles = [];
  const camBlockers = [];
  const spotGlows = [];
  function blockCam(m) { if (m) camBlockers.push(m); }
  blockCam(ceil);
  blockCam(beams);
  blockCam(exterior);
  blockCam(banner);
  STALLS.forEach(([name, col], i) => {
    const side = i % 2 ? 1 : -1;
    const z = 14 + Math.floor(i / 2) * 6.5;
    const x = side * 8.3;
    const g = new THREE.Group();
    box(3.2, 1.0, 1.2, std(0xf5efe0, 0.8), 0, 0.5, 0, g);
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.12, 2.4), new THREE.MeshStandardMaterial({ map: stripeTex("#" + col.toString(16).padStart(6, "0"), "#ffffff"), roughness: 0.8 }));
    canopy.position.set(0, 2.6, -0.3);
    canopy.rotation.x = 0.12;
    g.add(canopy);
    blockCam(canopy);
    for (const [px, pz] of [[-1.7, 0.8], [1.7, 0.8], [-1.7, -1.4], [1.7, -1.4]]) box(0.08, 2.6, 0.08, M.white, px, 1.3, pz, g);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.95), new THREE.MeshBasicMaterial({ map: signTex(name, "#" + col.toString(16).padStart(6, "0"), "#ffffff", 1024, 256, 140), side: THREE.DoubleSide, toneMapped: false }));
    sign.position.set(0, 2.4, 1.05);
    g.add(sign);
    stallSigns.push(sign);
    blockCam(sign);
    const glow = new THREE.Mesh(new THREE.RingGeometry(0.7, 1.05, 24), new THREE.MeshBasicMaterial({ color: name === "乾冰汽水" ? 0x9ad7ff : 0xffe08a, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    glow.rotation.x = -Math.PI / 2;
    glow.position.set(x - side * 1.6, 0.06, z);
    campus.add(glow);
    spotGlows.push({ mesh: glow, x: x, z: z, name, id: ["sausage","cotton","soda","takoyaki","boba","rings","darts","souvenir"][i] });
    g.position.set(x, 0, z);
    g.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
    campus.add(g);
    blockCam(g);
    stallSpots.push(new V3(x - side * 2.2, 0, z));
    stallObstacles.push({ x, z, hx: 0.9, hz: 1.8 });
    if (name === "乾冰汽水") sodaStall = decorateSoda(g, side);
  });
  stallObstacles.push({ x: 4.0, z: 8.5, hx: 1.0, hz: 0.5 });
  // 其他校舍與樹
  const bldMat = (c) => new THREE.MeshStandardMaterial({ map: windowsTex(6, 4, c), roughness: 0.9 });
  [[-38, 6, 14, 10, 22, "#e8dcc6"], [-34, -30, 24, 12, 14, "#f0e4cc"], [26, -34, 20, 14, 16, "#e2d6c0"], [-60, 40, 18, 9, 18, "#ecdcc0"], [70, -10, 16, 10, 28, "#e9dfcf"]].forEach(([x, z, w, h, d, c]) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bldMat(c));
    b.position.set(x, h / 2, z);
    campus.add(b);
    blockCam(b);
    const roofBlk = box(w + 0.6, 0.5, d + 0.6, std(0x8a4a3a), x, h + 0.25, z, campus);
    blockCam(roofBlk);
  });
  {
    const N = IS_MOBILE ? 28 : 120;
    const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.25, 2, 6), std(0x6b4a2a), N);
    const crowns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.5, 0), std(0x4f9a46, 0.9, { flatShading: true }), N);
    const m4 = new THREE.Matrix4(), c = new THREE.Color();
    let n = 0;
    while (n < N) {
      const x = rnd(-90, 100), z = rnd(-60, 110);
      if (Math.abs(x) < 13 && z > -10 && z < 60) continue;               // 圖書館與廣場
      if (x > 10 && x < 76 && z > -2 && z < 44) continue;               // 運動場
      if (Math.abs(x) < 6) continue;                                    // 道路
      const s = rnd(0.8, 1.4);
      m4.makeScale(s, s, s).setPosition(x, s, z);
      trunks.setMatrixAt(n, m4);
      m4.makeScale(s, s * 1.1, s).setPosition(x, 2.3 * s + 0.6, z);
      crowns.setMatrixAt(n, m4);
      crowns.setColorAt(n, c.setHex(pick([0x4f9a46, 0x5aa84e, 0x3f8a3c, 0x6bb35a])));
      n++;
    }
    campus.add(trunks, crowns);
  }
  // 圖書館前的佈告欄
  {
    const b = new THREE.Group();
    box(1.6, 1.8, 0.08, std(0x5a3a22), 0, 1.2, 0, b);
    const paper = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.4), new THREE.MeshBasicMaterial({
      map: canvasTex(512, 560, (g, w, h) => {
        g.fillStyle = "#f6edcf"; g.fillRect(0, 0, w, h);
        g.fillStyle = "#8b2a20"; g.font = `bold 42px ${FONT}`; g.textAlign = "center";
        g.fillText("校園公告", w / 2, 70);
        g.fillStyle = "#3a2a18"; g.font = `28px ${FONT}`; g.textAlign = "left";
        ["・園遊會 10:00－16:00", "・運動會下午開幕", "・手稿展覽 已暫停開放"].forEach((t, i) => g.fillText(t, 40, 160 + i * 70));
      }, null, true)
    }));
    paper.position.set(0, 1.2, 0.05); b.add(paper);
    b.position.set(4.0, 0, 8.5);
    campus.add(b);
  }
  // 熱鬧的運動場
  const FIELD = new V3(43, 0, 20);
  {
    const stadium = (hw, hr) => {   // 跑道外形：兩條直道＋兩個半圓
      const s = new THREE.Shape();
      s.moveTo(-hw, -hr);
      s.lineTo(hw, -hr);
      s.absarc(hw, 0, hr, -Math.PI / 2, Math.PI / 2, false);
      s.lineTo(-hw, hr);
      s.absarc(-hw, 0, hr, Math.PI / 2, Math.PI * 1.5, false);
      return s;
    };
    const outer = stadium(16, 15), inner = stadium(16, 11);
    const ring = outer.clone ? outer : outer;
    ring.holes.push(new THREE.Path(inner.getPoints(40).reverse()));
    const trackMesh = new THREE.Mesh(new THREE.ShapeGeometry(ring, 40), M.track);
    trackMesh.rotation.x = -Math.PI / 2;
    trackMesh.position.set(FIELD.x, 0.02, FIELD.z);
    campus.add(trackMesh);
    const infield = new THREE.Mesh(new THREE.ShapeGeometry(stadium(16, 11), 40), new THREE.MeshStandardMaterial({ map: canvasTex(256, 128, (g, w, h) => {
      for (let x = 0; x < w; x += 32) { g.fillStyle = (x / 32) % 2 ? "#5fae4a" : "#6cbb55"; g.fillRect(x, 0, 32, h); }
      g.strokeStyle = "#ffffff"; g.lineWidth = 3; g.strokeRect(30, 20, w - 60, h - 40); g.beginPath(); g.moveTo(w / 2, 20); g.lineTo(w / 2, h - 20); g.stroke();
      g.beginPath(); g.arc(w / 2, h / 2, 16, 0, Math.PI * 2); g.stroke();
    }), roughness: 1 }));
    infield.geometry.computeBoundingBox();
    { // 讓貼圖對齊場地
      const uv = infield.geometry.attributes.uv, pos = infield.geometry.attributes.position;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + 27) / 54, (pos.getY(i) + 11) / 22);
    }
    infield.rotation.x = -Math.PI / 2;
    infield.position.set(FIELD.x, 0.03, FIELD.z);
    campus.add(infield);
    for (let l = 1; l < 4; l++) {   // 白色跑道線
      const pts = stadium(16, 11 + l).getPoints(60).map((p) => new V3(p.x + FIELD.x, 0.05, -p.y + FIELD.z));
      campus.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xffffff })));
    }
    // 看台
    for (let r = 0; r < 4; r++) box(30, 0.5, 1.0, std(0xb8bcc4), FIELD.x, 0.25 + r * 0.5, FIELD.z + 16.5 + r * 1.0, campus);
    const tent = new THREE.Mesh(new THREE.BoxGeometry(8, 0.2, 4), new THREE.MeshStandardMaterial({ map: stripeTex("#1f6feb", "#ffffff") }));
    tent.position.set(FIELD.x - 22, 3, FIELD.z);
    campus.add(tent);
    for (const [px, pz] of [[-3.8, -1.8], [3.8, -1.8], [-3.8, 1.8], [3.8, 1.8]]) box(0.1, 3, 0.1, M.white, FIELD.x - 22 + px, 1.5, FIELD.z + pz, campus);
  }
  // 低多邊形人群（廣場、攤位、看台、跑道上的跑者）
  const people = [];
  const P_N = IS_MOBILE ? 32 : 96;
  const bodyGeo = new THREE.CapsuleGeometry(0.22, 0.6, 2, 6);
  const headGeo = new THREE.IcosahedronGeometry(0.2, 0);
  const crowdBodies = new THREE.InstancedMesh(bodyGeo, std(0xffffff, 0.8, { flatShading: true }), P_N);
  const crowdHeads = new THREE.InstancedMesh(headGeo, std(0xf3cfb0, 0.8, { flatShading: true }), P_N);
  {
    const c = new THREE.Color();
    const shirtCols = [0xe74c3c, 0x3498db, 0xf1c40f, 0x2ecc71, 0x9b59b6, 0xffffff, 0xff8fb1, 0x1abc9c, 0x34495e];
    for (let i = 0; i < P_N; i++) {
      let kind, p;
      const r = i / P_N;
      if (r < 0.28) {
        kind = "plaza";
        let x = rnd(-6, 6);
        if (Math.abs(x) < 4.2) x = (x < 0 ? -1 : 1) * rnd(4.2, 6.2);
        p = new V3(x, 0, rnd(12, 42));
      } else if (r < 0.4) {
        kind = "stall";
        const s = pick(stallSpots);
        const side = s.x < 0 ? -1 : 1;
        // 站在攤位側面／後方，不要堵在攤位正前方走道
        p = new V3(s.x + side * 1.8 + rnd(-0.25, 0.25), 0, s.z + (Math.random() < 0.5 ? -2.4 : 2.4));
      }
      else if (r < 0.8) { kind = "stand"; const row = (Math.random() * 4) | 0; p = new V3(FIELD.x + rnd(-14, 14), 0.5 + row * 0.5, FIELD.z + 16.5 + row); }
      else if (r < 0.9) { kind = "run"; p = new V3(); }
      else { kind = "field"; p = new V3(FIELD.x + rnd(-14, 14), 0, FIELD.z + rnd(-8, 8)); }
      people.push({ kind, p, ph: Math.random() * 6, lane: 11.5 + Math.random() * 3, speed: rnd(0.05, 0.09), t: Math.random() });
      crowdBodies.setColorAt(i, c.setHex(pick(shirtCols)));
    }
  }
  campus.add(crowdBodies, crowdHeads);
  crowdBodies.raycast = crowdHeads.raycast = function () {};
  const tmpM = new THREE.Matrix4();
  function stadiumPoint(t, hr) {   // t: 0..1 沿著跑道一圈
    const hw = 16, L = 4 * hw + 2 * Math.PI * hr;
    let d = (t % 1) * L;
    if (d < 2 * hw) return [-hw + d, -hr];
    d -= 2 * hw;
    if (d < Math.PI * hr) { const a = -Math.PI / 2 + d / hr; return [hw + Math.cos(a) * hr, Math.sin(a) * hr]; }
    d -= Math.PI * hr;
    if (d < 2 * hw) return [hw - d, hr];
    d -= 2 * hw;
    const a = Math.PI / 2 + d / hr;
    return [-hw + Math.cos(a) * hr, Math.sin(a) * hr];
  }
  function updateCrowd(dt) {
    people.forEach((o, i) => {
      let x = o.p.x, y = o.p.y, z = o.p.z;
      if (o.kind === "run") {
        o.t += o.speed * dt;
        const [px, py] = stadiumPoint(o.t, o.lane);
        x = FIELD.x + px; z = FIELD.z - py;
        y = Math.abs(Math.sin(clockT * 9 + o.ph)) * 0.15;
      } else if (o.kind === "stand") {
        y += Math.max(0, Math.sin(clockT * 3 + o.ph)) * 0.18;   // 看台上加油
      } else if (o.kind === "field") {
        x += Math.sin(clockT * 0.8 + o.ph) * 2; z += Math.cos(clockT * 0.6 + o.ph) * 1.5;
      } else {
        x += Math.sin(clockT * 0.4 + o.ph) * 0.4; y += Math.abs(Math.sin(clockT * 2 + o.ph)) * 0.05;
      }
      tmpM.makeTranslation(x, y + 0.52, z);
      crowdBodies.setMatrixAt(i, tmpM);
      tmpM.makeTranslation(x, y + 1.12, z);
      crowdHeads.setMatrixAt(i, tmpM);
    });
    crowdBodies.instanceMatrix.needsUpdate = true;
    crowdHeads.instanceMatrix.needsUpdate = true;
  }
  updateCrowd(0);
  let outdoors = true;   // 在室外時才畫整個校園
  function setOutdoors(on) {
    outdoors = on;
    campus.visible = on;
    exterior.visible = on;
    backdrop.visible = !on;
  }

  // ================= 特效粒子 =================
  const dot = dotTex();
  const DUST_N = IS_MOBILE ? 24 : 120;
  const dustPos = new Float32Array(DUST_N * 3);
  const dustSeed = new Float32Array(DUST_N);
  for (let i = 0; i < DUST_N; i++) {
    dustPos.set([rnd(-2, RX - 0.5), rnd(0.8, 3.8), winCx + rnd(-2.5, 2.5)], i * 3);
    dustSeed[i] = Math.random() * 10;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ size: 0.04, map: dot, color: 0xfff0c8, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending }));
  library.add(dust);

  const SPARK_N = 160;
  const sparkPos = new Float32Array(SPARK_N * 3).fill(-99);
  const sparkVel = new Float32Array(SPARK_N * 3);
  const sparkLife = new Float32Array(SPARK_N);
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute("position", new THREE.BufferAttribute(sparkPos, 3));
  const sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ size: 0.09, map: dot, color: 0xffcf5a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  scene.add(sparks);
  let sparkNext = 0;
  function burst(p, n = 30, up = 2.2, spread = 1) {
    for (let k = 0; k < n; k++) {
      const i = sparkNext++ % SPARK_N;
      sparkPos.set([p.x + rnd(-0.1, 0.1) * spread, p.y + 0.05, p.z + rnd(-0.1, 0.1) * spread], i * 3);
      sparkVel.set([rnd(-1, 1) * spread, rnd(0.6, up), rnd(-1, 1) * spread], i * 3);
      sparkLife[i] = rnd(0.7, 1.3);
    }
  }
  const glowLight = new THREE.PointLight(0xffc860, 0, 4, 1.5);
  scene.add(glowLight);

  // ================= 卡牌 =================
  const CARD = { w: 1.0, h: 0.7, gx: 0.14, gz: 0.14 };
  const cardGeo = new THREE.PlaneGeometry(CARD.w, CARD.h);
  const edgeGeo = new THREE.BoxGeometry(CARD.w * 0.98, 0.008, CARD.h * 0.98);
  const edgeMat = std(0xe9dcbc, 0.9);
  const blankFront = canvasTex(256, 180, (g, w, h) => paperBg(g, w, h), null, true);
  let cards = [];
  let portrait = true;
  let lastLayoutW = 0, lastLayoutH = 0;
  let firstSync = true;
  const cardRoot = new THREE.Group();
  library.add(cardRoot);

  function gridInfo(n) {
    const cols = portrait ? 4 : 6;
    const rows = Math.ceil(n / cols);
    const W = cols * CARD.w + (cols - 1) * CARD.gx;
    const D = rows * CARD.h + (rows - 1) * CARD.gz;
    return { cols, rows, W, D, cx: 0.25, cz: 0.35 };
  }
  function cardHome(i, n) {
    const gi = gridInfo(n);
    const c = i % gi.cols, r = Math.floor(i / gi.cols);
    return new V3(gi.cx - gi.W / 2 + CARD.w / 2 + c * (CARD.w + CARD.gx), TABLE_Y + 0.012, gi.cz - gi.D / 2 + CARD.h / 2 + r * (CARD.h + CARD.gz));
  }
  function rebuildCards(n) {
    cards.forEach((c) => cardRoot.remove(c.group));
    cards = [];
    for (let i = 0; i < n; i++) {
      const group = new THREE.Group();
      const inner = new THREE.Group();
      group.add(inner);
      const back = new THREE.Mesh(cardGeo, new THREE.MeshBasicMaterial({ map: backTex(i + 1) }));
      back.rotation.x = -Math.PI / 2;
      back.position.y = 0.006;
      const front = new THREE.Mesh(cardGeo, new THREE.MeshBasicMaterial({ map: blankFront }));
      front.rotation.x = Math.PI / 2;
      front.position.y = -0.006;
      const edge = new THREE.Mesh(edgeGeo, edgeMat);
      back.castShadow = !IS_MOBILE;
      back.userData.index = front.userData.index = i;
      inner.add(back, front, edge);
      group.position.copy(cardHome(i, n));
      cardRoot.add(group);
      cards.push({ i, group, inner, back, front, state: "down", text: null, matchedName: null, queue: Promise.resolve(), merging: false });
    }
    firstSync = true;
  }
  function relayoutCards() {
    cards.forEach((c, i) => { if (!c.merging) c.group.position.copy(cardHome(i, cards.length)); });
  }
  let busyCount = 0;
  function enqueue(card, fn) {
    busyCount++;
    card.queue = card.queue.then(fn).catch(() => {}).then(() => { busyCount--; });
    return card.queue;
  }
  function flipCard(card, up, dur = 0.5) {
    const from = card.inner.rotation.x, to = up ? Math.PI : 0;
    if (Math.abs(from - to) < 1e-3) return Promise.resolve();
    return tween(dur, (k) => {
      card.inner.rotation.x = from + (to - from) * k;
      card.inner.position.y = Math.sin(k * Math.PI) * 0.32;
    });
  }
  function shakeCard(card) {
    return tween(0.5, (k) => { card.inner.position.x = Math.sin(k * Math.PI * 7) * 0.08 * (1 - k); card.inner.rotation.z = Math.sin(k * Math.PI * 7) * 0.05 * (1 - k); }, (k) => k)
      .then(() => { card.inner.position.x = 0; card.inner.rotation.z = 0; });
  }
  function setFront(card, tex) {
    card.front.material.map = tex;
    card.front.material.needsUpdate = true;
  }

  // ================= 鏡頭 =================
  const cam = { pos: new V3(0, 40, 90), target: new V3(0, 0, 20) };
  let screenName = "home";
  let scripted = false;
  let cinematic = false;
  let insets = { top: 0, bottom: 0, right: 0 };
  let vp = { W: 1, H: 1, Wf: 1, Hf: 1, availW: 1, availH: 1 };
  let lightMode = "normal";
  let caseFocus = false;

  function layoutSize() {
    // 用 layout viewport，不用 visualViewport：後者會隨網址列／鍵盤縮放。
    return { w: Math.max(1, window.innerWidth || (window.visualViewport && visualViewport.width) || 1),
             h: Math.max(1, window.innerHeight || (window.visualViewport && visualViewport.height) || 1) };
  }
  function readDevicePortrait(force) {
    const typ = (typeof screen !== "undefined" && screen.orientation && screen.orientation.type) || "";
    const { w, h } = layoutSize();
    // 真實旋轉：優先相信 screen.orientation / window.orientation，但若與目前視窗明顯矛盾（例如 Playwright 桌面 Chrome
    // 回報 landscape-primary、視窗卻是 390×844），改信視窗比例。
    let hinted = null;
    if (typ.startsWith("portrait")) hinted = true;
    else if (typ.startsWith("landscape")) hinted = false;
    else if (typeof window.orientation === "number") hinted = Math.abs(window.orientation) !== 90;
    const clearPortrait = h > w * 1.15;
    const clearLandscape = w > h * 1.15;
    if (hinted === true && !clearLandscape) return true;
    if (hinted === false && !clearPortrait) return false;
    if (force || lastLayoutW === 0) {
      if (clearLandscape) return false;
      return true;   // 接近正方形時維持直式，字才看得清
    }
    if (portrait && clearLandscape) return false;
    if (!portrait && clearPortrait) return true;
    return portrait;
  }
  function syncOrientation(reason) {
    const { w, h } = layoutSize();
    // 只有寬度明顯改變（旋轉、視窗真的變橫）才考慮改牌陣；高度單獨變＝網址列／鍵盤。
    if (reason !== "orientation" && lastLayoutW && Math.abs(w - lastLayoutW) < 16) {
      lastLayoutH = h;
      return false;
    }
    const next = readDevicePortrait(reason === "orientation" || reason === "init");
    lastLayoutW = w;
    lastLayoutH = h;
    if (next !== portrait) {
      portrait = next;
      relayoutCards();
      return true;
    }
    return false;
  }
  let canvasLock = { w: 0, h: 0 };
  function measureViewport() {
    const w = Math.max(1, Math.round(window.innerWidth || document.documentElement.clientWidth || 1));
    const h = Math.max(1,
      Math.round(window.innerHeight || 0),
      Math.round((window.visualViewport && visualViewport.height) || 0),
      Math.round(document.documentElement.clientHeight || 0)
    );
    return { w, h };
  }
  function canvasSize(force) {
    const { w, h } = measureViewport();
    // 寬度明顯改變或真的旋轉：重鎖畫布。高度單獨變（網址列／工具列）維持上一格尺寸，避免 3D 來回跳。
    if (force || !canvasLock.w || Math.abs(w - canvasLock.w) >= 16) {
      canvasLock = { w, h };
      return canvasLock;
    }
    return canvasLock;
  }
  let lastInsetKey = "";
  function applyViewport(force) {
    const { w: W, h: H } = canvasSize(!!force);
    const ins = cinematic ? { top: 0, bottom: 0, right: 0 } : insets;
    const insetKey = W + "x" + H + ":" + ins.top + "," + ins.bottom + "," + (ins.right || 0) + "," + cinematic + "," + screenName;
    if (!force && insetKey === lastInsetKey) return;
    lastInsetKey = insetKey;
    renderer.setSize(W, H, false);
    const el = renderer.domElement;
    el.style.position = "fixed";
    el.style.left = "0px";
    el.style.top = "0px";
    el.style.width = W + "px";
    el.style.height = H + "px";
    const top = Math.min(ins.top, H * 0.7), bot = Math.min(ins.bottom, H * 0.85), right = Math.min(ins.right || 0, W * 0.5);
    const availH = Math.max(H * 0.18, H - top - bot);
    const availW = Math.max(W * 0.3, W - right);
    const yc = top + availH / 2, xc = availW / 2;
    let Hf, oy, Wf, ox;
    if (yc >= H / 2) { Hf = 2 * yc; oy = 0; } else { Hf = 2 * (H - yc); oy = Hf - H; }
    if (xc >= W / 2) { Wf = 2 * xc; ox = 0; } else { Wf = 2 * (W - xc); ox = Wf - W; }
    camera.fov = cinematic || screenName === "home" || screenName === "lobby" ? 55 : 42;
    camera.aspect = Wf / Hf;
    camera.setViewOffset(Wf, Hf, ox, oy, W, H);
    camera.updateProjectionMatrix();
    vp = { W, H, Wf, Hf, availW, availH, ox, oy };
    // 直／橫牌桌不在這裡決定：網址列、鍵盤、工具列改變 visualViewport 時不可改 4×6／6×4。
    if (screenName === "game" && !scripted && !openingToken && cards.length) {
      const tv = tableView();
      cam.pos.copy(tv.pos);
      cam.target.copy(tv.target);
    }
  }
  function fitDist(wWorld, hWorld) {
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const d1 = (hWorld * vp.Hf) / (2 * t * vp.availH * 0.84);
    const d2 = (wWorld * vp.Hf) / (2 * t * vp.availW * 0.86);
    return Math.max(d1, d2);
  }
  function viewFrom(target, dir, w, h) {
    const d = dir.clone().normalize();
    return { pos: target.clone().add(d.multiplyScalar(fitDist(w, h))), target };
  }
  function tableView() {
    const gi = gridInfo(Math.max(cards.length, 24));
    const e = THREE.MathUtils.degToRad(portrait ? 72 : 62);
    const target = new V3(gi.cx, TABLE_Y, gi.cz + 0.1);
    return viewFrom(target, new V3(0, Math.sin(e), Math.cos(e)), gi.W + 0.7, gi.D * Math.sin(e) + 0.8);
  }
  function tableViewFocused() {
    // 固定俯視整桌（6×4 或 4×6）。翻牌時只稍微拉近，但一定要把 24 張都留在畫面裡。
    const tv = tableView();
    const up = cards.filter((c) => c.state === "up" && !c.merging);
    if (!up.length) return tv;
    const c = new V3();
    up.forEach((x) => c.add(x.group.position));
    c.divideScalar(up.length);
    const target = tv.target.clone().lerp(c, 0.06);
    return { pos: target.clone().add(tv.pos.clone().sub(tv.target).multiplyScalar(0.97)), target };
  }
  function safeView() {
    const c = safeFrontCenter();
    const out = new V3(0, 0, 1).applyQuaternion(safe.quaternion);
    return viewFrom(c, out.add(new V3(-0.1, 0.18, 0)), 1.9, 2.2);
  }
  function suspectsView() {
    return viewFrom(new V3(0, 1.1, SUSPECT_Z), new V3(0, 0.3, 1), portrait ? 6.2 : 7.4, 2.4);
  }
  function suspectClose(i, wide = 1) {
    const sx = SUSPECT_X[i];
    return viewFrom(new V3(sx, 1.2, SUSPECT_Z), new V3(0.28, 0.24, 1), 2.2 * wide, 2.6 * wide);
  }
  function caseView() {
    const t = caseTop().add(new V3(0, 0.15, 0));
    const out = new V3(0.35, 0.55, 1).applyAxisAngle(new V3(0, 1, 0), 0.35);
    return viewFrom(t, out, 1.9, 1.6);
  }
  function orbitView() {   // 首頁／等待室：白天校園上空慢慢繞
    const a = clockT * 0.04;
    return { pos: new V3(Math.sin(a) * 46, 26, 30 + Math.cos(a) * 46), target: new V3(6, 0, 18) };
  }
  function goalView() {
    switch (screenName) {
      case "game": return tableViewFocused();
      case "safe": return safeView();
      case "accuse": return suspectsView();
      case "end": return caseView();
      default: return orbitView();
    }
  }
  let camGen = 0;
  function camTo(pos, target, dur, ease = easeInOut, token = null) {
    const gen = ++camGen;          // 後一次運鏡會作廢前一次，避免翻牌／配對疊在一起把鏡頭帶跑
    const p0 = cam.pos.clone(), t0 = cam.target.clone();
    const p1 = pos.clone(), t1 = target.clone();
    return tween(dur, (k) => {
      if (token && token.cancel) return;
      if (gen !== camGen) return;
      cam.pos.lerpVectors(p0, p1, k);
      cam.target.lerpVectors(t0, t1, k);
    }, ease, token);
  }
  function snapTable() {
    if (screenName !== "game") return;
    const tv = tableView();
    camGen++;
    cam.pos.copy(tv.pos);
    cam.target.copy(tv.target);
  }
  function screenPos(p) {
    const v = p.clone().project(camera);
    const r = renderer.domElement.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }

  let seqChain = Promise.resolve();
  let seqRunning = 0;
  function runSeq(fn) {
    seqRunning++;
    const p = seqChain.then(fn).catch((e) => console.warn(e)).then(() => { seqRunning--; if (!seqRunning) scripted = false; });
    seqChain = p;
    return p;
  }
  function setCinematic(on) {
    cinematic = on;
    document.body.classList.toggle("cinematic", on);
    applyViewport();
  }

  // ================= 開場：校園 → 舊圖書館 → 展示櫃 → 嫌疑人介紹 =================
  const skipBtn = document.getElementById("btn-skip-opening");
  let openingToken = null, accuseToken = null, endingToken = null, realizeToken = null;
  let advanceSuspect = null;
  let stage = "";
  function showSkip(label) {
    if (!skipBtn) return;
    skipBtn.textContent = label || "跳過 ⏭";
    skipBtn.hidden = false;
  }
  function hideSkip() { if (skipBtn) skipBtn.hidden = true; }
  function skipCinematic() {
    if (openingToken) openingToken.cancel = true;
    if (realizeToken) realizeToken.cancel = true;
    if (accuseToken) accuseToken.cancel = true;
    if (endingToken) endingToken.cancel = true;
    if (advanceSuspect) advanceSuspect();
  }
  function nextSuspect() { if (advanceSuspect) advanceSuspect(); }
  function waitSuspect(token, sec) {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        advanceSuspect = null;
        clearInterval(iv);
        resolve();
      };
      // 自動翻到下一位（夠讀完簡介）；或按「下一位」提早繼續。跳過開場則立刻結束。
      const iv = setInterval(() => { if (token && token.cancel) finish(); }, 80);
      const tw = wait(sec, token);
      tw.then(finish);
      advanceSuspect = finish;
    });
  }
  // [鏡頭位置, 看向, 這一段秒數, 字幕, 階段]
  const OPENING = [
    [[18, 95, 140], [6, 0, 30], 0, "太難大學", "sky"],
    [[6, 46, 100], [2, 2, 44], 3.2, null, "sky"],
    [[0, 11, 62], [0, 5.6, GATE_Z], 2.8, "六十週年校慶", "banner"],
    [[-2, 5.6, 40], [-8, 2, 26], 2.6, "園遊會", "stalls"],
    [[3, 5.2, 24], [8.5, 1.6, 16], 2.2, null, "stalls"],
    [[18, 10, 30], [FIELD.x, 0, FIELD.z], 2.4, "熱鬧的運動場", "field"],
    [[14, 7, 24], [FIELD.x - 6, 0, FIELD.z], 1.6, null, "field"],
    [[6, 5.5, 22], [0, 3.4, FZ], 2.2, "舊圖書館", "library"],
    [[0, 2.6, 15], [0, 2.2, FZ - 2], 2.0, null, "library"],
    [[0, 1.9, FZ + 1.2], [-1, 1.8, 0], 1.6, null, "door"],
    [[-3.4, 2.0, 4.2], [-7.6, 1.8, 2.6], 1.6, null, "shelves"],
    [[-5.6, 2.0, 1.6], [-7.6, 1.7, 0.0], 1.6, null, "shelves"],
    [[-5.7, 1.95, -1.2], [-7.6, 1.6, -2.6], 1.6, null, "shelves"],
    [[-4.7, 1.75, -2.75], [-5.5, 1.15, -4.7], 1.8, "手稿失蹤了……", "case"],
  ];
  function playOpening(hooks = {}) {
    if (openingToken) return Promise.resolve();
    const token = { cancel: false };
    openingToken = token;
    showSkip("跳過開場");
    return runSeq(async () => {
      scripted = true;
      setCinematic(true);
      setOutdoors(true);
      setCaseRestored(false);
      const pts = OPENING.map((o) => new V3(...o[0])), tgs = OPENING.map((o) => new V3(...o[1]));
      const cp = new THREE.CatmullRomCurve3(pts, false, "centripetal"), ct = new THREE.CatmullRomCurve3(tgs, false, "centripetal");
      const durs = OPENING.slice(1).map((o) => o[2]);
      const total = durs.reduce((a, b) => a + b, 0);
      const n = durs.length;
      let lastSeg = -1;
      cam.pos.copy(pts[0]);
      cam.target.copy(tgs[0]);
      if (hooks.caption) hooks.caption(OPENING[0][3]);
      stage = "sky";
      await tween(total, (k) => {
        let t = k * total, i = 0;
        while (i < n - 1 && t > durs[i]) { t -= durs[i]; i++; }
        const u = Math.min(1, t / durs[i]);
        const g = (i + smooth(u)) / n;
        cam.pos.copy(cp.getPoint(g));
        cam.target.copy(ct.getPoint(g));
        if (i !== lastSeg && u > 0.5) {   // 鏡頭快到這一點時才換字幕與階段
          lastSeg = i;
          const o = OPENING[i + 1];
          stage = o[4];
          if (o[3] && hooks.caption) hooks.caption(o[3]);
        }
        if (i >= 9 && outdoors) setOutdoors(false);   // 穿過大門後只畫室內
      }, (k) => k, token);
      setOutdoors(false);
      if (!token.cancel) {
        stage = "case";
        await wait(1.4, token);
      }
      // 嫌疑人介紹
      if (!token.cancel) {
        stage = "suspects";
        if (hooks.caption) hooks.caption(null);
        for (let i = 0; i < 3 && !token.cancel; i++) {
          const v = suspectClose(i);
          lightSuspect(i, 1);
          await camTo(v.pos, v.target, i === 0 ? 1.2 : 0.8, easeInOut, token);
          if (hooks.suspect) hooks.suspect(i);
          await waitSuspect(token, 8.0);
        }
        lightSuspect(-1);
      }
      if (hooks.suspect) hooks.suspect(-1);
      if (hooks.caption) hooks.caption(null);
      stage = "";
      setCinematic(false);
      const tv = tableView();
      if (token.cancel) { cam.pos.copy(tv.pos); cam.target.copy(tv.target); }
      else await camTo(tv.pos, tv.target, 1.2);
      openingToken = null;
      hideSkip();
    });
  }
  function skipOpening() { skipCinematic(); }
  if (skipBtn) skipBtn.addEventListener("click", (e) => { e.stopPropagation(); skipCinematic(); });
  function lightSuspect(i, k = 1) {
    if (i < 0) { tween(0.4, (t) => { suspectSpot.intensity = suspectSpot.intensity * (1 - t); }); return; }
    const sx = SUSPECT_X[i];
    suspectSpot.target.position.set(sx, 1, SUSPECT_Z);
    suspectSpot.position.set(sx, 4.6, SUSPECT_Z + 2.2);
    suspectSpot.intensity = 30 * k;
  }

  // ================= 配對成功：兩張合併、金光、線索文字飛走 =================
  let matchHook = null;
  function playMatch(indices) {
    return runSeq(async () => {
      const list = indices.map((i) => cards[i]).filter(Boolean);
      await Promise.all(list.map((c) => c.queue));
      busyCount++;
      try {
        const homes = list.map((c) => cardHome(c.i, cards.length));
        const center = new V3();
        homes.forEach((h) => center.add(h));
        center.divideScalar(list.length || 1);
        const lifted = center.clone().add(new V3(0, 0.3, 0));
        const doCam = screenName === "game" && !openingToken;
        if (doCam) {
          scripted = true;
          const tv = tableView();
          const dir = tv.pos.clone().sub(tv.target).normalize();
          camTo(lifted.clone().add(dir.multiplyScalar(3.2)), lifted, 0.7);
        }
        list.forEach((c) => (c.merging = true));
        const starts = list.map((c) => c.group.position.clone());
        await tween(0.7, (k) => {   // 兩張牌飛到中間疊在一起
          list.forEach((c, j) => {
            c.group.position.lerpVectors(starts[j], lifted, k);
            c.group.position.y += j * 0.01 + Math.sin(k * Math.PI) * 0.15;
            c.group.rotation.y = (j ? 1 : -1) * 0.25 * (1 - k);
          });
        });
        glowLight.position.copy(lifted).add(new V3(0, 0.5, 0));
        burst(lifted, 40);
        let fired = false;
        await tween(1.1, (k) => {
          const g = Math.sin(k * Math.PI);
          list.forEach((c) => { c.front.material.color.setRGB(1, 1, 1 - g * 0.35); c.group.scale.setScalar(1 + g * 0.12); });
          glowLight.intensity = g * 10;
          if (!fired && k > 0.45) {
            fired = true;
            if (matchHook) {
              try { matchHook({ pos: screenPos(lifted), texts: list.map((c) => c.text).filter(Boolean), by: list[0].matchedName, indices }); } catch (e) { console.warn(e); }
            }
          }
        });
        glowLight.intensity = 0;
        list.forEach((c) => { setFront(c, matchedTex(c.matchedName || "")); c.front.material.color.setRGB(1, 1, 1); c.group.scale.setScalar(1); });
        const mids = list.map((c) => c.group.position.clone());
        await tween(0.6, (k) => {   // 回到原本位置
          list.forEach((c, j) => c.group.position.lerpVectors(mids[j], cardHome(c.i, cards.length), k));
        });
        list.forEach((c) => { c.merging = false; c.group.rotation.y = 0; });
        if (doCam) {
          const tv = tableView();   // 一定回到完整俯視，不要停在拉近的偏移位置
          await camTo(tv.pos, tv.target, 0.6);
        }
      } finally {
        busyCount--;
      }
    });
  }

  // ================= 保存箱開門 =================
  let safeIsOpen = false;
  let safeOpenPlayed = false;
  let recordHook = null;
  function setSafeOpenInstant(open) {
    safeIsOpen = open;
    if (open) safeOpenPlayed = true;
    doorPivot.rotation.y = open ? -1.85 : 0;
    safeLight.intensity = open ? 4 : 0;
    interiorMat.emissiveIntensity = open ? 0.7 : 0;
    setSafeInteriorVisible(open);
    if (!open) { setFoundItems({}); bookOpen = false; docCover.rotation.x = 0; msPage.visible = false; }
    if (!open) setInspect(false);
  }
  function playSafeOpen() {
    if (safeIsOpen || safeOpenPlayed) {
      setSafeOpenInstant(true);
      setInspect(true);
      holdSafeView();
      return Promise.resolve();
    }
    safeOpenPlayed = true;
    return runSeq(async () => {
      scripted = true;
      setCinematic(true);   // 收起密碼面板，整個畫面給保存箱特寫
      try {
      const c0 = safeFrontCenter();
      const out = new V3(0.3, 0.22, 1).applyQuaternion(safe.quaternion);
      const v = viewFrom(c0, out, 3.8, 3.0);
      await camTo(v.pos, v.target, 1.2);
      setDial("3047", 0.5);
      await wait(0.9);
      wheelGlowMat.opacity = 0.35;
      await tween(0.5, (k) => { handle.rotation.z = -k * Math.PI / 2; });
      wheelGlowMat.opacity = 0;
      await tween(2.4, (k) => {   // 箱門緩慢開啟，透出暖黃色光芒
        doorPivot.rotation.y = -1.85 * k;
        safeLight.intensity = 4 * k;
        interiorMat.emissiveIntensity = 0.7 * k;
      }, easeInOut);
      safeIsOpen = true;
      setSafeInteriorVisible(true);
      burst(safeFrontCenter().add(new V3(0, 0, 0.3)), 30, 1.6);
      await wait(0.4);
      } finally {
        setCinematic(false);
        setInspect(true);
        holdSafeView();
      }
    });
  }

  // ================= 指認：鏡頭依序掃過三人，停在選擇的人 =================
  function playAccuse(id, correct, hooks = {}) {
    const idx = Math.max(0, SUSPECT_IDS.indexOf(id));
    const token = { cancel: false };
    accuseToken = token;
    showSkip("跳過這段");
    return runSeq(async () => {
      scripted = true;
      setCinematic(true);
      try {
      for (let i = 0; i < 3 && !token.cancel; i++) {
        const v = suspectClose(i);
        const far = v.target.clone().add(v.pos.clone().sub(v.target).multiplyScalar(1.5));
        lightSuspect(i, 0.6);
        await camTo(far, v.target, token.cancel ? 0.01 : (i === 0 ? 0.8 : 0.65), easeInOut, token);
        if (!token.cancel) await wait(0.25, token);
      }
      const v = suspectClose(idx);
      lightSuspect(idx, 1);
      if (!token.cancel) await camTo(v.pos, v.target, 0.9, easeInOut, token);
      else { cam.pos.copy(v.pos); cam.target.copy(v.target); }
      if (correct) {
        lightMode = "bright";
        const at = new V3(SUSPECT_X[idx], 0.6, SUSPECT_Z + 0.2);
        for (let k = 0; k < 4; k++) { burst(at, 35, 2.6, 1.4); if (k === 1 && hooks.big) hooks.big("真相揭曉", "good"); if (!token.cancel) await wait(0.45, token); }
        if (!token.cancel) await wait(1.0, token);
      } else {
        lightMode = "dark";
        flashRed();
        if (hooks.big) hooks.big("證據不足", "bad");
        if (!token.cancel) await wait(1.8, token);
        lightMode = "normal";
      }
      lightSuspect(-1);
      const sv = suspectsView();
      if (!correct && !token.cancel) await camTo(sv.pos, sv.target, 0.8, easeInOut, token);
      } finally { setCinematic(false); hideSkip(); accuseToken = null; }
    });
  }

  // ================= 結局：拉遠舊圖書館，停在整理好的展示櫃 =================
  function playEnding() {
    const token = { cancel: false };
    endingToken = token;
    showSkip("跳過這段");
    return runSeq(async () => {
      scripted = true;
      setCaseRestored(true);
      lightMode = "normal";
      try {
        const wide1 = { pos: new V3(2, 3.2, 3.5), target: new V3(-2, 1.2, -3) };
        cam.pos.copy(wide1.pos);
        cam.target.copy(wide1.target);
        if (!token.cancel) await camTo(new V3(6.6, 4.4, 6.4), new V3(-1.5, 1.0, -2.5), 4.0, easeInOut, token);
        const cv = caseView();
        if (!token.cancel) await camTo(cv.pos, cv.target, 3.6, easeInOut, token);
        else { cam.pos.copy(cv.pos); cam.target.copy(cv.target); }
        burst(caseTop(), 20, 1.0, 0.6);
      } finally { hideSkip(); endingToken = null; }
    });
  }

  function flashRed() {
    const el = document.getElementById("flash");
    if (!el) return;
    el.classList.remove("on");
    void el.offsetWidth;
    el.classList.add("on");
  }
  function shakeSafe() {
    const x0 = safe.position.x;
    tween(0.4, (k) => { safe.position.x = x0 + Math.sin(k * Math.PI * 8) * 0.03 * (1 - k); }, (k) => k).then(() => { safe.position.x = x0; });
  }

  // ================= 探索時間：角色、走動、可看的地點 =================
  let exploreOn = false;
  let myName = "";
  let walkHook = null;
  const avatars = {};   // name → { group, dest, color, label }
  const spotHits = [];
  let exploreGround = null;
  const AVATAR_COLORS = [0xe74c3c, 0x2980b9, 0x27ae60, 0x8e44ad, 0xd35400];

  function makeAvatar(name, color) {
    const g = new THREE.Group();
    const col = new THREE.Color(color);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.7, 4, 8), new THREE.MeshStandardMaterial({ color: col }));
    body.position.y = 0.85;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshStandardMaterial({ color: 0xffe0c8 }));
    head.position.y = 1.42;
    g.add(body, head);
    const lab = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.32), new THREE.MeshBasicMaterial({
      map: labelTex(name, "rgba(20,20,20,.85)", "#fff"), transparent: true, depthTest: false
    }));
    lab.position.y = 1.85;
    g.add(lab);
    g.userData.label = lab;
    campus.add(g);
    return { group: g, dest: new V3(), color: col, label: lab };
  }
  function desiredExploreCam(p) {
    const yaw = expCam.yaw, pitch = expCam.pitch;
    const dist = expCam.dist;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const wantPos = new V3(p.x - fx * dist * Math.cos(pitch), 1.2 + Math.sin(pitch) * dist + 1.6, p.z - fz * dist * Math.cos(pitch));
    const wantT = new V3(p.x, 1.15, p.z);
    applyExploreOcclusion(wantPos, wantT, p);
    return { pos: wantPos, target: wantT };
  }
  function hardSnapExploreCam(p) {
    if (!p) return;
    const v = desiredExploreCam(p);
    cam.pos.copy(v.pos);
    cam.target.copy(v.target);
    camera.position.copy(cam.pos);
    camera.lookAt(cam.target);
    camera.updateMatrixWorld(true);
  }
  function resetExploreCamDefaults() {
    expCam.yaw = expCam.yawT = 0;
    expCam.pitch = expCam.pitchT = EXP_PITCH;
    expCam.zoomI = 1;
    expCam.dist = EXP_ZOOMS[1];
    expCam.vYaw = 0;
    expCam.vPitch = 0;
    expCam.snap = true;
  }
  function snapExploreYaw(dir) {
    expCam.yawT += (dir < 0 ? -1 : 1) * Math.PI / 2;
  }
  const fadedOcc = new Set();
  function clearFadedOcc() {
    fadedOcc.forEach((mat) => {
      const o = mat.userData._occl;
      if (o) {
        mat.transparent = o.t;
        mat.opacity = o.o;
        mat.depthWrite = o.dw;
        delete mat.userData._occl;
      }
    });
    fadedOcc.clear();
  }
  function fadeMat(mat) {
    if (!mat || mat.userData._occl) return;
    mat.userData._occl = { t: mat.transparent, o: mat.opacity, dw: mat.depthWrite };
    mat.transparent = true;
    mat.opacity = Math.min(mat.opacity ?? 1, 0.16);
    mat.depthWrite = false;
    fadedOcc.add(mat);
  }
  function fadeObject(obj) {
    if (!obj) return;
    obj.traverse((m) => {
      if (!m.isMesh || !m.material) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      mats.forEach(fadeMat);
    });
  }
  function closestOnPlaneMesh(mesh, point) {
    mesh.updateWorldMatrix(true, false);
    const inv = new THREE.Matrix4().copy(mesh.matrixWorld).invert();
    const local = point.clone().applyMatrix4(inv);
    const g = (mesh.geometry && mesh.geometry.parameters) || { width: 2, height: 1 };
    const hw = (g.width || 2) / 2, hh = (g.height || 1) / 2;
    const lx = Math.max(-hw, Math.min(hw, local.x));
    const ly = Math.max(-hh, Math.min(hh, local.y));
    const closest = new V3(lx, ly, 0).applyMatrix4(mesh.matrixWorld);
    const normal = new V3(0, 0, 1).transformDirection(mesh.matrixWorld).normalize();
    return { dist: point.distanceTo(closest), closest, normal, localZ: local.z, inv };
  }
  function signMeshes() {
    const list = stallSigns.slice();
    if (banner) list.push(banner);
    return list;
  }
  function minSignClearance(camP) {
    let best = 99;
    signMeshes().forEach((m) => {
      if (!m) return;
      const info = closestOnPlaneMesh(m, camP);
      if (info.dist < best) best = info.dist;
    });
    return best;
  }
  function applyExploreOcclusion(wantPos, wantT, p) {
    const origin = new V3(p.x, 1.25, p.z);
    const delta = wantPos.clone().sub(origin);
    const full = delta.length();
    if (full >= 0.25) {
      const dir = delta.clone().normalize();
      raycaster.set(origin, dir);
      raycaster.near = 0.35;
      raycaster.far = Math.max(0.4, full - 0.35);
      const hits = raycaster.intersectObjects(camBlockers, true).filter((h) => {
        const o = h.object;
        if (!o || !o.visible) return false;
        if (o === exploreGround || o === floor) return false;
        return true;
      });
      if (hits.length) {
        const h = hits[0];
        const pull = Math.max(expCam.minD, h.distance - 0.75);
        wantPos.copy(origin).addScaledVector(dir, pull);
      }
    }
    // 招牌會面向鏡頭；先轉到即將放的鏡頭位置再算距離，避免鑽進棉花糖等大牌子（整屏變粉紅）
    signMeshes().forEach((m) => {
      if (!m || m === banner) return;
      const wp = m.getWorldPosition(new V3());
      const look = wantPos.clone(); look.y = wp.y;
      m.lookAt(look);
      m.updateMatrixWorld(true);
    });
    clearFadedOcc();
    signMeshes().forEach((m) => {
      if (!m) return;
      const info = closestOnPlaneMesh(m, wantPos);
      if (info.dist < 1.6) fadeObject(m);
      if (info.dist < 1.05) {
        const avLocal = origin.clone().applyMatrix4(info.inv);
        const side = Math.sign(avLocal.z) || Math.sign(info.localZ) || 1;
        wantPos.addScaledVector(info.normal, side * (1.05 - info.dist));
      }
    });
    raycaster.near = 0;
    raycaster.far = Infinity;
  }
  function setExplore(on) {
    const was = exploreOn;
    exploreOn = !!on;
    if (on) {
      setOutdoors(true);
      setInspect(false);
      if (!exploreGround) {
        exploreGround = new THREE.Mesh(new THREE.PlaneGeometry(80, 70), new THREE.MeshBasicMaterial({ visible: false }));
        exploreGround.rotation.x = -Math.PI / 2;
        exploreGround.position.set(16, 0.02, 26);
        campus.add(exploreGround);
      }
      if (!was) {
        resetExploreCamDefaults();
        const me = myPos();
        if (me) hardSnapExploreCam(me);
      }
    }
  }
  function setPeers(poses, me) {
    myName = me || myName;
    const seen = new Set();
    (poses || []).forEach((p, i) => {
      seen.add(p.name);
      if (!avatars[p.name]) {
        avatars[p.name] = makeAvatar(p.name, p.color || AVATAR_COLORS[i % AVATAR_COLORS.length]);
        avatars[p.name].group.position.set(p.x, 0, p.z);
        avatars[p.name].dest.set(p.x, 0, p.z);
      }
      const a = avatars[p.name];
      if (p.name === myName) return;   // 自己的位置以本地為準，輪詢不可把人拉回去
      a.dest.set(p.x, 0, p.z);
    });
    Object.keys(avatars).forEach((n) => {
      if (!seen.has(n)) { campus.remove(avatars[n].group); delete avatars[n]; }
    });
  }
  const WALK_BOXES = [
    { x0: -14, x1: 14, z0: 3, z1: 50 },
    { x0: 14, x1: 52, z0: 8, z1: 34 }
  ];
  const PLAYER_R = 0.42;
  function clampWalk(x, z) {
    for (const o of stallObstacles) {
      const hx = o.hx + PLAYER_R, hz = o.hz + PLAYER_R;
      const dx = x - o.x, dz = z - o.z;
      if (Math.abs(dx) < hx && Math.abs(dz) < hz) {
        const px = hx - Math.abs(dx), pz = hz - Math.abs(dz);
        if (px < pz) x = o.x + Math.sign(dx || 1) * hx;
        else z = o.z + Math.sign(dz || 1) * hz;
      }
    }
    let best = null;
    for (const b of WALK_BOXES) {
      const cx = Math.min(Math.max(x, b.x0 + PLAYER_R), b.x1 - PLAYER_R);
      const cz = Math.min(Math.max(z, b.z0 + PLAYER_R), b.z1 - PLAYER_R);
      const d = (cx - x) * (cx - x) + (cz - z) * (cz - z);
      if (!best || d < best[0]) best = [d, cx, cz];
    }
    return best ? { x: best[1], z: best[2] } : { x, z };
  }
  let moveKeys = { f: false, b: false, l: false, r: false };
  let joyAxis = { x: 0, y: 0 };
  let walkTarget = null;
  let expCam = { yaw: 0, pitch: 0.55, dist: 10.2, minD: 5.0, maxD: 16, yawT: 0, pitchT: 0.55, vYaw: 0, vPitch: 0, zoomI: 1, lastLook: 0, snap: false };
  const EXP_ZOOMS = [13.5, 10.2, 7.0];
  const EXP_PITCH = 0.55;
  function camBasis() {
    // 螢幕方向：上／右對應世界 XZ（用未投影點，避免搖桿軸向對畫面相反）
    camera.updateMatrixWorld(true);
    const ndc = (x, y) => new THREE.Vector3(x, y, 0.5).unproject(camera);
    const p0 = ndc(0, 0), pr = ndc(0.25, 0), pu = ndc(0, 0.25);
    const right = pr.sub(p0); right.y = 0;
    const up = pu.sub(p0); up.y = 0;
    if (right.lengthSq() < 1e-8) {
      const f = new V3();
      camera.getWorldDirection(f);
      right.set(f.z, 0, -f.x);
    }
    if (up.lengthSq() < 1e-8) {
      camera.getWorldDirection(up);
      up.y = 0;
    }
    if (right.lengthSq() > 1e-8) right.normalize(); else right.set(1, 0, 0);
    if (up.lengthSq() > 1e-8) up.normalize(); else up.set(Math.sin(expCam.yaw), 0, Math.cos(expCam.yaw));
    return { fx: up.x, fz: up.z, rx: right.x, rz: right.z };
  }
  function walkTo(x, z) {
    if (!avatars[myName]) return;
    const c = clampWalk(x, z);
    walkTarget = { x: c.x, z: c.z };
    avatars[myName].dest.set(c.x, 0, c.z);
  }
  function steer(dx, dz) {
    const a = avatars[myName];
    if (!a) return null;
    const n = Math.hypot(dx, dz) || 1;
    const c = clampWalk(a.group.position.x + (dx / n) * 1.4, a.group.position.z + (dz / n) * 1.4);
    walkTarget = c;
    a.dest.set(c.x, 0, c.z);
    return c;
  }
  function myPos() {
    const a = avatars[myName];
    return a ? { x: a.group.position.x, z: a.group.position.z } : null;
  }
  function setMoveKeys(k) { moveKeys = { f: !!k.f, b: !!k.b, l: !!k.l, r: !!k.r }; if (k.f || k.b || k.l || k.r) walkTarget = null; }
  function setJoy(dx, dy) { joyAxis = { x: dx || 0, y: dy || 0 }; if (Math.hypot(joyAxis.x, joyAxis.y) > 0.12) walkTarget = null; }
  const SPOT_META = { sausage: "烤香腸", cotton: "棉花糖", soda: "乾冰汽水", takoyaki: "章魚燒", boba: "珍珠奶茶", rings: "套圈圈", darts: "射氣球", souvenir: "校慶紀念品", banner: "校慶大門", bleachers: "看台", board: "佈告欄" };
  function nearestSpot() {
    const me = myPos();
    if (!me) return null;
    let best = null;
    [["sausage", -8.3, 14], ["cotton", 8.3, 14], ["soda", -8.3, 20.5], ["takoyaki", 8.3, 20.5],
     ["boba", -8.3, 27], ["rings", 8.3, 27], ["darts", -8.3, 33.5], ["souvenir", 8.3, 33.5],
     ["banner", 0, 44], ["bleachers", 43, 34], ["board", 4, 8.5]
    ].forEach(([id, x, z]) => {
      const d = Math.hypot(me.x - x, me.z - z);
      if (d <= 3 && (!best || d < best.d)) best = { id, name: SPOT_META[id] || id, x, z, d };
    });
    return best;
  }
  function tickLocalMove(dt) {
    const a = avatars[myName];
    if (!a || scripted) return;
    let ax = (moveKeys.r ? 1 : 0) - (moveKeys.l ? 1 : 0) + (Math.abs(joyAxis.x) > 0.08 ? joyAxis.x : 0);
    let az = (moveKeys.f ? 1 : 0) - (moveKeys.b ? 1 : 0) - (Math.abs(joyAxis.y) > 0.08 ? joyAxis.y : 0);
    const p = a.group.position;
    if (Math.hypot(ax, az) >= 0.08) {
      const n = Math.hypot(ax, az);
      ax /= n; az /= n;
      const b = camBasis();
      const dx = b.fx * az + b.rx * ax, dz = b.fz * az + b.rz * ax;
      const analog = Math.max(Math.hypot(joyAxis.x, joyAxis.y), (moveKeys.f||moveKeys.b||moveKeys.l||moveKeys.r) ? 1 : 0);
      const speed = 4.6 * Math.min(1, analog);
      const c = clampWalk(p.x + dx * speed * dt, p.z + dz * speed * dt);
      p.x = c.x; p.z = c.z;
      a.dest.set(c.x, 0, c.z);
      a.group.rotation.y = Math.atan2(dx, dz);
    } else if (walkTarget) {
      const dx = walkTarget.x - p.x, dz = walkTarget.z - p.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.08) walkTarget = null;
      else {
        const k = Math.min(1, (4.6 * dt) / dist);
        const c = clampWalk(p.x + dx * k, p.z + dz * k);
        p.x = c.x; p.z = c.z;
        a.dest.set(c.x, 0, c.z);
        a.group.rotation.y = Math.atan2(dx, dz);
      }
    }
  }
  function addSpotHit(id, x, z, w = 2.2, d = 2.2) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 1.6, d), new THREE.MeshBasicMaterial({ visible: false }));
    m.position.set(x, 0.8, z);
    m.userData.spot = id;
    campus.add(m);
    spotHits.push(m);
    return m;
  }
  // 與 story.EXPLORE_SPOTS 對齊的感應區（座標寫死，避免再跟後端拉一次）
  [["sausage", -8.3, 14], ["cotton", 8.3, 14], ["soda", -8.3, 20.5], ["takoyaki", 8.3, 20.5],
   ["boba", -8.3, 27], ["rings", 8.3, 27], ["darts", -8.3, 33.5], ["souvenir", 8.3, 33.5],
   ["banner", 0, 44, 6, 3], ["bleachers", 43, 34, 10, 4], ["board", 4, 8.5, 2, 1.6]
  ].forEach((s) => addSpotHit(s[0], s[1], s[2], s[3] || 2.4, s[4] || 2.4));

  const areaLabels = [];
  function areaLabel(text, x, z) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.7), new THREE.MeshBasicMaterial({
      map: labelTex(text, "rgba(20,40,20,.75)", "#fff"), transparent: true, depthWrite: false
    }));
    m.position.set(x, 3.2, z);
    campus.add(m);
    areaLabels.push(m);
  }
  areaLabel("園遊會", 0, 24);
  areaLabel("運動場", 43, 20);
  areaLabel("舊圖書館", 0, 6);
  areaLabel("校慶大門", 0, 42);

  function playExitToCampus() {
    return runSeq(async () => {
      scripted = true;
      setCinematic(true);
      setExplore(true);
      try {
        const me = myPos() || { x: 0, z: 12 };
        resetExploreCamDefaults();
        hardSnapExploreCam(me);
        // 從角色後方俯視園遊會，不要從館內天花板出發
        await camTo(new V3(me.x, 7.2, me.z + 4), new V3(me.x, 0.6, me.z + 14), 1.3);
      } finally {
        setCinematic(false);
        exploreOn = true;
        resetExploreCamDefaults();
        hardSnapExploreCam(myPos() || { x: 0, z: 12 });
      }
    });
  }
  function sodaFogWorld() {
    if (sodaFog && sodaFog.mesh) {
      const p = new V3();
      sodaFog.mesh.getWorldPosition(p);
      return p;
    }
    return new V3(-7.9, 1.35, 20.5);
  }
  function sodaCloseView() {
    // 攤位在 (-8.3, 20.5)、朝向廣場 +X；特寫對準杯口與乾冰霧
    // 再退後、抬高一點：杯口乾冰霧、招牌「乾冰汽水」和棚頂都要入鏡
    const target = sodaFogWorld().clone().setY(1.75);
    return { pos: target.clone().add(new V3(4.15, 0.7, 0.0)), target };
  }
  function sodaWideView() {
    const target = sodaFogWorld().clone().setY(1.65);
    return { pos: new V3(-3.8, 2.7, 21.3), target };
  }
  function seedSodaFog() {
    if (!sodaFog || !outdoors) return;
    for (let i = 0; i < 12; i++) updateSodaFog(0.1);
  }
  function frameSoda(dur = 0.8) {
    setOutdoors(true);
    scripted = true;
    seedSodaFog();
    const v = sodaCloseView();
    if (!dur) { camGen++; cam.pos.copy(v.pos); cam.target.copy(v.target); return Promise.resolve(v); }
    return camTo(v.pos, v.target, dur).then(() => v);
  }
  function frameExplore(dur = 0.8) {
    setOutdoors(true);
    setExplore(true);
    scripted = true;
    const pos = new V3(2.0, 9.8, 7.5), target = new V3(0, 0.5, 24);
    if (!dur) { camGen++; cam.pos.copy(pos); cam.target.copy(target); return Promise.resolve(); }
    return camTo(pos, target, dur);
  }
  function releaseCam() { scripted = false; }
  function playRealize(by) {
    realizeToken = { cancel: false };
    const token = realizeToken;
    showSkip("跳過這段");
    return runSeq(async () => {
      scripted = true;
      setCinematic(true);
      setOutdoors(true);
      seedSodaFog();
      try {
        const wide = sodaWideView(), close = sodaCloseView();
        await camTo(wide.pos, wide.target, token.cancel ? 0.01 : 1.6, easeInOut, token);
        if (token.cancel) { cam.pos.copy(close.pos); cam.target.copy(close.target); return; }
        await camTo(close.pos, close.target, 1.2, easeInOut, token);
        if (token.cancel) { cam.pos.copy(close.pos); cam.target.copy(close.target); return; }
        await wait(0.8, token);
      } finally {
        setCinematic(false);
        hideSkip();
        realizeToken = null;
      }
    });
  }
  function skipRealize() { if (realizeToken) realizeToken.cancel = true; }

  function updateSodaFog(dt) {
    if (!sodaFog || !outdoors) return;
    const { pos, vel, life, geo, N } = sodaFog;
    for (let i = 0; i < N; i++) {
      life[i] -= dt * 0.45;
      const o = i * 3;
      if (life[i] <= 0) {
        const cup = (Math.random() * 5) | 0;
        pos[o] = -0.7 + cup * 0.35 + rnd(-0.05, 0.05);
        pos[o + 1] = rnd(0.02, 0.08);
        pos[o + 2] = rnd(-0.05, 0.08);
        vel[o] = rnd(-0.05, 0.05); vel[o + 1] = rnd(0.25, 0.7); vel[o + 2] = rnd(0.15, 0.55);
        life[i] = rnd(0.8, 1.8);
      } else {
        pos[o] += vel[o] * dt; pos[o + 1] += vel[o + 1] * dt; pos[o + 2] += vel[o + 2] * dt;
        vel[o + 1] *= 0.99;
      }
    }
    geo.attributes.position.needsUpdate = true;
  }
  function updateAvatars(dt) {
    const speed = 3.2;
    Object.keys(avatars).forEach((n) => {
      const a = avatars[n];
      const p = a.group.position, d = a.dest;
      const dx = d.x - p.x, dz = d.z - p.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.05) {
        const k = Math.min(1, (speed * dt) / dist);
        p.x += dx * k; p.z += dz * k;
        a.group.rotation.y = Math.atan2(dx, dz);
      }
      if (a.label) a.label.lookAt(camera.position);
    });
  }
  function followExplore(dt) {
    const a = avatars[myName];
    if (!a) return;
    tickLocalMove(dt);
    const p = a.group.position;
    if (expCam.frozen) return;
    // 固定角度跟隨：只平移，走路時不自動轉向。⟲⟳ 會改 yawT。
    let dyaw = expCam.yawT - expCam.yaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    const kori = 1 - Math.exp(-dt * 10);
    expCam.yaw += dyaw * kori;
    expCam.pitch += (expCam.pitchT - expCam.pitch) * kori;
    expCam.vYaw = 0;
    expCam.vPitch = 0;
    const wantD = EXP_ZOOMS[expCam.zoomI] ?? expCam.dist;
    expCam.dist += (wantD - expCam.dist) * (1 - Math.exp(-dt * 5.5));
    const v = desiredExploreCam(p);
    if (expCam.snap) {
      cam.pos.copy(v.pos);
      cam.target.copy(v.target);
      expCam.snap = false;
    } else {
      const k = 1 - Math.exp(-dt * 7.5);
      cam.pos.lerp(v.pos, k);
      cam.target.lerp(v.target, k);
    }
  }
  function updateSpotGlows() {
    const me = myPos();
    spotGlows.forEach((g) => {
      const d = me ? Math.hypot(me.x - g.x, me.z - g.z) : 99;
      const on = d <= 3;
      g.mesh.material.opacity = on ? 0.35 + Math.sin(clockT * 4) * 0.15 : 0;
      g.mesh.scale.setScalar(on ? 1.15 + Math.sin(clockT * 4) * 0.08 : 1);
    });
  }

  // ================= 點擊／拖曳轉視角／縮放：卡牌、箱內調查、校園探索 =================
  let pickHandler = null;
  const raycaster = new THREE.Raycaster();
  let down = null, orbiting = false, lastPinch = 0;
  const ptrs = new Map();
  const DRAG_PX = 10;
  function canOrbit() { return !scripted && (inspectOn || (holdMs && holdMs.on && !holdMs.opened)); }
  function orbitBy(dx, dy) {
    const sens = IS_MOBILE ? 0.00115 : 0.0022;
    if (holdMs.on && !holdMs.opened && !scripted) {
      holdMs.yaw += -dx * sens * 2.4;
      holdMs.pitch = Math.max(-0.6, Math.min(0.8, holdMs.pitch + dy * sens * 2));
      return;
    }
    if (inspectOn && !scripted && !holdMs.on) {
      inspCam.yawT -= dx * sens;
      inspCam.pitchT += dy * sens * 0.75;
      inspCam.vYaw = -dx * sens * 6;
      inspCam.vPitch = dy * sens * 4;
      clampInsp();
    } else if (exploreOn && !scripted) {
      expCam.yawT -= dx * (IS_MOBILE ? 0.002 : 0.0035);
      expCam.pitchT = Math.max(0.12, Math.min(0.9, expCam.pitchT + dy * (IS_MOBILE ? 0.0015 : 0.0028)));
      expCam.vYaw = -dx * 0.012;
      expCam.lastLook = performance.now();
    }
  }
  function zoomBy(factor) { inspectZoomStep(factor < 1 ? 1 : -1); }
  let wheelLock = 0;
  function zoomStep(dir) {
    if (inspectOn && !holdMs.on) inspectZoomStep(dir);
    else if (exploreOn) expCam.zoomI = Math.max(0, Math.min(2, expCam.zoomI + dir));
  }
  function nudgeView(dir) { inspectNudgeView(dir); }
  function resetView() {
    if (holdMs.on && !holdMs.opened) { holdMs.yaw = 0; holdMs.pitch = 0; placeHeldManuscript(); return; }
    if (inspectOn) { resetInspectOrbit(); applyInspectCam(true); inspCam.framed = true; }
    if (exploreOn) { resetExploreCamDefaults(); const me = myPos(); if (me) hardSnapExploreCam(me); }
  }
  function pointerNdc(e) {
    const r = renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }
  function handleInspectTap(e) {
    if (!inspectOn) return false;
    if (holdMs.on && !holdMs.opened) { openHeldCover(); return true; }
    if (holdMs.on && holdMs.opened) return true;
    raycaster.setFromCamera(pointerNdc(e), camera);
    const books = raycaster.intersectObjects(bookHits, false).filter((h) => h.object.visible);
    if (books.length && books[0].object.userData.inspect === "manuscript") {
      lastInspectPt = books[0].point;
      pickUpManuscript();
      return true;
    }
    const props = raycaster.intersectObjects(propHits, false);
    if (props.length) {
      if (inspectHook) inspectHook("prop", props[0].point);
      return true;
    }
    const walls = raycaster.intersectObjects(wallHits, false).filter((h) => h.object.visible);
    if (walls.length) {
      lastInspectPt = walls[0].point;
      if (inspectHook) inspectHook("cold", lastInspectPt);
      return true;
    }
    const metal = raycaster.intersectObjects(metalHits, false);
    if (metal.length) {
      if (inspectHook) inspectHook("metal", metal[0].point);
      return true;
    }
    return false;
  }
  function hoverInspect(e) {
    if (!inspectOn || orbiting || holdMs.opened) { renderer.domElement.style.cursor = ""; return; }
    if (IS_MOBILE) return;
    raycaster.setFromCamera(pointerNdc(e), camera);
    const lists = holdMs.on ? [docCover, msHit] : [...bookHits, ...propHits, ...wallHits, ...metalHits];
    const hits = raycaster.intersectObjects(lists, false).filter((h) => h.object.visible !== false);
    clearGlows();
    if (hits.length) {
      setGlow(hits[0].object, 0.28);
      renderer.domElement.style.cursor = "pointer";
    } else renderer.domElement.style.cursor = "";
  }
  renderer.domElement.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    if (exploreOn && IS_MOBILE && e.clientX < window.innerWidth * 0.45) return;
    if (window.MG && window.MG.joyActive && window.MG.joyActive() && e.pointerId === (window.MG.joyPointer && window.MG.joyPointer())) return;
    if (inspectOn && IS_MOBILE) {
      raycaster.setFromCamera(pointerNdc(e), camera);
      const hs = raycaster.intersectObjects([...bookHits, ...propHits, ...wallHits, ...metalHits], false);
      if (hs[0]) setGlow(hs[0].object, 0.4);
    }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() });
    if (ptrs.size === 1) {
      down = { x: e.clientX, y: e.clientY, t: performance.now() };
      orbiting = false;
    } else if (ptrs.size >= 2) {
      const a = [...ptrs.values()];
      lastPinch = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
      orbiting = true;
    }
    try { renderer.domElement.setPointerCapture(e.pointerId); } catch (err) {}
  });
  renderer.domElement.addEventListener("pointermove", (e) => {
    if (!ptrs.has(e.pointerId)) return;
    const prev = ptrs.get(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, t: prev.t });
    if (ptrs.size >= 2 && canOrbit() && !IS_MOBILE) {
      const a = [...ptrs.values()];
      const d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
      if (lastPinch > 0 && Math.abs(d - lastPinch) > 28) {
        zoomStep(d > lastPinch ? 1 : -1);
        lastPinch = d;
      }
      orbiting = true;
      return;
    }
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > DRAG_PX) orbiting = true;
    if (orbiting && canOrbit()) orbitBy(e.clientX - prev.x, e.clientY - prev.y);
  });
  renderer.domElement.addEventListener("pointermove", (e) => {
    if (!ptrs.has(e.pointerId)) hoverInspect(e);
  });
  function onPtrUp(e) {
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) lastPinch = 0;
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const quick = performance.now() - down.t < 700;
    const dragged = orbiting || moved > DRAG_PX;
    down = null;
    orbiting = false;
    if (dragged || !quick) return;   // 拖曳轉視角不當成點擊線索
    if (openingToken || realizeToken || accuseToken || endingToken) return;
    if (handleInspectTap(e)) return;
    if (exploreOn && !scripted) {
      raycaster.setFromCamera(pointerNdc(e), camera);
      const sh = raycaster.intersectObjects(spotHits, false);
      if (sh.length) {
        const id = sh[0].object.userData.spot;
        if (walkHook) walkHook({ type: "spot", id, x: sh[0].object.position.x, z: sh[0].object.position.z });
        return;
      }
      if (exploreGround) {
        const gh = raycaster.intersectObject(exploreGround, false);
        if (gh.length) {
          const pt = gh[0].point;
          walkTo(pt.x, pt.z);
          if (walkHook) walkHook({ type: "walk", x: pt.x, z: pt.z });
        }
      }
      return;
    }
    if (screenName !== "game" || !pickHandler) return;
    raycaster.setFromCamera(pointerNdc(e), camera);
    const hits = raycaster.intersectObjects(cards.flatMap((c) => [c.back, c.front]), false);
    if (hits.length) pickHandler(hits[0].object.userData.index);
  }
  renderer.domElement.addEventListener("pointerup", onPtrUp);
  renderer.domElement.addEventListener("pointercancel", onPtrUp);
  renderer.domElement.addEventListener("wheel", (e) => {
    if (!canOrbit() || holdMs.on) return;
    e.preventDefault();
    const now = performance.now();
    if (now - wheelLock < 280) return;
    wheelLock = now;
    zoomStep(e.deltaY > 0 ? -1 : 1);
  }, { passive: false });
  renderer.domElement.addEventListener("contextmenu", (e) => { if (canOrbit()) e.preventDefault(); });

  // ================= 每一格畫面 =================
  let last = performance.now();
  const lightNow = { k: 1 };
  let api = null;
  let fps = 0, fpsN = 0, fpsT = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden) { last = now; return; }
    if (IS_MOBILE && now - last < (fps > 0 && fps < 20 ? 48 : 33)) return;
    fpsN++;
    if (now - fpsT >= 1000) { fps = Math.round(fpsN * 1000 / (now - fpsT)); fpsN = 0; fpsT = now; }
    const dt = Math.min(0.25, (now - last) / 1000) * (api ? api.timeScale : 1);
    last = now;
    clockT += dt;
    updateTweens();

    if (!scripted) {
      if (exploreOn) {
        if (!outdoors) setOutdoors(true);
        followExplore(dt);
      } else if (inspectOn) {
        applyInspectCam(false, dt);
      } else {
        const home = screenName === "home" || screenName === "lobby";
        if (home !== outdoors) setOutdoors(home);
        const g = goalView();
        const a = 1 - Math.exp(-dt * (home ? 1.0 : 3.0));
        cam.pos.lerp(g.pos, a);
        cam.target.lerp(g.target, a);
      }
    }
    camera.position.copy(cam.pos);
    camera.lookAt(cam.target);
    camera.updateMatrixWorld(true);
    if (holdMs.on) placeHeldManuscript();
    // 戶外探索時隱藏室內天花板／木樑，避免一進探索就看到天花板
    beams.visible = !outdoors && cam.pos.y < ROOM.h - 0.3;
    ceil.visible = !outdoors;

    const goalK = lightMode === "bright" ? 1.6 : lightMode === "dark" ? 0.25 : 1;
    lightNow.k += (goalK - lightNow.k) * (1 - Math.exp(-dt * 2.2));
    const k = lightNow.k;
    sun.intensity = LIGHT.sun * k;
    hemi.intensity = LIGHT.hemi * k;
    lampLight.intensity = LIGHT.lamp * k;
    spot.intensity = LIGHT.spot * k;
    winLight.intensity = LIGHT.fill * k;
    renderer.toneMappingExposure = 0.85 + 0.15 * k;

    for (const id of SUSPECT_IDS) {
      const s = suspects[id], ph = s.userData.phase;
      s.userData.body.scale.y = 1 + Math.sin(clockT * 1.8 + ph) * 0.018;
      s.rotation.z = Math.sin(clockT * 0.7 + ph) * 0.025;
      s.rotation.y = Math.sin(clockT * 0.4 + ph) * 0.06;
    }
    if (outdoors) {
      updateCrowd(dt);
      banner.rotation.x = Math.sin(clockT * 1.3) * 0.04;
      updateSodaFog(dt);
      areaLabels.forEach((m) => m.lookAt(camera.position));
      stallSigns.forEach((m) => {
        const p = m.getWorldPosition(new V3());
        const look = camera.position.clone(); look.y = p.y;
        m.lookAt(look);
      });
    }
    if (exploreOn) { updateAvatars(dt); updateSpotGlows(); }
    if (exploreOn && !scripted) {
      sun.intensity = LIGHT.sun * k * 1.12;
      hemi.intensity = LIGHT.hemi * k * 1.2;
    }
    for (let i = 0; i < DUST_N; i++) {
      const o = i * 3, s = dustSeed[i];
      dustPos[o] += Math.sin(clockT * 0.3 + s) * dt * 0.05;
      dustPos[o + 1] += Math.sin(clockT * 0.5 + s * 2) * dt * 0.04;
      dustPos[o + 2] += Math.cos(clockT * 0.25 + s) * dt * 0.05;
    }
    dustGeo.attributes.position.needsUpdate = true;
    let anySpark = false;
    for (let i = 0; i < SPARK_N; i++) {
      if (sparkLife[i] <= 0) continue;
      anySpark = true;
      sparkLife[i] -= dt;
      const o = i * 3;
      sparkVel[o + 1] -= dt * 2.6;
      sparkPos[o] += sparkVel[o] * dt; sparkPos[o + 1] += sparkVel[o + 1] * dt; sparkPos[o + 2] += sparkVel[o + 2] * dt;
      if (sparkLife[i] <= 0) sparkPos[o + 1] = -99;
    }
    if (anySpark) sparkGeo.attributes.position.needsUpdate = true;
    renderer.render(scene, camera);
  }

  let vpTimer = 0;
  function onViewportChanged() {
    clearTimeout(vpTimer);
    vpTimer = setTimeout(() => { syncOrientation("resize"); applyViewport(false); }, 80);
  }
  function onOrientationChanged() {
    clearTimeout(vpTimer);
    setTimeout(() => { syncOrientation("orientation"); applyViewport(true); }, 200);
  }
  new ResizeObserver(onViewportChanged).observe(container);
  window.addEventListener("resize", onViewportChanged);
  window.addEventListener("orientationchange", onOrientationChanged);
  if (screen.orientation && screen.orientation.addEventListener) {
    screen.orientation.addEventListener("change", onOrientationChanged);
  }
  if (window.visualViewport) {
    // 聽 visualViewport，但 canvasSize 會忽略只有高度變的網址列抖動
    visualViewport.addEventListener("resize", onViewportChanged);
    visualViewport.addEventListener("scroll", onViewportChanged);
  }
  syncOrientation("init");
  renderer.domElement.addEventListener("webglcontextlost", (e) => { e.preventDefault(); });
  renderer.domElement.addEventListener("webglcontextrestored", () => {
    try { renderer.resetState(); } catch (err) {}
    applyViewport(true);
  });
  applyViewport();
  requestAnimationFrame(frame);

  // ================= 給 game.js 用的介面 =================
  api = {
    active: true,
    timeScale: 1,   // 測試用：設成 0 可以暫停動畫
    onPick(fn) { pickHandler = fn; },
    onMatchFx(fn) { matchHook = fn; },
    onInspect(fn) { inspectHook = fn; },
    onWalk(fn) { walkHook = fn; },
    onRecordCard() {},
    isBusy() { return busyCount > 0 || seqRunning > 0 || !!openingToken; },
    viewSize() { return { w: vp.W, h: vp.H, aspect: camera.aspect }; },
    setLayout(name, topPx, bottomPx, rightPx = 0) {
      const changed = name !== screenName || topPx !== insets.top || bottomPx !== insets.bottom || rightPx !== insets.right;
      screenName = name;
      insets = { top: topPx, bottom: bottomPx, right: rightPx };
      if (name !== "end" && lightMode === "bright" && !seqRunning) lightMode = "normal";
      if (changed) applyViewport();
    },
    syncCards(list) {
      if (list.length !== cards.length) rebuildCards(list.length);
      const newly = [];
      const instant = firstSync;
      firstSync = false;
      list.forEach((c, i) => {
        const card = cards[i];
        const want = c.matched_by !== null && c.matched_by !== undefined ? "matched" : c.text ? "up" : "down";
        if (c.text && card.text !== c.text) {
          card.text = c.text;
          setFront(card, frontTex(c.text, i + 1));
        }
        if (want === card.state) return;
        const prev = card.state;
        card.state = want;
        if (want === "matched") card.matchedName = c.matched_by;
        if (instant) {
          card.inner.rotation.x = want === "down" ? 0 : Math.PI;
          if (want === "matched") setFront(card, matchedTex(c.matched_by));
          return;
        }
        if (want === "up") enqueue(card, () => flipCard(card, true));
        else if (want === "down") {
          if (prev === "up") enqueue(card, () => wait(0.1).then(() => shakeCard(card)).then(() => flipCard(card, false)));
          else { card.inner.rotation.x = 0; setFront(card, blankFront); }
        } else {
          enqueue(card, () => flipCard(card, true));
          newly.push(i);
        }
      });
      if (newly.length) {
        for (let k = 0; k < newly.length; k += 2) playMatch(newly.slice(k, k + 2));
      }
    },
    resetCards() {
      cards.forEach((c) => cardRoot.remove(c.group));
      cards = [];
      firstSync = true;
      safeOpenPlayed = false;
      setSafeOpenInstant(false);
      setDial("");
      setCaseRestored(false);
      lightMode = "normal";
    },
    setSafeState(open) {
      if (seqRunning) return;
      if (open) { if (!safeIsOpen) setSafeOpenInstant(true); }
      else if (!safeOpenPlayed) setSafeOpenInstant(false);
    },
    setCaseRestored(on) { if (!seqRunning) setCaseRestored(on); },
    setDial(code) { setDial(code || ""); },
    playOpening, playSafeOpen, playAccuse, playEnding, flashRed, shakeSafe,
    playDiscover, setInspect, setFoundItems, playExitToCampus, playRealize, skipRealize,
    setExplore, setPeers, walkTo, steer, myPos, frameSoda, frameExplore, releaseCam, holdSafeView,
    aimSafe(yaw, pitch, dist) {
      const c = safeFrontCenter();
      const y = yaw || 0, p = (pitch == null ? 0.22 : pitch), d = dist || 2.5;
      const pos = c.clone().add(new V3(
        Math.sin(y) * Math.cos(p) * d,
        Math.sin(p) * d,
        Math.cos(y) * Math.cos(p) * d
      ));
      camGen++;
      scripted = true;
      cam.pos.copy(pos);
      cam.target.copy(c);
      camera.position.copy(cam.pos);
      camera.lookAt(cam.target);
      camera.updateMatrixWorld(true);
    },
    setMoveKeys, setJoy, nearestSpot, resetView, zoomStep, nudgeView, putBackManuscript, openHeldCover, pickUpManuscript,
    setExploreYaw(y) { expCam.yaw = expCam.yawT = y; expCam.vYaw = 0; expCam.snap = true; const me = myPos(); if (me) hardSnapExploreCam(me); },
    snapExploreYaw,
    setFollowFrozen(on) { expCam.frozen = !!on; },
    projectXZ(x, z) { return screenPos(new V3(x, 1.2, z)); },
    setMyPos(x, z) {
      const a = avatars[myName];
      if (!a) return null;
      const c = clampWalk(x, z);
      a.group.position.set(c.x, 0, c.z);
      a.dest.set(c.x, 0, c.z);
      walkTarget = null;
      joyAxis = { x: 0, y: 0 };
      hardSnapExploreCam(c);
      return c;
    },
    setInspectOrbit(yaw, pitch, zoomI) {
      if (yaw != null) inspCam.yaw = inspCam.yawT = yaw;
      if (pitch != null) inspCam.pitch = inspCam.pitchT = pitch;
      if (zoomI != null) inspCam.zoomI = Math.max(0, Math.min(2, zoomI));
      applyInspectCam(true);
      if (holdMs.on) placeHeldManuscript();
    },
    onHoldMs(fn) { holdHook = fn; },
    pickAt(cx, cy) {
      const r = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const books = raycaster.intersectObjects(bookHits, false).filter((h) => h.object.visible);
      const walls = raycaster.intersectObjects(wallHits, false).filter((h) => h.object.visible);
      return { inspectOn, hook: !!inspectHook, book: books[0] && books[0].object.userData.inspect, wall: walls[0] && walls[0].object.userData.inspect, bookN: books.length, wallN: walls.length };
    },
    tapInspect(item) { if (inspectHook) inspectHook(item); },
    skipCinematic, nextSuspect, skipOpening, skipRealize,
    dialTick() {},
    setSafeClues() {},
    cardScreenPos(i) {
      const c = cards[i];
      return c ? screenPos(c.group.position) : null;
    },
    sodaPos() { return screenPos(new V3(-8.3, 1.3, 20.5)); },
    debug() {
      return { screen: screenName, cards: cards.length, busy: busyCount, seq: seqRunning, opening: !!openingToken, stage, portrait, scripted, outdoors,
        cam: cam.pos.toArray().map((v) => +v.toFixed(2)), t: +clockT.toFixed(2), door: +doorPivot.rotation.y.toFixed(2), safeOpen: safeIsOpen, safeOpenPlayed, interiorVisible: !!(safeInterior && safeInterior.visible), msVisible: !!(msDoc && msDoc.visible && safeInterior && safeInterior.visible), msBox: manuscriptSafeBox(),
        dial: wheels.map((w) => w.value).join(""), restored: manuscript.visible,
        fps, pr: renderer.getPixelRatio(), aniso: maxAniso, inspect: inspectOn, explore: exploreOn,
        cols: gridInfo(Math.max(cards.length, 24)).cols, rows: gridInfo(Math.max(cards.length, 24)).rows,
        canvas: { w: vp.W, h: vp.H, aspect: +camera.aspect.toFixed(4) },
        hints: {
          cold: coldHint.visible ? screenPos(coldHint.getWorldPosition(new V3())) : null,
          ms: msHint.visible ? screenPos(msHint.getWorldPosition(new V3())) : null
        },
        hits: {
          cold: screenPos(safe.localToWorld(new V3(-0.52, SB.h / 2 + 0.38, -SB.d / 2 + 0.22))),
          ms: screenPos(msHit.getWorldPosition(new V3())),
          cover: (function(){
            if (holdMs.on && !holdMs.opened) {
              const b = coverDomBox();
              if (b) return { x: (b.l + b.r) / 2, y: (b.t + b.b) / 2 };
            }
            return screenPos(docCover.getWorldPosition(new V3()));
          })(),
          passage: screenPos(passHit.getWorldPosition(new V3())),
          shelf: screenPos(shelfBoard.getWorldPosition(new V3())),
          deco: propHits[2] ? screenPos(propHits[2].getWorldPosition(new V3())) : null
        },
        msScreen: (function(){
          const b = manuscriptSafeBox();
          const corners = [];
          [b.x0, b.x1].forEach((x) => [b.y0, b.y1].forEach((y) => [b.z0, b.z1].forEach((z) => {
            corners.push(screenPos(safe.localToWorld(new V3(x, y, z))));
          })));
          return { mid: screenPos(msDoc.getWorldPosition(new V3())), corners };
        })(),
        holding: !!(holdMs && holdMs.on), opened: !!(holdMs && holdMs.opened), heldScreen: heldScreenBox(),
        avatarSpan: (function(){
          const m = myPos();
          if (!m) return null;
          const head = screenPos(new V3(m.x, 1.65, m.z));
          const foot = screenPos(new V3(m.x, 0.02, m.z));
          const h = Math.abs((foot && foot.y) - (head && head.y));
          return { head, foot, h: +h.toFixed(1), vh: window.innerHeight, frac: +(h / window.innerHeight).toFixed(3) };
        })(),
        stallScreen: {
          sausage: screenPos(new V3(-8.3, 1.8, 14)),
          cotton: screenPos(new V3(8.3, 1.8, 14)),
          soda: screenPos(new V3(-8.3, 1.8, 20.5))
        },
        me: myPos(),
        screenMe: (function(){ const m = myPos(); return m ? screenPos(new V3(m.x, 1.2, m.z)) : null; })(),
        joy: { x: +joyAxis.x.toFixed(3), y: +joyAxis.y.toFixed(3) },
        follow: exploreOn && myPos() ? { dist: +Math.hypot(cam.pos.x - myPos().x, cam.pos.z - myPos().z).toFixed(2), y: +cam.pos.y.toFixed(2), yaw: +expCam.yaw.toFixed(2), pitch: +expCam.pitch.toFixed(2) } : null,
        basis: (function(){ const b=camBasis(); return {fx:+b.fx.toFixed(3),fz:+b.fz.toFixed(3),rx:+b.rx.toFixed(3),rz:+b.rz.toFixed(3)}; })(),
        outdoors, beamsOn: !!(beams && beams.visible), ceilOn: !!(ceil && ceil.visible),
        signClearance: +minSignClearance(cam.pos).toFixed(3),
        camInsideLib: !!(cam.pos.z < 7 && Math.abs(cam.pos.x) < 8 && cam.pos.y < 5.4),
        inspectOrbit: { yaw: +inspCam.yawT.toFixed(2), pitch: +inspCam.pitchT.toFixed(2), dist: +inspCam.dist.toFixed(2), zoomI: inspCam.zoomI } };
    },
  };
  return api;
}
