import type { Workspace } from "./model";
const DB_NAME = "git-note-web";
const STORE = "workspaces";
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error("Close other git-note tabs to update local storage."));
  });
}
async function transaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
  onResult?: (store: IDBObjectStore, result: T) => void,
): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const store = tx.objectStore(STORE);
    const abort = (error: unknown) => {
      tx.abort();
      db.close();
      reject(error);
    };
    let request: IDBRequest<T>;
    try {
      request = operation(store);
    } catch (error) {
      abort(error);
      return;
    }
    if (onResult)
      request.onsuccess = () => {
        try {
          onResult(store, request.result);
        } catch (error) {
          abort(error);
        }
      };
    tx.oncomplete = () => {
      db.close();
      resolve(request.result);
    };
    tx.onabort = tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Could not save notes in this browser."));
    };
  });
}

function markAddressCollisions(
  copies: Workspace[],
  store?: IDBObjectStore,
  removedId?: string,
) {
  const seen = new Set<string>();
  const reused = new Set<string>();
  for (const { fullName } of copies) {
    const address = fullName.toLowerCase();
    if (seen.has(address)) reused.add(address);
    seen.add(address);
  }
  for (const copy of copies) {
    if (
      copy.id !== removedId &&
      !copy.githubAddressReused &&
      reused.has(copy.fullName.toLowerCase())
    ) {
      copy.githubAddressReused = true;
      store?.put(copy);
    }
  }
}

export async function loadWorkspaces() {
  try {
    return await transaction<Workspace[]>(
      "readwrite",
      (store) => store.getAll(),
      (store, copies) => markAddressCollisions(copies, store),
    );
  } catch {
    // Keep notes accessible if the browser cannot write the legacy markers.
    return transaction<Workspace[]>(
      "readonly",
      (store) => store.getAll(),
      (_, copies) => markAddressCollisions(copies),
    );
  }
}
export const saveWorkspace = (
  workspace: Workspace,
  relatedCopies: Workspace[] = [],
) =>
  transaction("readwrite", (store) => {
    for (const copy of relatedCopies) store.put(copy);
    return store.put(workspace);
  });
export async function removeWorkspace(id: string) {
  await transaction<Workspace[]>(
    "readwrite",
    (store) => store.getAll(),
    (store, copies) => {
      store.delete(id);
      const address = copies
        .find((copy) => copy.id === id)
        ?.fullName.toLowerCase();
      if (address)
        markAddressCollisions(
          copies.filter((copy) => copy.fullName.toLowerCase() === address),
          store,
          id,
        );
    },
  );
}
