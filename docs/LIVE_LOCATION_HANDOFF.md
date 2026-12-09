# Live Location Sharing: Handoff

## What it does
- SOS automatically shares the user's live GPS location with linked guardians until the incident is resolved.
- Normal-mode sharing is opt-in via a "Share my location with my guardian" toggle (default OFF).
- guardian-web shows a Google Map with a live-moving marker, accuracy circle, last update time, a Live / Last known freshness label, and a "Get directions" link.
- Access is enforced by Supabase RLS and RPCs. Only accepted, non-revoked guardians can read a user's location.

## Main areas changed
- supabase/migrations/20261209000001_user_live_locations.sql (new)
- backend: app/api/v1/locations.py, app/schemas/location.py, tests/test_live_locations.py
- mobile: src/services/live-location.ts, app.config.ts, app/(tabs)/index.tsx, src/components/SafetyMap.tsx
- guardian-web: src/components/LiveGuardianMap.tsx, src/services/supabase.ts, Overview.tsx, IncidentDetail.tsx

## Migration note
The new migration was applied ONLY to the repo owner's Supabase project. It must be applied separately to any other project.

## Env variable names (no values)
- mobile/.env.local: EXPO_PUBLIC_API_URL, EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY, EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY
- guardian-web/.env.local: VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_API_BASE_URL, VITE_GOOGLE_MAPS_JS_API_KEY
- backend/.env: see backend/.env.example (SUPABASE_URL, SUPABASE_KEY, SUPABASE_JWT_ISSUER, SUPABASE_JWT_AUDIENCE, SUPABASE_JWKS_URL, DATABASE_URL)

## TEAMMATE TASK
1. git fetch, then git checkout feat/emergency-live-location. Run npm install in mobile/ and guardian-web/. Set up the backend virtual environment per docs/backend-runbook.md.
2. Google Cloud: create or choose a project, enable billing (a card is required even for free usage; cost is not guaranteed to be zero), and create budget alerts at 50%, 90% and 100% of a small amount.
3. Enable ONLY "Maps SDK for Android" and "Maps JavaScript API".
4. Create two separate API keys:
   - Android key: restrict to Android apps, package com.sheildai.mobile, add the SHA-1 of the machine that builds the app, restrict to Maps SDK for Android only.
   - Web key: restrict to HTTP referrers (http://localhost:5173/*), restrict to Maps JavaScript API only.
5. Set daily per-API quotas. Unrestricted keys can be abused and billed.
6. Supabase (use YOUR OWN project):
   - supabase link to your project, then supabase db push to apply every migration in supabase/migrations in order.
   - Fill mobile/.env.local, guardian-web/.env.local and backend/.env with your project's values.
   - Set EXPO_PUBLIC_API_URL to your computer's LAN IP (not localhost); phone on the same Wi-Fi.
   - Create two test accounts (user and guardian) and link them through the guardian invite flow.
   - Confirm Realtime is enabled for user_live_locations and incidents.
   - Never use a service-role key in mobile or web. Never commit keys or paste them into GitHub or chats.
7. Build and run: cd mobile; npx expo run:android (a development build, NOT Expo Go). Start the backend and guardian-web (npm run dev).
8. Run the two-account test:
   - Toggle is OFF by default; no location is sent.
   - Turn the toggle ON: guardian-web shows the marker, accuracy and a "Live" label. Turn it OFF: sharing stops.
   - Hold SOS: the marker updates live without refresh.
   - Go offline then online during SOS: the newest fix syncs.
   - Resolve SOS: sharing stops and further updates are rejected.
   - A third, unlinked account must see nothing.
9. Report back to the repo owner what worked and what failed (screenshots or error text, no keys). Include exact errors if a migration fails.

## SHA-1 for the shared debug keystore
keytool -list -v -keystore mobile\android\app\debug.keystore -alias androiddebugkey -storepass android -keypass android

## Known limitations
- Foreground tracking only; no background location.
- Not yet tested on a real device or with real Google keys.
- Previously verified: backend pytest (89 passed), guardian-web build, mobile typecheck and tests.
