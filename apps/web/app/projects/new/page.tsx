"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import type {
  BillingSummary,
  Entity,
  Project,
  ProjectTheme,
  ProjectVisibility,
  WorldKind,
  WorldTemplateSummary,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { Textarea } from "@loreum/ui/textarea";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { PageContainer } from "@/components/page-container";
import { SessionLoading } from "@/components/session-loading";
import {
  clearDraft,
  restoreDraft,
  sameValues,
  useRestoredDraft,
  useStoredDraft,
} from "@/lib/drafts";
import { newWorldPath, signUpPath } from "@/lib/return-to";
import { useImportsAvailable } from "@/lib/use-imports-available";
import { rememberProjectThemes } from "@/lib/themes/runtime";
import {
  VISIBILITY_OPTIONS,
  VisibilitySelect,
} from "@/components/visibility-select";
import { ThemePicker } from "@/components/theme-picker";
import {
  allNames,
  EMPTY_NAME_LIST,
  NameListInput,
  type NameList,
} from "@/components/name-list-input";
import { RestoredDraftNote } from "@/components/restored-draft-note";
import { TemplateChoice } from "@/components/new-world/template-choice";
import { WorldKindChoice } from "@/components/new-world/world-kind-choice";
import { atWorldLimit, PlanStep } from "@/components/new-world/plan-step";

/** The form's values, kept as a draft so they survive a checkout. */
interface NewWorldValues {
  templateKey: string | null;
  name: string;
  description: string;
  visibility: ProjectVisibility;
  theme: ProjectTheme;
  /** The world's type; a template selects its own. */
  kind: WorldKind;
  /** Names for each of the chosen template's first entities, in order. */
  firstNames: NameList[];
}

const EMPTY_FORM: NewWorldValues = {
  templateKey: null,
  name: "",
  description: "",
  visibility: "PRIVATE",
  theme: "loreum",
  kind: "STORY",
  firstNames: [],
};

const DRAFT_KEY = "new-world";

/** How often, and how many times, to look for a finished checkout's plan. */
const CHECKOUT_POLL_MS = 2_000;
const CHECKOUT_POLL_TRIES = 10;

const sectionHeading = "eyebrow text-muted-foreground";
const sectionNumber = "mr-3 text-signal-text";

/**
 * Creates a world, blank or from a template (?template=<key> chooses one).
 * A signed-out visitor signs up first and returns here. The plan section
 * offers Pro, and when the account's plan has no room for another world,
 * creating waits for the upgrade; Stripe returns here with checkout=success.
 * With a template that suggests first entities, their names are asked for on
 * the page and created one by one after the world; any that fail are listed
 * while the world stays.
 */
export default function NewWorldPage() {
  return (
    <Suspense fallback={<Loading />}>
      <NewWorld />
    </Suspense>
  );
}

function Loading() {
  return (
    <div className="flex items-center justify-center py-24">
      <p className="text-muted-foreground">Loading...</p>
    </div>
  );
}

function NewWorld() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedTemplate = searchParams.get("template");
  const checkoutDone = searchParams.get("checkout") === "success";

  const [templates, setTemplates] = useState<WorldTemplateSummary[] | null>(
    null,
  );
  const [billing, setBilling] = useState<BillingSummary | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.replace(signUpPath(newWorldPath(requestedTemplate)));
      return;
    }
    Promise.all([
      // Without templates the page still creates blank worlds.
      api<WorldTemplateSummary[]>("/templates").catch(
        () => [] as WorldTemplateSummary[],
      ),
      // Without the summary the plan section is left out, and the API
      // still refuses a world past the plan's limit with its own message.
      api<BillingSummary>("/billing/me").catch(() => null),
    ])
      .then(([templateList, summary]) => {
        setTemplates(templateList);
        setBilling(summary);
      })
      .finally(() => setLoaded(true));
  }, [user, authLoading, router, requestedTemplate]);

  if (authLoading || !user || !loaded || templates === null)
    return (
      <SessionLoading>
        <Loading />
      </SessionLoading>
    );
  return (
    <NewWorldForm
      templates={templates}
      billing={billing}
      onBillingChange={setBilling}
      requestedTemplate={
        templates.some((t) => t.key === requestedTemplate)
          ? requestedTemplate
          : null
      }
      checkoutDone={checkoutDone}
    />
  );
}

function NewWorldForm({
  templates,
  billing,
  onBillingChange,
  requestedTemplate,
  checkoutDone,
}: {
  templates: WorldTemplateSummary[];
  billing: BillingSummary | null;
  onBillingChange: (billing: BillingSummary) => void;
  requestedTemplate: string | null;
  checkoutDone: boolean;
}) {
  const router = useRouter();
  // The values the page opened with: a template from the address counts as
  // chosen, not as a change.
  const [baseline] = useState<NewWorldValues>(() => ({
    ...EMPTY_FORM,
    templateKey: requestedTemplate,
    kind: kindOf(templates, requestedTemplate),
  }));
  const [restored] = useState(() => {
    const draft = restoreDraft(DRAFT_KEY, baseline);
    if (!draft) return undefined;
    // The address wins over the draft's template, and a template that no
    // longer exists falls back to a blank world.
    const templateKey =
      requestedTemplate ??
      (templates.some((t) => t.key === draft.templateKey)
        ? draft.templateKey
        : null);
    return templateKey === draft.templateKey
      ? draft
      : {
          ...draft,
          templateKey,
          kind: kindOf(templates, templateKey),
          firstNames: [],
        };
  });
  const [form, setForm] = useState<NewWorldValues>(restored ?? baseline);
  const dirty = !sameValues(form, baseline);
  useStoredDraft(DRAFT_KEY, form, dirty);
  const [showRestored] = useRestoredDraft(dirty, restored !== undefined);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A world that was created while some first entities could not be.
  const [createdWithProblems, setCreatedWithProblems] =
    useState<Project | null>(null);

  const template = templates.find((t) => t.key === form.templateKey) ?? null;
  const firstEntities = template?.firstEntities ?? [];
  const full = billing?.billingEnabled === true && atWorldLimit(billing);
  const confirming = useCheckoutConfirmation(
    checkoutDone && full,
    onBillingChange,
  );
  const returnTo = newWorldPath(form.templateKey);

  const change = (patch: Partial<NewWorldValues>) =>
    setForm((current) => ({ ...current, ...patch }));

  const open = (project: Project) => {
    clearDraft(DRAFT_KEY);
    router.push(`/projects/${project.slug}`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = form.name.trim();
    if (!name || full) return;
    setSubmitting(true);
    setError(null);

    let project: Project;
    try {
      project = await api<Project>(
        template ? `/templates/${template.key}/worlds` : "/projects",
        {
          method: "POST",
          body: JSON.stringify({
            name,
            description: form.description.trim() || undefined,
            visibility: form.visibility,
            theme: form.theme,
            kind: form.kind,
          }),
        },
      );
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't create the world.",
      );
      setSubmitting(false);
      return;
    }
    // The new world's workspace opens in its theme before the project loads.
    rememberProjectThemes([{ slug: project.slug, theme: project.theme }]);

    const problems: string[] = [];
    for (const [index, first] of firstEntities.entries()) {
      for (const entityName of allNames(
        form.firstNames[index] ?? EMPTY_NAME_LIST,
      )) {
        try {
          await api<Entity>(`/projects/${project.slug}/entities`, {
            method: "POST",
            body: JSON.stringify({
              type: first.type,
              name: entityName,
              kind: first.kind,
            }),
          });
        } catch (err) {
          problems.push(
            `${entityName}: ${err instanceof ApiError ? err.message : "couldn't be created"}`,
          );
        }
      }
    }
    if (problems.length > 0) {
      clearDraft(DRAFT_KEY);
      setSubmitting(false);
      setCreatedWithProblems(project);
      setError(
        `Your world was created, but some entries weren't added. ${problems.join("; ")}`,
      );
      return;
    }
    open(project);
  };

  const canImport = useImportsAvailable();
  const locked = submitting || createdWithProblems !== null;
  let section = 0;
  const nextSection = () => String(++section).padStart(2, "0");

  return (
    <PageContainer>
      <Link
        href="/projects"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Worlds
      </Link>
      <h1 className="mt-4">New world</h1>
      <p className="text-sm text-muted-foreground">
        Start from a template or a blank world, then give it a name.
        {canImport && (
          <>
            {" "}
            To start from a spreadsheet, Markdown notes, or a World Anvil
            export,{" "}
            <Link
              href="/import"
              className="underline underline-offset-4 hover:text-foreground"
            >
              import your files
            </Link>
            .
          </>
        )}
      </p>
      {showRestored && <RestoredDraftNote className="mt-2" />}

      <form onSubmit={handleSubmit} className="mt-10 space-y-12">
        <section aria-labelledby="start-from" className="space-y-4">
          <h2 id="start-from" className={sectionHeading}>
            <span className={sectionNumber}>{nextSection()}</span>Start from
          </h2>
          <TemplateChoice
            templates={templates}
            value={form.templateKey}
            onChange={(templateKey) =>
              change({
                templateKey,
                kind: kindOf(templates, templateKey),
                firstNames: [],
              })
            }
          />
        </section>

        <section aria-labelledby="details" className="space-y-4">
          <h2 id="details" className={sectionHeading}>
            <span className={sectionNumber}>{nextSection()}</span>Details
          </h2>
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="name">Name</Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={(e) => change({ name: e.target.value })}
                  placeholder="My World"
                  disabled={locked}
                  autoFocus
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="description">Description</Label>
                <Textarea
                  id="description"
                  value={form.description}
                  onChange={(e) => change({ description: e.target.value })}
                  placeholder="A brief description of your world..."
                  rows={4}
                  disabled={locked}
                />
              </div>
              <WorldKindChoice
                value={form.kind}
                onChange={(kind) => change({ kind })}
                disabled={locked}
              />
              <div className="space-y-2">
                <Label htmlFor="visibility">Visibility</Label>
                <VisibilitySelect
                  id="visibility"
                  value={form.visibility}
                  onChange={(visibility) => change({ visibility })}
                  className="w-full"
                />
                <p className="text-xs text-muted-foreground">
                  {
                    VISIBILITY_OPTIONS.find((o) => o.value === form.visibility)
                      ?.description
                  }
                  .
                </p>
              </div>
            </div>
            <div className="space-y-2">
              <Label id="new-world-theme-label">Theme</Label>
              <ThemePicker
                aria-labelledby="new-world-theme-label"
                value={form.theme}
                onChange={(theme) => change({ theme })}
              />
              <p className="text-xs text-muted-foreground">
                You can change the visibility and theme later in settings.
              </p>
            </div>
          </div>
        </section>

        {firstEntities.length > 0 && (
          <section aria-labelledby="first-entries" className="space-y-4">
            <h2 id="first-entries" className={sectionHeading}>
              <span className={sectionNumber}>{nextSection()}</span>First
              entries
            </h2>
            <p className="text-sm text-muted-foreground">
              Add the first entries to your world now, or skip this and add them
              later.
            </p>
            <div className="grid gap-4 lg:grid-cols-2">
              {firstEntities.map((first, index) => (
                <div key={`${first.type}-${index}`} className="space-y-2">
                  <Label htmlFor={`first-entities-${index}`}>
                    {first.prompt}
                  </Label>
                  <NameListInput
                    id={`first-entities-${index}`}
                    value={form.firstNames[index] ?? EMPTY_NAME_LIST}
                    onChange={(list) =>
                      setForm((current) => {
                        const firstNames = [...current.firstNames];
                        firstNames[index] = list;
                        return { ...current, firstNames };
                      })
                    }
                    placeholder={first.placeholder}
                    disabled={locked}
                  />
                </div>
              ))}
            </div>
          </section>
        )}

        {billing && (
          <section aria-labelledby="plan" className="space-y-4">
            <h2 id="plan" className={sectionHeading}>
              <span className={sectionNumber}>{nextSection()}</span>Plan
            </h2>
            <PlanStep
              billing={billing}
              returnTo={returnTo}
              confirming={confirming}
            />
          </section>
        )}

        <div className="flex flex-col gap-3 border-t pt-6 sm:flex-row sm:items-center sm:justify-end">
          {error && (
            <p role="alert" className="text-sm text-destructive sm:mr-auto">
              {error}
            </p>
          )}
          {full && !error && (
            <p className="text-sm text-muted-foreground sm:mr-auto">
              Choose Pro above to create this world.
            </p>
          )}
          {createdWithProblems ? (
            <Button type="button" onClick={() => open(createdWithProblems)}>
              Open world
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => {
                  clearDraft(DRAFT_KEY);
                  router.push("/projects");
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={submitting || full || !form.name.trim()}
              >
                {submitting ? "Creating..." : "Create world"}
              </Button>
            </>
          )}
        </div>
      </form>
    </PageContainer>
  );
}

/** The kind a template selects, or STORY for a blank world. */
function kindOf(
  templates: WorldTemplateSummary[],
  templateKey: string | null,
): WorldKind {
  return templates.find((t) => t.key === templateKey)?.worldKind ?? "STORY";
}

/**
 * After Stripe returns from a finished checkout, the webhook that records
 * the plan can arrive a moment later. While `waiting` is true, reads the
 * billing summary again every CHECKOUT_POLL_MS, at most CHECKOUT_POLL_TRIES
 * times, and hands each to `onBillingChange`; the caller stops the wait when
 * the summary shows room. Returns "waiting" during the wait and "slow" once
 * the tries run out.
 */
function useCheckoutConfirmation(
  waiting: boolean,
  onBillingChange: (billing: BillingSummary) => void,
): "waiting" | "slow" | null {
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!waiting || tries >= CHECKOUT_POLL_TRIES) return;
    const timer = window.setTimeout(() => {
      api<BillingSummary>("/billing/me")
        .then(onBillingChange)
        // A failed read counts as a try; the next one may succeed.
        .catch(() => {})
        .finally(() => setTries((n) => n + 1));
    }, CHECKOUT_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [waiting, tries, onBillingChange]);
  if (!waiting) return null;
  return tries >= CHECKOUT_POLL_TRIES ? "slow" : "waiting";
}
