# EmoGo

EmoGo is an Expo Android app with a FastAPI backend and MongoDB Atlas storage. It collects three types of records:

- **Sentiments:** a user-submitted mood, intensity (1-5), optional note, and timestamp.
- **Vlogs:** a camera-recorded video using the front camera by default, with an option to switch to the rear camera. Recording requests a one-second maximum duration. The video is kept on the phone and uploaded to MongoDB GridFS.
- **GPS:** latitude and longitude collected only after the user explicitly starts background tracking and grants location permissions. Android displays a foreground-service notification while tracking.

The app first stores records in on-device SQLite and attempts to sync them immediately. Failed uploads remain on the device and can be retried from the **資料與同步** tab.

## 1. Configure and run the backend locally

Use Python 3.11 or newer. In PowerShell:

```powershell
Set-Location "$HOME\Downloads\Code\Python\EmoGo\backend"
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
if (!(Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

In `backend/.env`, replace the example `MONGODB_URI` with the Atlas URI from **Connect**. Use an Atlas database user, URL-encode special characters in the password, and keep the real `.env` private. `MONGODB_DATABASE=emogo` is the database name.

Run the API:

```powershell
uvicorn main:app --reload
```

Check `http://127.0.0.1:8000/health` and `http://127.0.0.1:8000/docs`. The collections and timestamp indexes are created when the backend starts.

The API accepts `POST /api/sentiments` and `POST /api/gps` as JSON, and `POST /api/vlogs` as multipart form data containing a video, `duration_seconds=1`, and an optional caption. GPS records include `captured_at`; every record also receives a server-side UTC `created_at`.

The public review and download page is `/export`. It displays all three collections, plays vlog videos, and links to CSV and JSON downloads at `/export/vlogs.csv`, `/export/sentiments.csv`, `/export/gps.csv` and their `.json` equivalents.

## 2. Run the Expo app

Deploy the backend to a public HTTPS host first. Set `EXPO_PUBLIC_API_URL` to the backend base URL in the project-root `.env` (the `.env.example` file is a template):

```powershell
Set-Location "$HOME\Downloads\Code\Python\EmoGo"
if (!(Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
npm install
npx expo start
```

Do not use `localhost` in the installed phone app. Do not put the MongoDB URI in Expo configuration; only the backend should connect to Atlas. Camera recording and background GPS require an installed development/preview build; Expo Go is not sufficient to validate background location behavior.

In the app, submit a sentiment questionnaire, use the camera to record a vlog, and explicitly start/stop background GPS. Location sampling uses approximately 15-minute and 50-meter thresholds, but Android and device power-management policies can delay or omit background updates. Verify the behavior on the target phone.

## 3. Deploy the backend

The repository includes `render.yaml` for a Render web service. Push the project to a GitHub repository, create a Render Blueprint from that repository, and enter the Atlas URI when Render asks for `MONGODB_URI`. The other service settings are in the Blueprint.

After the service deploys, open its **Connect → Outbound** details in Render and add its listed outbound IP ranges to Atlas **Network Access**. Avoid leaving `0.0.0.0/0` enabled. Keep the database user limited to read/write access for the `emogo` database. Verify `https://YOUR-SERVICE.onrender.com/health`, then use `https://YOUR-SERVICE.onrender.com/export`.

The `/export` page and record-submission APIs are intentionally unauthenticated for this class demo: anyone with the service URL can view/download records or submit new ones. Use only data that you have permission to share; GPS coordinates are sensitive. Do not treat this configuration as production-ready.

## 4. Collect records and build an Android APK

The assignment requires at least three records of **each** type: vlogs, sentiments, and GPS. For each type independently, the latest timestamp must be more than 12 hours after the earliest timestamp. Start collecting early, use genuine test interactions, and check the timestamps and record counts on `/export`. Keep background GPS explicitly enabled only while you are comfortable collecting and sharing your location.

From the Expo project directory, log in to EAS and configure the project:

```powershell
npx eas-cli@latest login
npx eas-cli@latest build:configure
```

Set the public backend URL as a preview EAS environment variable, then create the APK:

```powershell
npx eas-cli@latest env:set --name EXPO_PUBLIC_API_URL --value https://YOUR-SERVICE.onrender.com --environment preview --visibility plaintext
npx eas-cli@latest build --platform android --profile preview
```

`EXPO_PUBLIC_API_URL` is embedded in the app, so it must contain only the public API URL, never a secret.

Install the EAS APK on an Android phone and test camera recording, permission prompts, GPS start/stop, offline retry, and the public export page. The camera API sets a one-second maximum duration; verify the saved clip on the target device rather than assuming every camera/OS combination produces an identical media duration. Submit the Expo APK link, the public `/export` URL, and a ZIP containing the frontend and backend source. Exclude `.env`, credentials, and `node_modules`.
