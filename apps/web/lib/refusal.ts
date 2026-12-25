import { WORLD_BUSY } from "@loreum/types";
import { ApiError } from "@/lib/api";

/**
 * Whether the API answered that it won't make a change, so sending the same
 * request again is no use. Signing in, waiting, or another change that ends
 * can make the others succeed.
 */
export function isRefusal(error: unknown): error is ApiError {
  return (
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    ![401, 408, 429].includes(error.status) &&
    !isWorldBusy(error)
  );
}

const isWorldBusy = ({ status, body }: ApiError) =>
  status === 409 &&
  typeof body === "object" &&
  body !== null &&
  "code" in body &&
  body.code === WORLD_BUSY;
