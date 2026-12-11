"""Biological presets registry for supported aquaculture species and growth stages."""

from typing import Dict, Tuple

from app.core.exceptions import InvalidPresetError
from app.schemas.aqua import BiologicalPreset, GrowthStage, Species

BIOLOGICAL_PRESETS: Dict[Tuple[Species, GrowthStage], BiologicalPreset] = {
    (Species.TILAPIA, GrowthStage.FINGERLING): BiologicalPreset(
        species=Species.TILAPIA,
        growth_stage=GrowthStage.FINGERLING,
        do_min_mg_l=5.0,
        do_target_mg_l=6.5,
        nh3_max_mg_l=0.03,
        nh3_safe_mg_l=0.015,
        temp_min_c=26.0,
        temp_max_c=30.0,
        ph_min=6.8,
        ph_max=7.8,
        ec_min_ms_cm=0.5,
        ec_max_ms_cm=1.5,
        feeding_rate_pct_bw=6.0,
        target_weight_g=50.0,
        market_price_per_kg=4.20,
    ),
    (Species.TILAPIA, GrowthStage.JUVENILE): BiologicalPreset(
        species=Species.TILAPIA,
        growth_stage=GrowthStage.JUVENILE,
        do_min_mg_l=4.5,
        do_target_mg_l=6.0,
        nh3_max_mg_l=0.05,
        nh3_safe_mg_l=0.025,
        temp_min_c=25.0,
        temp_max_c=30.0,
        ph_min=6.8,
        ph_max=8.0,
        ec_min_ms_cm=0.8,
        ec_max_ms_cm=2.0,
        feeding_rate_pct_bw=4.0,
        target_weight_g=200.0,
        market_price_per_kg=4.20,
    ),
    (Species.TILAPIA, GrowthStage.GROW_OUT): BiologicalPreset(
        species=Species.TILAPIA,
        growth_stage=GrowthStage.GROW_OUT,
        do_min_mg_l=4.0,
        do_target_mg_l=5.8,
        nh3_max_mg_l=0.06,
        nh3_safe_mg_l=0.03,
        temp_min_c=24.0,
        temp_max_c=30.0,
        ph_min=6.5,
        ph_max=8.2,
        ec_min_ms_cm=1.0,
        ec_max_ms_cm=2.5,
        feeding_rate_pct_bw=2.5,
        target_weight_g=500.0,
        market_price_per_kg=4.50,
    ),
    (Species.SEA_BASS, GrowthStage.FINGERLING): BiologicalPreset(
        species=Species.SEA_BASS,
        growth_stage=GrowthStage.FINGERLING,
        do_min_mg_l=5.8,
        do_target_mg_l=7.2,
        nh3_max_mg_l=0.02,
        nh3_safe_mg_l=0.01,
        temp_min_c=20.0,
        temp_max_c=25.0,
        ph_min=7.5,
        ph_max=8.3,
        ec_min_ms_cm=25.0,
        ec_max_ms_cm=45.0,
        feeding_rate_pct_bw=5.0,
        target_weight_g=40.0,
        market_price_per_kg=9.50,
    ),
    (Species.SEA_BASS, GrowthStage.JUVENILE): BiologicalPreset(
        species=Species.SEA_BASS,
        growth_stage=GrowthStage.JUVENILE,
        do_min_mg_l=5.5,
        do_target_mg_l=7.0,
        nh3_max_mg_l=0.03,
        nh3_safe_mg_l=0.015,
        temp_min_c=19.0,
        temp_max_c=26.0,
        ph_min=7.5,
        ph_max=8.4,
        ec_min_ms_cm=28.0,
        ec_max_ms_cm=48.0,
        feeding_rate_pct_bw=3.2,
        target_weight_g=180.0,
        market_price_per_kg=9.50,
    ),
    (Species.SEA_BASS, GrowthStage.GROW_OUT): BiologicalPreset(
        species=Species.SEA_BASS,
        growth_stage=GrowthStage.GROW_OUT,
        do_min_mg_l=5.0,
        do_target_mg_l=6.5,
        nh3_max_mg_l=0.04,
        nh3_safe_mg_l=0.02,
        temp_min_c=18.0,
        temp_max_c=26.0,
        ph_min=7.5,
        ph_max=8.4,
        ec_min_ms_cm=30.0,
        ec_max_ms_cm=52.0,
        feeding_rate_pct_bw=1.8,
        target_weight_g=450.0,
        market_price_per_kg=10.50,
    ),
}

_SPECIES_ALIASES: Dict[str, Species] = {
    "tilapia": Species.TILAPIA,
    "sea bass": Species.SEA_BASS,
    "sea_bass": Species.SEA_BASS,
    "seabass": Species.SEA_BASS,
}

_STAGE_ALIASES: Dict[str, GrowthStage] = {
    "fingerling": GrowthStage.FINGERLING,
    "juvenile": GrowthStage.JUVENILE,
    "grow-out": GrowthStage.GROW_OUT,
    "grow_out": GrowthStage.GROW_OUT,
    "growout": GrowthStage.GROW_OUT,
}


def resolve_species_and_stage(
    species_raw: str, stage_raw: str
) -> Tuple[Species, GrowthStage]:
    """Normalize species and growth stage strings into canonical enums."""
    species_key = species_raw.strip().lower()
    stage_key = stage_raw.strip().lower()
    species = _SPECIES_ALIASES.get(species_key)
    stage = _STAGE_ALIASES.get(stage_key)
    if species is None or stage is None:
        raise InvalidPresetError(
            f"Unsupported biological preset: species='{species_raw}', growth_stage='{stage_raw}'"
        )
    return species, stage


def get_biological_preset(
    species: Species, growth_stage: GrowthStage
) -> BiologicalPreset:
    """Return a copy of the biological preset for the given species and growth stage."""
    preset = BIOLOGICAL_PRESETS.get((species, growth_stage))
    if preset is None:
        raise InvalidPresetError(
            f"No biological preset found for {species.value} / {growth_stage.value}"
        )
    return preset.model_copy()
