// scene3d.js —— V2～V4：Three.js 3D 場景（只負責畫面，遊戲規則仍在後端）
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
  renderer.toneMappingExposure = 1.1;
  renderer.shadowMap.enabled = !IS_MOBILE;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0f1c);
  scene.fog = new THREE.Fog(0x0a0f1c, 16, 34);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80);

  // ================= 小工具：補間動畫 =================
  const tweens = [];
  let clockT = 0;
  const easeInOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
  const easeOut = (k) => 1 - Math.pow(1 - k, 3);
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
  function canvasTex(w, h, draw, repeat) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    draw(g, w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    if (repeat) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeat[0], repeat[1]);
    }
    return t;
  }
  const rnd = (a, b) => a + Math.random() * (b - a);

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
        g.strokeStyle = "rgba(10,5,2,.55)";
        g.lineWidth = 4;
        for (let y = 0; y <= h; y += 64) {
          g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
          const off = (y / 64) % 2 ? 180 : 380;
          g.beginPath(); g.moveTo(off, y); g.lineTo(off, y + 64); g.stroke();
        }
      }
    }, repeat);
  }

  function metalTex() {
    return canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#b4bac2";
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 2500; i++) {
        const v = rnd(120, 175) | 0;
        g.fillStyle = `rgba(${v},${v},${v + 6},.25)`;
        g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
      }
      for (let i = 0; i < 9; i++) {   // 生鏽斑點
        const x = Math.random() * w, y = Math.random() * h, r = rnd(4, 18);
        const grd = g.createRadialGradient(x, y, 0, x, y, r);
        grd.addColorStop(0, "rgba(120,62,28,.4)");
        grd.addColorStop(1, "rgba(120,62,28,0)");
        g.fillStyle = grd;
        g.fillRect(x - r, y - r, r * 2, r * 2);
      }
    });
  }

  function wallTex() {
    return canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#2b2533";
      g.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 32) {
        g.fillStyle = "rgba(255,230,190,.035)";
        g.fillRect(x, 0, 14, h);
      }
      for (let i = 0; i < 900; i++) {
        g.fillStyle = `rgba(0,0,0,${rnd(0.02, 0.08)})`;
        g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
      }
    }, [6, 2]);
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
    grd.addColorStop(0, `rgb(${248 * tint | 0},${236 * tint | 0},${206 * tint | 0})`);
    grd.addColorStop(1, `rgb(${214 * tint | 0},${192 * tint | 0},${142 * tint | 0})`);
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(120,90,40,.08)";
    for (let y = 8; y < h; y += 8) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    g.strokeStyle = "rgba(150,115,60,.7)";
    g.lineWidth = 6;
    g.strokeRect(3, 3, w - 6, h - 6);
  }

  const backTexCache = {};
  function backTex(num) {
    if (backTexCache[num]) return backTexCache[num];
    return (backTexCache[num] = canvasTex(256, 180, (g, w, h) => {
      const grd = g.createLinearGradient(0, 0, w, h);
      grd.addColorStop(0, "#26406b");
      grd.addColorStop(1, "#0f1b33");
      g.fillStyle = grd;
      g.fillRect(0, 0, w, h);
      g.strokeStyle = "rgba(255,255,255,.05)";
      for (let i = -h; i < w; i += 9) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + h, h); g.stroke(); }
      g.strokeStyle = "#b88a3c";
      g.lineWidth = 6;
      g.strokeRect(6, 6, w - 12, h - 12);
      g.beginPath();                       // 檔案室徽章
      g.arc(w / 2, h / 2 + 4, 48, 0, Math.PI * 2);
      g.strokeStyle = "rgba(255,207,122,.75)";
      g.lineWidth = 4;
      g.stroke();
      g.fillStyle = "#ffd88a";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `bold 52px ${FONT}`;
      g.fillText(String(num), w / 2, h / 2 + 2);
      g.font = `20px ${FONT}`;
      g.fillStyle = "rgba(255,216,138,.85)";
      g.fillText("檔案室", w / 2, h - 24);
    }));
  }

  const frontTexCache = {};
  function frontTex(text, num) {
    const key = num + "|" + text;
    if (frontTexCache[key]) return frontTexCache[key];
    return (frontTexCache[key] = canvasTex(512, 358, (g, w, h) => {
      paperBg(g, w, h);
      g.fillStyle = "#3a2a18";
      g.textAlign = "center";
      g.textBaseline = "middle";
      let size = 84, lines = [];
      for (; size >= 30; size -= 2) {
        g.font = `bold ${size}px ${FONT}`;
        lines = wrapLines(g, text, w - 60);
        if (lines.length * size * 1.28 <= h - 70) break;
      }
      const lh = size * 1.28;
      const y0 = h / 2 + 8 - ((lines.length - 1) * lh) / 2;
      lines.forEach((ln, i) => g.fillText(ln, w / 2, y0 + i * lh));
      g.font = `bold 26px ${FONT}`;
      g.fillStyle = "rgba(110,70,20,.8)";
      g.textAlign = "left";
      g.fillText("No." + num, 18, 26);
    }));
  }

  const matchedTexCache = {};
  function matchedTex(name) {
    if (matchedTexCache[name]) return matchedTexCache[name];
    return (matchedTexCache[name] = canvasTex(512, 358, (g, w, h) => {
      paperBg(g, w, h, 0.82);
      g.save();
      g.translate(w / 2, h / 2);
      g.rotate(-0.12);
      g.strokeStyle = "rgba(170,40,30,.85)";
      g.lineWidth = 8;
      g.strokeRect(-170, -70, 340, 140);
      g.fillStyle = "rgba(170,40,30,.9)";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `bold 58px ${FONT}`;
      g.fillText("已配對", 0, -18);
      g.font = `bold 36px ${FONT}`;
      g.fillText("（" + name + "）", 0, 38);
      g.restore();
    }));
  }

  function chalkTex() {
    return canvasTex(512, 340, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      const chalk = (fn) => {
        for (let i = 0; i < 4; i++) {
          g.save();
          g.translate(rnd(-1.5, 1.5), rnd(-1.5, 1.5));
          g.globalAlpha = 0.35;
          fn();
          g.restore();
        }
      };
      g.fillStyle = "#f4f6ef";
      g.strokeStyle = "#f4f6ef";
      g.textAlign = "center";
      g.textBaseline = "middle";
      chalk(() => {
        g.font = `bold 92px ${FONT}`;
        g.fillText("↙", 130, 62);
        g.fillText("↖", 256, 62);
        g.fillText("⬇", 382, 62);
        g.font = `bold 84px "Courier New", monospace`;
        g.fillText("6847", 220, 175);
        g.fillText("3014", 220, 282);
        g.fillStyle = "#ff8f84";
        g.fillText("✗", 420, 175);
        g.fillText("✗", 420, 282);
        g.lineWidth = 7;
        g.beginPath();
        g.arc(122, 282, 44, 0, Math.PI * 2);   // 圈起來的 3
        g.stroke();
      });
    });
  }

  function labelTex(text) {
    return canvasTex(256, 72, (g, w, h) => {
      g.fillStyle = "rgba(12,18,32,.82)";
      g.beginPath();
      g.roundRect(4, 6, w - 8, h - 12, 18);
      g.fill();
      g.strokeStyle = "rgba(255,207,122,.9)";
      g.lineWidth = 3;
      g.stroke();
      g.fillStyle = "#ffe2a8";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `bold 34px ${FONT}`;
      g.fillText(text, w / 2, h / 2 + 1);
    });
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

  // ================= 材質 =================
  const M = {
    floor: new THREE.MeshStandardMaterial({ map: woodTex("#4a2f1c", "20,10,4", [3, 3], true), roughness: 0.85 }),
    wall: new THREE.MeshStandardMaterial({ map: wallTex(), roughness: 0.95 }),
    ceiling: new THREE.MeshStandardMaterial({ color: 0x15111a, roughness: 1 }),
    darkWood: new THREE.MeshStandardMaterial({ map: woodTex("#3a2416", "15,7,3", [1, 1]), roughness: 0.8 }),
    tableWood: new THREE.MeshStandardMaterial({ map: woodTex("#6b4426", "30,14,5", [2, 1.5]), roughness: 0.7 }),
    cabinet: new THREE.MeshStandardMaterial({ color: 0x5c6a5e, roughness: 0.7, metalness: 0.35 }),
    brass: new THREE.MeshStandardMaterial({ color: 0xc9a14a, roughness: 0.35, metalness: 0.85 }),
    safe: new THREE.MeshStandardMaterial({ map: metalTex(), color: 0xb9c3cf, roughness: 0.38, metalness: 0.45 }),
    black: new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.5 }),
  };

  // ================= 房間 =================
  const ROOM = { w: 16, d: 14, h: 5 };
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.w, ROOM.d), M.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.w, ROOM.d), M.ceiling);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = ROOM.h;
  scene.add(ceil);

  function wall(w, h, x, y, z, ry) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), M.wall);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.receiveShadow = true;
    scene.add(m);
  }
  wall(ROOM.w, ROOM.h, 0, ROOM.h / 2, -ROOM.d / 2, 0);              // 後牆
  wall(ROOM.w, ROOM.h, 0, ROOM.h / 2, ROOM.d / 2, Math.PI);         // 前牆（門）
  wall(ROOM.d, ROOM.h, -ROOM.w / 2, ROOM.h / 2, 0, Math.PI / 2);    // 左牆
  // 右牆有窗戶：用四塊拼起來
  const WIN = { z0: -2.6, z1: 0.4, y0: 1.5, y1: 3.7 };
  const RX = ROOM.w / 2;
  function rwall(z0, z1, y0, y1) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(z1 - z0, y1 - y0), M.wall);
    m.position.set(RX, (y0 + y1) / 2, (z0 + z1) / 2);
    m.rotation.y = -Math.PI / 2;
    scene.add(m);
  }
  rwall(-ROOM.d / 2, WIN.z0, 0, ROOM.h);
  rwall(WIN.z1, ROOM.d / 2, 0, ROOM.h);
  rwall(WIN.z0, WIN.z1, 0, WIN.y0);
  rwall(WIN.z0, WIN.z1, WIN.y1, ROOM.h);

  // 窗框、玻璃、夜空、月亮
  const winCx = (WIN.z0 + WIN.z1) / 2, winCy = (WIN.y0 + WIN.y1) / 2;
  const winW = WIN.z1 - WIN.z0, winH = WIN.y1 - WIN.y0;
  function box(w, h, d, mat, x, y, z, parent = scene) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }
  box(0.2, 0.14, winW + 0.3, M.darkWood, RX - 0.05, WIN.y0, winCx);
  box(0.2, 0.14, winW + 0.3, M.darkWood, RX - 0.05, WIN.y1, winCx);
  box(0.2, winH, 0.14, M.darkWood, RX - 0.05, winCy, WIN.z0);
  box(0.2, winH, 0.14, M.darkWood, RX - 0.05, winCy, WIN.z1);
  box(0.12, winH, 0.07, M.darkWood, RX - 0.05, winCy, winCx);
  box(0.12, 0.07, winW, M.darkWood, RX - 0.05, winCy, winCx);
  box(0.4, 0.08, winW + 0.5, M.darkWood, RX - 0.2, WIN.y0 - 0.06, winCx);   // 窗台

  const sky = new THREE.Mesh(
    new THREE.PlaneGeometry(20, 12),
    new THREE.MeshBasicMaterial({
      map: canvasTex(512, 256, (g, w, h) => {
        const grd = g.createLinearGradient(0, 0, 0, h);
        grd.addColorStop(0, "#050b1a");
        grd.addColorStop(1, "#1a2d52");
        g.fillStyle = grd;
        g.fillRect(0, 0, w, h);
        g.fillStyle = "rgba(220,230,255,.9)";
        g.beginPath(); g.arc(330, 70, 22, 0, Math.PI * 2); g.fill();
        const glow = g.createRadialGradient(330, 70, 10, 330, 70, 80);
        glow.addColorStop(0, "rgba(180,200,255,.35)");
        glow.addColorStop(1, "rgba(180,200,255,0)");
        g.fillStyle = glow; g.fillRect(0, 0, w, h);
      }),
      fog: false,
    })
  );
  sky.position.set(RX + 5, 3, winCx);
  sky.rotation.y = -Math.PI / 2;
  scene.add(sky);

  const streakTex = canvasTex(128, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    for (let i = 0; i < 40; i++) {
      const x = Math.random() * w, y = Math.random() * h, l = rnd(10, 40);
      g.strokeStyle = `rgba(200,220,255,${rnd(0.15, 0.4)})`;
      g.lineWidth = rnd(1, 2);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd(-2, 2), y + l); g.stroke();
    }
  }, [2, 1.5]);
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(winW, winH),
    new THREE.MeshBasicMaterial({ map: streakTex, transparent: true, opacity: 0.55, color: 0x9fb6e0, depthWrite: false })
  );
  glass.position.set(RX - 0.03, winCy, winCx);
  glass.rotation.y = -Math.PI / 2;
  scene.add(glass);

  // 窗外的雨
  const RAIN_N = IS_MOBILE ? 110 : 220;
  const rainPos = new Float32Array(RAIN_N * 6);
  const rainVel = new Float32Array(RAIN_N);
  function resetDrop(i, top) {
    const x = rnd(RX + 0.4, RX + 3.5), z = rnd(WIN.z0 - 1, WIN.z1 + 1);
    const y = top ? rnd(4.5, 6.5) : rnd(0, 6.5);
    rainPos.set([x, y, z, x, y - 0.35, z], i * 6);
    rainVel[i] = rnd(6, 9);
  }
  for (let i = 0; i < RAIN_N; i++) resetDrop(i, false);
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
  const rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0x9fb8e8, transparent: true, opacity: 0.55, fog: false }));
  scene.add(rain);

  // 門（開場鏡頭從這裡開始）
  const door = new THREE.Group();
  box(1.6, 3.0, 0.12, M.darkWood, 0, 1.5, 0, door);
  box(1.85, 0.16, 0.2, M.darkWood, 0, 3.08, 0.02, door);
  box(0.12, 0.12, 0.12, M.brass, 0.6, 1.4, 0.1, door);
  door.position.set(-5.2, 0, ROOM.d / 2 - 0.07);
  door.rotation.y = Math.PI;
  scene.add(door);

  // ================= 書架與舊資料夾 =================
  const folderColors = [0x7a2e2a, 0x5c3a1e, 0x2f4a3a, 0x8a6a2a, 0x3d3a5c, 0x6b4f2e, 0x9a7b4f, 0x4a2a20];
  function shelfUnit(x, z, ry) {
    const g = new THREE.Group();
    const W = 2.9, H = 3.7, D = 0.7;
    box(0.1, H, D, M.darkWood, -W / 2, H / 2, 0, g);
    box(0.1, H, D, M.darkWood, W / 2, H / 2, 0, g);
    box(W, H, 0.06, M.darkWood, 0, H / 2, -D / 2 + 0.03, g);
    const levels = 5;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const inst = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.85 }), levels * 18);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new V3(), p = new V3(), c = new THREE.Color();
    let n = 0;
    for (let l = 0; l <= levels; l++) {
      const y = 0.08 + l * (H - 0.16) / levels;
      box(W, 0.06, D, M.darkWood, 0, y, 0, g);
      if (l === levels) break;
      let xx = -W / 2 + 0.1;
      while (xx < W / 2 - 0.25 && n < inst.count) {
        const fw = rnd(0.07, 0.2), fh = rnd(0.42, 0.62);
        if (Math.random() < 0.08) { xx += rnd(0.1, 0.3); continue; }   // 空隙
        const tilt = Math.random() < 0.1 ? rnd(-0.25, 0.25) : 0;
        p.set(xx + fw / 2, y + 0.03 + fh / 2, rnd(-0.05, 0.05));
        q.setFromAxisAngle(new V3(0, 0, 1), tilt);
        s.set(fw, fh, rnd(0.42, 0.55));
        m4.compose(p, q, s);
        inst.setMatrixAt(n, m4);
        c.setHex(folderColors[(Math.random() * folderColors.length) | 0]).multiplyScalar(rnd(0.7, 1.1));
        inst.setColorAt(n, c);
        n++;
        xx += fw + 0.01;
      }
    }
    inst.count = n;
    g.add(inst);
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    scene.add(g);
  }
  shelfUnit(-5.8, -ROOM.d / 2 + 0.4, 0);
  shelfUnit(-2.7, -ROOM.d / 2 + 0.4, 0);
  shelfUnit(0.4, -ROOM.d / 2 + 0.4, 0);
  shelfUnit(-ROOM.w / 2 + 0.4, -3.6, Math.PI / 2);
  shelfUnit(-ROOM.w / 2 + 0.4, -0.5, Math.PI / 2);
  shelfUnit(-ROOM.w / 2 + 0.4, 2.6, Math.PI / 2);

  // ================= 窗邊的舊保存櫃 =================
  const drawerTex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = "#5c6a5e"; g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(20,25,20,.7)"; g.lineWidth = 5;
    for (let y = 0; y < h; y += h / 3) g.strokeRect(10, y + 8, w - 20, h / 3 - 16);
    g.fillStyle = "rgba(230,220,190,.85)";
    for (let i = 0; i < 3; i++) g.fillRect(w / 2 - 30, i * h / 3 + 26, 60, 22);
    for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(110,60,25,${rnd(0.05, 0.2)})`; g.fillRect(Math.random() * w, Math.random() * h, 3, 3); }
  });
  const drawerMat = new THREE.MeshStandardMaterial({ map: drawerTex, roughness: 0.65, metalness: 0.3 });
  for (let i = 0; i < 4; i++) {
    const zc = 1.3 + i * 1.35;
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.55, 1.25), [M.cabinet, drawerMat, M.cabinet, M.cabinet, M.cabinet, M.cabinet]);
    cab.position.set(RX - 0.42, 0.78, zc);
    cab.rotation.y = Math.PI;
    cab.castShadow = !IS_MOBILE;
    scene.add(cab);
    for (let k = 0; k < 3; k++) box(0.06, 0.05, 0.26, M.brass, RX - 0.82, 0.32 + k * 0.5, zc);
  }
  for (let i = 0; i < 2; i++) {    // 窗下的矮櫃
    const zc = WIN.z0 + 0.75 + i * 1.5;
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.1, 1.4), [M.cabinet, drawerMat, M.cabinet, M.cabinet, M.cabinet, M.cabinet]);
    cab.position.set(RX - 0.42, 0.55, zc);
    cab.rotation.y = Math.PI;
    scene.add(cab);
  }

  // ================= 中央木桌 =================
  const TABLE_Y = 1.0;
  const table = new THREE.Group();
  const top = box(8.4, 0.16, 6.4, M.tableWood, 0, TABLE_Y - 0.08, 0, table);
  top.receiveShadow = true;
  top.castShadow = !IS_MOBILE;
  [[-3.9, -2.9], [3.9, -2.9], [-3.9, 2.9], [3.9, 2.9]].forEach(([x, z]) => box(0.22, TABLE_Y - 0.16, 0.22, M.darkWood, x, (TABLE_Y - 0.16) / 2, z, table));
  scene.add(table);

  // 檯燈（暖黃）
  const lamp = new THREE.Group();
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x2f5a44, roughness: 0.45, metalness: 0.4, side: THREE.DoubleSide });
  const lb = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.07, 24), M.brass); lb.position.y = 0.035; lamp.add(lb);
  const arm1 = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.0, 10), M.brass); arm1.position.set(0, 0.55, 0); arm1.rotation.z = 0.25; lamp.add(arm1);
  const arm2 = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.8, 10), M.brass); arm2.position.set(0.32, 1.1, 0); arm2.rotation.z = -1.0; lamp.add(arm2);
  const shade = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.42, 28, 1, true), lampMat); shade.position.set(0.68, 1.25, 0); shade.rotation.z = -0.5; lamp.add(shade);
  const bulbMat = new THREE.MeshStandardMaterial({ color: 0xfff2c8, emissive: 0xffc56a, emissiveIntensity: 2.5 });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), bulbMat); bulb.position.set(0.74, 1.12, 0); lamp.add(bulb);
  lamp.position.set(-3.55, TABLE_Y, -2.55);
  lamp.rotation.y = -0.65;
  scene.add(lamp);
  const bulbWorld = new V3();
  lamp.updateMatrixWorld(true);
  bulb.getWorldPosition(bulbWorld);

  const LIGHT = { lamp: 9, spot: 34, hemi: 0.9, moon: 1.3 };
  const lampLight = new THREE.PointLight(0xffc477, LIGHT.lamp, 16, 1.5);
  lampLight.position.copy(bulbWorld);
  scene.add(lampLight);
  const spot = new THREE.SpotLight(0xffd593, LIGHT.spot, 20, 1.05, 0.8, 1.2);
  spot.position.copy(bulbWorld).add(new V3(0, 0.05, 0));
  spot.target.position.set(0, TABLE_Y, 0.3);
  spot.castShadow = !IS_MOBILE;
  spot.shadow.mapSize.set(1024, 1024);
  spot.shadow.bias = -0.0006;
  scene.add(spot, spot.target);
  const hemi = new THREE.HemisphereLight(0x3a5488, 0x24160a, LIGHT.hemi);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight(0x86a8ff, LIGHT.moon);
  moon.position.set(RX + 6, 7, winCx);
  moon.target.position.set(0, 0, -1);
  scene.add(moon, moon.target);

  // ================= 保險箱（銀灰、密碼盤、粉筆字） =================
  const SAFE_POS = new V3(5.0, 0, -ROOM.d / 2 + 1.05);
  const safe = new THREE.Group();
  const SB = { w: 1.6, h: 1.9, d: 1.3 };
  const safeBody = new THREE.Mesh(new THREE.BoxGeometry(SB.w, SB.h, SB.d), M.safe);
  safeBody.position.y = SB.h / 2 + 0.1;
  safeBody.castShadow = !IS_MOBILE;
  safe.add(safeBody);
  box(SB.w + 0.1, 0.1, SB.d + 0.1, M.black, 0, 0.05, 0, safe);
  const interiorMat = new THREE.MeshStandardMaterial({ color: 0x2a2e36, emissive: 0xffd890, emissiveIntensity: 0 });
  const interior = new THREE.Mesh(new THREE.PlaneGeometry(SB.w - 0.25, SB.h - 0.25), interiorMat);
  interior.position.set(0, SB.h / 2 + 0.1, SB.d / 2 + 0.002);
  safe.add(interior);
  const papers = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const pm = new THREE.Mesh(new THREE.PlaneGeometry(0.64, 0.45), new THREE.MeshStandardMaterial({ map: frontTex("線索 " + (13 + i), 13 + i), roughness: 0.9 }));
    pm.position.set(-0.36 + i * 0.36, 0.5 + i * 0.4, SB.d / 2 + 0.01 + i * 0.002);
    pm.rotation.z = rnd(-0.15, 0.15);
    papers.add(pm);
  }
  papers.visible = false;
  safe.add(papers);
  let safeCluesKey = "";
  function setSafeClues(list) {   // 保險箱裡的紙條：線索 13～15（打開後所有人都看得到）
    if (!list || !list.length) return;
    const key = list.map((c) => c.id).join(",");
    if (key === safeCluesKey) return;
    safeCluesKey = key;
    list.slice(0, 3).forEach((c, i) => {
      const m = papers.children[i].material;
      m.map = frontTex("線索 " + c.id + "：" + c.text, c.id);
      m.needsUpdate = true;
    });
  }
  const doorPivot = new THREE.Group();
  doorPivot.position.set(-SB.w / 2 + 0.06, SB.h / 2 + 0.1, SB.d / 2 + 0.05);
  safe.add(doorPivot);
  const DW = SB.w - 0.12, DH = SB.h - 0.12;
  const doorMesh = new THREE.Mesh(new THREE.BoxGeometry(DW, DH, 0.1), M.safe);
  doorMesh.position.set(DW / 2, 0, 0);
  doorMesh.castShadow = !IS_MOBILE;
  doorPivot.add(doorMesh);
  const chalk = new THREE.Mesh(new THREE.PlaneGeometry(DW * 0.9, DW * 0.9 * 340 / 512),
    new THREE.MeshBasicMaterial({ map: chalkTex(), transparent: true, depthWrite: false, toneMapped: false }));
  chalk.position.set(DW / 2, DH * 0.24, 0.056);
  doorPivot.add(chalk);
  const dialMat = new THREE.MeshStandardMaterial({
    map: canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#2a2d33"; g.beginPath(); g.arc(128, 128, 126, 0, Math.PI * 2); g.fill();
      g.strokeStyle = "#d8dde4"; g.lineWidth = 4;
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * Math.PI * 2, r1 = i % 5 ? 104 : 92;
        g.beginPath(); g.moveTo(128 + Math.cos(a) * r1, 128 + Math.sin(a) * r1); g.lineTo(128 + Math.cos(a) * 120, 128 + Math.sin(a) * 120); g.stroke();
      }
      g.fillStyle = "#c9a14a"; g.beginPath(); g.arc(128, 128, 30, 0, Math.PI * 2); g.fill();
    }),
    metalness: 0.6, roughness: 0.4, emissive: 0xffd27a, emissiveIntensity: 0,
  });
  const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.07, 32), [M.safe, dialMat, M.safe]);
  dial.rotation.x = Math.PI / 2;
  dial.position.set(DW * 0.3, -DH * 0.2, 0.09);
  doorPivot.add(dial);
  const dialSpin = new THREE.Group();   // 讓轉盤用 z 軸轉
  const keyMat = new THREE.MeshStandardMaterial({ color: 0x23262c, roughness: 0.5, emissive: 0x3cff8a, emissiveIntensity: 0 });
  const keypad = new THREE.Group();
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", ""].forEach((k, i) => {
    if (!k) return;
    const r = Math.floor(i / 3), c = i % 3;
    const key = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.03), keyMat);
    key.position.set(c * 0.13, -r * 0.11, 0);
    keypad.add(key);
  });
  keypad.position.set(DW * 0.62, -DH * 0.08, 0.065);
  doorPivot.add(keypad);
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.42, 10), M.brass);
  handle.rotation.z = Math.PI / 2;
  handle.position.set(DW * 0.3, -DH * 0.4, 0.1);
  doorPivot.add(handle);
  const safeLight = new THREE.PointLight(0xffe0a0, 0, 5, 1.6);
  safeLight.position.set(0, SB.h / 2 + 0.1, SB.d / 2 + 0.6);
  safe.add(safeLight);
  safe.position.copy(SAFE_POS);
  safe.rotation.y = -0.18;
  scene.add(safe);
  const safeFrontCenter = () => safe.localToWorld(new V3(0, SB.h / 2 + 0.15, SB.d / 2));

  // ================= 三位嫌疑人立牌（卡通造型） =================
  const SUSPECT_IDS = ["lin", "zhou", "xu"];
  const suspects = {};
  function std(color, rough = 0.6) { return new THREE.MeshStandardMaterial({ color, roughness: rough }); }
  function makeSuspect(o) {
    const g = new THREE.Group();
    const body = new THREE.Group();
    g.add(body);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.5, 0.07, 28), M.darkWood);
    base.position.y = 0.035;
    g.add(base);
    const skin = std(0xf3cfb0, 0.7);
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
    const handMat = o.gloves ? std(0xf4f4f0, 0.9) : skin;
    const arms = [];
    [-1, 1].forEach((sd) => {
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.38, 4, 10), std(o.shirt));
      arm.position.set(sd * 0.33, 0.95, 0.1);
      arm.rotation.set(-0.9, 0, sd * 0.35);
      body.add(arm);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(o.gloves ? 0.095 : 0.08, 12, 10), handMat);
      hand.position.set(sd * 0.2, 0.88, 0.33);
      body.add(hand);
      arms.push(hand);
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
    { id: "lin", name: "林知夏", shirt: 0x8c3b4a, pants: 0x2f3550, hair: 0x1c1416, longHair: true,
      prop: (b) => { const bk = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.44, 0.07), [std(0xe8dcc0), std(0xe8dcc0), std(0xe8dcc0), std(0xe8dcc0), new THREE.MeshStandardMaterial({ map: bookTex }), std(0x7a2e2a)]); bk.position.set(0, 0.95, 0.36); bk.rotation.x = -0.25; b.add(bk); } },
    { id: "zhou", name: "周以衡", shirt: 0x2d4a7a, pants: 0x3a3a3a, hair: 0x4a2e1c,
      prop: (b) => {
        const nb = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.36, 0.04), std(0xf2efe6)); nb.position.set(0.25, 0.9, 0.36); nb.rotation.set(-0.3, 0, -0.2); b.add(nb);
        const cam = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.18, 0.12), std(0x1b1b1f, 0.4)); cam.position.set(-0.12, 1.08, 0.31); b.add(cam);
        const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 16), std(0x3a3d44, 0.3)); lens.rotation.x = Math.PI / 2; lens.position.set(-0.12, 1.08, 0.41); b.add(lens);
        const strap = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.015, 6, 20, Math.PI), std(0x1b1b1f)); strap.position.set(-0.05, 1.12, 0.12); strap.rotation.x = -0.4; b.add(strap);
      } },
    { id: "xu", name: "許明澄", shirt: 0x6b6e72, pants: 0x262a33, hair: 0x221a14, gloves: true,
      prop: (b) => { const fd = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 0.04), std(0xd9b46a)); fd.position.set(0.05, 0.9, 0.38); fd.rotation.x = -0.35; b.add(fd);
        const tab = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.041), std(0xc99a4a)); tab.position.set(-0.08, 1.06, 0.33); tab.rotation.x = -0.35; b.add(tab); } },
  ];
  defs.forEach((d, i) => {
    const s = makeSuspect(d);
    s.position.set(SUSPECT_X[i], 0, SUSPECT_Z);
    s.traverse((m) => { if (m.isMesh) m.castShadow = !IS_MOBILE; });
    scene.add(s);
    suspects[d.id] = s;
  });
  const suspectFill = new THREE.SpotLight(0xffe6c0, 14, 12, 0.75, 0.7, 1.2);
  suspectFill.position.set(0, 4.6, -1.2);
  suspectFill.target.position.set(0, 0.8, SUSPECT_Z);
  scene.add(suspectFill, suspectFill.target);
  const suspectSpot = new THREE.SpotLight(0xfff0c8, 0, 9, 0.35, 0.6, 1.2);
  suspectSpot.position.set(0, 4.6, -2.2);
  suspectSpot.target.position.set(0, 1, SUSPECT_Z);
  scene.add(suspectSpot, suspectSpot.target);

  // ================= 特效粒子 =================
  const dot = dotTex();
  const DUST_N = IS_MOBILE ? 70 : 150;
  const dustPos = new Float32Array(DUST_N * 3);
  const dustSeed = new Float32Array(DUST_N);
  for (let i = 0; i < DUST_N; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 1.9;
    dustPos.set([bulbWorld.x + Math.cos(a) * r + 0.6, rnd(TABLE_Y + 0.1, TABLE_Y + 2.2), bulbWorld.z + Math.sin(a) * r + 0.6], i * 3);
    dustSeed[i] = Math.random() * 10;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ size: 0.05, map: dot, color: 0xffd9a0, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
  scene.add(dust);

  const SPARK_N = 90;
  const sparkPos = new Float32Array(SPARK_N * 3).fill(-99);
  const sparkVel = new Float32Array(SPARK_N * 3);
  const sparkLife = new Float32Array(SPARK_N);
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute("position", new THREE.BufferAttribute(sparkPos, 3));
  const sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ size: 0.09, map: dot, color: 0xffcf5a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  scene.add(sparks);
  let sparkNext = 0;
  function burst(p, n = 30) {
    for (let k = 0; k < n; k++) {
      const i = sparkNext++ % SPARK_N;
      sparkPos.set([p.x, p.y + 0.05, p.z], i * 3);
      sparkVel.set([rnd(-1, 1), rnd(0.8, 2.2), rnd(-1, 1)], i * 3);
      sparkLife[i] = rnd(0.7, 1.2);
    }
  }
  const glowLight = new THREE.PointLight(0xffc860, 0, 4, 1.5);
  scene.add(glowLight);

  const PAPER_N = IS_MOBILE ? 30 : 60;
  const paperMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.16, 0.11),
    new THREE.MeshStandardMaterial({ color: 0xf1e3c0, side: THREE.DoubleSide, roughness: 0.9 }), PAPER_N);
  const paperState = [];
  for (let i = 0; i < PAPER_N; i++) paperState.push({ p: new V3(rnd(-6, 6), rnd(0, 5), rnd(-5, 5)), r: new V3(rnd(0, 6), rnd(0, 6), 0), s: rnd(0.25, 0.6) });
  paperMesh.visible = false;
  scene.add(paperMesh);

  // ================= 卡牌 =================
  const CARD = { w: 1.0, h: 0.7, gx: 0.14, gz: 0.14 };
  const cardGeo = new THREE.PlaneGeometry(CARD.w, CARD.h);
  const edgeGeo = new THREE.BoxGeometry(CARD.w * 0.98, 0.008, CARD.h * 0.98);
  const edgeMat = new THREE.MeshStandardMaterial({ color: 0xe9dcbc, roughness: 0.9 });
  const blankFront = canvasTex(64, 44, (g, w, h) => paperBg(g, w, h));
  let cards = [];
  let portrait = true;
  let firstSync = true;
  const cardRoot = new THREE.Group();
  scene.add(cardRoot);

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
      const back = new THREE.Mesh(cardGeo, new THREE.MeshStandardMaterial({ map: backTex(i + 1), roughness: 0.6 }));
      back.rotation.x = -Math.PI / 2;
      back.position.y = 0.006;
      const front = new THREE.Mesh(cardGeo, new THREE.MeshStandardMaterial({ map: blankFront, roughness: 0.85, emissive: 0xffb84a, emissiveIntensity: 0 }));
      front.rotation.x = Math.PI / 2;
      front.position.y = -0.006;
      const edge = new THREE.Mesh(edgeGeo, edgeMat);
      back.castShadow = !IS_MOBILE;
      back.userData.index = front.userData.index = i;
      inner.add(back, front, edge);
      group.position.copy(cardHome(i, n));
      cardRoot.add(group);
      cards.push({ i, group, inner, back, front, state: "down", text: null, matchedName: null, queue: Promise.resolve() });
    }
    firstSync = true;
  }
  function relayoutCards() {
    cards.forEach((c, i) => c.group.position.copy(cardHome(i, cards.length)));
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
    return tween(0.45, (k) => { card.inner.position.x = Math.sin(k * Math.PI * 6) * 0.07 * (1 - k); }, (k) => k)
      .then(() => { card.inner.position.x = 0; });
  }
  function setFront(card, tex) {
    card.front.material.map = tex;
    card.front.material.needsUpdate = true;
  }

  // ================= 鏡頭 =================
  const cam = { pos: new V3(0, 8, 9), target: new V3(0, 1, 0) };
  let screenName = "home";
  let scripted = false;
  let insets = { top: 0, bottom: 0 };
  let vp = { W: 1, H: 1, Hf: 1, avail: 1 };
  let lightMode = "normal";

  function applyViewport() {
    const W = Math.max(1, container.clientWidth), H = Math.max(1, container.clientHeight);
    renderer.setSize(W, H, false);
    const top = Math.min(insets.top, H * 0.7), bot = Math.min(insets.bottom, H * 0.85);
    const avail = Math.max(H * 0.18, H - top - bot);
    const yc = top + avail / 2;
    let Hf, oy;
    if (yc >= H / 2) { Hf = 2 * yc; oy = 0; } else { Hf = 2 * (H - yc); oy = Hf - H; }
    camera.fov = screenName === "end" || screenName === "home" || screenName === "lobby" ? 68 : 42;
    camera.aspect = W / Hf;
    camera.setViewOffset(W, Hf, 0, oy, W, H);
    camera.updateProjectionMatrix();
    vp = { W, H, Hf, avail };
    const nowPortrait = W / avail < 1.15;
    if (nowPortrait !== portrait) {
      portrait = nowPortrait;
      relayoutCards();
    }
  }
  function fitDist(wWorld, hWorld) {
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const d1 = (hWorld * vp.Hf) / (2 * t * vp.avail * 0.9);
    const d2 = (wWorld * vp.Hf) / (2 * t * vp.W * 0.92);
    return Math.max(d1, d2);
  }
  function viewFrom(target, dir, w, h) {
    const d = dir.clone().normalize();
    return { pos: target.clone().add(d.multiplyScalar(fitDist(w, h))), target };
  }
  function tableView() {
    const gi = gridInfo(Math.max(cards.length, 24));
    const e = THREE.MathUtils.degToRad(portrait ? 70 : 60);
    const target = new V3(gi.cx, TABLE_Y, gi.cz + (portrait ? 0.15 : 0.1));
    const dir = new V3(0, Math.sin(e), Math.cos(e));
    return viewFrom(target, dir, gi.W + 0.3, gi.D * Math.sin(e) + 0.5);
  }
  function safeView() {
    const c = safeFrontCenter();
    const out = new V3(0, 0, 1).applyQuaternion(safe.quaternion);
    return viewFrom(c, out.add(new V3(-0.15, 0.22, 0)), 2.0, 2.3);
  }
  function suspectsView() {
    return viewFrom(new V3(0, 1.1, SUSPECT_Z), new V3(0, 0.3, 1), portrait ? 6.2 : 7.4, 2.4);
  }
  function endingView() {   // 結局：從房間角落往後拉，看見整個檔案室（留在牆內）
    const a = clockT * 0.05;
    return { pos: new V3(-5.6 + Math.sin(a) * 0.4, 4.5, 6.0), target: new V3(1.2, 1.0, -2.6) };
  }
  function orbitView() {
    const a = clockT * 0.06;
    const target = new V3(0, 1.3, -1);
    return { pos: new V3(Math.sin(a) * 5.6, 4.2, Math.cos(a) * 5.2 + 0.8), target };
  }
  function goalView() {
    switch (screenName) {
      case "game": return tableView();
      case "safe": return safeView();
      case "accuse": return suspectsView();
      case "end": return endingView();
      default: return orbitView();
    }
  }
  function camTo(pos, target, dur, ease = easeInOut, token = null) {
    const p0 = cam.pos.clone(), t0 = cam.target.clone();
    return tween(dur, (k) => {
      cam.pos.lerpVectors(p0, pos, k);
      cam.target.lerpVectors(t0, target, k);
    }, ease, token);
  }

  // 依序執行事件（同一時間只播一段）
  let seqChain = Promise.resolve();
  let seqRunning = 0;
  function runSeq(fn) {
    seqRunning++;
    const p = seqChain.then(fn).catch((e) => console.warn(e)).then(() => { seqRunning--; scripted = false; });
    seqChain = p;
    return p;
  }

  // ================= 事件演出 =================
  const skipBtn = document.getElementById("btn-skip-opening");
  let openingToken = null;
  function playOpening() {
    if (openingToken) return Promise.resolve();
    const token = { cancel: false };
    openingToken = token;
    if (skipBtn) skipBtn.hidden = false;
    return runSeq(async () => {
      scripted = true;
      const end = tableView();
      const ptsP = [new V3(-5.2, 1.75, 6.4), new V3(-5.0, 1.8, 3.6), new V3(-4.6, 2.2, 0.4), new V3(-2.2, 3.4, 3.6), end.pos];
      const ptsT = [new V3(-4.4, 1.6, 0), new V3(-7.0, 1.7, -0.5), new V3(-3.0, 1.5, -5.5), new V3(0, 1.1, -0.5), end.target];
      const cp = new THREE.CatmullRomCurve3(ptsP), ct = new THREE.CatmullRomCurve3(ptsT);
      cam.pos.copy(ptsP[0]);
      cam.target.copy(ptsT[0]);
      await tween(7.5, (k) => { cam.pos.copy(cp.getPoint(k)); cam.target.copy(ct.getPoint(k)); }, easeInOut, token);
      openingToken = null;
      if (skipBtn) skipBtn.hidden = true;
    });
  }
  function skipOpening() {
    if (openingToken) openingToken.cancel = true;
  }
  if (skipBtn) skipBtn.addEventListener("click", skipOpening);

  function playMatch(indices) {
    return runSeq(async () => {
      const list = indices.map((i) => cards[i]).filter(Boolean);
      await Promise.all(list.map((c) => c.queue));
      busyCount++;
      try {
        const center = new V3();
        list.forEach((c) => center.add(c.group.position));
        center.divideScalar(list.length || 1);
        const doCam = screenName === "game" && !openingToken;
        if (doCam) {
          scripted = true;
          const tv = tableView();
          const dir = tv.pos.clone().sub(tv.target).normalize();
          const spread = list.length > 1 ? list[0].group.position.distanceTo(list[1].group.position) : 1;
          const near = center.clone().add(dir.multiplyScalar(Math.max(2.6, spread * 1.25 + 1.8)));
          await camTo(near, center, 0.7);
        }
        glowLight.position.copy(center).add(new V3(0, 0.6, 0));
        list.forEach((c) => burst(c.group.position, 26));
        await tween(1.0, (k) => {
          const g = Math.sin(k * Math.PI);
          list.forEach((c) => { c.front.material.emissiveIntensity = g * 0.9; c.inner.position.y = g * 0.12; });
          glowLight.intensity = g * 8;
        });
        list.forEach((c) => { setFront(c, matchedTex(c.matchedName || "")); c.front.material.emissiveIntensity = 0; c.inner.position.y = 0; });
        glowLight.intensity = 0;
        await wait(0.35);
        if (doCam) {
          const tv = tableView();
          await camTo(tv.pos, tv.target, 0.7);
        }
      } finally {
        busyCount--;
      }
    });
  }

  let safeIsOpen = false;
  function setSafeOpenInstant(open) {
    safeIsOpen = open;
    doorPivot.rotation.y = open ? -1.85 : 0;
    safeLight.intensity = open ? 2.5 : 0;
    interiorMat.emissiveIntensity = open ? 0.3 : 0;
    papers.visible = open;
  }
  function playSafeOpen() {
    if (safeIsOpen) return Promise.resolve();
    return runSeq(async () => {
      scripted = true;
      const v = safeView();
      const out = v.pos.clone().sub(v.target).multiplyScalar(0.62);
      await camTo(v.target.clone().add(out), v.target, 1.0);
      const r0 = dial.rotation.y;
      await tween(1.1, (k) => { dial.rotation.y = r0 + k * Math.PI * 4; dialMat.emissiveIntensity = k * 0.6; });
      keyMat.emissiveIntensity = 1.2;
      await wait(0.25);
      papers.visible = true;
      await tween(1.4, (k) => {
        doorPivot.rotation.y = -1.85 * k;
        safeLight.intensity = 2.5 * k;
        interiorMat.emissiveIntensity = 0.3 * k;
      }, easeOut);
      burst(safeFrontCenter().add(new V3(0, 0, 0.4)), 30);
      safeIsOpen = true;
      keyMat.emissiveIntensity = 0;
      dialMat.emissiveIntensity = 0;
      await wait(0.8);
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
  function dialTick() {
    const r0 = dial.rotation.y;
    tween(0.18, (k) => { dial.rotation.y = r0 + k * 0.5; });
  }

  function playAccuse(id, correct) {
    const idx = Math.max(0, SUSPECT_IDS.indexOf(id));
    return runSeq(async () => {
      scripted = true;
      const far = suspectsView();
      const off = new V3(2.6, 0, 0);
      await camTo(far.pos.clone().sub(off), new V3(SUSPECT_X[0], 1.2, SUSPECT_Z), 0.8);
      await camTo(far.pos.clone().add(off), new V3(SUSPECT_X[2], 1.2, SUSPECT_Z), 1.4);
      const sx = SUSPECT_X[idx];
      suspectSpot.target.position.set(sx, 1, SUSPECT_Z);
      suspectSpot.position.set(sx, 4.6, SUSPECT_Z + 2.2);
      await camTo(new V3(sx, 1.55, SUSPECT_Z + 2.6), new V3(sx, 1.3, SUSPECT_Z), 0.9);
      tween(0.4, (k) => { suspectSpot.intensity = 40 * k; });
      if (correct) {
        lightMode = "bright";
        await wait(1.4);
      } else {
        lightMode = "dark";
        flashRed();
        await wait(1.4);
        lightMode = "normal";
      }
      tween(0.5, (k) => { suspectSpot.intensity = 40 * (1 - k); });
    });
  }

  // ================= 點擊卡牌（射線） =================
  let pickHandler = null;
  const raycaster = new THREE.Raycaster();
  let down = null;
  renderer.domElement.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  renderer.domElement.addEventListener("pointerup", (e) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const quick = performance.now() - down.t < 700;
    down = null;
    if (moved > 12 || !quick) return;
    if (openingToken) { skipOpening(); return; }
    if (screenName !== "game" || !pickHandler) return;
    const r = renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(cards.flatMap((c) => [c.back, c.front]), false);
    if (hits.length) pickHandler(hits[0].object.userData.index);
  });

  // ================= 每一格畫面 =================
  let last = performance.now();
  let flicker = 1, flickerUntil = 0;
  const lightNow = { k: 1 };
  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden) { last = now; return; }
    if (IS_MOBILE && now - last < 30) return;   // 手機最多約 30 fps，省電也比較不燙
    const dt = Math.min(0.25, (now - last) / 1000) * api.timeScale;   // 用真實時間，低幀率時動畫長度也不變
    last = now;
    clockT += dt;
    updateTweens();

    if (!scripted) {
      const g = goalView();
      const a = 1 - Math.exp(-dt * (screenName === "home" || screenName === "lobby" ? 1.2 : 3.2));
      cam.pos.lerp(g.pos, a);
      cam.target.lerp(g.target, a);
    }
    camera.position.copy(cam.pos);
    camera.lookAt(cam.target);

    // 燈光：一般／明亮（結局）／變暗（指認錯誤），檯燈偶爾閃一下
    const goalK = lightMode === "bright" ? 1.9 : lightMode === "dark" ? 0.3 : 1;
    lightNow.k += (goalK - lightNow.k) * (1 - Math.exp(-dt * 3));
    if (clockT > flickerUntil && Math.random() < dt * 0.12) flickerUntil = clockT + rnd(0.2, 0.5);
    flicker = clockT < flickerUntil ? (Math.random() < 0.5 ? 0.35 : 1) : 1;
    lampLight.intensity = LIGHT.lamp * lightNow.k * flicker;
    spot.intensity = LIGHT.spot * lightNow.k * flicker;
    bulbMat.emissiveIntensity = 2.5 * flicker;
    hemi.intensity = LIGHT.hemi * lightNow.k;
    moon.intensity = LIGHT.moon * (0.6 + 0.4 * lightNow.k);

    // 嫌疑人呼吸搖擺
    for (const id of SUSPECT_IDS) {
      const s = suspects[id], ph = s.userData.phase;
      s.userData.body.scale.y = 1 + Math.sin(clockT * 1.8 + ph) * 0.018;
      s.rotation.z = Math.sin(clockT * 0.7 + ph) * 0.025;
      s.rotation.y = Math.sin(clockT * 0.4 + ph) * 0.06;
    }

    // 雨
    for (let i = 0; i < RAIN_N; i++) {
      const o = i * 6, dy = rainVel[i] * dt;
      rainPos[o + 1] -= dy; rainPos[o + 4] -= dy;
      if (rainPos[o + 4] < 0) resetDrop(i, true);
    }
    rainGeo.attributes.position.needsUpdate = true;
    streakTex.offset.y -= dt * 0.35;

    // 灰塵
    for (let i = 0; i < DUST_N; i++) {
      const o = i * 3, s = dustSeed[i];
      dustPos[o] += Math.sin(clockT * 0.3 + s) * dt * 0.05;
      dustPos[o + 1] += Math.sin(clockT * 0.5 + s * 2) * dt * 0.04 + dt * 0.01;
      dustPos[o + 2] += Math.cos(clockT * 0.25 + s) * dt * 0.05;
      if (dustPos[o + 1] > TABLE_Y + 2.4) dustPos[o + 1] = TABLE_Y + 0.1;
    }
    dustGeo.attributes.position.needsUpdate = true;

    // 金色火花
    let anySpark = false;
    for (let i = 0; i < SPARK_N; i++) {
      if (sparkLife[i] <= 0) continue;
      anySpark = true;
      sparkLife[i] -= dt;
      const o = i * 3;
      sparkVel[o + 1] -= dt * 3.2;
      sparkPos[o] += sparkVel[o] * dt; sparkPos[o + 1] += sparkVel[o + 1] * dt; sparkPos[o + 2] += sparkVel[o + 2] * dt;
      if (sparkLife[i] <= 0) sparkPos[o + 1] = -99;
    }
    if (anySpark) sparkGeo.attributes.position.needsUpdate = true;

    // 結局的紙片
    if (paperMesh.visible) {
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new V3(1, 1, 1);
      paperState.forEach((p, i) => {
        p.p.y -= p.s * dt;
        p.p.x += Math.sin(clockT + i) * dt * 0.2;
        p.r.x += dt * 1.3; p.r.y += dt * 0.9;
        if (p.p.y < 0.05) { p.p.y = rnd(4, 5); p.p.x = rnd(-6, 6); p.p.z = rnd(-5, 5); }
        q.setFromEuler(e.set(p.r.x, p.r.y, 0));
        m4.compose(p.p, q, one);
        paperMesh.setMatrixAt(i, m4);
      });
      paperMesh.instanceMatrix.needsUpdate = true;
    }

    renderer.render(scene, camera);
  }

  new ResizeObserver(applyViewport).observe(container);
  window.addEventListener("resize", applyViewport);
  applyViewport();
  requestAnimationFrame(frame);

  // ================= 給 game.js 用的介面 =================
  const api = {
    active: true,
    timeScale: 1,   // 測試用：設成 0 可以暫停動畫
    onPick(fn) { pickHandler = fn; },
    isBusy() { return busyCount > 0 || seqRunning > 0 || !!openingToken; },
    setLayout(name, top, bottom) {
      const changed = name !== screenName || top !== insets.top || bottom !== insets.bottom;
      screenName = name;
      insets = { top, bottom };
      paperMesh.visible = name === "end";
      if (name === "end") lightMode = "bright";
      else if (lightMode === "bright" && !seqRunning) lightMode = "normal";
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
          if (prev === "up") enqueue(card, () => wait(0.15).then(() => shakeCard(card)).then(() => flipCard(card, false)));
          else { card.inner.rotation.x = 0; setFront(card, blankFront); }
        } else {
          enqueue(card, () => flipCard(card, true));
          newly.push(i);
        }
      });
      if (newly.length) playMatch(newly);
    },
    resetCards() {
      cards.forEach((c) => cardRoot.remove(c.group));
      cards = [];
      firstSync = true;
      setSafeOpenInstant(false);
      lightMode = "normal";
    },
    setSafeState(open) { if (open && !safeIsOpen && !seqRunning) setSafeOpenInstant(true); if (!open && safeIsOpen && !seqRunning) setSafeOpenInstant(false); },
    setSafeClues, playOpening, skipOpening, playSafeOpen, playAccuse, flashRed, shakeSafe, dialTick,
    // 測試用：卡牌中心在螢幕上的位置（CSS px）
    cardScreenPos(i) {
      const c = cards[i];
      if (!c) return null;
      const p = c.group.position.clone();
      p.project(camera);
      const r = renderer.domElement.getBoundingClientRect();
      return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height };
    },
    debug() { return { screen: screenName, cards: cards.length, busy: busyCount, seq: seqRunning, opening: !!openingToken, portrait, scripted, cam: cam.pos.toArray().map((v) => +v.toFixed(2)), t: +clockT.toFixed(2), door: +doorPivot.rotation.y.toFixed(2) }; },
  };
  return api;
}
