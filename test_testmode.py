"""測試模式（一個人用一支手機試玩）的後端測試：python test_testmode.py"""
import os
os.environ.setdefault("MIDNIGHT_REVEAL_SECONDS", "0")
import game_logic as logic
import clues as data
from app import app

checks = 0
def check(cond, msg):
    global checks
    checks += 1
    assert cond, "失敗：" + msg
    print("  ✔", msg)

c = app.test_client()
def post(path, body=None, tok=None):
    r = c.post(path, json=body or {}, headers={"X-Player-Token": tok} if tok else {})
    return r.status_code, r.get_json()
def get(path, tok):
    r = c.get(path, headers={"X-Player-Token": tok})
    return r.status_code, r.get_json()

# ---- 一般房間不受影響 ----
st, normal = post("/api/rooms", {"name": "一般房主"})
check(st == 200 and "test_mode" not in normal["state"], "一般房間的狀態沒有 test_mode 欄位")
check(len(normal["state"]["players"]) == 1, "一般房間不會自動加入假玩家")
st, j = post(f"/api/rooms/{normal['code']}/test/jump", {"to": "accuse"}, normal["token"])
check(st == 403, "一般房間不能跳關")

# ---- 建立測試房間 ----
st, t = post("/api/rooms/test", {"name": "小希"})
code, tok = t["code"], t["token"]
s = t["state"]
check(st == 200 and s["test_mode"] is True, "建立測試房間成功")
check([p["name"] for p in s["players"]] == ["小希", "測試玩家B", "測試玩家C"], "自動加入兩位假玩家")
check(s["can_start"] and s["me"]["is_host"], "可以直接開始")
st, _ = post(f"/api/rooms/{code}/join", {"name": "路人"})
check(st == 403, "別人不能加入測試房間")
st, t2 = post("/api/rooms/test", {"name": "測試玩家B"})
check(st == 200 and len({p["name"] for p in t2["state"]["players"]}) == 3, "名字跟假玩家重複時會自動改名")

st, j = post(f"/api/rooms/{code}/start", None, tok)
s = j["state"]
check(s["phase"] == "flip" and s["me"]["is_current"], "開始後這支手機可以操作")

# ---- 這支手機幫每位玩家翻牌，回合照樣輪流 ----
room = logic_room = None
from app import STORE
room = STORE.get(code)
names_seen = []
def pair_of(i):
    cid = room.cards[i]["clue_id"]
    return next(k for k, cc in enumerate(room.cards) if cc["clue_id"] == cid and k != i)
for turn in range(3):
    names_seen.append(room.players[room.turn]["name"])
    first = next(i for i, w in enumerate(room.matched_by) if w is None)
    st, _ = post(f"/api/rooms/{code}/flip", {"index": first}, tok)
    check(st == 200, f"第 {turn + 1} 回合：幫 {names_seen[-1]} 翻第一張")
    st, j = post(f"/api/rooms/{code}/flip", {"index": pair_of(first)}, tok)
    room.tick()
    check(st == 200, f"第 {turn + 1} 回合：幫 {names_seen[-1]} 翻第二張（配對）")
check(names_seen == ["小希", "測試玩家B", "測試玩家C"], "回合依序輪到三位玩家：" + "、".join(names_seen))
check([len(x) for x in room.player_clues] == [1, 1, 1], "配對的線索記在各自的玩家名下")
# 翻錯一次，碎片記到當時輪到的玩家
un = [i for i, w in enumerate(room.matched_by) if w is None]
a = un[0]; b = next(i for i in un[1:] if room.cards[i]["clue_id"] != room.cards[a]["clue_id"])
who = room.turn
post(f"/api/rooms/{code}/flip", {"index": a}, tok); post(f"/api/rooms/{code}/flip", {"index": b}, tok); room.tick()
check(set(room.player_fragments[who]) == {a, b}, "沒配對成功時，碎片記到當時輪到的玩家")

# ---- 線索本：可以看所有玩家 ----
st, mc = get(f"/api/rooms/{code}/my_clues", tok)
check(st == 200 and len(mc["all_players"]) == 3, "測試模式的線索本包含所有玩家")
check([p["player"] for p in mc["all_players"]] == ["小希", "測試玩家B", "測試玩家C"], "每位玩家各自一份")
check(all(len(p["matched"]) == 1 for p in mc["all_players"]), "每位玩家的配對成功各 1 條")
st, mn = get(f"/api/rooms/{normal['code']}/my_clues", normal["token"])
check("all_players" not in mn, "一般房間的線索本沒有 all_players")

# ---- 跳關 ----
def jump(to):
    st, j = post(f"/api/rooms/{code}/test/jump", {"to": to}, tok)
    assert st == 200, j
    return j["state"]
s = jump("flip")
check(s["phase"] == "flip" and s["matched_pairs"] == 0 and not s["safe_unlocked"], "跳到翻牌：新的一局")
s = jump("flip_matched")
check(s["phase"] == "flip" and s["all_matched"] and s["safe_unlocked"], "跳到翻牌（全部配對）：保險箱可解開")
s = jump("safe")
check(s["phase"] == "flip" and s["safe_unlocked"] and not s["safe_open"] and "chalk" in s, "跳到保存箱：可以輸入密碼")
st, j = post(f"/api/rooms/{code}/safe", {"code": data.SAFE_PASSWORD}, tok)
check(j["correct"] and j["state"]["phase"] == "inspect", "跳到保存箱後輸入正確密碼，進入箱內調查")
s = jump("inspect")
check(s["phase"] == "inspect" and s["safe_open"] and s["safe_all_found"] and len(s["public_clues"]) == 3, "跳到調查：箱子已開、線索 13–15 已找到")
s = jump("explore")
check(s["phase"] == "explore" and len(s["poses"]) == 3, "跳到園遊會／探索時間")
# 測試房間的假玩家會自己走動
zx = s["poses"][1]["x"]; zz = s["poses"][1]["z"]
import time
# 直接呼叫房間的 wander（不用等輪詢）
room = STORE.get(code)
room.players[1]["wandering"] = {"x": 10, "z": 40, "until": 0}
room.tick()
s2 = get(f"/api/rooms/{code}/state", tok)[1]["state"]
check(s2["poses"][1]["x"] != zx or s2["poses"][1]["z"] != zz, "假玩家在探索時會走動")
st, vis = post(f"/api/rooms/{code}/visit", {"spot": "soda"}, tok)
check(st == 200 and vis["spot"]["trigger"] and vis["state"]["my_soda"], "測試模式可以先自己看到乾冰汽水")
st, sh = post(f"/api/rooms/{code}/share", {"spot": "soda"}, tok)
check(st == 200 and sh["realize"] and sh["state"]["phase"] == "accuse", "告訴大家後進入指認")
s = jump("accuse")
check(s["phase"] == "accuse" and s["safe_open"] and len(s["public_clues"]) == 3, "跳到指認：保險箱已開、線索 13–15 公開")
st, j = post(f"/api/rooms/{code}/accuse", {"suspect": "xu"}, tok)
check(j["correct"] is False and j["state"]["phase"] == "accuse", "指認錯誤：留在指認階段，可以再指認")
st, j = post(f"/api/rooms/{code}/accuse", {"suspect": "lin"}, tok)
check(j["correct"] and j["state"]["phase"] == "ended", "再指認正確：結局")
s = jump("ended")
check(s["phase"] == "ended" and "ending" in s, "跳到結局")
st, j = post(f"/api/rooms/{code}/test/jump", {"to": "nope"}, tok)
check(st == 400, "不存在的階段會被拒絕")

# ---- 隱私：測試房間的狀態也不含 token ----
st, j = get(f"/api/rooms/{code}/state", tok)
import json
check(tok not in json.dumps(j["state"]) and all(p["token"] not in json.dumps(j["state"]) for p in room.players), "狀態裡沒有任何玩家 token")
print("測試模式後端測試通過（%d 項）" % checks)
