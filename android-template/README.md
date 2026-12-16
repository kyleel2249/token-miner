# SIGMA Android native templates

The Capacitor Android project is generated during `npm run android:build`. The build script copies the Java foreground-service plugin from this directory into the generated Android project and patches its manifest and Gradle files.

The service displays a persistent Android notification while the user has an active network contribution session. It does not run CPU mining and does not independently create network proofs. The web app updates the notification with the latest connection state and confirmed SIGMA amount.

The Android Firebase app is registered with package name `com.sigma.net`; its `google-services.json` lives at `android-template/app/google-services.json` and the build copies it into the generated project. If you re-register the app, replace that file with the real download from Firebase Console (never fabricate it) and restrict its API key to this package and signing certificate. Firebase web authentication and Firestore use the supplied web app configuration.
