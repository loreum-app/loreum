/**
 * The sheet formula language: a tokenizer, parser, schema checker (references,
 * kinds, and cycles), and evaluator. Formulas come from every author and MCP
 * client, so nothing here runs code from a formula: it is parsed into a small
 * tree and walked, with names looked up in Maps (never as object properties,
 * so "constructor" or "__proto__" are just unknown names).
 *
 * The API computes calculated values with this module on every read, and the
 * web app runs it while a sheet is edited, so both show the same numbers.
 */

/** Longest formula accepted, in characters. */
export const MAX_FORMULA_LENGTH = 500;
/** Deepest nesting of parentheses, calls, and signs accepted. */
export const MAX_FORMULA_DEPTH = 32;

/** A dice expression as a dice field stores it: "2d6+1", "D6", or "3". */
export const DICE_PATTERN = /^(\d+|\d*[dD]\d+([+-]\d+)?)$/;

// ── Syntax ────────────────────────────────────────────────────────────────

export type BinaryOperator =
  "+" | "-" | "*" | "/" | "=" | "!=" | "<" | "<=" | ">" | ">=";

export type FormulaNode =
  | { kind: "number"; value: number }
  | { kind: "string"; value: string }
  | { kind: "ref"; name: string; member?: string }
  | { kind: "call"; name: string; args: FormulaNode[] }
  | { kind: "negate"; operand: FormulaNode }
  | {
      kind: "binary";
      operator: BinaryOperator;
      left: FormulaNode;
      right: FormulaNode;
    };

export type ParsedFormula =
  { ok: true; node: FormulaNode } | { ok: false; error: string };

type Token =
  | { kind: "number"; value: number; text: string }
  | { kind: "string"; value: string; text: string }
  | { kind: "name"; text: string }
  | { kind: "symbol"; text: string };

class FormulaSyntaxError extends Error {}

/** Typographic operators people paste from documents, read as their ASCII forms. */
const SYMBOL_ALIASES: Record<string, string> = {
  "−": "-",
  "×": "*",
  "÷": "/",
};

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const char = source[i]!;
    if (/\s/.test(char)) {
      i += 1;
      continue;
    }
    const number = /^(\d+(\.\d+)?|\.\d+)/.exec(source.slice(i));
    if (number) {
      tokens.push({
        kind: "number",
        value: Number(number[0]),
        text: number[0],
      });
      i += number[0].length;
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i));
    if (name) {
      tokens.push({ kind: "name", text: name[0] });
      i += name[0].length;
      continue;
    }
    if (char === '"') {
      let value = "";
      let j = i + 1;
      for (; j < source.length && source[j] !== '"'; j += 1) {
        if (source[j] === "\\" && j + 1 < source.length) j += 1;
        value += source[j];
      }
      if (j >= source.length) {
        throw new FormulaSyntaxError(
          "A text value is missing its closing quote.",
        );
      }
      tokens.push({ kind: "string", value, text: source.slice(i, j + 1) });
      i = j + 1;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (two === "!=" || two === "<=" || two === ">=" || two === "==") {
      tokens.push({ kind: "symbol", text: two === "==" ? "=" : two });
      i += 2;
      continue;
    }
    if ("+-*/()=<>,.".includes(char)) {
      tokens.push({ kind: "symbol", text: char });
      i += 1;
      continue;
    }
    const alias = SYMBOL_ALIASES[char];
    if (alias) {
      tokens.push({ kind: "symbol", text: alias });
      i += 1;
      continue;
    }
    throw new FormulaSyntaxError(`A formula can't contain “${char}”.`);
  }
  return tokens;
}

class Parser {
  private position = 0;
  private depth = 0;

  constructor(private readonly tokens: Token[]) {}

  parse(): FormulaNode {
    const node = this.expression();
    const extra = this.tokens[this.position];
    if (extra) {
      throw new FormulaSyntaxError(
        extra.text === ")"
          ? "There is a closing parenthesis without an opening one."
          : `Unexpected “${extra.text}” after the end of the formula.`,
      );
    }
    return node;
  }

  private enter(): void {
    this.depth += 1;
    if (this.depth > MAX_FORMULA_DEPTH) {
      throw new FormulaSyntaxError(
        `A formula can nest at most ${MAX_FORMULA_DEPTH} levels deep.`,
      );
    }
  }

  private peek(): Token | undefined {
    return this.tokens[this.position];
  }

  private isSymbol(...symbols: string[]): boolean {
    const token = this.peek();
    return token?.kind === "symbol" && symbols.includes(token.text);
  }

  private next(): Token {
    const token = this.tokens[this.position];
    if (!token) throw new FormulaSyntaxError("The formula ends too early.");
    this.position += 1;
    return token;
  }

  private expect(symbol: string, message: string): void {
    if (!this.isSymbol(symbol)) {
      throw new FormulaSyntaxError(
        this.peek() ? message : "The formula ends too early.",
      );
    }
    this.position += 1;
  }

  private expression(): FormulaNode {
    this.enter();
    const left = this.sum();
    let node = left;
    if (this.isSymbol("=", "!=", "<", "<=", ">", ">=")) {
      const operator = this.next().text as BinaryOperator;
      node = { kind: "binary", operator, left, right: this.sum() };
      if (this.isSymbol("=", "!=", "<", "<=", ">", ">=")) {
        throw new FormulaSyntaxError(
          "Compare two values at a time; use and(...) to combine comparisons.",
        );
      }
    }
    this.depth -= 1;
    return node;
  }

  private sum(): FormulaNode {
    let node = this.product();
    while (this.isSymbol("+", "-")) {
      const operator = this.next().text as BinaryOperator;
      node = { kind: "binary", operator, left: node, right: this.product() };
    }
    return node;
  }

  private product(): FormulaNode {
    let node = this.unary();
    while (this.isSymbol("*", "/")) {
      const operator = this.next().text as BinaryOperator;
      node = { kind: "binary", operator, left: node, right: this.unary() };
    }
    return node;
  }

  private unary(): FormulaNode {
    if (this.isSymbol("-")) {
      this.position += 1;
      this.enter();
      const operand = this.unary();
      this.depth -= 1;
      return { kind: "negate", operand };
    }
    return this.primary();
  }

  private primary(): FormulaNode {
    const token = this.next();
    if (token.kind === "number") return { kind: "number", value: token.value };
    if (token.kind === "string") return { kind: "string", value: token.value };
    if (token.kind === "symbol") {
      if (token.text === "(") {
        const node = this.expression();
        this.expect(")", "A parenthesis is missing its closing “)”.");
        return node;
      }
      throw new FormulaSyntaxError(
        token.text === ")"
          ? "There is a closing parenthesis without an opening one."
          : `Unexpected “${token.text}”; a value is missing before it.`,
      );
    }
    const name = token.text;
    if (this.isSymbol("(")) {
      this.position += 1;
      this.enter();
      const args: FormulaNode[] = [];
      if (this.isSymbol(")")) {
        throw new FormulaSyntaxError(`${name}(...) needs at least one value.`);
      }
      args.push(this.expression());
      while (this.isSymbol(",")) {
        this.position += 1;
        args.push(this.expression());
      }
      this.expect(")", `${name}(...) is missing its closing “)”.`);
      this.depth -= 1;
      return { kind: "call", name, args };
    }
    if (this.isSymbol(".")) {
      this.position += 1;
      const member = this.next();
      if (member.kind !== "name") {
        throw new FormulaSyntaxError(
          `“${name}.” must be followed by a field or column key.`,
        );
      }
      return { kind: "ref", name, member: member.text };
    }
    return { kind: "ref", name };
  }
}

/** Parses a formula, or says in a sentence why it can't be read. */
export function parseFormula(source: string): ParsedFormula {
  if (source.length > MAX_FORMULA_LENGTH) {
    return {
      ok: false,
      error: `A formula can be at most ${MAX_FORMULA_LENGTH} characters; this one has ${source.length}.`,
    };
  }
  if (!source.trim()) return { ok: false, error: "The formula is empty." };
  try {
    return { ok: true, node: new Parser(tokenize(source)).parse() };
  } catch (error) {
    if (error instanceof FormulaSyntaxError) {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}

/** Every reference in a formula tree, in reading order. */
function referencesOf(node: FormulaNode): { name: string; member?: string }[] {
  switch (node.kind) {
    case "ref":
      return [{ name: node.name, member: node.member }];
    case "call":
      return node.args.flatMap(referencesOf);
    case "negate":
      return referencesOf(node.operand);
    case "binary":
      return [...referencesOf(node.left), ...referencesOf(node.right)];
    default:
      return [];
  }
}

/**
 * The field keys a formula reads directly, once each in reading order: "dps"
 * for `weapon.dps` gives "weapon". Empty for a formula that doesn't parse.
 */
export function formulaInputs(source: string): string[] {
  const parsed = parseFormula(source);
  if (!parsed.ok) return [];
  return [...new Set(referencesOf(parsed.node).map((ref) => ref.name))];
}

// ── Functions ─────────────────────────────────────────────────────────────

const AGGREGATES = new Set(["sum", "count", "average", "min", "max"]);

/** How many values each function takes: [fewest, most]. */
const ARITY: Record<string, [number, number]> = {
  floor: [1, 1],
  ceil: [1, 1],
  round: [1, 2],
  abs: [1, 1],
  min: [1, Infinity],
  max: [1, Infinity],
  if: [3, 3],
  and: [1, Infinity],
  or: [1, Infinity],
  not: [1, 1],
  has: [2, 2],
  ifempty: [2, 2],
  expected: [1, 1],
  sum: [1, 1],
  count: [1, 1],
  average: [1, 1],
};
const FUNCTIONS = new Map(Object.entries(ARITY));

function arityText(name: string, [fewest, most]: [number, number]): string {
  if (fewest === most) {
    return `${name} takes ${fewest} ${fewest === 1 ? "value" : "values"}`;
  }
  if (most === Infinity) return `${name} takes at least ${fewest} value`;
  return `${name} takes ${fewest} or ${most} values`;
}

// ── Schemas ───────────────────────────────────────────────────────────────

/**
 * The parts of a table column (TableColumn in @loreum/types) that formulas
 * read.
 */
export interface FormulaColumn {
  key: string;
  label: string;
  type: string;
  formula?: string;
  entityTypeId?: string;
}

/**
 * The parts of a field definition (FieldDefinition in @loreum/types) that
 * formulas read.
 */
export interface FormulaField {
  key: string;
  label: string;
  type: string;
  kind?: string;
  formula?: string;
  maxFormula?: string;
  entityTypeId?: string;
  columns?: FormulaColumn[];
}

/** The type a link points at, for checking formulas that read through it. */
export interface LinkedType {
  name: string;
  fields: readonly FormulaField[];
}

export interface FormulaCheckOptions {
  /**
   * The type an entity_ref field or column links to, by its entityTypeId.
   * Undefined when the type isn't known, so `link.field` is refused.
   */
  linkedType?: (entityTypeId: string) => LinkedType | undefined;
}

/** A problem that keeps a schema's formulas from being saved. */
export interface FormulaProblem {
  /** The field key; "hit_points.max" for a pool maximum, "attacks.dps" for a column. */
  key: string;
  /** What the formula belongs to, as a person reads it: "DPS", "Hit points maximum". */
  label: string;
  /** The problem in a sentence: "Unknown field: cooldwn. Did you mean Cooldown?" */
  message: string;
  /** True when the problem is a loop between formulas, named in `message`. */
  cycle?: true;
}

/** A formula's place in a schema, which decides how its names resolve. */
interface FormulaOwner {
  /** The dependency graph node: "dps", "hit_points.max", "attacks.dps". */
  node: string;
  label: string;
  kind: string | undefined;
  formula: string;
  /** The table whose row a calculated column reads, by its field. */
  table?: FormulaField;
}

function ownersOf(fields: readonly FormulaField[]): FormulaOwner[] {
  const owners: FormulaOwner[] = [];
  for (const field of fields) {
    if (field.type === "calculated" && field.formula !== undefined) {
      owners.push({
        node: field.key,
        label: field.label,
        kind: field.kind,
        formula: field.formula,
      });
    }
    if (field.type === "pool" && field.maxFormula !== undefined) {
      owners.push({
        node: `${field.key}.max`,
        label: `${field.label} maximum`,
        kind: field.kind,
        formula: field.maxFormula,
      });
    }
    for (const column of field.columns ?? []) {
      if (column.type === "calculated" && column.formula !== undefined) {
        owners.push({
          node: `${field.key}.${column.key}`,
          label: `${field.label} › ${column.label}`,
          kind: field.kind,
          formula: column.formula,
          table: field,
        });
      }
    }
  }
  return owners;
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = row[j]!;
      row[j] = Math.min(
        row[j]! + 1,
        row[j - 1]! + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }
  return row[b.length]!;
}

/** "Unknown field: cooldwn. Did you mean Cooldown?" */
function unknownName(
  name: string,
  candidates: readonly { key: string; label: string }[],
  noun = "field",
): string {
  const lower = name.toLowerCase();
  let best: { label: string; distance: number } | undefined;
  for (const candidate of candidates) {
    const distance = Math.min(
      editDistance(lower, candidate.key.toLowerCase()),
      editDistance(lower, candidate.label.toLowerCase()),
    );
    if (distance <= 2 && (!best || distance < best.distance)) {
      best = { label: candidate.label, distance };
    }
  }
  return `Unknown ${noun}: ${name}.${best ? ` Did you mean ${best.label}?` : ""}`;
}

/** "Damage", "Damage and Hits", "Damage, Hits, and Cooldown". */
export function listInWords(items: readonly string[]): string {
  if (items.length <= 2) return items.join(" and ");
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

class SchemaChecker {
  private readonly byKey: Map<string, FormulaField>;
  /** Dependency edges between formula nodes, for cycle detection. */
  readonly edges = new Map<string, string[]>();
  readonly labels = new Map<string, string>();

  constructor(
    private readonly fields: readonly FormulaField[],
    private readonly options: FormulaCheckOptions,
  ) {
    this.byKey = new Map(fields.map((f) => [f.key, f]));
  }

  /** The problem with one formula, or null; records its dependency edges. */
  check(owner: FormulaOwner): string | null {
    this.labels.set(owner.node, owner.label);
    this.edges.set(owner.node, []);
    const parsed = parseFormula(owner.formula);
    if (!parsed.ok) return parsed.error;
    return this.node(parsed.node, owner, false);
  }

  private node(
    node: FormulaNode,
    owner: FormulaOwner,
    inAggregate: boolean,
  ): string | null {
    switch (node.kind) {
      case "number":
      case "string":
        return null;
      case "negate":
        return this.node(node.operand, owner, false);
      case "binary":
        return (
          this.node(node.left, owner, false) ??
          this.node(node.right, owner, false)
        );
      case "ref":
        return this.ref(node, owner, inAggregate);
      case "call": {
        const arity = FUNCTIONS.get(node.name);
        if (!arity) {
          return unknownName(
            node.name,
            [...FUNCTIONS.keys()].map((key) => ({ key, label: key })),
            "function",
          );
        }
        if (node.args.length < arity[0] || node.args.length > arity[1]) {
          return `${arityText(node.name, arity)}, got ${node.args.length}.`;
        }
        const aggregate =
          AGGREGATES.has(node.name) &&
          (node.name === "sum" ||
            node.name === "count" ||
            node.name === "average" ||
            node.args.length === 1);
        if (aggregate) {
          const [arg] = node.args;
          if (
            node.name === "count" &&
            arg!.kind === "ref" &&
            arg!.member === undefined &&
            this.byKey.get(arg!.name)?.type === "multi_select"
          ) {
            return this.node(arg!, owner, false);
          }
          if (arg!.kind !== "ref" || !this.isTableRef(arg!, node.name)) {
            if (node.name === "min" || node.name === "max") {
              return this.node(arg!, owner, false);
            }
            return `${node.name} needs a table column, such as ${node.name}(attacks.damage).`;
          }
          return this.node(arg!, owner, true);
        }
        for (const arg of node.args) {
          const problem = this.node(arg, owner, false);
          if (problem) return problem;
        }
        return null;
      }
    }
  }

  /** Whether `ref` names a table's column (or, for count, a table). */
  private isTableRef(
    ref: { name: string; member?: string },
    fn: string,
  ): boolean {
    const field = this.byKey.get(ref.name);
    if (field?.type !== "table") return false;
    return ref.member !== undefined || fn === "count";
  }

  private ref(
    ref: { name: string; member?: string },
    owner: FormulaOwner,
    inAggregate: boolean,
  ): string | null {
    const column = owner.table?.columns?.find((c) => c.key === ref.name);
    if (column) return this.columnRef(column, owner.table!, ref, owner);

    const field = this.byKey.get(ref.name);
    if (!field) {
      const candidates = [...this.fields, ...(owner.table?.columns ?? [])];
      return unknownName(ref.name, candidates);
    }
    if (field.kind !== undefined && field.kind !== owner.kind) {
      return owner.kind === undefined
        ? `${field.label} belongs to the kind "${field.kind}", so ${owner.label} must belong to it too.`
        : `${field.label} belongs to the kind "${field.kind}", and ${owner.label} to "${owner.kind}".`;
    }

    switch (field.type) {
      case "calculated":
        if (ref.member !== undefined) return noParts(field, ref.member);
        this.edges.get(owner.node)!.push(field.key);
        return null;
      case "pool":
        if (ref.member === undefined || ref.member === "current") return null;
        if (ref.member !== "max") {
          return `${field.label} has only current and max, such as ${field.key}.max.`;
        }
        if (field.maxFormula !== undefined) {
          this.edges.get(owner.node)!.push(`${field.key}.max`);
        }
        return null;
      case "table": {
        if (ref.member === undefined) {
          return `${field.label} is a table; read one of its columns, such as sum(${field.key}.${field.columns?.[0]?.key ?? "column"}).`;
        }
        const tableColumn = field.columns?.find((c) => c.key === ref.member);
        if (!tableColumn) {
          return unknownName(
            `${field.key}.${ref.member}`,
            (field.columns ?? []).map((c) => ({
              key: `${field.key}.${c.key}`,
              label: `${field.label} › ${c.label}`,
            })),
            "column",
          );
        }
        if (!inAggregate) {
          return `${field.label} › ${tableColumn.label} has a value per row; combine them with sum, count, average, min, or max, such as sum(${field.key}.${tableColumn.key}).`;
        }
        if (tableColumn.type === "calculated") {
          this.edges.get(owner.node)!.push(`${field.key}.${tableColumn.key}`);
        }
        return null;
      }
      case "entity_ref":
        return this.linkRef(field, ref.member);
      default:
        return ref.member === undefined ? null : noParts(field, ref.member);
    }
  }

  private columnRef(
    column: FormulaColumn,
    table: FormulaField,
    ref: { name: string; member?: string },
    owner: FormulaOwner,
  ): string | null {
    if (column.type === "entity_ref") return this.linkRef(column, ref.member);
    if (ref.member !== undefined) return noParts(column, ref.member);
    if (column.type === "calculated") {
      this.edges.get(owner.node)!.push(`${table.key}.${column.key}`);
    }
    return null;
  }

  /** `weapon.dps`: one hop to a field of the linked type. */
  private linkRef(
    link: { key: string; label: string; entityTypeId?: string },
    member: string | undefined,
  ): string | null {
    if (member === undefined) {
      return `${link.label} is a link; read one of the linked record's fields, such as ${link.key}.name.`;
    }
    if (link.entityTypeId === undefined) {
      return `${link.label} can link to any record, so its fields can't be read; choose the type it links to.`;
    }
    const linked = this.options.linkedType?.(link.entityTypeId);
    if (!linked) {
      return `${link.label} links to a type that isn't in this world.`;
    }
    const target = linked.fields.find((f) => f.key === member);
    if (!target) {
      return unknownName(
        `${link.key}.${member}`,
        linked.fields.map((f) => ({
          key: `${link.key}.${f.key}`,
          label: `${linked.name} › ${f.label}`,
        })),
      );
    }
    if (target.type === "table" || target.type === "entity_ref") {
      return `${linked.name} › ${target.label} can't be read through a link; formulas reach only one link away.`;
    }
    if (target.type === "calculated" && readsLink(target, linked.fields)) {
      return `${linked.name} › ${target.label} reads another link, and formulas reach only one link away.`;
    }
    return null;
  }

  /** The first cycle among the recorded edges, as nodes: ["dps", "attack_speed", "dps"]. */
  cycle(): string[] | null {
    const done = new Set<string>();
    const path: string[] = [];
    const onPath = new Set<string>();
    const visit = (node: string): string[] | null => {
      if (onPath.has(node)) return [...path.slice(path.indexOf(node)), node];
      if (done.has(node)) return null;
      onPath.add(node);
      path.push(node);
      for (const next of this.edges.get(node) ?? []) {
        const found = visit(next);
        if (found) return found;
      }
      path.pop();
      onPath.delete(node);
      done.add(node);
      return null;
    };
    for (const node of this.edges.keys()) {
      const found = visit(node);
      if (found) return found;
    }
    return null;
  }
}

function noParts(
  field: { key: string; label: string },
  member: string,
): string {
  return `${field.label} has no parts to read; remove “.${member}” from ${field.key}.${member}.`;
}

/**
 * Whether a calculated field's formula reads through a link: directly, through
 * another calculated field, or through a table column whose calculated cells
 * read a link column of their row.
 */
function readsLink(
  field: FormulaField,
  fields: readonly FormulaField[],
  seen = new Set<string>(),
): boolean {
  if (seen.has(field.key) || field.formula === undefined) return false;
  seen.add(field.key);
  const byKey = new Map(fields.map((f) => [f.key, f]));
  return formulaInputs(field.formula).some((name) => {
    const target = byKey.get(name);
    if (!target) return false;
    if (target.type === "entity_ref") return true;
    if (target.type === "table") return tableReadsLink(target, fields);
    return target.type === "calculated" && readsLink(target, fields, seen);
  });
}

/** Whether any calculated column of a table reads through a link. */
function tableReadsLink(
  table: FormulaField,
  fields: readonly FormulaField[],
): boolean {
  const columns = table.columns ?? [];
  return columns.some(
    (column) =>
      column.type === "calculated" &&
      formulaInputs(column.formula ?? "").some((name) => {
        const inRow = columns.find((c) => c.key === name);
        if (inRow) return inRow.type === "entity_ref";
        const field = fields.find((f) => f.key === name);
        return (
          field !== undefined &&
          (field.type === "entity_ref" ||
            (field.type === "calculated" && readsLink(field, fields)))
        );
      }),
  );
}

/** "DPS uses Attack speed, which uses DPS." */
export function describeCycle(labels: readonly string[]): string {
  if (labels.length === 2) return `${labels[0]} uses itself.`;
  return `${labels[0]} uses ${labels.slice(1).join(", which uses ")}.`;
}

/** A formula that reads a field of a linked record, such as `weapon.dps`. */
export interface LinkRead {
  /** What the formula belongs to: "Hardpoints › DPS", "Hit points maximum". */
  label: string;
  /** The type the link points at, by its entityTypeId. */
  entityTypeId: string;
  /** The key of the linked type's field the formula reads. */
  member: string;
}

/**
 * Every read through a link in a schema's formulas, by a link field or a
 * table's link column with a chosen type. Formulas that don't parse read
 * nothing.
 */
export function formulaLinkReads(fields: readonly FormulaField[]): LinkRead[] {
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const reads: LinkRead[] = [];
  for (const owner of ownersOf(fields)) {
    const parsed = parseFormula(owner.formula);
    if (!parsed.ok) continue;
    for (const ref of referencesOf(parsed.node)) {
      if (ref.member === undefined) continue;
      const link =
        owner.table?.columns?.find((c) => c.key === ref.name) ??
        byKey.get(ref.name);
      if (link?.type !== "entity_ref" || link.entityTypeId === undefined) {
        continue;
      }
      reads.push({
        label: owner.label,
        entityTypeId: link.entityTypeId,
        member: ref.member,
      });
    }
  }
  return reads;
}

/**
 * Every problem with a schema's formulas: calculated fields, calculated table
 * columns, and pool maximums. Each formula must parse, name fields that exist
 * (of its own kind, or of no kind), and take part in no cycle. A cycle is
 * reported once, after the formulas' own problems.
 */
export function checkFormulas(
  fields: readonly FormulaField[],
  options: FormulaCheckOptions = {},
): FormulaProblem[] {
  const checker = new SchemaChecker(fields, options);
  const problems: FormulaProblem[] = [];
  for (const owner of ownersOf(fields)) {
    const message = checker.check(owner);
    if (message)
      problems.push({ key: owner.node, label: owner.label, message });
  }
  const cycle = checker.cycle();
  if (cycle) {
    const labels = cycle.map((node) => checker.labels.get(node) ?? node);
    problems.push({
      key: cycle[0]!,
      label: labels[0]!,
      message: describeCycle(labels),
      cycle: true,
    });
  }
  return problems;
}

// ── Evaluation ────────────────────────────────────────────────────────────

/** A value a formula failed to compute, with the reason in a sentence. */
export interface FormulaError {
  error: string;
}

/** A computed value: a number, text, yes or no, empty (null), or an error. */
export type FormulaValue = number | string | boolean | null | FormulaError;

/** A multi_select value, which only has() and count() read. */
interface OptionsValue {
  options: readonly string[];
}

/** A table column's cells, which only the aggregates read. */
interface CellsValue {
  cells: readonly Value[];
}

type Value = FormulaValue | OptionsValue | CellsValue;

export function isFormulaError(value: unknown): value is FormulaError {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof (value as FormulaError).error === "string"
  );
}

function isOptions(value: Value): value is OptionsValue {
  return value !== null && typeof value === "object" && "options" in value;
}

function isCells(value: Value): value is CellsValue {
  return value !== null && typeof value === "object" && "cells" in value;
}

function fail(error: string): FormulaError {
  return { error };
}

/** A linked record's fields and stored values, for `link.field`. */
export interface LinkedRecord {
  fields: readonly FormulaField[];
  values: Readonly<Record<string, unknown>>;
}

export interface EvaluateOptions {
  /**
   * Linked records by entity id. A link whose record is missing (deleted,
   * or hidden from the reader) reads as empty.
   */
  links?: ReadonlyMap<string, LinkedRecord>;
}

/** Every computed value of one record. */
export interface SheetResults {
  /** Calculated fields by key. */
  fields: Map<string, FormulaValue>;
  /** Calculated pool maximums by pool key. */
  poolMax: Map<string, FormulaValue>;
  /** Calculated table cells: table key → row id → column key → value. */
  rows: Map<string, Map<string, Map<string, FormulaValue>>>;
}

/** A table row as stored: `{ id, cells }`. */
interface StoredRow {
  id: string;
  cells: Record<string, unknown>;
}

function own(record: Readonly<Record<string, unknown>>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(record, key)
    ? record[key]
    : undefined;
}

function rowsOf(value: unknown): StoredRow[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (row): row is StoredRow =>
      row !== null &&
      typeof row === "object" &&
      typeof (row as StoredRow).id === "string" &&
      (row as StoredRow).cells !== null &&
      typeof (row as StoredRow).cells === "object",
  );
}

/** Where a formula runs: a record, or one row of one of its tables. */
interface Scope {
  record: RecordEvaluator;
  row?: { table: FormulaField; stored: StoredRow };
  /** Label of the calculated value being computed, for error sentences. */
  ownerLabel: string;
}

/**
 * Stored values read as formula values, by field type. A value that can't
 * be read as its type (a legacy string in a number field) is an error.
 */
function storedValue(
  field: { label: string; type: string },
  raw: unknown,
): Value {
  if (raw === undefined || raw === null || raw === "") return null;
  switch (field.type) {
    case "number": {
      if (typeof raw === "number" && Number.isFinite(raw)) return raw;
      if (typeof raw === "string" && raw.trim() !== "") {
        const parsed = Number(raw.trim());
        if (Number.isFinite(parsed)) return parsed;
      }
      return fail(
        `${field.label} holds “${String(raw)}”, which isn't a number.`,
      );
    }
    case "boolean":
      return typeof raw === "boolean"
        ? raw
        : fail(`${field.label} holds “${String(raw)}”, which isn't yes or no.`);
    case "multi_select":
      if (Array.isArray(raw) && raw.every((v) => typeof v === "string")) {
        return { options: raw };
      }
      if (typeof raw === "string") {
        return {
          options: raw
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        };
      }
      return fail(`${field.label} holds a value that isn't a list of options.`);
    case "pool": {
      const current = poolPart(raw, "current");
      return current === undefined
        ? fail(`${field.label} holds a value that isn't a pool.`)
        : current;
    }
    default:
      if (typeof raw === "string") return raw;
      if (typeof raw === "number" || typeof raw === "boolean") return raw;
      return fail(`${field.label} holds a value that can't be read as text.`);
  }
}

/** A pool's current or max; null when absent, undefined when the value isn't a pool. */
function poolPart(
  raw: unknown,
  part: "current" | "max",
): number | null | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const value = own(raw as Record<string, unknown>, part);
  if (value === undefined || value === null) return null;
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

class RecordEvaluator {
  private readonly byKey: Map<string, FormulaField>;
  private readonly memo = new Map<string, FormulaValue>();
  private readonly running = new Set<string>();

  constructor(
    readonly fields: readonly FormulaField[],
    readonly values: Readonly<Record<string, unknown>>,
    private readonly links: ReadonlyMap<string, LinkedRecord> | undefined,
    /** False for a linked record: its formulas can't follow links again. */
    private readonly followLinks: boolean,
  ) {
    this.byKey = new Map(fields.map((f) => [f.key, f]));
  }

  field(key: string): FormulaField | undefined {
    return this.byKey.get(key);
  }

  /** A formula's value, computed once per node and guarded against cycles. */
  computed(
    node: string,
    label: string,
    formula: string,
    row?: { table: FormulaField; stored: StoredRow },
  ): FormulaValue {
    const cached = this.memo.get(node);
    if (cached !== undefined) return cached;
    if (this.running.has(node)) return fail(`${label} uses itself.`);
    this.running.add(node);
    const parsed = parseFormula(formula);
    const value: FormulaValue = parsed.ok
      ? result(evaluate(parsed.node, { record: this, row, ownerLabel: label }))
      : fail(`The formula for ${label} can't be read: ${parsed.error}`);
    this.running.delete(node);
    this.memo.set(node, value);
    return value;
  }

  calculatedField(field: FormulaField): FormulaValue {
    return this.computed(field.key, field.label, field.formula ?? "");
  }

  poolMax(field: FormulaField): FormulaValue {
    if (field.maxFormula === undefined) {
      const max = poolPart(own(this.values, field.key), "max");
      return max === undefined
        ? fail(`${field.label} holds a value that isn't a pool.`)
        : max;
    }
    return this.computed(
      `${field.key}.max`,
      `${field.label} maximum`,
      field.maxFormula,
    );
  }

  /** One cell of a table row: stored, or computed for a calculated column. */
  cell(table: FormulaField, stored: StoredRow, column: FormulaColumn): Value {
    if (column.type !== "calculated") {
      return storedValue(column, own(stored.cells, column.key));
    }
    // Errors name the column alone ("DPS"), as the table's header does.
    return this.computed(
      `${table.key}\u0000${stored.id}\u0000${column.key}`,
      column.label,
      column.formula ?? "",
      { table, stored },
    );
  }

  /** The record a link field or cell points at, or null when it reads as empty. */
  linked(
    link: { label: string },
    raw: unknown,
  ): RecordEvaluator | null | FormulaError {
    if (!this.followLinks) {
      return fail(
        `${link.label} is a link of a linked record, and formulas reach only one link away.`,
      );
    }
    if (typeof raw !== "string" || !raw) return null;
    const record = this.links?.get(raw);
    if (!record) return null;
    return new RecordEvaluator(record.fields, record.values, undefined, false);
  }

  results(): SheetResults {
    const results: SheetResults = {
      fields: new Map(),
      poolMax: new Map(),
      rows: new Map(),
    };
    for (const field of this.fields) {
      if (field.type === "calculated") {
        results.fields.set(field.key, this.calculatedField(field));
      } else if (field.type === "pool" && field.maxFormula !== undefined) {
        results.poolMax.set(field.key, this.poolMax(field));
      } else if (field.type === "table") {
        const calculated = (field.columns ?? []).filter(
          (c) => c.type === "calculated",
        );
        if (!calculated.length) continue;
        const rows = new Map<string, Map<string, FormulaValue>>();
        for (const stored of rowsOf(own(this.values, field.key))) {
          const cells = new Map<string, FormulaValue>();
          for (const column of calculated) {
            cells.set(column.key, result(this.cell(field, stored, column)));
          }
          rows.set(stored.id, cells);
        }
        results.rows.set(field.key, rows);
      }
    }
    return results;
  }
}

/** A computed value as callers receive it: lists can't be a result. */
function result(value: Value): FormulaValue {
  if (isOptions(value) || isCells(value)) {
    return fail("The formula gives a list; it must give one value.");
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    return fail("The result is too large to show.");
  }
  return value;
}

/**
 * Computes every calculated field, calculated pool maximum, and calculated
 * table cell of one record. Formulas are never trusted to be valid: a stored
 * formula that no longer parses or resolves (after an undo, say) gives an
 * error value instead of throwing.
 */
export function evaluateSheet(
  fields: readonly FormulaField[],
  values: Readonly<Record<string, unknown>>,
  options: EvaluateOptions = {},
): SheetResults {
  return new RecordEvaluator(fields, values, options.links, true).results();
}

/** The average roll of a dice expression: "2d6+1" is 8, "D6+1" is 4.5. */
export function expectedRoll(dice: string): number | null {
  const text = dice.trim();
  if (!DICE_PATTERN.test(text)) return null;
  const match = /^(\d*)[dD](\d+)([+-]\d+)?$/.exec(text);
  if (!match) return Number(text);
  const count = match[1] ? Number(match[1]) : 1;
  const sides = Number(match[2]);
  const modifier = match[3] ? Number(match[3]) : 0;
  return (count * (sides + 1)) / 2 + modifier;
}

/** How a reference reads in an error sentence: its field's label. */
function labelOf(node: FormulaNode, scope: Scope): string | undefined {
  if (node.kind !== "ref") return undefined;
  const column = scope.row?.table.columns?.find((c) => c.key === node.name);
  if (column) return column.label;
  const field = scope.record.field(node.name);
  if (!field) return undefined;
  if (node.member === undefined || node.member === "current")
    return field.label;
  if (field.type === "pool" && node.member === "max") {
    return `${field.label} maximum`;
  }
  const tableColumn = field.columns?.find((c) => c.key === node.member);
  return `${field.label} › ${tableColumn?.label ?? node.member}`;
}

function describeOperand(
  value: Value,
  node: FormulaNode,
  scope: Scope,
): string {
  const label = labelOf(node, scope);
  if (label) return label;
  if (typeof value === "string") return `“${value}”`;
  return "A value";
}

/** A number, or the reason an operand isn't one (empty stays empty). */
function numberOf(
  value: Value,
  node: FormulaNode,
  scope: Scope,
): number | null | FormulaError {
  if (value === null || typeof value === "number") return value;
  if (isFormulaError(value)) return value;
  const subject = describeOperand(value, node, scope);
  if (typeof value === "string")
    return fail(`${subject} is text, not a number.`);
  if (typeof value === "boolean")
    return fail(`${subject} is yes or no, not a number.`);
  return fail(`${subject} is a list, not a number.`);
}

function evaluate(node: FormulaNode, scope: Scope): Value {
  switch (node.kind) {
    case "number":
    case "string":
      return node.value;
    case "ref":
      return readRef(node, scope);
    case "negate": {
      const value = numberOf(
        evaluate(node.operand, scope),
        node.operand,
        scope,
      );
      return typeof value === "number" ? -value : value;
    }
    case "binary":
      return binary(node, scope);
    case "call":
      return call(node, scope);
  }
}

function readRef(ref: { name: string; member?: string }, scope: Scope): Value {
  const { record } = scope;
  const column =
    scope.row && scope.row.table.columns?.find((c) => c.key === ref.name);
  if (column) {
    if (column.type === "entity_ref") {
      return readLink(
        column,
        own(scope.row!.stored.cells, column.key),
        ref,
        scope,
      );
    }
    return record.cell(scope.row!.table, scope.row!.stored, column);
  }

  const field = record.field(ref.name);
  if (!field) return fail(`${ref.name} is not a field of this type.`);
  const raw = own(record.values, field.key);
  switch (field.type) {
    case "calculated":
      return record.calculatedField(field);
    case "pool":
      return ref.member === "max"
        ? record.poolMax(field)
        : storedValue(field, raw);
    case "table": {
      if (ref.member === undefined) {
        return { cells: rowsOf(raw).map(() => 1) };
      }
      const column = field.columns?.find((c) => c.key === ref.member);
      if (!column) {
        return fail(`${field.label} has no column ${ref.member}.`);
      }
      return {
        cells: rowsOf(raw).map((stored) => record.cell(field, stored, column)),
      };
    }
    case "entity_ref":
      return readLink(field, raw, ref, scope);
    default:
      return storedValue(field, raw);
  }
}

function readLink(
  link: { label: string },
  raw: unknown,
  ref: { name: string; member?: string },
  scope: Scope,
): Value {
  const linked = scope.record.linked(link, raw);
  if (linked === null || isFormulaError(linked)) return linked;
  if (ref.member === undefined) return typeof raw === "string" ? raw : null;
  const target = linked.field(ref.member);
  if (!target) {
    return fail(
      `${link.label} links to a record without a field ${ref.member}.`,
    );
  }
  return readRef(
    { name: ref.member },
    { record: linked, ownerLabel: scope.ownerLabel },
  );
}

function compare(operator: BinaryOperator, left: Value, right: Value): Value {
  if (operator === "=" || operator === "!=") {
    if (
      isOptions(left) ||
      isOptions(right) ||
      isCells(left) ||
      isCells(right)
    ) {
      return fail(
        "A list can't be compared; use has(...) to look for an option.",
      );
    }
    const equal = left === right;
    return operator === "=" ? equal : !equal;
  }
  if (typeof left !== "number" || typeof right !== "number") {
    return fail(`Only numbers can be compared with ${operator}.`);
  }
  switch (operator) {
    case "<":
      return left < right;
    case "<=":
      return left <= right;
    case ">":
      return left > right;
    default:
      return left >= right;
  }
}

function binary(
  node: Extract<FormulaNode, { kind: "binary" }>,
  scope: Scope,
): Value {
  const leftRaw = evaluate(node.left, scope);
  const rightRaw = evaluate(node.right, scope);
  if (isFormulaError(leftRaw)) return leftRaw;
  if (isFormulaError(rightRaw)) return rightRaw;

  if (["=", "!=", "<", "<=", ">", ">="].includes(node.operator)) {
    if (leftRaw === null || rightRaw === null) return null;
    return compare(node.operator, leftRaw, rightRaw);
  }

  const left = numberOf(leftRaw, node.left, scope);
  if (isFormulaError(left)) return left;
  const right = numberOf(rightRaw, node.right, scope);
  if (isFormulaError(right)) return right;
  if (left === null || right === null) return null;

  switch (node.operator) {
    case "+":
      return left + right;
    case "-":
      return left - right;
    case "*":
      return left * right;
    default: {
      if (right === 0) {
        const divisor = labelOf(node.right, scope);
        if (!divisor)
          return fail(`The formula for ${scope.ownerLabel} divides by 0.`);
        const dividend = labelOf(node.left, scope) ?? scope.ownerLabel;
        return fail(`${divisor} is 0, so ${dividend} can't be divided by it.`);
      }
      return left / right;
    }
  }
}

/** The non-empty numbers of an aggregate's column, or the first error. */
function columnNumbers(
  value: Value,
  node: FormulaNode,
  scope: Scope,
): number[] | FormulaError {
  if (!isCells(value)) {
    return isFormulaError(value) ? value : fail("This needs a table column.");
  }
  const numbers: number[] = [];
  for (const cell of value.cells) {
    const n = numberOf(cell, node, scope);
    if (isFormulaError(n)) return n;
    if (n !== null) numbers.push(n);
  }
  return numbers;
}

function truth(value: Value, fn: string): boolean | null | FormulaError {
  if (value === null || typeof value === "boolean") return value;
  if (isFormulaError(value)) return value;
  return fail(`${fn}(...) needs yes or no values, such as a comparison.`);
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return (
    (Math.sign(value) *
      Math.round(Math.abs(value) * factor + Number.EPSILON * factor)) /
    factor
  );
}

function call(
  node: Extract<FormulaNode, { kind: "call" }>,
  scope: Scope,
): Value {
  const arity = FUNCTIONS.get(node.name);
  if (!arity) return fail(`Unknown function: ${node.name}.`);
  if (node.args.length < arity[0] || node.args.length > arity[1]) {
    return fail(`${arityText(node.name, arity)}, got ${node.args.length}.`);
  }
  const arg = (i: number) => evaluate(node.args[i]!, scope);
  const numberArg = (i: number) => numberOf(arg(i), node.args[i]!, scope);

  switch (node.name) {
    case "if": {
      const condition = truth(arg(0), "if");
      if (condition === null || isFormulaError(condition)) return condition;
      return condition ? arg(1) : arg(2);
    }
    case "and":
    case "or": {
      let empty = false;
      for (let i = 0; i < node.args.length; i += 1) {
        const value = truth(arg(i), node.name);
        if (isFormulaError(value)) return value;
        if (value === null) empty = true;
        else if (node.name === "and" && !value) return false;
        else if (node.name === "or" && value) return true;
      }
      return empty ? null : node.name === "and";
    }
    case "not": {
      const value = truth(arg(0), "not");
      return typeof value === "boolean" ? !value : value;
    }
    case "ifempty": {
      const value = arg(0);
      return value === null ? arg(1) : value;
    }
    case "has": {
      const list = arg(0);
      const option = arg(1);
      if (isFormulaError(list)) return list;
      if (isFormulaError(option)) return option;
      if (list === null || option === null) return false;
      if (isOptions(list)) return list.options.includes(String(option));
      if (typeof list === "string") return list === String(option);
      return fail("has(...) needs a multi-select or select field first.");
    }
    case "expected": {
      const value = arg(0);
      if (
        value === null ||
        typeof value === "number" ||
        isFormulaError(value)
      ) {
        return value;
      }
      if (typeof value === "string") {
        const roll = expectedRoll(value);
        return roll === null
          ? fail(`“${value}” isn't a dice expression such as 2d6+1.`)
          : roll;
      }
      return fail("expected(...) needs a dice value such as 2d6+1.");
    }
    case "floor":
    case "ceil":
    case "abs": {
      const value = numberArg(0);
      if (typeof value !== "number") return value;
      return node.name === "floor"
        ? Math.floor(value)
        : node.name === "ceil"
          ? Math.ceil(value)
          : Math.abs(value);
    }
    case "round": {
      const value = numberArg(0);
      if (typeof value !== "number") return value;
      if (node.args.length === 1) return roundTo(value, 0);
      const digits = numberArg(1);
      if (typeof digits !== "number") return digits;
      if (!Number.isInteger(digits) || digits < 0 || digits > 10) {
        return fail("round(...) keeps 0 to 10 digits.");
      }
      return roundTo(value, digits);
    }
    case "sum":
    case "average": {
      const numbers = columnNumbers(arg(0), node.args[0]!, scope);
      if (isFormulaError(numbers)) return numbers;
      const total = numbers.reduce((a, b) => a + b, 0);
      if (node.name === "sum") return total;
      return numbers.length ? total / numbers.length : null;
    }
    case "count": {
      const value = arg(0);
      if (isFormulaError(value)) return value;
      if (isCells(value)) {
        return value.cells.filter((c) => c !== null).length;
      }
      if (isOptions(value)) return value.options.length;
      return value === null ? 0 : fail("count(...) needs a table column.");
    }
    default: {
      // min and max: of a table column, or of the values given.
      const first = arg(0);
      if (node.args.length === 1 && isCells(first)) {
        const numbers = columnNumbers(first, node.args[0]!, scope);
        if (isFormulaError(numbers)) return numbers;
        if (!numbers.length) return null;
        return node.name === "min"
          ? Math.min(...numbers)
          : Math.max(...numbers);
      }
      const numbers: number[] = [];
      let empty = false;
      for (let i = 0; i < node.args.length; i += 1) {
        const value =
          i === 0 ? numberOf(first, node.args[0]!, scope) : numberArg(i);
        if (isFormulaError(value)) return value;
        if (value === null) empty = true;
        else numbers.push(value);
      }
      if (empty) return null;
      return node.name === "min" ? Math.min(...numbers) : Math.max(...numbers);
    }
  }
}
