type Appearance = "system" | "light" | "dark";

const storageKey = "git-note-appearance";

function readAppearance(): Appearance {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Appearance still works for the open page if browser storage is blocked.
  }
  return "system";
}

export function initializeAppearance() {
  const appearance = readAppearance();
  document.documentElement.dataset.appearance = appearance;
}

export default function AppearanceSelect() {
  return (
    <label className="appearance">
      Appearance
      <select
        defaultValue={document.documentElement.dataset.appearance}
        onChange={(event) => {
          const appearance = event.currentTarget.value;
          document.documentElement.dataset.appearance = appearance;
          try {
            localStorage.setItem(storageKey, appearance);
          } catch {
            // Keep the selected appearance for this page.
          }
        }}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  );
}
