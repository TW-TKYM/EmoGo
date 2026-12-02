import { fetch as expoFetch } from "expo/fetch";
import { File } from "expo-file-system";
import * as SQLite from "expo-sqlite";

const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, "");
const DATABASE_NAME = "emogo.db";

export type RecordKind = "vlogs" | "sentiments" | "gps";
export type RecordPayload = Record<string, string | number>;

export type LocalRecord = {
  id: string;
  kind: RecordKind;
  payload: string;
  media_uri: string | null;
  local_created_at: string;
  server_id: string | null;
  server_created_at: string | null;
  sync_error: string | null;
};

let databasePromise: Promise<SQLite.SQLiteDatabase> | undefined;

async function getDatabase() {
  databasePromise ??= SQLite.openDatabaseAsync(DATABASE_NAME).then(async (db) => {
    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS records (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        payload TEXT NOT NULL,
        media_uri TEXT,
        local_created_at TEXT NOT NULL,
        server_id TEXT,
        server_created_at TEXT,
        sync_error TEXT
      );
      CREATE INDEX IF NOT EXISTS records_kind_created
        ON records (kind, local_created_at);
    `);
    return db;
  });
  return databasePromise;
}

function createLocalId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unknown network or storage error.";
}

async function syncLocalRecord(id: string) {
  const db = await getDatabase();
  const record = await db.getFirstAsync<LocalRecord>(
    "SELECT * FROM records WHERE id = ?",
    id,
  );
  if (!record) {
    throw new Error("Local record was not found.");
  }
  if (!API_BASE_URL) {
    throw new Error("EXPO_PUBLIC_API_URL is not configured.");
  }

  const payload = JSON.parse(record.payload) as RecordPayload;
  let response: Response;

  if (record.kind === "vlogs") {
    if (!record.media_uri) {
      throw new Error("Vlog video file is missing.");
    }

    const videoFile = new File(record.media_uri);
    if (!videoFile.exists) {
      throw new Error("Saved vlog video file no longer exists on this device.");
    }
    const formData = new FormData();
    formData.append("video", videoFile, videoFile.name);
    formData.append("duration_seconds", String(payload.duration_seconds ?? 1));
    formData.append("caption", String(payload.caption ?? ""));
    response = await expoFetch(`${API_BASE_URL}/api/vlogs`, {
      method: "POST",
      body: formData,
    });
  } else {
    response = await expoFetch(`${API_BASE_URL}/api/${record.kind}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: record.payload,
    });
  }

  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const detail =
      typeof result === "object" &&
      result !== null &&
      "detail" in result &&
      typeof result.detail === "string"
        ? result.detail
        : response.statusText;
    throw new Error(`Backend returned ${response.status}: ${detail}`);
  }
  if (
    typeof result !== "object" ||
    result === null ||
    !("id" in result) ||
    typeof result.id !== "string" ||
    !("created_at" in result) ||
    typeof result.created_at !== "string"
  ) {
    throw new Error("Backend response is missing its record id or timestamp.");
  }

  await db.runAsync(
    "UPDATE records SET server_id = ?, server_created_at = ?, sync_error = NULL WHERE id = ?",
    result.id,
    result.created_at,
    id,
  );
}

export async function createAndSyncRecord(
  kind: RecordKind,
  payload: RecordPayload,
  mediaUri?: string,
): Promise<{ id: string; synced: boolean; error?: string }> {
  const id = createLocalId();
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO records (id, kind, payload, media_uri, local_created_at)
     VALUES (?, ?, ?, ?, ?)`,
    id,
    kind,
    JSON.stringify(payload),
    mediaUri ?? null,
    new Date().toISOString(),
  );

  try {
    await syncLocalRecord(id);
    return { id, synced: true };
  } catch (error) {
    const message = getErrorMessage(error);
    await db.runAsync("UPDATE records SET sync_error = ? WHERE id = ?", message, id);
    return { id, synced: false, error: message };
  }
}

export async function retryPendingRecords() {
  const db = await getDatabase();
  const pending = await db.getAllAsync<LocalRecord>(
    "SELECT * FROM records WHERE server_id IS NULL ORDER BY local_created_at ASC",
  );
  const errors: string[] = [];

  for (const record of pending) {
    try {
      await syncLocalRecord(record.id);
    } catch (error) {
      const message = getErrorMessage(error);
      await db.runAsync("UPDATE records SET sync_error = ? WHERE id = ?", message, record.id);
      errors.push(`${record.kind}: ${message}`);
    }
  }

  return { attempted: pending.length, errors };
}

export async function getLocalRecords() {
  const db = await getDatabase();
  return db.getAllAsync<LocalRecord>(
    "SELECT * FROM records ORDER BY local_created_at DESC",
  );
}
