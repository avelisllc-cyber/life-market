import type { ReactNode } from "react";
import ProAdminConsole from "./pro-admin-console";
import SiteHeader from "./site-header";
import AdminAccessProvider from "./admin-access-provider";
import { isAdminRequest } from "@/lib/supabase/admin";
import { connection } from "next/server";

export default async function AdminAwareShell({ children }: { children: ReactNode }) {
  await connection();
  const canAccessAdmin = await isAdminRequest();

  return (
    <AdminAccessProvider initialCanAccessAdmin={canAccessAdmin}>
      <SiteHeader />
      <ProAdminConsole />
      {children}
    </AdminAccessProvider>
  );
}
