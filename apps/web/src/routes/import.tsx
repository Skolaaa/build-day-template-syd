import { plural } from "@repo/mongo/shared";
import { createFileRoute } from "@tanstack/react-router";
import { ImportPanel } from "#/components/journal/import-panel";
import { JournalError, Loading } from "#/components/journal/states";
import { PageHeader } from "#/components/page-header";
import { getImportPageFn } from "#/server/journal";

export const Route = createFileRoute("/import")({
  loader: () => getImportPageFn(),
  component: ImportPage,
  pendingComponent: () => <Loading what="the import" />,
  errorComponent: JournalError,
});

function ImportPage() {
  const { mediaEnabled, pageCount } = Route.useLoaderData();
  return (
    <main className="page-wrap rise-in px-4 py-10">
      <PageHeader
        crumbs={[
          { label: "The shelf", to: "/" },
          { label: "Bring a journal over" },
        ]}
        description={
          pageCount > 0
            ? `The ${plural(pageCount, "page")} already here stay as they are. A day you have both written and imported keeps your page and takes the old one on below a rule.`
            : "Years of pages from another app become a full bookcase in a minute or two. Dates, tags, photos and clips come with them."
        }
        title="Bring a journal over"
      />
      <ImportPanel mediaEnabled={mediaEnabled} />
    </main>
  );
}
