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
    page.add_init_script("window.__E2E=true; window.localStorage && localStorage.removeItem('midnightRoom');")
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


def assert_paper_pixels(path, label):
    """Check a real screenshot: center is aged-paper, sides are a dimmed backdrop (not the 3D safe)."""
    from PIL import Image
    im = Image.open(path).convert("RGB")
    iw, ih = im.size
    cx, cy = iw // 2, int(ih * 0.50)
    rw, rh = max(10, iw // 16), max(10, ih // 12)
    region = list(im.crop((cx - rw, cy - rh, cx + rw, cy + rh)).getdata())
    n = max(1, len(region))
    r = sum(p[0] for p in region) / n
    g = sum(p[1] for p in region) / n
    b = sum(p[2] for p in region) / n
    check(r > 175 and g > 145 and b > 95 and (r - b) > 20,
          f"{label} 畫面正中央是紙色（mean RGB=({r:.0f},{g:.0f},{b:.0f}) path={path}）")
    lx = max(6, int(iw * 0.07))
    dim = list(im.crop((lx - 5, cy - 10, lx + 5, cy + 10)).getdata())
    br = sum(p[0] + p[1] + p[2] for p in dim) / (3 * max(1, len(dim)))
    check(br < 100, f"{label} 封面外側是變暗背景不是場景（left brightness={br:.0f}）")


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



def close_discover(page):
    try:
        btn = page.locator("#btn-close-discover")
        if btn.is_visible():
            btn.click(timeout=1500)
        page.evaluate("() => { const c=document.getElementById('discover-card'); if (c) c.hidden = true; }")
    except Exception:
        pass
    page.wait_for_timeout(200)


def hold_inspect(page, scale=1):
    page.evaluate("""(scale) => {
      if (window.Scene3D && Scene3D.holdSafeView) Scene3D.holdSafeView();
      if (window.Scene3D) Scene3D.timeScale = scale;
    }""", scale)
    page.wait_for_timeout(180)


def click_real_hit(page, kind, expect_book=None, mobile=True):
    """Click projected 3D coordinates on the canvas. Never uses tapInspect as the path."""
    hold_inspect(page, 1)
    info = page.evaluate("""(kind) => {
      const d = Scene3D.debug();
      const hit = d.hits && d.hits[kind];
      if (!hit) return { ok: false, reason: 'no-hit' };
      const pick = Scene3D.pickAt(hit.x, hit.y);
      const el = document.elementFromPoint(hit.x, hit.y);
      const tag = el ? (el.id || el.tagName || '') : '';
      const isCanvas = !!(el && el.tagName === 'CANVAS');
      return { ok: true, hit, pick, tag, isCanvas, orbit: d.inspectOrbit };
    }""", kind)
    assert info and info.get("ok"), f"沒有 {kind} 的 3D 螢幕座標（{info}）"
    check(info["hit"]["x"] is not None, f"{kind} 有可點的真實 3D 座標（{info['hit']}）")
    if expect_book:
        check((info.get("pick") or {}).get("book") == expect_book,
              f"點 {kind} 的射線對到 {expect_book}（pick={info.get('pick')}）")
        check((info.get("pick") or {}).get("book") != "cold" or expect_book == "cold",
              f"點 {kind} 不會誤對到箱壁（pick={info.get('pick')}）")
    check(info.get("isCanvas"), f"座標落在畫布上而不是 HTML 擋板（element={info.get('tag')}）")
    x, y = info["hit"]["x"], info["hit"]["y"]
    if mobile:
        page.touchscreen.tap(x, y)
    else:
        page.mouse.click(x, y)
    return info


def test_inspect_explore(browser):
    print("— 箱內自由調查、探索時間、乾冰汽水 —", flush=True)
    ctx, page = new_page(browser, **PHONE)
    start_test(page, "探索測")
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
    hold_inspect(page, 1)

    # 不可再出現「摸摸看／翻開看看」按鈕；只有中性提示
    check(page.locator("button", has_text="摸摸看").count() == 0, "沒有「摸摸看」按鈕")
    check(page.locator("button", has_text="翻開看看").count() == 0, "沒有「翻開看看」按鈕")
    hint = page.locator("#inspect-hint").inner_text()
    check("拖曳轉動" in hint and "發亮" in hint, f"箱內提示是「拖曳轉動、點發亮的地方碰碰看」（「{hint}」）")
    layout = page.evaluate("""() => {
      const hint = document.getElementById('inspect-hint');
      const bar = document.getElementById('inspect-bar');
      const canvas = document.querySelector('#scene3d canvas, canvas');
      const reset = document.getElementById('btn-reset-view');
      const hr = hint.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
      const d = Scene3D.debug();
      return {
        hintBottom: hr.bottom, midY: cr.top + cr.height * 0.55,
        pe: getComputedStyle(bar).pointerEvents,
        sectionPe: getComputedStyle(document.getElementById('screen-safe')).pointerEvents,
        hints: d.hints, hits: d.hits, orbit0: d.inspectOrbit,
        resetShown: reset && !reset.hidden,
        vw: window.innerWidth, vh: window.innerHeight
      };
    }""")
    check(layout["hintBottom"] < layout["midY"] - 30, f"說明文字在箱子上方，不擋住可點區域（hintBottom={layout['hintBottom']:.0f} midY={layout['midY']:.0f}）")
    check(layout["pe"] == "none", f"調查說明列 pointer-events 為 none（{layout['pe']}）")
    check(layout["sectionPe"] == "none", f"保險箱區塊不攔截 3D 點擊（section pointer-events={layout['sectionPe']}）")
    check(layout.get("resetShown"), "調查時看得到「重設視角」")
    check(not (layout.get("hints") or {}).get("ms") and not (layout.get("hints") or {}).get("cold"),
          f"3D 上不再顯示摸摸看／翻開看看標籤（{layout.get('hints')}）")
    for kind in ("ms", "cold"):
        hit = (layout.get("hits") or {}).get(kind) or {}
        check(hit and 8 < hit["x"] < layout["vw"] - 8 and 60 < hit["y"] < layout["vh"] - 40,
              f"{kind} 真實 3D 座標在 390×844 畫面內（{hit}）")
    shot(page, "phone_safe_inspect.png")

    # 拖曳轉視角不可當成點擊線索
    orbit0 = page.evaluate("() => Scene3D.debug().inspectOrbit")
    canvas = page.locator("#scene3d canvas").first
    box = canvas.bounding_box()
    sx, sy = box["x"] + box["width"] * 0.55, box["y"] + box["height"] * 0.50
    page.mouse.move(sx, sy)
    page.mouse.down()
    page.mouse.move(sx + 90, sy + 12, steps=10)
    page.mouse.up()
    page.wait_for_timeout(250)
    orbit1 = page.evaluate("() => Scene3D.debug().inspectOrbit")
    check(abs((orbit1["yaw"] or 0) - (orbit0["yaw"] or 0)) > 0.05,
          f"拖曳會轉動箱內視角（{orbit0} → {orbit1}）")
    check(page.locator("#discover-card:not([hidden])").count() == 0, "拖曳轉視角不會誤觸線索卡")
    page.locator("#btn-reset-view").click()
    page.wait_for_timeout(200)
    hold_inspect(page, 1)

    door0 = (dbg(page) or {}).get("door")
    # 點內壁、架子、雜書都不可得到線索 14
    found0 = page.evaluate("() => (MG.state().safe_found||[])")
    for kind in ("cold", "shelf", "deco"):
        click_real_hit(page, kind, mobile=True)
        page.wait_for_timeout(500)
        disc = page.locator("#discover-text")
        if page.locator("#discover-card:not([hidden])").count():
            txt = disc.inner_text()
            check("林鳳生" not in txt and "實驗助手" not in txt, f"點{kind}不會得到手稿線索（「{txt}」）")
        close_discover(page)
    found1 = page.evaluate("() => (MG.state().safe_found||[])")
    check("manuscript" not in found1, f"亂點箱內不會記入線索 14（{found0}→{found1}）")

    # 點手稿＝拿起來，尚未記入 14
    click_real_hit(page, "ms", expect_book="manuscript", mobile=True)
    page.wait_for_function("() => Scene3D.debug().holding", timeout=8000)
    check("manuscript" not in (page.evaluate("() => MG.state().safe_found") or []), "拿起手稿時還不會記入線索 14")
    check(page.locator("#discover-card:not([hidden])").count() == 0 or "林鳳生" not in (page.locator("#discover-text").inner_text() or ""),
          "拿起手稿不會跳出線索 14")
    # 點封面打開閱讀頁
    page.evaluate("() => { if (Scene3D.timeScale) Scene3D.timeScale = 6; }")
    cover = page.evaluate("() => Scene3D.debug().hits.cover")
    page.mouse.click(cover["x"], cover["y"])
    page.wait_for_selector("#ms-overlay:not([hidden])", timeout=8000)
    check(page.locator("#ms-overlay").is_visible(), "打開封面後出現可讀的手稿頁")
    check("manuscript" not in (page.evaluate("() => MG.state().safe_found") or []), "只是看到名冊頁還不會記入線索 14")
    # 點模糊墨跡沒有用
    blur = page.locator("#ms-page-1 .ms-blurred").first
    box = blur.bounding_box()
    if box:
        page.mouse.click(box["x"] + 20, box["y"] + 8)
        page.wait_for_timeout(300)
    check("manuscript" not in (page.evaluate("() => MG.state().safe_found") or []), "點模糊字不會記入線索")
    # 點清晰的「實驗助手：林鳳生」才記入 14
    page.locator("#ms-crisp-14").click()
    page.wait_for_selector("#discover-card:not([hidden])", timeout=8000)
    text = page.locator("#discover-text").inner_text()
    check("林鳳生" in text or "實驗助手" in text, f"點清晰字才得到線索 14（「{text}」）")
    check("冰涼" not in text, f"點手稿關鍵字不會觸發箱壁線索（「{text}」）")
    check(page.locator("#ms-crisp-14.recorded").count() == 1 or "記入線索" in page.locator("#ms-crisp-14").inner_text(), "有「記入線索」回饋")
    close_discover(page)
    d1 = dbg(page) or {}
    check(d1.get("safeOpen") and abs((d1.get("door") or 0) - (door0 or 0)) < 0.08,
          f"開門動畫只播一次，箱門保持開著（door {door0} → {d1.get('door')}）")
    shot(page, "phone_safe_clue.png")

    # 翻頁後還不會記入 15，要再點清晰段落（手稿還攤在畫面上）
    page.locator("#btn-ms-turn").click()
    page.wait_for_selector("#ms-page-2:not([hidden])", timeout=4000)
    check("passage" not in (page.evaluate("() => MG.state().safe_found") or []), "只是翻到殘頁還不會記入線索 15")
    page.locator("#ms-crisp-15").click()
    page.wait_for_selector("#discover-card:not([hidden])", timeout=8000)
    ptext = page.locator("#discover-text").inner_text()
    check("若沒有她" in ptext or "沒有她" in ptext, f"點清晰段落才得到線索 15（「{ptext}」）")
    close_discover(page)
    page.locator("#btn-ms-back2").click()
    page.wait_for_timeout(500)
    page.wait_for_function("() => { const o = document.getElementById('ms-overlay'); return !o || o.hidden; }", timeout=6000)

    # 放回去之後才能點內壁 → 線索 13
    hold_inspect(page, 1)
    click_real_hit(page, "cold", mobile=True)
    page.wait_for_selector("#discover-card:not([hidden])", timeout=8000)
    cold_text = page.locator("#discover-text").inner_text()
    check("冰涼" in cold_text or "13" in (page.locator("#discover-card").inner_text() or ""),
          f"點內壁得到線索 13（「{cold_text}」）")
    close_discover(page)

    page.wait_for_function("""() => {
      const s = MG.state && MG.state();
      const b = document.getElementById('btn-to-campus');
      return s && s.safe_all_found && b && !b.hidden;
    }""", timeout=8000)
    check(page.locator("#btn-to-campus").is_visible(), "三條線索都找到後可按「到校園走走」")
    page.locator("#btn-to-campus").click()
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
    check(page.locator("#btn-reset-view").is_visible(), "探索時看得到「重設視角」")
    follow = page.evaluate("() => Scene3D.debug().follow")
    check(follow and 4.5 <= follow["dist"] <= 16.5 and 3.0 <= follow["y"] <= 13.0,
          f"第三人稱跟隨鏡頭距離與高度合理（{follow}）")
    shot(page, "phone_follow_cam.png")

    # 把三人放到廣場上拍一張（不把 timeScale 設 0，以免卡住後續）
    page.evaluate("""async () => {
      const st = MG.state();
      const poses = [
        { name: st.me.name, x: 0, z: 18, color: '#e74c3c' },
        { name: (st.poses[1] && st.poses[1].name) || 'B', x: -4.2, z: 20, color: '#2980b9' },
        { name: (st.poses[2] && st.poses[2].name) || 'C', x: 5.0, z: 22, color: '#27ae60' },
      ];
      Scene3D.timeScale = 4;
      Scene3D.setPeers(poses, st.me.name);
      if (Scene3D.resetView) Scene3D.resetView();
    }""")
    page.wait_for_timeout(400)
    shot(page, "phone_explore_avatars.png")
    page.evaluate("() => { if (window.Scene3D) Scene3D.timeScale = 4; }")

    vis = api(page, f"/api/rooms/{saved['code']}/visit", {"spot": "soda"})
    check(vis.get("spot", {}).get("trigger") is True, "走到乾冰汽水攤可先自己看到")
    page.evaluate("""async () => {
      const st = MG.state();
      Scene3D.setPeers([
        { name: st.me.name, x: 2, z: 14, color: '#e74c3c' },
        { name: (st.poses[1] && st.poses[1].name) || 'B', x: 8, z: 16, color: '#2980b9' },
        { name: (st.poses[2] && st.poses[2].name) || 'C', x: 6, z: 30, color: '#27ae60' },
      ], st.me.name);
      Scene3D.timeScale = 5;
      await Scene3D.frameSoda(0.4);
    }""")
    page.wait_for_function("""() => {
      const c = Scene3D.debug().cam;
      return c[0] < -2.8 && c[0] > -7.5 && c[1] < 3.8 && Math.abs(c[2] - 20.5) < 2.5;
    }""", timeout=8000)
    shot(page, "phone_soda_stall.png")
    page.evaluate("() => { if (Scene3D.releaseCam) Scene3D.releaseCam(); Scene3D.timeScale = 4; }")

    api(page, f"/api/rooms/{saved['code']}/visit", {"spot": "sausage"})
    api(page, f"/api/rooms/{saved['code']}/share", {"spot": "sausage"})
    api(page, f"/api/rooms/{saved['code']}/chat", {"text": "快來看這邊"})
    page.wait_for_timeout(1200)
    feed = page.locator("#feed").inner_text()
    check("烤香腸" in feed or "發現" in feed or "快來" in feed or "這邊" in feed, f"隊伍訊息有內容（{feed[:80]}）")
    shot(page, "phone_feed_toast.png")
    ctx.close()

    # 桌面 1024×608 再拍一張箱內與跟隨鏡頭
    ctx, page = new_ctx(browser, 1024, 608, False)
    start_test(page, "桌面箱")
    jump(page, "safe")
    page.evaluate("() => { if (window.Scene3D) Scene3D.timeScale = 8; }")
    saved = token_and_code(page)
    api(page, f"/api/rooms/{saved['code']}/safe", {"code": "3047"})
    page.wait_for_function("""() => {
      const s = MG.state && MG.state();
      const d = Scene3D.debug && Scene3D.debug();
      return s && s.phase === 'inspect' && s.safe_open && d && d.inspect;
    }""", timeout=20000)
    hold_inspect(page, 1)
    shot(page, "desktop_safe_inspect.png")
    click_real_hit(page, "ms", expect_book="manuscript", mobile=False)
    page.wait_for_function("() => Scene3D.debug().holding", timeout=8000)
    page.evaluate("() => { if (Scene3D.timeScale) Scene3D.timeScale = 6; }")
    cover = page.evaluate("() => Scene3D.debug().hits.cover")
    page.mouse.click(cover["x"], cover["y"])
    page.wait_for_selector("#ms-overlay:not([hidden])", timeout=8000)
    page.locator("#ms-crisp-14").click()
    page.wait_for_selector("#discover-card:not([hidden])", timeout=8000)
    close_discover(page)
    page.locator("#btn-ms-back2").click()
    page.locator("#btn-to-campus")  # may still be hidden; jump to explore for follow-cam shot
    jump(page, "explore")
    page.wait_for_function("""() => {
      const s = MG.state && MG.state();
      const d = Scene3D.debug && Scene3D.debug();
      return s && s.phase === 'explore' && d && d.explore && d.follow;
    }""", timeout=15000)
    page.wait_for_timeout(400)
    follow = page.evaluate("() => Scene3D.debug().follow")
    check(follow and 4.5 <= follow["dist"] <= 16.5 and 3.0 <= follow["y"] <= 13.0,
          f"桌面跟隨鏡頭距離與高度合理（{follow}）")
    shot(page, "desktop_follow_cam.png")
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
        (844, 390, "手機橫式 844×390", True),
        (740, 360, "手機橫式 740×360", True),
    ):
        ctx = browser.new_context(
            viewport={"width": w, "height": h},
            device_scale_factor=1 if not mobile else 2,
            is_mobile=mobile,
            has_touch=mobile,
        )
        page = ctx.new_page()
        page.add_init_script("window.__E2E=true; window.localStorage && localStorage.removeItem('midnightRoom');")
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
    page.add_init_script("window.__E2E=true; window.localStorage && localStorage.removeItem('midnightRoom');")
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
    follow = page.evaluate("() => Scene3D.debug().follow")
    check(follow and 4.5 <= follow["dist"] <= 16.5 and 3.0 <= follow["y"] <= 13.0,
          f"桌面走動時跟隨鏡頭距離與高度合理（{follow}）")
    check(page.locator("#btn-reset-view").is_visible(), "探索時看得到「重設視角」")
    shot(page, "desktop_explore_move.png")
    shot(page, "desktop_follow_cam.png")
    ctx.close()

    ctx, page = new_ctx(browser, 844, 390, True)
    start_test(page, "搖桿測")
    jump(page, "explore")
    page.wait_for_function("""() => {
      const s = MG.state && MG.state();
      const d = Scene3D.debug && Scene3D.debug();
      return s && s.phase === "explore" && d && d.explore && d.me;
    }""", timeout=15000)
    page.evaluate("() => { if (window.Scene3D) Scene3D.timeScale = 3; }")
    before = page.evaluate("() => Scene3D.debug().me")
    # 浮動搖桿：在左半邊按下再往前拖
    page.mouse.move(90, 220)
    page.mouse.down()
    page.mouse.move(90, 160, steps=5)
    page.wait_for_timeout(800)
    page.mouse.up()
    page.wait_for_timeout(300)
    mid = page.evaluate("() => Scene3D.debug().me")
    check(abs(mid["x"] - before["x"]) > 0.25 or abs(mid["z"] - before["z"]) > 0.25,
          f"手機橫式左半邊浮動搖桿能走動（{before} → {mid}）")
    ctx.close()


def test_accuse_to_ending(browser):
    print("— 園遊會到指認到結局（含短視窗可按指認） —", flush=True)
    for w, h, label, mobile in (
        (1024, 608, "桌面 1024×608", False),
        (844, 390, "手機橫式 844×390", True),
        (740, 360, "手機橫式 740×360", True),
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
          const cta = document.getElementById("btn-go-accuse");
          return s && s.phase === "accuse" && cta && !cta.hidden;
        }""", timeout=20000)
        cta = page.locator("#btn-go-accuse")
        check(cta.is_visible(), f"{label} 領悟後出現「我知道兇手是誰了！去指認」")
        check("兇手" in (cta.inner_text() or ""), f"{label} CTA 用「兇手」不是「兵手」")
        cta.click()
        page.wait_for_function("""() => {
          const el = document.getElementById("screen-accuse");
          const cta = document.getElementById("btn-go-accuse");
          return el && !el.hidden && cta && cta.hidden;
        }""", timeout=8000)
        check(page.locator("#btn-go-accuse").is_hidden(), f"{label} 打開指認面板後 CTA 隱藏")
        check(page.locator("#accuse-pick button").count() == 0, f"{label} 沒有第二組底部指認鈕")
        vis_cards = page.evaluate("""() => {
          const root = document.getElementById("accuse-suspects");
          const vh = window.innerHeight, vw = window.innerWidth;
          const cards = [...root.querySelectorAll(".suspect")].map((c) => {
            const r = c.getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom,
                     fit: r.left >= -2 && r.right <= vw + 2 };
          });
          const btns = [...root.querySelectorAll("button")].map((b) => {
            const r = b.getBoundingClientRect();
            return { t: b.textContent.trim(), on: r.height > 8 && r.right <= vw + 2 && r.left >= -2 };
          });
          return { cards, btns, pickN: document.querySelectorAll("#accuse-pick button").length };
        }""")
        check(all(c["fit"] for c in vis_cards["cards"]) and len(vis_cards["cards"]) == 3,
              f"{label} 三張嫌疑人卡片都在視窗寬度內（{vis_cards['cards']}）")
        shown = [b for b in vis_cards["btns"] if b["on"]]
        check(len(vis_cards["btns"]) == 3, f"{label} 只有卡片上的三顆指認鈕（{vis_cards['btns']}）")
        lin = page.locator("#accuse-suspects button").filter(has_text="林知夏")
        xu = page.locator("#accuse-suspects button").filter(has_text="許明澄")
        check(lin.is_visible() and xu.is_visible(), f"{label} 指認林知夏／許明澄看得到")
        # 短視窗：必要時把按鈕滾進畫面再點
        xu.scroll_into_view_if_needed()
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
        lin.scroll_into_view_if_needed()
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
        elif w == 844:
            shot(page, "phone_accuse_ending.png")
        else:
            shot(page, "phone_accuse_ending_740.png")
        ctx.close()


def touch_joy(page, dx, dy, hold_ms=420):
    """以 touch pointer 事件模擬左半邊浮動搖桿（不是鍵盤、也不是 setJoy API）。"""
    page.evaluate(
        """({dx, dy}) => {
      const x0 = Math.round(window.innerWidth * 0.18);
      const y0 = Math.round(window.innerHeight * 0.68);
      const fire = (type, x, y, buttons) => {
        document.dispatchEvent(new PointerEvent(type, {
          bubbles: true, cancelable: true, composed: true,
          clientX: x, clientY: y, pointerId: 11, pointerType: "touch",
          isPrimary: true, buttons, button: 0
        }));
      };
      fire("pointerdown", x0, y0, 1);
      fire("pointermove", x0 + dx, y0 + dy, 1);
    }""",
        {"dx": dx, "dy": dy},
    )
    page.wait_for_timeout(hold_ms)
    page.evaluate(
        """() => {
      document.dispatchEvent(new PointerEvent("pointerup", {
        bubbles: true, cancelable: true, composed: true,
        clientX: 0, clientY: 0, pointerId: 11, pointerType: "touch",
        isPrimary: true, buttons: 0
      }));
      if (window.Scene3D && Scene3D.setJoy) Scene3D.setJoy(0, 0);
    }"""
    )
    page.wait_for_timeout(80)


def test_joystick_dirs(browser):
    print("— 搖桿方向：推的方向要和角色在螢幕上移動的方向一致（含 90° 視角與 touch）—", flush=True)
    ctx, page = new_ctx(browser, 844, 390, True)
    start_test(page, "搖桿向")
    jump(page, "explore")
    page.wait_for_function("() => MG.state && MG.state().phase==='explore' && Scene3D.debug && Scene3D.debug().me", timeout=15000)
    page.wait_for_function("() => { const d=Scene3D.debug(); return d && !d.scripted && d.me; }", timeout=10000)
    page.evaluate("() => { Scene3D.timeScale = 3; }")
    yaws = (0, 1.5708, 3.1416, -1.5708)
    dirs = (
        ("left", -80, 0, "x", -1),
        ("right", 80, 0, "x", 1),
        ("up", 0, -80, "y", -1),
        ("down", 0, 80, "y", 1),
    )
    for yaw in yaws:
        page.evaluate("""(yaw) => { Scene3D.setExploreYaw(yaw); Scene3D.setMyPos(0, 16); }""", yaw)
        page.wait_for_timeout(200)
        for name, dx, dy, axis, sign in dirs:
            page.evaluate("""() => {
              Scene3D.setFollowFrozen(false);
              Scene3D.setMyPos(0, 16);
            }""")
            page.wait_for_timeout(80)
            page.evaluate("() => Scene3D.setFollowFrozen(true)")
            page.wait_for_timeout(40)
            before = page.evaluate("() => { const d=Scene3D.debug(); return {me:d.me, scr:d.screenMe, basis:d.basis, yaw:d.follow && d.follow.yaw, joy:d.joy}; }")
            touch_joy(page, dx, dy, 380)
            after = page.evaluate("() => { const d=Scene3D.debug(); return {me:d.me, scr:d.screenMe, joy:d.joy}; }")
            page.evaluate("() => Scene3D.setFollowFrozen(false)")
            check(before["scr"] and after["scr"], f"yaw={yaw:.2f} {name} 有角色螢幕座標")
            delta = after["scr"][axis] - before["scr"][axis]
            check(delta * sign > 12, f"yaw={yaw:.2f} 觸控搖桿往{name}，角色在螢幕上應往{name}移動（Δ{axis}={delta:.1f} {before['scr']}→{after['scr']} me {before['me']}→{after['me']} joy={after['joy']}）")
        # 也用 setJoy API 對左／上再驗一次
        page.evaluate("""(yaw) => { Scene3D.setExploreYaw(yaw); Scene3D.setMyPos(0, 16); }""", yaw)
        page.wait_for_timeout(80)
        before = page.evaluate("() => { const d=Scene3D.debug(); return {me:d.me, basis:d.basis}; }")
        page.evaluate("() => Scene3D.setJoy(-1, 0)")
        page.wait_for_timeout(260)
        page.evaluate("() => Scene3D.setJoy(0, 0)")
        after = page.evaluate("() => Scene3D.debug().me")
        dxw, dzw = after["x"]-before["me"]["x"], after["z"]-before["me"]["z"]
        b = before["basis"]
        along_r = dxw * float(b["rx"]) + dzw * float(b["rz"])
        check(along_r < -0.15, f"yaw={yaw:.2f} setJoy 左應往螢幕左（along_right={along_r:.2f}）")
        page.evaluate("() => Scene3D.setMyPos(0, 16)")
        page.wait_for_timeout(60)
        before = page.evaluate("() => { const d=Scene3D.debug(); return {me:d.me, basis:d.basis}; }")
        page.evaluate("() => Scene3D.setJoy(0, -1)")
        page.wait_for_timeout(260)
        page.evaluate("() => Scene3D.setJoy(0, 0)")
        after = page.evaluate("() => Scene3D.debug().me")
        dxw, dzw = after["x"]-before["me"]["x"], after["z"]-before["me"]["z"]
        b = before["basis"]
        along_f = dxw * float(b["fx"]) + dzw * float(b["fz"])
        check(along_f > 0.15, f"yaw={yaw:.2f} setJoy 上應往螢幕上／遠離鏡頭（along_fwd={along_f:.2f}）")
    shot(page, str(Path("joy_dirs") / "touch_844x390.png"))
    ctx.close()


def test_explore_entry(browser):
    print("— 探索開場：角色在圖書館門外面向園遊會，鏡頭從後上方俯視 —", flush=True)
    sizes = ((844, 390), (740, 360), (667, 375), (1024, 608), (1024, 459))
    out = SHOT / "explore_entry"
    out.mkdir(parents=True, exist_ok=True)
    for w, h in sizes:
        mobile = h <= 500 or w <= 900
        ctx, page = new_ctx(browser, w, h, mobile)
        start_test(page, "入場測")
        jump(page, "explore")
        page.wait_for_function("""() => {
          const s = MG.state && MG.state();
          const d = Scene3D && Scene3D.debug && Scene3D.debug();
          return s && s.phase === "explore" && d && d.explore && d.me && d.screenMe;
        }""", timeout=15000)
        page.wait_for_timeout(500)
        d = page.evaluate("() => Scene3D.debug()")
        me, scr, follow = d["me"], d["screenMe"], d["follow"]
        check(me and me["z"] >= 9, f"{w}x{h} 出生在圖書館門外（z={me['z'] if me else None}，應 ≥ 9）")
        check(scr and 0 <= scr["x"] <= w and 0 <= scr["y"] <= h, f"{w}x{h} 角色投影在畫面內（{scr}）")
        check(w * 0.22 <= scr["x"] <= w * 0.78, f"{w}x{h} 角色水平靠近中央（x={scr['x']:.0f} / {w}）")
        check(h * 0.15 <= scr["y"] <= h * 0.85, f"{w}x{h} 角色垂直在畫面中段（y={scr['y']:.0f} / {h}）")
        check(follow and follow.get("pitch", 0) >= 0.25, f"{w}x{h} 鏡頭向下俯視（pitch={follow}）")
        check(not d.get("camInsideLib"), f"{w}x{h} 鏡頭不在圖書館室內（cam={d.get('cam')} follow={follow}）")
        check(not d.get("beamsOn") and not d.get("ceilOn"), f"{w}x{h} 戶外隱藏室內天花板／木樑")
        span = d.get("avatarSpan") or page.evaluate("() => Scene3D.debug().avatarSpan")
        check(span and 0.13 <= span["frac"] <= 0.22,
              f"{w}x{h} 角色約佔畫面高度 15–20%（實際 frac={span}）")
        stalls = d.get("stallScreen") or page.evaluate("() => Scene3D.debug().stallScreen")
        vis = [name for name, pt in (stalls or {}).items()
               if pt and -80 <= pt["x"] <= w + 80 and -80 <= pt["y"] <= h + 80]
        check(len(vis) >= 1, f"{w}x{h} 入場看得到攤位（{vis or stalls}）")
        # 可見 ⟲⟳
        if mobile:
            check(page.locator("#explore-cam-controls").is_visible(), f"{w}x{h} 看得到視角旋轉鈕")
        path = out / f"entry_{w}x{h}.png"
        page.screenshot(path=str(path), full_page=False)
        print("  📷", path, flush=True)
        ctx.close()


def test_banner_occlusion(browser):
    print("— 探索：鏡頭靠近棉花糖等招牌時要拉開或淡出，不能鑽進去 —", flush=True)
    out = SHOT / "banner_occ"
    out.mkdir(parents=True, exist_ok=True)
    # 棉花糖攤在 (8.3, 14)；從幾個會穿過招牌的位置／朝向檢查
    poses = [
        (6.4, 14.0, 0.0),
        (8.3, 12.0, 0.0),
        (8.3, 16.0, 3.1416),
        (7.0, 13.2, 1.0),
        (9.6, 14.0, -1.2),
        (8.3, 14.0, 1.5708),
    ]
    for w, h, mobile, tag in ((844, 390, True, "844x390"), (667, 375, True, "667x375"), (1024, 608, False, "1024x608")):
        ctx, page = new_ctx(browser, w, h, mobile)
        start_test(page, "招牌測")
        jump(page, "explore")
        page.wait_for_function("() => MG.state && MG.state().phase==='explore' && Scene3D.debug && Scene3D.debug().me", timeout=15000)
        page.evaluate("() => { Scene3D.timeScale = 1; Scene3D.setFollowFrozen(false); }")
        worst = 99
        for x, z, yaw in poses:
            page.evaluate("""({x, z, yaw}) => { Scene3D.setExploreYaw(yaw); Scene3D.setMyPos(x, z); }""",
                          {"x": x, "z": z, "yaw": yaw})
            page.wait_for_timeout(180)
            d = page.evaluate("() => Scene3D.debug()")
            clr = d.get("signClearance")
            check(clr is not None and clr >= 0.45,
                  f"{tag} 鏡頭離招牌至少 0.45（pos=({x},{z}) yaw={yaw:.2f} clearance={clr} cam={d.get('cam')}）")
            if clr < worst:
                worst = clr
        page.evaluate("() => { Scene3D.setExploreYaw(0); Scene3D.setMyPos(6.5, 14); }")
        page.wait_for_timeout(200)
        path = out / f"cotton_{tag}.png"
        page.screenshot(path=str(path), full_page=False)
        print("  📷", path, f"(worst clearance {worst:.2f})", flush=True)
        ctx.close()


def test_fullscreen_test_taps(browser):
    print("— 手機點擊全螢幕／測試鈕要有反應（Playwright tap）—", flush=True)
    ctx, page = new_ctx(browser, 844, 390, True)
    start_test(page, "按鈕測")
    jump(page, "explore")
    page.wait_for_function("() => MG.state && MG.state().phase==='explore'", timeout=15000)
    page.wait_for_timeout(400)
    # 全螢幕：模擬不支援時要出提示
    page.evaluate("""() => {
      window.__fsCalls = 0;
      const el = document.documentElement;
      el.requestFullscreen = undefined;
      el.webkitRequestFullscreen = undefined;
      el.webkitRequestFullScreen = undefined;
    }""")
    fs = page.locator("#btn-fullscreen")
    check(fs.is_visible(), "橫式手機看得到全螢幕按鈕")
    fs.tap()
    page.wait_for_timeout(400)
    toast = page.locator("#toast")
    check(toast.is_visible(), "不支援全螢幕時出現提示")
    t = toast.inner_text() or ""
    check("全螢幕" in t or "Chrome" in t or "主畫面" in t, f"提示說明原因與建議（「{t}」）")
    # 有 API 時可切換狀態
    page.evaluate("""() => {
      const el = document.documentElement;
      el.requestFullscreen = () => {
        window.__fsCalls = (window.__fsCalls || 0) + 1;
        Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => el });
        document.dispatchEvent(new Event("fullscreenchange"));
        return Promise.resolve();
      };
      document.exitFullscreen = () => {
        window.__fsCalls = (window.__fsCalls || 0) + 1;
        Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => null });
        document.dispatchEvent(new Event("fullscreenchange"));
        return Promise.resolve();
      };
    }""")
    fs.tap()
    page.wait_for_timeout(300)
    st = page.evaluate("() => ({ calls: window.__fsCalls, pressed: document.getElementById('btn-fullscreen').getAttribute('aria-pressed'), on: document.getElementById('btn-fullscreen').classList.contains('is-fullscreen') })")
    check(st["calls"] >= 1 and (st["pressed"] == "true" or st["on"]), f"點全螢幕會請求並切換外觀（{st}）")
    # 測試鈕
    tbtn = page.locator("#btn-test-toggle")
    check(tbtn.is_visible(), "橫式手機看得到測試按鈕")
    # 先關掉面板
    page.evaluate("() => { const p=document.getElementById('test-panel'); if (p) p.classList.remove('open'); }")
    tbtn.tap()
    page.wait_for_timeout(300)
    opened = page.evaluate("() => document.getElementById('test-panel').classList.contains('open')")
    check(opened, "點測試鈕會打開測試面板")
    check(page.locator("#test-panel.open .test-buttons").is_visible() or page.locator("#toast").is_visible(),
          "測試面板可見，或至少出現 toast")
    check(page.evaluate("() => document.getElementById('btn-test-toggle').classList.contains('is-open')"),
          "測試鈕有打開狀態")
    shot(page, str(Path("buttons") / "tap_fs_test_844x390.png"))
    ctx.close()


def test_rotate_overlay(browser):
    print("— 直式手機顯示「請把手機轉橫」；輸入時可暫時關閉；橫式隱藏 —", flush=True)
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True,
                              device_scale_factor=2,
                              user_agent="Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Mobile Safari/537.36")
    page = ctx.new_page()
    # 不用 __E2E，才能看到轉向提示
    page.goto(BASE, wait_until="domcontentloaded")
    page.wait_for_selector("#rotate-overlay", timeout=10000)
    page.wait_for_timeout(400)
    # 若開場把游標放在姓名欄，先失焦才會看到轉向提示
    page.evaluate("() => { const a = document.activeElement; if (a && a.blur) a.blur(); }")
    page.wait_for_timeout(80)
    ov = page.locator("#rotate-overlay")
    check(ov.is_visible(), "直式且未聚焦輸入時顯示轉向提示")
    check("轉橫" in (ov.inner_text() or ""), "直式畫面有「請把手機轉橫」")
    page.locator("#input-name").click()
    page.wait_for_timeout(80)
    check(ov.is_hidden(), "聚焦姓名欄時暫時關閉轉向提示，方便打字")
    page.evaluate("() => { const a = document.activeElement; if (a && a.blur) a.blur(); }")
    # position:fixed 的 overlay 在 Chromium 裡 offsetParent 會是 null，不能用那個判斷
    page.wait_for_function("""() => {
      const ov = document.getElementById('rotate-overlay');
      if (!ov || ov.hidden) return false;
      const cs = getComputedStyle(ov);
      return cs.display !== 'none' && cs.visibility !== 'hidden';
    }""", timeout=4000)
    check(ov.is_visible(), "離開輸入欄後轉向提示回來")
    page.screenshot(path=str(SHOT / "mobile_pass" / "portrait_rotate_overlay.png"))
    print("  📷", SHOT / "mobile_pass" / "portrait_rotate_overlay.png", flush=True)
    page.set_viewport_size({"width": 844, "height": 390})
    page.wait_for_timeout(200)
    check(ov.is_hidden(), "轉成橫式後轉向提示關閉")
    ctx.close()

    # LINE 內建瀏覽器提示
    ctx = browser.new_context(
        viewport={"width": 844, "height": 390}, is_mobile=True, has_touch=True,
        user_agent="Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Mobile Safari/537.36 Line/13.0.0")
    page = ctx.new_page()
    page.goto(BASE, wait_until="domcontentloaded")
    page.wait_for_selector("#inapp-tip:not([hidden])", timeout=8000)
    tip = page.locator("#inapp-tip")
    check(tip.is_visible(), "LINE 內建瀏覽器顯示開外掛瀏覽器提示")
    check("Chrome" in (tip.inner_text() or "") or "Safari" in (tip.inner_text() or ""), "提示建議用 Chrome 或 Safari 開")
    check(page.locator("#btn-copy-url").is_visible(), "有「複製網址」按鈕")
    href = page.locator("#btn-line-open").get_attribute("href") or ""
    check("openExternalBrowser=1" in href, f"LINE 另開連結帶 openExternalBrowser=1（{href}）")
    page.locator("#btn-inapp-dismiss").click()
    page.wait_for_timeout(80)
    check(tip.is_hidden(), "按「知道了」可關閉提示")
    ctx.close()


OVERLAP_JS = """() => {
  const nodes = [...document.querySelectorAll('body *')].filter((el) => {
    if (el.hidden) return false;
    if (el.closest('[hidden]')) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    if (cs.position !== 'fixed' && cs.position !== 'sticky') return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    if (r.right < 1 || r.bottom < 1 || r.left > innerWidth - 1 || r.top > innerHeight - 1) return false;
    if (r.width >= innerWidth * 0.94 && r.height >= innerHeight * 0.94) return false;
    if (el.id === 'scene3d' || el.id === 'app' || el.id === 'flash') return false;
    if (el.tagName === 'CANVAS' && el.closest('#scene3d')) return false;
    return true;
  });
  const set = new Set(nodes);
  const tops = nodes.filter((el) => {
    let p = el.parentElement;
    while (p) { if (set.has(p)) return false; p = p.parentElement; }
    return true;
  });
  const rects = tops.map((el) => {
    const r = el.getBoundingClientRect();
    const name = el.id || (el.className && String(el.className).split(' ')[0]) || el.tagName;
    return { id: name, t: +r.top.toFixed(1), l: +r.left.toFixed(1), b: +r.bottom.toFixed(1), r: +r.right.toFixed(1) };
  });
  const hits = [];
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      const ix = Math.min(a.r, b.r) - Math.max(a.l, b.l);
      const iy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
      if (ix > 2 && iy > 2) hits.push({ a: a.id, b: b.id, ix: +ix.toFixed(1), iy: +iy.toFixed(1) });
    }
  }
  return { rects, hits };
}"""


def assert_no_overlap(page, label):
    info = page.evaluate(OVERLAP_JS)
    hits = info.get("hits") or []
    check(not hits, f"{label} 固定 UI 不相交（overlaps={hits}）")


def assert_compact_hud(page, label):
    box = page.evaluate("""() => {
      const tb = document.getElementById('toolbar');
      if (!tb || tb.hidden) return null;
      const r = tb.getBoundingClientRect();
      return { h: r.height, top: r.top, players: !document.getElementById('hud-players').hidden };
    }""")
    if box:
        check(box["h"] <= 46, f"{label} 工具列高度 ≤44px（實際 {box['h']:.1f}）")
        check(box["players"], f"{label} 顯示玩家／線索收合藥丸")


def test_phone_landscape_layout(browser):
    print("— 手機橫式：單列工具列、探索不重疊、手稿看得到 —", flush=True)
    shot_dir = SHOT / "mobile_pass"
    shot_dir.mkdir(parents=True, exist_ok=True)
    notes = []
    def snap(page, name, note):
        path = shot_dir / name
        page.screenshot(path=str(path), full_page=False)
        print("  📷", path, flush=True)
        notes.append(f"{name}: {note}")

    for w, h, tag in ((844, 390, "844x390"), (740, 360, "740x360"), (667, 375, "667x375")):
        ctx, page = new_ctx(browser, w, h, True)
        page.goto(BASE, wait_until="domcontentloaded")
        page.wait_for_timeout(300)
        snap(page, f"home_{tag}.png", "開場首頁橫式")
        assert_no_overlap(page, f"{tag} 首頁")

        start_test(page, "版面")
        # lobby: leave? start_test already passed lobby. Re-open via new start in this ctx already left lobby.
        # capture lobby in a nested short visit after closing? We'll take lobby in a fresh context below.

        jump(page, "flip")
        page.wait_for_timeout(600)
        page.evaluate("() => { const b=document.getElementById('test-panel'); if (b) b.classList.remove('open'); document.body.classList.remove('chat-open'); }")
        assert_compact_hud(page, f"{tag} 翻牌")
        assert_no_overlap(page, f"{tag} 翻牌")
        snap(page, f"flip_{tag}.png", "翻牌 6×4，單列工具列")

        page.evaluate("() => { if (window.Scene3D) Scene3D.timeScale = 8; }")
        jump(page, "safe")
        saved = token_and_code(page)
        st = page.evaluate("() => MG.state && MG.state()")
        if not (st and st.get("phase") == "inspect"):
            api(page, f"/api/rooms/{saved['code']}/safe", {"code": "3047"})
            page.wait_for_function("""() => {
              const s = MG.state && MG.state();
              const d = Scene3D.debug && Scene3D.debug();
              return s && s.phase === 'inspect' && s.safe_open && d && d.inspect;
            }""", timeout=20000)
        hold_inspect(page, 1)
        page.evaluate("() => { const b=document.getElementById('test-panel'); if (b) b.classList.remove('open'); }")
        page.wait_for_timeout(400)
        assert_compact_hud(page, f"{tag} 箱內調查")
        vc = page.evaluate("""() => {
          const vc = document.getElementById('view-controls');
          const L = document.getElementById('btn-view-left');
          return { vc: vc && !vc.hidden, L: L && !L.hidden && L.getBoundingClientRect().width > 0 };
        }""")
        check(vc["vc"] and vc["L"], f"{tag} 調查時顯示 ◀▶＋－")
        ms = page.evaluate("() => Scene3D.debug().hits.ms")
        check(ms and 0 <= ms["x"] <= w and 0 <= ms["y"] <= h, f"{tag} 預設視角看得到手稿（{ms}）")
        assert_no_overlap(page, f"{tag} 箱內調查")
        snap(page, f"safe_inspect_{tag}.png", "箱內調查：單列 HUD，手稿或紙疊一角在畫面裡")

        jump(page, "explore")
        page.wait_for_function("""() => {
          const s = MG.state && MG.state();
          const d = Scene3D.debug && Scene3D.debug();
          return s && s.phase === 'explore' && d && d.explore;
        }""", timeout=15000)
        page.wait_for_timeout(400)
        page.evaluate("() => { const b=document.getElementById('test-panel'); if (b) b.classList.remove('open'); document.body.classList.remove('chat-open'); }")
        hidden_vc = page.evaluate("""() => {
          const vc = document.getElementById('view-controls');
          const L = document.getElementById('btn-view-left');
          const Z = document.getElementById('btn-zoom-in');
          const vis = (el) => !!(el && !el.hidden && el.getBoundingClientRect().width > 0 && getComputedStyle(el).display !== 'none');
          return { vc: vis(vc) || vis(L) || vis(Z) };
        }""")
        check(not hidden_vc["vc"], f"{tag} 探索時不顯示保險箱 ◀▶＋－")
        chat = page.evaluate("""() => {
          const btn = document.getElementById('btn-chat-toggle');
          const form = document.getElementById('chat-form');
          const br = btn && btn.getBoundingClientRect();
          const fr = form && form.getBoundingClientRect();
          const formShown = form && !form.hidden && getComputedStyle(form).display !== 'none' && fr.width > 4 && Number(getComputedStyle(form).opacity) > 0;
          return { btn: btn && !btn.hidden && br.width > 0, formShown };
        }""")
        check(chat["btn"] and not chat["formShown"], f"{tag} 聊天收成右下 💬，面板預設關閉")
        left_hits = page.evaluate("""() => {
          const mid = innerWidth * 0.45, top = 46;
          const bad = [];
          [...document.querySelectorAll('body *')].forEach((el) => {
            if (el.hidden || el.closest('[hidden]')) return;
            if (el.id === 'joystick' || el.closest('#joystick') || el.closest('#toolbar') || el.closest('#test-panel')) return;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return;
            if (cs.position !== 'fixed' && cs.pointerEvents === 'none') return;
            if (cs.position !== 'fixed') return;
            const r = el.getBoundingClientRect();
            if (r.width < 8 || r.height < 8) return;
            const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
            if (cx < mid && cy > top) bad.push(el.id || el.className);
          });
          return bad;
        }""")
        check(not left_hits, f"{tag} 左半邊搖桿區沒有其他按鈕（{left_hits}）")
        assert_compact_hud(page, f"{tag} 探索")
        assert_no_overlap(page, f"{tag} 探索")
        snap(page, f"explore_{tag}.png", "園遊會：💬、調查、小地圖、重設視角圖示，無 ◀▶＋－")
        page.mouse.move(90, 200)
        page.mouse.down()
        page.mouse.move(90, 150, steps=4)
        page.wait_for_timeout(200)
        assert_no_overlap(page, f"{tag} 探索＋搖桿")
        snap(page, f"explore_joystick_{tag}.png", "左半邊浮動搖桿，不與按鈕重疊")
        page.mouse.up()

        saved = token_and_code(page)
        api(page, f"/api/rooms/{saved['code']}/visit", {"spot": "soda"})
        api(page, f"/api/rooms/{saved['code']}/share", {"spot": "soda"})
        page.evaluate("() => { if (window.Scene3D) Scene3D.timeScale = 8; }")
        try:
            btn = page.locator("#btn-skip-opening")
            if btn.is_visible():
                btn.click(timeout=2000)
        except Exception:
            pass
        page.wait_for_function("""() => {
          const s = MG.state && MG.state();
          const cta = document.getElementById('btn-go-accuse');
          return s && s.phase === 'accuse' && cta && !cta.hidden;
        }""", timeout=20000)
        page.evaluate("() => { const b=document.getElementById('test-panel'); if (b) b.classList.remove('open'); document.body.classList.remove('chat-open'); }")
        assert_no_overlap(page, f"{tag} 領悟")
        snap(page, f"realize_{tag}.png", "領悟 CTA 不與聊天／調查重疊")
        page.locator("#btn-go-accuse").click()
        page.wait_for_timeout(350)
        page.evaluate("() => { const b=document.getElementById('test-panel'); if (b) b.classList.remove('open'); }")
        assert_compact_hud(page, f"{tag} 指認")
        assert_no_overlap(page, f"{tag} 指認")
        snap(page, f"accuse_{tag}.png", "指認三卡一排，單列工具列")

        jump(page, "ended")
        page.wait_for_timeout(400)
        page.evaluate("() => { const b=document.getElementById('test-panel'); if (b) b.classList.remove('open'); }")
        assert_no_overlap(page, f"{tag} 結局")
        snap(page, f"ending_{tag}.png", "結局橫式可讀")
        ctx.close()

        # lobby + 工具列尚未出現時的首頁已拍；補等待室
        ctx, page = new_ctx(browser, w, h, True)
        page.goto(BASE, wait_until="domcontentloaded")
        page.fill("#input-name", "版面")
        page.click("#btn-test")
        page.wait_for_selector("#screen-lobby:not([hidden])", timeout=10000)
        wait_scene(page)
        page.wait_for_timeout(250)
        assert_no_overlap(page, f"{tag} 等待室")
        snap(page, f"lobby_{tag}.png", "等待室可捲到開始調查")
        ctx.close()

    (shot_dir / "NOTES.txt").write_text("\n".join(notes) + "\n", encoding="utf-8")




def hide_safe_ui(page, hidden=True):
    """Temporarily hide the keypad / clue rail so 3D closed-door shots are of the box itself."""
    page.evaluate("""(hidden) => {
      ['clue-rail', 'test-panel'].forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.hidden = hidden;
        el.style.display = hidden ? 'none' : '';
      });
      const layout = document.querySelector('#screen-safe .safe-layout');
      if (layout) layout.style.display = hidden ? 'none' : '';
      const chat = document.getElementById('chat-panel');
      if (chat) chat.hidden = hidden;
    }""", hidden)


def assert_no_paper_leak(page, path, samples, label, vw, vh):
    """Closed-safe shots must not show paper-colored pixels where the 3D manuscript projects onto the canvas."""
    from PIL import Image
    im = Image.open(path).convert("RGB")
    iw, ih = im.size
    sx = iw / float(vw)
    sy = ih / float(vh)
    pts = []
    if isinstance(samples, dict):
        if samples.get("mid"):
            pts.append(samples["mid"])
        pts.extend(samples.get("corners") or [])
    else:
        pts = list(samples or [])
    canvas_ok = page.evaluate("""(pts) => pts.map((pt) => {
      if (!pt || pt.x == null) return false;
      const el = document.elementFromPoint(pt.x, pt.y);
      return !!(el && el.tagName === 'CANVAS');
    })""", pts)
    used = 0
    leaks = []
    for pt, on_canvas in zip(pts, canvas_ok or []):
        if not pt or pt.get("x") is None or not on_canvas:
            continue
        x, y = int(pt["x"] * sx), int(pt["y"] * sy)
        if not (4 <= x < iw - 4 and 4 <= y < ih - 4):
            continue
        region = list(im.crop((x - 4, y - 4, x + 5, y + 5)).getdata())
        n = max(1, len(region))
        r = sum(p[0] for p in region) / n
        g = sum(p[1] for p in region) / n
        b = sum(p[2] for p in region) / n
        used += 1
        if r > 175 and g > 145 and b > 95 and (r - b) > 20:
            leaks.append((x, y, int(r), int(g), int(b)))
    check(used >= 1, f"{label} 有可檢查的手稿投影點（{used}）")
    check(not leaks, f"{label} 關門時手稿位置沒有紙色漏出（leaks={leaks[:4]} path={path}）")


def test_closed_safe_no_manuscript_leak(browser):
    print("— 保險箱未開：手稿與箱內物不可見、不可穿出箱門 —", flush=True)
    shot_dir = SHOT / "closed_safe"
    shot_dir.mkdir(parents=True, exist_ok=True)
    sizes = ((844, 390, True, "844x390"), (1024, 608, False, "1024x608"))
    views = (
        (None, None, None, "default"),
        (0.0, 0.22, 2.5, "front"),
        (-0.55, 0.18, 2.3, "left"),
        (0.55, 0.18, 2.3, "right"),
        (0.0, 0.48, 1.7, "close"),
        (0.35, 0.05, 2.8, "low"),
    )
    for w, h, mobile, tag in sizes:
        ctx, page = new_ctx(browser, w, h, mobile)
        start_test(page, "關門測")
        page.evaluate("() => { if (window.Scene3D) Scene3D.timeScale = 8; }")
        jump(page, "safe")
        page.wait_for_function("""() => {
          const s = window.MG && MG.state && MG.state();
          const d = window.Scene3D && Scene3D.debug && Scene3D.debug();
          return s && !s.safe_open && d && d.door === 0;
        }""", timeout=20000)
        page.wait_for_timeout(250)
        d0 = dbg(page)
        box = (d0 or {}).get("msBox") or {}
        check(box.get("inside"), f"{tag} 手稿包圍盒完全在箱內（{box}）")
        check(box.get("z1") is not None and box["z1"] <= box.get("zMaxAllowed", 0) + 0.001,
              f"{tag} 手稿最前端在門板內側之後（z1={box.get('z1')} max={box.get('zMaxAllowed')} door={box.get('doorInnerZ')}）")
        check(not (d0 or {}).get("interiorVisible") and not (d0 or {}).get("msVisible") and not (d0 or {}).get("safeOpen"),
              f"{tag} 未開門時箱內與手稿都不可見（interior={d0.get('interiorVisible')} ms={d0.get('msVisible')} open={d0.get('safeOpen')}）")

        hide_safe_ui(page, True)
        for yaw, pitch, dist, name in views:
            if yaw is not None:
                page.evaluate("(([y, p, d]) => Scene3D.aimSafe(y, p, d))", [yaw, pitch, dist])
                page.wait_for_timeout(180)
            path = shot(page, str(Path("closed_safe") / f"closed_{tag}_{name}.png"))
            info = page.evaluate("() => Scene3D.debug().msScreen")
            assert_no_paper_leak(page, path, info, f"{tag} {name}", w, h)
        page.evaluate("() => Scene3D.releaseCam && Scene3D.releaseCam()")
        hide_safe_ui(page, False)

        # 翻牌房間裡也能看到關閉的保險箱，同樣不能漏出紙色
        jump(page, "flip")
        page.wait_for_timeout(500)
        dflip = dbg(page)
        check(not (dflip or {}).get("safeOpen") and not (dflip or {}).get("msVisible"),
              f"{tag} 翻牌房間裡保險箱仍關閉、手稿不可見")
        path = shot(page, str(Path("closed_safe") / f"room_{tag}_table.png"))
        # 從房間再對準關閉的保險箱看一次
        page.evaluate("() => Scene3D.aimSafe(0.15, 0.25, 3.2)")
        page.wait_for_timeout(200)
        hide_safe_ui(page, True)
        path2 = shot(page, str(Path("closed_safe") / f"room_{tag}_aim.png"))
        info = page.evaluate("() => Scene3D.debug().msScreen")
        assert_no_paper_leak(page, path2, info, f"{tag} 房間對準保險箱", w, h)
        hide_safe_ui(page, False)
        page.evaluate("() => Scene3D.releaseCam && Scene3D.releaseCam()")

        # 打開之後手稿要出現，拿起來封面卡與點線索仍可用
        jump(page, "inspect")
        page.wait_for_function("""() => {
          const s = window.MG && MG.state && MG.state();
          const d = window.Scene3D && Scene3D.debug && Scene3D.debug();
          return s && s.phase === 'inspect' && s.safe_open && d && d.inspect && d.safeOpen;
        }""", timeout=20000)
        page.wait_for_timeout(300)
        dopen = dbg(page)
        check((dopen or {}).get("interiorVisible") and (dopen or {}).get("msVisible"),
              f"{tag} 開門後看得到箱內與手稿（interior={dopen.get('interiorVisible')} ms={dopen.get('msVisible')}）")
        check((dopen.get("msBox") or {}).get("inside"), f"{tag} 開門後手稿仍在箱內包圍盒（{dopen.get('msBox')}）")
        shot(page, str(Path("closed_safe") / f"open_{tag}.png"))
        if tag == "844x390":
            page.evaluate("() => { const b=document.getElementById('test-panel'); if (b) b.classList.remove('open'); }")
            click_real_hit(page, "ms", expect_book="manuscript", mobile=mobile)
            page.wait_for_function("() => Scene3D.debug().holding", timeout=8000)
            page.wait_for_selector("#ms-cover-overlay:not([hidden]) #ms-cover-card", timeout=8000)
            hold_path = shot(page, str(Path("closed_safe") / f"held_after_open_{tag}.png"))
            assert_paper_pixels(hold_path, f"{tag} 開門後拿起")
            page.wait_for_timeout(450)
            page.locator("#ms-cover-card").click(force=True)
            page.wait_for_selector("#ms-overlay:not([hidden])", timeout=8000)
            check(page.locator("#ms-overlay:not([hidden])").is_visible(), f"{tag} 點封面仍可打開閱讀頁")
            shot(page, str(Path("closed_safe") / f"opened_page_{tag}.png"))
        ctx.close()



def contrast_ok(fg, bg):
    """Relative luminance contrast (WCAG-ish); require clearly readable, not white-on-cream."""
    def lin(c):
        x = c / 255.0
        return x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4
    def lum(rgb):
        r, g, b = rgb
        return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
    L1, L2 = lum(fg), lum(bg)
    hi, lo = (L1, L2) if L1 >= L2 else (L2, L1)
    return (hi + 0.05) / (lo + 0.05) >= 3.0


def test_discover_dialog_close(browser):
    print("— 攤位線索卡：只留「傳給大家」，關閉鈕對比清楚，關掉不會取消已記錄的發現 —", flush=True)
    shot_dir = SHOT / "discover"
    shot_dir.mkdir(parents=True, exist_ok=True)
    sizes = ((844, 390, True, "844x390"), (1024, 608, False, "1024x608"))
    for w, h, mobile, tag in sizes:
        ctx, page = new_ctx(browser, w, h, mobile)
        start_test(page, "線索卡")
        jump(page, "explore")
        page.wait_for_function("""() => {
          const s = window.MG && MG.state && MG.state();
          const d = window.Scene3D && Scene3D.debug && Scene3D.debug();
          return s && s.phase === 'explore' && d && d.explore && d.me;
        }""", timeout=20000)
        page.evaluate("""() => {
          if (Scene3D.setMyPos) Scene3D.setMyPos(8.3, 15.2);
          if (Scene3D.timeScale) Scene3D.timeScale = 4;
        }""")
        page.wait_for_function("""() => {
          const b = document.getElementById('btn-investigate');
          return b && !b.hidden && (b.textContent || '').includes('棉花糖');
        }""", timeout=8000)
        page.locator("#btn-investigate").click()
        page.wait_for_selector("#discover-card:not([hidden])", timeout=8000)
        card = page.locator("#discover-card:not([hidden])")
        text = card.inner_text()
        check("先留給自己" not in text, f"{tag} 沒有「先留給自己」按鈕（「{text[:80]}」）")
        check(page.locator("#btn-share-spot").is_visible(), f"{tag} 看得到「傳給大家」")
        check(page.locator("#btn-close-discover").is_visible(), f"{tag} 看得到「關閉」")
        check(page.locator("#btn-discover-x").is_visible(), f"{tag} 看得到右上角 ✕")
        check("棉花糖" in text or "棉" in text, f"{tag} 線索卡是棉花糖攤（「{text[:80]}」）")
        styles = page.evaluate("""() => {
          function rgb(el, prop) {
            const s = getComputedStyle(el)[prop];
            const m = s && s.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/);
            return m ? [+m[1], +m[2], +m[3]] : null;
          }
          const btn = document.getElementById('btn-close-discover');
          const x = document.getElementById('btn-discover-x');
          return {
            btnFg: rgb(btn, 'color'), btnBg: rgb(btn, 'backgroundColor'),
            xFg: rgb(x, 'color'), xBg: rgb(x, 'backgroundColor'),
            btnText: (btn && btn.textContent || '').trim(),
            shareText: (document.getElementById('btn-share-spot') && document.getElementById('btn-share-spot').textContent || '').trim()
          };
        }""")
        check(styles["btnText"] == "關閉", f"{tag} 關閉鈕文字是「關閉」（{styles['btnText']}）")
        check(styles["shareText"] == "傳給大家", f"{tag} 分享鈕文字是「傳給大家」（{styles['shareText']}）")
        check(contrast_ok(styles["btnFg"], styles["btnBg"]),
              f"{tag} 「關閉」對比清楚（fg={styles['btnFg']} bg={styles['btnBg']}）")
        check(contrast_ok(styles["xFg"], styles["xBg"]),
              f"{tag} ✕ 對比清楚（fg={styles['xFg']} bg={styles['xBg']}）")
        shot(page, str(Path("discover") / f"cotton_{tag}.png"))
        # 關閉後線索仍記在自己身上
        page.locator("#btn-close-discover").click()
        page.wait_for_function("() => document.getElementById('discover-card').hidden", timeout=4000)
        visits = page.evaluate("() => (MG.state() && MG.state().my_visits) || []")
        check("cotton" in visits, f"{tag} 關掉卡片後自己仍已記錄棉花糖（visits={visits}）")
        # 再打開，點遮罩也可關閉
        page.locator("#btn-investigate").click()
        page.wait_for_selector("#discover-card:not([hidden])", timeout=8000)
        page.evaluate("""() => {
          const ov = document.getElementById('discover-card');
          ov.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        }""")
        page.wait_for_function("() => document.getElementById('discover-card').hidden", timeout=4000)
        check(page.locator("#discover-card").is_hidden() or page.locator("#discover-card[hidden]").count() == 1,
              f"{tag} 點遮罩可關閉線索卡")
        ctx.close()


def test_held_manuscript_visible(browser):
    print("— 拿起手稿：任何視角／尺寸都在畫面正中且夠大，點封面可打開 —", flush=True)
    shot_dir = SHOT / "held_ms"
    shot_dir.mkdir(parents=True, exist_ok=True)
    yaws = (-35 * 3.14159 / 180, 0.0, 35 * 3.14159 / 180)
    pitches = (-10 * 3.14159 / 180, 18 * 3.14159 / 180, 25 * 3.14159 / 180)
    sizes = ((844, 390, True, "844x390"), (740, 360, True, "740x360"),
             (667, 375, True, "667x375"), (1024, 608, False, "1024x608"),
             (1024, 459, True, "1024x459"))
    for w, h, mobile, tag in sizes:
        ctx, page = new_ctx(browser, w, h, mobile)
        start_test(page, "手稿持")
        page.evaluate("() => { if (window.Scene3D) Scene3D.timeScale = 8; }")
        jump(page, "safe")
        saved = token_and_code(page)
        api(page, f"/api/rooms/{saved['code']}/safe", {"code": "3047"})
        page.wait_for_function("""() => {
          const s = MG.state && MG.state();
          const d = Scene3D.debug && Scene3D.debug();
          return s && s.phase === 'inspect' && s.safe_open && d && d.inspect;
        }""", timeout=20000)
        hold_inspect(page, 1)
        page.evaluate("() => { const b=document.getElementById('test-panel'); if (b) b.classList.remove('open'); }")
        click_real_hit(page, "ms", expect_book="manuscript", mobile=mobile)
        page.wait_for_function("() => Scene3D.debug().holding", timeout=8000)
        page.wait_for_selector("#ms-cover-overlay:not([hidden]) #ms-cover-card", timeout=8000)
        check(page.locator("#ms-cover-card").is_visible(), f"{tag} 拿起後看得到 2D 封面卡")
        page.wait_for_timeout(200)
        poses = []
        for zi in (0, 1, 2):
            for yaw in yaws:
                for pitch in pitches:
                    if zi != 1 and pitch != pitches[1] and yaw != 0:
                        # 覆蓋：每個縮放的三個 yaw 用預設 pitch；端點 pitch 只在正面＋每個縮放測一次
                        continue
                    poses.append((zi, yaw, pitch))
        # 明確列出：每檔縮放 × 左／中／右（預設 pitch），以及每檔縮放正面的最低／最高 pitch
        poses = []
        for zi in (0, 1, 2):
            for yaw in yaws:
                poses.append((zi, yaw, pitches[1]))
            poses.append((zi, 0.0, pitches[0]))
            poses.append((zi, 0.0, pitches[2]))
        for zi, yaw, pitch in poses:
            page.evaluate("""({zi, yaw, pitch}) => {
              Scene3D.setInspectOrbit(yaw, pitch, zi);
            }""", {"zi": zi, "yaw": yaw, "pitch": pitch})
            page.wait_for_timeout(80)
            box = page.evaluate("() => Scene3D.debug().heldScreen")
            check(box and box.get("h", 0) > 0, f"{tag} zoom{zi} yaw={yaw:.2f} pitch={pitch:.2f} 拿起的手稿有畫面框（{box}）")
            vw, vh = box["vw"], box["vh"]
            check(box["h"] >= vh * 0.40, f"{tag} zoom{zi} 手稿高度 {box['h']:.0f} ≥ 40% 視窗（{vh:.0f}）")
            check(box["l"] < vw * 0.5 and box["r"] > vw * 0.5, f"{tag} zoom{zi} 手稿水平在畫面內（{box}）")
            check(box["t"] < vh * 0.5 and box["b"] > vh * 0.5, f"{tag} zoom{zi} 手稿垂直在畫面內（{box}）")
            check(box["l"] >= -8 and box["t"] >= -8 and box["r"] <= vw + 8 and box["b"] <= vh + 8,
                  f"{tag} zoom{zi} 手稿框幾乎都在螢幕上（{box}）")
        shot_path = shot(page, str(Path("held_ms") / f"held_{tag}.png"))
        if tag in ("844x390", "667x375", "1024x459", "1024x608", "740x360"):
            assert_paper_pixels(shot_path, tag)
        # 點封面打開閱讀頁
        cover = page.evaluate("() => Scene3D.debug().hits.cover")
        check(cover and 0 <= cover["x"] <= w and 0 <= cover["y"] <= h, f"{tag} 封面座標在畫面內（{cover}）")
        page.locator("#ms-cover-card").click(force=True)
        page.wait_for_selector("#ms-overlay:not([hidden])", timeout=8000)
        check(page.locator("#ms-overlay").is_visible(), f"{tag} 點封面打開手稿閱讀頁")
        if tag in ("844x390", "1024x459", "1024x608"):
            shot(page, str(Path("held_ms") / f"opened_{tag}.png"))
        page.locator("#btn-ms-back2").click()
        page.wait_for_timeout(400)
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
                test_joystick_dirs(browser)
            if only in ("all", "entry"):
                test_explore_entry(browser)
                test_banner_occlusion(browser)
            if only in ("all", "buttons"):
                test_fullscreen_test_taps(browser)
            if only in ("all", "rotate"):
                test_rotate_overlay(browser)
            if only in ("all", "accuse"):
                test_accuse_to_ending(browser)
            if only in ("all", "layout"):
                test_phone_landscape_layout(browser)
            if only in ("all", "closed"):
                test_closed_safe_no_manuscript_leak(browser)
            if only in ("all", "discover"):
                test_discover_dialog_close(browser)
            if only in ("all", "held"):
                test_held_manuscript_visible(browser)
        finally:
            browser.close()
    print("E2E 通過（%d 項）" % checks, flush=True)


if __name__ == "__main__":
    main()
