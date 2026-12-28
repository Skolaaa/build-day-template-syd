import { useUser } from "@clerk/tanstack-react-start";
import { useEffect } from "react";
import { identify } from "#/lib/analytics";

/** Ties the browser's analytics events to the signed-in reader. Renders nothing. */
export function AnalyticsIdentity() {
  const { user } = useUser();
  const userId = user?.id ?? null;
  useEffect(() => {
    identify(userId);
  }, [userId]);
  return null;
}
