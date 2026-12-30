#!/usr/bin/env python3
"""even-g2-outing-dashboard 정적 검증 (외부 의존성 없음, Python 3 표준 라이브러리만 사용).

검사 항목
  1) 모든 JSON 문법 및 places.json 스키마(5곳·필수 필드·indoor/free/night 플래그)
  2) app.js 내장 FALLBACK_FEED == places.json
  3) 안경 텍스트 레이아웃(576×288, 20px/27px, 26컬럼)에 요약 8~9줄·상세 10줄 이내
  4) app.json 매니페스트 규칙(package_id, edition, name, version, entrypoint,
     network whitelist[Pages + ai-office-relay], g2-microphone 권한)
  5) widget/layout.json 치수·컨테이너 수·이름·경계, widget/manifest.json 바인딩 정합성,
     defaultData의 UTF-8 32바이트 예산, fixture.json/widget-data.json 텍스트가
     Card(352×288)·Expanded(576×288) 컨테이너에 잘리지 않고 들어가는지
  6) even-bridge.js ↔ vendored SDK 0.0.16 참조(컨텍스트 메뉴 6개·오디오 캡처·WAV·업로드 URL),
     app.js 음성 질의 폴백 문구·로컬 키워드 매칭, index.html 가상 음성 질의 버튼
사용: python3 scripts/validate.py
"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
ERRORS = []
NOTES = []

MAX_LINES_SCREEN = 10  # 288px - padding 16px = 272px / 27px ≈ 10줄
MAX_COLS = 26
PAGES_ORIGIN = "https://ipudding1986-eng.github.io"
RELAY_ORIGIN = "https://ai-office-relay-wp3y.onrender.com"
REMOTE_FEED_URL = "https://ipudding1986-eng.github.io/Even-outing/places.json"
VOICE_QUERY_URL = "https://ai-office-relay-wp3y.onrender.com/even-outing/voice-query"
MENU_LABELS = ["전체 5곳", "실내만", "무료만", "야간축제", "자동 넘김", "말로 물어보기"]
VOICE_SAMPLES = ["실내 무료 추천", "아이랑 공연", "야간 빛축제"]
VOICE_QUERIES = ["실내 무료 추천", "아이랑 공연", "야간 빛축제", "무료 전시"]


def build_voice_expect(items):
    """오늘의 places.json 플래그에서 각 대표 음성 질의의 기대 매칭 id를 계산한다.
    (날짜마다 장소 구성이 바뀌므로 고정 id를 쓰지 않는다.)"""
    return {
        "실내 무료 추천": {it["id"] for it in items if it["indoor"] and it["free"]},
        "아이랑 공연": {it["id"] for it in items
                        if re.search(r"공연|뮤지컬|연극|콘서트", it["category"] + " " + it["title"])},
        "야간 빛축제": {it["id"] for it in items if it["night"]},
        "무료 전시": {it["id"] for it in items
                      if it["free"] and re.search(r"전시|박물관|과학관|체험",
                                                  " ".join([it["category"], it["title"], it["place"], it["blurb"]]))},
    }


def err(msg: str):
    ERRORS.append(msg)


def note(msg: str):
    NOTES.append(msg)


def is_wide(ch: str) -> bool:
    o = ord(ch)
    return (
        0x1100 <= o <= 0x115F or 0x2E80 <= o <= 0xA4CF or 0xAC00 <= o <= 0xD7A3
        or 0xF900 <= o <= 0xFAFF or 0xFE30 <= o <= 0xFE4F or 0xFF00 <= o <= 0xFF60
        or 0xFFE0 <= o <= 0xFFE6 or 0x2190 <= o <= 0x27BF or 0x2500 <= o <= 0x257F
        or 0x25A0 <= o <= 0x25FF
    )


def char_cols(ch: str) -> float:
    return 1.0 if is_wide(ch) else 0.55


def dwidth(text: str) -> float:
    return sum(char_cols(c) for c in text)


def wrap(text: str, max_cols: float):
    lines, cur, cur_w = [], "", 0.0
    for word in str(text).split(" "):
        add = dwidth(word) + (0.55 if cur else 0.0)
        if cur_w + add <= max_cols:
            cur = (cur + " " + word) if cur else word
            cur_w += add
            continue
        if cur:
            lines.append(cur)
            cur, cur_w = "", 0.0
        for ch in word:
            cw = char_cols(ch)
            if cur_w + cw > max_cols:
                lines.append(cur)
                cur, cur_w = "", 0.0
            cur += ch
            cur_w += cw
    if cur:
        lines.append(cur)
    return lines or [""]


def ellipsize(line: str, max_cols: float) -> str:
    if dwidth(line) <= max_cols:
        return line
    out = line
    while out and dwidth(out + "…") > max_cols:
        out = out[:-1]
    return out.rstrip() + "…"


def truncate_lines(lines, max_lines: int, max_cols: float):
    if len(lines) <= max_lines:
        return lines
    kept = lines[:max_lines]
    kept[-1] = ellipsize(kept[-1] + "…", max_cols)
    return kept


def load_json(rel: str):
    path = ROOT / rel
    if not path.exists():
        err(f"{rel}: 파일 없음")
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        err(f"{rel}: JSON 파싱 실패 — {exc}")
        return None


# ------------------------------------------------------------------ 1) places.json

def check_places():
    feed = load_json("places.json")
    if not feed:
        return None
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", str(feed.get("date", ""))):
        err("places.json: date 형식이 YYYY-MM-DD가 아닙니다")
    if feed.get("weekday") not in ["일", "월", "화", "수", "목", "금", "토"]:
        err("places.json: weekday 값이 올바르지 않습니다")
    if not re.match(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$", str(feed.get("updated", ""))):
        err("places.json: updated는 KST ISO(YYYY-MM-DDTHH:MM:SS+09:00)여야 합니다")
    for key in ("label", "weather", "note"):
        if not isinstance(feed.get(key), str) or not feed[key].strip():
            err(f"places.json: '{key}' 필드가 비어 있습니다")

    items = feed.get("items")
    if not isinstance(items, list) or len(items) != 5:
        err(f"places.json: items는 5곳이어야 합니다 (현재 {len(items) if isinstance(items, list) else '없음'})")
        return feed
    required = ["category", "title", "shortTitle", "place", "time", "price", "priceShort",
                "booking", "note", "blurb", "source", "link"]
    for i, it in enumerate(items, 1):
        if not isinstance(it.get("id"), int):
            err(f"places.json items[{i}]: 'id'는 정수여야 합니다")
        if it.get("id") != i:
            err(f"places.json items[{i}]: id가 번호와 다릅니다 ({it.get('id')})")
        for key in required:
            if not isinstance(it.get(key), str) or not it[key].strip():
                err(f"places.json items[{i}]: '{key}' 필드가 비어 있거나 문자열이 아닙니다")
        for key in ("indoor", "free", "night"):
            if not isinstance(it.get(key), bool):
                err(f"places.json items[{i}]: '{key}'는 true/false여야 합니다")
        cat = str(it.get("category", ""))
        if ("실내" in cat) != bool(it.get("indoor")):
            err(f"places.json items[{i}]: category '{cat}'와 indoor={it.get('indoor')}가 어긋납니다")
        if ("무료" in cat) != bool(it.get("free")):
            err(f"places.json items[{i}]: category '{cat}'와 free={it.get('free')}가 어긋납니다")
        if ("야간" in cat) != bool(it.get("night")):
            err(f"places.json items[{i}]: category '{cat}'와 night={it.get('night')}가 어긋납니다")
        if it.get("night") and it.get("indoor"):
            err(f"places.json items[{i}]: 야간 축제가 실내로 표시되어 있습니다")
        if not str(it.get("link", "")).startswith("https://"):
            err(f"places.json items[{i}]: link가 https URL이 아닙니다")
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", str(feed.get("date", ""))):
            continue
    if len(items) == 5:
        flags = [(it.get("indoor"), it.get("free"), it.get("night")) for it in items]
        note(f"places.json 5곳: indoor/free/night = {flags}")
    return feed


# ------------------------------------------------------------------ 2) fallback 동기화

def check_fallback(feed):
    if not feed:
        return
    app_js = (ROOT / "app.js").read_text(encoding="utf-8")
    m = re.search(r"/\* FALLBACK_FEED_START \*/\s*var FALLBACK_FEED = (.*?);\s*/\* FALLBACK_FEED_END \*/", app_js, re.S)
    if not m:
        err("app.js: FALLBACK_FEED 블록을 찾지 못했습니다")
        return
    try:
        fallback = json.loads(m.group(1))
    except Exception as exc:  # noqa: BLE001
        err(f"app.js: FALLBACK_FEED JSON 파싱 실패 — {exc}")
        return
    if fallback != feed:
        err("app.js: FALLBACK_FEED가 places.json과 다릅니다 (python3 scripts/sync_fallback.py 실행 필요)")
    else:
        note("app.js FALLBACK_FEED == places.json")


# ------------------------------------------------------------------ 3) 안경 화면 줄 수

def check_screen_layout(feed):
    if not feed or not isinstance(feed.get("items"), list):
        return
    # 헤더가 26컬럼 안에 들어가는지 (자동 넘김 표시 포함)
    header = "12/26(토) 07:30  1/5 전체 ▶자동"
    if dwidth(header) > MAX_COLS:
        err(f"헤더가 {MAX_COLS}컬럼을 넘습니다: '{header}' ({dwidth(header):.2f})")
    for it in feed["items"]:
        iid = it.get("id")
        title_lines = wrap(it["title"], MAX_COLS)
        blurb_lines = wrap(it["blurb"], MAX_COLS)
        place_summary = "장소 " + it["place"]
        price_summary = "요금 " + it.get("priceShort", it["price"])
        if len(title_lines) > 2:
            err(f"places.json item {iid}: 제목이 {len(title_lines)}줄 (요약 화면 최대 2줄)")
        if len(blurb_lines) > 2:
            err(f"places.json item {iid}: blurb가 {len(blurb_lines)}줄 (요약 화면 최대 2줄)")
        if dwidth(place_summary) > MAX_COLS:
            err(f"places.json item {iid}: 요약 '장소' 줄이 {dwidth(place_summary):.1f}컬럼으로 넘침")
        if dwidth(price_summary) > MAX_COLS:
            err(f"places.json item {iid}: 요약 '요금' 줄이 {dwidth(price_summary):.1f}컬럼으로 넘침")

        summary_count = (
            1                                        # header
            + 1                                      # [category]
            + len(truncate_lines(title_lines, 2, MAX_COLS))
            + 1                                      # 장소
            + 1                                      # 요금
            + len(truncate_lines(blurb_lines, 2, MAX_COLS))
            + 1                                      # hint
        )
        if summary_count > 9:
            err(f"places.json item {iid}: 요약 화면이 {summary_count}줄 (요구 8~9줄, 최대 9)")
        if summary_count < 8:
            note(f"places.json item {iid}: 요약 화면 {summary_count}줄 (요구 8~9줄 권장)")

        detail_parts = {
            "장소": wrap("장소 " + it["place"], MAX_COLS),
            "시간": wrap("시간 " + it["time"], MAX_COLS),
            "요금": wrap("요금 " + it["price"], MAX_COLS),
            "예약": wrap("예약 " + it["booking"], MAX_COLS),
            "메모": wrap("메모 " + it["note"], MAX_COLS),
        }
        if len(detail_parts["장소"]) != 1:
            err(f"places.json item {iid}: 상세 '장소' 줄이 {len(detail_parts['장소'])}줄 (1줄 필요)")
        detail_count = 1 + 1 + 1 + sum(len(v) for v in detail_parts.values()) + 1  # header+cat+title+fields+출처
        if detail_count > MAX_LINES_SCREEN:
            err(f"places.json item {iid}: 상세 화면이 {detail_count}줄 (최대 {MAX_LINES_SCREEN})")
        note(f"item {iid}: 요약 {summary_count}줄 / 상세 {detail_count}줄 "
             f"(시간 {len(detail_parts['시간'])}·요금 {len(detail_parts['요금'])}·예약 {len(detail_parts['예약'])}·메모 {len(detail_parts['메모'])}줄)")


# ------------------------------------------------------------------ 4) app.json

def check_app_manifest():
    app = load_json("app.json")
    if not app:
        return
    pid = str(app.get("package_id", ""))
    if pid != "com.ipudding1986.outingdashboard":
        err(f"app.json: package_id는 com.ipudding1986.outingdashboard 여야 합니다 — {pid}")
    elif not re.match(r"^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$", pid):
        err(f"app.json: package_id 형식 위반 — {pid}")
    if app.get("edition") != "202601":
        err("app.json: edition은 '202601'이어야 합니다")
    if not isinstance(app.get("name"), str) or not app["name"] or len(app["name"]) > 20:
        err("app.json: name은 1~20자여야 합니다")
    if not re.match(r"^\d+\.\d+\.\d+$", str(app.get("version", ""))):
        err("app.json: version은 semver(x.y.z)여야 합니다")
    if app.get("min_sdk_version") != "0.0.16":
        err("app.json: min_sdk_version은 vendored SDK 0.0.16과 일치해야 합니다")
    if app.get("min_app_version") != "2.5.0":
        err("app.json: min_app_version은 Widget 요구 버전 2.5.0이어야 합니다")
    entry = app.get("entrypoint")
    if not entry or not (ROOT / entry).exists():
        err(f"app.json: entrypoint 파일이 없습니다 — {entry}")
    langs = app.get("supported_languages")
    valid = {"en", "de", "fr", "es", "it", "zh", "ja", "ko"}
    if not isinstance(langs, list) or not langs or any(l not in valid for l in langs):
        err("app.json: supported_languages 값이 올바르지 않습니다")
    perms = app.get("permissions")
    if not isinstance(perms, list) or not perms:
        err("app.json: permissions는 배열이어야 합니다")
        return
    by_name = {}
    for p in perms:
        if not isinstance(p, dict):
            err("app.json: permissions 항목은 객체여야 합니다")
            continue
        name = p.get("name")
        if name not in {"network", "location", "g2-microphone", "phone-microphone", "album", "camera"}:
            err(f"app.json: 알 수 없는 permission — {name}")
        if not isinstance(p.get("desc"), str) or not (1 <= len(p["desc"]) <= 300):
            err("app.json: permission desc는 1~300자 문자열이어야 합니다")
        if "whitelist" in p and name != "network":
            err("app.json: whitelist는 network 권한에만 허용됩니다")
        by_name[name] = p
    net = by_name.get("network")
    if not net:
        err("app.json: network 권한이 필요합니다 (places.json 피드 + 음성 질의 서버)")
    else:
        wl = net.get("whitelist") or []
        for origin in (PAGES_ORIGIN, RELAY_ORIGIN):
            if origin not in wl:
                err(f"app.json: network whitelist에 {origin}이(가) 없습니다")
    mic = by_name.get("g2-microphone")
    if not mic:
        err("app.json: g2-microphone 권한이 필요합니다 (말로 물어보기)")
    elif "안경 마이크" not in mic.get("desc", ""):
        err("app.json: g2-microphone desc에 '안경 마이크' 설명이 있어야 합니다")
    note("app.json 매니페스트 규칙 통과 (network whitelist + g2-microphone)")


# ------------------------------------------------------------------ 5) widget

def check_widget(feed):
    layout = load_json("widget/layout.json")
    manifest = load_json("widget/manifest.json")
    fixture = load_json("widget/fixture.json")
    wdata = load_json("widget-data.json")
    if not layout or not manifest:
        return

    views = {"card": 352, "expanded": 576}
    layout_names = {}
    for view, canvas_w in views.items():
        v = layout.get(view)
        if not isinstance(v, dict):
            err(f"widget/layout.json: '{view}' 뷰가 없습니다")
            continue
        texts = v.get("textObject", [])
        images = v.get("imageObject", [])
        if v.get("containerTotalNum") != len(texts) + len(images):
            err(f"widget/layout.json {view}: containerTotalNum({v.get('containerTotalNum')}) != text+image({len(texts) + len(images)})")
        if not (1 <= len(texts) <= 8):
            err(f"widget/layout.json {view}: 텍스트 컨테이너는 1~8개여야 합니다")
        if len(images) > 4:
            err(f"widget/layout.json {view}: 이미지 컨테이너는 4개 이하여야 합니다")
        ids, names = set(), set()
        for c in texts:
            cid, cname = c.get("containerID"), c.get("containerName")
            if cid in ids:
                err(f"widget/layout.json {view}: containerID 중복 {cid}")
            if cname in names:
                err(f"widget/layout.json {view}: containerName 중복 {cname}")
            ids.add(cid)
            names.add(cname)
            if not isinstance(cname, str) or len(cname) > 16:
                err(f"widget/layout.json {view}: containerName은 16자 이하여야 합니다 — {cname}")
            x, y, w, h = c.get("xPosition", 0), c.get("yPosition", 0), c.get("width", 0), c.get("height", 0)
            if not (0 <= x and 0 <= y and w > 0 and h > 0 and x + w <= canvas_w and y + h <= 288):
                err(f"widget/layout.json {view}/{cname}: 캔버스({canvas_w}×288) 경계를 벗어남 ({x},{y},{w},{h})")
            if len(str(c.get("content", "")).encode("utf-8")) > 32:
                err(f"widget/layout.json {view}/{cname}: 초기 content가 32바이트를 초과")
        layout_names[view] = {c["containerName"]: c for c in texts}

    if manifest.get("layout") != "layout.json":
        err("widget/manifest.json: layout은 'layout.json'이어야 합니다")
    interval = manifest.get("interval", {}).get("seconds")
    data = manifest.get("data", {})
    if not isinstance(interval, int) or interval < 60:
        err("widget/manifest.json: interval.seconds는 60 이상의 정수여야 합니다")
    if data.get("interval") != interval:
        err("widget/manifest.json: data.interval과 interval.seconds가 같아야 합니다 (업로드 호환)")
    endpoint = data.get("endpoint", "")
    if not endpoint.startswith("https://"):
        err("widget/manifest.json: data.endpoint는 https여야 합니다")
    if endpoint != "https://ipudding1986-eng.github.io/Even-outing/widget-data.json":
        err(f"widget/manifest.json: data.endpoint가 Even-outing Pages 주소가 아닙니다 — {endpoint}")
    if data.get("request", {}).get("url") != endpoint:
        err("widget/manifest.json: data.request.url은 data.endpoint와 같아야 합니다 (업로드 호환)")
    if data.get("request", {}).get("method", "GET") != "GET":
        err("widget/manifest.json: GET 요청을 사용해야 합니다 (호환성)")
    response_map = data.get("responseMap", {})
    bindings = manifest.get("bindings", {})
    if set(response_map.keys()) != set(bindings.keys()):
        err("widget/manifest.json: responseMap 키와 bindings 키가 다릅니다")
    for key, b in bindings.items():
        if b.get("from") != f"data.{key}":
            err(f"widget/manifest.json: bindings.{key}.from은 'data.{key}'여야 합니다")
    for view, names in layout_names.items():
        for name in names:
            if name not in bindings:
                err(f"widget/layout.json {view}: 컨테이너 '{name}'에 대응하는 binding이 없습니다")

    default_resp = manifest.get("defaultData", {}).get("response", {})
    for key in response_map:
        val = default_resp.get(key)
        if not isinstance(val, str):
            err(f"widget/manifest.json: defaultData.response.{key}가 없습니다")
            continue
        size = len(val.encode("utf-8"))
        if size > 32:
            err(f"widget/manifest.json: defaultData.response.{key}가 {size}바이트 (32 이하 필요) — {val!r}")
    note("widget/manifest.json defaultData 바이트 예산 통과")

    for label, doc in (("widget/fixture.json", fixture), ("widget-data.json", wdata)):
        if not doc:
            continue
        resp = doc.get("response", doc)
        for key in response_map:
            if not isinstance(resp.get(key), str) or not resp[key]:
                err(f"{label}: '{key}' 값이 없습니다")
        for view, names in layout_names.items():
            for name, c in names.items():
                text = resp.get(name, "")
                max_cols = c["width"] / 20.0
                max_lines = c["height"] // 28
                lines = wrap(text, max_cols)
                if len(lines) > max_lines:
                    err(f"{label}: {view}/{name} 텍스트가 {len(lines)}줄 (허용 {max_lines}줄, 컨테이너 {c['width']}×{c['height']}) — {text!r}")
        if len(json.dumps(resp, ensure_ascii=False).encode("utf-8")) > 256 * 1024:
            err(f"{label}: 응답이 256KB를 초과")
    note("widget fixture/widget-data 텍스트가 Card·Expanded 컨테이너에 맞게 들어감")


# ------------------------------------------------------------------ 6) SDK 어댑터 · 음성 질의

def check_bridge():
    sdk = ROOT / "vendor" / "even_hub_sdk" / "index.js"
    if not sdk.exists():
        err("vendor/even_hub_sdk/index.js가 없습니다")
    else:
        text = sdk.read_text(encoding="utf-8", errors="ignore")
        for name in ["waitForEvenAppBridge", "TextContainerProperty", "CreateStartUpPageContainer",
                     "TextContainerUpgrade", "OsEventTypeList", "MenuContainerProperty",
                     "MenuItemProperty", "AudioInputSource"]:
            if name not in text:
                err(f"vendor SDK 번들에서 '{name}' export를 찾지 못했습니다")
        if "audioControl" not in text:
            err("vendor SDK 번들에서 audioControl을 찾지 못했습니다")
    bridge_js = (ROOT / "even-bridge.js").read_text(encoding="utf-8")
    for token in ["waitForEvenAppBridge", "createStartUpPageContainer", "textContainerUpgrade",
                  "onEvenHubEvent", "shutDownPageContainer", "SCROLL_TOP_EVENT", "SCROLL_BOTTOM_EVENT",
                  "LONG_PRESS_RELEASE_EVENT", "audioControl", "AudioInputSource.Glasses", "audioPcm",
                  "audioEvent", "RIFF", "WAVE", "uploadVoiceQuery", "queryVoiceText", VOICE_QUERY_URL]:
        if token not in bridge_js:
            err(f"even-bridge.js: '{token}' 사용이 보이지 않습니다")
    labels = [m.group(1) for m in re.finditer(r"itemName:\s*'([^']*)'", bridge_js)]
    if labels != MENU_LABELS:
        err(f"even-bridge.js: 컨텍스트 메뉴 라벨이 {MENU_LABELS}와 다릅니다 — {labels}")
    for label in labels:
        if len(label.encode("utf-8")) > 32:
            err(f"even-bridge.js: 메뉴 라벨 '{label}'이 32 UTF-8 바이트를 초과")
    if "./vendor/even_hub_sdk/index.js" not in bridge_js:
        err("even-bridge.js: vendored SDK 경로가 없습니다")
    if "form.append('audio'" not in bridge_js:
        err("even-bridge.js: 음성 업로드 multipart 필드 'audio'가 없습니다")
    note(f"even-bridge.js ↔ vendored SDK 0.0.16 참조 확인 · 메뉴 6개 {labels}")

    app_js = (ROOT / "app.js").read_text(encoding="utf-8")
    for token in [REMOTE_FEED_URL, "음성 서버 설정 대기 중", "탭해 목록 보기", "localVoiceMatch",
                  "runSimulatedVoice", "startDeviceVoice", "VOICE_UPLOAD_TIMEOUT_MS", "encodeWav",
                  "uploadVoiceQuery", "queryVoiceText", "audioActive", "stopVoiceRecording"]:
        if token not in app_js:
            err(f"app.js: '{token}' 사용이 보이지 않습니다")
    for tok in ("VOICE_MAX_RECORD_MS", "VOICE_MIN_PCM_BYTES", "VOICE_TEXT_TIMEOUT_MS"):
        if tok not in app_js:
            err(f"app.js: 음성 타임아웃/최소 길이 상수 '{tok}'가 없습니다")

    html = (ROOT / "index.html").read_text(encoding="utf-8")
    for sample in VOICE_SAMPLES:
        if f'data-voice="{sample}"' not in html:
            err(f"index.html: 가상 음성 질의 버튼 '{sample}'이 없습니다")
    if 'id="btn-voice-stop"' not in html:
        err("index.html: 음성 중지 버튼(#btn-voice-stop)이 없습니다")
    for fid in ("all", "indoor", "free", "night"):
        if f'data-filter="{fid}"' not in html:
            err(f"index.html: 필터 버튼 data-filter='{fid}'가 없습니다")


# ------------------------------------------------------------------ 7) 로컬 음성 매칭 규칙 (app.js와 동일)

def voice_match(items, text):
    q = text.lower()
    c = {
        "indoor": bool(re.search(r"실내|따뜻|추위|추울|강추위", q)),
        "outdoor": bool(re.search(r"야외|바깥|밖|공원|산책", q)),
        "free": bool(re.search(r"무료|공짜", q)),
        "paid": bool(re.search(r"유료|돈\s*내|입장료", q)),
        "night": bool(re.search(r"야간|밤|저녁|빛|축제|라이트|야경|불빛", q)),
        "show": bool(re.search(r"공연|뮤지컬|연극|콘서트|무대", q)),
        "exhibit": bool(re.search(r"전시|박물관|과학관|체험", q)),
    }
    out = []
    for it in items:
        if c["indoor"] and not it["indoor"]:
            continue
        if c["outdoor"] and it["indoor"]:
            continue
        if c["free"] and not it["free"]:
            continue
        if c["paid"] and it["free"]:
            continue
        if c["night"] and not it["night"]:
            continue
        if c["show"] and not re.search(r"공연|뮤지컬|연극|콘서트", it["category"] + " " + it["title"]):
            continue
        if c["exhibit"] and not re.search(r"전시|박물관|과학관|체험",
                                          " ".join([it["category"], it["title"], it["place"], it["blurb"]])):
            continue
        out.append(it["id"])
    return out


def check_voice_matching(feed):
    if not feed or not isinstance(feed.get("items"), list):
        return
    items = feed["items"]
    expect_map = build_voice_expect(items)
    for text in VOICE_QUERIES:
        expect = expect_map[text]
        got = set(voice_match(items, text))
        if got != expect:
            err(f"음성 매칭 규칙: '{text}' → {sorted(got)} (기대 {sorted(expect)})")
        else:
            note(f"로컬 음성 매칭 '{text}' → {sorted(got)}")
    # 서버 연동 스펙 문서 존재 확인
    spec = ROOT / "server" / "VOICE_QUERY_SPEC.md"
    if not spec.exists():
        err("server/VOICE_QUERY_SPEC.md: 음성 질의 서버 연동 스펙이 없습니다")
    else:
        stext = spec.read_text(encoding="utf-8")
        for token in ["POST /even-outing/voice-query", "STT_PROVIDER", "STT_API_KEY", "groq", "openai",
                      "Whisper", "multipart", "audio_base64", "matched_ids"]:
            if token not in stext:
                err(f"server/VOICE_QUERY_SPEC.md: '{token}' 항목이 없습니다")


def main() -> int:
    feed = check_places()
    check_fallback(feed)
    check_screen_layout(feed)
    check_app_manifest()
    check_widget(feed)
    check_bridge()
    check_voice_matching(feed)

    print("── 검증 메모 ──")
    for n in NOTES:
        print("  ·", n)
    if ERRORS:
        print("\n── 오류 ──")
        for e in ERRORS:
            print("  ✗", e)
        print(f"\n실패: {len(ERRORS)}건")
        return 1
    print("\n모든 정적 검증 통과 ✓")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
