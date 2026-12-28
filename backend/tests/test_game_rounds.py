"""The game's round builder (scripts/game_rounds.py): which aircraft become the decoys."""

from __future__ import annotations

import importlib.util
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("game_rounds", ROOT / "scripts" / "game_rounds.py")
assert spec and spec.loader
game_rounds = importlib.util.module_from_spec(spec)
spec.loader.exec_module(game_rounds)

ANSWER = [(25.0, 55.0), (25.0, 56.0)]  # where the spoofed aircraft is at the jump, and at the round's end


def cand(hx: str, at: tuple[float, float], end: tuple[float, float], gap: float = 0.5, turn: float = 5) -> dict[str, Any]:
    return {"hex": hx, "p": [], "gap": gap, "turn": turn, "at": [at, end], "km": 0.0}


def test_decoys_include_a_gap_and_a_turn_and_stay_apart() -> None:
    cands = [
        cand("near", (25.05, 55.0), (25.3, 56.5)),  # ~6 km from the answer at the jump: too close to tell apart
        cand("gap", (25.6, 55.0), (25.6, 56.0), gap=7),
        cand("turn", (24.4, 55.0), (24.4, 56.0), turn=120),
        cand("plain", (25.0, 55.7), (25.9, 56.9)),
        cand("plain2", (26.2, 55.0), (26.2, 56.0)),
    ]
    pick = game_rounds._pick_decoys(cands, ANSWER, strict=True)
    assert [p["hex"] for p in pick] == ["gap", "turn", "plain"]
    assert [p["note"] for p in pick] == ["gap", "turn", "normal"]


def test_strict_rejects_decoys_that_end_on_top_of_each_other() -> None:
    # four arrivals at one airport: far apart at the jump, all in one place at the end
    cands = [cand(f"c{i}", (24.0 + i * 0.6, 54.0), (25.0, 56.0)) for i in range(4)]
    assert game_rounds._pick_decoys(cands, ANSWER, strict=True) == []
    loose = game_rounds._pick_decoys(cands, ANSWER[:1], strict=False)  # the fallback compares the jump only
    assert len(loose) == 3
