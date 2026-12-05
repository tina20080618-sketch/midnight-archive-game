import random


# 0. 開始畫面
def show_title():

    print("=" * 45)
    print("          午夜檔案室：記憶迷局")
    print("=" * 45)

    print("\n歡迎來到青岑學院檔案室！")
    print("一份重要的歷史手稿離奇失蹤，")
    print("你能在午夜之前找出真相嗎？")

    print("\n請選擇：")
    print("1. 離開遊戲")
    print("2. 開始調查")

    while True:

        choice = input("\n請輸入選項（1或2）：").strip()

        if choice == "1":
            print("\n歡迎下次再來！")
            return False

        elif choice == "2":
            print("\n調查即將開始，請做好準備！")
            return True

        else:
            print("\n輸入錯誤，請再輸入一次！")


# 1. 保險箱畫面（門上有粉筆字）
#    箱子裡面只用英文和數字，console 才不會歪掉
#    箭頭寫在箱子上緣外面，(3) 代表被圈起來的 3
def show_safe():

    print()
    print("     ↙            ↖            ↓     （粉筆字）")
    print("   .-----------------------------------------.")
    print("   |  .-----------------------------------.  |")
    print("   |  |  6847 (X)           .-----------. |  |")
    print("   |  | ~~~~~~~~~           | _ _ _ _   | |  |")
    print("   |  |     (3)514 (X)      |-----------| |  |")
    print("   |  |    ~~~~~~~~~~~      | 1   2   3 | |  |==O")
    print("   |  |   3044  (X)         | 4   5   6 | |  |==O")
    print("   |  |  ~~~~~~~~~~         | 7   8   9 | |  |")
    print("   |  |                     |     0     | |  |")
    print("   |  |                     '-----------' |  |")
    print("   |  '-----------------------------------'  |")
    print("   '-----------------------------------------'")
    print("      ||                               ||")
    print("   粉筆小字：最下面那行只錯了最後一個數字，")
    print("             最上面那行的最後一個數字是對的。")


# 2. 顯示卡牌狀態
def show_cards(cards, matched):

    print("\n===== 記憶配對遊戲 =====")

    for i in range(len(cards)):

        if i in matched:
            print("[已配對]", end=" ")

        else:
            print("[" + str(i + 1) + "]", end=" ")

        if (i + 1) % 4 == 0:
            print()


# 3. 讓玩家選擇卡牌
def choose_card(cards, matched, prompt, unavailable):

    while True:

        try:
            choice = int(input(prompt)) - 1

            if choice < 0 or choice >= len(cards):
                print("請輸入1至12的數字。")

            elif choice in matched:
                print("這張卡牌已經配對成功，請重新選擇。")

            elif choice == unavailable:
                print("不能選擇同一張卡牌，請重新選擇。")

            else:
                return choice

        except ValueError:
            print("請輸入數字！")


# 4. 記憶配對主函式
def memory_matching():

    cards = [

        (1, 1, "10 月 24 日下午 2 時 10 分，林知夏到圖書館"),
        (1, 2, "歸還了 1 本校史書，隨後離開。"),

        (2, 1, "下午 2 時 30 分，周以衡查閱了"),
        (2, 2, "3 份公開校史資料，沒有申請調閱原稿。"),

        (3, 1, "下午 3 時，許明澄依照排班前往"),
        (3, 2, "第 3 區的保存櫃，檢查館藏狀況。"),

        (4, 1, "下午 3 時 05 分，保存櫃的環境紀錄顯示"),
        (4, 2, "第 1 排第 4 格的櫃位濕度異常，館藏需要重新檢查。"),

        (5, 1, "圖書館的館藏索引將保存位置分成"),
        (5, 2, "區域、排位與格位，並依照這個順序記錄。"),

        (6, 1, "匿名信提醒調查者，尋找被移置的手稿時"),
        (6, 2, "別只看時間，應回到保存櫃的原始位置紀錄。")
    ]

    random.shuffle(cards)

    matched = []
    clues = []
    found = []          # 已經配對成功的組別
    hint_shown = False  # 「可以解開了」只提示一次

    while len(matched) < len(cards):

        show_cards(cards, matched)

        # 選擇第一張卡牌
        first = choose_card(
            cards, matched,
            "\n請選擇第一張卡牌：", -1
        )

        print("\n第一張卡牌：", cards[first][2])

        # 選擇第二張卡牌
        second = choose_card(
            cards, matched,
            "請選擇第二張卡牌：", first
        )

        print("\n第二張卡牌：", cards[second][2])

        # 判斷是否配對成功
        if cards[first][0] == cards[second][0]:

            print("\n配對成功！")
            matched.append(first)
            matched.append(second)
            found.append(cards[first][0])

            # 把上半句和下半句接成完整線索，記錄下來
            pair = sorted([cards[first], cards[second]], key=lambda c: c[1])
            clues.append(pair[0][2] + pair[1][2])

            # 第3、4、5組都找到 → 跳出提示
            if 3 in found and 4 in found and 5 in found and not hint_shown:
                hint_shown = True
                print("\n" + "*" * 45)
                print("  好像保險箱可以解開了")
                print("*" * 45)
                print("保險箱的門上，慢慢浮現出歪歪扭扭的粉筆字……")
                show_safe()

        else:

            print("\n配對失敗，請記住卡牌內容。")
            input("按下 Enter 繼續...")

    print("\n恭喜！六組線索全部配對完成！")

    print("\n【你收集到的線索】")
    for i in range(len(clues)):
        print(str(i + 1) + ". " + clues[i])

    return True


# 5. 打開保險箱（輸入密碼）
def open_safe():

    password = "3047"
    wrong_count = 0

    print("\n【保險箱密碼盤】")
    print("門上的粉筆字還在：")
    show_safe()

    while True:
        answer = input("請輸入四位數密碼：").strip()

        if answer == password:
            print("\n密碼正確！")
            print("成功打開保險箱！")
            return True

        elif not (len(answer) == 4 and answer.isdigit()):
            print("請輸入四位數字！")

        else:
            wrong_count += 1
            print("密碼錯誤，請重新輸入。（已答錯" + str(wrong_count) + "次）")

            # 答錯三次：第一次機會牌
            if wrong_count == 3:
                print("\n" + "!" * 45)
                print("  你已經答錯三次了，獲得一張機會牌！")
                print("!" * 45)
                print("【第一次機會牌｜管理員的記憶碎片】")
                print("管理員翻找舊檔案時，發現一張被壓在借閱紀錄底下的殘頁。")
                print("『我記得那個密碼……第一個數字是三，最後一個數字是七。")
                print("　中間的部分，得回去看保險箱上的粉筆字。』\n")

            # 答錯六次：第二次機會牌
            if wrong_count == 6:
                print("\n" + "!" * 45)
                print("  你已經答錯六次了，再獲得一張機會牌！")
                print("!" * 45)
                print("【第二次機會牌｜許明澄的遺留筆記】")
                print("你們在檔案室的桌角找到一張沒有寫完的工作便條：")
                print("『粉筆字不能只看一行。先看最下面，再看最上面，")
                print("　最後看圈起來的數字。順序一旦弄錯，就會找到錯的地方。』\n")


# 6. 保存箱移置紀錄（調查任務卡）
def show_transfer_record():

    print("\n【保存箱移置紀錄】")
    print("----------------------------------------")
    print("移置日期：10月24日")
    print("移置時間：15:10")
    print("原始位置：窗邊保存櫃")
    print("移置位置：保存箱3047")
    print("移置原因：發現保存櫃濕度異常，為避免館藏受潮，暫時移動保存。")
    print("執行人員：當日負責窗邊保存櫃的檔案室助理")
    print("備註：移置紀錄尚未完整登記，原始館藏清冊也尚未更新。")
    print("----------------------------------------")

    return True


# 7. 推理犯人
def deduce_suspect():

    suspects = {
        "1": "林知夏（二年級，圖書館志工）",
        "2": "周以衡（三年級，校史社社員）",
        "3": "許明澄（四年級，檔案室助理）"
    }

    print("\n【最後推理】")
    print("根據線索與移置紀錄，是誰移動了手稿？")
    for key, name in suspects.items():
        print(key + ". " + name)

    while True:
        choice = input("\n請輸入嫌疑人編號（1-3）：").strip()
        if choice in suspects:
            return choice == "3"
        print("請輸入1、2或3！")


# 8. 結局
def show_ending(correct):

    print("\n" + "=" * 45)
    if correct:
        print("          推理成功！")
        print("=" * 45)
        print("\n你們正確指認了許明澄。")
        print("許明澄承認，他發現靠窗保存櫃濕度異常，")
        print("為了保護手稿，將它移入保存箱3047，")
        print("卻因為被其他工作打斷，忘記補登紀錄。")
        print("\n他也承認，匿名信是他故意留下的。")
        print("他擔心舊圖書館封存後，")
        print("二十年前那場沒完成的展覽就再也沒人記得，")
        print("所以想讓調查者自己拼湊出整件事情。")
        print("但他沒有直接說明，")
        print("反而讓一次工作疏失看起來像一場失竊。")
        print("\n管理員找回手稿後，重新整理館藏紀錄，")
        print("並決定將二十年前未完成的展覽資料完整保存。")
        print("\n你們不只找回了手稿，")
        print("也理解了這份手稿為什麼值得被保存。")
    else:
        print("          推理失敗……")
        print("=" * 45)
        print("\n真相仍藏在檔案室裡。")
        print("提示：再看一次移置紀錄上的「執行人員」。")
    print("\n感謝遊玩《午夜檔案室：記憶迷局》！")


# 9. 執行遊戲
def main():

    if not show_title():
        return

    memory_matching()
    open_safe()
    show_transfer_record()
    correct = deduce_suspect()
    show_ending(correct)


main()
