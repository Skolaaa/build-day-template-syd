import { useEffect, useState } from "react";

export type ThemeMode = "light" | "dark" | "auto";

const THEME_EVENT = "life-on-a-shelf:theme";

// Light and dark are "day" and "night" here: lamplight on the same shelf.
export const MODE_LABEL: Record<ThemeMode, string> = {
  auto: "Follow the system",
  dark: "Night",
  light: "Day",
};

function resolveTheme(mode: ThemeMode, prefersDark: boolean): "light" | "dark" {
  if (mode === "auto") {
    return prefersDark ? "dark" : "light";
  }
  return mode;
}

function getInitialMode(): ThemeMode {
  if (typeof window === "undefined") {
    return "auto";
  }

  const stored = window.localStorage.getItem("theme");
  if (stored === "light" || stored === "dark" || stored === "auto") {
    return stored;
  }

  return "auto";
}

export function applyThemeMode(mode: ThemeMode) {
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const resolved = resolveTheme(mode, prefersDark);

  document.documentElement.classList.remove("light", "dark");
  document.documentElement.classList.add(resolved);

  if (mode === "auto") {
    document.documentElement.removeAttribute("data-theme");
  } else {
    document.documentElement.setAttribute("data-theme", mode);
  }

  document.documentElement.style.colorScheme = resolved;
}

/** Where the switch was pressed, in viewport pixels. */
export interface ThemeOrigin {
  x: number;
  y: number;
}

const WIPE_TYPE = "theme";

function resolvedNow(): "light" | "dark" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function canWipe(): boolean {
  return (
    typeof document.startViewTransition === "function" &&
    typeof CSS !== "undefined" &&
    CSS.supports(`selector(:active-view-transition-type(${WIPE_TYPE}))`) &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Day turns to night from the switch outward, like a lamp coming on in a
 * room: the new scene opens in a circle from where the switch was pressed.
 * Where the browser cannot do that, or the reader asked for less motion,
 * the scene simply changes.
 */
function changeScene(apply: () => void, origin: ThemeOrigin | undefined) {
  if (!(origin && canWipe())) {
    apply();
    return;
  }
  const { innerHeight, innerWidth } = window;
  const reach = Math.hypot(
    Math.max(origin.x, innerWidth - origin.x),
    Math.max(origin.y, innerHeight - origin.y)
  );
  const { style } = document.documentElement;
  style.setProperty("--theme-x", `${origin.x}px`);
  style.setProperty("--theme-y", `${origin.y}px`);
  style.setProperty("--theme-reach", `${reach}px`);
  document.startViewTransition({ types: [WIPE_TYPE], update: apply });
}

/** The saved mode, kept in sync with every switcher on the page and the OS. */
export function useThemeMode(): [
  ThemeMode,
  (mode: ThemeMode, origin?: ThemeOrigin) => void,
] {
  const [mode, setMode] = useState<ThemeMode>("auto");

  useEffect(() => {
    const initialMode = getInitialMode();
    setMode(initialMode);
    applyThemeMode(initialMode);
    const onStorage = (event: StorageEvent) => {
      if (event.key === "theme") {
        setMode(getInitialMode());
      }
    };
    // Two switchers on one page (header and settings) hear each other this way.
    const onLocalChange = () => setMode(getInitialMode());
    window.addEventListener("storage", onStorage);
    window.addEventListener(THEME_EVENT, onLocalChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(THEME_EVENT, onLocalChange);
    };
  }, []);

  useEffect(() => {
    if (mode !== "auto") {
      return;
    }

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyThemeMode("auto");

    media.addEventListener("change", onChange);
    return () => {
      media.removeEventListener("change", onChange);
    };
  }, [mode]);

  // Only a deliberate choice is saved; applying the saved mode on mount must
  // never write it back, or a stale read would overwrite the preference.
  const change = (next: ThemeMode, origin?: ThemeOrigin) => {
    setMode(next);
    const prefersDark = window.matchMedia(
      "(prefers-color-scheme: dark)"
    ).matches;
    if (resolveTheme(next, prefersDark) === resolvedNow()) {
      applyThemeMode(next);
    } else {
      changeScene(() => applyThemeMode(next), origin);
    }
    window.localStorage.setItem("theme", next);
    window.dispatchEvent(new CustomEvent(THEME_EVENT));
  };

  return [mode, change];
}
