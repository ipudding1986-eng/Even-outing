"""server/even_outing_voice.py 참고 구현 단위 테스트 (pytest).
실행: python3 -m pytest server/test_even_outing_voice.py -q
"""
import base64
import pathlib
import sys

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))

import even_outing_voice as eov  # noqa: E402


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("EVEN_OUTING_SOURCE_JSON", str(ROOT / "places.json"))
    monkeypatch.delenv("STT_API_KEY", raising=False)
    monkeypatch.setenv("STT_PROVIDER", "groq")
    eov._places_cache["doc"] = None
    app = FastAPI()
    app.include_router(eov.router)
    return TestClient(app)


def _pcm_wav(seconds: float = 0.5) -> bytes:
    pcm = b"\x00\x01" * int(16000 * seconds)
    return eov.wrap_pcm_as_wav(pcm)


def test_text_query_indoor_free(client):
    res = client.post("/even-outing/voice-query", json={"text": "실내 무료 추천", "mode": "text"})
    assert res.status_code == 200
    doc = res.json()
    assert doc["ok"] is True
    assert doc["matched_ids"] == [2, 3, 4]
    assert doc["provider"] == "text"
    assert doc["message"] == "실내·무료 3곳을 찾았어요"
    assert doc["items"][0]["id"] == 2


def test_text_query_show_night(client):
    assert client.post("/even-outing/voice-query", json={"text": "아이랑 공연"}).json()["matched_ids"] == [1]
    assert client.post("/even-outing/voice-query", json={"text": "야간 빛축제"}).json()["matched_ids"] == [5]
    assert client.post("/even-outing/voice-query", json={"text": "무료 전시"}).json()["matched_ids"] == [2, 3, 4]


def test_text_query_no_condition_returns_all(client):
    doc = client.post("/even-outing/voice-query", json={"text": "오늘 갈 만한 곳 알려줘"}).json()
    assert doc["matched_ids"] == [1, 2, 3, 4, 5]


def test_text_query_no_match(client):
    doc = client.post("/even-outing/voice-query", json={"text": "실내 야간"}).json()
    assert doc["ok"] is True
    assert doc["matched_ids"] == []
    assert "조건에 맞는 곳이 없어요" in doc["message"]


def test_empty_text_is_400(client):
    res = client.post("/even-outing/voice-query", json={"text": "   "})
    assert res.status_code == 400
    assert res.json()["error"] == "bad_request"


def test_wav_without_stt_key_is_503(client):
    res = client.post(
        "/even-outing/voice-query",
        files={"audio": ("voice.wav", _pcm_wav(), "audio/wav")},
        data={"format": "wav", "sample_rate": "16000"},
    )
    assert res.status_code == 503
    assert res.json() == {"ok": False, "error": "stt_not_configured", "message": "음성 서버 설정 대기 중"}


def test_base64_pcm_without_stt_key_is_503(client):
    pcm = b"\x00\x01" * 8000
    res = client.post("/even-outing/voice-query", json={"audio_base64": base64.b64encode(pcm).decode(), "format": "pcm_s16le"})
    assert res.status_code == 503


def test_wav_with_mocked_stt(client, monkeypatch):
    monkeypatch.setenv("STT_API_KEY", "test-key")

    async def fake_transcribe(wav: bytes) -> str:
        return "오늘 실내 무료 갈 만한 곳 알려줘"

    monkeypatch.setattr(eov, "_transcribe_wav", fake_transcribe)
    res = client.post(
        "/even-outing/voice-query",
        files={"audio": ("voice.wav", _pcm_wav(), "audio/wav")},
        data={"format": "wav", "sample_rate": "16000", "client": "even-g2-outing-dashboard"},
    )
    assert res.status_code == 200
    doc = res.json()
    assert doc["ok"] is True
    assert doc["provider"] == "groq"
    assert doc["heard"] == "오늘 실내 무료 갈 만한 곳 알려줘"
    assert doc["matched_ids"] == [2, 3, 4]
    assert doc["client"] == "even-g2-outing-dashboard"


def test_wav_with_empty_transcript_is_422(client, monkeypatch):
    monkeypatch.setenv("STT_API_KEY", "test-key")

    async def fake_transcribe(wav: bytes) -> str:
        return ""

    monkeypatch.setattr(eov, "_transcribe_wav", fake_transcribe)
    res = client.post(
        "/even-outing/voice-query",
        files={"audio": ("voice.wav", _pcm_wav(), "audio/wav")},
    )
    assert res.status_code == 422
    assert res.json()["error"] == "no_speech"


def test_audio_too_long_is_413(client, monkeypatch):
    monkeypatch.setenv("STT_API_KEY", "test-key")
    wav = eov.wrap_pcm_as_wav(b"\x00\x01" * (16000 * 12))  # 12초
    res = client.post("/even-outing/voice-query", files={"audio": ("voice.wav", wav, "audio/wav")})
    assert res.status_code == 413
