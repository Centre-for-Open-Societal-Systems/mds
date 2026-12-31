/**
 * Rules for creating a catalogue or lookup (New catalogue dialog).
 *
 * A new list needs a Label. Its Code is the one typed, or else is derived from the Label
 * (e.g. "Crop Variety" -> CROP_VARIETY). The dialog used to invent a code such as
 * CAT_MX8UIAPS when both were empty, which left nameless drafts behind (G2R-889).
 */

/** The code derived from a label: upper case, anything else than A-Z and 0-9 becomes "_". */
export function codeFromLabel(label: string): string {
    return label
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
}

/** The code a new list is created with: the typed code, else the one derived from the label; "" if neither. */
export function newListCode(label: string, code: string): string {
    return code.trim() || codeFromLabel(label);
}

export interface NewListProblems {
    label?: "required";
    code?: "required";
}

/** What stops a new list from being created. Editing an existing list keeps its code and label rules as before. */
export function newListProblems(label: string, code: string): NewListProblems {
    const problems: NewListProblems = {};
    if (!label.trim()) problems.label = "required";
    if (!newListCode(label, code)) problems.code = "required";
    return problems;
}
