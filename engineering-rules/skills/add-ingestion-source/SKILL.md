---
name: add-ingestion-source
description: Use when adding, changing or re-enabling a feed, API, file or web source in the source registry, adding a parser for a new format, or changing how Zone 1 fetches or archives source bytes.
---

# Add an ingestion source

## Steps

1. **Eligibility.** Stop if any of these fails:
   - The source is a primary or official source, never another news outlet (CMS-06, T-39).
   - Its licence allows AI use and commercial use (T-52, FINAL §0.4.12).
   - Record the attribution text it requires.
   - US federal works fall under 17 U.S.C. §105. Bank of England text is excluded; Bank of England Database series are OGL.
2. **Terms snapshot.** Store the normalised terms text hash (R3.16 D41), the robots.txt result, `tdmrep.json`, and the rate limits checked on the agency's own page (D39 "verify").
3. **Hosts:**
   - Add exact hostnames to `allowedHostnames`, with no wildcards.
   - Fetch through the egress proxy with `undici.request()`, a body cap and a deadline. Follow redirects by hand and re-validate every hop (SEC-06).
4. **Release-time sources:**
   - Read the agency's HTML or flat file at the R3.2 calendar slot, with a release-watch job (D39).
   - Use the REST API only to reconcile afterwards.
5. **Parser:**
   - Write one strict schema parser per format (R3.4).
   - Run it in the sandboxed child process: no network, no database credentials, byte, time and memory caps, DTDs and external entities off (SEC-03).
   - Its output is parsed with `strictObject`.
   - Nulls are typed (`NULL_SHUTDOWN` and so on), never 0.
6. **Archive:** store the raw bytes in WORM storage and record an `ops.snapshot_fetches` row for every fetch (D63). The Zone 1 role gets INSERT only (SEC-09, D64).
7. **Tests:**
   - Fixtures: a real archived release, a one-byte-tampered copy, an early file, a stale replay (T-54), a billion-laughs or zip-bomb file, and a redirect to a private IP.
   - Add the source to the T-56 historical replay if it feeds a Fact Sheet template.
   - A new source or parser SHA resets direct eligibility to shadow (D45).
8. **Report:** write the AGT-06 report. A new source needs human approval of the registry row; the owner signs it as an R3.10 control record if it feeds a direct template.
