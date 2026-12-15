import { z } from "zod";

/**
 * GETs a provider's profile endpoint with the user's access token and checks
 * the response against `schema`. Throws with the provider's status, never
 * the token, when the request fails or the body has an unexpected shape.
 */
export async function fetchProviderProfile<T>(
  url: string,
  accessToken: string,
  schema: z.ZodType<T>,
): Promise<T> {
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`);
  }
  const parsed = schema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error(
      `${url} returned an unexpected profile: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}
