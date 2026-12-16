# SIGMA Android native templates

The Capacitor Android project is generated during `npm run android:build`. The build script copies the Java foreground-service plugin from this directory into the generated Android project and patches its manifest and Gradle files.

The service displays a persistent Android notification while the user has an active network contribution session. It does not run CPU mining and does not independently create network proofs. The web app updates the notification with the latest connection state and confirmed SIGMA amount.

To enable native Firebase Android configuration, register an Android app in Firebase Console with package name `io.sigma.miner`, download its real `google-services.json`, and place it at `android/app/google-services.json`. Never fabricate this file from the web app configuration. The Google Services Gradle plugin is applied only when that Android-specific file exists. Firebase web authentication and Firestore use the supplied web app configuration.
