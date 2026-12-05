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
let code = "";           // 保險箱輸入中的密碼
let seen = { result: 0, safe: 0, accuse: 0 };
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
  seen = { result: 0, safe: 0, accuse: 0 };
  accuseBuilt = false;
  view = "board";
  $("board").innerHTML = "";
  applyState(data.state);
}

function forgetRoom(message) {
  roomCode = null;
  token = null;
  st = null;
  accuseBuilt = false;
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
function applyState(ns) {
  if (busy || animating) { queued = ns; return; }
  const s3 = S3();
  if (suppressAnim) {
    suppressAnim = false;
    seen.accuse = ns.last_accuse ? ns.last_accuse.seq : 0;
    finishApply(ns, true);
    return;
  }
  if (s3 && st && ns) {
    let anim = null;
    if (st.phase === "flip" && ns.phase === "accuse") {
      if (view !== "safe") { view = "safe"; render(); }   // 先切到保險箱鏡頭
      recordClues = ns.public_clues || [];
      anim = () => s3.playSafeOpen();
    } else if (ns.last_accuse && ns.last_accuse.seq > seen.accuse && (st.phase === "accuse")) {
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
    if (ns.phase === "accuse") view = "board";
    if (ns.phase === "lobby") { accuseBuilt = false; view = "board"; $("board").innerHTML = ""; code = ""; if (S3()) S3().resetCards(); }
    if (ns.phase === "flip") view = "board";
  }
  const startOpening = S3() && !jumped && prev && prev.phase === "lobby" && ns.phase === "flip";
  const startEnding = S3() && prev && prev.phase !== "ended" && ns.phase === "ended";
  const wasMine = prev && prev.me.is_current;
  st = ns;
  if (ns.me.is_current && !wasMine && navigator.vibrate) navigator.vibrate(200);
  render();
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
}

// ================= 畫面切換 =================
function render() {
  const screens = ["home", "lobby", "game", "safe", "accuse", "end"];
  let current = "home";
  if (st) {
    if (st.phase === "lobby") current = "lobby";
    else if (st.phase === "ended") current = "end";
    else if (st.phase === "accuse") current = "accuse";
    else current = view === "safe" ? "safe" : "game";
  }
  screens.forEach((s) => ($("screen-" + s).hidden = s !== current));
  $("toolbar").hidden = !(current === "game" || current === "safe" || current === "accuse");
  currentScreen = current;
  screens.forEach((s) => document.body.classList.toggle("screen-" + s, s === current));
  $("test-panel").hidden = !(st && st.test_mode);
  if (st && !$("toolbar").hidden) renderToolbar(current);
  layout3D();
  if (!st) return;
  if (current === "lobby") renderLobby();
  if (current === "game") renderBoard();
  if (current === "safe") renderSafe();
  if (current === "accuse") renderAccuse();
  if (current === "end") renderEnd();
}

// 告訴 3D 場景：畫面上下被 HTML 擋住多少，鏡頭要把內容放在中間可見的區域
function layout3D() {
  const s3 = S3();
  if (!s3) return;
  const H = window.innerHeight;
  const tbEl = $("toolbar");
  const tb = tbEl.hidden ? 0 : Math.ceil(tbEl.getBoundingClientRect().height);
  document.documentElement.style.setProperty("--tb", tb + "px");
  let top = 0, bottom = 0;
  const c = currentScreen;
  if (c === "game") { top = tb; bottom = Math.ceil($("screen-game").getBoundingClientRect().height); }
  else if (c === "safe") { top = tb; bottom = H - tb - H * 0.34; }
  else if (c === "accuse") { top = tb; bottom = H - tb - H * 0.36; }
  else if (c === "end") { top = 0; bottom = H * 0.55; }
  else { top = 0; bottom = H * 0.62; }
  const rail = $("clue-rail");
  const railOn = !!st && (c === "game" || c === "safe") && window.innerWidth >= 900;
  rail.hidden = !railOn;
  const right = railOn ? Math.ceil(rail.getBoundingClientRect().width) + 16 : 0;
  s3.setLayout(c, top, Math.max(0, bottom), right);
  if (st) s3.setCaseRestored(st.phase === "ended");
  if (st && !animating) s3.setSafeState(!!st.safe_open);
}

function dot(p) { return `<span class="dot ${p.online ? "on" : ""}"></span>`; }

function renderToolbar(current) {
  $("round-text").textContent = st.phase === "flip" ? "第 " + st.round + " 回合" : "調查中";
  const mine = st.me.is_current;
  $("current-text").textContent = st.phase !== "flip" ? "全隊討論中" : mine ? "輪到你了！" : "輪到：" + st.current_name;
  $("players-bar").innerHTML = st.players.map((p, i) => {
    const active = st.phase === "flip" && i === st.current ? " active" : "";
    const me = i === st.me.index ? "（我）" : "";
    return `<span class="chip${active}">${dot(p)}${p.name}${me}：${p.clue_count} 條線索</span>`;
  }).join("");
  $("btn-safe").hidden = !(st.phase === "flip" && st.safe_unlocked && current !== "safe");
  $("btn-board").hidden = !(st.phase === "flip" && current === "safe");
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
}

async function confirmCode() {
  if (busy || !st || st.safe_open) return;
  if (code.length !== 4) { setMessage("safe-message", "請輸入四位數字密碼。", "bad"); return; }
  try {
    const data = await api(`/api/rooms/${roomCode}/safe`, "POST", { code });
    code = "";
    if (data.correct && S3()) {
      setMessage("safe-message", "密碼正確！保險箱打開了……", "good");
      applyState(data.state);        // 3D：偵測到 flip→accuse 會自動播開門動畫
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
    accuseBuilt = false;
    code = "";
    $("record-card").hidden = true;
    suppressAnim = true;
    seen.result = data.state.last_result ? data.state.last_result.seq : seen.result;
    applyState(data.state);
    view = to === "safe" ? "safe" : "board";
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
      el.innerHTML = `<div class="intro-no">嫌疑人 ${i + 1}／3</div><h3>${s.name}</h3><div class="sub">${s.title}</div><p>${s.bio}</p>`;
      el.hidden = false;
      el.classList.remove("pop");
      void el.offsetWidth;
      el.classList.add("pop");
    },
  });
}

// ================= 配對成功：線索文字飛進右側線索欄 =================
let railIds = new Set();
let notebookPlayer = 0;
let recordClues = [];
async function refreshRail() {
  if (!roomCode || !st) return [];
  try {
    const all = await api(`/api/rooms/${roomCode}/my_clues`);
    let items = [];
    if (all.all_players) all.all_players.forEach((p) => p.matched.forEach((c) => items.push({ ...c, who: p.player })));
    else items = (all.matched || []).map((c) => ({ ...c, who: null }));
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

// ================= 「保存箱移置紀錄」任務卡 =================
function showRecordCard() {
  const list = (st && st.public_clues) || recordClues || [];
  $("record-list").innerHTML = list.map((c) => `<li><b>線索 ${c.id}</b>：${c.text}</li>`).join("");
  const el = $("record-card");
  el.hidden = false;
  el.classList.remove("pop");
  void el.offsetWidth;
  el.classList.add("pop");
}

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
    $("board").innerHTML = "";
    s3.onPick((i) => onCardClick(i));
    s3.onMatchFx(onMatchFx);
    s3.onRecordCard(showRecordCard);
    render();
  } else {
    document.body.classList.add("three-off");
    if (window.Scene3D.reason === "nowebgl" || window.Scene3D.reason === "error") toast("這台裝置不支援 3D，改用平面版。");
  }
}
document.addEventListener("scene3d-ready", onScene3DReady);
window.MG = { state: () => st, screen: () => currentScreen, busy: () => busy || animating, music: () => Music.status() };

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
  $("btn-test-toggle").addEventListener("click", () => $("test-panel").classList.toggle("open"));
  $("btn-close-record").addEventListener("click", () => ($("record-card").hidden = true));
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
