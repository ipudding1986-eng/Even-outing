# 🗺️ Even G2 오늘 갈 만한 곳 대시보드 (MVP + 음성 질의)

Even Realities **G2** 스마트 안경(576×288 단색 그린 마이크로 LED)에서 오늘(2026-12-26 토) 서울에서
**갈 만한 곳 5곳(주요 행사·가족 나들이)**을 한 곳씩 넘기며 보고, **말로 물어보면**(예: "실내 무료 추천")
조건에 맞는 곳만 걸러서 보여 주는 대시보드입니다.

기존 뉴스 대시보드(`/workspace/even-g2-news-dashboard/`, `ipudding1986-eng/Even`)와는 별개의 독립 프로젝트이며,
그쪽 무빌드 정적 구조·vendored SDK(`@evenrealities/even_hub_sdk` 0.0.16)·스크립트 패턴·576×288 레이아웃만 재사용했습니다.

## 구성

| 구성 | 파일 | 하는 일 |
| --- | --- | --- |
| ① 장소 피드 | `places.json` | 2026-12-26(토) 강추위(-13°C~-6°C) 실내 위주 4곳 + 야간 축제 1곳 (확인된 정보만) |
| ② Plugin (스크롤 리더) | `index.html` `styles.css` `app.js` `even-bridge.js` | 브라우저 576×288 프리뷰 + Even Hub WebView에서 G2 안경 화면 표시 |
| ③ 음성 질의 | `even-bridge.js` `app.js` `server/` | 컨텍스트 메뉴 '말로 물어보기' → G2 마이크 녹음 → WAV → `POST /even-outing/voice-query` → 조건 매칭 필터 |
| ④ Widget (대시보드) | `widget/manifest.json` `widget/layout.json` `widget/fixture.json` + `widget-data.json` | 안경 Dashboard에 오늘의 1순위 장소를 표시 (Card 352×288 · Expanded 576×288) |

무빌드(no-build) 정적 구조입니다. `index.html`을 열기만 하면 프리뷰가 돌고, 그대로 GitHub Pages에 올려도 됩니다.

---

## 1. 폴더 구조

```
even-g2-outing-dashboard/
├── index.html              # 프리뷰 + Even Hub Plugin 진입점 (app.json entrypoint)
├── styles.css              # 576×288 모노 그린 안경 화면 + 음성 패널 스타일
├── app.js                  # 상태·레이아웃(줄바꿈/말줄임)·필터·입력·자동 넘김·음성 질의 UX·로컬 매칭
├── even-bridge.js          # Even Hub SDK(0.0.16) 어댑터 + G2 마이크 캡처·WAV 인코딩·음성 질의 업로드
├── places.json             # 오늘의 5곳 (단일 데이터 원본)
├── widget-data.json        # Widget 엔드포인트 응답 (GitHub Pages 정적 JSON)
├── app.json                # Even Hub 매니페스트 (package_id, network + g2-microphone 권한)
├── package.json            # 스크립트·SDK 버전 고정(무빌드, npm install 불필요)
├── widget/
│   ├── manifest.json       # Widget 데이터 요청·바인딩·기본값 (interval 60초, Pages widget-data.json)
│   ├── layout.json         # Card(352×288) / Expanded(576×288) 텍스트 컨테이너 배치
│   └── fixture.json        # Add Widget 카드용 샘플 응답
├── vendor/even_hub_sdk/    # npm @evenrealities/even_hub_sdk@0.0.16 dist/index.js vendoring (MIT)
├── scripts/
│   ├── sync_fallback.py    # places.json → app.js 내장 FALLBACK_FEED 동기화
│   ├── make_widget_data.py # places.json 첫 장소 → widget-data.json / widget/fixture.json
│   ├── validate.py         # JSON·줄 수·권한·Widget 치수·음성 매칭 규칙 등 정적 검증
│   └── build_dist.py       # evenhub pack용 dist/ 생성
├── server/
│   ├── VOICE_QUERY_SPEC.md         # ai-office-relay 음성 질의 엔드포인트 연동 스펙
│   ├── even_outing_voice.py        # FastAPI 라우터 참고 구현 (relay에 아직 푸시 안 함)
│   └── test_even_outing_voice.py   # 참고 구현 pytest (10 tests)
├── .gitignore
└── README.md
```

---

## 2. 브라우저 프리뷰 실행

```bash
# 방법 A — 그냥 열기: index.html 더블클릭 (file://)
#   fetch('./places.json')가 막히면 app.js 내장 FALLBACK_FEED(같은 5곳)로 동작합니다.

# 방법 B — 정적 서버 (권장)
cd even-g2-outing-dashboard
python3 -m http.server 5173
# 브라우저에서 http://localhost:5173
```

- 안경 캔버스는 정확히 **576×288 px**, 배경 검정 + 초록빛 4bit 그레이스케일 톤, 줄높이 27px(안경 폰트 메트릭).
- 창이 좁으면 캔버스가 자동으로 비율 축소됩니다.

### 조작

| 동작 | 브라우저 프리뷰 | Even G2 (Plugin) |
| --- | --- | --- |
| 다음 장소 | `→` `↓` `Space` · 마우스 휠 아래 · **다음** 버튼 | 스와이프 다운(SCROLL_BOTTOM) |
| 이전 장소 | `←` `↑` · 마우스 휠 위 · **이전** 버튼 | 스와이프 업(SCROLL_TOP) |
| 요약 ↔ 상세 | `Enter` · 캔버스 클릭 · **상세 보기** 버튼 | **탭** |
| 필터 (전체 5곳 / 실내만 / 무료만 / 야간축제) | `1`~`4` · 필터 버튼 | **컨텍스트 메뉴(탭 후 롱 프레스)** |
| 자동 넘김 토글 (10초) | `A` · **자동 넘김** 버튼 | **롱 프레스 릴리스** · 컨텍스트 메뉴 **자동 넘김** |
| 말로 물어보기 | 🎤 가상 음성 질의 버튼 | 컨텍스트 메뉴 **말로 물어보기** → 말하기 → **탭**으로 중지 |
| 음성 녹음 취소 | — | **스와이프** / `Esc` |
| 종료 | — | **더블 탭** (시스템 확인 다이얼로그) |
| 원문 열기 | **원문 열기 ↗** 버튼 | (안경 상세 화면엔 `출처` 도메인만 표시) |

- 헤더 줄: `MM/DD(요일) HH:MM  n/전체 필터` (자동 넘김 ON이면 `▶자동`). 예: `12/26(토) 07:30  1/5 전체`.
- **요약 화면(8줄)**: `[카테고리]` → 제목(1줄) → `장소` → `요금` → 한줄 설명(2줄) → `탭:상세 · 스와이프:다음`.
- **상세 화면(9~10줄)**: `[카테고리]` → 제목 1줄 → `장소` → `시간` → `요금` → `예약` → `메모` → `출처`.
- 컨텍스트 메뉴(6개, 각 32 UTF-8 바이트 이하): `전체 5곳` `실내만` `무료만` `야간축제` `자동 넘김` `말로 물어보기`.

---

## 3. 오늘(2026-12-26 토) 데이터 5곳

서울 강서구 화곡동 기준 강추위(최저 -13°C, 최고 -6°C 예보)라 **실내 위주 4곳 + 대표 야간 축제 1곳**으로 구성했습니다.
확인된 정보만 실었고, 확인되지 않은 것(회차·대기 시간, 방문 당일 예약 상태 등)은 **'사전 확인 필요'**로 표기했습니다.

| # | 카테고리 | 장소 | 시간 | 요금 | 출처 |
| --- | --- | --- | --- | --- | --- |
| 1 | 실내·공연 | 크리스마스 가족뮤지컬 〈산타와 루돌프〉 · 목동 한국방송회관 2층 코바코홀 (양천구 목동동로 233) | 12/2~12/27 · 토 11:00·13:00·15:00 (60분) | 24개월 이상 · 전석 40,000원 (할인 18,000~22,000원) · 예스24 예매 · 3시간 무료 주차(매표소 등록) · **내일(12/27) 마지막 날** | https://popga.co.kr/content/magazine/648 |
| 2 | 실내·무료 | 안데르센 인사이드 아웃: 로봇과 동화의 만남 · 서울로봇인공지능과학관 4층 (도봉구) | 2026/12/11~2027/9/30 · 주말 운영 | 전 연령 · 무료 · 주말 4층 키오스크 현장 접수 · 협동로봇 동화 인형극·로봇 게임 체험 · 회차·대기 시간 사전 확인 필요 | https://injoys.com/ko/articles/seoul-december-weekend-light-festival-sky-deck-exhibitions |
| 3 | 실내·무료 | 나무의 비밀 (어린이박물관) · 서울공예박물관 교육동 3층 (종로구 율곡로3길 4) | 2026/11/3~2027/9/19 · 회차 10:00/13:10/14:50/16:30 (80분) | 2017~2023년생 어린이와 보호자 · 무료 · 온라인 사전 예약 필수 · 일반 주차장 없음 | https://popga.co.kr/content/magazine/648 |
| 4 | 실내·무료 | 특별전시: 아기 매머드 디마와 빙하기 탐험 · 서울백제어린이박물관 (송파구) | 2026/11/17~2027/3/7 · 주말 회차별 관람 | 전 연령 · 무료 · 회차별 관람 여부·예약 상태 방문 전 확인 필요 | https://eollanote.com/outing/2026-12 |
| 5 | 야간·무료 | 2026 서울빛초롱축제 & 서울라이트 광화문 · 청계천(청계광장~삼일교)·광화문광장 (종로구) | 빛초롱 12/11~1/31 18:00~23:00 · 서울라이트 12/11~1/10 | 전 연령 · 무료 · 강추위(-10°C 안팎) 방한 필수 · 저녁 6시 점등 | https://www.seoul.go.kr/thismteventfstvl/list.do |

필터 플래그: `indoor` = 1~4, `free` = 2~5, `night` = 5 → 실내만 4곳 / 무료만 4곳 / 야간축제 1곳.

### `places.json` 스키마

```json
{
  "date": "2026-12-26", "weekday": "토",
  "label": "12월 26일(토) 오늘 갈 만한 곳 5곳",
  "updated": "2026-12-26T07:30:00+09:00",
  "weather": "강서구 화곡동 강추위 · 최저 -13°C / 최고 -6°C",
  "note": "강추위 예보로 실내 위주 + 대표 야간 축제 1곳. 미확인 사항은 사전 확인 필요.",
  "items": [
    { "id": 1, "category": "실내·공연", "title": "…", "shortTitle": "…",
      "place": "…", "address": "…", "time": "…", "price": "…", "priceShort": "…",
      "booking": "…", "note": "…", "blurb": "…",
      "source": "popga.co.kr", "link": "https://…",
      "indoor": true, "free": false, "night": false }
  ]
}
```

`places.json`이 단일 원본입니다. 고친 뒤:

```bash
python3 scripts/sync_fallback.py      # app.js 내장 폴백 갱신 (file://·오프라인 대비)
python3 scripts/make_widget_data.py   # widget-data.json + widget/fixture.json
python3 scripts/validate.py           # 정적 검증 (줄 수·권한·Widget·음성 규칙)
```

---

## 4. 🎤 음성 질의 — "이븐아, 오늘 갈 만한 곳 알려줘"

정민님이 승인한 **앱 내 안경 마이크(`g2-microphone`) 음성 질의** 흐름을 넣었습니다.

### 안경(Even Hub Plugin)에서

1. **컨텍스트 메뉴 → 말로 물어보기**
2. `bridge.audioControl(true, AudioInputSource.Glasses)`로 G2 4-mic 캡처 시작.
   `onEvenHubEvent`의 `event.audioEvent.audioPcm`(PCM 16 kHz · signed 16-bit LE · mono)를 누적.
   최대 **6초** 자동 중지, **탭**으로 중지하고 질문 전송, **스와이프**로 취소.
3. `audioControl(false)` → `EvenBridge.encodeWav(pcm, 16000)`로 **RIFF/WAVE 44바이트 헤더 + PCM** 인코딩.
4. `EvenBridge.uploadVoiceQuery(wav)` → `POST https://ai-office-relay-wp3y.onrender.com/even-outing/voice-query`
   (`multipart/form-data`, 필드 `audio`=voice.wav, 타임아웃 20초 — Render 무료 슬립 대비).
5. 200 `ok:true` → **음성 결과 화면**(들은 말 + 매칭 목록) → **탭** → 음성 필터가 적용된 목록(`…/3 음성`).
6. 서버가 아직 **STT_API_KEY 미설정(503)** 이거나 502/504/네트워크 오류·타임아웃이면 안경 화면에

   ```
   12/26(토) 07:35  음성 질의
   음성 서버 설정 대기 중
   탭해 목록 보기
   ```

   로 폴백합니다. **탭**하면 이전 목록으로 돌아가고 앱은 멈추지 않습니다. 이때도 컨텍스트 메뉴의
   `전체 5곳 / 실내만 / 무료만 / 야간축제` 필터는 그대로 동작합니다.
7. 마이크를 열지 못하거나(`마이크를 열지 못했어요`) 0.2초 미만 녹음이면(`잘 못 들었어요 / 다시 말하거나 탭해 목록 보기`) 같은 폴백 화면으로 안내합니다.

### 웹 프리뷰에서 (가상 음성 질의)

`index.html`의 **🎤 가상 음성 질의** 패널에 예시 버튼 4개가 있습니다:
`“실내 무료 추천”` `“아이랑 공연”` `“야간 빛축제”` `“무료 전시”`.

- 누르면 안경과 같은 흐름을 흉내 냅니다: **듣고 있어요…(1.5초) → 음성을 알아듣는 중… → 결과 화면 → 탭/Enter로 필터된 목록**.
  녹음 중에는 **■ 중지하고 묻기** 버튼이 나타나 즉시 중지를 시험할 수 있습니다.
- 같은 텍스트를 서버에 `{ "text": … }`로 보내 보는데, 서버가 없거나 503/실패하면
  **로컬 키워드 매칭**(서버와 같은 규칙, `app.js`의 `localVoiceMatch`)으로 폴백해 결과 화면에
  `실내·무료 3곳을 찾았어요 (로컬 매칭)`처럼 표시합니다.

### 키워드/조건 매칭 (서버·로컬 동일)

| 조건 | 키워드 | 규칙 |
| --- | --- | --- |
| `indoor` | 실내, 따뜻, 추위, 강추위 | `indoor == true` |
| `outdoor` | 야외, 바깥, 밖, 공원, 산책 | `indoor == false` |
| `free` / `paid` | 무료, 공짜 / 유료, 입장료 | `free == true` / `false` |
| `night` | 야간, 밤, 저녁, 빛, 축제, 라이트, 야경 | `night == true` |
| `show` | 공연, 뮤지컬, 연극, 콘서트, 무대 | category+title에 포함 |
| `exhibit` | 전시, 박물관, 과학관, 체험 | category+title+place+blurb에 포함 |
| `kid` / `nearby` (소프트) | 아이, 딸, 어린이, 가족 / 근처, 목동, 화곡, 강서, 양천 | 제외하지 않고 우선순위만 |

현재 데이터 기준: `실내 무료 추천`→[2,3,4] · `아이랑 공연`→[1] · `야간 빛축제`→[5] · `무료 전시`→[2,3,4].

### 서버 연동 스펙

**`server/VOICE_QUERY_SPEC.md`** 에 엔드포인트·요청/응답 JSON·오류 코드·환경변수(`STT_PROVIDER` = `groq`|`openai`,
`STT_API_KEY`, 없으면 503 `stt_not_configured`), Whisper 호출 방식, relay에 붙이는 최소 단계를 정리했습니다.
참고 구현 `server/even_outing_voice.py`(FastAPI 라우터)와 테스트 `server/test_even_outing_voice.py`도 포함합니다.
이번 작업에서는 `ipudding1986-eng/ai-office-relay`에 **푸시하지 않았습니다** — 준비되면 스펙 §7 절차로 옮기면 됩니다.

> **호환 메모 (2026-12-26 07:32 확인)**: 로컬 `/workspace/ai-office-relay/main.py`의 아직 커밋되지 않은 변경분에
> `POST /even-outing/voice-query`(Groq `whisper-large-v3-turbo`, `GROQ_API_KEY` 환경변수, 키 없으면 503)가
> 이미 들어 있고 응답 필드가 이 앱과 같습니다 → 클라이언트 수정 없이 연동됩니다. 같은 파일에
> `GET /even-outing-widget`(1분 회전, 같은 `date/time/index/title/place/summary` 스키마)도 있습니다.
> 자세한 내용은 `server/VOICE_QUERY_SPEC.md` §8.

---

## 5. Widget

- `widget/manifest.json`: 60초마다 `GET https://ipudding1986-eng.github.io/Even-outing/widget-data.json`
  (responseMap/bindings: `date` `time` `index` `title` `place` `summary`; defaultData 각 32 UTF-8 바이트 이하).
- `widget/layout.json`: Card(352×288, 16컬럼) / Expanded(576×288, 26.4컬럼) 각각 텍스트 6개
  (`date` `time` `index` `title` `place` `summary`).
- `widget-data.json`·`widget/fixture.json`: 1순위 장소(가족뮤지컬 산타와 루돌프)를 컨테이너에 맞게 다듬은 응답.
  (정적 JSON이라 시각 문구는 `07:30 기준`으로 고정 — 1분 회전이 필요하면 뉴스 대시보드처럼 relay 라우트로 확장.)

---

## 6. `.ehpk` / `.zip` 패키지

```bash
python3 scripts/build_dist.py          # dist/ 11개 파일
npx @evenrealities/evenhub-cli@0.3.2 pack app.json dist -o even-g2-outing-dashboard.ehpk --sdk-ver 0.0.16
```

이 작업에서 CLI **0.3.2**로 실제 패키징했습니다:

- **v0.1.1 (2026-12-26, 저장소 이름 `Even-outing` 반영)** — `/workspace/even-g2-outing-dashboard-v0.1.1.ehpk` — **83,380 bytes**, `package_id` `com.ipudding1986.outingdashboard`, version `0.1.1`, min_app_version `2.5.0`, warnings `[]`, ok `true`
  - SHA-256 `1a7923d7a622f7060a5b35f582564ae04bd049706abd0c24fea433116803a05c`
  - `app.js` `REMOTE_FEED_URL`·`widget/manifest.json` endpoint가 `…/Even-outing/…`로 수정된 패키지
- v0.1.0 (같은 날 오전 첫 패키지, `/workspace/even-g2-outing-dashboard.ehpk`) — 83,385 bytes, SHA-256 `5217f5adced0ef0d4356bf90c1356353bf2a9baf3f6fdcd14944123f5e78ac86` — **저장소 이름이 `Even-Outing`(대문자 O) 플레이스홀더이던 시절 빌드라 피드·Widget 주소가 404가 됩니다. v0.1.1로 올려 주세요.**
- `/workspace/even-g2-outing-dashboard.zip` — v0.1.0 소스 압축본 · `/workspace/even-g2-outing-dashboard-v0.1.1.zip` — v0.1.1 소스 압축본 (둘 다 `.git`, `dist`, caches 제외)

Even Hub 계정 로그인·업로드는 하지 않았습니다.

### 배포 주소 (저장소: `ipudding1986-eng/Even-outing`)

- 저장소: <https://github.com/ipudding1986-eng/Even-outing> (Public, 정민님이 2026-12-26 07:35 KST 생성)
- Pages: <https://ipudding1986-eng.github.io/Even-outing/>
- 피드: `…/Even-outing/places.json` · Widget: `…/Even-outing/widget-data.json`

`app.js`의 `REMOTE_FEED_URL`·`app.json` network whitelist·`widget/manifest.json` endpoint가 이 주소(저장소 이름 `Even-outing`, 소문자 o)로 맞춰져 있습니다.
Pages가 아직 없으면 앱은 번들된 `places.json`/내장 폴백으로 그대로 동작합니다.

1. (완료) 저장소 생성 → `git remote add origin https://github.com/ipudding1986-eng/Even-outing.git && git push -u origin main` (2026-12-26, `main` 커밋 `161ef2f` → `dbd53a3`)
2. (정민님 직접 설정 필요) Pages: <https://github.com/ipudding1986-eng/Even-outing/settings/pages> → Build and deployment → Source: `Deploy from a branch` → Branch: `main` / `/ (root)` → Save
   - 2026-12-26 Pages 활성화 API(`POST repos/ipudding1986-eng/Even-outing/pages`)를 1회 시도했으나 GitHub 연결 권한 제한 **403 `Resource not accessible by integration`**으로 막혀 화면에서 직접 켜야 합니다.
3. 확인: `https://ipudding1986-eng.github.io/Even-outing/` · `…/places.json` · `…/widget-data.json`
4. (음성 질의 서버까지 켤 때) `server/VOICE_QUERY_SPEC.md` §7 — relay에 라우터 추가 + `STT_API_KEY` 설정 후 배포

---

## 7. 검증 기록 (이 저장소 제작 시 실제 실행)

| 검증 | 방법 | 결과 |
| --- | --- | --- |
| JSON 문법 | `python3 -m json.tool` (7개 JSON) | 모두 통과 |
| 정적 검증 | `python3 scripts/validate.py` | **모든 정적 검증 통과** — 요약 8줄×5 / 상세 9~10줄, FALLBACK==places.json, 권한(network 2 origin + g2-microphone), Widget 바이트·치수, 메뉴 6개, 음성 매칭 4문장 |
| JS 문법 | `node --check app.js even-bridge.js vendor/.../index.js` (Node 22.13.1) | 통과 |
| SDK 페이지 검증 | vendored SDK `validateEvenHubPageContainer()` (텍스트 1 + 메뉴 6) | `{"valid":true}` |
| WAV 인코더 | Node vm에서 `EvenBridge.encodeWav()` 1초 PCM | RIFF/WAVE 헤더 15항목 전부 일치 |
| 헤드리스 프리뷰 | jsdom 24로 `index.html` file:// 로드 | **49/49 통과** (목록·상세·필터 4종·키보드·자동 넘김·가상 음성 4문장·결과→필터·폴백 화면·마이크 실패·탭/스와이프) |
| 서버 참고 구현 | `python3 -m pytest server/test_even_outing_voice.py -q` | **10 passed** (텍스트 질의·조건 매칭·503 미설정·mock STT 200·422·413·400) |
| 정적 서버 | `python3 -m http.server` + curl 12개 경로 | 모두 200 |
| 패키징 | `evenhub pack … --sdk-ver 0.0.16` (CLI 0.3.2) | `ok:true`, 83,385 bytes, warnings `[]`, 재패킹 바이트 동일 |
| 저장소 이름 반영(v0.1.1, 2026-12-26) | `Even-Outing` → `Even-outing` 일괄 치환 후 `validate.py`·`node --check`·`pytest`·`evenhub pack` 재실행 | validate 통과 · node --check 통과 · pytest 10 passed · ehpk `ok:true` 83,380 bytes |

### 미검증 / 실기기에서 확인할 것

- 실제 Even G2 안경 렌더링(한국어 글리프·줄바꿈), Even Hub WebView 안에서의 SDK 브리지 동작, QR 스캔·터치패드 입력(스와이프/탭/더블 탭/롱 프레스/컨텍스트 메뉴)·컨텍스트 메뉴 한글 라벨 표시.
- **G2 마이크 실캡처**: `audioControl(true, AudioInputSource.Glasses)` 반환값, `audioEvent.audioPcm` 프레임 크기·간격, 6초 녹음 길이의 STT 인식률, `g2-microphone` 권한 동의 화면.
- 음성 질의 서버 실제 배포: `ai-office-relay`에 아직 라우트가 없어 현재 안경에서는 503 → "음성 서버 설정 대기 중 / 탭해 목록 보기" 폴백으로 동작합니다. Groq/OpenAI Whisper 실호출·키 미설정 503은 참고 구현을 mock으로만 검증했습니다.
- Widget 미리보기/Dashboard 표시·실제 GET 요청, `min_app_version 2.5.0` 포털 업로드 검증, Even Hub 계정 로그인·업로드.
- GitHub Pages 활성화 전까지 원격 `places.json` 백그라운드 갱신은 조용히 건너뛰고 번들 피드를 사용합니다.

---

## 8. Even AI 기본 음성 호출어 연동 한계 (참고)

Even AI의 기본 음성 호출("이븐아 …")은 Even 앱 자체 어시스턴트 영역이라 서드파티 Plugin이 직접 가로챌 수 없습니다.
이 앱은 **앱 내 안경 마이크(`g2-microphone`) + 컨텍스트 메뉴 '말로 물어보기'** 방식으로 동작하며, "안경 낄 때 자동 실행 + 호출어 감지"까지 하려면 별도 `g2-microphone` 상시 캡처(웨이크워드 온디바이스 감지) + `launchSource`(안경 메뉴/앱 메뉴 실행) + 백그라운드 STT 파이프라인 확장이 필요합니다.

---

## 9. 참고 문서

- Even Hub 문서: <https://hub.evenrealities.com/docs/build/device-apis> (Audio · AudioInputSource · audioEvent) · [Display & UI](https://hub.evenrealities.com/docs/build/display) · [Widgets](https://hub.evenrealities.com/docs/build/widgets) · [Packaging](https://hub.evenrealities.com/docs/ship/packaging)
- SDK: <https://www.npmjs.com/package/@evenrealities/even_hub_sdk> (0.0.16)
- 뉴스 대시보드(형제 프로젝트): `/workspace/even-g2-news-dashboard/` · <https://ipudding1986-eng.github.io/Even/>
- 음성 질의 스펙: `server/VOICE_QUERY_SPEC.md`
