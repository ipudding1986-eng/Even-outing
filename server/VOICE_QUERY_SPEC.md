# 🔊 Even G2 '오늘 갈 만한 곳' 음성 질의 — ai-office-relay 연동 스펙

정민님이 안경에서 **컨텍스트 메뉴 → 말로 물어보기**로 `"오늘 실내 무료 갈 만한 곳 알려줘"`처럼 물으면,
G2 마이크로 녹음한 음성을 Whisper STT로 받아 적고 → 한국어 키워드로 조건을 뽑아 → `places.json`의
장소를 걸러 **Even G2용 장소 리스트 JSON**으로 돌려주는 공개 엔드포인트의 스펙입니다.

> 이번 작업에서는 `ipudding1986-eng/ai-office-relay` 저장소에 **푸시하지 않았습니다.** 아래 스펙과
> 참고 구현(`server/even_outing_voice.py`, `server/test_even_outing_voice.py`)만 이 폴더에 남겨 두었으니,
> 준비되면 그대로 옮겨 붙이면 됩니다.

---

## 1. 엔드포인트

```
POST https://ai-office-relay-wp3y.onrender.com/even-outing/voice-query
```

- 인증 없음(공개) — 기존 `GET /even-widget`과 같은 수준. 대화 상태·첨부에는 접근하지 않습니다.
- 요청 형식 3가지(모두 같은 응답 스키마):

| 형식 | Content-Type | 본문 | 쓰는 곳 |
| --- | --- | --- | --- |
| **A. 음성 WAV (기본)** | `multipart/form-data` | `audio`=voice.wav 파일 · `format=wav` · `sample_rate=16000` · `channels=1` · `bits=16` · `duration_ms` · `client=even-g2-outing-dashboard` | 안경(G2 마이크) |
| **B. 텍스트 질의** | `application/json` | `{ "text": "실내 무료 추천", "mode": "text" }` | 웹 프리뷰 가상 음성 질의, 접근성 |
| **C. base64 오디오** | `application/json` | `{ "audio_base64": "<base64>", "format": "wav" \| "pcm_s16le", "sample_rate": 16000 }` | 다른 클라이언트/디버깅 |

- A의 오디오 규격: **RIFF/WAVE 헤더 포함 · PCM 16 kHz · signed 16-bit little-endian · mono**, 최대 **10초 / 1 MB**.
  (`even-bridge.js`의 `encodeWav()`가 44바이트 RIFF 헤더 + PCM을 만들어 `audio` 필드로 올립니다.)
- C에서 `format=pcm_s16le`면 서버가 WAV 헤더를 붙여 STT로 보냅니다.

---

## 2. 환경변수 (Render → Environment)

| 이름 | 필수 | 기본값 | 설명 |
| --- | --- | --- | --- |
| `STT_PROVIDER` | 아니오 | `groq` | `groq` 또는 `openai` |
| `STT_API_KEY` | **음성 질의에 필수** | (없음) | Groq/OpenAI API 키. **없으면 503 `stt_not_configured`** |
| `STT_MODEL` | 아니오 | groq=`whisper-large-v3-turbo`, openai=`whisper-1` | Whisper 모델 |
| `STT_LANGUAGE` | 아니오 | `ko` | Whisper language 힌트 |
| `STT_TIMEOUT_SECONDS` | 아니오 | `20` | STT HTTP 타임아웃 |
| `EVEN_OUTING_SOURCE_URL` | 아니오 | `https://ipudding1986-eng.github.io/Even-Outing/places.json` | 장소 피드(5분 인메모리 캐시) |
| `EVEN_OUTING_SOURCE_JSON` | 아니오 | (없음) | 개발/테스트용 로컬 `places.json` 경로 |
| `EVEN_OUTING_MAX_AUDIO_BYTES` | 아니오 | `1048576` | 업로드 오디오 상한(1 MB) |
| `ALLOWED_ORIGINS` | — | 기존 값 | 여기에 `https://ipudding1986-eng.github.io`를 추가해야 브라우저 프리뷰 fetch가 CORS를 통과합니다 |

`STT_PROVIDER=groq` → `POST https://api.groq.com/openai/v1/audio/transcriptions`
(`Authorization: Bearer $STT_API_KEY`, multipart: `file`=audio.wav, `model`, `language`, `response_format=json`)
`STT_PROVIDER=openai` → `POST https://api.openai.com/v1/audio/transcriptions` (OpenAI Whisper, 같은 폼)
응답은 모두 `{ "text": "…" }` 형태의 Whisper 결과를 그대로 씁니다.

---

## 3. 한국어 키워드 → 조건 매칭

STT 텍스트(또는 텍스트 질의)를 소문자로 정규화해 아래 키워드로 조건을 뽑습니다.

| 조건 키 | 종류 | 키워드(정규식) | 장소에 적용하는 규칙 |
| --- | --- | --- | --- |
| `indoor` | 하드 | 실내, 따뜻, 추위, 추울, 강추위 | `indoor == true` |
| `outdoor` | 하드 | 야외, 바깥, 밖, 공원, 산책 | `indoor == false` |
| `free` | 하드 | 무료, 공짜 | `free == true` |
| `paid` | 하드 | 유료, 돈 내, 입장료 | `free == false` |
| `night` | 하드 | 야간, 밤, 저녁, 빛, 축제, 라이트, 야경, 불빛 | `night == true` |
| `show` | 하드 | 공연, 뮤지컬, 연극, 콘서트, 무대 | `category + title`에 키워드 포함 |
| `exhibit` | 하드 | 전시, 박물관, 과학관, 체험 | `category + title + place + blurb`에 키워드 포함 |
| `kid` | 소프트 | 아이, 애, 딸, 아들, 어린이, 가족, 키즈, 초등 | 거르지 않고 `어린이/가족/뮤지컬/체험/박물관` 장소를 앞으로 |
| `nearby` | 소프트 | 근처, 가까, 목동, 화곡, 강서, 양천 | 거르지 않고 `목동/화곡/양천/강서` 장소를 앞으로 |

- **하드 조건은 모두 AND**로 적용합니다. 조건이 하나도 없으면 전체 5곳을 그대로 돌려줍니다.
- 소프트 조건은 결과 순서만 바꿉니다(제외하지 않음).
- 하드 조건에 맞는 곳이 없으면 `ok: true`, `matched_ids: []`, `message: "실내·야간 조건에 맞는 곳이 없어요"`로 응답합니다.
  (클라이언트는 "조건에 맞는 곳이 없어요 / 탭: 전체 5곳 보기" 화면을 보여줍니다.)
- 예시(현재 `places.json` 기준):
  - `"실내 무료 추천"` → indoor+free → `[2, 3, 4]` → `"실내·무료 3곳을 찾았어요"`
  - `"아이랑 공연"` → show(+kid 소프트) → `[1]`
  - `"야간 빛축제"` → night → `[5]`
  - `"무료 전시"` → free+exhibit → `[2, 3, 4]`

---

## 4. 성공 응답 (HTTP 200)

```json
{
  "ok": true,
  "heard": "오늘 실내 무료 갈 만한 곳 알려줘",
  "query": "실내 무료 갈 만한 곳 알려줘",
  "conditions": {
    "indoor": true, "outdoor": false, "free": true, "paid": false,
    "night": false, "show": false, "exhibit": false,
    "kid": false, "nearby": false
  },
  "matched_ids": [2, 3, 4],
  "count": 3,
  "message": "실내·무료 3곳을 찾았어요",
  "items": [
    {
      "id": 2,
      "category": "실내·무료",
      "title": "안데르센 인사이드 아웃: 로봇과 동화의 만남",
      "short_title": "로봇과 동화의 만남",
      "place": "서울로봇인공지능과학관 4층 (도봉구)",
      "time": "2026/12/11~2027/9/30 · 주말 운영",
      "price_short": "무료"
    }
  ],
  "provider": "groq",
  "date": "2026-12-26",
  "elapsed_ms": 812
}
```

- `matched_ids`: `places.json`의 `id` 정수 배열(**클라이언트 필터의 기준**). Even G2 앱은 이 값으로 목록을 거릅니다.
- `items`: 같은 순서의 요약(안경 보조 표시·로깅용, 선택).
- `provider`: `"groq"` | `"openai"` | `"text"`(텍스트 질의, STT 생략).
- `heard`: STT가 받아 적은 문장(프리뷰 텍스트 질의면 입력 문장 그대로).
- `message`: 안경 결과 화면 첫 줄(26컬럼 이내 권장, 최대 40자).

---

## 5. 오류 응답

| HTTP | 본문 | 언제 |
| --- | --- | --- |
| 400 | `{"ok":false,"error":"bad_request","message":"질문이 비어 있어요"}` | 본문 없음/형식 오류 |
| 413 | `{"ok":false,"error":"audio_too_large"}` | 오디오 > 1 MB 또는 > 10초 |
| 422 | `{"ok":false,"error":"no_speech","message":"다시 말해 주세요"}` | Whisper 결과가 빈 문자열 |
| 503 | `{"ok":false,"error":"stt_not_configured","message":"음성 서버 설정 대기 중"}` | `STT_API_KEY` 없음 · `STT_PROVIDER` 미지원 |
| 502 | `{"ok":false,"error":"stt_failed"}` | Groq/OpenAI 호출 실패 |
| 504 | `{"ok":false,"error":"stt_timeout"}` | STT 타임아웃 |

클라이언트(`app.js`)는 **503·502·504·네트워크 오류·타임아웃**을 모두 같은 폴백으로 처리합니다:

```
12/26(토) 07:35  음성 질의
음성 서버 설정 대기 중
탭해 목록 보기
```

→ 탭하면 이전 목록(전체/필터)으로 돌아갑니다. 앱은 죽지 않고, 그동안에도 컨텍스트 메뉴의
`전체 5곳 / 실내만 / 무료만 / 야간축제` 필터는 그대로 동작합니다.

---

## 6. 클라이언트(안경) 흐름 — 이미 `even-bridge.js` · `app.js`에 구현됨

1. 컨텍스트 메뉴 **말로 물어보기** 선택 (`menuItemClickEvent.itemID == 6`)
2. `bridge.audioControl(true, AudioInputSource.Glasses)` → `onEvenHubEvent`의 `event.audioEvent.audioPcm`
   (PCM 16 kHz · s16le · mono)를 누적. 최대 6초 자동 중지, **탭**으로 중지, **스와이프**로 취소.
3. `audioControl(false)` → `EvenBridge.encodeWav(pcm, 16000)` (RIFF/WAVE 44바이트 헤더 + PCM)
4. `EvenBridge.uploadVoiceQuery(wav)` → `POST /even-outing/voice-query` (`multipart/form-data`, 필드 `audio`,
   타임아웃 20초 — Render 무료 인스턴스 슬립 대비)
5. 200 `ok:true` → 음성 결과 화면(`들은 말` + 매칭 목록) → **탭** → 음성 필터가 적용된 목록
6. 503/오류 → 위 폴백 화면
7. 프리뷰의 가상 음성 질의 버튼(`실내 무료 추천` 등)은 같은 엔드포인트에 `{ "text": … }`로 보내고,
   서버가 없거나 실패하면 **로컬 키워드 매칭**(위 표와 같은 규칙, `app.js`의 `localVoiceMatch`)으로
   결과 화면을 보여줍니다.

---

## 7. ai-office-relay에 붙이는 최소 단계 (추후, 이번 작업 범위 밖)

1. `server/even_outing_voice.py`를 `ai-office-relay/even_outing_voice.py`로 복사
2. `main.py`에 두 줄 추가:
   ```python
   from even_outing_voice import router as even_outing_voice_router
   app.include_router(even_outing_voice_router)
   ```
3. CORS `ALLOWED_ORIGINS`에 `https://ipudding1986-eng.github.io` 추가(기존 값 뒤에 쉼표로).
4. `render.yaml` envVars에 추가(값은 Render 대시보드에서만 입력, `sync: false`):
   ```yaml
   - key: STT_PROVIDER
     value: "groq"
   - key: STT_API_KEY
     sync: false
   ```
5. 배포 후 확인:
   ```bash
   curl -s -X POST https://ai-office-relay-wp3y.onrender.com/even-outing/voice-query \
     -H 'Content-Type: application/json' -d '{"text":"실내 무료 추천"}'
   # 키 미설정이면 503 {"ok":false,"error":"stt_not_configured",...} — 클라이언트는 폴백 화면으로 처리
   ```
6. 같은 스펙의 로컬 테스트: `python3 -m pytest server/test_even_outing_voice.py -q`

---

## 8. 호환 참고 — 로컬 ai-office-relay 작업 트리에 이미 들어 있는 구현 (2026-12-26 07:32 확인)

`/workspace/ai-office-relay/main.py`의 **아직 커밋·푸시되지 않은** 변경분에 `POST /even-outing/voice-query`가
이미 구현되어 있습니다(이 앱 작업에서는 손대지 않음).

- 요청: JSON `{"text": "…"}`(텍스트 질의, STT 생략) · multipart `audio`(WAV) · JSON `{"audio_base64": …}` 모두 지원
- 응답 필드: `ok`, `heard`, `transcript`, `filter`, `message`, `count`, `items`, `matched_ids`, `conditions`, `provider` — 이 스펙과 호환
- 키: `STT_API_KEY` 대신 **`GROQ_API_KEY`** 환경변수를 사용 (`whisper-large-v3-turbo`, ko). 없으면
  `503 {"ok":false,"error":"stt_not_configured","message":"음성 서버 설정 대기 중"}`
- CORS: 원본이 `ALLOWED_ORIGINS` 밖이면 `Access-Control-Allow-Origin: *` + `OPTIONS` preflight(`Content-Type` 허용)

→ **앱 클라이언트(`even-bridge.js`·`app.js`)는 수정 없이 그대로 연동됩니다.**
같은 파일에 `GET /even-outing-widget`(1분마다 1/5→5/5 회전, `date/time/index/title/place/summary` 응답)도
있어, 원하면 `widget/manifest.json`의 `endpoint`·`request.url`을
`https://ai-office-relay-wp3y.onrender.com/even-outing-widget`으로 두 곳만 바꾸면 1분 회전 Widget이 됩니다
(현재 manifest는 정적 `…/Even-Outing/widget-data.json` — `scripts/validate.py`가 이 주소를 검사).
