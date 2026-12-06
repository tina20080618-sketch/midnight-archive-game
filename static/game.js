// game.js —— 前端：每支手機各自畫畫面，每秒向後端問一次最新狀態（輪詢），規則都在後端。
const POLL_MS = 1000;
const STORE_KEY = "midnightRoom";

let cfg = null;          // 固定資料（簡介、嫌疑人…）
let st = null;           // 最新的房間狀態
let roomCode = null;     // 目前的房間邀請碼
let token = null;        // 這支手機的玩家密鑰（存在 localStorage，重新整理會自動回到房間）
let view = "board";      // 遊戲中的畫面：board / safe
let busy = false;        // 保險箱開門動畫播放中
let queued = null;       // 動畫期間收到的新狀態，動畫結束再套用
let polling = false;
let flipping = false;
let pollTimer = null;
let accuseBuilt = false;
let accuseOpen = false;
let code = "";           // 保險箱輸入中的密碼
let seen = { result: 0, safe: 0, accuse: 0, discover: 0, realize: 0, feed: 0, safeOpen: false };
let toastTimer = null;

const $ = (id) => document.getElementById(id);
// V2～V4：3D 場景（static/scene3d.js）。不能用 3D 時 S3() 回傳 null，就用原本的平面牌桌。
const S3 = () => (window.Scene3D && window.Scene3D.active ? window.Scene3D : null);
let animating = false;   // 3D 事件演出中（配對以外：保險箱、指認）
let currentScreen = "home";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, method = "GET", body = null) {
  const opt = { method, headers: { "Content-Type": "application/json" } };
  if (token) opt.headers["X-Player-Token"] = token;
  if (body) opt.body = JSON.stringify(body);
  const res = await fetch(path, opt);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || "發生錯誤，請再試一次。");
    err.status = res.status;
    throw err;
  }
  return data;
}

function setMessage(id, text, kind = "") {
  const el = $(id);
  el.textContent = text;
  el.className = "message " + kind;
}

function toast(text, kind = "") {
  const el = $("toast");
  el.textContent = text;
  el.className = "toast " + kind;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3800);
}

// ================= 首頁：建立 / 加入 =================
function caseHtml() {
  const items = cfg.timeline.map((t) => `<li><b>${t[0]}</b>${t[1]}</li>`).join("");
  return `<p>${cfg.intro}</p><h3>時間表</h3><ul class="timeline">${items}</ul>`;
}

function myName() {
  return $("input-name").value.trim();
}

async function createRoom() {
  $("home-error").textContent = "";
  try {
    const data = await api("/api/rooms", "POST", { name: myName() });
    enterRoom(data);
  } catch (e) {
    $("home-error").textContent = e.message;
  }
}

async function joinRoom() {
  $("home-error").textContent = "";
  const c = $("input-code").value.trim().toUpperCase();
  if (!c) { $("home-error").textContent = "請輸入邀請碼。"; return; }
  try {
    const data = await api(`/api/rooms/${encodeURIComponent(c)}/join`, "POST", { name: myName() });
    enterRoom(data);
  } catch (e) {
    $("home-error").textContent = e.message;
  }
}

function enterRoom(data) {
  roomCode = data.code;
  token = data.token;
  localStorage.setItem(STORE_KEY, JSON.stringify({ code: roomCode, token: token }));
  history.replaceState(null, "", location.pathname);
  st = null;
  seen = { result: 0, safe: 0, accuse: 0, discover: 0, realize: 0, feed: 0, safeOpen: false };
  accuseBuilt = false; accuseOpen = false;
  view = "board";
  $("board").innerHTML = "";
  applyState(data.state);
}

function forgetRoom(message) {
  roomCode = null;
  token = null;
  st = null;
  accuseBuilt = false; accuseOpen = false;
  localStorage.removeItem(STORE_KEY);
  render();
  if (message) $("home-error").textContent = message;
}

// ================= 輪詢 =================
async function poll() {
  if (!roomCode || polling) return;
  polling = true;
  try {
    const data = await api(`/api/rooms/${roomCode}/state`);
    applyState(data.state);
  } catch (e) {
    if (e.status === 404 || e.status === 403) forgetRoom(e.message);
  } finally {
    polling = false;
  }
}

let suppressAnim = false;   // 測試模式跳關時，不播放中間的演出
const PHASE_ORD = { lobby: 0, flip: 1, inspect: 2, explore: 3, accuse: 4, ended: 5 };
function isStaleState(prev, ns) {
  if (!prev || !ns) return false;
  if (ns.phase === "lobby") return false;
  return (PHASE_ORD[ns.phase] || 0) < (PHASE_ORD[prev.phase] || 0);
}
function applyState(ns) {
  if (busy || animating) { queued = ns; return; }
  const s3 = S3();
  if (st && ns && isStaleState(st, ns)) return;
  if (suppressAnim) {
    suppressAnim = false;
    seen.accuse = ns.last_accuse ? ns.last_accuse.seq : 0;
    seen.discover = ns.last_discover ? ns.last_discover.seq : seen.discover;
    seen.realize = ns.last_realize ? ns.last_realize.seq : seen.realize;
    if (ns.safe_open) seen.safeOpen = true;
    finishApply(ns, true);
    return;
  }
  if (s3 && st && ns) {
    let anim = null;
    const openingSafe = !seen.safeOpen && !st.safe_open && ns.safe_open && st.phase === "flip" && (ns.phase === "inspect" || ns.phase === "accuse");
    if (openingSafe) {
      seen.safeOpen = true;
      if (view !== "safe") { view = "safe"; render(); }
      anim = () => s3.playSafeOpen();
    } else if (ns.last_discover && ns.last_discover.seq > seen.discover && (st.phase === "inspect" || ns.phase === "inspect")) {
      const d = ns.last_discover;
      seen.discover = d.seq;
      anim = () => playDiscoverFx(d);
    } else if (st.phase === "inspect" && ns.phase === "explore") {
      anim = () => s3.playExitToCampus();
    } else if (ns.last_realize && ns.last_realize.seq > seen.realize) {
      const r = ns.last_realize;
      seen.realize = r.seq;
      anim = () => playRealizeFx(r.by);
    } else if (ns.last_accuse && ns.last_accuse.seq > seen.accuse && (st.phase === "accuse" || ns.phase === "accuse")) {
      const a = ns.last_accuse;
      const sus = cfg.suspects.find((x) => x.name === a.suspect);
      anim = () => s3.playAccuse(sus ? sus.id : "", a.correct, { big: bigText });
    }
    if (anim) {
      animating = true;
      queued = ns;
      Promise.resolve().then(anim).catch(() => {}).then(() => {
        animating = false;
        const latest = queued || ns;
        queued = null;
        finishApply(latest);
      });
      return;
    }
  }
  finishApply(ns);
}

function finishApply(ns, jumped = false) {
  const prev = st;
  announce(prev, ns);
  if (prev && prev.phase !== ns.phase) {
    if (ns.phase === "accuse") {
      view = "board";
      if (jumped) accuseOpen = true;
    } else if (ns.phase !== "ended") {
      accuseOpen = false;
    }
    if (ns.phase === "lobby") {
      accuseBuilt = false; accuseOpen = false; view = "board"; $("board").innerHTML = ""; code = "";
      pendingShare = null; stopSodaTimer(); hideDiscover(); hideFlashback();
      seen.safeOpen = false;
      if (S3()) { S3().resetCards(); S3().setExplore(false); S3().setInspect(false); }
    }
    if (ns.phase === "flip") view = "board";
    if (ns.phase === "inspect") view = "safe";
  }
  const startOpening = S3() && !jumped && prev && prev.phase === "lobby" && ns.phase === "flip";
  const startEnding = S3() && prev && prev.phase !== "ended" && ns.phase === "ended";
  const wasMine = prev && prev.me.is_current;
  st = ns;
  if (ns.safe_open) seen.safeOpen = true;
  if (ns.me.is_current && !wasMine && navigator.vibrate) navigator.vibrate(200);
  render();
  syncWorld(ns, jumped);
  if (startOpening) playOpening3D();
  if (startEnding) S3().playEnding();
  if (ns.phase === "ended" && (!prev || prev.phase !== "ended")) Music.fadeOut(9);
  else if (prev && prev.phase === "ended" && ns.phase !== "ended") Music.fadeIn();
  if (prev && ns.last_result && (!prev.last_result || ns.last_result.seq !== prev.last_result.seq) && ns.last_result.type === "match" && !S3()) refreshRail();
  if (ns.phase !== "lobby" && (!prev || prev.phase !== ns.phase)) refreshRail();
  if (ns.pending) {   // 翻開的牌時間到就馬上再問一次，不用等下一個一秒
    clearTimeout(pollTimer);
    pollTimer = setTimeout(poll, ns.pending_ms + 120);
  }
}

// 別人做的事（配對結果、輸入密碼、指認）用提示告訴大家
function announce(prev, ns) {
  const first = prev === null;
  const r = ns.last_result, s = ns.last_safe, a = ns.last_accuse;
  if (r && r.seq > seen.result) {
    if (!first) {
      if (r.type === "match") toast(r.player + " 配對成功！取得一條線索。" + (r.unlocked_now ? " 好像保險箱可以解開了！" : ""), "good");
      else if (r.type === "mismatch") toast(r.player + " 沒有配對成功。", "bad");
      else toast("房主略過了 " + r.player + " 的回合。");
    }
    seen.result = r.seq;
  }
  if (s && s.seq > seen.safe) {
    if (!first && ns.me.name !== s.by) {
      toast(s.correct ? s.by + " 打開了保險箱！" : s.by + " 輸入的密碼錯誤（全隊已錯 " + s.wrong_codes + " 次）", s.correct ? "good" : "bad");
    }
    seen.safe = s.seq;
  }
  if (a && a.seq > seen.accuse) {
    if (!first && ns.me.name !== a.by) {
      toast(a.by + " 指認了 " + a.suspect + (a.correct ? "：答對了！" : "：證據不足。"), a.correct ? "good" : "bad");
    }
    seen.accuse = a.seq;
  }
  const d = ns.last_discover;
  if (d && d.seq > seen.discover) {
    if (!first && !animating && ns.me.name !== d.by) toast(d.by + " 在保險箱裡發現了線索 " + d.id + "。", "good");
    // seq 若已在動畫路徑更新，這裡再寫一次也沒關係
    if (!animating) seen.discover = d.seq;
  }
  const rz = ns.last_realize;
  if (rz && rz.seq > seen.realize) {
    if (!first && !animating && ns.me.name !== rz.by) toast(rz.by + " 在乾冰汽水攤前停下了腳步……");
    if (!animating) seen.realize = rz.seq;
  }
  if (ns.feed && ns.feed.length) {
    const last = ns.feed[ns.feed.length - 1];
    if (last.seq > seen.feed) {
      if (!first && last.by !== ns.me.name && last.kind !== "realize") {
        toast((last.by ? last.by + "：" : "") + last.text);
        if (last.kind === "ping" || last.kind === "spot") showMapPing(last);
      }
      seen.feed = last.seq;
    }
  }
}


function isPhoneDevice() {
  const w = Math.min(window.innerWidth || 999, window.innerHeight || 999, screen.width || 999, screen.height || 999);
  return matchMedia("(pointer: coarse)").matches || matchMedia("(hover: none)").matches || w < 700;
}
function isLandscape() { return window.innerWidth > window.innerHeight; }
function inputFocused() {
  const a = document.activeElement;
  return !!(a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable));
}
function updatePhoneClass() {
  const phone = isPhoneDevice();
  const land = isLandscape();
  document.documentElement.classList.toggle("phone", phone);
  document.body.classList.toggle("phone", phone);
  document.documentElement.classList.toggle("landscape", land);
  document.documentElement.classList.toggle("portrait", !land);
  document.body.classList.toggle("phone-landscape", phone && land);
  document.body.classList.toggle("phone-portrait", phone && !land);
  const ov = $("rotate-overlay");
  if (ov) ov.hidden = !(phone && !land && !inputFocused() && !window.__E2E);
  if (typeof currentScreen !== "undefined") syncPhoneHud(currentScreen);
}
function fullscreenEl() {
  return document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement || null;
}
function requestFs(el) {
  const fn = el.requestFullscreen || el.webkitRequestFullscreen || el.webkitRequestFullScreen || el.mozRequestFullScreen || el.msRequestFullscreen;
  return fn ? fn.call(el) : null;
}
function exitFs() {
  const fn = document.exitFullscreen || document.webkitExitFullscreen || document.webkitCancelFullScreen || document.mozCancelFullScreen || document.msExitFullscreen;
  return fn ? fn.call(document) : null;
}
function syncFsBtn() {
  const fs = $("btn-fullscreen");
  if (!fs) return;
  const on = !!fullscreenEl();
  fs.classList.toggle("is-fullscreen", on);
  fs.setAttribute("aria-pressed", on ? "true" : "false");
  fs.dataset.state = on ? "on" : "off";
  if (!document.body.classList.contains("phone-landscape")) {
    fs.textContent = on ? "離開全螢幕" : "全螢幕";
  }
}
async function tryLandscapeFullscreen() {
  if (!isPhoneDevice()) {
    toast("全螢幕給手機橫式使用。");
    return;
  }
  const el = document.documentElement;
  try {
    if (fullscreenEl()) {
      const p = exitFs();
      if (p && p.then) await p;
    } else {
      const p = requestFs(el);
      if (!p && !fullscreenEl()) {
        toast("這個瀏覽器或 LINE／IG 內建視窗不支援全螢幕。請用 Chrome 開啟，或把網站加到主畫面再玩。");
        syncFsBtn();
        return;
      }
      if (p && p.then) await p;
    }
  } catch (e) {
    toast("無法進入全螢幕。請用 Chrome 開啟本頁，或把網站加到主畫面再玩。");
  }
  try {
    if (screen.orientation && screen.orientation.lock) await screen.orientation.lock("landscape");
  } catch (e) {}
  updatePhoneClass();
  syncFsBtn();
}
function showInappTip() {
  const tip = $("inapp-tip");
  if (!tip || sessionStorage.getItem("midnightInappTip") === "1") return;
  const ua = navigator.userAgent || "";
  const inapp = /Line\//i.test(ua) || /FBAN|FBAV/i.test(ua) || /Instagram/i.test(ua);
  if (!inapp) return;
  tip.hidden = false;
  const line = $("btn-line-open");
  if (line && /Line\//i.test(ua)) {
    try {
      const u = new URL(location.href);
      u.searchParams.set("openExternalBrowser", "1");
      line.href = u.toString();
      line.hidden = false;
    } catch (e) {}
  }
}
let hintFadeKey = "";
function armHintFade(el, key, ms) {
  if (!el) return;
  if (!key) { el.classList.add("hint-faded"); return; }
  if (hintFadeKey === key) return;
  hintFadeKey = key;
  el.classList.remove("hint-faded");
  clearTimeout(el._hintFadeT);
  el._hintFadeT = setTimeout(() => el.classList.add("hint-faded"), ms || 4000);
}

const hudHome = { music: null, fs: null };
function syncPhoneHud(current) {
  const tb = $("toolbar");
  const music = $("btn-music");
  const fs = $("btn-fullscreen");
  const testBtn = $("btn-test-toggle");
  const testPanel = $("test-panel");
  if (music && !hudHome.music) hudHome.music = music.parentNode;
  if (fs && !hudHome.fs) hudHome.fs = fs.parentNode;
  const slim = isPhoneDevice() && isLandscape() && tb && !tb.hidden;
  document.body.classList.toggle("phone-hud", !!slim);
  const park = (el, parent, before) => {
    if (!el || !parent || el.parentNode === parent) return;
    if (before && before.parentNode === parent) parent.insertBefore(el, before);
    else parent.appendChild(el);
  };
  if (slim) {
    park(music, tb);
    park(fs, tb);
    if (testBtn && st && st.test_mode) park(testBtn, tb);
  } else {
    if (music && hudHome.music) park(music, hudHome.music);
    if (fs && hudHome.fs) park(fs, hudHome.fs);
    if (testBtn && testPanel) park(testBtn, testPanel, testPanel.firstChild);
  }
  const chatBtn = $("btn-chat-toggle");
  if (chatBtn) chatBtn.hidden = !(slim && current === "explore");
  if (!(slim && current === "explore")) document.body.classList.remove("chat-open");
}

function bindPhoneShell() {
  updatePhoneClass();
  showInappTip();
  window.addEventListener("resize", updatePhoneClass);
  window.addEventListener("orientationchange", () => setTimeout(updatePhoneClass, 200));
  document.addEventListener("fullscreenchange", () => { updatePhoneClass(); syncFsBtn(); });
  document.addEventListener("webkitfullscreenchange", () => { updatePhoneClass(); syncFsBtn(); });
  document.addEventListener("focusin", updatePhoneClass);
  document.addEventListener("focusout", () => setTimeout(updatePhoneClass, 50));
  const fs = $("btn-fullscreen");
  if (fs) {
    fs.addEventListener("pointerdown", (e) => e.stopPropagation(), true);
    fs.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); tryLandscapeFullscreen(); });
  }
  ["btn-create", "btn-join", "btn-test", "btn-start"].forEach((id) => {
    const b = $(id);
    if (b) b.addEventListener("click", () => tryLandscapeFullscreen(), true);
  });
  const copy = $("btn-copy-url");
  if (copy) copy.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(location.href); toast("已複製網址"); }
    catch (e) { toast(location.href); }
  });
  const dis = $("btn-inapp-dismiss");
  if (dis) dis.addEventListener("click", () => { $("inapp-tip").hidden = true; sessionStorage.setItem("midnightInappTip", "1"); });
}

function showMsPage(n) {
  const p1 = $("ms-page-1"), p2 = $("ms-page-2");
  if (p1) p1.hidden = n !== 1;
  if (p2) p2.hidden = n !== 2;
}
let coverArmedAt = 0;
function armMsCover() {
  const el = $("ms-cover-overlay");
  coverArmedAt = Date.now() + 400;
  if (el) el.classList.add("is-arming");
  setTimeout(() => {
    const ov = $("ms-cover-overlay");
    if (ov) ov.classList.remove("is-arming");
  }, 400);
}
function coverIsArmed() { return Date.now() >= coverArmedAt; }
function showMsCover(front) {
  const el = $("ms-cover-overlay");
  const card = $("ms-cover-card");
  if (el) el.hidden = false;
  if (card && front) card.classList.remove("is-back");
  document.body.classList.add("holding-ms");
  armMsCover();
}
function hideMsCover() {
  const el = $("ms-cover-overlay");
  const card = $("ms-cover-card");
  if (el) el.hidden = true;
  if (card) card.classList.remove("is-back");
  document.body.classList.remove("holding-ms");
}
function flipMsCover(dir) {
  const card = $("ms-cover-card");
  const ov = $("ms-cover-overlay");
  if (!card || !ov || ov.hidden) return;
  if (dir == null) card.classList.toggle("is-back");
  else card.classList.toggle("is-back", dir > 0);
}
function coverShowing() {
  const el = $("ms-cover-overlay");
  return !!(el && !el.hidden);
}
function openMsOverlay() {
  const el = $("ms-overlay");
  if (!el) return;
  hideMsCover();
  el.hidden = false;
  showMsPage(1);
  const bar = $("ms-hold-bar");
  if (bar) bar.hidden = true;
  refreshMsCrisp();
}
function closeMsOverlay() {
  const el = $("ms-overlay");
  if (el) el.hidden = true;
}
function refreshMsCrisp() {
  const found = foundMap();
  [["ms-crisp-14", found.manuscript], ["ms-crisp-15", found.passage]].forEach(([id, on]) => {
    const b = $(id);
    if (!b) return;
    if (on) b.classList.add("recorded");
    const tag = b.querySelector(".ms-logged");
    if (tag && (on || b.classList.contains("recorded"))) tag.hidden = false;
  });
}
async function recordCrisp(item, btn) {
  if (!item || !st || st.phase !== "inspect") return;
  const found = foundMap();
  if ((item === "manuscript" && found.manuscript) || (item === "passage" && found.passage)) {
    if (btn) { btn.classList.add("recorded"); const t = btn.querySelector(".ms-logged"); if (t) t.hidden = false; }
    return;
  }
  if (btn) { btn.classList.add("recorded"); const t = btn.querySelector(".ms-logged"); if (t) t.hidden = false; }
  toast("記入線索");
  await onInspectTap(item);
  refreshMsCrisp();
}
function putMsBack() {
  closeMsOverlay();
  hideMsCover();
  const bar = $("ms-hold-bar");
  if (bar) bar.hidden = true;
  const s3 = S3();
  if (s3 && s3.putBackManuscript) s3.putBackManuscript();
}
function onHoldMs(ev) {
  const bar = $("ms-hold-bar");
  if (ev === "up") {
    closeMsOverlay();
    showMsCover(true);
    if (bar) bar.hidden = false;
  } else if (ev === "open") {
    openMsOverlay();
  } else if (ev === "back") {
    closeMsOverlay();
    hideMsCover();
    if (bar) bar.hidden = true;
  } else if (ev === "flip") {
    flipMsCover();
  }
}

// ================= 畫面切換 =================
function render() {
  const screens = ["home", "lobby", "game", "safe", "explore", "accuse", "end"];
  let current = "home";
  if (st) {
    if (st.phase === "lobby") current = "lobby";
    else if (st.phase === "ended") current = "end";
    else if (st.phase === "accuse") current = accuseOpen ? "accuse" : "explore";
    else if (st.phase === "explore") current = "explore";
    else if (st.phase === "inspect") current = "safe";
    else current = view === "safe" ? "safe" : "game";
  }
  screens.forEach((s) => { const el = $("screen-" + s); if (el) el.hidden = s !== current; });
  $("toolbar").hidden = !(current === "game" || current === "safe" || current === "accuse" || current === "explore");
  currentScreen = current;
  screens.forEach((s) => document.body.classList.toggle("screen-" + s, s === current));
  document.body.classList.toggle("inspecting", !!(st && st.phase === "inspect" && st.safe_open));
  $("test-panel").hidden = !(st && st.test_mode);
  const showCam = (current === "explore") || (current === "safe" && st && st.phase === "inspect" && st.safe_open);
  const resetBtn = $("btn-reset-view");
  if (resetBtn) resetBtn.hidden = !showCam;
  const realizeCta = !!(st && st.phase === "accuse" && current !== "accuse");
  const inspectOn = !!(st && st.phase === "inspect" && st.safe_open && current === "safe");
  const vc = $("view-controls");
  if (vc) vc.hidden = !(isPhoneDevice() && inspectOn);
  ["btn-view-left", "btn-view-right"].forEach((id) => {
    const b = $(id);
    if (b) b.hidden = !inspectOn;
  });
  const ecc = $("explore-cam-controls");
  if (ecc) ecc.hidden = !(current === "explore" && st && st.phase === "explore");
  const fsBtn = $("btn-fullscreen");
  if (fsBtn) fsBtn.hidden = !isPhoneDevice();
  const goAcc = $("btn-go-accuse");
  if (goAcc) goAcc.hidden = !(st && st.phase === "accuse" && current !== "accuse");
  if (st && !$("toolbar").hidden) renderToolbar(current);
  syncPhoneHud(current);
  layout3D();
  if (!st) return;
  if (current === "lobby") renderLobby();
  if (current === "game") renderBoard();
  if (current === "safe") renderSafe();
  if (current === "explore") renderExplore();
  if (current === "accuse") renderAccuse();
  if (current === "end") renderEnd();
}

// 告訴 3D 場景：畫面上下被 HTML 擋住多少，鏡頭要把內容放在中間可見的區域
function layout3D() {
  const s3 = S3();
  if (!s3) return;
  const vs = s3.viewSize && s3.viewSize();
  const H = (vs && vs.h) || window.innerHeight;
  const tbEl = $("toolbar");
  const tb = tbEl.hidden ? 0 : Math.ceil(tbEl.getBoundingClientRect().height);
  document.documentElement.style.setProperty("--tb", tb + "px");
  let top = 0, bottom = 0;
  const c = currentScreen;
  if (c === "game") { top = tb; bottom = Math.ceil($("screen-game").getBoundingClientRect().height); }
  else if (c === "safe") {
    if (st && st.phase === "inspect") {
      const slim = isPhoneDevice() && isLandscape();
      top = tb + (slim ? 8 : 44);
      bottom = st.safe_all_found ? 64 : (isPhoneDevice() ? (slim ? 8 : 56) : 16);
    } else {
      top = tb; bottom = H - tb - H * 0.34;
    }
  }
  else if (c === "explore") {
    const slim = isPhoneDevice() && isLandscape();
    top = slim ? Math.max(tb, 44) : 52;
    bottom = slim ? 64 : 132;
  }
  else if (c === "accuse") { top = tb; bottom = H - tb - H * 0.36; }
  else if (c === "end") { top = 0; bottom = H * 0.55; }
  else { top = 0; bottom = H * 0.62; }
  const rail = $("clue-rail");
  const railOn = !!st && (c === "game" || (c === "safe" && st.phase !== "inspect")) && window.innerWidth >= 900;
  rail.hidden = !railOn;
  const right = railOn ? Math.ceil(rail.getBoundingClientRect().width) + 16 : 0;
  s3.setLayout(c, top, Math.max(0, bottom), right);
  if (st) s3.setCaseRestored(st.phase === "ended");
  if (st && !animating) s3.setSafeState(!!st.safe_open);
}

function dot(p) { return `<span class="dot ${p.online ? "on" : ""}"></span>`; }

function renderToolbar(current) {
  $("round-text").textContent = st.phase === "flip" ? "第 " + st.round + " 回合" : st.phase === "inspect" ? "箱內調查" : st.phase === "explore" ? "探索時間" : "調查中";
  const mine = st.me.is_current;
  $("current-text").textContent = st.phase !== "flip" ? "全隊一起調查（不限回合）" : mine ? "輪到你了！" : "輪到：" + st.current_name;
  $("players-bar").innerHTML = st.players.map((p, i) => {
    const active = st.phase === "flip" && i === st.current ? " active" : "";
    const me = i === st.me.index ? "（我）" : "";
    return `<span class="chip${active}">${dot(p)}${p.name}${me}：${p.clue_count} 條線索</span>`;
  }).join("");
  const hp = $("hud-players");
  if (hp) {
    const slim = isPhoneDevice() && isLandscape();
    const clues = st.players.reduce((n, p) => n + (p.clue_count || 0), 0);
    hp.textContent = st.players.length + "人 · " + clues + "條";
    hp.hidden = !slim;
  }
  $("btn-safe").hidden = !(st.phase === "flip" && st.safe_unlocked && current !== "safe");
  $("btn-board").hidden = !(st.phase === "flip" && current === "safe");
  const canAccuse = st.phase === "inspect" || st.phase === "explore" || st.phase === "accuse";
  $("btn-accuse").hidden = !canAccuse;
}
function goToAccuse() {
  if (!st) return;
  if (st.phase === "accuse") {
    accuseOpen = true;
    render();
    syncWorld(st);
    const el = $("screen-accuse");
    if (el) el.scrollTop = 0;
    const cards = $("accuse-suspects");
    if (cards) cards.scrollIntoView({ block: "nearest" });
    return;
  }
  toast("先在園遊會找找看關鍵的發現，就能去指認。");
}


// ================= 等待室 =================
function renderLobby() {
  $("lobby-code").textContent = st.code;
  $("lobby-count").textContent = st.players.length + "／" + st.max_players;
  $("lobby-players").innerHTML = st.players.map((p, i) =>
    `<li>${dot(p)}<span>${p.name}</span>${i === st.me.index ? '<span class="you">（你）</span>' : ""}${p.is_host ? '<span class="host">房主</span>' : ""}</li>`).join("");
  const isHost = st.me.is_host;
  $("btn-start").hidden = !isHost;
  $("btn-start").disabled = !st.can_start;
  if (isHost) {
    $("lobby-note").textContent = st.can_start
      ? "人到齊了就可以按「開始調查」。"
      : "需要 " + st.min_players + "～" + st.max_players + " 位玩家才能開始（現在 " + st.players.length + " 位）。";
  } else {
    $("lobby-note").textContent = "請等房主按「開始調查」……";
  }
}

async function startRoom() {
  $("lobby-error").textContent = "";
  try {
    const data = await api(`/api/rooms/${roomCode}/start`, "POST");
    applyState(data.state);
  } catch (e) {
    $("lobby-error").textContent = e.message;
  }
}

async function leaveRoom() {
  try { await api(`/api/rooms/${roomCode}/leave`, "POST"); } catch (e) { /* 房間可能已經不在了 */ }
  forgetRoom("");
}

function inviteLink() {
  return location.origin + location.pathname + "?room=" + st.code;
}

async function copyLink() {
  const link = inviteLink();
  try {
    await navigator.clipboard.writeText(link);
    toast("已複製邀請連結！", "good");
  } catch (e) {
    window.prompt("複製這個邀請連結傳給朋友：", link);
  }
}

// ================= 第一階段：翻牌 =================
function renderBoard() {
  const mine = st.me.is_current;
  const bar = $("turnbar");
  bar.className = "turnbar" + (mine ? " mine" : "");
  bar.textContent = st.test_mode
    ? "🧪 測試模式：現在幫「" + st.current_name + "」翻兩張牌"
    : mine ? "輪到你了！請翻兩張牌" : "輪到 " + st.current_name + "，請等一下……";

  const grid = $("board");
  const s3 = S3();
  if (s3) {
    grid.innerHTML = "";
    s3.syncCards(st.cards);
    const ups = st.cards.map((c, i) => (c.text && c.matched_by === null ? { i, text: c.text } : null)).filter(Boolean);
    const cap = $("reveal-caption");
    const zoom = $("flip-zoom");
    cap.hidden = true;
    zoom.hidden = ups.length === 0;
    zoom.innerHTML = ups.map((c) =>
      '<article class="flip-zoom-card"><div class="fz-no">第 ' + (c.i + 1) + ' 號線索牌</div><p></p></article>'
    ).join("");
    [...zoom.querySelectorAll(".flip-zoom-card p")].forEach((p, i) => { p.textContent = ups[i].text; });
    if (ups.length) layout3D();
  } else if (grid.children.length !== st.cards.length) {
    grid.innerHTML = "";
    st.cards.forEach((c, i) => {
      const el = document.createElement("div");
      el.className = "card";
      el.innerHTML = '<div class="card-inner"><div class="card-face card-back"><span class="card-num">' + (i + 1) + '</span><span class="card-lab">檔案室</span></div><div class="card-face card-front"></div></div>';
      el.addEventListener("click", () => onCardClick(i));
      grid.appendChild(el);
    });
  }
  if (!s3) st.cards.forEach((c, i) => updateCard(grid.children[i], c));

  const banner = $("banner");
  if (st.safe_unlocked) {
    banner.hidden = false;
    banner.textContent = st.all_matched
      ? "所有線索牌都配對完了！好像保險箱可以解開了，按上方「🔐 保險箱」。"
      : "好像保險箱可以解開了！任何人都可以按上方「🔐 保險箱」，也可以繼續翻牌。";
  } else {
    banner.hidden = true;
  }
  $("host-tools").hidden = !st.me.is_host;
  layout3D();
}

function updateCard(el, card) {
  const face = el.querySelector(".card-front");
  if (card.matched_by !== null) {
    el.classList.add("flipped", "matched");
    face.textContent = "已配對（" + card.matched_by + "）";
  } else if (card.text) {
    el.classList.remove("matched");
    el.classList.add("flipped");
    el.dataset.closing = "";
    face.textContent = card.text;
  } else if (el.classList.contains("flipped") && !el.dataset.closing) {
    // 沒配對成功：抖一下再翻回去
    el.dataset.closing = "1";
    el.classList.add("shake");
    setTimeout(() => {
      el.classList.remove("shake", "flipped");
      setTimeout(() => {
        if (!el.classList.contains("flipped")) face.textContent = "";
        el.dataset.closing = "";
      }, 700);
    }, 480);
  }
}

async function onCardClick(i) {
  if (!st || st.phase !== "flip" || flipping || busy || animating) return;
  if (S3() && S3().isBusy()) return;   // 動畫播放中先不能點
  if (!st.me.is_current) {
    setMessage("message", "還沒輪到你，現在是 " + st.current_name + " 的回合。", "bad");
    return;
  }
  const c = st.cards[i];
  if (st.pending || c.matched_by !== null || c.text) return;
  flipping = true;
  setMessage("message", "");
  try {
    const data = await api(`/api/rooms/${roomCode}/flip`, "POST", { index: i });
    applyState(data.state);
  } catch (e) {
    setMessage("message", e.message, "bad");
  } finally {
    flipping = false;
  }
}

async function skipTurn() {
  try {
    const data = await api(`/api/rooms/${roomCode}/skip`, "POST");
    applyState(data.state);
  } catch (e) {
    setMessage("message", e.message, "bad");
  }
}

// ================= 我的線索 / 嫌疑人 / 案情 =================
async function openMyClues() {
  try {
    const all = await api(`/api/rooms/${roomCode}/my_clues`);
    let data = all;
    let tabs = "";
    if (all.all_players) {   // 測試模式：可以切換看每位玩家的線索本
      if (notebookPlayer >= all.all_players.length) notebookPlayer = 0;
      data = all.all_players[notebookPlayer];
      tabs = '<div class="nb-tabs">' + all.all_players.map((p, i) =>
        `<button type="button" class="nb-tab${i === notebookPlayer ? " on" : ""}" data-nb="${i}">${p.player}</button>`).join("") + "</div>";
    }
    $("clues-title").textContent = all.all_players ? "🧪 測試模式：所有玩家的線索本" : data.player + " 的線索（只有你的手機看得到）";
    const box = $("clues-body");
    const matched = data.matched || data.clues || [];
    const fragments = data.fragments || [];
    let html = tabs + (all.all_players ? "<h3 class=\"nb-who\">" + data.player + "</h3>" : "") + "<h4>配對成功</h4>";
    if (matched.length === 0) html += '<p class="empty">還沒有配對成功的線索。</p>';
    else {
      html += '<ul class="clue-list">';
      matched.forEach((c) => {
        html += "<li>" + (c.star ? "⭐ " : "") + "線索 " + c.id + "：" + c.text + "</li>";
      });
      html += "</ul>";
    }
    const pub = (st && st.public_clues) || [];
    if (pub.length) {
      html += "<h4>保險箱裡找到的線索</h4><ul class=\"clue-list\">";
      pub.forEach((c) => { html += "<li>線索 " + c.id + "：" + c.text + (c.by ? "（" + c.by + "）" : "") + "</li>"; });
      html += "</ul>";
    }
    html += "<h4>翻過的碎片</h4>";
    if (fragments.length === 0) html += '<p class="empty">還沒有翻過、尚未配對的碎片。</p>';
    else {
      html += '<ul class="clue-list">';
      fragments.forEach((f) => {
        html += "<li>第 " + f.number + " 號牌：" + f.text + "</li>";
      });
      html += "</ul>";
    }
    box.innerHTML = html;
    box.querySelectorAll("[data-nb]").forEach((b) => b.addEventListener("click", () => { notebookPlayer = +b.dataset.nb; openMyClues(); }));
    $("modal-clues").hidden = false;
  } catch (e) {
    toast(e.message, "bad");
  }
}

function closeMyClues() {
  $("modal-clues").hidden = true;
  $("clues-body").innerHTML = "";
}

function suspectCards(withAccuse) {
  return cfg.suspects.map((s) => `
    <div class="suspect">
      <div class="avatar">🧑‍🎓</div>
      <h4>${s.name}</h4>
      <div class="sub">${s.title}</div>
      <p>${s.bio}</p>
      ${withAccuse ? `<button type="button" class="primary" data-suspect="${s.id}">指認 ${s.name}</button>` : ""}
    </div>`).join("");
}

// ================= 第二階段：保險箱 =================
function buildKeypad() {
  const pad = $("keypad");
  pad.innerHTML = "";
  // 密碼盤格式：1 2 3 / 4 5 6 / 7 8 9 / (空) 0 (空)
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", ""].forEach((k) => {
    const b = document.createElement("button");
    b.type = "button";
    if (k === "") { b.className = "blank"; b.disabled = true; }
    else { b.textContent = k; b.addEventListener("click", () => pressKey(k)); }
    pad.appendChild(b);
  });
}

function pressKey(k) {
  if (!st || st.safe_open || busy) return;
  if (code.length < 4) { code += k; if (S3()) S3().dialTick(); }
  showCode();
}

function showCode() {
  $("code-display").textContent = code + "_".repeat(4 - code.length);
  if (S3() && !(st && st.safe_open)) S3().setDial(code);
}

function renderSafe() {
  const chalk = st.chalk;
  if (chalk) {
    $("chalk-arrows").innerHTML = chalk.arrows.map((a) => `<span>${a}</span>`).join("");
    $("chalk-rows").innerHTML = chalk.rows.map((row) => {
      const digits = row.digits.split("").map((d, i) => (i === row.circle ? `<span class="circled">${d}</span>` : d)).join("");
      return `<div>${digits}<span class="mark">✗</span></div>`;
    }).join("");
  }
  $("hint-list").innerHTML = st.hints.map((h) => `<div class="hint-card">💡 提示：${h}</div>`).join("");
  showCode();
  const inspecting = st.phase === "inspect" && st.safe_open;
  const bar = $("inspect-bar");
  if (bar) {
    bar.hidden = !inspecting;
    if (inspecting) {
      const found = (st.public_clues || []).filter((c) => c.id >= 13);
      $("inspect-found").innerHTML = found.map((c) => `<li>線索 ${c.id}：${c.text}${c.by ? `（${c.by}）` : ""}</li>`).join("");
      $("inspect-hint").textContent = found.length >= 3
        ? "三條線索都找到了。可以到校園走走。"
        : "拖曳轉動、點發亮的地方碰碰看";
      armHintFade($("inspect-hint"), "inspect:" + (found.length >= 3 ? "done" : "play"));
      $("btn-to-campus").hidden = !st.safe_all_found;
    }
  }
  const layout = document.querySelector("#screen-safe .safe-layout");
  if (layout) layout.hidden = !!inspecting;
  $("hint-list").hidden = !!inspecting;
}

async function confirmCode() {
  if (busy || !st || st.safe_open) return;
  if (code.length !== 4) { setMessage("safe-message", "請輸入四位數字密碼。", "bad"); return; }
  try {
    const data = await api(`/api/rooms/${roomCode}/safe`, "POST", { code });
    code = "";
    if (data.correct && S3()) {
      setMessage("safe-message", "密碼正確！保險箱打開了……", "good");
      applyState(data.state);        // 3D：偵測到 flip→inspect 會自動播開門動畫
      setMessage("safe-message", "");
    } else if (data.correct) {
      busy = true;                      // 開門動畫期間，先不套用別的狀態
      setMessage("safe-message", "密碼正確！保險箱打開了……", "good");
      $("safe").classList.add("open");
      await sleep(1900);
      busy = false;
      $("safe").classList.remove("open");
      setMessage("safe-message", "");
      queued = null;
      applyState(data.state);
    } else {
      applyState(data.state);
      if (S3()) { S3().flashRed(); S3().shakeSafe(); }
      const box = $("code-display");
      box.classList.add("shake");
      setTimeout(() => box.classList.remove("shake"), 500);
      setMessage("safe-message", "密碼錯誤！（全隊已錯 " + data.state.wrong_codes + " 次）", "bad");
    }
  } catch (e) {
    code = "";
    showCode();
    setMessage("safe-message", e.message, "bad");
  }
}

// ================= 第三階段：指認 / 結局 =================
function renderAccuse() {
  if (!accuseBuilt) {
    $("scene-text").innerHTML = (st.scene || []).map((p) => `<p>${p}</p>`).join("");
    $("accuse-public-list").innerHTML = (st.public_clues || []).map((c) => `<li>線索 ${c.id}：${c.text}</li>`).join("");
    $("accuse-suspects").innerHTML = suspectCards(true);
    $("accuse-suspects").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => accuse(b.dataset.suspect)));
    accuseBuilt = true;
  }
  const a = st.last_accuse;
  if (a && !a.correct) {
    setMessage("accuse-message", a.by + " 指認了 " + a.suspect + "：證據不足！（全隊已指認錯誤 " + st.accuse_wrong + " 次）再討論看看吧。", "bad");
  }
}

async function accuse(id) {
  const s = cfg.suspects.find((x) => x.id === id);
  if (!confirm("確定要指認「" + s.name + "」嗎？（結果會同步給所有人）")) return;
  try {
    const data = await api(`/api/rooms/${roomCode}/accuse`, "POST", { suspect: id });
    applyState(data.state);
  } catch (e) {
    setMessage("accuse-message", e.message, "bad");
  }
}

function renderEnd() {
  $("ending-text").innerHTML = st.ending.map((p) => `<p>${p}</p>`).join("");
}

async function restart() {
  try {
    const data = await api(`/api/rooms/${roomCode}/restart`, "POST");
    $("board").innerHTML = "";
    if (S3()) S3().resetCards();
    applyState(data.state);
  } catch (e) {
    toast(e.message, "bad");
  }
}

// ================= 測試模式：一個人用一支手機試玩 =================
async function createTestRoom() {
  $("home-error").textContent = "";
  try {
    const data = await api("/api/rooms/test", "POST", { name: myName() || "我" });
    enterRoom(data);
    toast("已建立測試房間：自動加入 2 位假玩家，這支手機可以幫所有人翻牌。", "good");
  } catch (e) {
    $("home-error").textContent = e.message;
  }
}

async function testJump(to) {
  if (!st || !st.test_mode) return;
  if (to === "opening") {
    if (!S3()) { toast("這台裝置是平面版，沒有 3D 開場。"); return; }
    if (S3().isBusy()) S3().skipOpening();
    playOpening3D();
    return;
  }
  if (busy || animating) { toast("動畫播放中，請稍等。"); return; }
  try {
    const data = await api(`/api/rooms/${roomCode}/test/jump`, "POST", { to });
    if (S3()) S3().resetCards();
    $("board").innerHTML = "";
    accuseBuilt = false; accuseOpen = false;
    code = "";
    hideDiscover();
    hideFlashback();
    pendingShare = null;
    stopSodaTimer();
    suppressAnim = true;
    const ns = data.state;
    seen.result = ns.last_result ? ns.last_result.seq : seen.result;
    seen.discover = ns.last_discover ? ns.last_discover.seq : seen.discover;
    seen.realize = ns.last_realize ? ns.last_realize.seq : seen.realize;
    applyState(ns);
    view = (to === "safe" || to === "inspect") ? "safe" : "board";
    render();
    refreshRail();
  } catch (e) {
    toast(e.message, "bad");
  }
}

// ================= 開場的字幕與嫌疑人介紹 =================
function playOpening3D() {
  const s3 = S3();
  if (!s3) return;
  s3.playOpening({
    caption(text) {
      const el = $("cine-caption");
      if (!text) { el.classList.remove("on"); return; }
      el.textContent = text;
      el.classList.remove("on");
      void el.offsetWidth;
      el.classList.add("on");
    },
    suspect(i) {
      const el = $("intro-card");
      if (i < 0 || !cfg) { el.hidden = true; return; }
      const s = cfg.suspects[i];
      const last = i >= 2;
      el.innerHTML = `<div class="intro-no">嫌疑人 ${i + 1}／3</div><h3>${s.name}</h3><div class="sub">${s.title}</div><p>${s.bio}</p>
        <button type="button" class="intro-next" id="btn-next-suspect">${last ? "看完了" : "下一位"}</button>`;
      el.hidden = false;
      el.classList.remove("pop");
      void el.offsetWidth;
      el.classList.add("pop");
      const btn = $("btn-next-suspect");
      if (btn) btn.addEventListener("click", (e) => { e.stopPropagation(); if (S3()) S3().nextSuspect(); });
    },
  });
}

// ================= 配對成功：線索文字飛進右側線索欄 =================
let railIds = new Set();
let notebookPlayer = 0;
async function refreshRail() {
  if (!roomCode || !st) return [];
  try {
    const all = await api(`/api/rooms/${roomCode}/my_clues`);
    let items = [];
    if (all.all_players) all.all_players.forEach((p) => p.matched.forEach((c) => items.push({ ...c, who: p.player })));
    else items = (all.matched || []).map((c) => ({ ...c, who: null }));
    (st.public_clues || []).forEach((c) => {
      if (!items.some((x) => x.id === c.id)) items.push({ ...c, who: c.by || null });
    });
    items.sort((a, b) => a.id - b.id);
    const fresh = items.filter((c) => !railIds.has(c.id));
    railIds = new Set(items.map((c) => c.id));
    $("rail-list").innerHTML = items.length
      ? items.map((c) => `<li data-id="${c.id}">${c.star ? "⭐ " : ""}<b>線索 ${c.id}</b>${c.who ? `<span class="who">（${c.who}）</span>` : ""}<br>${c.text}</li>`).join("")
      : '<li class="empty">配對成功的線索會飛到這裡。</li>';
    $("rail-count").textContent = items.length;
    $("btn-myclues").dataset.count = items.length || "";
    return fresh;
  } catch (e) {
    return [];
  }
}

async function onMatchFx(info) {
  const mineOrTest = st && (st.test_mode || info.by === st.me.name);
  let text = info.texts.join(" ＋ ");
  let target = null;
  if (mineOrTest) {
    const fresh = await refreshRail();
    if (fresh.length) text = "線索 " + fresh[0].id + "：" + fresh[0].text;
    target = !$("clue-rail").hidden ? $("clue-rail") : $("btn-myclues");
  } else {
    const idx = st ? st.players.findIndex((p) => p.name === info.by) : -1;
    target = idx >= 0 ? $("players-bar").children[idx] : $("btn-myclues");
  }
  const fly = document.createElement("div");
  fly.className = "clue-fly";
  fly.textContent = text;
  fly.style.left = info.pos.x + "px";
  fly.style.top = info.pos.y + "px";
  document.body.appendChild(fly);
  requestAnimationFrame(() => fly.classList.add("show"));
  await sleep(1100);   // 線索文字先浮現在卡片上方
  const r = target && !target.hidden ? target.getBoundingClientRect() : { left: innerWidth - 40, top: 40, width: 0, height: 0 };
  fly.classList.add("go");
  fly.style.left = r.left + r.width / 2 + "px";
  fly.style.top = r.top + Math.min(r.height / 2, 40) + "px";
  await sleep(850);
  fly.remove();
  if (target) { target.classList.remove("bump"); void target.offsetWidth; target.classList.add("bump"); }
}

// ================= 調查／探索：線索卡、聊天、領悟演出 =================
let pendingShare = null;
let sodaTimer = null;
function stopSodaTimer() { if (sodaTimer) { clearTimeout(sodaTimer); sodaTimer = null; } }
function hideDiscover() { const el = $("discover-card"); if (el) el.hidden = true; }
function hideFlashback() { const el = $("flashback"); if (el) { el.hidden = true; el.innerHTML = ""; } }
function showDiscover({ who, text, shareId, soda }) {
  const el = $("discover-card");
  if (!el) return;
  $("discover-who").textContent = who || "發現";
  $("discover-text").textContent = text;
  $("discover-actions").hidden = !shareId;
  $("soda-actions").hidden = !soda;
  pendingShare = shareId || (soda ? "soda" : null);
  el.hidden = false;
}
function foundMap() {
  const m = {};
  (st && st.safe_found ? st.safe_found : []).forEach((k) => { m[k] = true; });
  return m;
}
function syncWorld(ns, jumped) {
  const s3 = S3();
  if (!s3 || !ns) return;
  if (ns.phase === "inspect") {
    s3.setExplore(false);
    s3.setFoundItems(foundMap());
    if (ns.safe_open && !s3.isBusy()) s3.setInspect(true);
  } else if (ns.phase === "explore" || (ns.phase === "accuse" && !accuseOpen)) {
    s3.setInspect(false);
    s3.setExplore(true);
    s3.setPeers(ns.poses || [], ns.me.name);
    if (ns.explore_hint) {
      const h = $("explore-hint");
      if (h) h.hidden = false;
    }
    if (ns.my_soda && !ns.soda_shared) armSodaShare();
    renderFeed(ns.feed || []);
    drawMinimap(ns);
  } else if (ns.phase !== "explore") {
    if (jumped || (st && st.phase === "explore") || accuseOpen) s3.setExplore(false);
    s3.setInspect(false);
  }
}
async function playDiscoverFx(d) {
  const s3 = S3();
  if (s3) await s3.playDiscover(d.item);
  showDiscover({ who: (d.by ? d.by + " 發現" : "發現") + " 線索 " + d.id, text: d.text });
  setTimeout(() => { if ($("discover-actions").hidden && $("soda-actions").hidden) hideDiscover(); }, 4200);
  refreshRail();
}
async function onInspectTap(item, point) {
  if (item === "metal") { toast("只是普通的鐵板。"); return; }
  if (item === "prop") { toast("只是書架上的東西。"); return; }
  if (!st || st.phase !== "inspect" || busy || animating) return;
  try {
    const data = await api(`/api/rooms/${roomCode}/discover`, "POST", { item });
    if (data.already) {
      showDiscover({ who: "線索 " + data.clue.id, text: data.clue.text });
      setTimeout(hideDiscover, 2800);
      if (S3()) S3().setFoundItems(foundMap());
      return;
    }
    applyState(data.state || st);
  } catch (e) { toast(e.message, "bad"); }
}
async function goToCampus() {
  try {
    const data = await api(`/api/rooms/${roomCode}/explore`, "POST");
    applyState(data.state);
  } catch (e) { toast(e.message, "bad"); }
}
async function onWalk(info) {
  const s3 = S3();
  if (!st || st.phase !== "explore") return;
  try {
    if (info.type === "walk" || info.type === "spot") {
      if (s3) s3.walkTo(info.x, info.z);
      await api(`/api/rooms/${roomCode}/move`, "POST", { x: info.x, z: info.z });
    }
    if (info.type === "spot") {
      const data = await api(`/api/rooms/${roomCode}/visit`, "POST", { spot: info.id });
      const sp = data.spot;
      if (sp.trigger) {
        showDiscover({ who: "你發現了「" + sp.name + "」", text: sp.line, soda: !data.soda_shared });
        armSodaShare();
      } else {
        showDiscover({ who: "「" + sp.name + "」", text: sp.line, shareId: data.shared ? null : sp.id });
      }
    }
  } catch (e) { toast(e.message, "bad"); }
}
function armSodaShare() {
  if (sodaTimer || (st && st.soda_shared)) return;
  sodaTimer = setTimeout(() => { sodaTimer = null; sharePending(true); }, 15000);
}
async function sharePending(isSoda) {
  const id = isSoda || pendingShare === "soda" ? "soda" : pendingShare;
  if (!id) { hideDiscover(); return; }
  try {
    const data = await api(`/api/rooms/${roomCode}/share`, "POST", { spot: id });
    hideDiscover();
    pendingShare = null;
    stopSodaTimer();
    if (data.state) applyState(data.state);
    else poll();
  } catch (e) { toast(e.message, "bad"); }
}
async function playRealizeFx(by) {
  hideDiscover();
  const s3 = S3();
  const p = s3 ? s3.playRealize(by) : sleep(800);
  toast((by || "有人") + " 在乾冰汽水攤前停下了腳步……");
  const slides = [
    "保險箱內部摸起來很冰涼……",
    "下午 3:00，保險箱發出了濕度警報。",
    "林知夏那時帶著水壺，進去觀看手稿。",
    "兇手是…",
  ];
  for (const t of slides) {
    showFlashback(t);
    await sleep(1400);
  }
  hideFlashback();
  await p;
}
function showFlashback(text) {
  const el = $("flashback");
  if (!el) return;
  el.innerHTML = `<div class="fb">${text}</div>`;
  el.hidden = false;
}
function renderFeed(items) {
  const box = $("feed");
  if (!box) return;
  box.innerHTML = (items || []).slice(-20).map((it) =>
    `<div class="item"><b>${it.by || ""}</b> ${it.text}</div>`).join("");
  box.scrollTop = box.scrollHeight;
}
function renderExplore() {
  renderFeed(st.feed || []);
  const h = $("explore-hint");
  if (h) h.hidden = !st.explore_hint;
  const walk = $("explore-walk-hint");
  if (walk) {
    const phone = window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 700;
    walk.textContent = phone
      ? "左邊拖曳走路（方向跟著螢幕），⟲⟳ 旋轉視角；靠近攤位按「調查」"
      : "WASD／方向鍵走路（方向跟著螢幕），⟲⟳ 旋轉視角，靠近攤位按 E 或「調查」";
    armHintFade(walk, "explore-walk");
  }
  armHintFade($("explore-hint"), st && st.explore_hint ? "explore-hint" : "");
  drawMinimap(st);
}
function drawMinimap(ns) {
  const c = $("minimap");
  if (!c || !c.getContext) return;
  const ctx = c.getContext("2d");
  const W = c.width, H = c.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "rgba(20,40,20,.9)";
  ctx.fillRect(0, 0, W, H);
  const X0 = -16, X1 = 54, Z0 = 2, Z1 = 52;
  const sx = (x) => (x - X0) / (X1 - X0) * W;
  const sy = (z) => (1 - (z - Z0) / (Z1 - Z0)) * H;
  ctx.fillStyle = "rgba(80,120,70,.55)";
  ctx.fillRect(sx(-14), sy(50), sx(14) - sx(-14), sy(3) - sy(50));
  ctx.fillStyle = "rgba(70,110,60,.55)";
  ctx.fillRect(sx(14), sy(34), sx(52) - sx(14), sy(8) - sy(34));
  (ns.spots || []).forEach((sp) => {
    ctx.fillStyle = sp.trigger ? "#9ad7ff" : "#ffe08a";
    ctx.beginPath(); ctx.arc(sx(sp.x), sy(sp.z), 3, 0, Math.PI * 2); ctx.fill();
  });
  (ns.poses || []).forEach((p) => {
    ctx.fillStyle = p.color || "#e74c3c";
    ctx.beginPath(); ctx.arc(sx(p.x), sy(p.z), p.name === (ns.me && ns.me.name) ? 5 : 3.5, 0, Math.PI * 2); ctx.fill();
  });
}
function showMapPing(item) {
  if (!item || item.x == null) return;
  const dot = document.createElement("div");
  dot.className = "ping-dot";
  const s3 = S3();
  if (s3 && s3.sodaPos && item.spot === "soda") {
    const p = s3.sodaPos();
    if (p) { dot.style.left = p.x + "px"; dot.style.top = p.y + "px"; }
  } else {
    const c = $("minimap");
    if (!c) return;
    const r = c.getBoundingClientRect();
    const X0 = -16, X1 = 54, Z0 = 2, Z1 = 52;
    dot.style.left = (r.left + (item.x - X0) / (X1 - X0) * r.width) + "px";
    dot.style.top = (r.top + (1 - (item.z - Z0) / (Z1 - Z0)) * r.height) + "px";
  }
  document.body.appendChild(dot);
  setTimeout(() => dot.remove(), 2000);
}
async function sendChat(text, quick) {
  try {
    const data = await api(`/api/rooms/${roomCode}/chat`, "POST", quick ? { quick } : { text });
    if (data.state) applyState(data.state); else poll();
  } catch (e) { toast(e.message, "bad"); }
}


let nearSpot = null;
function updateInvestigateBtn() {
  const s3 = S3();
  const btn = $("btn-investigate");
  if (!btn || !s3 || !st || st.phase !== "explore") {
    if (btn) btn.hidden = true;
    nearSpot = null;
    return;
  }
  nearSpot = s3.nearestSpot ? s3.nearestSpot() : null;
  if (nearSpot) {
    btn.hidden = false;
    btn.textContent = "調查「" + nearSpot.name + "」（E）";
  } else btn.hidden = true;
}
function investigateNear() {
  const s3 = S3();
  const sp = nearSpot || (s3 && s3.nearestSpot && s3.nearestSpot());
  if (!sp) return;
  onWalk({ type: "spot", id: sp.id, x: sp.x, z: sp.z });
}

const exploreKeys = new Set();
function exploreKeyBlocked() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = (el.tagName || "").toLowerCase();
  return tag === "input" || tag === "textarea" || el.isContentEditable;
}
function bindExploreKeys() {
  const on = (down, e) => {
    if (exploreKeyBlocked()) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const map = { w: "up", arrowup: "up", s: "down", arrowdown: "down", a: "left", arrowleft: "left", d: "right", arrowright: "right" };
    const dir = map[k.toLowerCase()];
    if (!dir) return;
    if (!st || st.phase !== "explore") return;
    e.preventDefault();
    if (down) exploreKeys.add(dir); else exploreKeys.delete(dir);
  };
  window.addEventListener("keydown", (e) => on(true, e));
  window.addEventListener("keyup", (e) => on(false, e));
  window.addEventListener("blur", () => exploreKeys.clear());
  window.addEventListener("keydown", (e) => {
    if (exploreKeyBlocked() || !st || st.phase !== "explore") return;
    if (e.key === "e" || e.key === "E") { e.preventDefault(); investigateNear(); }
  });
  setInterval(() => {
    const s3 = S3();
    if (!st || st.phase !== "explore" || !s3) return;
    if (s3.setMoveKeys) {
      s3.setMoveKeys({
        f: exploreKeys.has("up"), b: exploreKeys.has("down"),
        l: exploreKeys.has("left"), r: exploreKeys.has("right")
      });
    } else if (exploreKeys.size) {
      let dx = 0, dz = 0;
      if (exploreKeys.has("left")) dx -= 1;
      if (exploreKeys.has("right")) dx += 1;
      if (exploreKeys.has("up")) dz -= 1;
      if (exploreKeys.has("down")) dz += 1;
      const dest = s3.steer(dx, dz);
      if (dest) api(`/api/rooms/${roomCode}/move`, "POST", dest).catch(() => {});
    }
    updateInvestigateBtn();
  }, 80);
}

let joyMoving = false;
let joyPtr = null;
function bindJoystick() {
  const pad = $("joystick");
  if (!pad || pad.dataset.bound) return;
  pad.dataset.bound = "1";
  pad.classList.add("floating");
  const knob = pad.querySelector(".joy-knob");
  const RADIUS = 50;
  const DEAD = 8;
  const BASE = 60;
  const placeKnob = (lx, ly) => {
    if (!knob) return;
    knob.style.marginLeft = (lx - 27) + "px";
    knob.style.marginTop = (ly - 27) + "px";
  };
  const apply = (cx, cy) => {
    const r = pad.getBoundingClientRect();
    const ox = r.left + r.width / 2, oy = r.top + r.height / 2;
    let px = cx - ox, py = cy - oy;
    const dist = Math.hypot(px, py);
    if (dist > RADIUS) { px *= RADIUS / dist; py *= RADIUS / dist; }
    placeKnob(BASE + px, BASE + py);
    const s3 = S3();
    if (dist < DEAD) { if (s3 && s3.setJoy) s3.setJoy(0, 0); return; }
    const dx = px / RADIUS, dy = py / RADIUS;
    if (s3 && s3.setJoy) s3.setJoy(dx, dy);
  };
  const startJoy = (e) => {
    if (!st || st.phase !== "explore") return false;
    if (!isPhoneDevice() && !(e.pointerType === "touch")) {
      // 桌機仍可用固定區域，但預設不顯示浮動搖桿
    }
    const t = e.target;
    if (t && t.closest && t.closest("button, input, textarea, a, .chat-form, .toolbar, #view-controls, #explore-cam-controls, #ms-overlay, #ms-cover-overlay, #ms-hold-bar, #test-panel, #discover-card, #btn-chat-toggle, #hud-players, #btn-fullscreen, #btn-test-toggle, #btn-music, #btn-reset-view")) return false;
    if (e.clientX >= window.innerWidth * 0.45) return false;
    joyMoving = true;
    joyPtr = e.pointerId;
    pad.classList.add("on");
    pad.style.bottom = "auto";
    pad.style.right = "auto";
    pad.style.left = e.clientX + "px";
    pad.style.top = e.clientY + "px";
    pad.getBoundingClientRect();
    apply(e.clientX, e.clientY);
    try { pad.setPointerCapture(e.pointerId); } catch (err) {}
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
  const moveJoy = (e) => {
    if (!joyMoving || e.pointerId !== joyPtr) return;
    apply(e.clientX, e.clientY);
    e.preventDefault();
  };
  const endJoy = (e) => {
    if (!joyMoving || (e && e.pointerId !== joyPtr && e.pointerId !== undefined)) return;
    joyMoving = false; joyPtr = null;
    pad.classList.remove("on");
    placeKnob(BASE, BASE);
    if (S3() && S3().setJoy) S3().setJoy(0, 0);
  };
  window.MG = window.MG || {};
  window.MG.joyActive = () => joyMoving;
  window.MG.joyPointer = () => joyPtr;
  document.addEventListener("pointerdown", (e) => { startJoy(e); }, { capture: true, passive: false });
  document.addEventListener("pointermove", moveJoy, { capture: true, passive: false });
  document.addEventListener("pointerup", endJoy, { capture: true });
  document.addEventListener("pointercancel", endJoy, { capture: true });
}

setInterval(() => {
  if (!st || st.phase !== "explore" || !S3()) return;
  const p = S3().myPos();
  if (p) api(`/api/rooms/${roomCode}/move`, "POST", p).catch(() => {});
}, 800);

// ================= 大字：真相揭曉／證據不足 =================
function bigText(text, kind) {
  const el = $("big-text");
  el.textContent = text;
  el.className = "big-text " + (kind || "");
  void el.offsetWidth;
  el.classList.add("on");
}

// ================= 背景音樂（WebAudio 即時合成；第一次點畫面後才開始） =================
const Music = (() => {
  let ctx = null, master = null, timer = null, step = 0, nextT = 0, started = false;
  let muted = localStorage.getItem("midnightMute") === "1";
  let level = 1;   // 1 = 正常，0 = 淡出
  const VOL = 0.13;
  // 溫和、帶一點懸疑的進行：Am - F - C - G
  const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 55, 60], [55, 59, 62]];
  const ARP = [0, 1, 2, 1, 2, 1, 0, 2];
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function note(m, t, dur, type, gain, cutoff) {
    const o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    o.type = type;
    o.frequency.value = hz(m);
    f.type = "lowpass";
    f.frequency.value = cutoff;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.08, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f); f.connect(g); g.connect(master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
  function schedule() {
    const beat = 0.42;
    while (nextT < ctx.currentTime + 0.6) {
      const bar = Math.floor(step / 8) % CHORDS.length, ch = CHORDS[bar];
      if (step % 8 === 0) ch.forEach((m) => note(m - 12, nextT, beat * 8.2, "sine", 0.05, 900));
      note(ch[ARP[step % 8]] + 12, nextT, beat * 1.6, "triangle", 0.045, 2400);
      if (step % 4 === 2) note(ch[0] - 24, nextT, beat * 1.8, "sine", 0.05, 400);
      nextT += beat;
      step++;
    }
  }
  function target() { return muted ? 0 : VOL * level; }
  function apply(sec = 0.6) {
    if (!master) return;
    const t = ctx.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setValueAtTime(master.gain.value, t);
    master.gain.linearRampToValueAtTime(target(), t + sec);
  }
  function updateButton() {
    const b = document.getElementById("btn-music");
    if (b) { b.textContent = muted ? "🔇" : "🎵"; b.title = muted ? "開啟背景音樂" : "關閉背景音樂"; }
  }
  return {
    unlock() {
      if (started) { if (ctx && ctx.state === "suspended") ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      started = true;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0;
      master.connect(ctx.destination);
      nextT = ctx.currentTime + 0.1;
      timer = setInterval(schedule, 200);
      schedule();
      apply(2.5);
    },
    toggle() {
      muted = !muted;
      localStorage.setItem("midnightMute", muted ? "1" : "0");
      updateButton();
      this.unlock();
      apply(0.4);
    },
    fadeOut(sec = 8) { level = 0; apply(sec); },
    fadeIn() { level = 1; apply(2); },
    updateButton,
    status() { return { started, muted, level, state: ctx ? ctx.state : "none", gain: master ? +master.gain.value.toFixed(3) : 0 }; },
  };
})();

// ================= 初始化 =================
// 3D 模組載入完成（或失敗）時呼叫
let scene3dHandled = false;
function onScene3DReady() {
  if (scene3dHandled || !window.Scene3D) return;
  scene3dHandled = true;
  const s3 = S3();
  if (s3) {
    document.body.classList.add("three-on");
    document.documentElement.classList.add("three-on");
    $("board").innerHTML = "";
    s3.onPick((i) => onCardClick(i));
    s3.onMatchFx(onMatchFx);
    s3.onInspect(onInspectTap);
    s3.onWalk(onWalk);
    if (s3.onHoldMs) s3.onHoldMs(onHoldMs);
    render();
  } else {
    document.body.classList.add("three-off");
    document.documentElement.classList.add("three-off");
    if (window.Scene3D.reason === "nowebgl" || window.Scene3D.reason === "error") toast("這台裝置不支援 3D，改用平面版。");
  }
}
document.addEventListener("scene3d-ready", onScene3DReady);
window.MG = Object.assign(window.MG || {}, { state: () => st, screen: () => currentScreen, busy: () => busy || animating, music: () => Music.status(), seen: () => seen });

async function init() {
  onScene3DReady();
  cfg = await api("/api/config");
  document.title = cfg.title;
  $("case-body-home").innerHTML = caseHtml();
  $("case-body-modal").innerHTML = caseHtml();
  $("suspects-list").innerHTML = suspectCards(false);
  $("input-code").maxLength = cfg.code_length + 2;
  buildKeypad();

  $("btn-create").addEventListener("click", createRoom);
  $("btn-test").addEventListener("click", createTestRoom);
  document.querySelectorAll("#test-panel [data-jump]").forEach((b) => b.addEventListener("click", () => testJump(b.dataset.jump)));
  const testToggle = $("btn-test-toggle");
  const syncTestToggle = () => {
    const panel = $("test-panel");
    const on = !!(panel && panel.classList.contains("open"));
    if (testToggle) {
      testToggle.classList.toggle("is-open", on);
      testToggle.setAttribute("aria-expanded", on ? "true" : "false");
    }
  };
  const onTestToggle = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const panel = $("test-panel");
    if (!panel) { toast("測試面板還沒準備好"); return; }
    panel.classList.toggle("open");
    syncTestToggle();
    const on = panel.classList.contains("open");
    const btns = panel.querySelector(".test-buttons");
    const r = btns && btns.getBoundingClientRect();
    const vis = on && r && r.height > 8 && r.bottom > 0 && r.top < window.innerHeight;
    if (on && !vis) toast("測試面板已開啟");
    else if (on) toast("測試模式選單已打開");
  };
  if (testToggle) {
    testToggle.addEventListener("pointerdown", (e) => e.stopPropagation(), true);
    testToggle.addEventListener("click", onTestToggle);
  }
  const hudP = $("hud-players");
  if (hudP) hudP.addEventListener("click", (e) => {
    e.stopPropagation();
    const tb = $("toolbar");
    if (!tb) return;
    const on = !tb.classList.contains("players-open");
    tb.classList.toggle("players-open", on);
    hudP.setAttribute("aria-expanded", on ? "true" : "false");
  });
  const chatBtn = $("btn-chat-toggle");
  if (chatBtn) chatBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    document.body.classList.toggle("chat-open");
    const inp = $("chat-input");
    if (document.body.classList.contains("chat-open") && inp) setTimeout(() => inp.focus(), 50);
  });
  document.addEventListener("click", (e) => {
    const tb = $("toolbar");
    if (tb && tb.classList.contains("players-open") && !e.target.closest("#toolbar")) {
      tb.classList.remove("players-open");
      if (hudP) hudP.setAttribute("aria-expanded", "false");
    }
    if (document.body.classList.contains("chat-open") && !e.target.closest("#chat-form, #btn-chat-toggle")) {
      document.body.classList.remove("chat-open");
    }
  });
  const shareSpot = $("btn-share-spot");
  if (shareSpot) shareSpot.addEventListener("click", () => sharePending(false));
  const shareSoda = $("btn-share-soda");
  if (shareSoda) shareSoda.addEventListener("click", () => sharePending(true));
  const closeDisc = $("btn-close-discover");
  if (closeDisc) closeDisc.addEventListener("click", (e) => { e.stopPropagation(); hideDiscover(); });
  const closeX = $("btn-discover-x");
  if (closeX) closeX.addEventListener("click", (e) => { e.stopPropagation(); hideDiscover(); });
  const discOv = $("discover-card");
  if (discOv) discOv.addEventListener("click", (e) => {
    if (e.target === discOv) hideDiscover();
  });
  const toCampus = $("btn-to-campus");
  if (toCampus) toCampus.addEventListener("click", goToCampus);
  const chatForm = $("chat-form");
  if (chatForm) chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const inp = $("chat-input");
    const t = inp.value.trim();
    if (t) { sendChat(t); inp.value = ""; }
  });
  const ping = $("btn-ping");
  if (ping) ping.addEventListener("click", () => sendChat("", "come"));
  const foundBtn = $("btn-found");
  if (foundBtn) foundBtn.addEventListener("click", () => sendChat("", "found"));
  bindJoystick();
  bindExploreKeys();
  const inv = $("btn-investigate");
  if (inv) inv.addEventListener("click", investigateNear);
  const resetViewBtn = $("btn-reset-view");
  if (resetViewBtn) resetViewBtn.addEventListener("click", () => { const s = S3(); if (s && s.resetView) s.resetView(); });
  const goAccuseBtn = $("btn-go-accuse");
  if (goAccuseBtn) goAccuseBtn.addEventListener("click", goToAccuse);
  const vL = $("btn-view-left"), vR = $("btn-view-right");
  if (vL) vL.addEventListener("click", () => {
    if (coverShowing()) { flipMsCover(-1); return; }
    const s = S3(); if (s && s.nudgeView) s.nudgeView(1);
  });
  if (vR) vR.addEventListener("click", () => {
    if (coverShowing()) { flipMsCover(1); return; }
    const s = S3(); if (s && s.nudgeView) s.nudgeView(-1);
  });
  const zIn = $("btn-zoom-in"), zOut = $("btn-zoom-out");
  if (zIn) zIn.addEventListener("click", () => { const s = S3(); if (s && s.zoomStep) s.zoomStep(1); });
  if (zOut) zOut.addEventListener("click", () => { const s = S3(); if (s && s.zoomStep) s.zoomStep(-1); });
  const yawL = $("btn-yaw-ccw"), yawR = $("btn-yaw-cw");
  if (yawL) yawL.addEventListener("click", (e) => { e.stopPropagation(); const s = S3(); if (s && s.snapExploreYaw) s.snapExploreYaw(-1); });
  if (yawR) yawR.addEventListener("click", (e) => { e.stopPropagation(); const s = S3(); if (s && s.snapExploreYaw) s.snapExploreYaw(1); });
  const zIn2 = $("btn-exp-zoom-in"), zOut2 = $("btn-exp-zoom-out");
  if (zIn2) zIn2.addEventListener("click", (e) => { e.stopPropagation(); const s = S3(); if (s && s.zoomStep) s.zoomStep(1); });
  if (zOut2) zOut2.addEventListener("click", (e) => { e.stopPropagation(); const s = S3(); if (s && s.zoomStep) s.zoomStep(-1); });
  const msBack = $("btn-ms-back"), msBack2 = $("btn-ms-back2");
  if (msBack) msBack.addEventListener("click", putMsBack);
  if (msBack2) msBack2.addEventListener("click", putMsBack);
  const coverCard = $("ms-cover-card");
  if (coverCard) {
    let sx = null, dragged = false;
    coverCard.addEventListener("pointerdown", (e) => { sx = e.clientX; dragged = false; });
    coverCard.addEventListener("pointerup", (e) => {
      if (sx == null) return;
      const d = e.clientX - sx; sx = null;
      if (Math.abs(d) > 36) { dragged = true; flipMsCover(d < 0 ? 1 : -1); return; }
    });
    coverCard.addEventListener("click", (e) => {
      if (dragged) { dragged = false; e.preventDefault(); return; }
      if (!coverIsArmed()) { e.preventDefault(); return; }
      const s = S3();
      if (s && s.openHeldCover) s.openHeldCover();
    });
  }
  const turn = $("btn-ms-turn"), prev = $("btn-ms-prev");
  if (turn) turn.addEventListener("click", () => showMsPage(2));
  if (prev) prev.addEventListener("click", () => showMsPage(1));
  const c14 = $("ms-crisp-14"), c15 = $("ms-crisp-15");
  if (c14) c14.addEventListener("click", () => recordCrisp("manuscript", c14));
  if (c15) c15.addEventListener("click", () => recordCrisp("passage", c15));
  const sheet = document.querySelector("#ms-overlay .ms-sheet");
  if (sheet) {
    let sx = null;
    sheet.addEventListener("pointerdown", (e) => { sx = e.clientX; });
    sheet.addEventListener("pointerup", (e) => {
      if (sx == null) return;
      const d = e.clientX - sx; sx = null;
      if (d < -40) showMsPage(2);
      else if (d > 40) showMsPage(1);
    });
  }
  bindPhoneShell();
  $("btn-music").addEventListener("click", () => Music.toggle());
  document.addEventListener("pointerdown", () => Music.unlock(), { once: false, passive: true });
  Music.updateButton();
  $("btn-join").addEventListener("click", joinRoom);
  $("input-code").addEventListener("input", (e) => (e.target.value = e.target.value.toUpperCase()));
  $("input-code").addEventListener("keydown", (e) => { if (e.key === "Enter") joinRoom(); });
  $("btn-start").addEventListener("click", startRoom);
  $("btn-leave").addEventListener("click", leaveRoom);
  $("btn-copy-link").addEventListener("click", copyLink);
  $("btn-myclues").addEventListener("click", openMyClues);
  $("btn-close-clues").addEventListener("click", closeMyClues);
  $("btn-suspects").addEventListener("click", () => ($("modal-suspects").hidden = false));
  $("btn-close-suspects").addEventListener("click", () => ($("modal-suspects").hidden = true));
  $("btn-case").addEventListener("click", () => ($("modal-case").hidden = false));
  $("btn-close-case").addEventListener("click", () => ($("modal-case").hidden = true));
  $("btn-safe").addEventListener("click", () => { view = "safe"; setMessage("safe-message", ""); render(); });
  $("btn-board").addEventListener("click", () => { view = "board"; render(); });
  $("btn-accuse").addEventListener("click", goToAccuse);
  $("btn-clear").addEventListener("click", () => { code = ""; showCode(); });
  $("btn-confirm").addEventListener("click", confirmCode);
  $("btn-skip").addEventListener("click", skipTurn);
  $("btn-restart").addEventListener("click", restart);
  $("btn-exit").addEventListener("click", () => forgetRoom(""));
  document.addEventListener("keydown", (e) => {
    if (!st || st.phase !== "flip" || view !== "safe" || $("screen-safe").hidden) return;
    if (/^[0-9]$/.test(e.key)) pressKey(e.key);
    else if (e.key === "Backspace") { code = code.slice(0, -1); showCode(); }
    else if (e.key === "Enter") confirmCode();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
  window.addEventListener("resize", () => layout3D());

  // 邀請連結 ?room=XXXX 會自動填好邀請碼
  const fromLink = new URLSearchParams(location.search).get("room");
  if (fromLink) $("input-code").value = fromLink.toUpperCase();

  // 重新整理頁面時，自動用 token 回到房間
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (saved && saved.code && saved.token && (!fromLink || fromLink.toUpperCase() === saved.code)) {
      roomCode = saved.code;
      token = saved.token;
      const data = await api(`/api/rooms/${roomCode}/state`);
      applyState(data.state);
    }
  } catch (e) {
    roomCode = null;
    token = null;
    localStorage.removeItem(STORE_KEY);
  }
  render();
  setInterval(poll, POLL_MS);
}

init();
