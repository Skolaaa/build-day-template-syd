import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { directionOf } from "./lib/page-motion";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  const router = createTanStackRouter({
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    // Pages move into each other where the browser can do it, in the
    // direction of travel: deeper into the shelf, back out, or across.
    defaultViewTransition: {
      types: ({ fromLocation, toLocation }) => {
        const backwards =
          fromLocation !== undefined &&
          toLocation.state.__TSR_index < fromLocation.state.__TSR_index;
        return [
          directionOf(
            fromLocation?.pathname ?? toLocation.pathname,
            toLocation.pathname,
            backwards
          ),
        ];
      },
    },
    routeTree,
    scrollRestoration: true,
  });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
