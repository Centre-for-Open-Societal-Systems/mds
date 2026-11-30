"use client";

import { Suspense } from "react";
import { IntegrationsList } from "@/features/integrations";

export default function IntegrationsPage() {
    return (
        <Suspense>
            <IntegrationsList />
        </Suspense>
    );
}
