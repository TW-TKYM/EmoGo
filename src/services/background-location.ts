import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";

import { createAndSyncRecord } from "@/services/records";

export const BACKGROUND_LOCATION_TASK = "emogo-background-location";

type LocationTaskData = {
  locations: Location.LocationObject[];
};

TaskManager.defineTask<LocationTaskData>(BACKGROUND_LOCATION_TASK, async ({ data, error }) => {
  if (error) {
    console.error("Background location task failed:", error.message);
    return;
  }

  for (const location of data?.locations ?? []) {
    const result = await createAndSyncRecord("gps", {
      latitude: location.coords.latitude,
      longitude: location.coords.longitude,
      accuracy_meters: location.coords.accuracy ?? 0,
      captured_at: new Date(location.timestamp).toISOString(),
    });
    if (!result.synced) {
      console.warn("Background GPS saved locally but not uploaded:", result.error);
    }
  }
});

export async function isBackgroundLocationActive() {
  return Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
}

export async function startBackgroundLocation() {
  if (!(await TaskManager.isAvailableAsync())) {
    throw new Error("Background location is unavailable in this app runtime. Install the preview APK.");
  }

  const foreground = await Location.requestForegroundPermissionsAsync();
  if (!foreground.granted) {
    throw new Error("Foreground location permission is required before background tracking.");
  }

  const background = await Location.requestBackgroundPermissionsAsync();
  if (!background.granted) {
    throw new Error("Background location was not allowed. Enable it in system settings to continue.");
  }

  const location = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.Balanced,
  });
  const initialRecord = await createAndSyncRecord("gps", {
    latitude: location.coords.latitude,
    longitude: location.coords.longitude,
    accuracy_meters: location.coords.accuracy ?? 0,
    captured_at: new Date(location.timestamp).toISOString(),
  });

  if (!(await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK))) {
    await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
      accuracy: Location.Accuracy.Balanced,
      timeInterval: 15 * 60 * 1000,
      distanceInterval: 50,
      deferredUpdatesInterval: 15 * 60 * 1000,
      deferredUpdatesDistance: 50,
      pausesUpdatesAutomatically: true,
      foregroundService: {
        notificationTitle: "EmoGo 背景位置記錄中",
        notificationBody: "你已開啟背景 GPS。回到 EmoGo 可停止記錄。",
        notificationColor: "#5265bb",
        killServiceOnDestroy: true,
      },
    });
  }

  return initialRecord;
}

export async function stopBackgroundLocation() {
  if (await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK)) {
    await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
  }
}
