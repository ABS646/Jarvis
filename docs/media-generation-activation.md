# Media generation: verified implementation and activation blockers

This document records the actual state of the media adapters. Paid media flags remain fail-closed until each provider's account-specific cost can be reserved and settled safely.

## Video generation through OpenRouter

Existing implementation:
- `server/routers.ts` reads the live OpenRouter video-model catalogue and validates the selected model's supported durations, resolutions, and aspect ratios.
- Generation is gated by both `JARVIS_VIDEO_GENERATION_ENABLED=true` and `JARVIS_VIDEO_BILLING_READY=true`, and also requires `OPENROUTER_API_KEY`.
- Before submission, the server estimates provider cost, reserves a 25% provider-budget buffer, calculates customer credits, and reserves customer credits.
- The OpenRouter video API returns a provider job ID. The status endpoint polls the provider and settles from the returned `usage.cost`; unused customer credits are refunded with an idempotency key.
- Provider jobs are stored as durable activity events. The `video.jobs` query and Video Studio list allow the UI to restore and track saved jobs after navigation or reload.
- Single OpenRouter generation requests are limited to the selected model's published supported duration (the chat flow currently generates one short clip at a time). The storyboard and Shotstack assembly path enforce a total maximum of 600 seconds.

Activation blocker:
- The provider must return a finite final `usage.cost` to settle safely. If it does not, the status remains `review_required` and reservations are not silently released.
- Do not disable either video generation gate until staging has confirmed real provider cost, customer reserve/settle/refund, retry, and job-resume behavior.

Required environment:
- `OPENROUTER_API_KEY`
- `JARVIS_VIDEO_GENERATION_ENABLED`
- `JARVIS_VIDEO_BILLING_READY`
- Existing provider-budget and FX configuration used by the current billing policy.

## Shotstack assembly

Existing implementation:
- `server/shotstack.ts` submits and polls Shotstack renders.
- It validates public HTTPS media URLs, supports voiceover/music tracks, and enforces a 600-second combined timeline limit.
- The render environment is separated between `SHOTSTACK_API_KEY` (sandbox) and `SHOTSTACK_PRODUCTION_API_KEY` (production).

Blocked — owner/provider billing setup required:
- `JARVIS_VIDEO_ASSEMBLY_BILLING_READY` must remain unset/false. The current adapter does not obtain a verifiable final per-render USD cost from the render status response, so it cannot safely implement actual-cost settlement or refunds.
- Owner must provide a documented, account-specific cost source or a provider response field that can be reconciled to the account invoice. Do not replace this with an invented fixed price.

Required environment:
- `SHOTSTACK_API_KEY` for sandbox.
- `SHOTSTACK_PRODUCTION_API_KEY` only after separate production approval.
- `JARVIS_VIDEO_ASSEMBLY_BILLING_READY` remains disabled until cost reconciliation exists.

## ElevenLabs narration

Existing implementation:
- `server/elevenlabs.ts` generates multilingual MP3 narration, uploads it to a private Supabase Storage bucket, and returns a time-limited signed URL.
- The router requires explicit user confirmation and checks `JARVIS_VIDEO_NARRATION_BILLING_READY`.

Blocked — owner/provider billing setup required:
- Keep `JARVIS_VIDEO_NARRATION_BILLING_READY` disabled. The TTS response is an audio stream and does not contain a final USD charge. The actual cost depends on the account plan, model, and account quota/credits; the application currently has no reliable per-request invoice reconciliation.
- Do not charge a guessed per-character amount. Add the exact account-specific cost mapping and reconciliation source before enabling this operation.

Required environment:
- `ELEVENLABS_API_KEY`
- `ELEVENLABS_VOICE_ID`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `JARVIS_VIDEO_NARRATION_BILLING_READY` remains disabled until actual-cost settlement is implemented.

## Audio transcription

The existing router intentionally blocks paid transcription until duration-based pricing, customer-wallet reservation, and provider settlement are implemented. Do not activate transcription or silently route it to a paid provider without those safeguards.

## Staging verification checklist

1. Use provider sandbox/test credentials and a staging database only.
2. Confirm each provider's published quote or account usage data before submission.
3. Verify customer credit reservation occurs before provider submission.
4. Verify actual provider usage is recorded and customer credits are settled.
5. Verify unused credits are refunded exactly once.
6. Simulate provider timeout/uncertain submission and confirm the reservation remains held for reconciliation.
7. Reload the app and confirm the persisted job can be tracked again.
8. Keep all paid feature flags disabled in production until the above checks pass.
