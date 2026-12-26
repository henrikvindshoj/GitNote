import { describe, expect, it } from "vitest";
import {
  deleteRepositoryToken,
  readRepositoryToken,
  saveRepositoryToken,
} from "../src/tokens";

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

describe("repository tokens", () => {
  it("saves and reads a token under the repository key", () => {
    const storage = memoryStorage();
    expect(saveRepositoryToken("1", "test-token", storage)).toBe(true);
    expect(storage.items.get("git-note-repository-token:1")).toBe("test-token");
    expect(readRepositoryToken("1", storage)).toBe("test-token");
  });
  it("deletes the key when saving an empty token", () => {
    const storage = memoryStorage();
    saveRepositoryToken("1", "test-token", storage);
    expect(saveRepositoryToken("1", "", storage)).toBe(true);
    expect(storage.items.has("git-note-repository-token:1")).toBe(false);
    expect(readRepositoryToken("1", storage)).toBe("");
  });
  it("keeps tokens for different repositories independent", () => {
    const storage = memoryStorage();
    saveRepositoryToken("1", "first-token", storage);
    saveRepositoryToken("2", "second-token", storage);
    expect(deleteRepositoryToken("1", storage)).toBe(true);
    expect(readRepositoryToken("1", storage)).toBe("");
    expect(readRepositoryToken("2", storage)).toBe("second-token");
  });
  it("reports failure without throwing when storage access throws", () => {
    const fail = () => {
      throw new Error("Storage is blocked");
    };
    const storage = { getItem: fail, setItem: fail, removeItem: fail };
    expect(readRepositoryToken("1", storage)).toBe("");
    expect(saveRepositoryToken("1", "test-token", storage)).toBe(false);
    expect(saveRepositoryToken("1", "", storage)).toBe(false);
    expect(deleteRepositoryToken("1", storage)).toBe(false);
  });
  it("reports failure without throwing when writes throw", () => {
    const storage = memoryStorage();
    saveRepositoryToken("1", "test-token", storage);
    storage.setItem = () => {
      throw new Error("Quota exceeded");
    };
    storage.removeItem = () => {
      throw new Error("Quota exceeded");
    };
    expect(saveRepositoryToken("1", "new-token", storage)).toBe(false);
    expect(deleteRepositoryToken("1", storage)).toBe(false);
    expect(readRepositoryToken("1", storage)).toBe("test-token");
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
      expect(readRepositoryToken("1")).toBe("");
      expect(saveRepositoryToken("1", "test-token")).toBe(false);
      expect(deleteRepositoryToken("1")).toBe(false);
    } finally {
      if (descriptor)
        Object.defineProperty(globalThis, "localStorage", descriptor);
      else delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });
});
