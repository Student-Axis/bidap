# BIDAP Android release

This project packages `https://bidap.netlify.app` as a Trusted Web Activity.

- Package ID: `app.netlify.bidap`
- Release bundle: `app-release-bundle.aab`
- Upload key: `android-keystore` (ignored by Git)
- Local signing passwords: `.env.android` (ignored by Git)

Back up both ignored signing files somewhere secure. Losing the upload key can
prevent future Play Store updates unless the key is reset in Play Console.

After the first upload, copy the **App signing key certificate SHA-256** from
Play Console and add it to `public/.well-known/assetlinks.json` alongside the
upload-key fingerprint, then deploy the web app.
