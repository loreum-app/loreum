import { useMemo } from "react";
import { useParams, usePathname } from "next/navigation";
import { decodePathname, decodeRouteParams } from "./route-params";

/** useParams with each value decoded, ready to compare with API slugs. */
export function useRouteParams<T extends Record<string, string>>(): T {
  const params = useParams<T>();
  return useMemo(() => decodeRouteParams(params), [params]);
}

/** usePathname, decoded, so it matches paths built from plain slugs. */
export function useDecodedPathname(): string {
  const pathname = usePathname();
  return useMemo(() => decodePathname(pathname), [pathname]);
}
