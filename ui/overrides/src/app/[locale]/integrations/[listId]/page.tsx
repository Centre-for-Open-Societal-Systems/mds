"use client";

import { useParams } from "next/navigation";
import { IntegrationDetail } from "@/features/integrations";

export default function IntegrationDetailPage() {
    const { listId: rawId } = useParams<{ listId: string }>();
    const listId = decodeURIComponent(rawId ?? "");

    return <IntegrationDetail listId={listId} />;
}
