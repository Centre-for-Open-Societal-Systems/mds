"use client";

import { useMemo, useState } from "react";
import { Upload, Download, CheckCircle2, AlertCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "react-toastify";
import Button from "@/components/Button";
import { errorMessage, useCatalogueApi } from "@/features/catalogue/api";
import { ErrorBox, Modal } from "@/features/catalogue/components/ui";
import type { ListSummary } from "@/features/catalogue/types";
import {
    csvProblemReport,
    csvTemplate,
    planCsvImport,
    reviewCsvImport,
    type CsvImportPlan,
    type CsvImportReview,
    type CsvImportValue,
    type CsvRowProblem,
} from "@/features/attributes/csvImport";
import { isCatalogDataset } from "@/features/catalogue/classification";
import { CERTIFICATION_PROPERTY } from "@/features/catalogue/certification";
import { checkEntryAttributes, explainSaveError, problemText } from "@/features/catalogue/entryErrors";

interface CsvImportDialogProps {
    open: boolean;
    list: ListSummary;
    onClose: () => void;
    onSuccess?: () => void;
}

interface ImportResult {
    imported: number;
    /** Rows not imported: the ones the check stopped, then the ones the server refused. */
    notImported: CsvRowProblem[];
}

const BATCH_SIZE = 50;
/** Rows shown in the dialog; the downloaded list has them all. */
const SHOWN = 100;

function downloadText(name: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

function ProblemTable({ rows }: { rows: CsvRowProblem[] }) {
    return (
        <div className="max-h-56 overflow-auto border border-gray-200 rounded-lg">
            <table className="w-full text-[12px]">
                <thead className="bg-gray-50 text-gray-600 sticky top-0">
                    <tr>
                        <th className="text-left px-2 py-1.5 w-14">Line</th>
                        <th className="text-left px-2 py-1.5 w-40">Code</th>
                        <th className="text-left px-2 py-1.5">Problem</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.slice(0, SHOWN).map((r) => (
                        <tr key={`${r.line}-${r.code}`} className="border-t border-gray-100 align-top">
                            <td className="px-2 py-1.5 text-gray-500">{r.line}</td>
                            <td className="px-2 py-1.5 font-mono break-all">{r.code || "—"}</td>
                            <td className="px-2 py-1.5 text-red-700">{r.problems.join("; ")}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {rows.length > SHOWN ? (
                <p className="px-2 py-1.5 text-[12px] text-gray-500 border-t border-gray-100">
                    {rows.length - SHOWN} more in the downloaded list.
                </p>
            ) : null}
        </div>
    );
}

function LinkButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#ED7C22] hover:underline"
        >
            <Download size={14} /> {children}
        </button>
    );
}

export default function CsvImportDialog({
    open,
    list,
    onClose,
    onSuccess,
}: CsvImportDialogProps) {
    const t = useTranslations();
    const call = useCatalogueApi();

    const [csvText, setCsvText] = useState("");
    const [fileName, setFileName] = useState<string | null>(null);
    const [importing, setImporting] = useState(false);
    const [progress, setProgress] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<ImportResult | null>(null);

    const schema = (list.attribute_schema ?? null) as Record<string, any> | null;
    const isCatalog = isCatalogDataset(list);
    const hasFields = Object.keys(schema?.properties ?? {}).some((k) => k !== "certification_status" && k !== "mds_id");
    const listName = list.display || list.list_id;

    // Every row is checked as soon as there is CSV text, before anything is sent.
    const checked = useMemo((): { plan: CsvImportPlan; review: CsvImportReview } | { error: string } | null => {
        if (!csvText.trim()) return null;
        try {
            const plan = planCsvImport(csvText, schema, { isCatalog, certificationProperty: CERTIFICATION_PROPERTY });
            return { plan, review: reviewCsvImport(plan, schema, checkEntryAttributes) };
        } catch (e: any) {
            return { error: e?.message || String(e) };
        }
    }, [csvText, schema, isCatalog]);
    const plan = checked && "plan" in checked ? checked.plan : null;
    const review = checked && "review" in checked ? checked.review : null;
    const checkError = checked && "error" in checked ? checked.error : null;

    const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setFileName(file.name);
        setResult(null);
        setError(null);
        const reader = new FileReader();
        reader.onload = (event) => {
            setCsvText((event.target?.result as string) || "");
        };
        reader.readAsText(file);
        // The same file can be picked again after fixing it.
        e.target.value = "";
    };

    const downloadTemplate = () => {
        downloadText(`${list.list_id}_template.csv`, csvTemplate(schema, { hierarchical: list.is_hierarchical, isCatalog }));
    };

    /** Sends one batch; if the server refuses it, sends its rows one by one to find the bad ones. */
    const sendBatch = async (batch: CsvImportValue[], lines: number[], failed: CsvRowProblem[]): Promise<number> => {
        try {
            await call("upsert_draft_values", { list_code: list.list_id, values: batch });
            return batch.length;
        } catch (batchError) {
            if (batch.length === 1) {
                const msg = errorMessage(batchError) || String(batchError);
                failed.push({
                    line: lines[0],
                    code: batch[0].value_code,
                    problems: explainSaveError(msg, plan?.createdSchema ?? schema).map(problemText),
                });
                return 0;
            }
            let sent = 0;
            for (let i = 0; i < batch.length; i++) sent += await sendBatch([batch[i]], [lines[i]], failed);
            return sent;
        }
    };

    const handleImport = async () => {
        if (!plan || !review || review.ready.length === 0) return;
        setError(null);
        setImporting(true);
        setProgress(0);

        try {
            // A list without fields gets its schema from the CSV columns first (saved into this draft).
            if (plan.createdSchema) {
                await call("update_list", { list_code: list.list_id, attribute_schema: plan.createdSchema });
            }

            const total = review.ready.length;
            const failed: CsvRowProblem[] = [];
            let imported = 0;
            for (let i = 0; i < total; i += BATCH_SIZE) {
                imported += await sendBatch(
                    review.ready.slice(i, i + BATCH_SIZE),
                    review.readyLines.slice(i, i + BATCH_SIZE),
                    failed,
                );
                setProgress(Math.round((Math.min(i + BATCH_SIZE, total) / total) * 100));
            }

            const notImported = [...review.problems, ...failed].sort((a, b) => a.line - b.line);
            setResult({ imported, notImported });
            if (imported > 0) {
                toast.success(
                    plan.createdSchema
                        ? `Created fields (${plan.fields.join(", ")}) and imported ${imported} entries into the draft.`
                        : `Imported ${imported} entries into the draft.`,
                );
                onSuccess?.();
            } else {
                toast.error("No entries were imported.");
            }
        } catch (e: any) {
            const msg = errorMessage(e) || e.message;
            setError(msg);
            toast.error(msg);
        } finally {
            setImporting(false);
            setProgress(null);
        }
    };

    const close = () => {
        setResult(null);
        setError(null);
        onClose();
    };

    if (result) {
        const missed = result.notImported.length;
        return (
            <Modal open={open} title={`Import CSV into ${listName}`} onClose={close} maxWidth={720}>
                <div className="space-y-4">
                    <div className="flex items-start gap-3 rounded-lg bg-gray-50 p-4">
                        {missed === 0 ? (
                            <CheckCircle2 size={22} className="text-green-600 shrink-0" />
                        ) : (
                            <AlertCircle size={22} className="text-amber-600 shrink-0" />
                        )}
                        <div className="text-[14px] text-gray-800">
                            <p className="font-semibold">
                                {result.imported} {result.imported === 1 ? "entry" : "entries"} imported into the draft
                                {missed ? `, ${missed} not imported` : ""}.
                            </p>
                            <p className="text-gray-600 mt-0.5">
                                {missed
                                    ? "Fix the rows below and import the file again: entries already imported are updated, not added twice."
                                    : "Review the draft and submit it for approval when it is ready."}
                            </p>
                        </div>
                    </div>
                    {missed ? (
                        <>
                            <ProblemTable rows={result.notImported} />
                            <LinkButton
                                onClick={() => downloadText(`${list.list_id}_not_imported.csv`, csvProblemReport(result.notImported))}
                            >
                                Download the list of rows not imported
                            </LinkButton>
                        </>
                    ) : null}
                    <div className="flex justify-end pt-2">
                        <Button variant="primary" onClick={close}>
                            Done
                        </Button>
                    </div>
                </div>
            </Modal>
        );
    }

    const readyCount = review?.ready.length ?? 0;
    const problemCount = review?.problems.length ?? 0;
    let importLabel = "Start Import";
    if (importing) importLabel = "Importing...";
    else if (readyCount) importLabel = `Import ${readyCount} ${readyCount === 1 ? "row" : "rows"}`;

    return (
        <Modal open={open} title={`Import CSV into ${listName}`} onClose={close} maxWidth={720}>
            <div className="space-y-5">
                <div className="text-[14px] text-gray-600 space-y-2">
                    <p>
                        Upload a CSV file or paste CSV content below to bulk-add or update entries in this draft.
                        Columns: <b>code</b> and <b>display</b> (required), optional <b>parent_code</b> / <b>sort_order</b>, then one column per field.
                        {hasFields
                            ? " The field columns must match this list's fields exactly."
                            : " This list has no fields yet: the CSV's columns become its fields."}
                    </p>
                    <LinkButton onClick={downloadTemplate}>Download a template with this list&apos;s columns</LinkButton>
                </div>

                {/* File Upload Box */}
                <label className="border-2 border-dashed border-gray-300 rounded-xl p-6 flex flex-col items-center justify-center cursor-pointer hover:border-[#ED7C22] bg-gray-50/50 transition-colors">
                    <Upload size={32} className="text-[#ED7C22] mb-2" />
                    <span className="text-[14px] font-semibold text-gray-800">
                        {fileName ?? "Click to select a CSV file"}
                    </span>
                    <span className="text-[12px] text-gray-500 mt-1">.csv or text files accepted</span>
                    <input type="file" accept=".csv,text/csv,text/plain" onChange={handleFileUpload} className="hidden" />
                </label>

                {/* Raw CSV Textarea */}
                <div>
                    <label className="block text-[13px] font-semibold text-gray-700 mb-1.5 flex items-center justify-between">
                        <span>Or Paste CSV Content</span>
                        <span className="text-[12px] text-gray-400 font-normal">Header row required</span>
                    </label>
                    <textarea
                        value={csvText}
                        onChange={(e) => {
                            setCsvText(e.target.value);
                            setError(null);
                        }}
                        placeholder="code,display,sort_order,property_1,property_2&#10;ITEM01,First Item,1,valueA,valueB"
                        rows={6}
                        className="w-full font-mono text-[13px] p-3 border border-gray-300 rounded-lg focus:outline-none focus:border-[#ED7C22]"
                    />
                </div>

                {/* Check of every row, before anything is sent */}
                {review ? (
                    <div className="space-y-2">
                        <div className="flex items-center gap-2 text-[13px]">
                            {problemCount === 0 ? (
                                <CheckCircle2 size={16} className="text-green-600" />
                            ) : (
                                <AlertCircle size={16} className="text-amber-600" />
                            )}
                            <span className="text-gray-800">
                                <b>{readyCount}</b> {readyCount === 1 ? "row" : "rows"} ready to import
                                {problemCount ? (
                                    <>
                                        , <b className="text-red-700">{problemCount}</b> with problems (they will be skipped)
                                    </>
                                ) : null}
                                .
                            </span>
                        </div>
                        {problemCount ? (
                            <>
                                <ProblemTable rows={review.problems} />
                                <LinkButton
                                    onClick={() => downloadText(`${list.list_id}_problems.csv`, csvProblemReport(review.problems))}
                                >
                                    Download the problem list
                                </LinkButton>
                            </>
                        ) : null}
                    </div>
                ) : null}

                {progress !== null ? (
                    <div className="space-y-1">
                        <div className="flex justify-between text-[12px] text-gray-600 font-medium">
                            <span>Importing entries...</span>
                            <span>{progress}%</span>
                        </div>
                        <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
                            <div
                                className="h-full bg-[#ED7C22] transition-all duration-300"
                                style={{ width: `${progress}%` }}
                            />
                        </div>
                    </div>
                ) : null}

                <ErrorBox message={error ?? checkError} />

                <div className="flex gap-4 w-full justify-end pt-2">
                    <Button variant="secondary" onClick={close} disabled={importing}>
                        {t("cancel")}
                    </Button>
                    <Button
                        variant="primary"
                        onClick={handleImport}
                        loading={importing}
                        disabled={!review || readyCount === 0 || importing}
                    >
                        {importLabel}
                    </Button>
                </div>
            </div>
        </Modal>
    );
}
