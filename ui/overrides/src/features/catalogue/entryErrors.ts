/**
 * Readable, per-field errors for a list entry (G2R-810).
 *
 * - checkEntryAttributes: checks an entry's fields against the list's schema before saving, so the
 *   person sees what to fix without a round trip. It refuses only what the server refuses.
 * - explainSaveError: turns the API's message (e.g. "value 'DESS': attributes invalid at (root):
 *   Additional properties are not allowed ('certification_status' was unexpected) (G2P-CAT-400)")
 *   into "Certification Status: ..." problems naming the field by its title.
 *
 * Pure functions (no React), so tests/ui can run them with node.
 */

type Prop = Record<string, unknown>;
type Schema = { properties?: Record<string, Prop>; required?: string[] } | Record<string, unknown> | null | undefined;

/** One problem: `field` is a schema property, "value_code" or "display" (the dialog's own fields), or null. */
export type FieldProblem = { field: string | null; label: string; message: string };

const OWN_LABELS: Record<string, string> = {
    value_code: "Code",
    display: "Label",
    certification_status: "Certification Status",
    mds_id: "ID",
};

function props(schema: Schema): Record<string, Prop> {
    const p = schema && typeof schema === "object" ? (schema as { properties?: unknown }).properties : null;
    return p && typeof p === "object" ? (p as Record<string, Prop>) : {};
}

function requiredOf(schema: Schema): string[] {
    const r = schema && typeof schema === "object" ? (schema as { required?: unknown }).required : null;
    return Array.isArray(r) ? r.filter((x): x is string => typeof x === "string") : [];
}

function humanize(name: string): string {
    const s = name.replace(/[_-]+/g, " ").trim();
    return s ? s[0].toUpperCase() + s.slice(1) : name;
}

/** The field's title in the schema, else a known label, else its name made readable. */
export function fieldLabel(schema: Schema, name: string): string {
    const title = props(schema)[name]?.title;
    if (typeof title === "string" && title.trim()) return title.trim();
    return OWN_LABELS[name] ?? humanize(name);
}

function listRef(prop: Prop | undefined): string | null {
    if (!prop) return null;
    if (typeof prop["x-list-ref"] === "string") return prop["x-list-ref"] as string;
    const items = prop.items as Prop | undefined;
    return items && typeof items["x-list-ref"] === "string" ? (items["x-list-ref"] as string) : null;
}

function typesOf(prop: Prop): string[] {
    const t = prop.type;
    return (Array.isArray(t) ? t : t === undefined ? [] : [t]).filter((x): x is string => typeof x === "string" && x !== "null");
}

const TYPE_WORDS: Record<string, string> = {
    integer: "a whole number",
    number: "a number",
    string: "text",
    boolean: "Yes or No",
    array: "a list",
    object: "a group of values",
};

/** Whether a value has a JSON Schema type, as python-jsonschema (Draft 2020-12) decides it. */
function hasType(v: unknown, type: string): boolean {
    switch (type) {
        case "null":
            return v === null;
        case "boolean":
            return typeof v === "boolean";
        case "integer":
            return typeof v === "number" && Number.isInteger(v);
        case "number":
            return typeof v === "number" && Number.isFinite(v);
        case "string":
            return typeof v === "string";
        case "array":
            return Array.isArray(v);
        case "object":
            return typeof v === "object" && v !== null && !Array.isArray(v);
        default:
            return true; // a type this check does not know is left to the server
    }
}

function show(v: unknown): string {
    return typeof v === "string" ? v : JSON.stringify(v);
}

/**
 * Problems with an entry's fields, checked against the list's schema before saving: a required
 * field that is missing, a value of none of the allowed types, a number out of range, a text too
 * short or too long, a value outside the allowed list.
 *
 * The server's JSON Schema check (python-jsonschema) stays the authority: this refuses only what
 * it refuses too, so a save the API would accept is never blocked. Hence: "required" means the
 * field is absent ([] and "" are present); a union type accepts any of its types; text length is
 * counted in code points, as Python's len() does; `pattern` is not checked here, because browser
 * and Python regular expressions differ, and the server's message for it is explained instead
 * (explainSaveError). Fields named in `skip` are not checked (the dialog sets them itself).
 */
export function checkEntryAttributes(schema: Schema, attrs: Record<string, unknown>, skip: string[] = []): FieldProblem[] {
    const out: FieldProblem[] = [];
    const required = new Set(requiredOf(schema));
    for (const [name, prop] of Object.entries(props(schema))) {
        if (skip.includes(name) || !prop || typeof prop !== "object") continue;
        const label = fieldLabel(schema, name);
        const add = (message: string) => out.push({ field: name, label, message });
        const v = attrs[name];
        if (v === undefined) {
            if (required.has(name)) add("is required");
            continue;
        }
        const types = typesOf(prop);
        const nullable = Array.isArray(prop.type) && prop.type.includes("null");
        if (types.length && !types.some((t) => hasType(v, t)) && !(nullable && v === null)) {
            const words = types.map((t) => TYPE_WORDS[t] ?? t);
            add(`must be ${words.join(" or ")}`);
            continue;
        }
        const scalar = v === null || typeof v !== "object";
        if (Array.isArray(prop.enum) && scalar && !prop.enum.some((e) => e === v)) {
            add(`must be one of: ${prop.enum.map(show).join(", ")}`);
            continue;
        }
        if (typeof v === "number") {
            if (typeof prop.minimum === "number" && v < prop.minimum) add(`must be at least ${prop.minimum}`);
            else if (typeof prop.maximum === "number" && v > prop.maximum) add(`must be at most ${prop.maximum}`);
        } else if (typeof v === "string") {
            const length = Array.from(v).length; // code points, like Python's len()
            if (typeof prop.minLength === "number" && length < prop.minLength) {
                add(`must be at least ${prop.minLength} characters`);
            } else if (typeof prop.maxLength === "number" && length > prop.maxLength) {
                add(`must be at most ${prop.maxLength} characters`);
            }
        }
    }
    return out;
}

/** Explains one jsonschema message (python-jsonschema wording) for the field it is about. */
function explainSchemaMessage(schema: Schema, field: string, msg: string): string {
    const prop = props(schema)[field] ?? {};
    let m: RegExpMatchArray | null;
    if ((m = msg.match(/is not of type '(\w+)'/))) return `must be ${TYPE_WORDS[m[1]] ?? m[1]}`;
    if ((m = msg.match(/is less than (?:or equal to )?the minimum of (.+)$/))) return `must be at least ${m[1]}`;
    if ((m = msg.match(/is greater than (?:or equal to )?the maximum of (.+)$/))) return `must be at most ${m[1]}`;
    if ((m = msg.match(/is not one of \[([\s\S]*)\]$/))) return `must be one of: ${m[1].replace(/'/g, "")}`;
    if (/is too long$/.test(msg)) {
        return typeof prop.maxLength === "number" ? `must be at most ${prop.maxLength} characters` : "is too long";
    }
    if (/is too short$|should be non-empty$/.test(msg)) {
        return typeof prop.minLength === "number" ? `must be at least ${prop.minLength} characters` : "cannot be empty";
    }
    if (/does not match /.test(msg)) return "is not in the expected format";
    return msg;
}

/**
 * The API's error for a saved entry, as problems naming each field by its title. A message that is
 * not about a field comes back as one problem with field null and the message without its code.
 */
export function explainSaveError(raw: string, schema: Schema): FieldProblem[] {
    const text = raw.replace(/\s*\(G2P-[A-Z]+-\d+\)\s*$/, "").trim();
    let m: RegExpMatchArray | null;

    // value 'X': attributes invalid at <path>: <jsonschema message>
    if ((m = text.match(/^value '[^']*': attributes invalid at ([\s\S]+?): ([\s\S]*)$/))) {
        const [, where, msg] = m;
        if (where === "(root)") {
            const req = msg.match(/^'([^']+)' is a required property$/);
            if (req) return [{ field: req[1], label: fieldLabel(schema, req[1]), message: "is required" }];
            const extra = msg.match(/^Additional properties are not allowed \(([\s\S]+) (?:was|were) unexpected\)$/);
            if (extra) {
                const names = Array.from(extra[1].matchAll(/'([^']+)'/g), (x) => x[1]);
                return names.map((n) => ({
                    field: n,
                    label: fieldLabel(schema, n),
                    message:
                        "is not one of this catalogue's fields, so it cannot be saved. Add it under Add Fields & Rules, or ask an administrator.",
                }));
            }
            return [{ field: null, label: "", message: msg }];
        }
        const field = where.split("/")[0];
        return [{ field, label: fieldLabel(schema, field), message: explainSchemaMessage(schema, field, msg) }];
    }

    // value 'X': ['A', 'B'] are not values of list CROP_CATEGORY (version 3, in effect now)[; hint]
    if ((m = text.match(/^value '[^']*': (\[[\s\S]*?\]) are not values of list (\S+) \(([^)]*)\)([\s\S]*)$/))) {
        const [, codes, list, , hint] = m;
        const fields = Object.entries(props(schema)).filter(([, p]) => listRef(p) === list).map(([n]) => n);
        const message = `${codes.replace(/'/g, "")} ${codes.includes(",") ? "are" : "is"} not in the published ${list} list${
            hint ? ` (${hint.replace(/^;\s*/, "")})` : ". Pick a value from the list"
        }`;
        if (fields.length) return fields.map((f) => ({ field: f, label: fieldLabel(schema, f), message }));
        return [{ field: null, label: "", message }];
    }

    // value 'X': referenced list R has no published version in effect ... / does not exist
    if ((m = text.match(/^value '[^']*': referenced list (\S+) ([\s\S]*)$/))) {
        const [, list, rest] = m;
        const fields = Object.entries(props(schema)).filter(([, p]) => listRef(p) === list).map(([n]) => n);
        const message = `refers to the ${list} list, which ${rest}`;
        if (fields.length) return fields.map((f) => ({ field: f, label: fieldLabel(schema, f), message }));
        return [{ field: null, label: "", message: `The ${list} list ${rest}` }];
    }

    if ((m = text.match(/^value_code (\S+) is already used (?:by value \S+|in this list)$/))) {
        return [{ field: "value_code", label: "Code", message: `${m[1]} is already used by another entry. Use a different code.` }];
    }
    if (/^display is required for new value /.test(text)) {
        return [{ field: "display", label: "Label", message: "is required" }];
    }
    if (/^value_code is required$/.test(text)) {
        return [{ field: "value_code", label: "Code", message: "is required" }];
    }
    return [{ field: null, label: "", message: text }];
}

/** "Label: message" for a problem (or just the message when it is not about one field). */
export function problemText(p: FieldProblem): string {
    return p.label ? `${p.label} ${p.message}` : p.message;
}

/**
 * Message for a new entry whose code another entry already has (G2R-814). The API's
 * upsert_draft_values matches an entry sent without a value_id by its code and updates that entry,
 * so the dialog must stop a new entry with a code in use instead of sending it: saving it would
 * overwrite (or bring back) the existing entry.
 */
export function duplicateCodeMessage(code: string, existing: { display?: string | null; status?: string | null }): string {
    const label = (existing.display ?? "").trim();
    const who = label && label !== code ? `"${label}"` : "another entry";
    const inactive = existing.status === "RETIRED" ? " (inactive)" : "";
    const what = existing.status === "RETIRED" ? "Use a different code, or make that entry active again" : "Use a different code, or edit that entry instead";
    return `Code ${code} is already used by ${who}${inactive}. ${what}.`;
}

/**
 * Label and Code problems of a new entry, for the "Please fix before saving" list (G2R-812).
 * They are also shown under their fields, but those sit at the top of a long dialog and are out of
 * view when the person presses Save at the bottom; the list next to Save must name them too.
 */
export function ownFieldProblems(labelMissing: boolean, codeMissing: boolean): FieldProblem[] {
    const out: FieldProblem[] = [];
    if (labelMissing) out.push({ field: "display", label: OWN_LABELS.display, message: "is required" });
    if (codeMissing) out.push({ field: "value_code", label: OWN_LABELS.value_code, message: "is required" });
    return out;
}
