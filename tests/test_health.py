from fastapi.testclient import TestClient

from app import __version__
from app.config import Settings
from app.main import create_app, resolve_commit


def _settings(tmp_path):
    return Settings(
        session_secret="test-secret",
        tracker_db_path=str(tmp_path / "health.db"),
        tracker_cookie_secure=False,
        tracker_cookie_path="/",
    )


def test_health_ok_and_commit_unknown(tmp_path, monkeypatch):
    monkeypatch.delenv("TRACKER_BUILD_COMMIT", raising=False)
    client = TestClient(create_app(_settings(tmp_path)))
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok", "version": __version__, "commit": "unknown"}


def test_health_commit_env_override(tmp_path, monkeypatch):
    sha = "a" * 40
    monkeypatch.setenv("TRACKER_BUILD_COMMIT", sha)
    client = TestClient(create_app(_settings(tmp_path)))
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json()["commit"] == sha


def test_resolve_commit_reads_file(tmp_path, monkeypatch):
    monkeypatch.delenv("TRACKER_BUILD_COMMIT", raising=False)
    commit_file = tmp_path / ".build_commit"
    assert resolve_commit(commit_file) == "unknown"

    sha = "0123456789abcdef0123456789abcdef01234567"
    commit_file.write_text(sha + "\n", encoding="utf-8")
    assert resolve_commit(commit_file) == sha

    commit_file.write_text("not-a-sha", encoding="utf-8")
    assert resolve_commit(commit_file) == "unknown"


def test_resolve_commit_env_takes_priority(tmp_path, monkeypatch):
    commit_file = tmp_path / ".build_commit"
    commit_file.write_text("1111111111111111111111111111111111111111", encoding="utf-8")
    monkeypatch.setenv("TRACKER_BUILD_COMMIT", "2" * 40)
    assert resolve_commit(commit_file) == "2" * 40
