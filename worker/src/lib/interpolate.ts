/** Any value a template variable can carry. */
export type TemplateValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | TemplateValue[]
  | { [key: string]: TemplateValue };

export type TemplateVariables = Record<string, TemplateValue>;

/** Thrown when a template's section tags are unbalanced or a filter is unknown. */
export class TemplateParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TemplateParseError";
  }
}

/**
 * Thrown when a well-formed template asks for more expansion than the budget
 * allows (see `MAX_SECTION_RENDERS`).
 *
 * Deliberately a subclass of `TemplateParseError`: every caller in the app
 * already catches that type and turns it into a 400 (or a `failed` sequence
 * step). A sibling type would escape all of them as an unhandled 500 — the
 * exact failure mode the depth caps exist to prevent.
 */
export class TemplateRenderError extends TemplateParseError {
  constructor(message: string) {
    super(message);
    this.name = "TemplateRenderError";
  }
}

/**
 * Escape the five characters that are significant in HTML text and in both
 * quoting styles for attribute values.
 *
 * This is one character stricter than the helper in `inbound-forward.ts`,
 * which omits `'` — single-quoted attributes are a real escape context in
 * email HTML, so a value landing in one must not be able to close it.
 */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * The one variable saasmail supplies itself. A template places its unsubscribe
 * link with `{{unsubscribe_url}}`; no caller passes a value for it.
 *
 * The real URL is signed per recipient and only exists at dispatch, long after
 * a template is rendered (a queued send is rendered once and delivered later).
 * So rendering resolves the name to `UNSUBSCRIBE_URL_PLACEHOLDER` — its own
 * canonical tag — and the send pipeline (`lib/send.ts`) swaps that for the
 * recipient's URL. Whatever form the author wrote (`{{unsubscribe_url?}}`,
 * inside a section, with a filter) leaves the renderer as the same literal.
 *
 * A caller that does pass `unsubscribe_url` still wins, as with any variable.
 */
export const UNSUBSCRIBE_URL_VARIABLE = "unsubscribe_url";
export const UNSUBSCRIBE_URL_PLACEHOLDER = "{{unsubscribe_url}}";

/** Bottom frame of every render: names resolved when nothing else supplies them. */
const BUILTIN_FRAME: TemplateVariables = {
  [UNSUBSCRIBE_URL_VARIABLE]: UNSUBSCRIBE_URL_PLACEHOLDER,
};

/** Value filters. Deliberately a fixed one-entry registry, not a pipeline. */
const FILTERS: Record<string, (s: string) => string> = {
  nl2br: (s) => s.replace(/\r\n|\r|\n/g, "<br>"),
};

/**
 * Filters whose output is HTML and which are therefore skipped in plain-text
 * render mode (see `InterpolateOptions.escape`). `nl2br` emits a `<br>` tag;
 * running it while rendering a Subject header would put the literal characters
 * `<br>` in front of the recipient. Skipping leaves the value's own newlines
 * intact, which is the closest thing to "no formatting applied".
 */
const HTML_ONLY_FILTERS = new Set(["nl2br"]);

export type Token =
  | { kind: "text"; value: string }
  | {
      kind: "var";
      name: string;
      raw: boolean;
      optional: boolean;
      filters: string[];
      source: string;
    }
  | {
      kind: "open";
      name: string;
      inverted: boolean;
      optional: boolean;
      source: string;
    }
  | { kind: "close"; name: string; source: string };

/*
 * Tag grammar, as two fully separate alternatives rather than one pattern
 * with independently-optional third braces: a strict `{{{...}}}` raw form
 * and a strict `{{...}}` form. Each requires an exact, matching brace count
 * on both ends. In order within each: an optional `#`/`^`/`/` sigil, the
 * name (word characters, or a bare `.` for the current item), an optional
 * `?` marking it optional, and zero or more `|filter` clauses.
 *
 * Keeping the two forms from sharing a group means a lone extra `{` or `}`
 * sitting next to a *different* tag can no longer get folded into that
 * tag's brace count (an earlier single-pattern version did this, matching
 * `{{{` + `name` + `}}` as a bogus "almost raw" tag).
 *
 * This does NOT reproduce the legacy flat-regex reading of 3+ consecutive
 * braces, and cannot: the legacy renderer had no raw syntax, so it read
 * `{{{name}}}` as literal `{` + tag `{{name}}` + literal `}`. Supporting
 * `{{{raw}}}` means this tokenizer reads the same input as one raw tag
 * instead. Those two readings are mutually exclusive by construction —
 * any template with a 3+ brace run necessarily changes meaning under the
 * new syntax. That divergence is intentional and documented; see the
 * "brace-run behavior" tests in interpolate-compat.test.ts for exactly
 * what the new tokenizer does on inputs like `{{{name}}}` and
 * `{{{{name}}}}`, and the differential fuzz in the same file for why it
 * excludes 3+ brace runs from the legacy-identity check instead of
 * asserting a property the feature deliberately breaks.
 *
 * A name is `\w+` or a bare `.`, with NO whitespace anywhere inside the tag —
 * not between the braces and the sigil, the sigil and the name, the name and
 * `?`/`|`/the closing braces. That is deliberately as strict as the legacy
 * `/\{\{(\w+)\}\}/g`, which left `{{ spaced }}`, `{{dotted.name}}`, and
 * `{{not-a-var}}` alone as literal text. Being laxer would silently promote
 * prose like `{{ note }}` in a stored template into a REQUIRED variable and
 * start rejecting sends for a name the caller never heard of, and would read
 * `{{user.name}}` as a flat key literally named `"user.name"` rather than the
 * Mustache path it looks like. Neither is worth the convenience; anything
 * that does not match survives as text exactly as it did before the rewrite.
 */
const TAG =
  /\{\{\{([#^/]?)(\w+|\.)(\?)?((?:\|\w+)*)\}\}\}|\{\{([#^/]?)(\w+|\.)(\?)?((?:\|\w+)*)\}\}/g;

export function tokenize(template: string): Token[] {
  const tokens: Token[] = [];
  let lastIndex = 0;
  TAG.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TAG.exec(template)) !== null) {
    const [
      source,
      rawSigil,
      rawName,
      rawOptional,
      rawFilterClause,
      plainSigil,
      plainName,
      plainOptional,
      plainFilterClause,
    ] = match;

    const raw = rawName !== undefined;
    const sigil = raw ? rawSigil : plainSigil;
    const name = raw ? rawName : plainName;
    const optional = raw ? rawOptional : plainOptional;
    const filterClause = raw ? rawFilterClause : plainFilterClause;

    if (match.index > lastIndex) {
      tokens.push({
        kind: "text",
        value: template.slice(lastIndex, match.index),
      });
    }
    lastIndex = match.index + source.length;

    if (sigil === "/") {
      tokens.push({ kind: "close", name, source });
      continue;
    }
    if (sigil === "#" || sigil === "^") {
      tokens.push({
        kind: "open",
        name,
        inverted: sigil === "^",
        optional: Boolean(optional),
        source,
      });
      continue;
    }

    // The clause is a run of `|name` with no whitespace, so splitting is
    // enough; the leading empty segment is what `filter(Boolean)` drops.
    const filters = (filterClause ?? "").split("|").filter(Boolean);
    for (const f of filters) {
      // `hasOwn`, not `in`: `in` walks the prototype chain, so `|toString` or
      // `|__defineGetter__` would pass validation and then be CALLED as a
      // filter — rendering `[object Object]` into an email, or throwing a
      // TypeError from `applyFilters`, which is outside every caller's
      // TemplateParseError handling and escapes as an unhandled 500.
      if (!hasOwn(FILTERS, f)) {
        throw new TemplateParseError(
          `Unknown filter "${f}" in ${source}. Available filters: ${Object.keys(FILTERS).join(", ")}.`,
        );
      }
    }

    tokens.push({
      kind: "var",
      name,
      raw,
      optional: Boolean(optional),
      filters,
      source,
    });
  }

  if (lastIndex < template.length) {
    tokens.push({ kind: "text", value: template.slice(lastIndex) });
  }
  return tokens;
}

/** Apply a tag's filters to an already-escaped (or deliberately raw) value. */
function applyFilters(
  value: string,
  filters: string[],
  escape: boolean,
): string {
  return filters.reduce(
    (acc, f) => (!escape && HTML_ONLY_FILTERS.has(f) ? acc : FILTERS[f](acc)),
    value,
  );
}

/** A scope frame in the context stack. */
type Frame = TemplateValue;

interface Lookup {
  found: boolean;
  value: TemplateValue;
}

/**
 * Resolve a name against the context stack, innermost frame first, so a
 * section body can reference both its own item's fields and top-level values.
 *
 * Membership is `hasOwn`, not `in`: `in` walks the prototype chain, so
 * `{{constructor}}` / `{{toString}}` / `{{hasOwnProperty}}` would resolve to
 * built-in functions nobody supplied. Section frames come straight from
 * caller-supplied JSON, so this is the only line keeping inherited members out.
 */
function hasOwn(obj: object, name: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, name);
}

function lookup(stack: Frame[], name: string): Lookup {
  if (name === ".") {
    return { found: stack.length > 0, value: stack[stack.length - 1] };
  }
  for (let i = stack.length - 1; i >= 0; i--) {
    const frame = stack[i];
    if (
      frame &&
      typeof frame === "object" &&
      !Array.isArray(frame) &&
      hasOwn(frame, name)
    ) {
      return {
        found: true,
        value: (frame as Record<string, TemplateValue>)[name],
      };
    }
  }
  return { found: false, value: undefined };
}

function stringify(value: TemplateValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return "";
  return String(value);
}

/**
 * Maximum number of section-body renders in one `interpolate` call.
 *
 * `MAX_SECTION_DEPTH` bounds how deeply a template nests and
 * `MAX_VARIABLE_DEPTH` bounds how deeply the payload nests, but neither
 * bounds the *product* of the two. Nesting a section inside itself is the
 * pathological case: the inner `{{#items}}` cannot resolve against the item
 * frame, so `lookup` falls back to the same top-level array and iterates it
 * again — work grows as N^depth while the template stays a few hundred bytes
 * and the payload stays flat. A 20-element array nested 8 deep asks for
 * 2.6e10 renders; the isolate dies well before that, and on the sequence path
 * the queue retries and burns the CPU again.
 *
 * The cap is on total body renders across the whole call rather than per
 * section, since a template can also blow up by breadth. 20,000 is far above
 * anything real — a 1,000-row invoice table is 1,000 — and costs about a
 * millisecond when legitimately reached.
 */
export const MAX_SECTION_RENDERS = 20_000;

/** Render-time settings threaded down the tree. */
interface RenderContext {
  /** HTML-escape substituted values. False for plain-text output. */
  escape: boolean;
  /** True while rendering any section body; governs what an unresolved name RENDERS. */
  inSection: boolean;
  /**
   * True once an enclosing section has pushed a new scope frame — that is,
   * once names are being resolved against a per-item context.
   *
   * It changes what an unresolved variable does. Where no frame has been
   * pushed, an unfound name survives as its own source text and is recorded
   * in `missing`, because it can only ever have come from the top level and
   * a caller simply failed to supply it. Under a pushed frame it is the
   * opposite: the name resolves per item, items legitimately differ in which
   * optional fields they carry, and emitting the source would mail a literal
   * `{{note}}` to a customer. There, unfound renders empty.
   *
   * This is deliberately *not* "are we inside a section". An inverted section
   * pushes no frame, and neither does a truthy scalar one, so their bodies
   * are plain top-level lookups; treating them as per-item was how
   * `{{^has_orders}}Hi {{first_name}}{{/has_orders}}` came to mail "Hi ,"
   * with the send reported successful.
   */
  scoped: boolean;
  /**
   * Names that resolved nowhere while no frame was pushed. `renderTemplate`
   * turns a non-empty set into a failed send; `interpolate` on its own leaves
   * it unread, which is what keeps the sequence path's lax behavior intact.
   */
  missing: Set<string>;
  /** Remaining section-body renders; shared across the whole call. */
  budget: { left: number };
}

function renderNodes(
  nodes: Node[],
  stack: Frame[],
  ctx: RenderContext,
): string {
  let out = "";
  for (const node of nodes) {
    if (node.kind === "text") {
      out += node.value;
      continue;
    }
    if (node.kind === "var") {
      const { found, value } = lookup(stack, node.name);
      if (!found) {
        // Two separate decisions, deliberately kept apart.
        //
        // What to RENDER is unchanged: optional tags and anything inside a
        // section collapse to nothing, so the empty-state pattern never mails
        // a literal `{{empty_msg}}`; a top-level name survives as its source
        // as the debugging signal it has always been.
        //
        // Whether it is a caller ERROR is the new part, and turns on
        // `scoped` rather than `inSection` — see `RenderContext.scoped`. A
        // name under an inverted or truthy-scalar section resolved against
        // the top level and simply was not supplied, so it is recorded even
        // though it still renders empty.
        if (!node.optional && !ctx.scoped) ctx.missing.add(node.name);
        out += node.optional || ctx.inSection ? "" : node.source;
        continue;
      }
      const text =
        node.raw || !ctx.escape
          ? stringify(value)
          : escapeHtml(stringify(value));
      out += applyFilters(text, node.filters, ctx.escape);
      continue;
    }
    out += renderSection(node, stack, ctx);
  }
  return out;
}

/**
 * A section's value decides whether its body renders, and how many times.
 * Arrays are the interesting case: non-empty arrays iterate, empty arrays are
 * falsy — which is what makes `{{^items}}` a usable "nothing here yet" branch.
 */
function isTruthy(value: TemplateValue): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (value === null || value === undefined) return false;
  if (typeof value === "object") return true;
  return Boolean(value);
}

function renderSection(
  node: Extract<Node, { kind: "section" }>,
  stack: Frame[],
  ctx: RenderContext,
): string {
  const { value } = lookup(stack, node.name);
  const truthy = isTruthy(value);

  /** Charge one body render against the shared budget. */
  const spend = () => {
    if (--ctx.budget.left < 0) {
      throw new TemplateRenderError(
        `Template expanded past the ${MAX_SECTION_RENDERS}-render limit at {{#${node.name}}} — a section nested inside itself re-iterates the same value at every level.`,
      );
    }
  };

  // Inside a section for rendering purposes (unresolved names collapse to
  // nothing) but NOT scoped, which stays false until a frame is actually
  // pushed. Inverted and truthy-scalar sections render against the unchanged
  // stack, so their bodies are plain top-level lookups.
  const inner: RenderContext = ctx.inSection
    ? ctx
    : { ...ctx, inSection: true };
  const scopedInner: RenderContext = inner.scoped
    ? inner
    : { ...inner, scoped: true };

  if (node.inverted) {
    if (truthy) return "";
    spend();
    return renderNodes(node.children, stack, inner);
  }
  if (!truthy) return "";

  if (Array.isArray(value)) {
    return value
      .map((item) => {
        spend();
        return renderNodes(node.children, [...stack, item], scopedInner);
      })
      .join("");
  }
  if (value && typeof value === "object") {
    spend();
    return renderNodes(node.children, [...stack, value], scopedInner);
  }
  spend();
  return renderNodes(node.children, stack, inner);
}

export interface InterpolateOptions {
  /**
   * HTML-escape substituted values. Defaults to true.
   *
   * Set false for plain-text output. A Subject header is plain text, not
   * HTML: escaping it would mail a literal `O&#39;Brien` to a recipient
   * whose name is `O'Brien`. In this mode `{{key}}` and `{{{key}}}` are
   * equivalent, and HTML-emitting filters such as `nl2br` are skipped.
   */
  escape?: boolean;
  /**
   * Collects names that resolved nowhere outside a per-item frame. Supplied
   * by `renderTemplate` so it can fail the send; callers that want the lax
   * render (the sequence path) simply omit it.
   */
  collectMissing?: Set<string>;
  /**
   * Shares one render budget across several `interpolate` calls, so a subject
   * and body rendered for the same send cannot each spend the full cap.
   */
  budget?: { left: number };
}

/**
 * Render a template against a set of variables.
 *
 * Values are HTML-escaped by default; `{{{name}}}` opts a value out for
 * pre-rendered HTML chunks, and `{ escape: false }` opts the whole render out
 * for plain-text destinations. Escaping applies to substituted values only —
 * the template's own markup and prose pass through untouched.
 */
export function interpolate(
  template: string,
  variables: TemplateVariables,
  options: InterpolateOptions = {},
): string {
  // Built-ins sit beneath the caller's variables, so a supplied value shadows
  // them and `{{.}}` at the top level still resolves to `variables`.
  return renderNodes(parse(template), [BUILTIN_FRAME, variables], {
    escape: options.escape !== false,
    inSection: false,
    scoped: false,
    missing: options.collectMissing ?? new Set<string>(),
    budget: options.budget ?? { left: MAX_SECTION_RENDERS },
  });
}

export interface TemplateAnalysis {
  /** Names the caller must supply or the send fails. */
  required: string[];
  /** Names that render empty when absent. */
  optional: string[];
  /** Sections and the names their bodies reference, for the editor and API. */
  sections: Array<{ name: string; inverted: boolean; variables: string[] }>;
}

/**
 * Describe what a template needs.
 *
 * The split matters: a name inside a section body resolves against the section
 * item at render time, so it is NOT something the caller supplies at the top
 * level. Reporting those as required would fail every send that uses a section.
 *
 * A regular `{{#items}}` IS required — absent, it renders nothing and a digest
 * goes out silently empty. An inverted `{{^items}}` is not, since handling
 * absence is its purpose. `{{#items?}}` opts a regular section out.
 */
export function analyzeTemplate(...sources: string[]): TemplateAnalysis {
  const required = new Set<string>();
  const optional = new Set<string>();
  // Keyed by name so the same section appearing in multiple sources (e.g. a
  // subject and body both using {{#items}}) merges into one entry instead of
  // being reported twice. A Map preserves insertion order, so output stays
  // stable by first appearance.
  const sectionsByName = new Map<
    string,
    TemplateAnalysis["sections"][number]
  >();

  /**
   * Names nobody has to pass: `.` is the current item, and a built-in is
   * filled in by saasmail. Neither belongs in what a template "needs".
   */
  const isSupplied = (name: string) =>
    name === "." || hasOwn(BUILTIN_FRAME, name);

  /** Collect names referenced anywhere beneath a section, at any depth. */
  function collectInner(nodes: Node[], into: Set<string>): void {
    for (const node of nodes) {
      if (node.kind === "var") {
        if (!isSupplied(node.name)) into.add(node.name);
      } else if (node.kind === "section") {
        if (!isSupplied(node.name)) into.add(node.name);
        collectInner(node.children, into);
      }
    }
  }

  function walkTopLevel(nodes: Node[]): void {
    for (const node of nodes) {
      if (node.kind === "text") continue;
      if (node.kind === "var") {
        if (isSupplied(node.name)) continue;
        (node.optional ? optional : required).add(node.name);
        continue;
      }
      // `{{#.}}` iterates the current item, exactly as `{{.}}` renders it —
      // there is no top-level name to supply, so requiring "." would make the
      // template permanently unsendable.
      // The same goes for a built-in: saasmail supplies it, the caller does not.
      if (!isSupplied(node.name)) {
        (node.inverted || node.optional ? optional : required).add(node.name);
      }
      const inner = new Set<string>();
      collectInner(node.children, inner);

      const existing = sectionsByName.get(node.name);
      if (existing) {
        // A name used as both `{{^items}}` and `{{#items}}` is only an
        // absence branch if EVERY occurrence is inverted — mirroring the way
        // `required` wins over `optional` below. Keeping the first-seen flag
        // would report a required section as an optional empty-state branch
        // whenever the author wrote the empty-state half first.
        existing.inverted = existing.inverted && node.inverted;
        for (const v of inner) {
          if (!existing.variables.includes(v)) existing.variables.push(v);
        }
      } else {
        sectionsByName.set(node.name, {
          name: node.name,
          inverted: node.inverted,
          variables: Array.from(inner),
        });
      }
    }
  }

  for (const source of sources) walkTopLevel(parse(source));

  // A name that is required somewhere is required overall.
  for (const name of required) optional.delete(name);

  return {
    required: Array.from(required),
    optional: Array.from(optional),
    sections: Array.from(sectionsByName.values()),
  };
}

export type RenderTemplateResult =
  | { ok: true; subject: string; bodyHtml: string }
  | {
      ok: false;
      missingVariables: string[];
      requiredVariables: string[];
      parseError?: string;
    };

/**
 * Validate that every required variable was supplied, then render.
 *
 * Missing variables are reported rather than silently left as `{{token}}` so
 * callers fail the send instead of mailing a half-rendered template.
 */
export function renderTemplate(
  template: { subject: string; bodyHtml: string },
  variables: TemplateVariables,
): RenderTemplateResult {
  let analysis: TemplateAnalysis;
  try {
    analysis = analyzeTemplate(template.subject, template.bodyHtml);
  } catch (err) {
    if (err instanceof TemplateParseError) {
      return {
        ok: false,
        missingVariables: [],
        requiredVariables: [],
        parseError: err.message,
      };
    }
    throw err;
  }

  const requiredVariables = analysis.required;
  // `hasOwn`, not `in`: `in` would count inherited members like `constructor`
  // as "supplied" and let a send proceed with a variable nobody passed.
  const missingVariables = requiredVariables.filter(
    (v) => !Object.prototype.hasOwnProperty.call(variables, v),
  );
  if (missingVariables.length > 0) {
    return { ok: false, missingVariables, requiredVariables };
  }

  // A name that is required and is never used as a section is only ever
  // substituted as `{{name}}`, where `stringify` renders an object or array
  // as "". Before the payload schema widened, the flat string record made
  // that unrepresentable; now it parses cleanly and mails a blank, so the
  // shape has to be checked here or not at all.
  const sectionNames = new Set(analysis.sections.map((s) => s.name));
  const wrongShape = requiredVariables.filter(
    (v) =>
      !sectionNames.has(v) &&
      typeof variables[v] === "object" &&
      variables[v] !== null,
  );
  if (wrongShape.length > 0) {
    return {
      ok: false,
      missingVariables: [],
      requiredVariables,
      parseError: `${wrongShape.map((v) => `{{${v}}}`).join(", ")} ${wrongShape.length === 1 ? "expects" : "expect"} a text value, but an object or array was supplied — it would render as nothing.`,
    };
  }

  // One budget for the pair: a send should not be able to spend the cap twice
  // by splitting the work between subject and body.
  const budget = { left: MAX_SECTION_RENDERS };
  const collectMissing = new Set<string>();
  let subject: string;
  let bodyHtml: string;
  try {
    // The subject is a plain-text header, not HTML — rendering it through the
    // escaping path would put `&amp;` and `&#39;` in front of a recipient.
    subject = interpolate(template.subject, variables, {
      escape: false,
      collectMissing,
      budget,
    });
    bodyHtml = interpolate(template.bodyHtml, variables, {
      collectMissing,
      budget,
    });
  } catch (err) {
    if (err instanceof TemplateParseError) {
      return {
        ok: false,
        missingVariables: [],
        requiredVariables,
        parseError: err.message,
      };
    }
    throw err;
  }

  // Names that resolved nowhere while no per-item frame was in scope. These
  // are invisible to `analyzeTemplate` — it cannot tell statically whether a
  // section will push a frame — so this is the only place they surface.
  if (collectMissing.size > 0) {
    return {
      ok: false,
      missingVariables: Array.from(collectMissing),
      requiredVariables,
    };
  }

  return { ok: true, subject, bodyHtml };
}

export type Node =
  | { kind: "text"; value: string }
  | {
      kind: "var";
      name: string;
      raw: boolean;
      optional: boolean;
      filters: string[];
      source: string;
    }
  | {
      kind: "section";
      name: string;
      inverted: boolean;
      optional: boolean;
      children: Node[];
    };

/**
 * Maximum section nesting depth.
 *
 * `parse` itself is iterative, but rendering and `analyzeTemplate`'s inner
 * collection both recurse once per level, so an arbitrarily deep template
 * would overflow the stack — a `RangeError` escaping as an unhandled 500 from
 * `/variables` or a send, and workerd's stack is smaller than Node's. Nothing
 * validates a template's balance at save time, so an admin can store one.
 * Capping here turns that into a `TemplateParseError`, which every caller
 * already handles. Real templates nest a handful of levels; 64 is far beyond
 * anything hand-written.
 */
export const MAX_SECTION_DEPTH = 64;

/**
 * Fold the token stream into a tree.
 *
 * Unbalanced or mismatched section tags are a parse error rather than a
 * best-effort render: silently mis-nesting would produce a plausible-looking
 * email with the wrong content, which is worse than a failed send.
 */
export function parse(template: string): Node[] {
  const root: Node[] = [];
  const stack: Array<{
    node: Extract<Node, { kind: "section" }>;
    source: string;
  }> = [];

  const currentChildren = () =>
    stack.length === 0 ? root : stack[stack.length - 1].node.children;

  for (const token of tokenize(template)) {
    switch (token.kind) {
      case "text":
      case "var":
        currentChildren().push(token);
        break;
      case "open": {
        if (stack.length >= MAX_SECTION_DEPTH) {
          throw new TemplateParseError(
            `Sections nested too deeply at ${token.source} — the limit is ${MAX_SECTION_DEPTH} levels.`,
          );
        }
        const node: Extract<Node, { kind: "section" }> = {
          kind: "section",
          name: token.name,
          inverted: token.inverted,
          optional: token.optional,
          children: [],
        };
        currentChildren().push(node);
        stack.push({ node, source: token.source });
        break;
      }
      case "close": {
        const open = stack.pop();
        if (!open) {
          throw new TemplateParseError(
            `Unexpected ${token.source} — no section is open here.`,
          );
        }
        if (open.node.name !== token.name) {
          throw new TemplateParseError(
            `${token.source} does not match the open section ${open.source}.`,
          );
        }
        break;
      }
    }
  }

  if (stack.length > 0) {
    throw new TemplateParseError(
      `Unclosed section ${stack[stack.length - 1].source} — add a matching {{/${stack[stack.length - 1].node.name}}}.`,
    );
  }

  return root;
}
