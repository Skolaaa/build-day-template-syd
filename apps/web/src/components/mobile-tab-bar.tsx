import { Link } from "@tanstack/react-router";
import { CalendarClock, Library, MapIcon, PenLine, Search } from "lucide-react";
import { motion } from "motion/react";
import { openSearch } from "./journal/search-palette";

const TABS = [
  { icon: Library, label: "Shelf", to: "/" },
  { icon: MapIcon, label: "Atlas", to: "/atlas" },
  { icon: CalendarClock, label: "On this day", to: "/on-this-day" },
  { icon: PenLine, label: "Write", to: "/write" },
] as const;

const MARK_SPRING = { damping: 30, stiffness: 420, type: "spring" } as const;

/** The journal's nav on a phone: a bar at the bottom, under the thumb. */
export function MobileTabBar() {
  return (
    <nav
      aria-label="Journal"
      className="fixed inset-x-0 bottom-0 z-40 border-rule border-t bg-paper/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
      data-mobile-tabs=""
    >
      <ul className="m-0 flex list-none items-stretch justify-around p-0">
        {TABS.slice(0, 3).map((tab) => (
          <Tab key={tab.to} tab={tab} />
        ))}
        <li className="min-w-0 flex-1">
          <button className="tab-link" onClick={openSearch} type="button">
            <Search aria-hidden="true" className="size-5" />
            <span>Search</span>
          </button>
        </li>
        <Tab tab={TABS[3]} />
      </ul>
    </nav>
  );
}

/** One tab. The mark above the active one slides along the bar to the next. */
function Tab({ tab }: { tab: (typeof TABS)[number] }) {
  const { icon: Icon, label, to } = tab;
  return (
    <li className="min-w-0 flex-1">
      <Link
        activeOptions={{ exact: to === "/" }}
        activeProps={{ className: "is-active" }}
        className="tab-link"
        to={to}
      >
        {({ isActive }) => (
          <>
            {isActive ? (
              <motion.span
                aria-hidden="true"
                className="tab-mark"
                layoutId="tab-mark"
                transition={MARK_SPRING}
              />
            ) : null}
            <Icon aria-hidden="true" className="size-5" />
            <span>{label}</span>
          </>
        )}
      </Link>
    </li>
  );
}
