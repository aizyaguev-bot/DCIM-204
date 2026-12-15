"""Fail-closed lab fakes shared by the ASGI tests and the loopback health fixture."""
import json

from app import alerts, main, name_sync, ping_monitor


def block_lab_calls(monkeypatch, counter_file=None):
    counts = {}

    def save():
        if counter_file is not None:
            counter_file.write_text(json.dumps(counts), encoding="utf-8")

    def block(target, *names):
        for name in names:
            key = f"{target.__name__}.{name}"
            counts[key] = 0

            def forbidden(*args, _key=key, **kwargs):
                counts[_key] += 1
                save()
                raise AssertionError(f"Unexpected lab call: {_key}")

            monkeypatch.setattr(target, name, forbidden)

    # Patch constructors on the classes themselves to catch already-imported aliases.
    block(main.pdus.RaritanPduDriver, "__init__")
    block(main.kvms.RaritanKvmDriver, "__init__")
    for router in (main.pdus, main.kvms):
        block(router, "_fetch_status", "_refresh_background")
    block(name_sync, "start", "queue", "push", "live_compare", "_driver_factory")
    block(main, "_warm_cache", "monitor_loop", "alert_loop")
    block(ping_monitor, "monitor_loop")
    block(alerts, "alert_loop")
    save()
    return counts
