"use client";

import { createContext, useContext } from "react";

const CspNonceContext = createContext<string | undefined>(undefined);

/** Gives the page's Content-Security-Policy nonce to the components below. */
export const CspNonceProvider = CspNonceContext.Provider;

/** The nonce an inline script needs to run; see proxy.ts. */
export function useCspNonce(): string | undefined {
  return useContext(CspNonceContext);
}
