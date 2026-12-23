"use client";

import { useEffect } from "react";

/**
 * Names the browser tab and this page's entry in the back-button history.
 * It is for pages whose names load in the browser; pages rendered on the
 * server export `metadata` instead. Next writes its own metadata title into
 * the head after a navigation, so the title is set again when that happens.
 */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => observer.disconnect();
  }, [title]);
}
