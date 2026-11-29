# Pruned 100-feature evidence

The `codex/100-features` branch retained about 2.3 GB of verification evidence
(13k files, 1.6 GB of unique blobs). Most of that was copied build output and raw
capture streams, which are too large for the main history. Before merging, this
cleanup removed 4,922 files (2.06 GB) and kept the evidence that is actually cited.

## Full archive

Every pruned file is still available, byte for byte, at the tag
`evidence-archive/100-features-d3c6d40`, which points at the final unpruned
commit `d3c6d40`. Restore one packet with:

```sh
git fetch origin tag evidence-archive/100-features-d3c6d40
git restore --source=evidence-archive/100-features-d3c6d40 -- docs/evidence/<packet>
```

[`PRUNED_100_FEATURES.tsv`](PRUNED_100_FEATURES.tsv) lists each removed path with
its byte length, SHA-256 and reason. Packet manifests that still name a pruned file
can be checked against that list or the archive tag.

## What was kept

- Every `docs/evidence/...` file cited by name outside `docs/evidence`: the
  feature ledger (`docs/features/requirements.json`), docs, scripts and tests.
- Every evidence file that already existed on `master`.
- Every other evidence file of 256 KiB or less: reports, assessments, admissions,
  reviews, logs, diffs, small JSON, and small screenshots.

## What was removed

- `generated-build-output`: files under a `dist/`, `dist-*/`,
  `preexisting-generated/`, `node-compile-cache/`, `temporary-output/` or
  `node_modules/` directory inside a packet. These are copies of build output that
  can be regenerated.
- `raw-over-256KiB`: uncited raw captures over 256 KiB. These include
  wire/public-frame NDJSON streams, online transport dumps, SQLite snapshots,
  compressed archives, large screenshots and large state dumps.
