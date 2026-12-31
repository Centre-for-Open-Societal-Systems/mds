/**
 * CSV parsing for the "Import CSV" dialog (CsvImportDialog.tsx).
 *
 * Kept free of React and "@/..." imports so tests/ui can run it directly with Node: the entry
 * check (catalogue/entryErrors.ts) is passed in by the caller, and only its types are imported.
 */

import type { FieldProblem } from "../catalogue/entryErrors";

export interface CsvImportValue {
    value_code: string;
    display?: string;
    parent_code?: string;
    sort_order?: number;
    status: string;
    attributes?: Record<string, unknown>;
}

const CODE_HEADERS = ["value_code", "code", "id", "key"];
const DISPLAY_HEADERS = ["display", "label", "name", "title"];
const PARENT_HEADERS = ["parent_code", "parent", "parent_id"];
const SORT_HEADERS = ["sort_order", "sort", "order"];

/**
 * Splits one CSV line into trimmed cells. Both `"` and `'` act as quote characters; only the
 * character that opened a quote closes it, so `"farmer's choice"` is one cell. A doubled quote
 * inside a quoted cell is one literal quote.
 */
export function parseCSVLine(line: string): string[] {
    const values: string[] = [];
    let current = "";
    let quote: string | null = null;
    for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (quote) {
            if (char !== quote) current += char;
            else if (line[i + 1] === quote) {
                current += char;
                i++;
            } else quote = null;
        } else if (char === '"' || char === "'") {
            quote = char;
        } else if (char === ",") {
            values.push(current.trim());
            current = "";
        } else {
            current += char;
        }
    }
    values.push(current.trim());
    return values;
}

/**
 * Turns CSV text into the `values` of an `upsert_draft_values` call.
 *
 * - Each line is one row; a cell cannot contain a line break.
 * - The code column (value_code / code / id / key) is required. Rows with an empty code are skipped.
 * - display / label / name / title, parent_code / parent / parent_id and sort_order / sort / order
 *   map to the value's own fields. Header matching ignores case and non-alphanumeric characters.
 * - Every other non-empty cell becomes an attribute, keyed by the header exactly as written. Numbers
 *   and booleans are converted when the list schema declares that type.
 * - sort_order defaults to the row number. Every row is imported as ACTIVE.
 *
 * Throws an Error with a user-facing message when the CSV cannot be imported.
 */
export function buildImportValues(
    csvText: string,
    schemaProps: Record<string, any> = {},
): CsvImportValue[] {
    const lines = csvText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);

    if (lines.length < 2) {
        throw new Error("CSV must have at least a header row and one data row.");
    }

    const rawHeaders = parseCSVLine(lines[0]);
    const headers = rawHeaders.map((h) => h.toLowerCase().replace(/[^a-z0-9_]/g, "_"));

    const codeIdx = headers.findIndex((h) => CODE_HEADERS.includes(h));
    const displayIdx = headers.findIndex((h) => DISPLAY_HEADERS.includes(h));
    const parentIdx = headers.findIndex((h) => PARENT_HEADERS.includes(h));
    const sortIdx = headers.findIndex((h) => SORT_HEADERS.includes(h));

    if (codeIdx === -1) {
        throw new Error(`CSV must have a "code" or "value_code" column. Headers found: ${rawHeaders.join(", ")}`);
    }

    const valuesToImport: CsvImportValue[] = [];

    for (let i = 1; i < lines.length; i++) {
        const cols = parseCSVLine(lines[i]);
        const code = cols[codeIdx]?.trim();
        if (!code) continue;

        const display = displayIdx !== -1 ? cols[displayIdx]?.trim() || code : code;
        const parentCode = parentIdx !== -1 ? cols[parentIdx]?.trim() || undefined : undefined;
        const sortOrder = sortIdx !== -1 && cols[sortIdx] ? Number(cols[sortIdx]) : i;

        // Collect extra fields into attributes
        const attributes: Record<string, unknown> = {};
        for (let c = 0; c < cols.length; c++) {
            if (c === codeIdx || c === displayIdx || c === parentIdx || c === sortIdx) continue;
            const colHeader = rawHeaders[c] || `col_${c}`;
            const rawVal = cols[c]?.trim();
            if (rawVal === undefined || rawVal === "") continue;

            // Match schema property type if defined
            const schemaDef = schemaProps[colHeader];
            if (schemaDef?.type === "number" || schemaDef?.type === "integer") {
                const num = Number(rawVal);
                attributes[colHeader] = isNaN(num) ? rawVal : num;
            } else if (schemaDef?.type === "boolean") {
                attributes[colHeader] = rawVal.toLowerCase() === "true" || rawVal === "1";
            } else {
                attributes[colHeader] = rawVal;
            }
        }

        valuesToImport.push({
            value_code: code,
            display,
            parent_code: parentCode,
            sort_order: isNaN(sortOrder) ? i : sortOrder,
            status: "ACTIVE",
            attributes: Object.keys(attributes).length > 0 ? attributes : undefined,
        });
    }

    if (valuesToImport.length === 0) {
        throw new Error("No valid data rows found in CSV.");
    }

    return valuesToImport;
}

// ---------------------------------------------------------------------------
// Import plan: schema check (lists with fields) or schema creation (fresh lists)
// ---------------------------------------------------------------------------

/** Fields the system manages; a CSV may leave them out. mds_id columns are ignored. */
const SYSTEM_FIELDS = new Set(["certification_status", "mds_id"]);

export interface CsvImportOptions {
    /** The list is a catalog: every row gets certification_status (UNCERTIFIED unless the CSV says otherwise). */
    isCatalog?: boolean;
    /** Schema property added for certification_status (the dialog passes CERTIFICATION_PROPERTY). */
    certificationProperty?: Record<string, any>;
}

/** A row of the CSV that will not be imported, and why. `line` is the line number in the file. */
export interface CsvRowProblem {
    line: number;
    code: string;
    problems: string[];
}

export interface CsvImportPlan {
    values: CsvImportValue[];
    /** The file line number of each value, in the same order as `values`. */
    lines: number[];
    /** Rows left out while reading the file (no code, no label, more cells than columns). */
    skipped: CsvRowProblem[];
    /** Schema to save into the draft before importing, when the list had no fields yet; else null. */
    createdSchema: Record<string, any> | null;
    /** Field names the rows carry (after mapping), for the confirmation message. */
    fields: string[];
}

function fieldKey(header: string): string {
    return header.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function inferType(samples: string[]): "string" | "integer" | "number" | "boolean" {
    const vals = samples.filter((v) => v !== "");
    if (vals.length === 0) return "string";
    if (vals.every((v) => /^(true|false)$/i.test(v))) return "boolean";
    if (vals.every((v) => /^-?(0|[1-9]\d*)$/.test(v))) return "integer";
    if (vals.every((v) => /^-?(0|[1-9]\d*)(\.\d+)?$/.test(v))) return "number";
    return "string";
}

const TRUE_WORDS = ["true", "yes", "1"];
const FALSE_WORDS = ["false", "no", "0"];

/**
 * A cell as the field's type. A cell that is not of that type stays text, so the row check
 * (checkEntryAttributes) reports it instead of a wrong value being saved.
 */
function typedValue(raw: string, def: any): unknown {
    if (def?.type === "number" || def?.type === "integer") {
        const num = Number(raw);
        return Number.isNaN(num) ? raw : num;
    }
    if (def?.type === "boolean") {
        const word = raw.toLowerCase();
        if (TRUE_WORDS.includes(word)) return true;
        if (FALSE_WORDS.includes(word)) return false;
        return raw;
    }
    return raw;
}

function matchCert(raw: string, def: any): string {
    const enumVals: string[] = Array.isArray(def?.enum) ? def.enum.filter((e: unknown) => typeof e === "string") : [];
    const hit = enumVals.find((e) => e.toLowerCase() === raw.toLowerCase());
    return hit ?? raw.toUpperCase();
}

/**
 * Checks the CSV against the list and prepares the import.
 *
 * - List WITH fields (its schema declares at least one field besides the system fields): the
 *   CSV's field columns must be exactly the schema's fields. Any column not in the schema, or any
 *   schema field missing from the CSV, stops the import. certification_status may be left out.
 * - List WITHOUT fields (fresh list): the CSV's columns become the schema. Column names are turned
 *   into field keys (lower case, "_" between words, the header kept as the title) and the type is
 *   guessed from the values (integer, number, true/false, else text). `createdSchema` is returned
 *   for the caller to save into the draft first.
 * - Catalogs: every row gets certification_status; rows without one are UNCERTIFIED.
 */
export function planCsvImport(
    csvText: string,
    schema: Record<string, any> | null | undefined,
    options: CsvImportOptions = {},
): CsvImportPlan {
    // Non-blank lines with their line number in the file, so problems can name the line.
    const numbered = csvText
        .split(/\r?\n/)
        .map((text, i) => ({ text: text.trim(), no: i + 1 }))
        .filter((l) => l.text);
    if (numbered.length < 2) throw new Error("CSV must have at least a header row and one data row.");

    const rawHeaders = parseCSVLine(numbered[0].text);
    const norm = rawHeaders.map((h) => h.toLowerCase().replace(/[^a-z0-9_]/g, "_"));
    const codeIdx = norm.findIndex((h) => CODE_HEADERS.includes(h));
    const displayIdx = norm.findIndex((h) => DISPLAY_HEADERS.includes(h));
    const parentIdx = norm.findIndex((h) => PARENT_HEADERS.includes(h));
    const sortIdx = norm.findIndex((h) => SORT_HEADERS.includes(h));
    if (codeIdx === -1) {
        throw new Error(`CSV must have a "code" or "value_code" column. Headers found: ${rawHeaders.join(", ")}`);
    }
    const dataLines = numbered.slice(1);
    const rows = dataLines.map((l) => parseCSVLine(l.text));

    const props: Record<string, any> =
        schema && typeof schema.properties === "object" && schema.properties ? { ...schema.properties } : {};
    const realSchemaFields = Object.keys(props).filter((k) => !SYSTEM_FIELDS.has(k));
    const fresh = realSchemaFields.length === 0;

    // Field columns: every column that is not code / name / parent / order / mds_id.
    const fieldCols: { idx: number; header: string; key: string }[] = [];
    for (let c = 0; c < rawHeaders.length; c++) {
        if (c === codeIdx || c === displayIdx || c === parentIdx || c === sortIdx) continue;
        const header = rawHeaders[c].trim();
        if (!header) throw new Error(`Column ${c + 1} has no header.`);
        const key = fresh ? fieldKey(header) : header;
        if (!key) throw new Error(`Column "${header}" has no usable name (use letters or digits).`);
        if (key === "mds_id") continue;
        if (fieldCols.some((f) => f.key === key)) throw new Error(`Column "${header}" appears twice.`);
        fieldCols.push({ idx: c, header, key });
    }

    let createdSchema: Record<string, any> | null = null;
    if (fresh) {
        const newProps: Record<string, any> = { ...props };
        for (const f of fieldCols) {
            if (f.key === "certification_status") continue;
            newProps[f.key] = { type: inferType(rows.map((r) => (r[f.idx] ?? "").trim())), title: f.header };
        }
        if (options.isCatalog && !newProps.certification_status) {
            newProps.certification_status = { ...(options.certificationProperty ?? { type: "string", title: "Certification Status" }) };
        }
        if (Object.keys(newProps).length > Object.keys(props).length) {
            createdSchema = { ...(schema ?? {}), type: schema?.type ?? "object", properties: newProps };
            Object.assign(props, newProps);
        }
    } else {
        const csvKeys = new Set(fieldCols.map((f) => f.key));
        const notInSchema = fieldCols.map((f) => f.key).filter((k) => !(k in props));
        const missing = realSchemaFields.filter((k) => !csvKeys.has(k));
        if (notInSchema.length || missing.length) {
            const parts = [
                notInSchema.length ? `not in the schema: ${notInSchema.join(", ")}` : "",
                missing.length ? `missing from the CSV: ${missing.join(", ")}` : "",
            ].filter(Boolean);
            throw new Error(
                `The CSV columns must match this list's fields exactly (${parts.join("; ")}). ` +
                    `Expected fields: ${realSchemaFields.join(", ")}.`,
            );
        }
    }

    const certDef = props.certification_status;
    const values: CsvImportValue[] = [];
    const lines: number[] = [];
    const skipped: CsvRowProblem[] = [];
    for (let i = 0; i < rows.length; i++) {
        const cols = rows[i];
        const code = cols[codeIdx]?.trim() ?? "";
        const fileLine = dataLines[i].no;
        const lineNo = i + 1;
        const label = displayIdx !== -1 ? cols[displayIdx]?.trim() ?? "" : code;
        const rowProblems: string[] = [];
        if (!code) rowProblems.push("Code is empty");
        // With a label column, an empty label is a mistake; without one, the code is the label.
        if (!label && code) rowProblems.push("Label is empty");
        if (cols.length > rawHeaders.length) {
            rowProblems.push(
                `has ${cols.length} cells but the header has ${rawHeaders.length} columns (a comma inside a value needs "double quotes")`,
            );
        }
        if (rowProblems.length) {
            skipped.push({ line: fileLine, code, problems: rowProblems });
            continue;
        }
        const display = label;
        const parentCode = parentIdx !== -1 ? cols[parentIdx]?.trim() || undefined : undefined;
        const sortOrder = sortIdx !== -1 && cols[sortIdx] ? Number(cols[sortIdx]) : lineNo;

        const attributes: Record<string, unknown> = {};
        for (const f of fieldCols) {
            const raw = cols[f.idx]?.trim();
            if (raw === undefined || raw === "") continue;
            attributes[f.key] = f.key === "certification_status" ? matchCert(raw, certDef) : typedValue(raw, props[f.key]);
        }
        if (options.isCatalog && attributes.certification_status === undefined) {
            attributes.certification_status = matchCert("UNCERTIFIED", certDef);
        }

        values.push({
            value_code: code,
            display,
            parent_code: parentCode,
            sort_order: Number.isNaN(sortOrder) ? lineNo : sortOrder,
            status: "ACTIVE",
            attributes: Object.keys(attributes).length > 0 ? attributes : undefined,
        });
        lines.push(fileLine);
    }
    if (values.length === 0 && skipped.length === 0) throw new Error("No valid data rows found in CSV.");

    const fields = Array.from(new Set([...fieldCols.map((f) => f.key), ...(options.isCatalog ? ["certification_status"] : [])]));
    return { values, lines, skipped, createdSchema, fields };
}

// ---------------------------------------------------------------------------
// Row check, template and problem report
// ---------------------------------------------------------------------------

/** checkEntryAttributes from catalogue/entryErrors.ts (passed in, see the top of this file). */
export type EntryCheck = (schema: Record<string, any> | null | undefined, attrs: Record<string, unknown>) => FieldProblem[];

export interface CsvImportReview {
    /** Rows that passed every check, ready to send. */
    ready: CsvImportValue[];
    /** The file line number of each ready row. */
    readyLines: number[];
    /** Rows that will not be imported, in file order. */
    problems: CsvRowProblem[];
}

function problemLine(p: FieldProblem): string {
    return p.label ? `${p.label} ${p.message}` : p.message;
}

/**
 * Checks every row before anything is sent, so a bad row is named by its line instead of
 * stopping the import halfway: the rows planCsvImport left out, a code used twice in the file,
 * and each row's fields against the list's schema (the schema the CSV creates, for a fresh list).
 * Only rows with no problem are imported.
 */
export function reviewCsvImport(
    plan: CsvImportPlan,
    schema: Record<string, any> | null | undefined,
    check: EntryCheck,
): CsvImportReview {
    const effective = plan.createdSchema ?? schema;
    const firstLine = new Map<string, number>();
    const problems: CsvRowProblem[] = [...plan.skipped];
    const ready: CsvImportValue[] = [];
    const readyLines: number[] = [];
    for (const s of plan.skipped) if (s.code && !firstLine.has(s.code)) firstLine.set(s.code, s.line);
    plan.values.forEach((v, i) => {
        const line = plan.lines[i];
        const rowProblems: string[] = [];
        const seen = firstLine.get(v.value_code);
        if (seen !== undefined) rowProblems.push(`Code ${v.value_code} is already on line ${seen}`);
        else firstLine.set(v.value_code, line);
        for (const p of check(effective, v.attributes ?? {})) rowProblems.push(problemLine(p));
        if (rowProblems.length) problems.push({ line, code: v.value_code, problems: rowProblems });
        else {
            ready.push(v);
            readyLines.push(line);
        }
    });
    problems.sort((a, b) => a.line - b.line);
    return { ready, readyLines, problems };
}

function csvCell(v: string): string {
    return /[",\r\n']/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * The header row of a CSV that imports into this list as it is: code, display, parent_code for a
 * hierarchical list, sort_order, then each field of the list (certification_status for a catalog).
 */
export function csvTemplate(
    schema: Record<string, any> | null | undefined,
    options: { hierarchical?: boolean; isCatalog?: boolean } = {},
): string {
    const props = schema && typeof schema.properties === "object" && schema.properties ? schema.properties : {};
    const fields = Object.keys(props).filter((k) => !SYSTEM_FIELDS.has(k));
    if (options.isCatalog) fields.push("certification_status");
    const cols = ["code", "display", ...(options.hierarchical ? ["parent_code"] : []), "sort_order", ...fields];
    return cols.map(csvCell).join(",") + "\n";
}

/** The rows that were not imported, as a CSV to fix them from: line, code, problem. */
export function csvProblemReport(problems: CsvRowProblem[]): string {
    const out = ["line,code,problem"];
    for (const p of problems) out.push([String(p.line), p.code, p.problems.join("; ")].map(csvCell).join(","));
    return out.join("\n") + "\n";
}
