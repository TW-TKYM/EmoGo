import { CameraView, useCameraPermissions, type CameraType } from "expo-camera";
import * as Notifications from "expo-notifications";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  isBackgroundLocationActive,
  startBackgroundLocation,
  stopBackgroundLocation,
} from "@/services/background-location";
import { createAndSyncRecord } from "@/services/records";
import { disableDailyReminder, enableDailyReminder } from "@/services/reminders";

const MOODS = [
  { value: "happy", label: "開心" },
  { value: "calm", label: "平靜" },
  { value: "sad", label: "難過" },
  { value: "anxious", label: "焦慮" },
  { value: "angry", label: "生氣" },
  { value: "neutral", label: "普通" },
] as const;

type Mood = (typeof MOODS)[number]["value"];
type Notice = { kind: "success" | "error"; message: string } | null;

export default function HomeScreen() {
  const cameraRef = useRef<CameraView>(null);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [cameraFacing, setCameraFacing] = useState<CameraType>("front");
  const [mood, setMood] = useState<Mood>("happy");
  const [intensity, setIntensity] = useState(3);
  const [moodNote, setMoodNote] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [gpsActive, setGpsActive] = useState(false);
  const [reminderEnabled, setReminderEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      isBackgroundLocationActive(),
      Notifications.getAllScheduledNotificationsAsync(),
    ])
      .then(([locationActive, notifications]) => {
        if (!active) return;
        setGpsActive(locationActive);
        setReminderEnabled(
          notifications.some(
            (item) => item.content.data?.marker === "emogo_daily_reminder",
          ),
        );
      })
      .catch((error: unknown) => {
        if (active) {
          setNotice({
            kind: "error",
            message: error instanceof Error ? error.message : "無法讀取 App 狀態。",
          });
        }
      });

    return () => {
      active = false;
    };
  }, []);

  async function saveSentiment() {
    setBusy(true);
    setNotice(null);
    try {
      const result = await createAndSyncRecord("sentiments", {
        mood,
        intensity,
        note: moodNote.trim(),
      });
      setMoodNote("");
      setNotice({
        kind: result.synced ? "success" : "error",
        message: result.synced
          ? "情緒問卷已儲存並同步至後端。"
          : `問卷已存在手機本機，尚未同步：${result.error}`,
      });
    } catch (error) {
      setNotice({
        kind: "error",
        message: error instanceof Error ? error.message : "無法儲存情緒問卷。",
      });
    } finally {
      setBusy(false);
    }
  }

  async function openCamera() {
    if (Platform.OS === "web") {
      setNotice({ kind: "error", message: "請使用 Android App 錄製 1 秒影片。" });
      return;
    }

    setNotice(null);
    const permission = cameraPermission?.granted
      ? cameraPermission
      : await requestCameraPermission();
    if (!permission.granted) {
      setNotice({ kind: "error", message: "需要相機權限才能錄製 vlog。" });
      return;
    }
    setCameraOpen(true);
  }

  async function recordOneSecondVlog() {
    if (!cameraRef.current || !cameraReady || recording) {
      setNotice({ kind: "error", message: "相機尚未準備好，請稍後再試。" });
      return;
    }

    setRecording(true);
    setNotice(null);
    try {
      const result = await cameraRef.current.recordAsync({
        maxDuration: 1,
        maxFileSize: 8 * 1024 * 1024,
      });
      if (!result?.uri) {
        throw new Error("相機未產生影片檔，請重新錄製。");
      }

      const { File, Paths } = await import("expo-file-system");
      const source = new File(result.uri);
      const destination = new File(Paths.document, `emogo-vlog-${Date.now()}.mp4`);
      await source.copy(destination);
      const synced = await createAndSyncRecord(
        "vlogs",
        { caption: "", duration_seconds: 1 },
        destination.uri,
      );
      setCameraOpen(false);
      setCameraReady(false);
      setNotice({
        kind: synced.synced ? "success" : "error",
        message: synced.synced
          ? "1 秒 vlog 已儲存在手機並上傳至後端。"
          : `影片已儲存在手機本機，尚未同步：${synced.error}`,
      });
    } catch (error) {
      setNotice({
        kind: "error",
        message: error instanceof Error ? error.message : "錄影或上傳失敗。",
      });
    } finally {
      setRecording(false);
    }
  }

  async function toggleBackgroundLocation() {
    setBusy(true);
    setNotice(null);
    try {
      if (gpsActive) {
        await stopBackgroundLocation();
        setGpsActive(false);
        setNotice({ kind: "success", message: "背景 GPS 記錄已停止。" });
      } else {
        const result = await startBackgroundLocation();
        setGpsActive(true);
        setNotice({
          kind: result.synced ? "success" : "error",
          message: result.synced
            ? "背景 GPS 已啟動，並儲存了一筆初始座標。"
            : `背景 GPS 已啟動；初始座標先存在手機，尚未同步：${result.error}`,
        });
      }
    } catch (error) {
      setNotice({
        kind: "error",
        message: error instanceof Error ? error.message : "無法變更背景 GPS 狀態。",
      });
    } finally {
      setBusy(false);
    }
  }

  async function toggleReminder() {
    setBusy(true);
    setNotice(null);
    try {
      if (reminderEnabled) {
        await disableDailyReminder();
        setReminderEnabled(false);
        setNotice({ kind: "success", message: "每日晚上 9 點提醒已關閉。" });
      } else {
        await enableDailyReminder();
        setReminderEnabled(true);
        setNotice({ kind: "success", message: "每日晚上 9 點本機提醒已啟用。" });
      }
    } catch (error) {
      setNotice({
        kind: "error",
        message: error instanceof Error ? error.message : "無法設定通知提醒。",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.eyebrow}>EMOGO · 情緒日誌</Text>
        <Text style={styles.title}>記錄此刻</Text>
        <Text style={styles.description}>
          情緒由你主動填寫；vlog 會錄製 1 秒影片。背景 GPS 僅在你明確開啟追蹤後收集。
        </Text>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>1 秒 vlog 影片</Text>
          <Text style={styles.cardDescription}>
            按下錄影後相機會自動在 1 秒停止。影片保存在手機，並上傳至後端。
          </Text>
          {cameraOpen ? (
            <>
              <CameraView
                ref={cameraRef}
                facing={cameraFacing}
                mode="video"
                videoQuality="480p"
                mute
                style={styles.camera}
                onCameraReady={() => setCameraReady(true)}
                onMountError={(event) => {
                  setCameraReady(false);
                  setNotice({ kind: "error", message: `相機無法啟動：${event.message}` });
                }}
              />
              <ActionButton
                title={cameraFacing === "front" ? "切換至後置鏡頭" : "切換至前置鏡頭"}
                disabled={recording}
                secondary
                onPress={() => {
                  setCameraReady(false);
                  setCameraFacing((current) => (current === "front" ? "back" : "front"));
                }}
              />
              <ActionButton
                title={recording ? "錄影中，請保持相機開啟…" : "開始錄製 1 秒"}
                disabled={!cameraReady || recording || busy}
                onPress={recordOneSecondVlog}
              />
              <ActionButton
                title="取消"
                disabled={recording}
                secondary
                onPress={() => {
                  setCameraOpen(false);
                  setCameraReady(false);
                }}
              />
            </>
          ) : (
            <ActionButton
              title="開啟相機"
              disabled={busy}
              onPress={openCamera}
            />
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>情緒問卷</Text>
          <Text style={styles.cardDescription}>此刻的情緒是什麼？</Text>
          <View style={styles.moodGrid}>
            {MOODS.map((item) => (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: mood === item.value }}
                key={item.value}
                onPress={() => setMood(item.value)}
                style={[styles.moodButton, mood === item.value && styles.moodButtonSelected]}>
                <Text style={[styles.moodText, mood === item.value && styles.moodTextSelected]}>
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.cardDescription}>情緒強度：{intensity} / 5</Text>
          <View style={styles.intensityRow}>
            {[1, 2, 3, 4, 5].map((value) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`情緒強度 ${value}`}
                accessibilityState={{ selected: intensity === value }}
                key={value}
                onPress={() => setIntensity(value)}
                style={[styles.intensityButton, intensity === value && styles.moodButtonSelected]}>
                <Text style={[styles.moodText, intensity === value && styles.moodTextSelected]}>
                  {value}
                </Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            accessibilityLabel="情緒補充"
            style={styles.input}
            value={moodNote}
            onChangeText={setMoodNote}
            placeholder="補充說明（選填）"
            maxLength={500}
          />
          <ActionButton
            title="儲存情緒問卷"
            disabled={busy}
            onPress={saveSentiment}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>背景 GPS</Text>
          <Text style={styles.cardDescription}>
            開啟後，在 App 位於背景時以約 15 分鐘或移動 50 公尺為條件記錄座標。系統可能調整實際頻率；追蹤期間 Android 會顯示常駐通知。
          </Text>
          <ActionButton
            title={gpsActive ? "停止背景 GPS 記錄" : "同意並開始背景 GPS 記錄"}
            disabled={busy}
            secondary={gpsActive}
            onPress={toggleBackgroundLocation}
          />
          <Text style={styles.privacy}>
            只有你按下開始並授予背景位置權限後才會追蹤。可隨時停止；請勿使用或分享住家等敏感位置資料。
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>每日提醒</Text>
          <Text style={styles.cardDescription}>
            啟用後每天晚上 9 點收到本機通知；點通知可回到 App，不會在背景強制開啟畫面。
          </Text>
          <ActionButton
            title={reminderEnabled ? "關閉晚上 9 點提醒" : "啟用晚上 9 點提醒"}
            disabled={busy}
            secondary={reminderEnabled}
            onPress={toggleReminder}
          />
        </View>

        {busy || recording ? <ActivityIndicator color="#4664d8" /> : null}
        {notice && (
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.notice, notice.kind === "error" && styles.errorNotice]}>
            {notice.message}
          </Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function ActionButton({
  title,
  disabled,
  secondary = false,
  onPress,
}: {
  title: string;
  disabled: boolean;
  secondary?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionButton,
        secondary && styles.secondaryButton,
        (pressed || disabled) && styles.actionButtonMuted,
      ]}>
      <Text style={[styles.actionButtonText, secondary && styles.secondaryButtonText]}>
        {title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#f5f6fb",
  },
  content: {
    width: "100%",
    maxWidth: 680,
    alignSelf: "center",
    padding: 20,
    paddingBottom: 40,
    gap: 16,
  },
  eyebrow: {
    color: "#5265bb",
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 1.5,
    marginTop: 10,
  },
  title: {
    color: "#20233a",
    fontSize: 32,
    fontWeight: "700",
  },
  description: {
    color: "#5b6075",
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 4,
  },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 18,
    padding: 18,
    gap: 14,
    shadowColor: "#222844",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.07,
    shadowRadius: 12,
    elevation: 2,
  },
  sectionTitle: {
    color: "#252943",
    fontSize: 19,
    fontWeight: "700",
  },
  cardDescription: {
    color: "#5b6075",
    fontSize: 14,
    lineHeight: 21,
  },
  camera: {
    width: "100%",
    height: 260,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: "#161827",
  },
  input: {
    minHeight: 48,
    borderColor: "#dfe2ee",
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 12,
    color: "#252943",
    fontSize: 15,
    backgroundColor: "#fcfcfe",
  },
  moodGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  intensityRow: {
    flexDirection: "row",
    gap: 10,
  },
  moodButton: {
    borderColor: "#dfe2ee",
    borderWidth: 1,
    borderRadius: 20,
    paddingVertical: 9,
    paddingHorizontal: 15,
  },
  intensityButton: {
    width: 44,
    height: 44,
    borderColor: "#dfe2ee",
    borderWidth: 1,
    borderRadius: 22,
    justifyContent: "center",
    alignItems: "center",
  },
  moodButtonSelected: {
    borderColor: "#5265bb",
    backgroundColor: "#5265bb",
  },
  moodText: {
    color: "#3d4259",
    fontSize: 14,
  },
  moodTextSelected: {
    color: "#ffffff",
    fontWeight: "700",
  },
  actionButton: {
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: "#5265bb",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 16,
  },
  secondaryButton: {
    borderWidth: 1,
    borderColor: "#5265bb",
    backgroundColor: "#ffffff",
  },
  actionButtonMuted: {
    opacity: 0.6,
  },
  actionButtonText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "700",
  },
  secondaryButtonText: {
    color: "#5265bb",
  },
  notice: {
    color: "#286b4a",
    backgroundColor: "#e7f6ed",
    padding: 12,
    borderRadius: 10,
    lineHeight: 20,
  },
  errorNotice: {
    color: "#922f39",
    backgroundColor: "#fff0f0",
  },
  privacy: {
    color: "#62677a",
    fontSize: 13,
    lineHeight: 20,
  },
});
