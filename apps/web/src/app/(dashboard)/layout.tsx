import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { Sidebar } from "@/components/layout/Sidebar";
import { Header } from "@/components/layout/Header";
import { Toaster } from "@/components/ux/toast";
import { ConfirmHost } from "@/components/ux/confirm";
import { CardSpotlight } from "@/components/ux/CardSpotlight";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  // Middleware chỉ đọc cookie; phiên đã bị thu hồi (khoá, đổi quyền, đổi mật khẩu) thì ở đây mới biết.
  if (!session?.user) redirect("/login");

  return (
    <div className="app-bg flex min-h-screen bg-gray-50">
      <Sidebar role={session?.user?.role} accessLevel={session?.user?.accessLevel} />
      <div className="flex flex-1 flex-col min-w-0">
        <Header userName={session?.user?.name ?? undefined} role={session?.user?.role} accessLevel={session?.user?.accessLevel} />
        <main className="flex-1 p-3 overflow-x-auto sm:p-6">{children}</main>
      </div>
      <Toaster />
      <ConfirmHost />
      <CardSpotlight />
    </div>
  );
}
