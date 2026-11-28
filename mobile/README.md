# KOSPIMAP Android app

A thin Capacitor 8 shell around https://kospimap.com (the site updates the app; no app release needed for site changes).

- Insets: `SystemBars.insetsHandling = native` pads the WebView clear of the status bar, navigation bar and display cutout, so nothing is cut off (portrait and landscape).
- Back button: navigates WebView history; exits at the first page.
- Offline: `www/offline.html` (retries automatically when the connection returns).
- External domains open in the system browser; only `kospimap.com` stays in the app.
- Ads: web AdSense is not allowed in an app WebView without Mobile Ads SDK registration, so `MainActivity` refuses ad hosts; the site hides its ad slots when the AdSense loader fails.
- User agent ends with `KOSPIMAPApp/1.0` (for analytics).

## Build (Windows)

Requires JDK 21 and Android SDK 36 (`android/local.properties` → `sdk.dir`).

```
npm ci
set JAVA_HOME=H:\android\jdk\jdk-21.0.13.1+2
npm run build:debug          # android/app/build/outputs/apk/debug/app-debug.apk
npx cap sync android && cd android && gradlew.bat assembleRelease bundleRelease
```

Release signing reads `H:/android/keys/keystore.properties` (or `KOSPIMAP_KEYSTORE`). The upload key is **not** in git; back it up — Play needs the same key for every update.

Icons/splash were rendered from `frontend/src/neo/NeoLogo.tsx`; the Play Store 512px icon is `store/playstore-icon-512.png`.
