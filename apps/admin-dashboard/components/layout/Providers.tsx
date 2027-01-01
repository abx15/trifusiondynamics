"use client";

import * as React from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/query-client";
import { Toaster } from "@/components/ui/toaster";
import { useAuthStore } from "@/lib/auth-store";
import { WebSocketProvider } from "@/hooks/useWebSocket";
import { ClerkAuthBridge } from "@/components/auth/ClerkAuthBridge";

export function Providers({ children }: { children: React.ReactNode }) {
  const hasHydrated = React.useRef(false);

  React.useEffect(() => {
    if (!hasHydrated.current) {
      useAuthStore.getState().hydrateFromStorage();
      hasHydrated.current = true;
    }
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <WebSocketProvider>
        <ClerkAuthBridge />
        {children}
        <Toaster />
      </WebSocketProvider>
    </QueryClientProvider>
  );
}

export default Providers;
