from fastapi.testclient import TestClient

from app.main import create_app


def make_dist(tmp_path):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html><div id=app></div>", encoding="utf-8")
    (dist / "assets" / "app-abc.js").write_text("console.log('ok');", encoding="utf-8")
    (dist / "assets" / "app-abc.css").write_text("body{}", encoding="utf-8")
    (dist / "plain.txt").write_text("plain text", encoding="utf-8")
    (tmp_path / "secrets.txt").write_text("TOP-SECRET", encoding="utf-8")
    return dist


def make_client(settings, dist):
    return TestClient(create_app(settings=settings, dist_dir=dist))


def test_root_serves_index_html(settings, tmp_path):
    client = make_client(settings, make_dist(tmp_path))
    resp = client.get("/")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/html")
    assert resp.text == "<!doctype html><div id=app></div>"


def test_asset_served_with_javascript_content_type(settings, tmp_path):
    client = make_client(settings, make_dist(tmp_path))
    resp = client.get("/assets/app-abc.js")
    assert resp.status_code == 200
    assert "javascript" in resp.headers["content-type"]
    assert resp.text == "console.log('ok');"

    css = client.get("/assets/app-abc.css")
    assert css.status_code == 200
    assert "css" in css.headers["content-type"]

    plain = client.get("/plain.txt")
    assert plain.status_code == 200
    assert plain.text == "plain text"


def test_spa_deep_links_return_index_html(settings, tmp_path):
    client = make_client(settings, make_dist(tmp_path))
    for path in ("/ledger", "/login", "/projects/3"):
        resp = client.get(path)
        assert resp.status_code == 200, path
        assert resp.headers["content-type"].startswith("text/html"), path
        assert resp.text == "<!doctype html><div id=app></div>", path


def test_api_routes_take_priority_over_spa_fallback(settings, tmp_path):
    client = make_client(settings, make_dist(tmp_path))
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    for path in ("/api/not-exist", "/api"):
        missing = client.get(path)
        assert missing.status_code == 404, path
        assert "application/json" in missing.headers["content-type"], path
        assert "TOP-SECRET" not in missing.text
        assert "<div id=app>" not in missing.text


def test_path_traversal_cannot_read_outside_dist(settings, tmp_path):
    client = make_client(settings, make_dist(tmp_path))
    for path in (
        "/%2e%2e/secrets.txt",
        "/assets/%2e%2e/%2e%2e/secrets.txt",
        "/../secrets.txt",
    ):
        resp = client.get(path)
        assert "TOP-SECRET" not in resp.text, path
        assert resp.status_code in (200, 404), path
        if resp.status_code == 200:
            assert "<div id=app>" in resp.text, path


def test_missing_dist_keeps_api_and_returns_404(settings, tmp_path):
    client = make_client(settings, tmp_path / "does-not-exist")
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    missing = client.get("/nope")
    assert missing.status_code == 404
