import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

/**
 * Once the reader has moved between pages, the pages' own rise on arrival
 * steps aside: from then on the view transition carries them in, and a
 * second rise inside it would be a stutter. Browsers without view
 * transitions keep the rise.
 */
export function PageMotion() {
  const router = useRouter();
  useEffect(() => {
    if (typeof document.startViewTransition !== "function") {
      return;
    }
    return router.subscribe("onBeforeNavigate", () => {
      document.documentElement.dataset.navigated = "";
    });
  }, [router]);
  return null;
}
