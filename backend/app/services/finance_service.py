from typing import Dict, List, Tuple

from app.schemas.aqua import CostEntrySchema, EconomicsSummary

# Progressive commercial electricity tariff slabs: (upper_bound_kwh, rate_per_kwh)
COMMERCIAL_ELECTRICITY_SLABS: List[Tuple[float, float]] = [
    (100.0, 0.65),
    (250.0, 1.20),
    (600.0, 1.40),
    (1000.0, 1.55),
    (float("inf"), 1.60),
]


class FinanceService:
    """
    Aquaculture energy integration, commercial slab billing, and cycle economics engine.
    """

    @staticmethod
    def integrate_kwh_trapezoidal(
        watts_old: float, watts_new: float, dt_seconds: float
    ) -> float:
        """
        Trapezoidal kWh integration:
          ((W_old + W_new) / 2 * (dt / 3600)) / 1000
        """
        if dt_seconds <= 0.0:
            return 0.0
        w_old = max(0.0, watts_old)
        w_new = max(0.0, watts_new)
        return ((w_old + w_new) / 2.0 * (dt_seconds / 3600.0)) / 1000.0

    @staticmethod
    def calculate_slab_electricity_cost(total_kwh: float) -> float:
        """Compute progressive commercial slab electricity cost for cumulative kWh."""
        if total_kwh <= 0.0:
            return 0.0

        remaining = total_kwh
        prev_bound = 0.0
        total_cost = 0.0

        for upper_bound, rate in COMMERCIAL_ELECTRICITY_SLABS:
            if remaining <= 0.0:
                break
            slab_width = upper_bound - prev_bound
            kwh_in_slab = min(remaining, slab_width)
            total_cost += kwh_in_slab * rate
            remaining -= kwh_in_slab
            prev_bound = upper_bound

        return round(total_cost, 4)

    @staticmethod
    def calculate_cycle_week(days_elapsed: int) -> int:
        """Calculate production cycle week: max(1, (days // 7) + 1)."""
        return max(1, (max(0, days_elapsed) // 7) + 1)

    @staticmethod
    def calculate_expected_biomass_kg(
        fingerlings_count: int, mortality_pct: float, target_weight_g: float
    ) -> float:
        """
        expected_biomass_kg = fingerlings * (1 - mortality / 100) * (target_weight_g / 1000)
        """
        survival_rate = max(0.0, min(1.0, 1.0 - (mortality_pct / 100.0)))
        return max(0, fingerlings_count) * survival_rate * (max(0.0, target_weight_g) / 1000.0)

    def calculate_economics(
        self,
        total_kwh: float,
        costs: List[CostEntrySchema],
        fingerlings_count: int,
        mortality_pct: float,
        target_weight_g: float,
        market_price_per_kg: float,
    ) -> EconomicsSummary:
        """Compute complete cycle financial KPIs, ROI, cost/kg, and break-even weight."""
        electricity_cost = self.calculate_slab_electricity_cost(total_kwh)

        breakdown: Dict[str, float] = {}
        operational_costs_total = 0.0
        for entry in costs:
            breakdown[entry.category] = round(
                breakdown.get(entry.category, 0.0) + entry.amount, 4
            )
            operational_costs_total += entry.amount

        if electricity_cost > 0.0:
            breakdown["METERED_ELECTRICITY"] = round(electricity_cost, 4)

        total_cost = operational_costs_total + electricity_cost
        expected_biomass_kg = self.calculate_expected_biomass_kg(
            fingerlings_count=fingerlings_count,
            mortality_pct=mortality_pct,
            target_weight_g=target_weight_g,
        )
        projected_revenue = expected_biomass_kg * market_price_per_kg
        projected_profit = projected_revenue - total_cost
        cost_per_kg = (
            total_cost / expected_biomass_kg if expected_biomass_kg > 0.0 else 0.0
        )
        roi_pct = (projected_profit / total_cost) * 100.0 if total_cost > 0.0 else 0.0
        break_even_weight_kg = (
            total_cost / market_price_per_kg if market_price_per_kg > 0.0 else 0.0
        )

        return EconomicsSummary(
            total_kwh=round(total_kwh, 6),
            electricity_cost=round(electricity_cost, 4),
            operational_costs_total=round(operational_costs_total, 4),
            total_cost=round(total_cost, 4),
            expected_biomass_kg=round(expected_biomass_kg, 4),
            projected_revenue=round(projected_revenue, 4),
            projected_profit=round(projected_profit, 4),
            cost_per_kg=round(cost_per_kg, 4),
            roi_pct=round(roi_pct, 4),
            break_even_weight_kg=round(break_even_weight_kg, 4),
            cost_breakdown=breakdown,
        )
