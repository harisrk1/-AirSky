# Sample data (committed)

`adsb_2025-06-17_sample.parquet` — aircraft positions over AIRSKY's focus region
(lat 5–40°N, lon 45–80°E) on **17 June 2025, 12:00–24:00 UTC**, thinned to one
position per aircraft every 30 seconds (~240k positions, 1,742 aircraft).

It lets a fresh clone run `make dev MODE=replay` without downloading the full
3.5 GB day. For the full-resolution day run:

```bash
make download-history DATE=2025-06-17
```

## Licence & attribution

Derived from the adsb.lol daily history release
`adsblol/globe_history_2025` — `v2025.06.17-planes-readsb-prod-0`.

**Data © adsb.lol contributors, made available under the
[Open Database License (ODbL) v1.0](https://opendatacommons.org/licenses/odbl/1-0/).**
This derived sample is likewise made available under the ODbL v1.0.
Aircraft flagged LADD or PIA in the adsb.lol database were removed.
