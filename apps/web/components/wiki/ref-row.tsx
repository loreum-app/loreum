import type { WikiEntityRef } from "@loreum/types";
import { EntityThumb } from "./entity-image";
import { EntityLink } from "./entity-link";

/** Another entity in a list of an article: its picture and linked name. */
export function RefRow({
  entity,
  children,
}: {
  entity: WikiEntityRef;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <EntityThumb
        imageUrl={entity.imageUrl}
        imageCrop={entity.imageCrop}
        type={entity.type}
        size="xs"
      />
      <div className="min-w-0 flex-1">
        <EntityLink
          slug={entity.slug}
          className="font-medium underline decoration-signal/60 decoration-[1.5px] underline-offset-[3px] hover:decoration-signal"
        >
          {entity.name}
        </EntityLink>
        {children}
      </div>
    </li>
  );
}
