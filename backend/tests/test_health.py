"""Process liveness through the real middleware stack, without running the production lifespan."""
import asyncio
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker
from starlette.background import BackgroundTask

from app import accounts, changes, main
from app.database import get_db
from tests.health_fakes import block_lab_calls


@pytest.mark.parametrize("mode", ["open", "shared", "accounts"])
async def test_liveness_is_independent_of_lab_and_auth(mode, monkeypatch, db_session):
    settings = SimpleNamespace(accounts_enabled=mode == "accounts",
                               lab_manager_password="" if mode == "open" else "fixture-only")
    for module in (main, accounts):
        monkeypatch.setattr(module, "get_settings", lambda: settings)
    monkeypatch.setattr(main, "_basic_failures", {})
    lab_calls = block_lab_calls(monkeypatch)
    db_requests = []

    async def override_db():
        db_requests.append("get_db")
        yield db_session

    monkeypatch.setitem(main.app.dependency_overrides, get_db, override_db)
    async with AsyncClient(transport=ASGITransport(app=main.app), base_url="http://test") as client:
        with monkeypatch.context() as probe:
            # Catch every imported AsyncSessionLocal alias, even if a future handler swallows errors.
            forbidden = Mock(side_effect=AssertionError("liveness must not start work"))
            probe.setattr(async_sessionmaker, "__call__", forbidden)
            probe.setattr(accounts, "identity", forbidden)
            probe.setattr(accounts, "renew", forbidden)
            probe.setattr(main, "_basic_throttle", forbidden)
            probe.setattr(changes, "record", forbidden)
            probe.setattr(BackgroundTask, "__init__", forbidden)
            probe.setattr(asyncio, "create_task", forbidden)

            for path, headers in [
                ("/api/health", {}),
                ("/api/health?x", {"Cookie": "dcim_session=fixture", "Authorization": "Basic invalid"}),
            ]:
                response = await client.get(path, headers=headers)
                assert response.status_code == 200
                assert response.content == b'{"status":"ok"}'
                assert response.headers["content-type"] == "application/json"
                assert response.headers["cache-control"] == "no-store"
                assert "set-cookie" not in response.headers
            forbidden.assert_not_called()
            assert not db_requests and not main._basic_failures
            assert not any(lab_calls.values()), lab_calls

        # A database-backed control proves the override and the original access policy still apply.
        devices = await client.get("/api/devices/")
        if mode == "open":
            assert devices.status_code == 200 and devices.json() == []
            assert db_requests == ["get_db"]
        else:
            assert devices.status_code == 401 and not db_requests
            for method in ("HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"):
                assert (await client.request(method, "/api/health")).status_code == 401, method
            for path in ("/api/health/", "/api/healthz", "/api/%68ealth"):
                assert (await client.get(path)).status_code == 401, path
            if mode == "accounts":
                assert (await client.post("/api/health", headers={"Origin": "http://other.test"})).status_code == 403
