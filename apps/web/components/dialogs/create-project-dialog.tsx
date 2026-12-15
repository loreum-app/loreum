"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";
import type {
  Entity,
  Project,
  TemplateFirstEntity,
  WorldTemplateSummary,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { Textarea } from "@loreum/ui/textarea";
import type { ProjectTheme, ProjectVisibility } from "@loreum/types";
import {
  VISIBILITY_OPTIONS,
  VisibilitySelect,
} from "@/components/visibility-select";
import { ThemePicker } from "@/components/theme-picker";
import { rememberProjectThemes } from "@/lib/themes/runtime";

interface CreateProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (project: Project) => void;
  /** Templates to offer; without any, the dialog creates a blank world. */
  templates?: WorldTemplateSummary[];
}

/** The names typed for a first-entity prompt: one per line, without repeats. */
function namesIn(text: string): string[] {
  return [
    ...new Set(
      text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
}

/**
 * Creates a world, blank or from a template. With a template that suggests
 * first entities, a second step asks for them; they are created one by one
 * after the world, and any that fail are listed while the world stays.
 */
export function CreateProjectDialog({
  open,
  onOpenChange,
  onCreated,
  templates = [],
}: CreateProjectDialogProps) {
  const [templateKey, setTemplateKey] = useState<string | null>(null);
  const [step, setStep] = useState<"details" | "first-entities">("details");
  const [firstNames, setFirstNames] = useState<string[]>([]);
  // A world that was created while some first entities could not be.
  const [createdWithProblems, setCreatedWithProblems] =
    useState<Project | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<ProjectVisibility>("PRIVATE");
  const [theme, setTheme] = useState<ProjectTheme>("loreum");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const template = templates.find((t) => t.key === templateKey) ?? null;
  const firstEntities: TemplateFirstEntity[] = template?.firstEntities ?? [];

  const reset = () => {
    setTemplateKey(null);
    setStep("details");
    setFirstNames([]);
    setCreatedWithProblems(null);
    setName("");
    setDescription("");
    setVisibility("PRIVATE");
    setTheme("loreum");
    setError(null);
  };
  const dirty =
    templateKey !== null ||
    firstNames.some((text) => text.trim() !== "") ||
    name !== "" ||
    description !== "" ||
    visibility !== "PRIVATE" ||
    theme !== "loreum";
  const guardedOpenChange = useDialogCloseGuard(
    open,
    dirty,
    onOpenChange,
    reset,
  );

  const finish = (project: Project) => {
    reset();
    onCreated(project);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (step === "details" && firstEntities.length > 0) {
      setStep("first-entities");
      return;
    }

    setSubmitting(true);
    setError(null);

    let project: Project;
    try {
      project = await api<Project>(
        template ? `/templates/${template.key}/worlds` : "/projects",
        {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(),
            description: description.trim() || undefined,
            visibility,
            theme,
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
      for (const entityName of namesIn(firstNames[index] ?? "")) {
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
    setSubmitting(false);
    if (problems.length > 0) {
      setCreatedWithProblems(project);
      setError(
        `Your world was created, but some entries weren't added. ${problems.join("; ")}`,
      );
      return;
    }
    finish(project);
  };

  return (
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      {/* Wide enough for the theme picker's two columns of previews. The
          fields scroll between a fixed header and footer, so the action
          buttons stay visible on short screens. */}
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-xl">
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-col">
          <DialogHeader>
            <DialogTitle>New world</DialogTitle>
            <DialogDescription>
              {step === "details"
                ? "Create a new world"
                : `Add the first entries to ${name.trim()}. You can skip this and add them later.`}
            </DialogDescription>
          </DialogHeader>

          <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4 pb-4">
            {step === "first-entities" ? (
              <div className="mt-4 space-y-4">
                {firstEntities.map((first, index) => (
                  <div key={`${first.type}-${index}`} className="space-y-2">
                    <Label htmlFor={`first-entities-${index}`}>
                      {first.prompt}
                    </Label>
                    <Textarea
                      id={`first-entities-${index}`}
                      value={firstNames[index] ?? ""}
                      onChange={(e) =>
                        setFirstNames((prev) => {
                          const next = [...prev];
                          next[index] = e.target.value;
                          return next;
                        })
                      }
                      placeholder={first.placeholder}
                      rows={3}
                      disabled={createdWithProblems !== null}
                    />
                  </div>
                ))}
                {error && <p className="text-sm text-destructive">{error}</p>}
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                {templates.length > 0 && (
                  <TemplateChoice
                    templates={templates}
                    value={templateKey}
                    onChange={setTemplateKey}
                  />
                )}
                <div className="space-y-2">
                  <Label htmlFor="name">Name</Label>
                  <Input
                    id="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="My World"
                    autoFocus
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="description">Description</Label>
                  <Textarea
                    id="description"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="A brief description of your world..."
                    rows={3}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="visibility">Visibility</Label>
                  <VisibilitySelect
                    id="visibility"
                    value={visibility}
                    onChange={setVisibility}
                    className="w-full"
                  />
                  <p className="text-xs text-muted-foreground">
                    {
                      VISIBILITY_OPTIONS.find((o) => o.value === visibility)
                        ?.description
                    }
                    .
                  </p>
                </div>
                <div className="space-y-2">
                  <Label id="create-project-theme-label">Theme</Label>
                  <ThemePicker
                    aria-labelledby="create-project-theme-label"
                    value={theme}
                    onChange={setTheme}
                  />
                  <p className="text-xs text-muted-foreground">
                    You can change the visibility and theme later in settings.
                  </p>
                </div>
                {error && <p className="text-sm text-destructive">{error}</p>}
              </div>
            )}
          </div>

          <DialogFooter>
            {createdWithProblems ? (
              <Button type="button" onClick={() => finish(createdWithProblems)}>
                Open world
              </Button>
            ) : (
              <>
                {step === "first-entities" && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={submitting}
                    onClick={() => {
                      setError(null);
                      setStep("details");
                    }}
                  >
                    Back
                  </Button>
                )}
                <Button type="submit" disabled={submitting || !name.trim()}>
                  {submitting
                    ? "Creating..."
                    : step === "details" && firstEntities.length > 0
                      ? "Next"
                      : "Create"}
                </Button>
              </>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The templates as radio choices, with a blank world first. */
function TemplateChoice({
  templates,
  value,
  onChange,
}: {
  templates: WorldTemplateSummary[];
  value: string | null;
  onChange: (key: string | null) => void;
}) {
  const chosen = templates.find((t) => t.key === value);
  const options = [
    {
      key: null,
      name: "Blank world",
      summary: "Start with the built-in types and add your own as you go.",
    },
    ...templates,
  ];
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-medium">Start from</legend>
      <div className="grid gap-2">
        {options.map((option) => {
          const id = `template-${option.key ?? "blank"}`;
          return (
            <label
              key={id}
              htmlFor={id}
              className="flex cursor-pointer gap-3 rounded-lg border p-3 text-sm has-[:checked]:border-primary"
            >
              <input
                id={id}
                type="radio"
                name="template"
                className="mt-0.5 h-4 w-4 accent-primary"
                checked={option.key === value}
                onChange={() => onChange(option.key)}
                aria-labelledby={`${id}-name`}
                aria-describedby={`${id}-summary`}
              />
              <span>
                <span id={`${id}-name`} className="font-medium">
                  {option.name}
                </span>
                <span
                  id={`${id}-summary`}
                  className="block text-xs text-muted-foreground"
                >
                  {option.summary}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      {chosen?.attribution && (
        <p className="text-xs text-muted-foreground">
          <AttributionText text={chosen.attribution} />
        </p>
      )}
    </fieldset>
  );
}

/**
 * A licence attribution with each URL shown as a short link ("dndbeyond.com/srd")
 * so it takes little room. The wording is kept as the template gives it,
 * because a licence can ask for an exact statement.
 */
function AttributionText({ text }: { text: string }) {
  return text
    .split(/(https?:\/\/[^\s]+?)(?=[.,;)]?(?:\s|$))/)
    .map((part, index) =>
      /^https?:\/\//.test(part) ? (
        <a
          key={index}
          href={part}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-foreground"
        >
          {shortUrl(part)}
        </a>
      ) : (
        part
      ),
    );
}

/** "https://www.dndbeyond.com/srd" as "dndbeyond.com/srd". */
function shortUrl(url: string): string {
  const { hostname, pathname } = new URL(url);
  const host = hostname.replace(/^www\./, "");
  return pathname === "/" ? host : `${host}${pathname.replace(/\/$/, "")}`;
}
