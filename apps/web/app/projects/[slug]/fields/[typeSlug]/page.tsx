"use client";

import { useRouteParams } from "@/lib/use-route-params";
import { useCustomTypes } from "@/lib/custom-types-context";
import { useMembership } from "@/lib/membership-context";
import { builtInTypeOfRoute } from "@/lib/sheet-designer";
import { SheetDesigner } from "@/components/sheet-designer/sheet-designer";

const BUILT_IN_NAMES = {
  CHARACTER: "Characters",
  LOCATION: "Locations",
  ORGANIZATION: "Organizations",
} as const;

/** The designer of one type's fields and sheet. */
export default function FieldsDesignerPage() {
  if (useMembership()?.role === "PLAYER") {
    return (
      <p className="py-24 text-center text-muted-foreground">
        Only authors can design fields and sheets.
      </p>
    );
  }
  return <FieldsDesigner />;
}

function FieldsDesigner() {
  const params = useRouteParams<{ slug: string; typeSlug: string }>();
  const { types, error } = useCustomTypes();
  const builtIn = builtInTypeOfRoute(params.typeSlug);

  if (builtIn) {
    return (
      <SheetDesigner
        key={builtIn}
        projectSlug={params.slug}
        target={{ kind: "builtIn", entityType: builtIn }}
        typeName={BUILT_IN_NAMES[builtIn]}
        backHref={`/projects/${params.slug}/entities/${params.typeSlug}`}
      />
    );
  }
  if (error) {
    return (
      <p role="alert" className="py-24 text-center text-sm text-destructive">
        {error}
      </p>
    );
  }
  if (types === null) {
    return (
      <p className="py-24 text-center text-muted-foreground">Loading...</p>
    );
  }
  const type = types.find((t) => t.slug === params.typeSlug);
  if (!type) {
    return (
      <p className="py-24 text-center text-muted-foreground">
        This world has no type called {params.typeSlug}.
      </p>
    );
  }
  return (
    <SheetDesigner
      key={type.id}
      projectSlug={params.slug}
      target={{ kind: "customType", typeSlug: type.slug }}
      typeName={type.name}
      backHref={`/projects/${params.slug}/entities/${type.slug}`}
    />
  );
}
