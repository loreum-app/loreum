"use client";

import { createContext, useContext } from "react";

/*
 * Inline images in body text are written as ![caption](image:<imageId>).
 * Storing and serving image files belongs to the images feature; editors and
 * renderers only need these two functions, provided once near the top of a
 * page with <RichTextImagesProvider> or passed to a component directly.
 */

export interface RichTextImages {
  /** Uploads a file and returns the id to write as "image:<id>". */
  onUploadImage?: (file: File) => Promise<{ id: string }>;
  /** The URL to load for an uploaded image. */
  resolveImageSrc?: (imageId: string) => string;
}

const RichTextImagesContext = createContext<RichTextImages>({});

export function RichTextImagesProvider({
  onUploadImage,
  resolveImageSrc,
  children,
}: RichTextImages & { children: React.ReactNode }) {
  return (
    <RichTextImagesContext.Provider value={{ onUploadImage, resolveImageSrc }}>
      {children}
    </RichTextImagesContext.Provider>
  );
}

export function useRichTextImages(): RichTextImages {
  return useContext(RichTextImagesContext);
}
