from fastapi.testclient import TestClient
import app as appmod


def test_health():
    client = TestClient(appmod.app)
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["ok"] is True


def test_transcribe_requires_auth(monkeypatch):
    monkeypatch.setattr(appmod, "TOKEN", "secret")
    client = TestClient(appmod.app)
    r = client.post("/transcribe", files={"file": ("a.mp3", b"x", "audio/mpeg")})
    assert r.status_code == 401


def test_transcribe_returns_joined_text(monkeypatch):
    monkeypatch.setattr(appmod, "TOKEN", "secret")

    class Seg:
        def __init__(self, t):
            self.text = t

    class FakeModel:
        def transcribe(self, path, vad_filter=True):
            return ([Seg("hello "), Seg("world")], {})

    monkeypatch.setattr(appmod, "get_model", lambda: FakeModel())
    client = TestClient(appmod.app)
    r = client.post(
        "/transcribe",
        files={"file": ("a.mp3", b"x", "audio/mpeg")},
        headers={"Authorization": "Bearer secret"},
    )
    assert r.status_code == 200
    assert r.json()["text"] == "hello world"
