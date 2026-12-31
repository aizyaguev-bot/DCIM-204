"""Exercise the real middleware and route order in process, without app startup."""
import pytest
from httpx import ASGITransport, AsyncClient

from app import main


@pytest.fixture
async def public_client(tmp_path, monkeypatch):
    monkeypatch.setattr(main.get_settings(), "accounts_enabled", True)
    monkeypatch.setattr(main, "FRONTEND_DIST", tmp_path)
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text('<link rel="icon" href="/assets/nvidia-mark-A_b-1.svg">')
    (tmp_path / "assets/nvidia-mark-old.svg").write_bytes(b"stale")
    async with AsyncClient(transport=ASGITransport(app=main.app), base_url="http://test") as client:
        yield client


async def test_favicon_is_exact_and_public(public_client, tmp_path):
    svg = b'<svg xmlns="http://www.w3.org/2000/svg"/>'
    (tmp_path / "assets/nvidia-mark-A_b-1.svg").write_bytes(svg)
    for method in ("GET", "HEAD"):
        response = await public_client.request(method, "/favicon.ico")
        assert response.status_code == 200
        assert response.headers["content-type"] == "image/svg+xml"
        assert response.headers["content-length"] == str(len(svg))
        assert response.content == (svg if method == "GET" else b"")
    assert (await public_client.post("/favicon.ico")).status_code == 405

    for path in ("/favicon.ico/x", "/favicon.ico/", "/other.ico"):
        response = await public_client.get(path)
        assert response.status_code == 200
        assert response.content == (tmp_path / "index.html").read_bytes()
        assert response.headers["cache-control"] == "no-cache, no-store, must-revalidate"


async def test_missing_favicon_never_serves_stale_asset_or_spa(public_client):
    assert (await public_client.get("/favicon.ico")).status_code == 404
