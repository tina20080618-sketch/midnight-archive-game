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
