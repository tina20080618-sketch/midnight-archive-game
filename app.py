# app.py —— Flask 主程式（Flask 物件命名為 app）
# 本機執行：python app.py        部署（Render）：gunicorn app:app --workers 1 --threads 4
import os

from flask import Flask, jsonify, render_template, request

import game_logic as logic
import story
from game_logic import GameError, RoomStore

app = Flask(__name__)
app.config["JSON_AS_ASCII"] = False

STORE = RoomStore()


def json_body():
    return request.get_json(silent=True) or {}


def token():
    """每支手機把自己的玩家密鑰放在標頭 X-Player-Token 裡。"""
    return request.headers.get("X-Player-Token", "")


@app.errorhandler(GameError)
def handle_game_error(err):
    return jsonify(error=err.message), err.status


@app.after_request
def no_cache(resp):
    if request.path.startswith("/api/"):
        resp.headers["Cache-Control"] = "no-store"
    return resp


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/healthz")
def healthz():
    return "ok"


@app.route("/api/config")
def api_config():
    """前端需要的固定資料（不含答案）。"""
    return jsonify(
        title=story.TITLE, intro=story.INTRO, timeline=story.TIMELINE, suspects=story.SUSPECTS,
        min_players=logic.MIN_PLAYERS, max_players=logic.MAX_PLAYERS, code_length=logic.CODE_LENGTH)


# ---------- 房間 ----------
@app.route("/api/rooms", methods=["POST"])
def api_create_room():
    with STORE.lock:
        room = STORE.create(json_body().get("name"))
        host_token = room.players[0]["token"]
        return jsonify(code=room.code, token=host_token, state=room.public_state(host_token))


@app.route("/api/rooms/test", methods=["POST"])
def api_create_test_room():
    """測試模式：一個人用一支手機試玩（自動加入兩位假玩家）。"""
    with STORE.lock:
        room = STORE.create_test(json_body().get("name"))
        host_token = room.players[0]["token"]
        return jsonify(code=room.code, token=host_token, state=room.public_state(host_token))


@app.route("/api/rooms/<code>/test/jump", methods=["POST"])
def api_test_jump(code):
    with STORE.lock:
        room = STORE.get(code)
        room.test_jump(token(), json_body().get("to"))
        return jsonify(state=room.public_state(token()))


@app.route("/api/rooms/<code>/join", methods=["POST"])
def api_join(code):
    with STORE.lock:
        room = STORE.get(code)
        new_token = room.join(json_body().get("name"))
        return jsonify(code=room.code, token=new_token, state=room.public_state(new_token))


@app.route("/api/rooms/<code>/state")
def api_state(code):
    with STORE.lock:
        room = STORE.get(code)
        return jsonify(state=room.public_state(token()))


@app.route("/api/rooms/<code>/start", methods=["POST"])
def api_start(code):
    with STORE.lock:
        room = STORE.get(code)
        room.start(token())
        return jsonify(state=room.public_state(token()))


@app.route("/api/rooms/<code>/leave", methods=["POST"])
def api_leave(code):
    with STORE.lock:
        room = STORE.get(code)
        left = room.leave(token())
        if left and not room.players:
            STORE.rooms.pop(room.code, None)
        return jsonify(left=left)


# ---------- 遊戲動作 ----------
@app.route("/api/rooms/<code>/flip", methods=["POST"])
def api_flip(code):
    with STORE.lock:
        room = STORE.get(code)
        step = room.flip(token(), json_body().get("index"))
        return jsonify(step=step, state=room.public_state(token()))


@app.route("/api/rooms/<code>/my_clues")
def api_my_clues(code):
    with STORE.lock:
        room = STORE.get(code)
        room.tick()
        return jsonify(room.my_clues(token()))


@app.route("/api/rooms/<code>/safe", methods=["POST"])
def api_safe(code):
    with STORE.lock:
        room = STORE.get(code)
        correct = room.try_code(token(), json_body().get("code"))
        return jsonify(correct=correct, state=room.public_state(token()))


@app.route("/api/rooms/<code>/accuse", methods=["POST"])
def api_accuse(code):
    with STORE.lock:
        room = STORE.get(code)
        correct = room.accuse(token(), json_body().get("suspect"))
        return jsonify(correct=correct, state=room.public_state(token()))


@app.route("/api/rooms/<code>/discover", methods=["POST"])
def api_discover(code):
    with STORE.lock:
        room = STORE.get(code)
        result = room.discover(token(), json_body().get("item"))
        return jsonify(**result, state=room.public_state(token()))


@app.route("/api/rooms/<code>/explore", methods=["POST"])
def api_explore(code):
    with STORE.lock:
        room = STORE.get(code)
        room.start_explore(token())
        return jsonify(state=room.public_state(token()))


@app.route("/api/rooms/<code>/move", methods=["POST"])
def api_move(code):
    with STORE.lock:
        room = STORE.get(code)
        pos = room.move(token(), json_body().get("x"), json_body().get("z"))
        return jsonify(pos=pos, state=room.public_state(token()))


@app.route("/api/rooms/<code>/visit", methods=["POST"])
def api_visit(code):
    with STORE.lock:
        room = STORE.get(code)
        result = room.visit_spot(token(), json_body().get("spot"))
        return jsonify(**result, state=room.public_state(token()))


@app.route("/api/rooms/<code>/share", methods=["POST"])
def api_share(code):
    with STORE.lock:
        room = STORE.get(code)
        result = room.share_spot(token(), json_body().get("spot"))
        return jsonify(**result, state=room.public_state(token()))


@app.route("/api/rooms/<code>/chat", methods=["POST"])
def api_chat(code):
    with STORE.lock:
        room = STORE.get(code)
        body = json_body()
        item = room.chat(token(), body.get("text"), body.get("quick"))
        return jsonify(message=item, state=room.public_state(token()))


@app.route("/api/rooms/<code>/skip", methods=["POST"])
def api_skip(code):
    with STORE.lock:
        room = STORE.get(code)
        room.skip_turn(token())
        return jsonify(state=room.public_state(token()))


@app.route("/api/rooms/<code>/restart", methods=["POST"])
def api_restart(code):
    with STORE.lock:
        room = STORE.get(code)
        room.restart(token())
        return jsonify(state=room.public_state(token()))


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    app.run(host="0.0.0.0", port=port, debug=False, threaded=True)
