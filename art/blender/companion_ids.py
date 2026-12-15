"""Content IDs shared by Blender, the atlas builder and the coverage check."""

HOUSES = ("orcs", "fairies", "dwarves", "undead", "tideborn", "automata")
SPECIALISTS = [f"core:{house}-{role}" for house in HOUSES for role in ("commander", "engineer")]
CARTS = ["economy:caravan", "core:undead-corpse-wagon"]
BEASTS = ["world-guardian", "world-monster"]
LANTERN_UNITS = ["lantern:sentinel", "lantern:duelist"]
BUILDINGS = [f"core:{house}-beacon" for house in HOUSES] + [
    "core:field-barricade",
    "core:orcs-trophy-standard",
    "core:fairies-enchanted-grove",
    "core:dwarves-tunnel",
    "core:undead-necropolis-outpost",
    "core:automata-power-relay",
    "economy:warehouse",
    "economy:extractor",
    "economy:deep-mine",
    "lantern:hall",
]
PICKUPS = ["artifact-ember-blade", "artifact-iron-aegis", "artifact-wind-charm"]
BANNERS = [f"{house}-victory-banner" for house in HOUSES]
SEALS = [f"{house}-honor-seal" for house in HOUSES]
# Loop lengths and playback rates are presentation data only.
LOOPS = {
    **{name: (8, 6) for name in PICKUPS + BANNERS},
    "objective-banner": (8, 8),
    "objective-relic": (8, 6),
    "world-fire": (12, 12),
}
FIELD_PROPS = [*LOOPS, *SEALS, "remains"]
PROPS = [
    "sapling",
    "market",
    "cargo",
    "salvage",
    "village",
    "monster-den",
    "passage",
    "tile-ice",
    "tile-forest",
    "tile-sand",
    "tile-snow",
] + FIELD_PROPS
UNITS = SPECIALISTS + CARTS + BEASTS + LANTERN_UNITS
