# test_api.py —— 用 3 個「假手機」對正在執行的伺服器完整玩一遍
# 用法：先用很短的翻牌等待時間啟動伺服器，再執行測試：
#   Windows： set MIDNIGHT_REVEAL_SECONDS=0.3 && python app.py     （另一個視窗）python test_api.py
# 也可以指定網址：python test_api.py http://127.0.0.1:5000
import json
import random
import sys
import time
import urllib.error
import urllib.request

import clues as data

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5000"
checks = 0
all_responses = []          # 所有「狀態」回應的原始文字，用來檢查有沒有洩漏
tokens_seen = set()


def check(cond, msg):
    global checks
    checks += 1
    assert cond, "失敗：" + msg
    print("  ✔", msg)


class Client:
    """一支假手機：自己的名字和玩家密鑰。"""

    def __init__(self, name):
        self.name = name
        self.token = None
        self.code = None

    def call(self, path, body=None, expect=200, use_token=True, token=None):
        headers = {"Content-Type": "application/json"}
        t = token if token is not None else (self.token if use_token else None)
        if t:
            headers["X-Player-Token"] = t
        req = urllib.request.Request(BASE + path, method="POST" if body is not None else "GET",
                                     data=json.dumps(body).encode() if body is not None else None,
                                     headers=headers)
        try:
            with urllib.request.urlopen(req) as r:
                status, raw = r.status, r.read().decode()
        except urllib.error.HTTPError as e:
            status, raw = e.code, e.read().decode()
        assert status == expect, f"{self.name} {path} 預期 {expect} 但得到 {status}：{raw}"
        out = json.loads(raw)
        if isinstance(out, dict) and "state" in out:     # 只檢查「狀態」那一段（建立/加入房間時回傳自己的密鑰是正常的）
            all_responses.append((self.name, json.dumps(out["state"], ensure_ascii=False)))
        return out

    def state(self):
        return self.call(f"/api/rooms/{self.code}/state")["state"]

    def room(self, tail, body=None, **kw):
        return self.call(f"/api/rooms/{self.code}/{tail}", body, **kw)


text_to_clue = {}
full_sentences = {}
for c in data.CLUES:
    text_to_clue[c["a"]] = c["id"]
    text_to_clue[c["b"]] = c["id"]
    full_sentences[c["id"]] = c["a"] + c["b"]
N = len(data.CLUES) * 2

print("== 建立與加入房間 ==")
cfg = Client("config").call("/api/config")
check(cfg["min_players"] == 3 and cfg["max_players"] == 5, "人數限制 3～5")
check(Client("x").call("/api/rooms", {"name": ""}, expect=400)["error"], "建立房間要有名字")
check(Client("x").call("/api/rooms", {"name": "這個名字真的超過十個字了"}, expect=400)["error"], "名字太長被拒絕")

A, B, C = Client("小希"), Client("苡蓁"), Client("佳凌")
made = A.call("/api/rooms", {"name": A.name})
A.token, A.code = made["token"], made["code"]
code = A.code
check(len(code) == 4 and code.isalnum() and code == code.upper(), f"邀請碼是 4 碼英數字（{code}）")
check(made["state"]["me"]["is_host"] and made["state"]["phase"] == "lobby", "建立者是房主，進入等待室")

Client("x").call("/api/rooms/ZZZZ/join", {"name": "路人"}, expect=404)
check(True, "邀請碼錯誤 → 找不到房間")
jb = B.call(f"/api/rooms/{code.lower()}/join", {"name": B.name})      # 小寫也可以
B.token, B.code = jb["token"], code
B.call(f"/api/rooms/{code}/join", {"name": B.name}, expect=400)
check(True, "名字重複被拒絕")
check(len(A.state()["players"]) == 2, "房主看得到新加入的玩家")
A.room("start", {}, expect=400)
check(True, "只有 2 人不能開始")
jc = C.call(f"/api/rooms/{code}/join", {"name": C.name})
C.token, C.code = jc["token"], code
B.room("start", {}, expect=403)
check(True, "非房主不能按開始")
check(A.state()["can_start"] and [p["name"] for p in A.state()["players"]] == ["小希", "苡蓁", "佳凌"], "3 人到齊，名單順序正確")
for cl in (A, B, C):
    tokens_seen.add(cl.token)

print("== 房間人數上限 ==")
big = Client("房主2")
m2 = big.call("/api/rooms", {"name": "房主2"})
big.token, big.code = m2["token"], m2["code"]
for n in ["a", "b", "c", "d"]:
    Client(n).call(f"/api/rooms/{big.code}/join", {"name": n})
Client("f").call(f"/api/rooms/{big.code}/join", {"name": "f"}, expect=400)
check(True, "第 6 位被拒絕（上限 5）")
leaver = Client("leaver")
lj = leaver.call(f"/api/rooms/{big.code}/state", expect=403)
check(True, "沒有密鑰讀不到房間狀態")

print("== 開始遊戲 ==")
st = A.room("start", {})["state"]
check(st["phase"] == "flip" and len(st["cards"]) == N, f"開始後進入翻牌階段，{N} 張牌")
check(st["me"]["is_current"] and not B.state()["me"]["is_current"] and not C.state()["me"]["is_current"],
      "只有第一位玩家是『輪到你』")
check(all("text" not in c and c["matched_by"] is None for c in st["cards"]), "還沒翻牌時狀態沒有卡面文字")
D = Client("late")
D.call(f"/api/rooms/{code}/join", {"name": "late"}, expect=400)
check(True, "遊戲開始後不能再加入")

print("== 輪流翻牌（3 台手機同步） ==")
clients = {c.name: c for c in (A, B, C)}
order = [A, B, C]
B.room("flip", {"index": 0}, expect=403)
check(True, "沒輪到的人翻牌 → 403")
A.room("flip", {"index": 999}, expect=400)
A.room("flip", {"index": 0}, expect=403, token="not-a-real-token")
check(True, "亂填密鑰不能翻牌")

known = {}                  # 還沒配對、而且看過的牌：編號 → 線索編號
face_text = {}              # 編號 → 牌面文字
matched_pairs_by = {n: set() for n in clients}
expected_frags = {n: {} for n in clients}   # 玩家 → {牌編號: 文字}
turn = 0
mismatches = matches = 0
checked_peek = checked_pending = False
guard = 0
unlocked_msg_seen = False
while not A.state()["safe_unlocked"] and guard < 300:
    guard += 1
    cur = order[turn % 3]
    s = cur.state()
    assert s["me"]["is_current"], "輪到的人應該看到『輪到你』"
    assert s["current_name"] == cur.name
    unmatched = [c["index"] for c in s["cards"] if c["matched_by"] is None]
    by = {}
    for i, cid in known.items():
        by.setdefault(cid, []).append(i)
    pair = next((v for v in by.values() if len(v) == 2), None)
    if pair:
        a, b = pair
    else:
        unseen = [i for i in unmatched if i not in known]
        a = random.choice(unseen)
        b = None
    s1 = cur.room("flip", {"index": a})["state"]
    known[a] = text_to_clue[s1["cards"][a]["text"]]
    face_text[a] = s1["cards"][a]["text"]
    if not checked_peek:
        other = [x for x in (A, B, C) if x is not cur][0]
        seen_text = other.state()["cards"][a].get("text")
        check(seen_text == s1["cards"][a]["text"], "別人的手機看得到你翻開的第一張牌")
        checked_peek = True
    if b is None:
        partner = [i for i, cid in known.items() if i != a and cid == known[a]]
        b = partner[0] if partner else random.choice([i for i in unmatched if i not in known and i != a] or [i for i in unmatched if i != a])
    s2 = cur.room("flip", {"index": b})["state"]
    known[b] = text_to_clue[s2["cards"][b]["text"]]
    face_text[b] = s2["cards"][b]["text"]
    check(s2["pending"] and s2["cards"][a].get("text") and s2["cards"][b].get("text"), "第二張翻開後兩張牌文字都看得到") if not checked_pending else None
    if not checked_pending:
        other = [x for x in (A, B, C) if x is not cur][0]
        os_ = other.state()
        check(os_["cards"][a].get("text") and os_["cards"][b].get("text"), "別人的手機也看得到兩張牌的文字")
        cur.room("flip", {"index": [i for i in unmatched if i not in (a, b)][0]}, expect=409)
        check(True, "牌還在翻開時不能再翻（409）")
        nxt = order[(turn + 1) % 3]
        nxt.room("flip", {"index": 0}, expect=403)
        checked_pending = True
    # 等伺服器結算
    for _ in range(60):
        time.sleep(0.1)
        if not A.state()["pending"]:
            break
    states = [c.state() for c in (A, B, C)]
    assert not states[0]["pending"], "翻牌結算超時"
    ref = [c["matched_by"] for c in states[0]["cards"]]
    assert all([c["matched_by"] for c in s_["cards"]] == ref for s_ in states), "三台手機棋盤不同步"
    assert all([p["clue_count"] for p in s_["players"]] == [p["clue_count"] for p in states[0]["players"]] for s_ in states), "線索數不同步"
    assert all(s_["cards"][a].get("text") is None and s_["cards"][b].get("text") is None for s_ in states), "結算後牌還露出文字"
    res = states[0]["last_result"]
    if known[a] == known[b]:
        matches += 1
        assert res["type"] == "match" and res["player"] == cur.name
        matched_pairs_by[cur.name].add(known[a])
        known.pop(a); known.pop(b)
        for fr in expected_frags.values():
            fr.pop(a, None)
            fr.pop(b, None)
    else:
        mismatches += 1
        assert res["type"] == "mismatch"
        expected_frags[cur.name][a] = face_text[a]
        expected_frags[cur.name][b] = face_text[b]
    turn += 1
    assert states[0]["current_name"] == order[turn % 3].name, "換人順序錯誤"
    assert states[0]["round"] == turn // 3 + 1, "回合數錯誤"

check(guard < 300, f"翻牌流程結束（{matches} 對成功、{mismatches} 次失敗、{turn} 個回合）")
check(mismatches >= 1 and matches >= 3, "過程有成功也有失敗")
sA = A.state()
check(sA["safe_unlocked"] and all(c.state()["safe_unlocked"] for c in (B, C)), "⭐ 1/6/12 都配對後，所有手機同時顯示保險箱可解")
check(sA["chalk"]["arrows"] == ["↙", "↖", "⬇"], "粉筆字資料出現")
check(set(data.STAR_IDS).issubset(set().union(*matched_pairs_by.values())), "確實是三個 ⭐ 都被配對")

print("== 隱私與碎片：記錄、去重、配對後移除 ==")
# 至少要有人因沒配對而留下碎片（這局是用記憶玩，通常會有；若全配完則碎片為空也合理）
any_frags = False
for cl in (A, B, C):
    mine = cl.room("my_clues")
    matched = mine.get("matched", mine.get("clues", []))
    ids = {c["id"] for c in matched}
    check(ids == matched_pairs_by[cl.name], f"{cl.name} 的「配對成功」只有自己配對到的 {sorted(ids)}")
    for c in matched:
        assert c["text"] == full_sentences[c["id"]]
    got = {f["index"]: f["text"] for f in mine["fragments"]}
    exp = expected_frags[cl.name]
    check(got == exp, f"{cl.name} 的「翻過的碎片」與預期一致（{ {i+1: t for i,t in got.items()} }）")
    nums = [f["number"] for f in mine["fragments"]]
    check(nums == sorted(nums) and nums == [f["index"] + 1 for f in mine["fragments"]] and len(nums) == len(set(nums)),
          f"{cl.name} 的碎片有 1 起算的牌號、已排序、沒有重複")
    # 已被配對的牌不該還留在碎片裡
    board = cl.state()["cards"]
    check(all(board[f["index"]]["matched_by"] is None for f in mine["fragments"]),
          f"{cl.name} 的碎片都不含已被配對的牌")
    if mine["fragments"]:
        any_frags = True
    others_full = [full_sentences[i] for n, s_ in matched_pairs_by.items() if n != cl.name for i in s_]
    raw = json.dumps(mine, ensure_ascii=False)
    check(not any(t in raw for t in others_full), f"{cl.name} 的線索回應不含別人的完整句子")
    # 別人翻過、自己沒翻過的碎片，不該出現在自己的碎片清單裡
    # （不拿短句去整份 JSON 做子字串比對，以免剛好是另一條完整線索的開頭）
    others_only = [t for n, fr in expected_frags.items() if n != cl.name for t in fr.values() if t not in exp.values()]
    check(not any(t in got.values() for t in others_only), f"{cl.name} 的碎片清單不含別人獨有的碎片")
check(mismatches == 0 or any_frags or all(len(v) == 0 for v in expected_frags.values()),
      "沒配對成功的翻牌有記入碎片（或後來都被別人配走了）")
A.room("my_clues", expect=403, use_token=False)
A.room("my_clues", expect=403, token="fake")
check(True, "沒有/假的密鑰拿不到線索")
leaks = [(who, cid) for who, raw in all_responses for cid, sent in full_sentences.items() if sent in raw]
check(not leaks, f"檢查 {len(all_responses)} 筆狀態回應：沒有任何一筆含完整線索句子")
leak_tok = [(who) for who, raw in all_responses if any(t in raw for t in tokens_seen)]
check(not leak_tok, "狀態回應裡沒有任何人的玩家密鑰")
# 結算後的公開狀態不含碎片文字
for cl in (A, B, C):
    raw = json.dumps(cl.state(), ensure_ascii=False)
    mine = cl.room("my_clues")
    for f in mine["fragments"]:
        assert f["text"] not in raw, f"{cl.name} 的公開狀態洩漏了自己的碎片"
check(True, "結算後的公開狀態不含任何人的碎片文字")

print("== 保險箱（任何人都能輸入，結果同步） ==")
B.room("safe", {"code": "12"}, expect=400)
wrongs = ["6847", "3014", "1111", "2222", "3333", "4444", "5555", "6666", "7777"]
who = [B, C, A]
for n, w in enumerate(wrongs, start=1):
    r = who[n % 3].room("safe", {"code": w})
    assert r["correct"] is False
    for cl in (A, B, C):
        s_ = cl.state()
        assert s_["wrong_codes"] == n, "錯誤次數不同步"
        assert len(s_["hints"]) == (n >= 3) + (n >= 6) + (n >= 9), f"錯 {n} 次提示數量不對"
        assert s_["last_safe"]["by"] == who[n % 3].name and not s_["last_safe"]["correct"]
check(True, "三位玩家輪流輸入錯誤密碼，錯誤次數與提示同步（3/6/9 次出現第 1/2/3 則提示）")
hs = A.state()["hints"]
check("第一個" in hs[0] and "方向" in hs[1] and "一半" in hs[2], "三則提示內容正確")
A.room("accuse", {"suspect": "lin"}, expect=400)
check(True, "還沒開箱不能指認")
ok = C.room("safe", {"code": "3047"})
check(ok["correct"], "佳凌在自己的手機輸入 3047")
for cl in (A, B, C):
    s_ = cl.state()
    assert s_["phase"] == "inspect" and s_["safe_open"]
    assert s_["public_clues"] == [] and not s_["safe_all_found"]
check(True, "三台手機都看到保險箱打開，進入調查，還沒有新線索")
A.room("safe", {"code": "3047"}, expect=400)
A.room("flip", {"index": 3}, expect=400)
A.room("accuse", {"suspect": "lin"}, expect=400)
A.room("explore", {}, expect=400)
check(True, "開箱後不能再輸入密碼、翻牌或直接去校園／指認")

print("== 保險箱內調查（任何人都能點，結果同步、不會重複） ==")
C.room("discover", {"item": "passage"}, expect=400)
check(True, "還沒翻開手稿，不能先讀那段話")
d1 = B.room("discover", {"item": "cold"})
check(not d1["already"] and d1["clue"]["id"] == 13 and d1["clue"]["by"] == "苡蓁", "苡蓁摸到箱壁：線索 13")
d1b = B.room("discover", {"item": "cold"})
check(d1b["already"] is True and len(d1b["state"]["public_clues"]) == 1, "再摸一次不會重複計算")
d2 = A.room("discover", {"item": "manuscript"})
check(not d2["already"] and d2["clue"]["id"] == 14 and "林鳳生" in d2["clue"]["text"], "小希翻開研究手稿：線索 14")
d3 = C.room("discover", {"item": "passage"})
check(not d3["already"] and d3["clue"]["id"] == 15 and d3["all_found"] and d3["state"]["safe_all_found"], "佳凌讀到「若沒有她」：三條都找到了")
for cl in (A, B, C):
    ids = [c["id"] for c in cl.state()["public_clues"]]
    assert ids == [13, 14, 15]
    bys = {c["id"]: c["by"] for c in cl.state()["public_clues"]}
    assert bys[13] == "苡蓁" and bys[14] == "小希" and bys[15] == "佳凌"
check(True, "三台手機都看到線索 13–15，並顯示是誰發現的")

print("== 探索校園（一起走、傳訊息、乾冰汽水觸發領悟） ==")
C.room("explore", {})
for cl in (A, B, C):
    s_ = cl.state()
    assert s_["phase"] == "explore" and len(s_["poses"]) == 3 and "spots" in s_
check(True, "三台手機一起進入探索時間，看得到彼此位置")
pos = A.room("move", {"x": -8.3, "z": 20.5})["pos"]
check(abs(pos["x"] + 8.3) < 0.05 and abs(pos["z"] - 20.5) < 0.05, "小希走到乾冰汽水攤")
# 位置同步
sB = B.state()
meA = next(p for p in sB["poses"] if p["name"] == "小希")
check(abs(meA["x"] + 8.3) < 0.05 and abs(meA["z"] - 20.5) < 0.05, "苡蓁的畫面同步到小希的位置")
# 越界會被拉回可走範圍
far = B.room("move", {"x": 900, "z": -900})["pos"]
check(abs(far["x"]) < 60 and abs(far["z"]) < 60, "超出校園的座標會被限制在可走範圍")
# 旁白先只有自己看到
vis = C.room("visit", {"spot": "sausage"})
check("鐵板" in vis["spot"]["line"] and not vis["shared"], "佳凌在烤香腸攤先看到自己的發現")
# 還沒傳給大家時，別人的 feed 不該有這句（feed 可能為空或沒有 sausage）
check(all(m.get("spot") != "sausage" for m in B.state().get("feed") or []), "還沒按「傳給大家」時，別人不看到這則發現")
sh = C.room("share", {"spot": "sausage"})
check(not sh["already"] and not sh["realize"], "佳凌把烤香腸的發現傳給大家")
check(any("烤香腸" in m["text"] and m["by"] == "佳凌" for m in A.state()["feed"]), "所有人的隊伍訊息裡都有佳凌的發現")
C.room("share", {"spot": "sausage"})
check(C.room("share", {"spot": "sausage"})["already"] is True, "同一攤再傳一次是冪等的")
chat = A.room("chat", {"text": "我在門口等你們"})
check(chat["message"]["text"] == "我在門口等你們" and chat["message"]["by"] == "小希", "可以傳短訊息")
A.room("chat", {"text": "<script>x</script>"})
check(all("<script>" not in m["text"] for m in B.state()["feed"]), "聊天內容會跳過 HTML 符號")
A.room("chat", {"text": "這句話故意寫得很長很長很長很長很長很長很長很長很長很長很長很長很長很長超過四十字了"}, expect=400)
ping = B.room("chat", {"quick": "come"})
check(ping["message"]["kind"] == "ping" and "快來這裡" in ping["message"]["text"], "快捷鍵「快來這裡！」會標記自己的位置")
# 乾冰汽水：先自己看，再告訴大家
sod = A.room("visit", {"spot": "soda"})
check(sod["spot"]["trigger"] is True and sod["state"]["my_soda"] is True and not sod["state"]["soda_shared"], "小希先自己看到乾冰汽水，還沒告訴大家")
check(B.state()["phase"] == "explore" and not B.state()["soda_shared"], "別人此時還停在探索時間")
rel = A.room("share", {"spot": "soda"})
check(rel["realize"] is True and rel["state"]["phase"] == "accuse" and rel["state"]["last_realize"]["by"] == "小希", "告訴大家後進入領悟／指認")
check(A.room("share", {"spot": "soda"})["already"] is True, "全隊領悟只會觸發一次")
for cl in (A, B, C):
    s_ = cl.state()
    assert s_["phase"] == "accuse" and s_["last_realize"]["by"] == "小希"
    assert [c["id"] for c in s_["public_clues"]] == [13, 14, 15]
    assert any("乾冰汽水" in p for p in s_["scene"])
check(True, "三台手機都進入指認，線索 13–15 仍在，並看到是小希發現乾冰汽水")

print("== 指認（同步） ==")
w = B.room("accuse", {"suspect": "xu"})
check(w["correct"] is False, "苡蓁指認許明澄 → 證據不足")
for cl in (A, B, C):
    s_ = cl.state()
    assert s_["phase"] == "accuse" and s_["accuse_wrong"] == 1
    assert s_["last_accuse"]["by"] == "苡蓁" and s_["last_accuse"]["suspect"] == "許明澄" and not s_["last_accuse"]["correct"]
check(True, "所有手機都看到「苡蓁指認許明澄：證據不足」")
A.room("accuse", {"suspect": "nobody"}, expect=400)
r = A.room("accuse", {"suspect": "lin"})
check(r["correct"], "小希指認林知夏 → 答對")
for cl in (A, B, C):
    s_ = cl.state()
    assert s_["phase"] == "ended" and "林知夏" in s_["ending"][0] and any("林鳳生" in p for p in s_["ending"])
check(True, "三台手機都顯示結局（含手法與動機）")

print("== 重新開始 → 回到等待室 ==")
C.room("restart", {})
for cl in (A, B, C):
    s_ = cl.state()
    assert s_["phase"] == "lobby" and len(s_["players"]) == 3 and s_["wrong_codes"] == 0 and s_["matched_pairs"] == 0
check(True, "重新開始後三台手機都回到等待室，玩家名單還在")
check(A.state()["can_start"], "不用重新邀請就能再次開始")
s_ = A.room("start", {})["state"]
check(s_["phase"] == "flip" and all(c["matched_by"] is None for c in s_["cards"]) and s_["round"] == 1, "再次開始：新的一局")

print("== 等待室離開 ==")
x1 = Client("x1"); m = x1.call("/api/rooms", {"name": "x1"}); x1.token, x1.code = m["token"], m["code"]
x2 = Client("x2"); j = x2.call(f"/api/rooms/{x1.code}/join", {"name": "x2"}); x2.token, x2.code = j["token"], x1.code
check(x2.room("leave", {})["left"] is True and len(x1.state()["players"]) == 1, "等待室離開後名單更新")
x1.room("leave", {})
Client("y").call(f"/api/rooms/{x1.code}/state", expect=404)
check(True, "最後一人離開後房間消失")

print(f"\n全部通過（{checks} 項檢查）")
