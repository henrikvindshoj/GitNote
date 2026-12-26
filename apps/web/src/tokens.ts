type TokenStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const tokenKey = (id: string) => `git-note-repository-token:${id}`;

// Resolve the browser storage inside each try: reading the global can throw too.
export function readRepositoryToken(id: string, storage?: TokenStorage) {
  try {
    return (storage ?? localStorage).getItem(tokenKey(id)) ?? "";
  } catch {
    return "";
  }
}

export function deleteRepositoryToken(id: string, storage?: TokenStorage) {
  try {
    (storage ?? localStorage).removeItem(tokenKey(id));
    return true;
  } catch {
    return false;
  }
}

export function saveRepositoryToken(
  id: string,
  value: string,
  storage?: TokenStorage,
) {
  if (!value) return deleteRepositoryToken(id, storage);
  try {
    (storage ?? localStorage).setItem(tokenKey(id), value);
    return true;
  } catch {
    return false;
  }
}
