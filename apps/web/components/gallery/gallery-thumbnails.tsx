"use client";

import { useRef, type CSSProperties, type ReactNode } from "react";
import { Star } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@loreum/ui/tooltip";
import { cropStyle } from "@/lib/image-crop";
import { sizedImageUrl } from "@/lib/images";
import { cn } from "@/lib/utils";
import {
  arrowStep,
  pictureName,
  stepIndex,
  type GalleryPicture,
} from "./picture";

/** Extra props a wrapper (such as a sortable item) puts on a thumbnail. */
export interface ThumbBinding {
  ref?: (element: HTMLElement | null) => void;
  style?: CSSProperties;
  className?: string;
  [handler: `on${string}`]: unknown;
}

/** Renders one thumbnail through `children`, adding its own bindings. */
export type ThumbWrapper = (props: {
  imageId: string;
  children: (binding: ThumbBinding) => ReactNode;
}) => ReactNode;

const PlainThumb: ThumbWrapper = ({ children }) => children({});

/** The id of an image's thumbnail tab, which names the stage panel. */
export function thumbTabId(panelId: string, imageId: string) {
  return `${panelId}-tab-${imageId}`;
}

/**
 * A row of small thumbnails, one tab per image, that selects the image the
 * stage shows. The selected thumbnail has an amber ring; the profile image
 * has a star. Each label shows in a tooltip and is the tab's accessible
 * name. Left and Right move between tabs (wrapping), as do Home and End.
 */
export function GalleryThumbnails({
  images,
  index,
  onSelect,
  name,
  panelId,
  Wrapper = PlainThumb,
}: {
  images: GalleryPicture[];
  index: number;
  onSelect: (index: number) => void;
  name: string;
  panelId: string;
  Wrapper?: ThumbWrapper;
}) {
  const tabs = useRef(new Map<string, HTMLElement>());

  function selectAndFocus(next: number) {
    onSelect(next);
    const id = images[next]?.imageId;
    if (id) tabs.current.get(id)?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label={`Images of ${name}`}
      className="flex flex-wrap gap-2"
      onKeyDown={(event) => {
        const offset = arrowStep(event.key);
        let next: number | null = null;
        if (offset !== null) next = stepIndex(index, offset, images.length);
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = images.length - 1;
        if (next === null) return;
        event.preventDefault();
        selectAndFocus(next);
      }}
    >
      {images.map((image, i) => {
        const selected = i === index;
        const label = pictureName(image, i);
        return (
          <Wrapper key={image.imageId} imageId={image.imageId}>
            {({ ref, style, className, ...handlers }) => (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      ref={(element) => {
                        if (element) tabs.current.set(image.imageId, element);
                        else tabs.current.delete(image.imageId);
                        ref?.(element);
                      }}
                      type="button"
                      role="tab"
                      id={thumbTabId(panelId, image.imageId)}
                      aria-selected={selected}
                      aria-controls={panelId}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => onSelect(i)}
                      style={style}
                      className={cn(
                        "relative size-12 shrink-0 cursor-pointer overflow-hidden rounded-md border bg-muted outline-none transition-[opacity,box-shadow] focus-visible:ring-3 focus-visible:ring-ring/60",
                        selected
                          ? "border-signal ring-2 ring-signal ring-offset-2 ring-offset-background"
                          : "opacity-70 hover:opacity-100",
                        className,
                      )}
                      {...handlers}
                    />
                  }
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- the API serves stored sizes; see responsiveImage */}
                  <img
                    src={sizedImageUrl(image.url, 160)}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    className="size-full object-cover select-none"
                    style={cropStyle(image.crop)}
                  />
                  <span className="sr-only">
                    {image.isProfile ? `${label} (profile image)` : label}
                  </span>
                  {image.isProfile && (
                    <span
                      aria-hidden
                      className="absolute top-0.5 left-0.5 flex size-4 items-center justify-center rounded-full bg-background/85 text-signal"
                    >
                      <Star className="size-2.5 fill-current" />
                    </span>
                  )}
                </TooltipTrigger>
                <TooltipContent>{label}</TooltipContent>
              </Tooltip>
            )}
          </Wrapper>
        );
      })}
    </div>
  );
}
