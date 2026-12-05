# game_logic.py —— 遊戲規則（不碰網頁，只處理「房間」與遊戲狀態）
# 一個房間 = 一場遊戲。玩家各用自己的手機，用「玩家密鑰（token）」證明自己是誰。
import os
import random
import secrets
import threading
import time

import clues as data
import story

# ---------- 設定（可用環境變數調整，平常不用動） ----------
MIN_PLAYERS = int(os.environ.get("MIDNIGHT_MIN_PLAYERS", 3))   # 測試時可設成 1：MIDNIGHT_MIN_PLAYERS=1
MAX_PLAYERS = int(os.environ.get("MIDNIGHT_MAX_PLAYERS", 5))
REVEAL_SECONDS = float(os.environ.get("MIDNIGHT_REVEAL_SECONDS", 2.5))  # 翻開兩張牌後，讓大家看清楚的秒數
ROOM_TTL_SECONDS = float(os.environ.get("MIDNIGHT_ROOM_TTL", 3 * 60 * 60))  # 房間閒置多久後刪除
MAX_ROOMS = 300
ONLINE_SECONDS = 6          # 幾秒內有回報過，就算「在線」
CODE_LENGTH = 4
CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"   # 拿掉容易看錯的 0 O 1 I


def clock():
    """現在時間（秒）。單獨寫成函式，測試時才好假裝時間過了很久。"""
    return time.monotonic()


class GameError(Exception):
    """操作不合法時丟出，app.py 會轉成錯誤訊息。"""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.message = message
        self.status = status


def build_cards():
    """依照 clues.py 產生並洗牌：每條線索 → 兩張卡（a、b）。"""
    cards = []
    for clue in data.CLUES:
        cards.append({"clue_id": clue["id"], "text": clue["a"]})
        cards.append({"clue_id": clue["id"], "text": clue["b"]})
    random.shuffle(cards)
    return cards


class Room:
    def __init__(self, code, host_name):
        self.code = code
        self.test_mode = False       # 測試模式：一支手機幫所有玩家操作（一般房間永遠是 False）
        self.players = []            # 每位玩家：{"name", "token", "last_seen"}（第一位是房主）
        self.touch()
        self.add_player(host_name)
        self.reset_to_lobby()

    # ---------- 房間與玩家 ----------
    def touch(self):
        self.last_active = clock()

    def expired(self):
        return clock() - self.last_active > ROOM_TTL_SECONDS

    def add_player(self, name):
        name = str(name or "").strip()
        if not name:
            raise GameError("請輸入你的名字。")
        if len(name) > 10:
            raise GameError("名字最多 10 個字。")
        if any(p["name"] == name for p in self.players):
            raise GameError("這個名字已經有人用了，請換一個。")
        if len(self.players) >= MAX_PLAYERS:
            raise GameError(f"房間已滿（最多 {MAX_PLAYERS} 位玩家）。")
        token = secrets.token_urlsafe(16)
        self.players.append({"name": name, "token": token, "last_seen": clock()})
        return token

    def join(self, name):
        if self.test_mode:
            raise GameError("這是測試模式的房間，不能加入。", 403)
        if self.phase != "lobby":
            raise GameError("這個房間的遊戲已經開始了，不能再加入。")
        self.touch()
        return self.add_player(name)

    def player_index(self, token):
        for i, p in enumerate(self.players):
            if token and secrets.compare_digest(p["token"], token):
                return i
        raise GameError("找不到你的玩家資料，請重新加入房間。", 403)

    def leave(self, token):
        """只有等待室可以真的離開；遊戲中離開只是自己的手機忘記這個房間。"""
        i = self.player_index(token)
        if self.phase != "lobby":
            return False
        self.players.pop(i)
        return True

    def reset_to_lobby(self):
        """回到等待室（玩家名單不變）。"""
        self.phase = "lobby"             # lobby → flip → inspect → explore → accuse → ended
        self.cards = []
        self.matched_by = []
        self.first_pick = None
        self.pending = None              # 兩張牌翻開後，等大家看完才結算
        self.turn = 0
        self.turn_count = 0
        self.player_clues = [[] for _ in self.players]       # 配對成功的線索編號
        self.player_fragments = [{} for _ in self.players]   # 翻過但還沒配對的碎片：牌編號(0起) → 文字
        self.wrong_codes = 0
        self.safe_open = False
        self.safe_found = {}             # item → {id, text, by, item}
        self.last_discover = None
        self.explore_started = None
        self.soda_private = {}           # player index → True（已私底下看到乾冰汽水）
        self.soda_shared = False
        self.visits = [{} for _ in self.players]  # spot_id → line（先給自己看）
        self.shared_spots = set()
        self.feed = []                   # 隊伍訊息（房間內保留）
        self.feed_seq = 0
        self.last_realize = None
        self.accuse_wrong = 0
        self.seq = getattr(self, "seq", 0)
        self.last_result = None          # 最近一次翻牌結果（給所有人看）
        self.last_safe = None            # 最近一次輸入密碼
        self.last_accuse = None          # 最近一次指認
        self._reset_poses()

    # ---------- 開始 ----------
    def start(self, token):
        self.tick()
        if self.player_index(token) != 0:
            raise GameError("只有房主可以按開始。", 403)
        if self.phase != "lobby":
            raise GameError("遊戲已經開始了。")
        if not MIN_PLAYERS <= len(self.players) <= MAX_PLAYERS:
            raise GameError(f"需要 {MIN_PLAYERS}～{MAX_PLAYERS} 位玩家才能開始（現在 {len(self.players)} 位）。")
        self.touch()
        self.cards = build_cards()
        self.matched_by = [None] * len(self.cards)
        self.player_clues = [[] for _ in self.players]
        self.player_fragments = [{} for _ in self.players]
        self.first_pick = None
        self.pending = None
        self.turn = 0
        self.turn_count = 0
        self.phase = "flip"

    # ---------- 基本查詢 ----------
    @property
    def round(self):
        return self.turn_count // max(1, len(self.players)) + 1

    def matched_clue_ids(self):
        return {self.cards[i]["clue_id"] for i, who in enumerate(self.matched_by) if who is not None}

    def safe_unlocked(self):
        return self.phase != "lobby" and data.STAR_IDS.issubset(self.matched_clue_ids())

    def all_matched(self):
        return bool(self.matched_by) and all(who is not None for who in self.matched_by)

    # ---------- 時間到了就結算（每次有人連線都會先呼叫） ----------
    def _reset_poses(self):
        spawn = story.SPAWN
        for i, p in enumerate(self.players):
            p["x"] = spawn["x"] + (i - (len(self.players) - 1) / 2) * spawn["spread"]
            p["z"] = spawn["z"]
            p["wandering"] = None

    def _clamp_pos(self, x, z):
        x, z = float(x), float(z)
        best = None
        for b in story.WALK_BOXES:
            cx = min(max(x, b["x0"]), b["x1"])
            cz = min(max(z, b["z0"]), b["z1"])
            d = (cx - x) ** 2 + (cz - z) ** 2
            if best is None or d < best[0]:
                best = (d, cx, cz)
        return (best[1], best[2]) if best else (x, z)

    def _in_walk(self, x, z):
        return any(b["x0"] <= x <= b["x1"] and b["z0"] <= z <= b["z1"] for b in story.WALK_BOXES)

    def _grant_all_safe(self, by):
        for spec in data.SAFE_ITEMS:
            self.safe_found[spec["item"]] = {"id": spec["id"], "text": spec["text"], "by": by, "item": spec["item"]}

    def _public_clues(self):
        return [self.safe_found[spec["item"]] for spec in data.SAFE_ITEMS if spec["item"] in self.safe_found]

    def _add_feed(self, kind, by, text, x=None, z=None, spot=None):
        self.feed_seq += 1
        item = {"seq": self.feed_seq, "kind": kind, "by": by, "text": text,
                "x": None if x is None else round(float(x), 2),
                "z": None if z is None else round(float(z), 2),
                "spot": spot}
        self.feed.append(item)
        if len(self.feed) > 80:
            self.feed = self.feed[-80:]
        return item

    def _wander_dummies(self):
        if not (self.test_mode and self.phase == "explore"):
            return
        now = clock()
        boxes = story.WALK_BOXES
        for i, p in enumerate(self.players):
            if i == 0:
                continue
            goal = p.get("wandering")
            if not goal or now >= goal["until"]:
                b = random.choice(boxes)
                gx = random.uniform(b["x0"] + 1, b["x1"] - 1)
                gz = random.uniform(b["z0"] + 1, b["z1"] - 1)
                p["wandering"] = {"x": gx, "z": gz, "until": now + random.uniform(3, 8)}
                goal = p["wandering"]
            dx, dz = goal["x"] - p["x"], goal["z"] - p["z"]
            dist = (dx * dx + dz * dz) ** 0.5
            step = 1.6  # 大約每秒呼叫 1 次時走的距離
            if dist < 0.4:
                p["wandering"] = None
            else:
                k = min(1, step / dist)
                p["x"], p["z"] = self._clamp_pos(p["x"] + dx * k, p["z"] + dz * k)

    def tick(self):
        if self.pending and clock() >= self.pending["resolve_at"]:
            self._resolve_pending()
        self._wander_dummies()

    def _remember_fragment(self, player, index):
        """把這張牌記入該玩家的「翻過的碎片」（同一個編號只留一筆）。"""
        self.player_fragments[player][index] = self.cards[index]["text"]

    def _forget_fragment(self, index):
        """這張牌被任何人配對後，所有人的碎片裡都拿掉它。"""
        for frags in self.player_fragments:
            frags.pop(index, None)

    def _resolve_pending(self):
        p = self.pending
        self.pending = None
        first, second, player = p["first"], p["second"], p["player"]
        was_unlocked = self.safe_unlocked()
        if self.cards[first]["clue_id"] == self.cards[second]["clue_id"]:
            self.matched_by[first] = player
            self.matched_by[second] = player
            self.player_clues[player].append(self.cards[first]["clue_id"])
            self._forget_fragment(first)
            self._forget_fragment(second)
            kind = "match"
        else:
            self._remember_fragment(player, first)
            self._remember_fragment(player, second)
            kind = "mismatch"
        self.seq += 1
        self.last_result = {"seq": self.seq, "type": kind, "player": self.players[player]["name"],
                            "unlocked_now": (not was_unlocked) and self.safe_unlocked()}
        # 不管成功或失敗，都換下一位玩家
        self.turn_count += 1
        self.turn = self.turn_count % len(self.players)

    # ---------- 第一階段：翻牌（只有輪到的玩家能翻） ----------
    def flip(self, token, index):
        self.tick()
        me = self.player_index(token)
        if self.phase != "flip":
            raise GameError("現在不是翻牌階段。")
        if self.test_mode and me == 0:
            me = self.turn                  # 測試模式：房主幫輪到的玩家翻牌
        if me != self.turn:
            raise GameError("還沒輪到你，現在是 " + self.players[self.turn]["name"] + " 的回合。", 403)
        if self.pending:
            raise GameError("牌正在翻回去，請稍等一下。", 409)
        if not isinstance(index, int) or isinstance(index, bool) or not 0 <= index < len(self.cards):
            raise GameError("沒有這張牌。")
        if self.matched_by[index] is not None:
            raise GameError("這張牌已經配對成功了。")
        if index == self.first_pick:
            raise GameError("這張牌已經翻開了，請選另一張。")
        self.touch()
        if self.first_pick is None:
            self.first_pick = index
            return "first"
        self.pending = {"first": self.first_pick, "second": index, "player": me,
                        "resolve_at": clock() + REVEAL_SECONDS}
        self.first_pick = None
        return "second"

    def skip_turn(self, token):
        """房主可以略過「手機沒電／離線」的玩家。"""
        self.tick()
        if self.player_index(token) != 0:
            raise GameError("只有房主可以略過玩家。", 403)
        if self.phase != "flip":
            raise GameError("現在不是翻牌階段。")
        if self.pending:
            raise GameError("牌正在翻回去，請稍等一下。", 409)
        self.touch()
        skipped = self.players[self.turn]["name"]
        if self.first_pick is not None:
            self._remember_fragment(self.turn, self.first_pick)
        self.first_pick = None
        self.seq += 1
        self.last_result = {"seq": self.seq, "type": "skip", "player": skipped, "unlocked_now": False}
        self.turn_count += 1
        self.turn = self.turn_count % len(self.players)

    def my_clues(self, token):
        """只回傳「這支手機自己」的線索：配對成功的完整句子，以及自己翻過、還沒被配對的碎片。"""
        me = self.player_index(token)
        matched = []
        for cid in self.player_clues[me] if me < len(self.player_clues) else []:
            c = data.CLUE_BY_ID[cid]
            matched.append({"id": cid, "star": c["star"], "text": c["a"] + c["b"]})
        fragments = []
        if me < len(self.player_fragments):
            for index in sorted(self.player_fragments[me]):
                fragments.append({
                    "index": index,
                    "number": index + 1,          # 牌面上的編號從 1 開始
                    "text": self.player_fragments[me][index],
                })
        result = {"player": self.players[me]["name"], "matched": matched, "fragments": fragments,
                  "clues": matched}  # clues 保留給舊版相容，內容等於配對成功
        if self.test_mode and me == 0 and not getattr(self, "_listing", False):
            # 測試模式：線索本可以看所有玩家（只有測試房間才有這個欄位）
            self._listing = True
            try:
                result["all_players"] = [self.my_clues(p["token"]) for p in self.players]
            finally:
                self._listing = False
        return result

    # ---------- 第二階段：保險箱（任何人都可以輸入） ----------
    def try_code(self, token, code):
        self.tick()
        me = self.player_index(token)
        if self.phase != "flip":
            raise GameError("保險箱已經打開了。")
        if not self.safe_unlocked():
            raise GameError("還沒找齊關鍵線索，保險箱現在打不開。", 403)
        if self.pending:
            raise GameError("牌正在翻回去，請稍等一下。", 409)
        code = str(code or "")
        if len(code) != 4 or not code.isdigit():
            raise GameError("密碼是四位數字。")
        self.touch()
        correct = code == data.SAFE_PASSWORD
        if correct:
            self.safe_open = True
            self.phase = "inspect"
            self.first_pick = None
        else:
            self.wrong_codes += 1
        self.seq += 1
        self.last_safe = {"seq": self.seq, "by": self.players[me]["name"], "correct": correct,
                          "wrong_codes": self.wrong_codes}
        return correct

    def hints(self):
        return [text for need, text in data.HINTS if self.wrong_codes >= need]

    # ---------- 第三階段：指認（任何人都可以） ----------
    def accuse(self, token, suspect_id):
        self.tick()
        me = self.player_index(token)
        if self.phase != "accuse":
            raise GameError("要先調查完保險箱，再到校園走一走，才能指認。")
        suspect = next((s for s in story.SUSPECTS if s["id"] == suspect_id), None)
        if suspect is None:
            raise GameError("沒有這位嫌疑人。")
        self.touch()
        correct = suspect_id == story.CULPRIT_ID
        if correct:
            self.phase = "ended"
        else:
            self.accuse_wrong += 1
        self.seq += 1
        self.last_accuse = {"seq": self.seq, "by": self.players[me]["name"], "suspect": suspect["name"],
                            "correct": correct, "wrong_count": self.accuse_wrong}
        return correct

    def restart(self, token):
        self.tick()
        i = self.player_index(token)
        if self.phase == "flip" and i != 0:
            raise GameError("遊戲進行中，只有房主可以重新開始。", 403)
        if self.phase == "lobby":
            raise GameError("已經在等待室了。")
        self.touch()
        self.reset_to_lobby()

    # ---------- 給「這支手機」看的狀態（絕不含別人的線索文字） ----------
    def public_state(self, token):
        self.tick()
        me = self.player_index(token)
        now = clock()
        self.players[me]["last_seen"] = now
        if self.test_mode:
            for p in self.players:          # 測試用的假玩家一律顯示在線上
                p["last_seen"] = now

        revealed = {}
        if self.first_pick is not None:
            revealed[self.first_pick] = self.cards[self.first_pick]["text"]
        if self.pending:
            for i in (self.pending["first"], self.pending["second"]):
                revealed[i] = self.cards[i]["text"]   # 翻開的兩張牌，所有人都看得到
        cards = []
        for i in range(len(self.cards)):
            who = self.matched_by[i]
            item = {"index": i, "matched_by": None if who is None else self.players[who]["name"]}
            if i in revealed:
                item["text"] = revealed[i]
            cards.append(item)

        unlocked = self.safe_unlocked()
        state = {
            "code": self.code,
            "phase": self.phase,
            "min_players": MIN_PLAYERS,
            "max_players": MAX_PLAYERS,
            "can_start": MIN_PLAYERS <= len(self.players) <= MAX_PLAYERS,
            "me": {"index": me, "name": self.players[me]["name"], "is_host": me == 0,
                   "is_current": self.phase == "flip" and (me == self.turn or (self.test_mode and me == 0))},
            "players": [{"name": p["name"], "is_host": i == 0,
                         "online": now - p["last_seen"] <= ONLINE_SECONDS,
                         "clue_count": len(self.player_clues[i]) if i < len(self.player_clues) else 0}
                        for i, p in enumerate(self.players)],
            "round": self.round,
            "current": self.turn,
            "current_name": self.players[self.turn]["name"],
            "cards": cards,
            "pending": bool(self.pending),
            "pending_ms": int(max(0, (self.pending["resolve_at"] - now) * 1000)) if self.pending else 0,
            "total_clues": len(data.CLUES),
            "matched_pairs": sum(1 for w in self.matched_by if w is not None) // 2,
            "all_matched": self.all_matched(),
            "safe_unlocked": unlocked,
            "safe_open": self.safe_open,
            "wrong_codes": self.wrong_codes,
            "hints": self.hints(),
            "accuse_wrong": self.accuse_wrong,
            "last_result": self.last_result,
            "last_safe": self.last_safe,
            "last_accuse": self.last_accuse,
            "last_discover": self.last_discover,
            "last_realize": self.last_realize,
            "safe_all_found": len(self.safe_found) == len(data.SAFE_ITEMS),
            "feed_seq": self.feed_seq,
        }
        if unlocked:
            state["chalk"] = data.CHALK
        if self.safe_open:
            state["public_clues"] = self._public_clues()
            state["safe_found"] = sorted(self.safe_found)
        if self.phase in ("explore", "accuse", "ended"):
            state["scene"] = story.SCENE
        if self.phase in ("explore", "accuse", "ended") or self.feed:
            state["feed"] = self.feed[-40:]
        if self.phase == "explore":
            now = clock()
            started = self.explore_started or now
            state["explore_t"] = int(now - started)
            state["explore_hint"] = (now - started) >= 120 and not self.soda_shared
            state["poses"] = [{"name": p["name"], "x": round(p.get("x", 0), 2),
                               "z": round(p.get("z", 0), 2),
                               "color": story.PLAYER_COLORS[i % len(story.PLAYER_COLORS)]}
                              for i, p in enumerate(self.players)]
            state["spots"] = [{"id": sp["id"], "name": sp["name"], "x": sp["x"], "z": sp["z"],
                               "trigger": bool(sp.get("trigger"))} for sp in story.EXPLORE_SPOTS]
            state["my_visits"] = list(self.visits[me])
            state["my_soda"] = bool(self.soda_private.get(me))
            state["soda_shared"] = self.soda_shared
        if self.phase == "ended":
            state["ending"] = story.ENDING
        if self.test_mode:
            state["test_mode"] = True
        return state

    # ---------- 測試模式：直接跳到某個階段（只有測試房間、只有房主） ----------
    def _match_all(self):
        self.tick()
        self.pending = None
        self.first_pick = None
        by_clue = {}
        for i, c in enumerate(self.cards):
            by_clue.setdefault(c["clue_id"], []).append(i)
        self.player_clues = [[] for _ in self.players]
        for k, (cid, idx) in enumerate(sorted(by_clue.items())):
            who = k % len(self.players)
            for i in idx:
                self.matched_by[i] = who
            self.player_clues[who].append(cid)
        self.player_fragments = [{} for _ in self.players]

    def test_jump(self, token, to):
        if not self.test_mode:
            raise GameError("只有測試模式可以跳關。", 403)
        if self.player_index(token) != 0:
            raise GameError("只有房主可以跳關。", 403)
        if to not in ("flip", "flip_matched", "safe", "inspect", "explore", "accuse", "ended"):
            raise GameError("沒有這個階段。")
        self.touch()
        self.reset_to_lobby()
        self.cards = build_cards()
        self.matched_by = [None] * len(self.cards)
        self.player_clues = [[] for _ in self.players]
        self.player_fragments = [{} for _ in self.players]
        self.phase = "flip"
        if to == "flip":
            return
        self._match_all()
        if to in ("flip_matched", "safe"):
            return
        self.safe_open = True
        self._grant_all_safe(self.players[0]["name"])
        self.phase = "inspect"
        if to == "inspect":
            return
        self._enter_explore()
        if to == "explore":
            return
        self.soda_shared = True
        self.phase = "accuse"
        if to == "ended":
            self.phase = "ended"

    def discover(self, token, item):
        """在打開的保險箱裡調查一件東西。任何人都可以，已發現過的再點一次不會重複。"""
        self.tick()
        me = self.player_index(token)
        if self.phase != "inspect" or not self.safe_open:
            raise GameError("現在不能調查保險箱裡面。")
        spec = data.SAFE_ITEM_BY_KEY.get(item)
        if not spec:
            raise GameError("沒有這個可以調查的東西。")
        if spec["requires"] and spec["requires"] not in self.safe_found:
            raise GameError("請先翻開手稿。")
        self.touch()
        if item in self.safe_found:
            return {"already": True, "clue": self.safe_found[item], "all_found": len(self.safe_found) == len(data.SAFE_ITEMS)}
        found = {"id": spec["id"], "text": spec["text"], "by": self.players[me]["name"], "item": item}
        self.safe_found[item] = found
        self.seq += 1
        all_found = len(self.safe_found) == len(data.SAFE_ITEMS)
        self.last_discover = {"seq": self.seq, "already": False, "all_found": all_found, **found}
        return {"already": False, "clue": found, "all_found": all_found}

    def start_explore(self, token):
        """三條線索都找到後，到校園去走走。"""
        self.tick()
        self.player_index(token)
        if self.phase != "inspect":
            raise GameError("現在還不能到校園去。")
        if len(self.safe_found) < len(data.SAFE_ITEMS):
            raise GameError("保險箱裡面還有東西沒看完。")
        self.touch()
        self._enter_explore()
        self.seq += 1
        return True

    def _enter_explore(self):
        self.phase = "explore"
        self.explore_started = clock()
        self.soda_private = {}
        self.soda_shared = False
        self.visits = [{} for _ in self.players]
        self.shared_spots = set()
        self._reset_poses()

    def move(self, token, x, z):
        self.tick()
        me = self.player_index(token)
        if self.phase != "explore":
            raise GameError("現在不是探索時間。")
        self.touch()
        px, pz = self._clamp_pos(x, z)
        self.players[me]["x"], self.players[me]["z"] = px, pz
        return {"x": round(px, 2), "z": round(pz, 2)}

    def visit_spot(self, token, spot_id):
        """走近一個地點查看：先只給自己看。乾冰汽水會先觸發個人的領悟。"""
        self.tick()
        me = self.player_index(token)
        if self.phase != "explore":
            raise GameError("現在不是探索時間。")
        spot = story.EXPLORE_SPOT_BY_ID.get(spot_id)
        if not spot:
            raise GameError("沒有這個地方。")
        self.touch()
        already = spot_id in self.visits[me]
        self.visits[me][spot_id] = spot["line"]
        trigger = bool(spot.get("trigger"))
        if trigger:
            self.soda_private[me] = True
        return {"already": already, "spot": {"id": spot["id"], "name": spot["name"], "line": spot["line"],
                                            "x": spot["x"], "z": spot["z"], "trigger": trigger},
                "shared": spot_id in self.shared_spots, "soda_shared": self.soda_shared}

    def share_spot(self, token, spot_id):
        """把看到的東西傳給大家（地圖標記＋隊伍訊息）。乾冰汽水則觸發全隊的領悟演出。"""
        self.tick()
        me = self.player_index(token)
        spot = story.EXPLORE_SPOT_BY_ID.get(spot_id)
        if not spot:
            raise GameError("沒有這個地方。")
        # 乾冰汽水已經告訴過大家：即使已進入指認，再按一次也只回「已經觸發」。
        if spot.get("trigger") and self.soda_shared:
            return {"already": True, "realize": True, "soda_shared": True}
        if self.phase != "explore":
            raise GameError("現在不是探索時間。")
        if spot_id not in self.visits[me]:
            raise GameError("請先自己走過去看一看。")
        self.touch()
        name = self.players[me]["name"]
        # 乾冰汽水：告訴大家 → 進入指認（演出由前端同步播放）
        if spot.get("trigger"):
            if self.soda_shared:
                return {"already": True, "realize": True, "soda_shared": True}
            self.soda_shared = True
            self.seq += 1
            self.last_realize = {"seq": self.seq, "by": name, "spot": spot_id}
            self._add_feed("realize", name, name + " 在乾冰汽水攤前停下了腳步……", spot["x"], spot["z"], spot_id)
            self.phase = "accuse"
            return {"already": False, "realize": True, "soda_shared": True, "by": name}
        if spot_id in self.shared_spots:
            return {"already": True, "realize": False}
        self.shared_spots.add(spot_id)
        text = name + " 在「" + spot["name"] + "」發現：" + spot["line"]
        self._add_feed("spot", name, text, spot["x"], spot["z"], spot_id)
        return {"already": False, "realize": False}

    def chat(self, token, text=None, quick=None):
        self.tick()
        me = self.player_index(token)
        if self.phase not in ("explore", "inspect", "accuse"):
            raise GameError("現在不能傳訊息。")
        self.touch()
        name = self.players[me]["name"]
        x, z = self.players[me].get("x", 0), self.players[me].get("z", 0)
        if quick == "come":
            item = self._add_feed("ping", name, "快來這裡！", x, z)
        elif quick == "found":
            item = self._add_feed("chat", name, "我找到東西了", x, z)
        else:
            raw = str(text or "").strip()
            if not raw:
                raise GameError("請輸入要說的話。")
            if len(raw) > 40:
                raise GameError("訊息最多 40 個字。")
            raw = raw.replace("<", "＜").replace(">", "＞")
            item = self._add_feed("chat", name, raw, x, z)
        return item



class RoomStore:
    """所有房間都放在記憶體裡。伺服器重開機，房間就會消失。"""

    def __init__(self):
        self.rooms = {}
        self.lock = threading.RLock()     # 一次只讓一個請求改房間，避免同時翻牌打架

    def purge(self):
        for code in [c for c, r in self.rooms.items() if r.expired()]:
            del self.rooms[code]
        while len(self.rooms) > MAX_ROOMS:      # 太多房間時，刪掉最久沒動的
            oldest = min(self.rooms.values(), key=lambda r: r.last_active)
            del self.rooms[oldest.code]

    def create(self, host_name):
        with self.lock:
            self.purge()
            for _ in range(100):
                code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
                if code not in self.rooms:
                    break
            else:
                raise GameError("目前房間太多，請稍後再試。", 503)
            room = Room(code, host_name)
            self.rooms[code] = room
            return room

    def create_test(self, host_name):
        """測試模式：建立房間並自動加入兩位假玩家，由這支手機幫所有人操作。"""
        with self.lock:
            room = self.create(host_name)
            room.test_mode = True
            for base in ("測試玩家B", "測試玩家C"):
                name, n = base, 2
                while any(p["name"] == name for p in room.players):
                    name = base + str(n)
                    n += 1
                room.add_player(name)
            room.reset_to_lobby()
            return room

    def get(self, code):
        code = str(code or "").strip().upper()
        with self.lock:
            room = self.rooms.get(code)
            if room is not None and room.expired():
                del self.rooms[code]
                room = None
        if room is None:
            raise GameError("找不到這個房間，請確認邀請碼，或請房主重新建立。", 404)
        return room
