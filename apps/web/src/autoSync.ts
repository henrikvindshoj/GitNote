type SettingStorage = Pick<Storage, "getItem" | "setItem">;

export type AutoSyncMinutes = 1 | 5 | 10;
export interface AutoSyncSetting {
  enabled: boolean;
  minutes: AutoSyncMinutes;
}

const enabledKey = "git-note-auto-sync";
const intervalKey = "git-note-auto-sync-interval";
export const autoSyncIntervals: AutoSyncMinutes[] = [1, 5, 10];

// Resolve the browser storage inside each try: reading the global can throw too.
function read(key: string, storage?: SettingStorage) {
  try {
    return (storage ?? localStorage).getItem(key);
  } catch {
    return null;
  }
}

export function readAutoSync(storage?: SettingStorage): AutoSyncSetting {
  const interval = read(intervalKey, storage);
  return {
    enabled: read(enabledKey, storage) === "on",
    minutes:
      autoSyncIntervals.find((minutes) => String(minutes) === interval) ?? 5,
  };
}

export function saveAutoSync(
  setting: AutoSyncSetting,
  storage?: SettingStorage,
) {
  try {
    const target = storage ?? localStorage;
    target.setItem(enabledKey, setting.enabled ? "on" : "off");
    target.setItem(intervalKey, String(setting.minutes));
    return true;
  } catch {
    return false;
  }
}
