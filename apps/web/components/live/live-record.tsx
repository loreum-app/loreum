"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  COLLAB_MODELS,
  type CollabModel,
  type CollabPerson,
} from "@loreum/types";
import { PeopleHere } from "@/components/co-editing/people-here";
import { useAuth } from "@/lib/auth-context";
import {
  LiveParts,
  useLiveUpdates,
  useRecordPresence,
  useTellEditing,
  type LivePage,
} from "@/lib/live/live-page";
import { cn } from "@/lib/utils";

/** Where the workspace's header shows who else is on the page. */
const HeaderSlotContext = createContext<HTMLElement | null>(null);

/**
 * Gives the page a place in the workspace's header. The header keeps its
 * height, so nothing on the page moves when someone comes or leaves.
 */
export function HeaderSlotProvider({
  children,
}: {
  /** Receives the slot to put in the header. */
  children: (slot: React.ReactNode) => React.ReactNode;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <HeaderSlotContext.Provider value={slot}>
      {children(<div ref={setSlot} className="ml-auto shrink-0" />)}
    </HeaderSlotContext.Provider>
  );
}

/**
 * Shows who else has a record's page open in the workspace's header, and says
 * here when the record was deleted.
 */
export function LiveRecordStatus({
  live,
  className,
}: {
  live: Pick<LivePage, "people" | "deleted">;
  className?: string;
}) {
  const slot = useContext(HeaderSlotContext);
  return (
    <>
      {slot &&
        live.people.length > 0 &&
        createPortal(<OthersHere people={live.people} compact />, slot)}
      {live.deleted && (
        <p
          role="alert"
          className={cn(
            "rounded-lg border border-signal/60 bg-signal/10 p-3 text-sm",
            className,
          )}
        >
          Someone deleted this while you had it open. You see its last version,
          and it can&apos;t be saved any more. An author can restore it from the
          world&apos;s history.
        </p>
      )}
    </>
  );
}

/** The page of one record, with its status and its forms. */
export function LiveRecordPage({
  live,
  model,
  id,
  children,
}: {
  live: LivePage;
  model: CollabModel;
  id: string;
  children: React.ReactNode;
}) {
  return (
    <LiveParts
      live={live.live}
      model={model}
      id={id}
      beginEditing={live.beginEditing}
    >
      <LiveRecordStatus live={live} className="mb-6" />
      {children}
    </LiveParts>
  );
}

const hasRoom = (model: string): model is CollabModel =>
  (COLLAB_MODELS as readonly string[]).includes(model);

/**
 * A dialog that edits one record while it is mounted, unless it `opensToRead`.
 * The others with the record open see that; `children` gets who they are, for
 * the dialog's title row. An era, chapter, or plot point has no room of its
 * own, so nobody shows.
 */
export function LiveRecordForm({
  model,
  id,
  opensToRead = false,
  children,
}: {
  /** What the record's history calls it. */
  model: string;
  id: string;
  /** The form inside says when it is open (see useSectionEdit). */
  opensToRead?: boolean;
  children: (others: React.ReactNode) => React.ReactNode;
}) {
  const live = useLiveUpdates();
  const { people, beginEditing } = useRecordPresence(
    hasRoom(model) ? { model, id } : null,
  );
  useEffect(() => {
    if (!opensToRead) return beginEditing();
  }, [opensToRead, beginEditing]);
  // On the page of the work or plotline that a roomless record is part of.
  useTellEditing(!hasRoom(model));
  return (
    <LiveParts live={live} model={model} id={id} beginEditing={beginEditing}>
      {children(<OthersHere people={people} compact />)}
    </LiveParts>
  );
}

function OthersHere({
  people,
  compact,
}: {
  people: CollabPerson[];
  compact?: boolean;
}) {
  return people.length > 0 ? (
    <Others people={people} compact={compact} />
  ) : null;
}

function Others({
  people,
  compact,
}: {
  people: CollabPerson[];
  compact?: boolean;
}) {
  const userId = useAuth().user?.id;
  if (!userId) return null;
  return <PeopleHere people={people} ownUserId={userId} compact={compact} />;
}
