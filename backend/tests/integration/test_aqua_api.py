import json
from pathlib import Path
from typing import Iterator

from fastapi.testclient import TestClient
import pytest

from app.core.config import get_settings
from app.core.dependencies import get_repository, get_simulator_service
from app.main import create_app
from app.schemas.aqua import AquaSnapshot


def _clear_di_caches() -> None:
    if get_repository.cache_info().currsize > 0:
        repo = get_repository()
        engine = getattr(repo, "_engine", None)
        if engine is not None:
            engine.dispose()
    get_settings.cache_clear()
    get_repository.cache_clear()
    get_simulator_service.cache_clear()


@pytest.fixture
def isolated_db_url(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> str:
    """Configure an isolated SQLite database and fast WS broadcast interval per test."""
    db_file = tmp_path / "test_aquaculture.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    monkeypatch.setenv("WS_BROADCAST_INTERVAL_SECONDS", "0.1")
    _clear_di_caches()
    return db_url


@pytest.fixture
def client(isolated_db_url: str) -> Iterator[TestClient]:
    """FastAPI TestClient backed by an isolated temporary SQLite database."""
    _ = isolated_db_url
    app = create_app()
    with TestClient(app) as test_client:
        yield test_client
    _clear_di_caches()


def _get_pond(snapshot: dict, pond_id: str = "POND-01") -> dict:
    return next(p for p in snapshot["ponds"] if p["pond_id"] == pond_id)


def _get_aerator(pond: dict, aerator_id: str = "AER-1") -> dict:
    return next(a for a in pond["aerators"] if a["aerator_id"] == aerator_id)


def test_health_and_initial_aqua_state(client: TestClient) -> None:
    health_resp = client.get("/api/health")
    assert health_resp.status_code == 200
    assert health_resp.json() == {
        "status": "ok",
        "service": "aquaculture-iot-control-suite",
    }

    state_resp = client.get("/api/aqua/state")
    assert state_resp.status_code == 200
    data = state_resp.json()
    snapshot = AquaSnapshot.model_validate(data)

    assert snapshot.simulation_seconds == 0.0
    assert snapshot.cycle.species.value == "Tilapia"
    assert snapshot.cycle.growth_stage.value == "Juvenile"
    assert len(snapshot.ponds) == 2
    assert {p.pond_id for p in snapshot.ponds} == {"POND-01", "POND-02"}
    for pond in snapshot.ponds:
        assert len(pond.aerators) == 2
        assert pond.water_quality_safe is True
        assert pond.feeder.state.value == "OFF"


def test_aerator_mode_and_dual_sync_on_manual_modes(client: TestClient) -> None:
    # Enter MANUAL_SMART via AER-1 -> synchronizes AER-2 in the same pond
    resp = client.post(
        "/api/aqua/ponds/POND-01/aerators/AER-1/mode",
        json={"mode": "MANUAL_SMART", "is_on": True},
    )
    assert resp.status_code == 200
    pond = _get_pond(resp.json(), "POND-01")
    aer1 = _get_aerator(pond, "AER-1")
    aer2 = _get_aerator(pond, "AER-2")

    assert aer1["mode"] == "MANUAL_SMART"
    assert aer2["mode"] == "MANUAL_SMART"
    assert aer1["is_on"] is True
    assert aer2["is_on"] is True
    assert aer1["ac_detected"] is True
    assert aer2["ac_detected"] is True
    assert pond["current_power_watts"] == pytest.approx(3000.0)

    # Other pond remains unaffected in AUTO
    pond2 = _get_pond(resp.json(), "POND-02")
    assert _get_aerator(pond2, "AER-1")["mode"] == "AUTO"

    # Exit manual mode via AER-2 -> synchronizes AER-1 back to AUTO
    resp_exit = client.post(
        "/api/aqua/ponds/POND-01/aerators/AER-2/mode",
        json={"mode": "AUTO"},
    )
    assert resp_exit.status_code == 200
    pond_after = _get_pond(resp_exit.json(), "POND-01")
    assert _get_aerator(pond_after, "AER-1")["mode"] == "AUTO"
    assert _get_aerator(pond_after, "AER-2")["mode"] == "AUTO"
    assert _get_aerator(pond_after, "AER-1")["is_on"] is False
    assert _get_aerator(pond_after, "AER-2")["is_on"] is False

    # Unknown pond / aerator returns 404
    missing_pond = client.post(
        "/api/aqua/ponds/POND-99/aerators/AER-1/mode",
        json={"mode": "AUTO"},
    )
    assert missing_pond.status_code == 404

    missing_aer = client.post(
        "/api/aqua/ponds/POND-01/aerators/AER-99/mode",
        json={"mode": "AUTO"},
    )
    assert missing_aer.status_code == 404


def test_feeder_dispense_nominal_and_under_dispense_fault(client: TestClient) -> None:
    # Nominal dispense (100% of target) -> ON, decrements hopper weight
    nominal_resp = client.post(
        "/api/aqua/ponds/POND-01/feeder/dispense",
        json={"target_kg": 10.0, "actual_kg": 9.5},
    )
    assert nominal_resp.status_code == 200
    feeder = _get_pond(nominal_resp.json(), "POND-01")["feeder"]
    assert feeder["state"] == "ON"
    assert feeder["dispense_fault"] is False
    assert feeder["last_target_kg"] == pytest.approx(10.0)
    assert feeder["last_actual_kg"] == pytest.approx(9.5)
    assert feeder["food_weight_kg"] == pytest.approx(240.5)
    assert feeder["total_dispensed_kg"] == pytest.approx(9.5)

    # Under-dispense (< 90% of target_kg) -> ERROR + FEEDER_ERROR alert
    fault_resp = client.post(
        "/api/aqua/ponds/POND-01/feeder/dispense",
        json={"target_kg": 10.0, "actual_kg": 8.5},
    )
    assert fault_resp.status_code == 200
    fault_data = fault_resp.json()
    fault_feeder = _get_pond(fault_data, "POND-01")["feeder"]
    assert fault_feeder["state"] == "ERROR"
    assert fault_feeder["dispense_fault"] is True
    assert fault_feeder["last_actual_kg"] == pytest.approx(8.5)
    assert fault_feeder["food_weight_kg"] == pytest.approx(232.0)
    assert any(
        a["pond_id"] == "POND-01" and a["code"] == "FEEDER_ERROR"
        for a in fault_data["alerts"]
    )

    # Unknown pond returns 404
    missing_resp = client.post(
        "/api/aqua/ponds/POND-99/feeder/dispense",
        json={"target_kg": 5.0},
    )
    assert missing_resp.status_code == 404


def test_telemetry_water_quality_interlock_low_do_and_high_nh3(
    client: TestClient,
) -> None:
    # Low DO (< 4.5 mg/L for Tilapia Juvenile) -> feeder STOPPED, AUTO aerators ON
    low_do_resp = client.post(
        "/api/aqua/ponds/POND-01/telemetry",
        json={"dissolved_oxygen_mg_l": 3.8},
    )
    assert low_do_resp.status_code == 200
    low_do_data = low_do_resp.json()
    pond = _get_pond(low_do_data, "POND-01")
    assert pond["water_quality_safe"] is False
    assert pond["feeder"]["state"] == "STOPPED"
    assert _get_aerator(pond, "AER-1")["is_on"] is True
    assert _get_aerator(pond, "AER-2")["is_on"] is True
    assert any(
        a["pond_id"] == "POND-01" and a["code"] == "WATER_QUALITY_UNSAFE"
        for a in low_do_data["alerts"]
    )
    assert any(
        a["pond_id"] == "POND-01" and a["code"] == "FEEDER_INTERLOCK_STOPPED"
        for a in low_do_data["alerts"]
    )

    # Recover DO -> feeder returns to OFF, AUTO aerators turn OFF
    recover_resp = client.post(
        "/api/aqua/ponds/POND-01/telemetry",
        json={"dissolved_oxygen_mg_l": 6.5},
    )
    assert recover_resp.status_code == 200
    pond_rec = _get_pond(recover_resp.json(), "POND-01")
    assert pond_rec["water_quality_safe"] is True
    assert pond_rec["feeder"]["state"] == "OFF"

    # High NH3 (> 0.05 mg/L for Tilapia Juvenile) -> feeder STOPPED
    high_nh3_resp = client.post(
        "/api/aqua/ponds/POND-01/telemetry",
        json={"ammonia_mg_l": 0.08},
    )
    assert high_nh3_resp.status_code == 200
    pond_nh3 = _get_pond(high_nh3_resp.json(), "POND-01")
    assert pond_nh3["water_quality_safe"] is False
    assert pond_nh3["feeder"]["state"] == "STOPPED"


def test_telemetry_ac_loss_triggers_phase_loss_fault_after_15s(
    client: TestClient,
) -> None:
    # Command AER-1 & AER-2 ON in MANUAL_SMART
    mode_resp = client.post(
        "/api/aqua/ponds/POND-01/aerators/AER-1/mode",
        json={"mode": "MANUAL_SMART", "is_on": True},
    )
    assert mode_resp.status_code == 200

    # Simulate AC loss on AER-1 while relay remains commanded ON
    ac_loss_resp = client.post(
        "/api/aqua/ponds/POND-01/telemetry",
        json={"aerator_ac_detected": {"AER-1": False}},
    )
    assert ac_loss_resp.status_code == 200
    aer1 = _get_aerator(_get_pond(ac_loss_resp.json(), "POND-01"), "AER-1")
    assert aer1["ac_detected"] is False
    assert aer1["phase_loss_fault"] is False
    assert aer1["power_watts"] == 0.0

    # Step 14s -> still below 15s threshold
    step14 = client.post("/api/aqua/simulator/step", json={"seconds": 14.0})
    assert step14.status_code == 200
    aer1_14 = _get_aerator(_get_pond(step14.json(), "POND-01"), "AER-1")
    assert aer1_14["phase_loss_elapsed_seconds"] == pytest.approx(14.0)
    assert aer1_14["phase_loss_fault"] is False

    # Step +1s (= 15s) -> phase-loss fault triggers on AER-1, AER-2 remains healthy
    step1 = client.post("/api/aqua/simulator/step", json={"seconds": 1.0})
    assert step1.status_code == 200
    step1_data = step1.json()
    pond = _get_pond(step1_data, "POND-01")
    aer1_15 = _get_aerator(pond, "AER-1")
    aer2_15 = _get_aerator(pond, "AER-2")
    assert aer1_15["phase_loss_fault"] is True
    assert aer1_15["phase_loss_elapsed_seconds"] == pytest.approx(15.0)
    assert aer1_15["power_watts"] == 0.0
    assert aer2_15["phase_loss_fault"] is False
    assert aer2_15["power_watts"] == pytest.approx(1500.0)
    assert any(
        a["pond_id"] == "POND-01"
        and a["source"] == "AER-1"
        and a["code"] == "PHASE_LOSS_FAULT"
        for a in step1_data["alerts"]
    )


def test_telemetry_lux_hysteresis_and_ec_ph_periodic_pulse(
    client: TestClient,
) -> None:
    # Switch AER-1 to LUX mode (default thresholds: on < 150, off > 300)
    lux_mode = client.post(
        "/api/aqua/ponds/POND-01/aerators/AER-1/mode",
        json={"mode": "LUX"},
    )
    assert lux_mode.status_code == 200
    assert _get_aerator(_get_pond(lux_mode.json()), "AER-1")["is_on"] is False

    # LUX drops below 150 -> turns ON
    low_lux = client.post(
        "/api/aqua/ponds/POND-01/telemetry",
        json={"lux": 100.0},
    )
    assert low_lux.status_code == 200
    assert _get_aerator(_get_pond(low_lux.json()), "AER-1")["is_on"] is True

    # LUX in deadband (220) -> stays ON
    mid_lux_on = client.post(
        "/api/aqua/ponds/POND-01/telemetry",
        json={"lux": 220.0},
    )
    assert mid_lux_on.status_code == 200
    assert _get_aerator(_get_pond(mid_lux_on.json()), "AER-1")["is_on"] is True

    # LUX rises above 300 -> turns OFF
    high_lux = client.post(
        "/api/aqua/ponds/POND-01/telemetry",
        json={"lux": 350.0},
    )
    assert high_lux.status_code == 200
    assert _get_aerator(_get_pond(high_lux.json()), "AER-1")["is_on"] is False

    # LUX in deadband (220) -> stays OFF
    mid_lux_off = client.post(
        "/api/aqua/ponds/POND-01/telemetry",
        json={"lux": 220.0},
    )
    assert mid_lux_off.status_code == 200
    assert _get_aerator(_get_pond(mid_lux_off.json()), "AER-1")["is_on"] is False

    # EC/pH periodic pulse: push EC below 0.8 and pH below 6.8 (Tilapia Juvenile)
    fert_trigger = client.post(
        "/api/aqua/ponds/POND-01/telemetry",
        json={"ec_ms_cm": 0.4, "ph": 6.2, "sensor_valid": True},
    )
    assert fert_trigger.status_code == 200
    fert = _get_pond(fert_trigger.json(), "POND-01")["fertigation"]
    assert fert["ec_dosing_active"] is True
    assert fert["ph_dosing_active"] is True
    assert fert["total_pulses"] == 1

    # Complete 5s pulse -> enters 30s cooldown
    step_5s = client.post("/api/aqua/simulator/step", json={"seconds": 5.0})
    assert step_5s.status_code == 200
    fert_5s = _get_pond(step_5s.json(), "POND-01")["fertigation"]
    assert fert_5s["ec_dosing_active"] is False
    assert fert_5s["ph_dosing_active"] is False
    assert fert_5s["cooldown_remaining_seconds"] == pytest.approx(30.0)
    assert fert_5s["total_pulses"] == 1

    # During cooldown (15s) -> still 1 pulse, 15s remaining
    step_15s = client.post("/api/aqua/simulator/step", json={"seconds": 15.0})
    fert_15s = _get_pond(step_15s.json(), "POND-01")["fertigation"]
    assert fert_15s["cooldown_remaining_seconds"] == pytest.approx(15.0)
    assert fert_15s["total_pulses"] == 1

    # Finish cooldown (15s), then step 1s -> pulse 2 triggers
    client.post("/api/aqua/simulator/step", json={"seconds": 15.0})
    step_pulse2 = client.post("/api/aqua/simulator/step", json={"seconds": 1.0})
    fert_p2 = _get_pond(step_pulse2.json(), "POND-01")["fertigation"]
    assert fert_p2["ec_dosing_active"] is True
    assert fert_p2["ph_dosing_active"] is True
    assert fert_p2["total_pulses"] == 2

    # Sensor invalid -> immediate fertigation safety cutoff
    cutoff_resp = client.post(
        "/api/aqua/ponds/POND-01/telemetry",
        json={"sensor_valid": False},
    )
    assert cutoff_resp.status_code == 200
    cutoff_data = cutoff_resp.json()
    fert_cut = _get_pond(cutoff_data, "POND-01")["fertigation"]
    assert fert_cut["safety_cutoff"] is True
    assert fert_cut["ec_dosing_active"] is False
    assert fert_cut["ph_dosing_active"] is False
    assert any(
        a["pond_id"] == "POND-01" and a["code"] == "FERTIGATION_SENSOR_CUTOFF"
        for a in cutoff_data["alerts"]
    )


def test_cycle_stage_presets_update(client: TestClient) -> None:
    resp = client.post(
        "/api/aqua/cycle/stage",
        json={"species": "Sea Bass", "growth_stage": "Grow-Out"},
    )
    assert resp.status_code == 200
    data = resp.json()
    cycle = data["cycle"]
    assert cycle["species"] == "Sea Bass"
    assert cycle["growth_stage"] == "Grow-Out"
    assert cycle["target_weight_g"] == pytest.approx(450.0)
    assert cycle["market_price_per_kg"] == pytest.approx(10.5)
    assert cycle["presets"]["do_min_mg_l"] == pytest.approx(5.0)
    assert cycle["presets"]["ec_min_ms_cm"] == pytest.approx(30.0)
    assert cycle["presets"]["ec_max_ms_cm"] == pytest.approx(52.0)

    pond = _get_pond(data, "POND-01")
    assert pond["fertigation"]["ec_target_min"] == pytest.approx(30.0)
    assert pond["fertigation"]["ec_target_max"] == pytest.approx(52.0)
    assert pond["fertigation"]["ph_target_min"] == pytest.approx(7.5)
    assert pond["fertigation"]["ph_target_max"] == pytest.approx(8.4)

    # Unsupported preset returns 422
    bad_resp = client.post(
        "/api/aqua/cycle/stage",
        json={"species": "Salmon", "growth_stage": "Adult"},
    )
    assert bad_resp.status_code == 422


def test_cycle_costs_sqlite_persistence_and_economics_recalculation(
    client: TestClient,
) -> None:
    # Initial operational costs: 3200 + 1850 = 5050.0
    # Add 950.0 LABOR -> total_cost = 6000.0
    cost_resp = client.post(
        "/api/aqua/cycle/costs",
        json={
            "category": "labor",
            "amount": 950.0,
            "description": "Technician weekly wages",
        },
    )
    assert cost_resp.status_code == 200
    econ = cost_resp.json()["cycle"]["economics"]

    # expected_biomass_kg = 20000 * 0.95 * 0.2 = 3800.0 kg
    # projected_revenue = 3800.0 * 4.20 = 15960.0
    # cost_per_kg = 6000.0 / 3800.0 = 1.5789
    # roi_pct = ((15960.0 - 6000.0) / 6000.0) * 100 = 166.0
    # break_even_weight_kg = 6000.0 / 4.20 = 1428.5714
    assert econ["operational_costs_total"] == pytest.approx(6000.0)
    assert econ["total_cost"] == pytest.approx(6000.0)
    assert econ["expected_biomass_kg"] == pytest.approx(3800.0)
    assert econ["projected_revenue"] == pytest.approx(15960.0)
    assert econ["cost_per_kg"] == pytest.approx(6000.0 / 3800.0, rel=1e-4)
    assert econ["roi_pct"] == pytest.approx(166.0, rel=1e-4)
    assert econ["break_even_weight_kg"] == pytest.approx(6000.0 / 4.20, rel=1e-4)
    assert econ["cost_breakdown"]["LABOR"] == pytest.approx(950.0)

    # Simulate process restart against the same SQLite DB to verify persistence
    _clear_di_caches()
    restarted_app = create_app()
    with TestClient(restarted_app) as restarted_client:
        reloaded = restarted_client.get("/api/aqua/state")
        assert reloaded.status_code == 200
        reloaded_cycle = reloaded.json()["cycle"]
        assert len(reloaded_cycle["costs"]) == 3
        assert any(c["category"] == "LABOR" and c["amount"] == pytest.approx(950.0) for c in reloaded_cycle["costs"])
        assert reloaded_cycle["economics"]["total_cost"] == pytest.approx(6000.0)
        assert reloaded_cycle["economics"]["roi_pct"] == pytest.approx(166.0, rel=1e-4)


def test_simulator_step_trapezoidal_kwh_and_runtime_accumulation(
    client: TestClient,
) -> None:
    # Turn both aerators on in POND-01 via MANUAL_SMART (3000W total)
    client.post(
        "/api/aqua/ponds/POND-01/aerators/AER-1/mode",
        json={"mode": "MANUAL_SMART", "is_on": True},
    )

    # Step 1800 seconds (0.5 h) -> 3.0 kW * 0.5 h = 1.5 kWh
    step_resp = client.post("/api/aqua/simulator/step", json={"seconds": 1800.0})
    assert step_resp.status_code == 200
    data = step_resp.json()

    assert data["simulation_seconds"] == pytest.approx(1800.0)
    pond1 = _get_pond(data, "POND-01")
    assert pond1["energy_kwh"] == pytest.approx(1.5, rel=1e-5)
    assert _get_aerator(pond1, "AER-1")["daily_runtime_seconds"] == pytest.approx(1800.0)
    assert _get_aerator(pond1, "AER-2")["daily_runtime_seconds"] == pytest.approx(1800.0)

    # First slab rate is 0.65/kWh -> 1.5 * 0.65 = 0.975
    assert pond1["electricity_cost"] == pytest.approx(0.975, rel=1e-4)
    assert data["cycle"]["economics"]["total_kwh"] == pytest.approx(1.5, rel=1e-5)
    assert data["cycle"]["economics"]["electricity_cost"] == pytest.approx(0.975, rel=1e-4)


def _recv_until(ws: object, predicate: object, max_reads: int = 10) -> dict:
    for _ in range(max_reads):
        msg = ws.receive_json()  # type: ignore[attr-defined]
        if predicate(msg):  # type: ignore[operator]
            return msg
    raise AssertionError("Expected WebSocket message not received within max_reads")


def test_websocket_aqua_connection_commands_and_live_broadcast(
    client: TestClient,
) -> None:
    with client.websocket_connect("/ws/aqua") as ws:
        # Initial telemetry push on connect
        initial_msg = ws.receive_json()
        assert initial_msg["type"] == "telemetry"
        initial_snapshot = AquaSnapshot.model_validate(initial_msg["data"])
        assert initial_snapshot.simulation_seconds == 0.0

        # Ping / Pong
        ws.send_json({"action": "ping"})
        pong_msg = _recv_until(ws, lambda m: m.get("type") == "pong")
        assert pong_msg == {"type": "pong"}

        # Explicit snapshot request
        ws.send_json({"action": "snapshot"})
        snap_msg = _recv_until(ws, lambda m: m.get("type") == "telemetry")
        AquaSnapshot.model_validate(snap_msg["data"])

        # Interactive simulation tick advances clock and returns updated snapshot
        ws.send_json({"action": "tick", "seconds": 5.0})
        tick_msg = _recv_until(
            ws,
            lambda m: m.get("type") == "telemetry"
            and m.get("data", {}).get("simulation_seconds", 0.0) >= 5.0,
        )
        tick_snapshot = AquaSnapshot.model_validate(tick_msg["data"])
        assert tick_snapshot.simulation_seconds >= 5.0

        # Periodic live broadcast arrives automatically (WS_BROADCAST_INTERVAL_SECONDS=0.1)
        broadcast_msg = _recv_until(ws, lambda m: m.get("type") == "telemetry")
        AquaSnapshot.model_validate(broadcast_msg["data"])

        # Invalid JSON / invalid action / invalid tick return structured error messages
        ws.send_text("not-json")
        err_json = _recv_until(ws, lambda m: m.get("type") == "error")
        assert err_json["type"] == "error"

        ws.send_text(json.dumps({"action": "unknown_cmd"}))
        err_action = _recv_until(ws, lambda m: m.get("type") == "error")
        assert err_action["type"] == "error"

        ws.send_json({"action": "tick", "seconds": -1.0})
        err_tick = _recv_until(ws, lambda m: m.get("type") == "error")
        assert err_tick["type"] == "error"
