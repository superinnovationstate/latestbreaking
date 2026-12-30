# Policy reading: Google's rule on replicated and automatically generated content

**Read on:** 23 December 2026, replacing the reading of 21 December 2026
**Policies:**
- "Google-served ads on screens with replicated content", `support.google.com/publisherpolicies/answer/11190248` (the older `/adsense/` address now answers 404)
- Google Publisher Policies overview, `support.google.com/adsense/answer/10502938`

## 1. What the policy says

- Google does not allow its ads on screens "with embedded or copied content from others without additional commentary, curation, or otherwise adding value".
- Its examples include "Automatically generated content without manual review or curation" and "Mirroring, framing, scraping or rewriting of content from other sources without adding value".

## 2. What that means for this site

| Question | Reading |
|---|---|
| Do the calculator pages only copy agency tables? | No. Each adds a calculator, worked examples, a comparison with last year and an explanation. |
| Is the text automatically generated? | Yes. AI writes it. |
| Has it had manual review or curation? | No. Automated checks are not manual review. |
| May Google's ads run on it? | **No**, until a named person has reviewed the page. |

**Decision** (`SPEC_AMENDMENT_2026-12-23.md` B3): the site launches without ads and does not apply to AdSense.

## 3. Conditions for ads on a page

The code enforces all of them (`packages/compiler/src/addedValue.ts`, T-25, T-53). A page that lacks one can still be published without ads.

1. A calculator that runs only in the reader's browser.
2. At least 600 words of analysis.
3. At least three worked examples, computed by the calculator.
4. The change from last year, or the reason there is none.
5. A static reference table and links to the official sources.
6. A named author and a different named reviewer whom the owner has registered.
7. A signature over the exact page (R3.0).

A page that adds nothing beyond an agency's table is not built. Fact Sheets and living indicator pages never carry ads (R3.0, D15).

## 4. If Google answers "Low value content" after ads are turned on

Record the pages and the changes in a signed control record before applying again. Two rejections in a row after a recorded fix, or three in total, end the ad plan (R3.13).
