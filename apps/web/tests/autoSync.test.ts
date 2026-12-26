import { describe, expect, it } from "vitest";
import { readAutoSync, saveAutoSync } from "../src/autoSync";

function memoryStorage(entries: Record<string, string> = {}) {
  const items = new Map(Object.entries(entries));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

describe("auto sync setting", () => {
  it("is off at 5 minutes by default", () => {
    expect(readAutoSync(memoryStorage())).toEqual({
      enabled: false,
      minutes: 5,
    });
  });
  it("saves and reads each value", () => {
    const storage = memoryStorage();
    for (const minutes of [1, 5, 10] as const) {
      for (const enabled of [true, false]) {
        expect(saveAutoSync({ enabled, minutes }, storage)).toBe(true);
        expect(storage.items.get("git-note-auto-sync")).toBe(
          enabled ? "on" : "off",
        );
        expect(storage.items.get("git-note-auto-sync-interval")).toBe(
          String(minutes),
        );
        expect(readAutoSync(storage)).toEqual({ enabled, minutes });
      }
    }
  });
  it.each(["7", "yes", "", "1.0", " 5", "true"])(
    "falls back for the invalid stored value %j in each key on its own",
    (value) => {
      expect(
        readAutoSync(
          memoryStorage({
            "git-note-auto-sync": value,
            "git-note-auto-sync-interval": "10",
          }),
        ),
      ).toEqual({ enabled: false, minutes: 10 });
      expect(
        readAutoSync(
          memoryStorage({
            "git-note-auto-sync": "on",
            "git-note-auto-sync-interval": value,
          }),
        ),
      ).toEqual({ enabled: true, minutes: 5 });
    },
  );
  it("reports failure without throwing when storage access throws", () => {
    const fail = () => {
      throw new Error("Storage is blocked");
    };
    const storage = { getItem: fail, setItem: fail };
    expect(readAutoSync(storage)).toEqual({ enabled: false, minutes: 5 });
    expect(saveAutoSync({ enabled: true, minutes: 1 }, storage)).toBe(false);
  });
  it("reports failure without throwing when the storage global throws", () => {
    const descriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "localStorage",
    );
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("Storage is blocked");
      },
    });
    try {
      expect(readAutoSync()).toEqual({ enabled: false, minutes: 5 });
      expect(saveAutoSync({ enabled: true, minutes: 10 })).toBe(false);
    } finally {
      if (descriptor)
        Object.defineProperty(globalThis, "localStorage", descriptor);
      else delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });
});
