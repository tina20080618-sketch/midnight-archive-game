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
        self.phase = "lobby"             # lobby → flip → accuse → ended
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
        self.accuse_wrong = 0
        self.seq = getattr(self, "seq", 0)
        self.last_result = None          # 最近一次翻牌結果（給所有人看）
        self.last_safe = None            # 最近一次輸入密碼
        self.last_accuse = None          # 最近一次指認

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
    def tick(self):
        if self.pending and clock() >= self.pending["resolve_at"]:
            self._resolve_pending()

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
            self.phase = "accuse"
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
            raise GameError("要先打開保險箱才能指認。")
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
        }
        if unlocked:
            state["chalk"] = data.CHALK
        if self.safe_open:
            state["public_clues"] = data.SAFE_CLUES
            state["scene"] = story.SCENE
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
        if to not in ("flip", "flip_matched", "safe", "accuse", "ended"):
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
        self.phase = "accuse"
        if to == "ended":
            self.phase = "ended"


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
