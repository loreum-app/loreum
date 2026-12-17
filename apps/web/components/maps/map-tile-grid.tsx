import Link from "next/link";
import type { MapSummary } from "@loreum/types";
import { imageSrc } from "@/lib/images";

/** Maps as image tiles that open each map. */
export function MapTileGrid({
  maps,
  href,
}: {
  maps: MapSummary[];
  href: (map: MapSummary) => string;
}) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {maps.map((map) => (
        <li key={map.id}>
          <Link
            href={href(map)}
            className="group block overflow-hidden rounded-lg border bg-card transition-colors hover:border-primary"
          >
            <div className="aspect-[4/3] bg-muted">
              {map.imageId && (
                // eslint-disable-next-line @next/next/no-img-element -- the API serves sized copies
                <img
                  src={imageSrc(map.imageId, 640)}
                  alt=""
                  loading="lazy"
                  className="size-full object-cover"
                />
              )}
            </div>
            <div className="p-3">
              <p className="font-medium group-hover:underline">{map.name}</p>
              <p className="text-xs text-muted-foreground">
                {map.pinCount === 1 ? "1 place" : `${map.pinCount} places`}
                {map.location ? ` · shows ${map.location.name}` : ""}
              </p>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
