import { useFocusEffect } from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";
import * as Sharing from "expo-sharing";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  getLocalRecords,
  retryPendingRecords,
  type LocalRecord,
  type RecordKind,
} from "@/services/records";

const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, "");
const KIND_LABELS: Record<RecordKind, string> = {
  vlogs: "Vlog 影片",
  sentiments: "情緒問卷",
  gps: "GPS 座標",
};

export default function DataScreen() {
  const [records, setRecords] = useState<LocalRecord[]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (Platform.OS === "web") {
      return;
    }
    setLoading(true);
    try {
      setRecords(await getLocalRecords());
    } catch (error) {
      setMessage(
        error instanceof Error ? `無法讀取本機資料：${error.message}` : "無法讀取本機資料。",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  async function openExportPage() {
    if (!API_BASE_URL) {
      setMessage("尚未設定後端網址，請先設定 EXPO_PUBLIC_API_URL。");
      return;
    }

    try {
      await Linking.openURL(`${API_BASE_URL}/export`);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? `無法開啟匯出頁：${error.message}`
          : "無法開啟匯出頁，請檢查後端網址是否正確。",
      );
    }
  }

  async function retrySync() {
    setLoading(true);
    setMessage("");
    try {
      const result = await retryPendingRecords();
      await refresh();
      setMessage(
        result.errors.length > 0
          ? `${result.attempted} 筆待同步資料中，${result.errors.length} 筆仍失敗：${result.errors.join("；")}`
          : result.attempted > 0
            ? `已完成 ${result.attempted} 筆待同步資料的上傳。`
            : "目前沒有待同步資料。",
      );
    } catch (error) {
      setMessage(error instanceof Error ? `同步失敗：${error.message}` : "同步失敗。");
    } finally {
      setLoading(false);
    }
  }

  const counts = records.reduce<Record<RecordKind, number>>(
    (result, record) => {
      result[record.kind] += 1;
      return result;
    },
    { vlogs: 0, sentiments: 0, gps: 0 },
  );
  const pendingCount = records.filter((record) => !record.server_id).length;

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>EMOGO</Text>
        <Text style={styles.title}>資料與同步</Text>
        <Text style={styles.description}>
          本機資料會保留在此裝置；成功同步後，亦可在公開匯出頁檢視並下載 vlogs、sentiments 與 GPS 座標。
        </Text>

        <View style={styles.summaryCard}>
          {(Object.keys(KIND_LABELS) as RecordKind[]).map((kind) => (
            <View key={kind} style={styles.summaryItem}>
              <Text style={styles.summaryCount}>{counts[kind]}</Text>
              <Text style={styles.summaryLabel}>{KIND_LABELS[kind]}</Text>
            </View>
          ))}
          <Text style={styles.syncStatus}>
            {pendingCount > 0 ? `${pendingCount} 筆尚未同步` : "所有本機資料皆已同步"}
          </Text>
        </View>

        <ActionButton title="開啟公開資料匯出頁" onPress={openExportPage} />
        {Platform.OS !== "web" && (
          <>
            <ActionButton
              title={pendingCount > 0 ? "重試待同步資料" : "重新整理本機資料"}
              secondary
              disabled={loading}
              onPress={pendingCount > 0 ? retrySync : refresh}
            />
            {loading && <ActivityIndicator color="#4664d8" />}
            {records.length === 0 && !loading && (
              <Text style={styles.emptyState}>尚無本機紀錄，先到「記錄」頁新增一筆。</Text>
            )}
            {records.map((record) => (
              <RecordCard key={record.id} record={record} />
            ))}
          </>
        )}
        {Platform.OS === "web" && (
          <Text style={styles.emptyState}>
            本機 SQLite 紀錄、影片預覽及同步功能請使用 Android App。
          </Text>
        )}
        {message ? (
          <Text accessibilityLiveRegion="polite" style={styles.message}>
            {message}
          </Text>
        ) : null}
        <Text style={styles.privacy}>
          匯出頁資料可供持有連結的人查看。請勿記錄或分享未經同意的個人資訊或位置。
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function RecordCard({ record }: { record: LocalRecord }) {
  const payload = JSON.parse(record.payload) as Record<string, string | number>;
  const pending = !record.server_id;

  return (
    <View style={styles.recordCard}>
      <View style={styles.recordHeader}>
        <Text style={styles.recordTitle}>{KIND_LABELS[record.kind]}</Text>
        <Text style={[styles.status, pending && styles.pendingStatus]}>
          {pending ? "待同步" : "已同步"}
        </Text>
      </View>
      <Text style={styles.recordTime}>
        {new Date(record.local_created_at).toLocaleString()}
      </Text>
      {record.kind === "vlogs" && record.media_uri ? (
        <LocalVideo uri={record.media_uri} />
      ) : null}
      {record.kind === "sentiments" && (
        <Text style={styles.recordDetail}>
          {String(payload.mood ?? "")} · 強度 {String(payload.intensity ?? "")}/5
          {payload.note ? `\n${String(payload.note)}` : ""}
        </Text>
      )}
      {record.kind === "gps" && (
        <Text style={styles.recordDetail}>
          緯度 {String(payload.latitude)}，經度 {String(payload.longitude)}
          {payload.captured_at ? `\n記錄時間：${String(payload.captured_at)}` : ""}
        </Text>
      )}
      {record.sync_error ? (
        <Text style={styles.syncError}>同步錯誤：{record.sync_error}</Text>
      ) : null}
    </View>
  );
}

function LocalVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (videoPlayer) => {
    videoPlayer.loop = false;
    videoPlayer.muted = true;
  });
  const [error, setError] = useState("");

  async function shareVideo() {
    try {
      if (!(await Sharing.isAvailableAsync())) {
        throw new Error("此裝置不支援分享影片。");
      }
      await Sharing.shareAsync(uri, {
        mimeType: "video/mp4",
        dialogTitle: "分享 EmoGo vlog",
      });
    } catch (shareError) {
      setError(
        shareError instanceof Error ? shareError.message : "無法分享影片。",
      );
    }
  }

  return (
    <View style={styles.videoContainer}>
      <VideoView style={styles.video} player={player} nativeControls />
      <ActionButton title="分享這段 vlog" secondary onPress={shareVideo} />
      {error ? <Text style={styles.syncError}>{error}</Text> : null}
    </View>
  );
}

function ActionButton({
  title,
  onPress,
  secondary = false,
  disabled = false,
}: {
  title: string;
  onPress: () => void | Promise<void>;
  secondary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={() => void onPress()}
      style={({ pressed }) => [
        styles.button,
        secondary && styles.secondaryButton,
        (pressed || disabled) && styles.buttonPressed,
      ]}>
      <Text style={[styles.buttonText, secondary && styles.secondaryButtonText]}>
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
    paddingTop: 32,
    paddingBottom: 40,
    gap: 14,
  },
  eyebrow: {
    color: "#5265bb",
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 1.5,
  },
  title: {
    color: "#20233a",
    fontSize: 30,
    fontWeight: "700",
  },
  description: {
    color: "#5b6075",
    fontSize: 15,
    lineHeight: 23,
  },
  summaryCard: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-around",
    gap: 14,
    backgroundColor: "#ffffff",
    borderRadius: 16,
    padding: 18,
  },
  summaryItem: {
    alignItems: "center",
    minWidth: 82,
    gap: 4,
  },
  summaryCount: {
    color: "#5265bb",
    fontSize: 24,
    fontWeight: "700",
  },
  summaryLabel: {
    color: "#5b6075",
    fontSize: 13,
  },
  syncStatus: {
    width: "100%",
    color: "#454b65",
    textAlign: "center",
  },
  button: {
    minHeight: 50,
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
  buttonPressed: {
    opacity: 0.65,
  },
  buttonText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "700",
  },
  secondaryButtonText: {
    color: "#5265bb",
  },
  emptyState: {
    color: "#5b6075",
    padding: 18,
    textAlign: "center",
    lineHeight: 22,
  },
  recordCard: {
    backgroundColor: "#ffffff",
    borderRadius: 14,
    padding: 16,
    gap: 9,
  },
  recordHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  recordTitle: {
    color: "#252943",
    fontSize: 16,
    fontWeight: "700",
  },
  status: {
    color: "#286b4a",
    fontSize: 12,
    fontWeight: "600",
  },
  pendingStatus: {
    color: "#9a5b18",
  },
  recordTime: {
    color: "#777c8d",
    fontSize: 12,
  },
  recordDetail: {
    color: "#454b65",
    lineHeight: 21,
  },
  syncError: {
    color: "#922f39",
    fontSize: 13,
    lineHeight: 19,
  },
  videoContainer: {
    gap: 10,
  },
  video: {
    width: "100%",
    height: 220,
    borderRadius: 10,
    backgroundColor: "#161827",
  },
  message: {
    color: "#922f39",
    backgroundColor: "#fff0f0",
    padding: 12,
    borderRadius: 10,
    lineHeight: 20,
  },
  privacy: {
    color: "#62677a",
    fontSize: 13,
    lineHeight: 20,
  },
});
