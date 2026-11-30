# data/

Local, git-ignored working data:

| Path | What | Created by |
|---|---|---|
| `raw/<date>/` | Raw adsb.lol history tar parts (~3.5 GB/day) | `scripts/download_history.py` |
| `replay/adsb_<date>.parquet` | Aircraft positions inside the focus region | `scripts/download_history.py` |
| `airsky_<mode>.duckdb` | One database per mode: positions, jamming cells, incidents | the backend |
| `samples/` | Small committed samples used for demos and tests | committed |

You can delete everything here except `samples/` at any time; AIRSKY recreates what it needs.
