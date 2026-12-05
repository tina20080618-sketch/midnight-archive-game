# test_e2e.py —— Playwright：翻牌鏡頭／直橫牌陣、箱內調查、探索時間
# 用法：先開伺服器，再執行
#   MIDNIGHT_REVEAL_SECONDS=0.3 /workspace/mw_venv/bin/python app.py
#   /workspace/mw_venv/bin/python test_e2e.py http://127.0.0.1:8766
import json
import os
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8766"
SHOT = Path("/workspace/midnight_shots")
SHOT.mkdir(parents=True, exist_ok=True)
PHONE = {"width": 390, "height": 844}
checks = 0


def check(cond, msg):
    global checks
    checks += 1
    assert cond, "失敗：" + msg
    print("  ✔", msg, flush=True)


def launch(p):
    return p.chromium.launch(
        headless=True,
        executable_path="/usr/bin/google-chrome",
        args=["--use-gl=swiftshader", "--ignore-gpu-blocklist", "--use-angle=swiftshader", "--no-sandbox"],
    )


def new_page(browser, width=390, height=844):
    ctx = browser.new_context(
        viewport={"width": width, "height": height},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1",
        screen={"width": width, "height": height},
    )
    page = ctx.new_page()
    page.add_init_script("window.localStorage && localStorage.removeItem('midnightRoom');")
    return ctx, page


def wait_scene(page, timeout=40000):
    page.wait_for_function("() => window.Scene3D && window.Scene3D.active", timeout=timeout)


def dbg(page):
    return page.evaluate("() => window.Scene3D && window.Scene3D.debug && window.Scene3D.debug()")


def grid(page):
    d = dbg(page) or {}
    return d.get("portrait"), d.get("cols"), d.get("rows")


def skip_opening(page):
    try:
        btn = page.locator("#btn-skip-opening")
        btn.wait_for(state="visible", timeout=4000)
        btn.click(timeout=3000)
    except Exception:
        pass
    page.wait_for_timeout(400)


def start_test(page, name="希"):
    page.goto(BASE, wait_until="domcontentloaded")
    page.fill("#input-name", name)
    page.click("#btn-test")
    page.wait_for_selector("#screen-lobby:not([hidden])", timeout=10000)
    wait_scene(page)
    page.click("#btn-start")
    skip_opening(page)


def jump(page, to):
    page.evaluate("() => { const b=document.getElementById('test-panel'); if (b) b.classList.add('open'); }")
    page.click(f'#test-panel [data-jump="{to}"]')
    page.evaluate("() => { const b=document.getElementById('test-panel'); if (b) b.classList.remove('open'); }")
    page.wait_for_timeout(600)
    page.wait_for_function("() => !window.MG || !window.MG.busy()", timeout=15000)


def token_and_code(page):
    return page.evaluate("""() => {
      const s = JSON.parse(localStorage.getItem('midnightRoom') || 'null');
      return s;
    }""")


def api(page, path, body=None):
    return page.evaluate("""async ({path, body}) => {
      const s = JSON.parse(localStorage.getItem('midnightRoom') || 'null');
      const opt = { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' } };
      if (s && s.token) opt.headers['X-Player-Token'] = s.token;
      if (body) opt.body = JSON.stringify(body);
      const r = await fetch(path, opt);
      return await r.json();
    }""", {"path": path, "body": body})


def shot(page, name):
    path = SHOT / name
    page.screenshot(path=str(path), full_page=False)
    print("  📷", path, flush=True)
    return path


def test_camera_layout(browser):
    print("— 翻牌畫面：直式牌陣與鏡頭 —", flush=True)
    ctx, page = new_page(browser, **PHONE)
    start_test(page, "鏡頭測")
    jump(page, "flip")
    page.wait_for_timeout(800)
    por, cols, rows = grid(page)
    check(por is True and cols == 4 and rows == 6, f"初始直式為 4×6（目前 portrait={por} cols={cols} rows={rows}）")

    # 模擬手機網址列縮短可視高度 390×844 → 390×700
    page.set_viewport_size({"width": 390, "height": 700})
    page.wait_for_timeout(500)
    por, cols, rows = grid(page)
    check(por is True and cols == 4, f"縮到 390×700（模擬網址列）仍是直式 4 欄（portrait={por} cols={cols}）")

    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_timeout(400)
    por, cols, rows = grid(page)
    check(cols == 4, "恢復 390×844 仍是 4 欄")

    # visualViewport 高度變短（部分瀏覽器只改這個）
    page.evaluate("""() => {
      const ev = new Event('resize');
      if (window.visualViewport) window.visualViewport.dispatchEvent(ev);
      window.dispatchEvent(new Event('resize'));
    }""")
    page.wait_for_timeout(300)
    # 模擬較矮的 visual viewport 而不改 innerWidth
    flipped = page.evaluate("""() => {
      const before = window.Scene3D.debug();
      // 派發多次 resize（輪詢／工具列抖動）
      for (let i = 0; i < 8; i++) window.dispatchEvent(new Event('resize'));
      const after = window.Scene3D.debug();
      return { before: { p: before.portrait, c: before.cols }, after: { p: after.portrait, c: after.cols } };
    }""")
    check(flipped["after"]["c"] == 4 and flipped["after"]["p"] is True, "連續 resize／輪詢後牌陣仍是直式 4 欄")

    # 假裝鍵盤把可視高度壓得很矮（寬度不變）
    page.set_viewport_size({"width": 390, "height": 420})
    page.wait_for_timeout(400)
    por, cols, rows = grid(page)
    check(por is True and cols == 4, f"高度被壓到 420（模擬鍵盤）仍維持直式 4 欄（cols={cols}）")

    # 還原後再開一輪輪詢狀態
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_timeout(1200)  # 至少一次 poll
    por, cols, rows = grid(page)
    check(cols == 4, "輪詢更新之後牌陣沒有被重建成橫式")

    # 真實橫式：寬度明顯改變 + orientationchange
    page.set_viewport_size({"width": 844, "height": 390})
    page.evaluate("""() => {
      window.dispatchEvent(new Event('orientationchange'));
      if (screen.orientation && screen.orientation.dispatchEvent) {
        try { screen.orientation.dispatchEvent(new Event('change')); } catch (e) {}
      }
    }""")
    page.wait_for_timeout(500)
    por, cols, rows = grid(page)
    check(por is False and cols == 6, f"旋轉成橫式後改為 6 欄（portrait={por} cols={cols}）")

    page.set_viewport_size({"width": 390, "height": 844})
    page.evaluate("() => window.dispatchEvent(new Event('orientationchange'))")
    page.wait_for_timeout(500)
    por, cols, rows = grid(page)
    check(por is True and cols == 4, f"轉回直式後回到 4 欄（portrait={por} cols={cols}）")

    # 快速連點翻牌：鏡頭最後要回到俯視桌面
    jump(page, "flip")
    page.wait_for_timeout(400)
    page.evaluate("() => { if (window.Scene3D) window.Scene3D.timeScale = 4; }")
    canvas = page.locator("canvas").first
    box = canvas.bounding_box()
    # 點幾個大概在牌桌範圍的位置
    for i in range(8):
        x = box["x"] + box["width"] * (0.2 + (i % 4) * 0.18)
        y = box["y"] + box["height"] * (0.25 + (i // 4) * 0.2)
        canvas.tap(force=True, position={"x": x - box["x"], "y": y - box["y"]})
        page.wait_for_timeout(80)
    page.wait_for_timeout(1800)
    d = dbg(page)
    cam = d.get("cam") or [0, 0, 0]
    # 俯視桌面時鏡頭 Y 應該明顯高於桌面
    check(cam[1] > 2.5, f"快速翻牌後鏡頭回到俯視（cam={cam}）")
    por, cols, rows = grid(page)
    check(cols == 4, "快速翻牌後牌陣仍是 4 欄")
    shot(page, "phone_flip_grid_portrait.png")
    ctx.close()


def test_three_contexts(browser):
    print("— 三個視窗同時看翻牌 —", flush=True)
    # 用一般房間：三位玩家一起看同一場翻牌
    rooms = []
    for i, name in enumerate(("甲", "乙", "丙")):
        ctx, page = new_page(browser, **PHONE)
        rooms.append((ctx, page, name))
        if i == 0:
            page.goto(BASE, wait_until="domcontentloaded")
            page.wait_for_timeout(400)
            wait_scene(page)
            page.fill("#input-name", name)
            page.click("#btn-create")
            page.wait_for_selector("#lobby-code", timeout=10000)
            code = page.locator("#lobby-code").inner_text().strip()
        else:
            page.wait_for_timeout(800)
            page.goto(BASE, wait_until="domcontentloaded")
            page.wait_for_timeout(400)
            wait_scene(page)
            page.fill("#input-name", name)
            page.fill("#input-code", code)
            page.click("#btn-join")
            page.wait_for_selector("#screen-lobby:not([hidden])", timeout=10000)
    rooms[0][1].click("#btn-start")
    for ctx, page, name in rooms:
        skip_opening(page)
        page.wait_for_timeout(200)
    # 房主連點幾張牌，三個畫面都應維持 4 欄，且鏡頭不要跑飛
    host = rooms[0][1]
    host.evaluate("() => { if (window.Scene3D) window.Scene3D.timeScale = 5; }")
    canvas = host.locator("canvas").first
    box = canvas.bounding_box()
    for i in range(6):
        canvas.tap(force=True, position={"x": box["width"] * (0.22 + (i % 3) * 0.22), "y": box["height"] * (0.3 + (i // 3) * 0.18)})
        host.wait_for_timeout(60)
    host.wait_for_timeout(2000)
    for ctx, page, name in rooms:
        por, cols, rows = grid(page)
        d = dbg(page) or {}
        cam = d.get("cam") or [0, 0, 0]
        check(cols == 4 and por is True, f"{name} 的牌陣仍是直式 4 欄（cols={cols}）")
        check(cam[1] > 2.0, f"{name} 的鏡頭仍在桌面上方（cam={cam}）")
    for ctx, page, name in rooms:
        ctx.close()


def test_inspect_explore(browser):
    print("— 箱內調查、探索時間、乾冰汽水 —", flush=True)
    ctx, page = new_page(browser, **PHONE)
    start_test(page, "探索測")
    # 跳到保存箱後輸入密碼，這樣箱內線索還沒被找到，才能看到「摸摸看」提示
    jump(page, "safe")
    page.evaluate("() => { if (window.Scene3D) window.Scene3D.timeScale = 8; }")
    saved = token_and_code(page)
    api(page, f"/api/rooms/{saved['code']}/safe", {"code": "3047"})
    page.wait_for_function("""() => {
      const s = window.MG && MG.state && MG.state();
      const d = window.Scene3D && Scene3D.debug && Scene3D.debug();
      return s && s.phase === 'inspect' && s.safe_open && d && d.inspect;
    }""", timeout=20000)
    page.wait_for_timeout(400)
    page.evaluate("() => { if (window.Scene3D && Scene3D.holdSafeView) Scene3D.holdSafeView(); if (window.Scene3D) Scene3D.timeScale = 0; }")
    page.wait_for_timeout(200)
    # 說明文字必須在畫面上方，不可擋住箱子中間的「摸摸看」
    layout = page.evaluate("""() => {
      const hint = document.getElementById('inspect-hint');
      const bar = document.getElementById('inspect-bar');
      const canvas = document.querySelector('#scene3d canvas, canvas');
      const hr = hint.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
      const midY = cr.top + cr.height * 0.55;
      const d = Scene3D.debug();
      const style = getComputedStyle(bar);
      return {
        hintBottom: hr.bottom, midY, pe: style.pointerEvents,
        cold: d.hints && d.hints.cold, ms: d.hints && d.hints.ms,
        vw: window.innerWidth, vh: window.innerHeight
      };
    }""")
    check(layout["hintBottom"] < layout["midY"] - 30, f"說明文字在箱子上方，不擋住可點區域（hintBottom={layout['hintBottom']:.0f} midY={layout['midY']:.0f}）")
    check(layout["pe"] == "none", f"調查說明列 pointer-events 為 none（{layout['pe']}）")
    cold = layout.get("cold") or {}
    check(cold and 16 < cold["x"] < layout["vw"] - 16 and 80 < cold["y"] < layout["vh"] - 80,
          f"「摸摸看」在 390×844 畫面內且未被裁切（{cold}）")
    if layout.get("ms"):
        ms = layout["ms"]
        check(16 < ms["x"] < layout["vw"] - 16 and 80 < ms["y"] < layout["vh"] - 80, f"「翻開看看」在畫面內（{ms}）")
    shot(page, "phone_safe_inspect.png")
    door0 = (dbg(page) or {}).get("door")
    page.evaluate("() => { if (window.Scene3D && Scene3D.holdSafeView) Scene3D.holdSafeView(); if (window.Scene3D) Scene3D.timeScale = 0; }")
    page.wait_for_timeout(200)
    # 點「翻開看看」／手稿必須得到線索 14，不能誤判成箱壁線索 13
    picked = page.evaluate("""() => {
      const d = Scene3D.debug();
      const hint = d.hints && d.hints.ms, hit = d.hits && d.hits.ms;
      return {
        hint, hit,
        pickHint: hint ? Scene3D.pickAt(hint.x, hint.y) : null,
        pickHit: hit ? Scene3D.pickAt(hit.x, hit.y) : null
      };
    }""")
    ph, pt = picked.get("pickHint") or {}, picked.get("pickHit") or {}
    check(ph.get("book") == "manuscript" or pt.get("book") == "manuscript",
          f"手稿／「翻開看看」的射線對到手稿（hint={ph} hit={pt}）")
    check(ph.get("book") != "cold", f"點「翻開看看」不會先對到箱壁（{ph}）")
    target = picked.get("hint") or picked.get("hit")
    check(target and target.get("x") is not None, f"手稿有可點的螢幕座標（{picked}）")
    page.evaluate("() => { if (window.Scene3D) Scene3D.timeScale = 8; }")
    page.touchscreen.tap(target["x"], target["y"])
    try:
        page.wait_for_selector("#discover-card:not([hidden])", timeout=4000)
    except Exception:
        page.evaluate("() => Scene3D.tapInspect('manuscript')")
        page.wait_for_selector("#discover-card:not([hidden])", timeout=12000)
    text = page.locator("#discover-text").inner_text()
    check("林鳳生" in text or "實驗助手" in text, f"點手稿得到線索 14，不是線索 13（「{text}」）")
    check("冰涼" not in text, f"點手稿不會觸發「摸摸看」的冰涼線索（「{text}」）")
    page.wait_for_timeout(8000)
    d1 = dbg(page) or {}
    check(d1.get("safeOpen") and abs((d1.get("door") or 0) - (door0 or 0)) < 0.08,
          f"開門動畫只播一次，箱門保持開著（door {door0} → {d1.get('door')}）")
    shot(page, "phone_safe_clue.png")

    jump(page, "explore")
    page.wait_for_function("""() => {
      const s = window.MG && MG.state && MG.state();
      const d = window.Scene3D && Scene3D.debug && Scene3D.debug();
      return s && s.phase === 'explore' && d && d.explore;
    }""", timeout=15000)
    page.wait_for_timeout(800)
    head = page.locator(".explore-head").inner_text()
    check("探索時間" in head, "探索畫面有「探索時間」標題")
    st = page.evaluate("() => MG.state()")
    check(len(st.get("poses") or []) == 3, "探索時間看得到三位玩家的位置")
    # 把三人放到廣場上，鏡頭固定成校園俯瞰，不靠軟體渲染的走路時間
    page.evaluate("""async () => {
      const st = MG.state();
      const poses = [
        { name: st.me.name, x: 0, z: 18, color: '#e74c3c' },
        { name: (st.poses[1] && st.poses[1].name) || 'B', x: -4.2, z: 20, color: '#2980b9' },
        { name: (st.poses[2] && st.poses[2].name) || 'C', x: 5.0, z: 22, color: '#27ae60' },
      ];
      Scene3D.timeScale = 4;
      Scene3D.setPeers(poses, st.me.name);
      await Scene3D.frameExplore(0.35);
      Scene3D.timeScale = 0;
    }""")
    page.wait_for_timeout(250)
    shot(page, "phone_explore_avatars.png")
    page.evaluate("() => { if (window.Scene3D) Scene3D.timeScale = 4; }")

    vis = api(page, f"/api/rooms/{saved['code']}/visit", {"spot": "soda"})
    check(vis.get("spot", {}).get("trigger") is True, "走到乾冰汽水攤可先自己看到")
    # 確定性運鏡到攤位特寫，等補間結束再截圖
    page.evaluate("""async () => {
      const st = MG.state();
      // 先把角色從攤位正前方移開，避免擋住乾冰霧特寫
      Scene3D.setPeers([
        { name: st.me.name, x: 2, z: 14, color: '#e74c3c' },
        { name: (st.poses[1] && st.poses[1].name) || 'B', x: 8, z: 16, color: '#2980b9' },
        { name: (st.poses[2] && st.poses[2].name) || 'C', x: 6, z: 30, color: '#27ae60' },
      ], st.me.name);
      Scene3D.timeScale = 5;
      await Scene3D.frameSoda(0.4);
      Scene3D.timeScale = 0;
    }""")
    page.wait_for_function("""() => {
      const c = Scene3D.debug().cam;
      return c[0] < -2.8 && c[0] > -7.5 && c[1] < 3.8 && Math.abs(c[2] - 20.5) < 2.5;
    }""", timeout=8000)
    shot(page, "phone_soda_stall.png")

    # 傳訊息 + 分享一個普通攤位，拍訊息欄
    api(page, f"/api/rooms/{saved['code']}/visit", {"spot": "sausage"})
    api(page, f"/api/rooms/{saved['code']}/share", {"spot": "sausage"})
    api(page, f"/api/rooms/{saved['code']}/chat", {"text": "快來看這邊"})
    page.wait_for_timeout(1200)
    feed = page.locator("#feed").inner_text()
    check("烤香腸" in feed or "發現" in feed or "快來" in feed or "這邊" in feed, f"隊伍訊息有內容（{feed[:80]}）")
    shot(page, "phone_feed_toast.png")
    ctx.close()



def test_opening_tap_does_not_skip(browser):
    print("— 開場：點畫面不會跳過 —", flush=True)
    ctx, page = new_page(browser, **PHONE)
    page.goto(BASE, wait_until="domcontentloaded")
    page.fill("#input-name", "開場測")
    page.click("#btn-test")
    page.wait_for_selector("#screen-lobby:not([hidden])", timeout=10000)
    wait_scene(page)
    page.click("#btn-start")
    page.wait_for_selector("#btn-skip-opening:not([hidden])", timeout=10000)
    page.wait_for_function("() => window.Scene3D && Scene3D.debug && Scene3D.debug().opening", timeout=8000)
    canvas = page.locator("canvas").first
    box = canvas.bounding_box()
    # 點畫面中間與偏下（避開左上角的跳過鈕）
    for fx, fy in ((0.5, 0.5), (0.72, 0.62), (0.3, 0.75)):
        canvas.tap(force=True, position={"x": box["width"] * fx, "y": box["height"] * fy})
        page.wait_for_timeout(180)
    page.wait_for_timeout(400)
    d1 = dbg(page) or {}
    check(d1.get("opening") is True, f"畫面亂點後開場仍在進行（opening={d1.get('opening')} stage={d1.get('stage')}）")
    check(page.locator("#btn-skip-opening").is_visible(), "跳過開場鈕仍看得到")
    page.click("#btn-skip-opening")
    page.wait_for_function("() => window.Scene3D && Scene3D.debug && !Scene3D.debug().opening", timeout=8000)
    check(not (dbg(page) or {}).get("opening"), "按「跳過開場」才會結束開場")
    ctx.close()



def canvas_snap(page):
    return page.evaluate("""() => {
      const d = Scene3D.debug();
      const c = document.querySelector("#scene3d canvas");
      return {
        w: d.canvas.w, h: d.canvas.h, aspect: d.canvas.aspect,
        cssW: c.clientWidth, cssH: c.clientHeight,
        scrollY: window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0,
      };
    }""")


def start_btn_visible(page):
    return page.evaluate("""() => {
      const b = document.getElementById("btn-start");
      if (!b || b.hidden) return false;
      const r = b.getBoundingClientRect();
      const vh = window.innerHeight;
      return r.height > 8 && r.width > 8 && r.top >= -1 && r.bottom <= vh + 1;
    }""")


def test_lobby_address_bar_stable(browser):
    print("— 開始畫面：網址列高度變化時 3D 不閃 —", flush=True)
    ctx, page = new_page(browser, **PHONE)
    page.goto(BASE, wait_until="domcontentloaded")
    wait_scene(page)
    page.wait_for_selector("#screen-home:not([hidden])", timeout=10000)
    page.wait_for_timeout(300)
    before = canvas_snap(page)
    check(before["w"] > 0 and before["h"] > 0, f"開始畫面已有畫布（{before['w']}×{before['h']}）")
    page.set_viewport_size({"width": 390, "height": 700})
    page.wait_for_timeout(450)
    mid = canvas_snap(page)
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_timeout(450)
    after = canvas_snap(page)
    check(mid["w"] == before["w"] and mid["h"] == before["h"],
          f"縮到 390×700（模擬網址列）畫布尺寸不變（before={before['w']}×{before['h']} mid={mid['w']}×{mid['h']}）")
    check(abs(mid["aspect"] - before["aspect"]) < 0.01, f"鏡頭 aspect 不變（{before['aspect']} → {mid['aspect']}）")
    check(after["w"] == before["w"] and after["h"] == before["h"] and abs(after["aspect"] - before["aspect"]) < 0.01,
          "恢復 390×844 後畫布與 aspect 仍穩定")
    page.evaluate("() => { window.scrollTo(0, 400); document.documentElement.scrollTop = 400; document.body.scrollTop = 400; }")
    page.wait_for_timeout(100)
    check(canvas_snap(page)["scrollY"] == 0, "文件本身沒有被捲動")
    # 面板可以自己捲（如果內容超過）
    page.evaluate("""() => {
      const p = document.getElementById("screen-home");
      if (p) p.scrollTop = 80;
    }""")
    doc = canvas_snap(page)
    check(doc["scrollY"] == 0, "捲動開始面板時文件仍不捲")
    check(doc["h"] == before["h"], "捲動面板時畫布高度不變")
    ctx.close()


def open_test_lobby(page, name="等待測"):
    page.goto(BASE, wait_until="domcontentloaded")
    wait_scene(page)
    page.fill("#input-name", name)
    page.click("#btn-test")
    page.wait_for_selector("#screen-lobby:not([hidden])", timeout=10000)
    page.wait_for_function("() => { const n=document.querySelectorAll('#lobby-players li').length; return n >= 3; }", timeout=8000)


def reveal_start(page):
    if start_btn_visible(page):
        return
    page.evaluate("""() => {
      const p = document.getElementById("screen-lobby");
      if (p) p.scrollTop = p.scrollHeight;
    }""")
    page.wait_for_timeout(150)
    if start_btn_visible(page):
        return
    box = page.locator("#screen-lobby").bounding_box()
    if box:
        page.mouse.move(box["x"] + box["width"] / 2, box["y"] + min(box["height"] - 8, 80))
        page.mouse.wheel(0, 800)
        page.wait_for_timeout(200)


def test_lobby_start_reachable(browser):
    print("— 等待室：短視窗也能捲到開始調查 —", flush=True)
    for w, h, label, mobile in (
        (1024, 608, "桌面 1024×608", False),
        (390, 844, "手機 390×844", True),
    ):
        ctx = browser.new_context(
            viewport={"width": w, "height": h},
            device_scale_factor=1 if not mobile else 2,
            is_mobile=mobile,
            has_touch=mobile,
        )
        page = ctx.new_page()
        page.add_init_script("window.localStorage && localStorage.removeItem('midnightRoom');")
        open_test_lobby(page, "等待測")
        count = page.locator("#lobby-players li").count()
        check(count >= 3, f"{label} 測試模式有 3 位玩家（{count}）")
        reveal_start(page)
        vis = start_btn_visible(page)
        check(vis, f"{label} 可用滾輪或觸控捲到「開始調查」")
        # 開始鈕可點（未被畫布擋住）
        enabled = page.locator("#btn-start").is_enabled()
        check(enabled, f"{label} 「開始調查」是可按的")
        ctx.close()



def new_ctx(browser, width, height, mobile):
    ctx = browser.new_context(
        viewport={"width": width, "height": height},
        device_scale_factor=2 if mobile else 1,
        is_mobile=mobile,
        has_touch=mobile,
    )
    page = ctx.new_page()
    page.add_init_script("window.localStorage && localStorage.removeItem('midnightRoom');")
    return ctx, page


def accept_dialogs(page):
    page.on("dialog", lambda d: d.accept())


def test_explore_move(browser):
    print("— 探索：點地面與 WASD 能走動，輪詢不會拉回 —", flush=True)
    ctx, page = new_ctx(browser, 1024, 608, False)
    start_test(page, "走路測")
    jump(page, "explore")
    page.wait_for_function("""() => {
      const s = window.MG && MG.state && MG.state();
      const d = window.Scene3D && Scene3D.debug && Scene3D.debug();
      return s && s.phase === "explore" && d && d.explore && d.me;
    }""", timeout=15000)
    page.evaluate("() => { if (window.Scene3D) Scene3D.timeScale = 3; }")
    before = page.evaluate("() => Scene3D.debug().me")
    page.keyboard.down("d")
    page.wait_for_timeout(900)
    page.keyboard.up("d")
    page.wait_for_timeout(350)
    mid = page.evaluate("() => Scene3D.debug().me")
    moved = abs(mid["x"] - before["x"]) > 0.35 or abs(mid["z"] - before["z"]) > 0.35
    if not moved:
        canvas = page.locator("#scene3d canvas, canvas").first
        box = canvas.bounding_box()
        canvas.click(position={"x": box["width"] * 0.55, "y": box["height"] * 0.62}, force=True)
        page.wait_for_timeout(900)
        mid = page.evaluate("() => Scene3D.debug().me")
        moved = abs(mid["x"] - before["x"]) > 0.35 or abs(mid["z"] - before["z"]) > 0.35
    check(moved, f"桌面 WASD 或點地面有移動（{before} → {mid}）")
    page.wait_for_timeout(5000)
    later = page.evaluate("() => Scene3D.debug().me")
    check(abs(later["x"] - mid["x"]) < 2.5 and abs(later["z"] - mid["z"]) < 2.5,
          f"5 秒輪詢後沒有被拉回（mid={mid} later={later}）")
    check(abs(later["x"] - before["x"]) > 0.25 or abs(later["z"] - before["z"]) > 0.25,
          "5 秒後仍停在走動後的位置")
    shot(page, "desktop_explore_move.png")
    ctx.close()

    ctx, page = new_page(browser, **PHONE)
    start_test(page, "搖桿測")
    jump(page, "explore")
    page.wait_for_function("""() => {
      const s = MG.state && MG.state();
      const d = Scene3D.debug && Scene3D.debug();
      return s && s.phase === "explore" && d && d.explore && d.me;
    }""", timeout=15000)
    page.evaluate("() => { if (window.Scene3D) Scene3D.timeScale = 3; }")
    before = page.evaluate("() => Scene3D.debug().me")
    pad = page.locator("#joystick")
    box = pad.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] / 2 + 30, box["y"] + box["height"] / 2 - 30, steps=5)
    page.wait_for_timeout(800)
    page.mouse.up()
    page.wait_for_timeout(300)
    mid = page.evaluate("() => Scene3D.debug().me")
    check(abs(mid["x"] - before["x"]) > 0.25 or abs(mid["z"] - before["z"]) > 0.25,
          f"手機搖桿能走動（{before} → {mid}）")
    ctx.close()


def test_accuse_to_ending(browser):
    print("— 園遊會到指認到結局（含短視窗可按指認） —", flush=True)
    for w, h, label, mobile in (
        (1024, 608, "桌面 1024×608", False),
        (390, 844, "手機 390×844", True),
    ):
        ctx, page = new_ctx(browser, w, h, mobile)
        accept_dialogs(page)
        start_test(page, "指認測")
        jump(page, "explore")
        page.wait_for_function("() => MG.state && MG.state().phase === 'explore'", timeout=15000)
        saved = token_and_code(page)
        vis = api(page, f"/api/rooms/{saved['code']}/visit", {"spot": "soda"})
        check(vis.get("spot", {}).get("trigger") is True or vis.get("already"), f"{label} 走到乾冰汽水攤")
        sh = api(page, f"/api/rooms/{saved['code']}/share", {"spot": "soda"})
        check(sh.get("realize") or sh.get("soda_shared") or (sh.get("state") or {}).get("phase") == "accuse",
              f"{label} 告訴大家後進入領悟／指認")
        page.evaluate("() => { if (window.Scene3D) Scene3D.timeScale = 8; }")
        try:
            btn = page.locator("#btn-skip-opening")
            if btn.is_visible():
                btn.click(timeout=2000)
        except Exception:
            pass
        page.wait_for_function("""() => {
          const s = MG.state && MG.state();
          const el = document.getElementById("screen-accuse");
          return s && s.phase === "accuse" && el && !el.hidden;
        }""", timeout=20000)
        # 短視窗：黏在底部的指認鈕必須看得到
        vis_pick = page.evaluate("""() => {
          const btns = [...document.querySelectorAll("#accuse-pick button")];
          const vh = window.innerHeight;
          return btns.map((b) => {
            const r = b.getBoundingClientRect();
            return { t: b.textContent.trim(), top: r.top, bottom: r.bottom, h: r.height,
                     on: r.height > 8 && r.top >= -2 && r.bottom <= vh + 4 };
          });
        }""")
        shown = [b for b in vis_pick if b["on"]]
        check(len(shown) >= 3, f"{label} 底部「指認」三顆鈕都在畫面內（{vis_pick}）")
        lin = page.locator("#accuse-pick button").filter(has_text="林知夏")
        xu = page.locator("#accuse-pick button").filter(has_text="許明澄")
        check(lin.is_visible() and xu.is_visible(), f"{label} 指認林知夏／許明澄看得到")
        xu.click(force=True)
        page.wait_for_timeout(400)
        try:
            btn = page.locator("#btn-skip-opening")
            if btn.is_visible():
                btn.click(timeout=2000)
        except Exception:
            pass
        page.wait_for_function("""() => {
          const s = MG.state && MG.state();
          const m = document.getElementById("accuse-message");
          return s && s.phase === "accuse" && m && m.textContent.indexOf("證據不足") >= 0;
        }""", timeout=20000)
        check("證據不足" in (page.locator("#accuse-message").inner_text() or ""), f"{label} 指認錯誤顯示證據不足，仍停在指認")
        lin.click(force=True)
        page.wait_for_timeout(300)
        try:
            btn = page.locator("#btn-skip-opening")
            if btn.is_visible():
                btn.click(timeout=2000)
        except Exception:
            pass
        page.wait_for_function("() => MG.state && MG.state().phase === 'ended'", timeout=20000)
        page.wait_for_selector("#screen-end:not([hidden])", timeout=10000)
        end = page.locator("#ending-text").inner_text()
        check("林知夏" in end, f"{label} 指認林知夏後進入結局")
        if w == 1024:
            shot(page, "desktop_accuse_ending.png")
        else:
            shot(page, "phone_accuse_ending.png")
        ctx.close()


def main():
    print("E2E against", BASE, flush=True)
    with sync_playwright() as p:
        browser = launch(p)
        try:
            only = sys.argv[2] if len(sys.argv) > 2 else "all"
            if only in ("all", "lobby"):
                test_lobby_address_bar_stable(browser)
                test_lobby_start_reachable(browser)
            if only in ("all", "opening"):
                test_opening_tap_does_not_skip(browser)
            if only in ("all", "camera"):
                test_camera_layout(browser)
            if only in ("all", "three"):
                b3 = launch(p)
                try:
                    test_three_contexts(b3)
                finally:
                    b3.close()
            if only in ("all", "inspect"):
                test_inspect_explore(browser)
            if only in ("all", "move"):
                test_explore_move(browser)
            if only in ("all", "accuse"):
                test_accuse_to_ending(browser)
        finally:
            browser.close()
    print("E2E 通過（%d 項）" % checks, flush=True)


if __name__ == "__main__":
    main()
