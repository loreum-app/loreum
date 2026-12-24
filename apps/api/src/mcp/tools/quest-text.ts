import { factPhrase } from "@loreum/references";
import type {
  Conversation,
  ConversationLine,
  PlayerQuest,
  Quest,
  StoryCondition,
  StoryOutcome,
} from "@loreum/types";

/** What follows a line or option, such as " (only if: Has the lamp)". */
function conditions(part: {
  conditions?: StoryCondition[];
  outcomes: StoryOutcome[];
}): string {
  const notes = [
    ...(part.conditions?.length
      ? [`only if: ${part.conditions.map(factPhrase).join(", ")}`]
      : []),
    ...(part.outcomes.length
      ? [`then: ${part.outcomes.map(factPhrase).join(", ")}`]
      : []),
  ];
  return notes.length ? ` (${notes.join("; ")})` : "";
}

function section(title: string, body: string | null): string {
  return body?.trim() ? `\n\n## ${title}\n\n${body.trim()}` : "";
}

function flowchartText({ nodes, paths }: Quest): string {
  const titles = new Map(nodes.map((node) => [node.id, node.title]));
  return nodes
    .map((node) => {
      const linked = [
        ...(node.location ? [`Location: ${node.location.name}`] : []),
        ...(node.characters.length
          ? [`Characters: ${node.characters.map((c) => c.name).join(", ")}`]
          : []),
        ...(node.timelineEvent ? [`Event: ${node.timelineEvent.name}`] : []),
      ];
      const leaving = paths
        .filter((path) => path.fromNodeId === node.id)
        .map((path) => {
          const to = path.toNodeId ? titles.get(path.toNodeId) : "nowhere yet";
          const label = path.label ? `${path.label}: ` : "";
          return `- ${label}leads to ${to}${conditions(path)}`;
        });
      return [
        `### ${node.title || "Untitled"} (${node.kind.toLowerCase()})${conditions(node)}`,
        ...(node.description ? [node.description] : []),
        ...(linked.length ? [linked.join("\n")] : []),
        ...(leaving.length ? [leaving.join("\n")] : []),
      ].join("\n\n");
    })
    .join("\n\n");
}

/** A quest as one document; what the reader may not see is not in `quest`. */
export function questText(quest: Quest | PlayerQuest): string {
  const full = "nodes" in quest ? quest : null;
  const facts = [
    `Status: ${quest.status}`,
    ...(quest.giver ? [`Quest giver: ${quest.giver.name}`] : []),
    ...(quest.reward ? [`Reward: ${quest.reward}`] : []),
    ...(full?.location ? [`Location: ${full.location.name}`] : []),
    ...(full?.recommendedLevel
      ? [`Recommended level: ${full.recommendedLevel}`]
      : []),
    ...(full
      ? [`Shown to players: ${full.shownToPlayers ? "yes" : "no"}`]
      : []),
  ];
  return (
    `# ${quest.name}\n\n${facts.join("\n")}` +
    section("Summary", quest.summary) +
    (full
      ? section("Notes", full.notes) + section("Flowchart", flowchartText(full))
      : "")
  );
}

function lineText(line: ConversationLine, all: ConversationLine[]): string {
  const how = line.direction ? ` [${line.direction}]` : "";
  switch (line.kind) {
    case "LINE":
      return `${line.speaker?.name ?? "Narrator"}${how}: ${line.text}`;
    case "REPLY":
      return `Reply${how}: ${line.text}`;
    case "ENDING":
      return `Ending: ${line.text}`;
    case "JUMP":
      return `Continues at: ${all.find((l) => l.id === line.goesToId)?.text ?? ""}`;
    case "CHECK":
      return `Check: ${[line.text, line.difficulty].filter(Boolean).join(" ")}`;
    case "SECTION":
      return `Section: ${line.text}`;
  }
}

const OUTCOMES = { PASS: "On a pass, ", FAIL: "On a fail, " };

/** A conversation as one document, each line indented under the one it follows. */
export function conversationText(conversation: Conversation): string {
  const depth = new Map<string, number>();
  const lines = conversation.lines.map((line) => {
    const level = line.parentId ? depth.get(line.parentId)! + 1 : 0;
    depth.set(line.id, level);
    return `${"  ".repeat(level)}- ${line.outcome ? OUTCOMES[line.outcome] : ""}${lineText(line, conversation.lines)}${conditions(line)}`;
  });
  return (
    `# ${conversation.name}` +
    section("Notes", conversation.notes) +
    (lines.length ? `\n\n## Lines\n\n${lines.join("\n")}` : "")
  );
}
