# J.A.R.V.I.S branch audit — 2026-12-25

## Summary

The repository had 50 remote branches including main, and five open pull requests. Ahead/behind counts are misleading because many earlier PRs were squash-merged: the original branch commits remain outside main history even though the final code is already present. The actual file trees and current implementations were compared.

Main already contains Supabase auth, OpenRouter-only three-slot routing, private RAG, multimodal chat, shared provider budget/usage ledger, seven-day inactive-chat retention, Seedance selection/pricing, asynchronous video jobs/polling, ten-minute video workflow limits, Shotstack assembly, guarded ElevenLabs narration, and later chat/layout fixes.

## Open PRs reviewed

| PR | Branch | Finding |
|---|---|---|
| #46 | feature/unified-command-center | Duplicate routing attempt; PR #47 already ported OpenRouter-only routing to main. Branch contains obsolete provider/UI history. |
| #22 | feat/ai-usage-budget-dashboard | Older video studio implementation; current main has video catalogue/jobs and shared budget guards. |
| #26 | feat/fix-seedance-mini-default | Seedance 2.0 Mini default and pricing corrections are already in main. |
| #27 | feat/long-form-video-workflow | Generated-audio toggle and SKU guard are already in main; multi-scene long-form rendering remains a separate unfinished capability. |
| #11 | fix/chat-viewport-stable | Older viewport work; later unified/stable chat and responsive layout are already in main. |

These PRs are superseded and should be closed rather than merged. Their branches are retained for historical reference.

## Do not merge wholesale

- jarvis/ai-security-repair is based on the old MySQL/TiDB architecture. It changes Drizzle from PostgreSQL to MySQL and removes/replaces substantial current code, including PostgreSQL migrations, OpenRouter routing, provider usage, video services and UI. It also contains a local command-execution feature requiring separate security review. Port only individually reviewed defensive changes, if any.
- feature/unified-command-center and codex/secure-three-brain-routing contain older routing/UI work and Gemini fallback commits. The selected OpenRouter-only routing is already on main.
- manus-api-integration is obsolete Manus API/auth work and does not fit the current Supabase/OpenRouter direction.
- auth/supabase-public-login is an old auth baseline far behind the current tree; relevant Supabase auth work is already represented in main.
- Older preview, layout, Vercel repair and provider-fallback branches are historical or superseded. Re-merging them risks rolling back newer code.

## Remaining limits

- The earlier handover described 16 uncommitted files in a separate local Manus workspace. They are not present in any remote branch in this clone, so they cannot be recovered from GitHub here; they must be exported/pushed before review.
- No production database migration was run. Verify the live schema before applying any pending migration.
- No production Supabase/OpenRouter credentials were loaded into this isolated workspace. Passing tests/build does not prove live auth, chat, billing or provider connectivity.
- Keep paid video disabled until pricing, reservations, settlement, refunds, idempotency and reconciliation are verified end-to-end.

## Consolidation

The separate codex/branch-consolidation branch contains fixes for current main type errors and shared-budget reservation/settlement on authenticated AI requests. Historical branches were not deleted.
