import { useEffect, useState } from "react";
type Theme = "light" | "dark";
const key = "shitpost-curator-theme";
function savedTheme(): Theme | undefined {
  try {
    const value = localStorage.getItem(key);
    if (value === "light" || value === "dark") return value;
  } catch {
    /* Storage may be unavailable in private browsing. */
  }
}
export function initializeTheme() {
  document.documentElement.dataset.theme =
    savedTheme() ||
    (window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light");
}
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === "dark" ? "dark" : "light",
  );
  const [manual, setManual] = useState(() => !!savedTheme());
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    if (manual) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setTheme(media.matches ? "dark" : "light");
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [manual]);
  return (
    <button
      type="button"
      className="theme-toggle"
      aria-pressed={theme === "dark"}
      onClick={() => {
        const next = theme === "dark" ? "light" : "dark";
        setTheme(next);
        setManual(true);
        try {
          localStorage.setItem(key, next);
        } catch {
          /* The toggle still works without persistence. */
        }
      }}
    >
      <span aria-hidden="true">{theme === "dark" ? "☾" : "☀"}</span> Dark mode{" "}
      <span className="theme-state">{theme === "dark" ? "On" : "Off"}</span>
    </button>
  );
}
