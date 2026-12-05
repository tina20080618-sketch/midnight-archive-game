# test_rooms.py —— 不用開伺服器，直接測「房間過期」與基本規則
import game_logic as gl

now = [1000.0]
gl.clock = lambda: now[0]          # 假裝時間

store = gl.RoomStore()
room = store.create("房主")
code = room.code
assert store.get(code) is room
print("  ✔ 剛建立的房間找得到")

now[0] += gl.ROOM_TTL_SECONDS - 5
store.get(code).touch()            # 有人還在動 → 重新計時
now[0] += gl.ROOM_TTL_SECONDS - 5
assert store.get(code) is room
print("  ✔ 一直有人在用的房間不會過期")

now[0] += gl.ROOM_TTL_SECONDS + 5
try:
    store.get(code)
    raise SystemExit("應該要過期")
except gl.GameError as e:
    assert e.status == 404
print("  ✔ 閒置超過期限的房間會被刪除（404）")

r1 = store.create("甲")
now[0] += gl.ROOM_TTL_SECONDS + 5
store.create("乙")                 # 建立新房間時會順便清掉過期房間
assert r1.code not in store.rooms
print("  ✔ 建立新房間時會清掉過期房間")
print("房間過期測試通過")


# ---------- 碎片記錄（不開伺服器，用固定牌面） ----------
import time as _time
gl.clock = _time.monotonic
gl.REVEAL_SECONDS = 0

print("== 碎片：記錄、去重、配對後移除、隱私 ==")
store2 = gl.RoomStore()
room = store2.create("小希")
tA = room.players[0]["token"]
tB = room.join("苡蓁")
tC = room.join("佳凌")
room.start(tA)
# 固定牌面：0 與 1 是一對，其餘各不相同
room.cards = [
    {"clue_id": 1, "text": "片段甲前"},
    {"clue_id": 1, "text": "片段甲後"},
    {"clue_id": 2, "text": "片段乙前"},
    {"clue_id": 3, "text": "片段丙前"},
    {"clue_id": 4, "text": "片段丁前"},
    {"clue_id": 5, "text": "片段戊前"},
]
room.matched_by = [None] * len(room.cards)

def wait(r):
    r.tick()
    assert not r.pending

# 小希翻 0 號和 2 號（不成對）
assert room.flip(tA, 0) == "first"
assert room.flip(tA, 2) == "second"
wait(room)
a = room.my_clues(tA)
assert a["matched"] == []
nums = {f["number"]: f["text"] for f in a["fragments"]}
assert nums == {1: "片段甲前", 3: "片段乙前"}, nums
assert all(f["number"] == f["index"] + 1 for f in a["fragments"])
print("  ✔ 沒配對到的兩張牌，記入翻牌者的「翻過的碎片」，並標上 1 起算的編號")

# 隱私：苡蓁、佳凌拿不到這些碎片文字
for tok, name in ((tB, "苡蓁"), (tC, "佳凌")):
    raw = str(room.my_clues(tok))
    assert "片段甲前" not in raw and "片段乙前" not in raw
    st = room.public_state(tok)
    raw_s = str(st)
    assert "片段甲前" not in raw_s and "片段乙前" not in raw_s
    assert "fragments" not in st
print("  ✔ 別的手機的線索與公開狀態，都沒有這些碎片文字")

# 去重：再輪到小希，再翻同一對不成對的牌
room.skip_turn(tA)  # 略過苡蓁
room.skip_turn(tA)  # 略過佳凌
assert room.players[room.turn]["name"] == "小希"
room.flip(tA, 0)
room.flip(tA, 2)
wait(room)
a = room.my_clues(tA)
assert {f["number"] for f in a["fragments"]} == {1, 3}
assert len(a["fragments"]) == 2
print("  ✔ 同一張牌再翻一次，碎片不會重複")

# 苡蓁也翻過 0 號（和 3 號不成對），所以兩人都有「第 1 號牌」這片碎片
assert room.players[room.turn]["name"] == "苡蓁"
room.flip(tB, 0)
room.flip(tB, 3)
wait(room)
b = room.my_clues(tB)
assert {f["number"]: f["text"] for f in b["fragments"]} == {1: "片段甲前", 4: "片段丙前"}
print("  ✔ 另一位玩家翻過同一張牌，各自的線索本都有自己的碎片")

# 佳凌配對 0 與 1 → 第 1 號、第 2 號從所有人的碎片裡消失；佳凌得到完整配對
assert room.players[room.turn]["name"] == "佳凌"
room.flip(tC, 0)
room.flip(tC, 1)
wait(room)
a, b, c = room.my_clues(tA), room.my_clues(tB), room.my_clues(tC)
assert {f["number"] for f in a["fragments"]} == {3}          # 小希只剩第 3 號
assert {f["number"] for f in b["fragments"]} == {4}          # 苡蓁只剩第 4 號
assert c["fragments"] == []
assert [m["id"] for m in c["matched"]] == [1]
assert a["matched"] == [] and b["matched"] == []
assert room.public_state(tA)["cards"][0]["matched_by"] == "佳凌"
assert room.public_state(tA)["cards"][1]["matched_by"] == "佳凌"
# 配對後，別人仍然看不到完整句子（除了公開狀態不會放全文；my_clues 只有自己的）
assert "片段甲前" not in str(room.my_clues(tA))
assert "片段甲後" not in str(room.my_clues(tA)) + str(room.my_clues(tB))
assert "片段甲前片段甲後" not in str(room.public_state(tB))
print("  ✔ 有人配對成功後，所有人的碎片都拿掉這兩張；配對者得到完整句子，其他人沒有")

# 略過時如果已經翻了第一張，那張也要記入碎片
assert room.players[room.turn]["name"] == "小希"
room.flip(tA, 4)
room.skip_turn(tA)  # 房主略過自己？（host is 小希, skip skips current which is 小希 after... wait)
# After C's match, turn goes to 小希 (turn_count: A mismatch, skip, skip, A mismatch, B mismatch, C match → 6 turns, turn=0 小希)
# Then A flips 4, skip_turn by host skips current player 小希, records fragment 4
a = room.my_clues(tA)
assert any(f["number"] == 5 and f["text"] == "片段丁前" for f in a["fragments"])
print("  ✔ 只翻了第一張就被略過時，那張牌也會記入碎片")
print("碎片單元測試通過")
