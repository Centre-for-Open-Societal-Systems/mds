"use client";

import { useEffect } from "react";
import { X, MapPin, Globe } from "lucide-react";
import { StatusBadge, formatDate } from "@/features/catalogue/components/ui";

export interface GeoUnitDetailSubject {
    unit_id: string;
    name: string;
    level_label?: string | null;
    parent_unit_id?: string | null;
    status?: string | null;
    valid_from?: string | null;
    valid_to?: string | null;
    name_i18n?: Record<string, string> | null;
    attributes?: Record<string, unknown> | null;
}

const KNOWN_GEO_FIELDS: Array<{ key: string; label: string }> = [
    { key: "pcode", label: "P-Code" },
    { key: "object_id", label: "Object ID" },
    { key: "admin0_name", label: "Admin 0 (Country)" },
    { key: "admin0_pcode", label: "Admin 0 P-Code" },
    { key: "admin1_name", label: "Admin 1 (Region)" },
    { key: "admin1_pcode", label: "Admin 1 P-Code" },
    { key: "admin2_name", label: "Admin 2 (Zone)" },
    { key: "admin2_pcode", label: "Admin 2 P-Code" },
    { key: "admin3_name", label: "Admin 3 (Woreda)" },
    { key: "admin3_pcode", label: "Admin 3 P-Code" },
    { key: "ref_name", label: "Reference Name" },
    { key: "alt_name", label: "Alternate Name" },
    { key: "alt_name_1", label: "Alternate Name 2" },
    { key: "lat", label: "Latitude" },
    { key: "long", label: "Longitude" },
    { key: "shape_area", label: "Shape Area" },
    { key: "shape_leng", label: "Shape Length" },
    { key: "source_date", label: "Source Date" },
    { key: "valid_on", label: "Valid On" },
    { key: "valid_to", label: "Valid To" },
];

const KNOWN_KEY_SET = new Set(KNOWN_GEO_FIELDS.map((f) => f.key));

function formatAttrVal(val: unknown): string {
    if (val === null || val === undefined || val === "") return "—";
    if (typeof val === "number") {
        return Number.isInteger(val) ? String(val) : val.toFixed(6).replace(/\.?0+$/, "");
    }
    if (typeof val === "boolean") return val ? "Yes" : "No";
    if (typeof val === "object") return JSON.stringify(val);
    return String(val);
}

export default function GeoUnitDetailDrawer({
    unit,
    onClose,
}: {
    unit: GeoUnitDetailSubject | null;
    onClose: () => void;
}) {
    useEffect(() => {
        if (!unit) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [unit, onClose]);

    if (!unit) return null;

    const attrs = unit.attributes ?? {};
    const extraKeys = Object.keys(attrs).filter((k) => !KNOWN_KEY_SET.has(k));

    return (
        <div
            className="fixed inset-0 z-50 overflow-hidden bg-black/40 backdrop-blur-xs flex justify-end transition-opacity"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div className="relative w-full max-w-xl bg-white shadow-2xl h-full flex flex-col border-l-4 border-[#EABB13]">
                <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 bg-gray-50/70">
                    <div>
                        <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-gray-500">
                            <MapPin size={14} className="text-[#ED7C22]" />
                            <span>Geographic Unit Details</span>
                        </div>
                        <h2 className="text-[20px] font-bold text-[#ED7C22] mt-1">{unit.name}</h2>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="p-1.5 rounded-lg text-gray-500 hover:text-black hover:bg-gray-100 cursor-pointer"
                        aria-label="Close details"
                    >
                        <X size={24} />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto p-6 space-y-6">
                    <div className="bg-gray-50 rounded-xl p-4 border border-gray-100 space-y-3">
                        <h3 className="text-[13px] font-bold uppercase tracking-wider text-gray-400">Basic Information</h3>
                        <div className="grid grid-cols-2 gap-3 text-[14px]">
                            <div>
                                <span className="text-gray-500 block text-[12px]">Unit ID</span>
                                <span className="font-mono font-medium text-gray-900">{unit.unit_id}</span>
                            </div>
                            <div>
                                <span className="text-gray-500 block text-[12px]">P-Code</span>
                                <span className="font-mono font-semibold text-gray-900">
                                    {attrs.pcode ? String(attrs.pcode) : "—"}
                                </span>
                            </div>
                            <div>
                                <span className="text-gray-500 block text-[12px]">Level</span>
                                <span className="font-medium text-gray-900">{unit.level_label || "—"}</span>
                            </div>
                            <div>
                                <span className="text-gray-500 block text-[12px]">Parent Unit</span>
                                <span className="font-mono text-gray-800">{unit.parent_unit_id || "—"}</span>
                            </div>
                            <div>
                                <span className="text-gray-500 block text-[12px]">Status</span>
                                <div className="mt-0.5">
                                    <StatusBadge status={unit.status ?? "ACTIVE"} label={unit.status ?? "ACTIVE"} />
                                </div>
                            </div>
                            {unit.valid_from || unit.valid_to ? (
                                <div>
                                    <span className="text-gray-500 block text-[12px]">Version Validity</span>
                                    <span className="text-[13px] text-gray-800">
                                        {formatDate(unit.valid_from)} – {unit.valid_to ? formatDate(unit.valid_to) : "…"}
                                    </span>
                                </div>
                            ) : null}
                        </div>
                    </div>

                    <div className="bg-white rounded-xl p-4 border border-gray-200 space-y-3">
                        <div className="flex items-center gap-2 border-b border-gray-100 pb-2">
                            <Globe size={15} className="text-[#ED7C22]" />
                            <h3 className="text-[13px] font-bold uppercase tracking-wider text-gray-500">
                                Administrative &amp; Spatial Metadata
                            </h3>
                        </div>
                        <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-[14px]">
                            {KNOWN_GEO_FIELDS.map(({ key, label }) => {
                                const val = attrs[key];
                                if (val === null || val === undefined || val === "") return null;
                                return (
                                    <div key={key}>
                                        <span className="text-gray-500 block text-[12px]">{label}</span>
                                        <span className="font-mono text-[13px] text-gray-900 break-words">
                                            {formatAttrVal(val)}
                                        </span>
                                    </div>
                                );
                            })}
                            {extraKeys.map((key) => (
                                <div key={key}>
                                    <span className="text-gray-500 block text-[12px]">{key}</span>
                                    <span className="font-mono text-[13px] text-gray-900 break-words">
                                        {formatAttrVal(attrs[key])}
                                    </span>
                                </div>
                            ))}
                            {Object.keys(attrs).length === 0 ? (
                                <p className="col-span-2 text-[13px] text-gray-500 italic">
                                    No extended geographic metadata recorded for this unit yet.
                                </p>
                            ) : null}
                        </div>
                    </div>

                    {unit.name_i18n && Object.keys(unit.name_i18n).length > 0 ? (
                        <div className="bg-gray-50 rounded-xl p-4 border border-gray-100 space-y-2">
                            <h3 className="text-[13px] font-bold uppercase tracking-wider text-gray-400">Translations</h3>
                            <div className="grid grid-cols-2 gap-2 text-[13px]">
                                {Object.entries(unit.name_i18n).map(([lang, label]) => (
                                    <div key={lang}>
                                        <span className="text-gray-500 font-mono mr-1.5">{lang}:</span>
                                        <span className="text-gray-900">{label}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ) : null}
                </div>
            </div>
        </div>
    );
}
