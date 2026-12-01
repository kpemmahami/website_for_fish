# AquaFarm Manager Mobile

Android-first Flutter application for farm records, production operations, evidence capture, and offline synchronization.

## Run locally

Start the FastAPI backend on port `8000`, then from this directory run:

```powershell
flutter pub get
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:8000
```

The app defaults to the live HTTPS AquaFarm backend. The command above selects a local backend from an Android emulator. On a physical phone, open **Settings** to use a reachable LAN address for debug testing. Changing the address signs out the current session. Debug Android builds allow cleartext HTTP for local development.

## Build and verify

```powershell
flutter analyze
flutter test
flutter build apk --debug
```

The debug APK is written to `build\app\outputs\flutter-apk\app-debug.apk`.

## Current scope

The farmer app supports registration, approval status, email or phone sign-in, email recovery requests, saved-phone SMS verification, and a read-only assigned-units list. Password reset links open in the browser. It also supports farm and production-unit setup, stocking, feeding, mortality, sampling, water-quality entries, dashboards, reports, and offline queuing with retry. Operational submissions require a newly captured 15-second video and GPS. The app uploads evidence before submitting the operation.

The **Assistant** tab provides farm summaries, cost-based pricing estimates, cash activity, and fish-care guidance. Open-ended AI replies require the backend provider configuration; questions and aggregate farm figures are sent to that provider only when enabled. The assistant requires a network connection.

Staff with feeding permission can open **Assigned production units**, choose a unit and an active stocking cycle, and select a due session or **Unscheduled**. The session list uses the current Ghana date when the form opens. The entry requires GPS and video evidence. The app needs connectivity to load cycles, feed products, and sessions. After capture, the submission can queue on the device if connectivity drops.

Verified institution collectors can open **Collections** to queue loan repayments and standalone deposits with consented video. Load the customer search results while connected before collecting offline. The results are available offline while that screen stays open. Saved collections persist across app restarts. After reconnecting, sign in as the same collector, open the same institution, and tap **Sync**. Upload the video within 24 hours of recording. The server requires newly uploaded, unused evidence to be attached to a transaction within two hours of upload. If a submission fails, review the error on the pending collection before retrying.

Other delegated staff operations, sales and expense entry, mobile report exports, and device acceptance testing remain outstanding. Offline queued operations sync when connectivity and valid backend authentication are available. Android SDK license acceptance, when required by Flutter tooling, must be performed by the developer.
