# Qeixova Android app

The primary Android app presents the same Qeixova website in an Android WebView, keeping all website screens, routes, account types, administrator tools, and web features in parity. The app includes Android back navigation, camera/photo selection for website uploads, loading and connection-error feedback, and the Qeixova launcher icon.

The APK needs an internet connection. Qeixova's Next.js server, database, email delivery, and payment services remain hosted by the website; server credentials are not packaged in the app. This keeps website behavior and its secure server-side flows intact. The primary launcher APK uses the website experience; the earlier native imitation is no longer the launcher app.

## Build the primary APK

Install JDK 17 and Android SDK (API 36, Build Tools 35.0.0), then run the Gradle wrapper from this directory:

```powershell
./gradlew.bat :app:assembleDebug
```

The APK is written to `app/build/outputs/apk/debug/app-debug.apk`. Debug builds are for development and direct testing; production distribution requires release signing and physical-device verification.

## Website wrapper module

The optional `webview` module remains a standalone website wrapper with the same web experience:

```powershell
./gradlew.bat :webview:assembleDebug
```

Its APK is written to `webview/build/outputs/apk/debug/webview-debug.apk`.
