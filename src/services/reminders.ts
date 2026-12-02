import { Platform } from "react-native";
import { AndroidImportance } from "expo-notifications";
import * as Notifications from "expo-notifications";

const REMINDER_MARKER = "emogo_daily_reminder";
const ANDROID_CHANNEL = "emogo-reminders";

export async function enableDailyReminder() {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL, {
      name: "每日 EmoGo 提醒",
      importance: AndroidImportance.DEFAULT,
    });
  }

  const current = await Notifications.getPermissionsAsync();
  const permission = current.granted ? current : await Notifications.requestPermissionsAsync();
  if (!permission.granted) {
    throw new Error("通知權限未授予，請在系統設定中允許 EmoGo 通知。");
  }

  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  for (const notification of scheduled) {
    if (notification.content.data?.marker === REMINDER_MARKER) {
      await Notifications.cancelScheduledNotificationAsync(notification.identifier);
    }
  }

  await Notifications.scheduleNotificationAsync({
    content: {
      title: "記錄一下今天的心情",
      body: "開啟 EmoGo，完成情緒問卷並記錄你的 vlog。",
      data: { marker: REMINDER_MARKER, route: "/" },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      hour: 21,
      minute: 0,
      ...(Platform.OS === "android" ? { channelId: ANDROID_CHANNEL } : {}),
    },
  });
}

export async function disableDailyReminder() {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  for (const notification of scheduled) {
    if (notification.content.data?.marker === REMINDER_MARKER) {
      await Notifications.cancelScheduledNotificationAsync(notification.identifier);
    }
  }
}
