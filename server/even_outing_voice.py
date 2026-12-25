"""ai-office-relay용 '오늘 갈 만한 곳' 음성 질의 라우터 — 참고 구현(아직 relay 저장소에 푸시하지 않음).

스펙: server/VOICE_QUERY_SPEC.md
붙이는 법:
    from even_outing_voice import router as even_outing_voice_router
    app.include_router(even_outing_voice_router)

- POST /even-outing/voice-query
    A) multipart/form-data : audio(voice.wav) + format/sample_rate/channels/bits/duration_ms/client
    B) application/json    : {"text": "실내 무료 추천", "mode": "text"}
    C) application/json    : {"audio_base64": "...", "format": "wav" | "pcm_s16le", "sample_rate": 16000}
- Whisper STT( groq / openai ) → 한국어 키워드 조건 매칭 → places.json에서 장소 필터 → JSON
- STT_API_KEY가 없으면 503 {"ok": false, "error": "stt_not_configured"} (클라이언트는 폴백 화면으로 처리)
"""
from __future__ import annotations

import base64
import json
import os
import re
import struct
import time
import urllib.request
from typing import Optional

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

router = APIRouter()

DEFAULT_SOURCE_URL = "https://ipudding1986-eng.github.io/Even-Outing/places.json"
CACHE_TTL_SECONDS = 300
MAX_AUDIO_BYTES = 1024 * 1024          # 1 MB
MAX_AUDIO_SECONDS = 10
SAMPLE_RATE = 16000
BYTES_PER_SECOND = SAMPLE_RATE * 2      # s16le mono

STT_ENDPOINTS = {
    "groq": "https://api.groq.com/openai/v1/audio/transcriptions",
    "openai": "https://api.openai.com/v1/audio/transcriptions",
}
STT_DEFAULT_MODELS = {"groq": "whisper-large-v3-turbo", "openai": "whisper-1"}

_KEYWORDS = {
    "indoor": r"실내|따뜻|추위|추울|강추위",
    "outdoor": r"야외|바깥|밖|공원|산책",
    "free": r"무료|공짜",
    "paid": r"유료|돈\s*내|입장료",
    "night": r"야간|밤|저녁|빛|축제|라이트|야경|불빛",
    "show": r"공연|뮤지컬|연극|콘서트|무대",
    "exhibit": r"전시|박물관|과학관|체험",
    "kid": r"아이|애|딸|아들|어린이|가족|키즈|초등",
    "nearby": r"근처|가까|목동|화곡|강서|양천",
}
_HARD_KEYS = ("indoor", "outdoor", "free", "paid", "night", "show", "exhibit")
_LABELS = {
    "indoor": "실내", "outdoor": "야외", "free": "무료", "paid": "유료",
    "night": "야간", "show": "공연", "exhibit": "전시·체험",
}

_places_cache: dict = {"doc": None, "fetched_at": 0.0}


class SttNotConfigured(Exception):
    pass


class SttTimeout(Exception):
    pass


class SttFailed(Exception):
    pass


# ---------------------------------------------------------------- places.json

def _load_places() -> dict:
    """EVEN_OUTING_SOURCE_JSON(로컬 파일) → 없으면 EVEN_OUTING_SOURCE_URL(5분 캐시)."""
    local = os.environ.get("EVEN_OUTING_SOURCE_JSON", "").strip()
    if local:
        with open(local, "r", encoding="utf-8") as fh:
            return json.load(fh)

    now = time.time()
    if _places_cache["doc"] is not None and (now - _places_cache["fetched_at"]) < CACHE_TTL_SECONDS:
        return _places_cache["doc"]

    url = os.environ.get("EVEN_OUTING_SOURCE_URL", DEFAULT_SOURCE_URL)
    req = urllib.request.Request(url, headers={"Accept": "application/json",
                                               "User-Agent": "ai-office-relay-even-outing/1.0"})
    with urllib.request.urlopen(req, timeout=8) as resp:
        doc = json.loads(resp.read().decode("utf-8"))
    if not isinstance(doc, dict) or not isinstance(doc.get("items"), list):
        raise ValueError("places.json 형식 오류")
    _places_cache["doc"] = doc
    _places_cache["fetched_at"] = now
    return doc


# ---------------------------------------------------------------- keyword matching

def extract_conditions(text: str) -> dict:
    q = (text or "").lower()
    return {key: bool(re.search(pattern, q)) for key, pattern in _KEYWORDS.items()}


def match_places(items: list, text: str) -> dict:
    cond = extract_conditions(text)
    matched = []
    for it in items:
        if not isinstance(it, dict):
            continue
        if cond["indoor"] and it.get("indoor") is not True:
            continue
        if cond["outdoor"] and it.get("indoor") is True:
            continue
        if cond["free"] and it.get("free") is not True:
            continue
        if cond["paid"] and it.get("free") is True:
            continue
        if cond["night"] and it.get("night") is not True:
            continue
        if cond["show"] and not re.search(r"공연|뮤지컬|연극|콘서트",
                                          f"{it.get('category', '')} {it.get('title', '')}"):
            continue
        if cond["exhibit"] and not re.search(r"전시|박물관|과학관|체험",
                                             " ".join(str(it.get(k, "")) for k in
                                                      ("category", "title", "place", "blurb"))):
            continue
        matched.append(it)

    def soft_score(it: dict) -> int:
        score = 0
        if cond["kid"] and re.search(r"어린이|가족|뮤지컬|체험|박물관",
                                     f"{it.get('category', '')} {it.get('title', '')} {it.get('blurb', '')}"):
            score += 1
        if cond["nearby"] and re.search(r"목동|화곡|양천|강서",
                                        f"{it.get('place', '')} {it.get('blurb', '')} {it.get('address', '')}"):
            score += 1
        return score

    if cond["kid"] or cond["nearby"]:
        matched.sort(key=lambda it: (-soft_score(it), it.get("id", 0)))

    labels = [_LABELS[k] for k in _HARD_KEYS if cond[k]]
    prefix = "·".join(labels) if labels else "전체"
    if matched:
        message = f"{prefix} {len(matched)}곳을 찾았어요"
    else:
        message = f"{prefix} 조건에 맞는 곳이 없어요"
    return {
        "conditions": cond,
        "matched_ids": [int(it["id"]) for it in matched if isinstance(it.get("id"), int)],
        "matched_items": matched,
        "message": message,
    }


def _summary_item(it: dict) -> dict:
    return {
        "id": it.get("id"),
        "category": it.get("category", ""),
        "title": it.get("title", ""),
        "short_title": it.get("shortTitle", ""),
        "place": it.get("place", ""),
        "time": it.get("time", ""),
        "price_short": it.get("priceShort", ""),
    }


# ---------------------------------------------------------------- audio helpers

def wrap_pcm_as_wav(pcm: bytes, sample_rate: int = SAMPLE_RATE) -> bytes:
    """base64 PCM(s16le mono) 요청을 RIFF/WAVE로 감싼다."""
    block_align = 2
    byte_rate = sample_rate * block_align
    header = b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVE"
    header += b"fmt " + struct.pack("<IHHIIHH", 16, 1, 1, sample_rate, byte_rate, block_align, 16)
    header += b"data" + struct.pack("<I", len(pcm))
    return header + pcm


def is_wav(data: bytes) -> bool:
    return len(data) > 44 and data[:4] == b"RIFF" and data[8:12] == b"WAVE"


def wav_duration_seconds(wav: bytes) -> float:
    # data 청크 크기를 찾아 초를 계산 (없으면 전체 길이 기준)
    idx = wav.find(b"data")
    if idx >= 0 and len(wav) >= idx + 8:
        size = struct.unpack("<I", wav[idx + 4:idx + 8])[0]
        return size / float(BYTES_PER_SECOND)
    return max(0.0, (len(wav) - 44) / float(BYTES_PER_SECOND))


# ---------------------------------------------------------------- STT

def stt_config() -> tuple[str, str, str]:
    provider = (os.environ.get("STT_PROVIDER", "groq") or "groq").strip().lower()
    api_key = (os.environ.get("STT_API_KEY", "") or "").strip()
    model = (os.environ.get("STT_MODEL", "") or STT_DEFAULT_MODELS.get(provider, "")).strip()
    return provider, api_key, model


async def _transcribe_wav(wav: bytes) -> str:
    """Whisper(groq/openai)로 WAV를 받아 적는다. 테스트에서는 이 함수를 monkeypatch한다."""
    provider, api_key, model = stt_config()
    if provider not in STT_ENDPOINTS or not api_key:
        raise SttNotConfigured(provider)
    timeout = float(os.environ.get("STT_TIMEOUT_SECONDS", "20") or 20)
    language = os.environ.get("STT_LANGUAGE", "ko") or "ko"
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(
                STT_ENDPOINTS[provider],
                headers={"Authorization": f"Bearer {api_key}"},
                files={"file": ("voice.wav", wav, "audio/wav")},
                data={"model": model, "language": language, "response_format": "json"},
            )
    except httpx.TimeoutException as exc:
        raise SttTimeout() from exc
    except httpx.HTTPError as exc:
        raise SttFailed(str(exc)) from exc
    if resp.status_code >= 400:
        raise SttFailed(f"STT HTTP {resp.status_code}")
    try:
        text = (resp.json() or {}).get("text", "")
    except Exception as exc:  # noqa: BLE001
        raise SttFailed("STT 응답 파싱 실패") from exc
    return str(text or "").strip()


# ---------------------------------------------------------------- endpoint

def _fail(status: int, error: str, message: str = "") -> JSONResponse:
    body = {"ok": False, "error": error}
    if message:
        body["message"] = message
    return JSONResponse(status_code=status, content=body, headers={"Cache-Control": "no-store"})


@router.post("/even-outing/voice-query")
async def even_outing_voice_query(request: Request):
    started = time.perf_counter()
    ctype = (request.headers.get("content-type") or "").lower()

    text: Optional[str] = None
    wav: Optional[bytes] = None
    provider_label = "text"
    client = ""
    duration_ms = 0

    try:
        if "multipart/form-data" in ctype:
            form = await request.form()
            upload = form.get("audio")
            if upload is None:
                return _fail(400, "bad_request", "audio 필드가 없어요")
            raw = await upload.read() if hasattr(upload, "read") else bytes(upload)
            fmt = str(form.get("format") or "wav").lower()
            wav = raw if fmt != "pcm_s16le" else wrap_pcm_as_wav(raw)
            client = str(form.get("client") or "")
            try:
                duration_ms = int(str(form.get("duration_ms") or "0"))
            except ValueError:
                duration_ms = 0
        elif "application/json" in ctype or not ctype:
            try:
                body = await request.json()
            except Exception:  # noqa: BLE001
                return _fail(400, "bad_request", "JSON 본문을 읽지 못했어요")
            if not isinstance(body, dict):
                return _fail(400, "bad_request")
            client = str(body.get("client") or "")
            if isinstance(body.get("text"), str):
                text = body["text"].strip()
            elif isinstance(body.get("audio_base64"), str) and body["audio_base64"].strip():
                try:
                    raw = base64.b64decode(body["audio_base64"], validate=False)
                except Exception:  # noqa: BLE001
                    return _fail(400, "bad_request", "audio_base64 디코딩 실패")
                fmt = str(body.get("format") or "wav").lower()
                if fmt == "pcm_s16le":
                    wav = wrap_pcm_as_wav(raw, int(body.get("sample_rate") or SAMPLE_RATE))
                else:
                    wav = raw
            else:
                return _fail(400, "bad_request", "질문이 비어 있어요")
        else:
            return _fail(400, "bad_request", "지원하지 않는 Content-Type")
    except Exception:  # noqa: BLE001
        return _fail(400, "bad_request")

    # 텍스트 질의(프리뷰·접근성): STT 생략
    if text is None:
        if wav is None or not is_wav(wav):
            return _fail(400, "bad_request", "WAV(RIFF) 오디오가 아니에요")
        max_bytes = int(os.environ.get("EVEN_OUTING_MAX_AUDIO_BYTES", str(MAX_AUDIO_BYTES)) or MAX_AUDIO_BYTES)
        if len(wav) > max_bytes:
            return _fail(413, "audio_too_large")
        if wav_duration_seconds(wav) > MAX_AUDIO_SECONDS + 0.5:
            return _fail(413, "audio_too_large", "10초 이하로 말해 주세요")

        provider, api_key, _model = stt_config()
        if provider not in STT_ENDPOINTS or not api_key:
            return _fail(503, "stt_not_configured", "음성 서버 설정 대기 중")
        try:
            text = await _transcribe_wav(wav)
        except SttNotConfigured:
            return _fail(503, "stt_not_configured", "음성 서버 설정 대기 중")
        except SttTimeout:
            return _fail(504, "stt_timeout")
        except SttFailed:
            return _fail(502, "stt_failed")
        provider_label = provider
        if not text:
            return _fail(422, "no_speech", "다시 말해 주세요")
    else:
        if not text:
            return _fail(400, "bad_request", "질문이 비어 있어요")
        text = text[:200]

    try:
        doc = _load_places()
    except Exception:  # noqa: BLE001
        return _fail(502, "places_unavailable", "장소 목록을 불러오지 못했어요")

    items = doc.get("items") or []
    result = match_places(items, text)
    payload = {
        "ok": True,
        "heard": text,
        "query": text,
        "conditions": result["conditions"],
        "matched_ids": result["matched_ids"],
        "count": len(result["matched_ids"]),
        "message": result["message"],
        "items": [_summary_item(it) for it in result["matched_items"]],
        "provider": provider_label,
        "date": doc.get("date", ""),
        "elapsed_ms": int((time.perf_counter() - started) * 1000),
    }
    if client:
        payload["client"] = client
    return JSONResponse(content=payload, headers={"Cache-Control": "no-store"})
