# EmoGo

EmoGo is an Expo Android app with a FastAPI backend and MongoDB Atlas storage. The app records vlog text, a selected sentiment, and GPS coordinates only when the user explicitly requests a location save.

## 1. Configure and run the backend locally

Use Python 3.11 or newer. In PowerShell:

```powershell
Set-Location "$HOME\Downloads\Code\Python\HW10\backend"
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
notepad .env
```

In `backend/.env`, replace the example `MONGODB_URI` with the Atlas URI from **Connect**. Use an Atlas database user, URL-encode special characters in the password, and keep the real `.env` private. `MONGODB_DATABASE=emogo` is the database name.

Run the API:

```powershell
uvicorn main:app --reload
```

Check `http://127.0.0.1:8000/health` and `http://127.0.0.1:8000/docs`. The collections and timestamp indexes are created when the backend starts.

The API accepts `POST /api/vlogs`, `POST /api/sentiments`, and `POST /api/gps`. Data is timestamped by the server in UTC. The public review and download page is `/export`; CSV and JSON files are at `/export/vlogs.csv`, `/export/sentiments.csv`, and `/export/gps.csv`.

## 2. Run the Expo app

Deploy the backend to a public HTTPS host first. Set `EXPO_PUBLIC_API_URL` to the backend base URL in `HW10/.env` (copy `.env.example` as a starting point), then from the Expo project directory:

```powershell
Set-Location "$HOME\Downloads\Code\Python\HW10"
npm install
npx expo start
```

Do not use `localhost` in the installed phone app. Do not put the MongoDB URI in Expo configuration; only the backend should connect to Atlas.

## 3. Deploy the backend

The repository includes `render.yaml` for a Render web service. Push the project to a GitHub repository, create a Render Blueprint from that repository, and enter the Atlas URI when Render asks for `MONGODB_URI`. The other service settings are in the Blueprint.

After the service deploys, open its **Connect → Outbound** details in Render and add its listed outbound IP ranges to Atlas **Network Access**. Avoid leaving `0.0.0.0/0` enabled. Keep the database user limited to read/write access for the `emogo` database. Verify `https://YOUR-SERVICE.onrender.com/health`, then use `https://YOUR-SERVICE.onrender.com/export`.

The `/export` page and record-submission APIs are intentionally unauthenticated for this class demo: anyone with the service URL can view/download records or submit new ones. Use only data that you have permission to share; GPS coordinates are sensitive. Do not treat this configuration as production-ready.

## 4. Collect records and build an Android APK

Submit at least three real test records for **each** type: vlogs, sentiments, and GPS. For each type, ensure the latest timestamp minus the earliest timestamp is greater than 12 hours. Start collecting early, use genuine test interactions, and check the timestamps on `/export`.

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

Test the EAS install link on an Android phone. Submit the APK link, the public `/export` URL, and a ZIP containing the source code. Exclude `.env`, credentials, and `node_modules`.
