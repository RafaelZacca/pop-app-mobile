# 🎧 PopApp Mobile

[![CI](https://github.com/RafaelZacca/pop-app-mobile/actions/workflows/ci.yml/badge.svg?branch=development)](https://github.com/RafaelZacca/pop-app-mobile/actions/workflows/ci.yml?query=branch%3Adevelopment)

PopApp is a PoC mobile application built with React Native and Expo that listens to short audio clips, identifies the song being played, and recommends similar tracks. It features animated interactions, custom modals, and smooth transitions to offer a fun and interactive experience. This is a PoC, which means this has been developed under the purpose of trying and learning the technology, and there is no intention of putting this App on production.

The App follows this design (also built by me) that was used to guide the development process of a Front-End solution: [PopApp Design](https://xd.adobe.com/view/14ac3ce9-4420-449c-616f-d6b92c7b98ab-629d/)

---

## ✨ Features

- [React Native](https://reactnative.dev/) + [React Navigation v6](https://reactnavigation.org/)
-  [TypeScript](https://www.typescriptlang.org/docs/handbook/react.html)
- [Expo SDK 52](https://docs.expo.dev/)
- [Lottie Animations](https://github.com/lottie-react-native/lottie-react-native)
- Audio recording with [expo-av](https://docs.expo.dev/versions/latest/sdk/av/)
- Spanish or English UI, chosen from the device with [expo-localization](https://docs.expo.dev/versions/v52.0.0/sdk/localization/) and [i18n-js](https://github.com/fnando/i18n)
- Live connection with a backend API for recognition and recommendation

---

## ⚙️ Installation

### 1. Install requirements

- [nvm](https://github.com/nvm-sh/nvm) (the Node version is pinned in `.nvmrc`)
- [Expo Go](https://expo.dev/go) for SDK 52 on the Android emulator, iOS simulator or a device

### 2. Clone the project
```bash
git clone https://github.com/RafaelZacca/pop-app-mobile.git
cd pop-app-mobile
```

### 3. Install dependencies
```bash
nvm use        # selects the Node version from .nvmrc (run `nvm install` first if it is missing)
npm ci
```

---

## ⚡ Getting Started

Start the app in development mode:
```bash
npx expo start
```

Then press:
- `a` to open on Android
- `i` to open on iOS (macOS only)

Web is not supported yet (PAM-003).

### Lint

ESLint 8 with Expo's config (`eslint-config-expo`), over the app code and the unit tests. It only checks, never rewrites files, and fails on any error or warning:
```bash
npm run lint
```

### Type check

Run the TypeScript compiler over the whole project (`tsc --noEmit`, strict mode). It must finish with no errors:
```bash
npm run typecheck
```

### Unit tests

The helpers have unit tests that run with Node's built-in test runner (no extra dependencies):
```bash
npm test
```

---

## ✅ Continuous Integration

Every pull request into `development` and every push to `development` runs the [CI workflow](.github/workflows/ci.yml) with Node from `.nvmrc`: `npm ci`, `npm run lint` (no warnings allowed), `npm run typecheck`, and the unit tests with Node's built-in coverage. The badge above shows the result on `development`.

On a pull request, the workflow also checks out the base branch, measures its coverage in the same run with the same command, and fails if line, branch or function coverage drops by more than 0.1 percentage points ([`.github/scripts/coverage-compare.js`](.github/scripts/coverage-compare.js)). On `development` it only prints the numbers. Test files are not counted, and Node reports coverage only for files the tests load, so a new file that no test imports does not lower the numbers: give it a test that imports it.

---

## 🔌 Running against the local API

### 1. Start pop-app-api

Run the backend locally with Docker Compose, as described in the [pop-app-api README](https://github.com/RafaelZacca/pop-app-api#readme):
```bash
# in a separate folder, outside pop-app-mobile
git clone https://github.com/RafaelZacca/pop-app-api.git
cd pop-app-api
cp .env.example .env
docker compose up -d --build
```
The API listens on port `5080` of your Mac (`curl http://localhost:5080/health` should print `Healthy`).

### 2. Start the app

In development the app picks a default API URL for each target, so no configuration is needed on the emulator or simulator:

| Target | API base URL used | Why |
|---|---|---|
| Android emulator | `http://10.0.2.2:5080` | on Android, `localhost` is the emulator itself; `10.0.2.2` is the Mac |
| iOS simulator | `http://localhost:5080` | the simulator shares the Mac's network stack |
| Physical device (same Wi-Fi) | set `EXPO_PUBLIC_API_URL` (see below) | the device needs the Mac's LAN IP |

### 3. Physical devices or a custom host

1. Connect the device to the same Wi-Fi network as your Mac.
2. Find the Mac's LAN IP: `ipconfig getifaddr en0`
3. Create a `.env.local` file (git-ignored) in the project root:
   ```
   EXPO_PUBLIC_API_URL=http://<LAN IP>:5080
   ```
4. Restart Metro with a cleared cache so the value is picked up: `npx expo start -c`

`EXPO_PUBLIC_API_URL` always wins over the platform defaults. Trailing slashes are ignored.

### 4. Check the connection

In development, the Metro terminal shows the resolved URL and the API's health on startup, then one line per request:
```
[API] base URL http://10.0.2.2:5080 | GET http://10.0.2.2:5080/health -> 200
[API] POST http://10.0.2.2:5080/auth -> 200
```
On startup the app signs in anonymously with an account created for this installation: a random user name and secret are generated on first launch and kept in the device's secure storage, so clearing the app's data creates a new account. If sign-in fails, Metro shows one `[Auth] sign-in failed: ...` line with the cause (an HTTP status or a network error), and requests that need a token, such as `POST /recognitions`, can return 401 until sign-in succeeds.
Song recognition also logs a `POST .../recognitions` line. Without an AudD key (`AUDD_KEY`, blank in the API's `.env.example`) the local API can't recognise songs and answers that request with an error. For sign-in, what matters is that the status isn't 401: any other status means the token was accepted.
The app records again, up to 3 attempts in total, only when no song was recognised (404 or 422). Any other error stops it at once and the screen shows a message with a "Reintentar" button (without an AudD key the API answers 502, shown as "El servicio de reconocimiento no está disponible"); a 401 first signs in again and resends the same recording once.
Each recording is sent with its own `Idempotency-Key` header (a random UUID), and the resend after a 401 keeps it. The app waits at most 30 s for an answer, upload and response body included; after that it drops the connection and shows "El servicio de reconocimiento tardó demasiado". A success response that is not a song (not JSON, empty, or without a name and an artist) shows "Algo salió mal" instead of an empty song page. After one of these two, or after a connection failure ("No pudimos conectar con el servidor"), "Reintentar" resends the same recording with the same key instead of recording again, so the API returns its stored result (`Idempotency-Replayed: true`) rather than recognising the clip a second time. Every other error, and every new "Escuchar", records again with a new key. Closing the screen drops the kept recording.
In development, Metro shows one `[Recognition] attempt n/3 failed: ...` line for each attempt that is retried; the attempt that ends the run logs only one `[Recognition] stopped after attempt n: ...` line (also outside development), for example `stopped after attempt 1: no response within 30 s` or `stopped after attempt 1: response is not a song` (the response body is never logged), or `[Recognition] stopped before sending attempt n: ...` when the recording couldn't be made or read (for example, microphone permission denied).
`-> network error: ...` instead of a status code means the app can't reach the API: check that the stack is running, the port, and (on a device) the LAN IP and Wi-Fi.

In production mode (`npx expo start --no-dev --minify` or a build) there are no defaults and these lines are not printed: `EXPO_PUBLIC_API_URL` must be set, otherwise the app logs a single configuration error.

---

## 🌍 Languages

The app shows its text in Spanish or English. The language is chosen once, when the app starts, and stays the same until the app is fully closed and opened again; there is no in-app setting.

1. The device's first preferred language: Spanish (`es`, `es-*`) or English (`en`, `en-*`) is used as is.
2. Any other language, or none reported: Spanish if the device's time zone is in a Spanish-speaking country (the list, with legacy aliases, is `SPANISH_TIME_ZONES` in `supports/helpers/AppLanguage.Helper.ts`), otherwise English.
3. An unknown or missing time zone also gives English.

The text lives in `resources/translations/es.json` and `resources/translations/en.json`; song names and artists are shown as the API sends them. Messages quoted elsewhere in this README are the Spanish text.

### Adding a string
1. Add the key with its text to **both** files, in the same place.
2. Use it in the screen with `t('section.key')` from `supports/helpers/Translation.Helper.ts`.
3. `npm run typecheck` fails if a key is in one file but not the other, and the unit tests fail if a screen uses a key that doesn't exist or holds text of its own.

### Microphone permission text
For native builds, iOS shows the microphone prompt text from `resources/translations/permissions/` (Spanish or English, English for any other language), set through `locales` and `ios.infoPlist` in `app.json`. Expo Go shows its own prompt text, and Android writes the dialog itself in the device language.

---

## 🌐 API References

This project requires the [PopApp Backend API](https://github.com/RafaelZacca/pop-app-api) to work correctly.

To set up the backend:
- Clone: `https://github.com/RafaelZacca/pop-app-api.git`
- Follow the backend README to run it locally (see [Running against the local API](#-running-against-the-local-api))

---

## 🚀 Deployment Builds

Expo SDK 46+ and above use [**EAS Build**](https://docs.expo.dev/build/introduction/) instead of the deprecated `expo build`.

### Install EAS CLI
```bash
npm install -g eas-cli
```

### Build the app

**Android:**
```bash
eas build --platform android
```

**iOS:**
```bash
eas build --platform ios
```

### Check build status
```bash
eas build:list
```

### Run local production preview
```bash
npx expo start --no-dev --minify
```

---

## 📁 Project Structure

```
.
├── assets                # Static assets (icons, splash)
├── components            # Reusable UI components
├── modals                # Modal screens (e.g., recommendations)
├── pages                 # Main application pages
├── models                # TypeScript interfaces for API models
├── resources             # Images, animations and UI text
│   ├── animations
│   ├── images
│   └── translations      # es.json and en.json (UI text), permissions/ (iOS microphone text)
├── services              # API communication logic
├── supports              # Utilities, constants, helpers
├── App.tsx               # Entry point
├── app.json              # Expo config (includes icon + splash)
├── tsconfig.json         # TypeScript config
├── .env.local            # (git-ignored) optional EXPO_PUBLIC_API_URL override
├── .nvmrc                # Node version for nvm
├── .github               # CI workflow and coverage comparison script
├── .eslintrc.js          # ESLint config (Expo)
├── types                 # For navigation
└── README.md             # You’re here
```
