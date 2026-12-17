"use client";

import type { WorldTemplateSummary } from "@loreum/types";

/** A card to choose: a template, or the blank world with no key. */
type TemplateOption = Pick<
  WorldTemplateSummary,
  "name" | "summary" | "customTypes"
> & { key: string | null };

/** The templates as radio cards, with a blank world first. */
export function TemplateChoice({
  templates,
  value,
  onChange,
}: {
  templates: WorldTemplateSummary[];
  value: string | null;
  onChange: (key: string | null) => void;
}) {
  const chosen = templates.find((t) => t.key === value);
  const options: TemplateOption[] = [
    {
      key: null,
      name: "Blank world",
      summary: "Start with the built-in types and add your own as you go.",
      customTypes: [],
    },
    ...templates,
  ];
  return (
    <fieldset>
      <legend className="sr-only">Start from</legend>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {options.map((option) => {
          const id = `template-${option.key ?? "blank"}`;
          return (
            <label
              key={id}
              htmlFor={id}
              className="flex cursor-pointer gap-3 rounded-xl border bg-card p-4 text-sm transition-colors hover:border-foreground/20 has-[:checked]:border-primary has-[:checked]:ring-1 has-[:checked]:ring-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
            >
              <input
                id={id}
                type="radio"
                name="template"
                className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                checked={option.key === value}
                onChange={() => onChange(option.key)}
                aria-labelledby={`${id}-name`}
                aria-describedby={`${id}-summary`}
              />
              <span className="min-w-0">
                <span id={`${id}-name`} className="font-medium">
                  {option.name}
                </span>
                <span
                  id={`${id}-summary`}
                  className="mt-1 block leading-relaxed text-muted-foreground"
                >
                  {option.summary}
                </span>
                {option.customTypes.length > 0 && (
                  <span className="mt-3 flex flex-wrap gap-1.5">
                    {option.customTypes.map((type) => (
                      <span
                        key={type.name}
                        className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground"
                      >
                        {type.name}
                      </span>
                    ))}
                  </span>
                )}
              </span>
            </label>
          );
        })}
      </div>
      {chosen?.attribution && (
        <p className="mt-3 max-w-[90ch] text-xs leading-relaxed text-muted-foreground">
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
