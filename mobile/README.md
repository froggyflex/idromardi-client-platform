# Idromardi Autolettura

Standalone customer app for Android and iPhone. Customers sign in with their portal credentials, check the reading windows for their meters, and send readings with a required meter photo to the Idromardi staff review queue. They can look up readings and issued bills for each supply in **Dettagli**. See `docs/customer-self-readings.md` in `idromardi-v2` for the API deployment order.

**Assistenza** includes **Richieste**, where customers can open a ticket and
follow operator replies from the same account used on the website, and
**Assistente**, which uses the existing portal chatbot.

## Windows

Open PowerShell in this `mobile` directory and use Node 22 or later.

```powershell
npm.cmd ci
Copy-Item .env.example .env.local
# Set the two HTTPS origins in .env.local to the development or staging portal.
npm.cmd run typecheck
npm.cmd test
npm.cmd run bundle
```

`EXPO_PUBLIC_PORTAL_API_URL` is the backend origin for login and readings. `EXPO_PUBLIC_PORTAL_WEB_URL` is the website origin for registration and recovery. Use the URL without `/api` or another path. These are public app settings. Credentials, the main API address and the bridge signing secret belong on the server.

## Expo cloud project

This checkout is linked to the separate [Autolettura Expo project](https://expo.dev/accounts/froggyflex/projects/idromardi-autolettura) in `app.json`. Use this project’s own Apple provisioning and Android signing credentials. In the Expo project’s environment settings, add the two `EXPO_PUBLIC_` settings to each EAS environment with that environment’s portal URLs. See [Expo Build setup](https://docs.expo.dev/build/setup/).

| Profile | EAS environment | iOS bundle ID and Android package | Distribution |
| --- | --- | --- | --- |
| `development` | development | `it.idromardi.autolettura.development` | EAS internal build |
| `staging` | preview | `it.idromardi.autolettura.staging` | TestFlight and Play internal testing |
| `staging-apk` | preview | `it.idromardi.autolettura.staging` | Direct Android APK |
| `production` | production | `it.idromardi.autolettura` | Public store release after approval |

The profiles have separate release settings from the operator app and use standalone bundles. A Windows workstation can start these cloud builds without a local Mac. The installed app runs on its own and needs a network connection to sign in and send a reading.

```powershell
npx.cmd eas-cli@latest build --profile staging --platform all
npx.cmd eas-cli@latest build --profile staging-apk --platform android
```

## Staging distribution

- **Apple**. Register `it.idromardi.autolettura.staging` as an explicit App ID and create the corresponding app in App Store Connect. Let EAS configure the distribution certificate and provisioning profile or have the Apple team provide them. Use `npx.cmd eas-cli@latest submit --platform ios --profile staging --id <iOS-build-id>` and select the staging app record when prompted. Add the processed build to an internal TestFlight group and invite the testers. External testers require Apple’s beta review. [Expo TestFlight documentation](https://docs.expo.dev/submit/testflight/).
- **Google Play**. Create the staging app record and enable Play App Signing. Upload the staging Android App Bundle to Internal testing in Play Console, add the tester list and share the opt-in link. To automate future uploads, grant an authorised Play service account access to that app and configure it in EAS credentials. [Expo app store submission documentation](https://docs.expo.dev/deploy/submit-to-app-stores/).
- **Direct APK**. Download the staging APK from the EAS build page and share it only with the Android testers. If switching between a direct APK and a Play-signed internal build, Android may require reinstalling when the signatures differ. Use these testing routes with synthetic accounts.

Prepare separate production app records, privacy disclosures and a privacy policy URL, support contact, store screenshots, and review access with a dedicated test account when ready to request approval. Provide App Review with an eligible test period and explain that the reading is reviewed by staff. Keep API keys and app signing files in the organisation’s approved credential storage.

## Customer portal download page

The frontend route is `/autolettura`, intended for `https://app.idromardi.it/autolettura`. Customers can open it from the sign-in screen or from the signed-in navigation.

Set `VITE_AUTOLETTURA_IOS_URL` and `VITE_AUTOLETTURA_ANDROID_URL` in the portal frontend build environment when the listings are available. The Apple URL can point to the App Store or to a TestFlight invitation in a test deployment. The Android URL can point to the Autolettura listing or to the Google Play testing opt-in page. Use public App Store and Google Play listings for the public portal. The page shows an availability message for each platform until its link is configured.
