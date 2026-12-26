// The previous release used an unhyphenated prefix. Only migrate this
// application's settings, leaving unrelated origin data untouched.
const prefix = "git-note-";
const previous = prefix.replace("-", "");

function moveSettings() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(previous)) continue;
      const suffix = key.slice(previous.length);
      if (
        !/^(appearance|sidebar-visibility|author-name|author-email|auto-sync(-interval)?|repository-token:.+)$/.test(
          suffix,
        )
      )
        continue;
      const value = localStorage.getItem(key);
      if (value === null) continue;
      if (localStorage.getItem(prefix + suffix) === null)
        localStorage.setItem(prefix + suffix, value);
      localStorage.removeItem(key);
    }
  } catch {
    // Storage can be blocked or full. Leave unmoved keys for the next load.
  }
}

async function migrate() {
  const source = previous + "web";
  const target = prefix + "web";
  const store = "workspaces";
  if (indexedDB.databases) {
    const names = (await indexedDB.databases()).map((db) => db.name);
    if (!names.includes(source) || names.includes(target)) return;
  }
  const copies = await new Promise<unknown[] | undefined>((resolve, reject) => {
    const request = indexedDB.open(source);
    request.onupgradeneeded = () => {
      request.transaction!.abort();
      resolve(undefined);
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const read = db.transaction(store).objectStore(store).getAll();
        read.onsuccess = () => resolve(read.result);
        read.onerror = () => reject(read.error);
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
  if (!copies) return;
  // Creating the database and importing every local edit must commit together.
  // Never replay the old snapshot over a subsequently edited workspace.
  const imported = await new Promise<boolean>((resolve, reject) => {
    const request = indexedDB.open(target, 1);
    let created = false;
    request.onupgradeneeded = () => {
      const destination = request.result.createObjectStore(store, {
        keyPath: "id",
      });
      for (const copy of copies) destination.add(copy);
      created = true;
    };
    request.onsuccess = () => {
      request.result.close();
      resolve(created);
    };
    request.onerror = () => reject(request.error);
  });
  if (imported) indexedDB.deleteDatabase(source);
}

export async function migrateBrowserData() {
  const run = async () => {
    await migrate();
    moveSettings();
  };
  if (!navigator.locks) return run();
  await navigator.locks.request(
    previous + "workspace-writer",
    { ifAvailable: true },
    async (lock) => {
      if (!lock) throw new Error("Previous release is still open");
      await run();
    },
  );
}
