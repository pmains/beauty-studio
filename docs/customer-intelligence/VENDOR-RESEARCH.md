# Vendor research — MAID & identity resolution (Phase 6)

**Status: not contacted. No accounts, no spend, no commitments.** Obtain approval before any
commercial engagement. Prices below are unknown, not estimated.

## Hard technical facts

- A website **cannot** read Apple IDFA or Android GAID; those identifiers live with apps/SDKs.
  Any provider claiming direct website→MAID export is either using probabilistic matching or
  app inventory.
- Instagram/Facebook engagement audiences can be targeted **inside** Meta Ads Manager but cannot
  be exported as raw identifiers.
- Peru coverage and match rates for latam identity graphs are typically lower than BR/MX/AR;
  Piura (regional city) audiences may fall below platform minimums (often 100–1,000).

## Providers to evaluate

| Provider | First-party website audience onboarding | Permissioned email/phone matching | MAID activation | API audience sync | Peru/Piura coverage | Min audience | Self-service | Fit notes |
|---|---|---|---|---|---|---|---|---|
| Adsmovil / MiQ | ? | ? | ? | ? | asks | ? | ? | Regional mobile ad network; confirm Peru inventory |
| Epsilon / Retargetly | ? | ? | ? | ? | asks (Retargetly strong in AR/CL/CO/PE) | ? | ? | Identity graph + data marketplace; privacy terms critical |
| Others (e.g., Lotame, Zeotap, LiveRamp) | ? | ? | ? | ? | asks | ? | mostly enterprise | Likely overkill for single studio |

## Questions to send each vendor

1. Do you support onboarding a first-party website audience (event-based) from a Cloudflare-hosted site?
2. Do you accept permissioned, hashed email/phone for identity matching? What normalization?
3. Can you activate to MAID-based mobile inventory in Peru? Which DSPs/apps?
4. Are advertising identifiers exportable to us, or activation-only?
5. Is audience sync API-based? Rate limits, formats, deletion propagation?
6. Geographic coverage and typical match rates for Peru — and specifically Piura?
7. Minimum audience size, minimum monthly spend, contract term?
8. Data retention, subprocessors, cross-border transfer terms, consent evidence requirements
   (Ley 29733)?
9. Is self-service access available, or managed service only?
10. Can we run a small pilot (e.g., USD 200) before any commitment?

## Fallback if MAID activation is impractical

Meta/Google/TikTok first-party audiences (hashed customer lists + website events) already cover
the practical retargeting need at this scale; revisit programmatic only when monthly ad spend and
audience volume justify it.
