import { BadRequestException, ConflictException } from "@nestjs/common";
import { CALENDAR_LIMITS } from "@loreum/references";
import { z } from "zod";
import {
  TYPE_COLOR_MESSAGE,
  TYPE_COLOR_PATTERN,
} from "../../common/validation/type-color";
import { TimelineService } from "../../timeline/timeline.service";
import { ErasService } from "../../timeline/eras.service";
import { CreateTimelineEventDto } from "../../timeline/dto/create-timeline-event.dto";
import { UpdateTimelineEventDto } from "../../timeline/dto/update-timeline-event.dto";
import { CreateEraDto } from "../../timeline/dto/create-era.dto";
import { UpdateEraDto } from "../../timeline/dto/update-era.dto";
import { storedCalendar, ZERO_SIDES } from "../../timeline/era-calendar";
import { cutoffLabel } from "../../projects/story-cutoff";
import {
  ProjectsService,
  storedMapRange,
  timelineDateGuide,
} from "../../projects/projects.service";
import { McpAuthContext } from "../../oauth/oauth.types";
import { auditContextFromMcp } from "../../audit/audit.types";
import {
  ToolRegistrar,
  idArg,
  mcpViewer,
  slugArg,
  textResult,
  referenceSafeName,
  secretArg,
  sectionsArg,
  writtenDateArg,
} from "../tool-utils";
import { WorldAccessService } from "../../world-access/world-access.service";

const SIGNIFICANCE = ["minor", "moderate", "major", "critical"] as const;

function shapeEvent<
  T extends {
    entities?: {
      role: string | null;
      entity: { id: string; name: string; slug: string; type: string };
    }[];
  },
>(ev: T) {
  const { entities, ...rest } = ev;
  return {
    ...rest,
    entities: entities?.map((e) => ({ ...e.entity, role: e.role })) ?? [],
  };
}

const DATE_GUIDE_HINT =
  "Format depends on the world's calendar mode: see get_project → timeline.dateGuide.";
const DATE_DESCRIPTION = `When the event happens. ISO YYYY-MM-DD in standard-calendar worlds; a display label in custom-calendar worlds. ${DATE_GUIDE_HINT}`;

const eventFields = {
  description: z.string().optional(),
  date: z.string().max(100).optional().describe(DATE_DESCRIPTION),
  dateValue: z
    .number()
    .optional()
    .describe(
      `Numeric timeline position; custom-calendar worlds only, omit otherwise. ${DATE_GUIDE_HINT}`,
    ),
  endDate: z
    .string()
    .max(100)
    .optional()
    .describe("End of a spanning event, same format as date"),
  endDateValue: z
    .number()
    .optional()
    .describe("End of a spanning event, same rules as dateValue"),
  dateWritten: writtenDateArg("When the event happens"),
  endDateWritten: writtenDateArg("The end of a spanning event"),
  sortOrder: z
    .number()
    .int()
    .optional()
    .describe(
      "Orders events that start at the same place, and events without a date position; lower comes first. Events are otherwise listed by date.",
    ),
  significance: z.enum(SIGNIFICANCE).optional(),
  sections: sectionsArg("description"),
  secret: secretArg,
  eraSlug: z
    .string()
    .optional()
    .describe(
      "Slug of the era this event belongs to (see list_eras). When an event's dates or era change and the event falls outside its era, the era grows to contain it.",
    ),
  entitySlugs: z
    .array(z.string())
    .max(100)
    .optional()
    .describe("Entities involved in the event"),
  locationSlug: slugArg("location")
    .nullable()
    .optional()
    .describe(
      "Slug of the location entity where the event is set; null clears it. Maps place the event there, and the entities involved are at that location from the event's start. For a journey, where it arrives.",
    ),
  travelledFromSlug: slugArg("location")
    .nullable()
    .optional()
    .describe(
      "Makes the event a journey: slug of the location the entities involved leave from at its start. They arrive at locationSlug at its end, and maps move them along the way in between. A journey needs locationSlug and an end date; null makes it an ordinary event again. Its travelers (entitySlugs) can't be locations, and each must be at travelledFromSlug, or at no place yet, at its start: a write that adds a traveler or changes where or when it leaves is refused otherwise, naming who is where. To draw its way on a map, use set_routes in the maps tool with the event's id. An event for the arrival is an ordinary event: create it in the same create_events list with locationSlug set to the destination, the journey's end date as its date, and the travelers in entitySlugs.",
    ),
};

const TIMELINE_MODES = ["standard", "custom"] as const;

const CALENDAR_DESCRIPTION =
  "The calendar of a custom world, as a whole; read the current one from get_project → timeline.calendar and change that. null goes back to plain numbers. " +
  "{ version: 1, nextId, parts, leap, week, seasons, moons }. " +
  'parts is the year in order: { id, kind: "month" or "outside" (days outside any month, such as a festival), name, days, inWeek (false for outside days that no weekday falls on) }. ' +
  "leap: { partId, days, every, except, unless, from } adds days to a part every N years, except every M, unless every K; except and unless can be null. " +
  'week: null, or { days: [names], restarts: "never", "month", or "year", anchor: { date: "1182/m1/1", weekday: 0 } }, with an anchor only when it never restarts. ' +
  "seasons: { id, name, start: { partId, day } }. " +
  'moons: { id, name, color: "#c0c8d8", cycleDays, fullOn: "1182/m1/9" }. ' +
  'Ids are a letter and a number, "m" for months, "x" for outside days, "s" for seasons, and "o" for moons, all numbered by one counter: a new one takes nextId, which then goes up by one. Ids are never used again, because dates name months by them. ' +
  'A standard world counts as having January to December as "m1" to "m12" and nextId 13, so keep those ids to keep its dates.';

/** Puts the review of a refused calendar in the message, which is all a client gets. */
async function withReviewInMessage<T>(save: () => Promise<T>): Promise<T> {
  try {
    return await save();
  } catch (err) {
    if (err instanceof ConflictException) {
      const response = err.getResponse();
      if (typeof response === "object" && "review" in response) {
        throw new ConflictException(
          `${err.message} Review: ${JSON.stringify(response.review)}`,
        );
      }
    }
    throw err;
  }
}

export function registerTimelineTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  deps: {
    timeline: TimelineService;
    eras: ErasService;
    projects: ProjectsService;
    worldAccess: WorldAccessService;
  },
) {
  reg.tool(
    "get_timeline",
    {
      title: "Get timeline",
      description:
        "All timeline events in chronological order (by start; events that share a start by sortOrder; events without a date position last) with their dates, significance, era, involved entities, and statusChanges (the entity status changes that take effect at the event; see statuses in the entities tool's update). An entity's displayName is the other name that applies at the event's date (see names in the entities tool's update), when it is not the main name. Filter to one entity's events or by significance.",
      access: "read",
      input: z.object({
        entitySlug: slugArg("entity")
          .optional()
          .describe("Only events involving this entity"),
        significance: z.enum(SIGNIFICANCE).optional(),
      }),
    },
    async ({ entitySlug, significance }) => {
      const rows = await deps.timeline.findAllByProject(
        ctx.projectId,
        { entity: entitySlug, significance },
        await reg.visibility(),
      );
      return rows.map(shapeEvent);
    },
  );

  reg.tool(
    "get_timeline_event",
    {
      title: "Get timeline event",
      description:
        "One timeline event in full, including description, involved entities, each with the displayName that applies at the event's date when it is not the main name, and statusChanges, the entity status changes that take effect at the event.",
      access: "read",
      linkedFrom: "TimelineEvent",
      input: z.object({ eventId: idArg("timeline event") }),
    },
    async ({ eventId }) =>
      shapeEvent(
        await deps.timeline.findById(
          ctx.projectId,
          eventId,
          await reg.visibility(),
        ),
      ),
  );

  reg.tool(
    "get_timeline_event_deletion_impact",
    {
      title: "Check what deleting a timeline event would show players",
      description:
        "What players or the public wiki would start to see if a timeline event were deleted, each with seenBy: players, public, or both. A secret event hides the regions on maps whose borders change at it (mapRegions), relationships, other names, and statuses that start, end, or happen at it. An event after the world's story cutoff hides the loreArticles and scenes linked to it, and the plotPoints linked to it or to those scenes. Only what nothing else would hide is listed. Call this before deleting an event that is secret or after the cutoff, and tell the user what it lists.",
      access: "read",
      // It names hidden records, as its REST route ("read-all") does.
      roles: "authors",
      input: z.object({ eventId: idArg("timeline event") }),
    },
    async ({ eventId }) => deps.timeline.deletionImpact(ctx.projectId, eventId),
  );

  reg.tool(
    "list_eras",
    {
      title: "List eras",
      description:
        "Named periods of the world's history (e.g. 'Age of Kings') with their numeric start/end positions. An era with ongoing: true hasn't ended: its endDate is only as far as the story is shown to you.",
      access: "read",
      input: z.object({}),
    },
    async () =>
      deps.eras.findAllByProject(ctx.projectId, await reg.visibility()),
  );

  reg.operation(
    "create_timeline_event",
    {
      description: `Add an event to the world's history. get_timeline lists events by date, so sortOrder only orders events that share a start; it defaults to after every existing event. Link the entities involved with entitySlugs. ${DATE_GUIDE_HINT}`,
      references: "TimelineEvent",
      input: z.object({
        ...eventFields,
        name: referenceSafeName("name", 200),
        date: z
          .string()
          .min(1)
          .max(100)
          .optional()
          .describe(`${DATE_DESCRIPTION} Required without dateWritten.`),
      }),
    },
    async (input) => {
      const { event } = await deps.timeline.create(
        ctx.projectId,
        input as CreateTimelineEventDto,
        auditContextFromMcp(ctx),
      );
      return shapeEvent(event);
    },
  );

  reg.operation(
    "update_timeline_event",
    {
      description:
        "Partially update a timeline event. entitySlugs replaces the involved-entity set when provided.",
      references: "TimelineEvent",
      input: z.object({
        eventId: idArg("timeline event"),
        name: z.string().min(1).max(200).optional(),
        ...eventFields,
      }),
    },
    async ({ eventId, ...updates }) => {
      const { event } = await deps.timeline.update(
        ctx.projectId,
        eventId,
        updates as UpdateTimelineEventDto,
        auditContextFromMcp(ctx),
      );
      return shapeEvent(event);
    },
  );

  reg.operation(
    "delete_timeline_event",
    {
      description:
        "Delete a timeline event. Scenes and plot points linked to it are kept but unlinked from it, an entity's other name whose period starts or ends at it becomes open at that end, and entity status changes at it keep its date and are marked needsEvent until an update in the entities tool gives them a new event. The delete is recorded in the world's history, and undo_change restores the event with its links. Confirm with the user before deleting.",
      input: z.object({ eventId: idArg("timeline event") }),
    },
    async ({ eventId }) => {
      await deps.timeline.delete(
        ctx.projectId,
        eventId,
        auditContextFromMcp(ctx),
      );
      return textResult(`Deleted timeline event ${eventId}.`);
    },
  );

  reg.operation(
    "create_era",
    {
      description: `Define a named period of history spanning startDate..endDate. ${DATE_GUIDE_HINT}`,
      input: z.object({
        name: z.string().min(1).max(100),
        description: z.string().optional(),
        color: z
          .string()
          .regex(TYPE_COLOR_PATTERN, TYPE_COLOR_MESSAGE)
          .optional()
          .describe("Hex color for the timeline, e.g. #7c3aed"),
        startDate: z
          .number()
          .optional()
          .describe(
            "Where the era begins: a calendar year from -200000 to 200000 in standard-calendar worlds, a numeric position in custom-calendar worlds. Required without startWritten",
          ),
        endDate: z
          .number()
          .optional()
          .describe(
            "Where the era ends, same scale as startDate. Required without endWritten",
          ),
        startWritten: writtenDateArg("Where the era begins, at its first day,"),
        endWritten: writtenDateArg("Where the era ends, at its first day,"),
        sortOrder: z.number().int().optional(),
        secret: secretArg,
      }),
    },
    async (input) =>
      deps.eras.create(
        ctx.projectId,
        input as CreateEraDto,
        auditContextFromMcp(ctx),
      ),
  );

  reg.operation(
    "update_era",
    {
      description: `Partially update an era. Only the fields you pass change; renaming changes the era's slug (the response has the current one). An era can't end before it starts. Changing startDate or endDate does not move the era's events; use shift_eras to move an era together with its events. ${DATE_GUIDE_HINT}`,
      input: z.object({
        eraSlug: slugArg("era"),
        name: z.string().min(1).max(100).optional(),
        description: z.string().optional(),
        color: z
          .string()
          .regex(TYPE_COLOR_PATTERN, TYPE_COLOR_MESSAGE)
          .optional()
          .describe("Hex color for the timeline, e.g. #7c3aed"),
        startDate: z
          .number()
          .optional()
          .describe(
            "Where the era begins: a calendar year from -200000 to 200000 in standard-calendar worlds, a numeric position in custom-calendar worlds",
          ),
        endDate: z
          .number()
          .optional()
          .describe("Where the era ends, same scale as startDate"),
        startWritten: writtenDateArg("Where the era begins, at its first day,"),
        endWritten: writtenDateArg("Where the era ends, at its first day,"),
        sortOrder: z.number().int().optional(),
        secret: secretArg,
      }),
    },
    async ({ eraSlug, ...updates }) =>
      deps.eras.update(
        ctx.projectId,
        eraSlug,
        updates as UpdateEraDto,
        auditContextFromMcp(ctx),
      ),
  );

  reg.operation(
    "delete_era",
    {
      description:
        "Delete an era. Its events are kept with their dates and no longer belong to any era. The delete is recorded in the world's history, and undo_change restores the era and puts its events back in it. Confirm with the user before deleting.",
      input: z.object({ eraSlug: slugArg("era") }),
    },
    async ({ eraSlug }) => {
      await deps.eras.delete(ctx.projectId, eraSlug, auditContextFromMcp(ctx));
      return textResult(`Deleted era "${eraSlug}".`);
    },
  );

  reg.operation(
    "shift_era",
    {
      description: `Move an era and every event in it by the same amount, as one change that a single undo reverts. Standard-calendar worlds move by whole years, months, or days (event dates keep their day of the month, clamped to shorter months); custom-calendar worlds move by a number on their own scale, and those with months also by whole years, months, or days. Events whose dates are less exact than the unit keep them. ${DATE_GUIDE_HINT}`,
      input: z.object({
        eraSlug: slugArg("era"),
        amount: z
          .number()
          .describe(
            "How far to move; negative moves earlier. A whole number for year, month, and day.",
          ),
        unit: z
          .enum(["year", "month", "day", "value"])
          .describe(
            '"year", "month", or "day" in worlds with months; "value" in custom-calendar worlds, where 1 is a year when the world has months',
          ),
      }),
    },
    async ({ eraSlug, amount, unit }) => {
      const { era, events } = await deps.eras.shift(
        ctx.projectId,
        eraSlug,
        { amount, unit },
        auditContextFromMcp(ctx),
      );
      return { era, events };
    },
  );

  reg.operation(
    "update_timeline_config",
    {
      description:
        'Set the world\'s calendar. mode "standard" uses real-world dates, and start and end are the calendar years the timeline shows. mode "custom" uses a numeric scale of your own, start and end bound it, and labelPrefix and labelSuffix turn a number into a date label (prefix "Year " and suffix " AE" show 35000 as "Year 35000 AE"). Set beforeZeroPrefix or beforeZeroSuffix to label values below zero by their absolute value instead (suffix " ABY" with beforeZeroSuffix " BBY" shows -19 as "19 BBY" and 4 as "4 ABY"); while both are null, -19 shows as "-19 ABY". zeroSide says which side 0 is labeled on when before-zero labels are set: "after" (the default) shows "0 ABY", and "before" shows "0 BBY". Only the fields you pass change; null clears one. Changing the mode alone does not convert existing event dates. calendar gives a custom world months, weekdays, seasons, and moons; existing dates keep what was written, and their positions follow. If that would shorten dates or change what readers see, nothing is saved and the error holds a review: show it to the user, and only when they agree send the same call again with acceptedPreview set to the review\'s digest. Returns the settings and the new dateGuide that get_project reports.',
      input: z.object({
        mode: z.enum(TIMELINE_MODES).optional(),
        start: z
          .number()
          .nullable()
          .optional()
          .describe("Where the timeline begins; must be less than end"),
        end: z
          .number()
          .nullable()
          .optional()
          .describe("Where the timeline ends, same scale as start"),
        labelPrefix: z
          .string()
          .max(50)
          .nullable()
          .optional()
          .describe('Text before the number in custom mode, e.g. "Year "'),
        labelSuffix: z
          .string()
          .max(50)
          .nullable()
          .optional()
          .describe('Text after the number in custom mode, e.g. " AE"'),
        beforeZeroPrefix: z
          .string()
          .max(50)
          .nullable()
          .optional()
          .describe("Text before the number for values below zero"),
        beforeZeroSuffix: z
          .string()
          .max(50)
          .nullable()
          .optional()
          .describe('Text after the number for values below zero, e.g. " BBY"'),
        zeroSide: z
          .enum(ZERO_SIDES)
          .optional()
          .describe(
            'Which side of zero 0 is labeled on: "after" ("0 ABY") or "before" ("0 BBY")',
          ),
        publicUntil: z
          .object({
            date: z.string().nullable().optional(),
            dateValue: z.number().nullable().optional(),
            dateWritten: writtenDateArg("The last day shown"),
          })
          .nullable()
          .optional()
          .describe(
            "The date up to which the public wiki shows the story. The wiki leaves out what is placed after it: timeline events and eras, status changes and other names that start later, relationships that start later, entities whose life starts later, and lore, scenes, and plot points tied to a hidden event, era, or scene. Records without a date are unaffected. date (ISO) in standard-calendar worlds, dateValue in custom ones; null shows everything. The workspace and MCP always see everything.",
          ),
        calendar: z
          .looseObject({})
          .nullable()
          .optional()
          .describe(CALENDAR_DESCRIPTION),
        calendarVersion: z
          .string()
          .max(100)
          .optional()
          .describe(
            "The calendarVersion that get_project reported with the calendar you changed. Needed to replace or remove a calendar. If someone else changed it since, nothing is saved: read it again and make the change to the new one",
          ),
        dateChanges: z
          .array(z.object({ from: z.string(), to: z.string().nullable() }))
          .max(CALENDAR_LIMITS.parts)
          .optional()
          .describe(
            "For months that calendar removes: from is the removed month's id, and to the id of the month its dates move to. A month left out, or with to null, leaves its dates with only their year.",
          ),
        acceptedPreview: z
          .string()
          .max(100)
          .optional()
          .describe(
            "The digest of the review the user agreed to. Never send it before they saw the review",
          ),
        mapRange: z
          .object({ start: z.number(), end: z.number() })
          .nullable()
          .optional()
          .describe(
            "The range the relationship map's time slider opens at, in timeline positions (era years in standard calendars, values in custom ones), so outlying events don't squash it; null opens it at the whole timeline. Readers can still show everything.",
          ),
      }),
      setsCalendar: ({ mode, calendar }) =>
        mode !== undefined || calendar !== undefined,
    },
    async ({
      mode,
      start,
      end,
      labelPrefix,
      labelSuffix,
      beforeZeroPrefix,
      beforeZeroSuffix,
      zeroSide,
      publicUntil,
      calendar,
      calendarVersion,
      dateChanges,
      acceptedPreview,
      mapRange,
    }) => {
      const viewer = await mcpViewer(deps.worldAccess, ctx, "author");
      const current = viewer.project;
      const nextStart = start === undefined ? current.timelineStart : start;
      const nextEnd = end === undefined ? current.timelineEnd : end;
      if (nextStart != null && nextEnd != null && nextStart >= nextEnd) {
        throw new BadRequestException(
          `The timeline start (${nextStart}) must be less than its end (${nextEnd}).`,
        );
      }
      const saved = await withReviewInMessage(() =>
        deps.projects.saveTimelineConfig(
          viewer,
          {
            timelineMode: mode,
            timelineStart: start,
            timelineEnd: end,
            timelineLabelPrefix: labelPrefix,
            timelineLabelSuffix: labelSuffix,
            timelineBeforeZeroPrefix: beforeZeroPrefix,
            timelineBeforeZeroSuffix: beforeZeroSuffix,
            timelineZeroSide: zeroSide,
            publicUntil,
            timelineCalendar: calendar,
            calendarVersion,
            dateChanges,
            acceptedPreview,
            mapRange,
          },
          auditContextFromMcp(ctx),
        ),
      );
      return {
        mode: saved.timelineMode,
        start: saved.timelineStart,
        end: saved.timelineEnd,
        labelPrefix: saved.timelineLabelPrefix,
        labelSuffix: saved.timelineLabelSuffix,
        beforeZeroPrefix: saved.timelineBeforeZeroPrefix,
        beforeZeroSuffix: saved.timelineBeforeZeroSuffix,
        zeroSide: saved.timelineZeroSide,
        publicUntil: cutoffLabel(saved),
        calendar: storedCalendar(saved.timelineCalendar),
        calendarVersion: saved.calendarVersion,
        mapRange: storedMapRange(saved),
        dateGuide: timelineDateGuide(saved),
      };
    },
  );
}
