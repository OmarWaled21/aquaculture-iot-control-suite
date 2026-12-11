from datetime import datetime, timezone

import pytest

from app.schemas.aqua import CostEntrySchema
from app.services.finance_service import FinanceService


def test_trapezoidal_kwh_integration() -> None:
    svc = FinanceService()
    # ((0 + 3000) / 2 * (1800 / 3600)) / 1000 = (1500 * 0.5) / 1000 = 0.75 kWh
    kwh = svc.integrate_kwh_trapezoidal(watts_old=0.0, watts_new=3000.0, dt_seconds=1800.0)
    assert kwh == pytest.approx(0.75, rel=1e-6)

    # Zero dt returns 0
    assert svc.integrate_kwh_trapezoidal(3000.0, 3000.0, 0.0) == 0.0


def test_commercial_slab_electricity_tariff_progressive_tiers() -> None:
    svc = FinanceService()
    assert svc.calculate_slab_electricity_cost(0.0) == 0.0
    assert svc.calculate_slab_electricity_cost(50.0) == pytest.approx(32.50, rel=1e-4)
    # 100*0.65 + 50*1.20 = 65 + 60 = 125
    assert svc.calculate_slab_electricity_cost(150.0) == pytest.approx(125.00, rel=1e-4)
    # 100*0.65 + 150*1.20 + 350*1.40 + 400*1.55 + 200*1.60 = 1675.0
    assert svc.calculate_slab_electricity_cost(1200.0) == pytest.approx(1675.00, rel=1e-4)


def test_cycle_week_calculation() -> None:
    svc = FinanceService()
    assert svc.calculate_cycle_week(0) == 1
    assert svc.calculate_cycle_week(6) == 1
    assert svc.calculate_cycle_week(7) == 2
    assert svc.calculate_cycle_week(14) == 3
    assert svc.calculate_cycle_week(35) == 6


def test_cycle_economics_roi_cost_per_kg_and_break_even() -> None:
    svc = FinanceService()
    now = datetime.now(timezone.utc)
    costs = [
        CostEntrySchema(id=1, category="FINGERLINGS", amount=3000.0, description="Stock", created_at=now),
        CostEntrySchema(id=2, category="FEED", amount=2000.0, description="Feed", created_at=now),
    ]
    # total_kwh = 100 -> electricity_cost = 65.0 -> total_cost = 5065.0
    # expected_biomass_kg = 20000 * (1 - 10/100) * (250/1000) = 20000 * 0.9 * 0.25 = 4500.0 kg
    # projected_revenue = 4500 * 4.0 = 18000.0
    # projected_profit = 18000 - 5065 = 12935.0
    # cost_per_kg = 5065 / 4500 = 1.12555...
    # roi_pct = (12935 / 5065) * 100 = 255.3799...
    # break_even_weight_kg = 5065 / 4.0 = 1266.25 kg
    summary = svc.calculate_economics(
        total_kwh=100.0,
        costs=costs,
        fingerlings_count=20000,
        mortality_pct=10.0,
        target_weight_g=250.0,
        market_price_per_kg=4.0,
    )

    assert summary.electricity_cost == pytest.approx(65.0, rel=1e-4)
    assert summary.operational_costs_total == pytest.approx(5000.0, rel=1e-4)
    assert summary.total_cost == pytest.approx(5065.0, rel=1e-4)
    assert summary.expected_biomass_kg == pytest.approx(4500.0, rel=1e-4)
    assert summary.projected_revenue == pytest.approx(18000.0, rel=1e-4)
    assert summary.projected_profit == pytest.approx(12935.0, rel=1e-4)
    assert summary.cost_per_kg == pytest.approx(5065.0 / 4500.0, rel=1e-4)
    assert summary.roi_pct == pytest.approx((12935.0 / 5065.0) * 100.0, rel=1e-4)
    assert summary.break_even_weight_kg == pytest.approx(1266.25, rel=1e-4)
    assert summary.cost_breakdown["FINGERLINGS"] == 3000.0
    assert summary.cost_breakdown["METERED_ELECTRICITY"] == 65.0


def test_cycle_economics_zero_cost_and_zero_biomass_guards() -> None:
    svc = FinanceService()
    summary = svc.calculate_economics(
        total_kwh=0.0,
        costs=[],
        fingerlings_count=0,
        mortality_pct=100.0,
        target_weight_g=200.0,
        market_price_per_kg=0.0,
    )
    assert summary.roi_pct == 0.0
    assert summary.cost_per_kg == 0.0
    assert summary.break_even_weight_kg == 0.0
