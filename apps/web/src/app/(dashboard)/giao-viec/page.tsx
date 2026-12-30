import { ListTodo } from "lucide-react";
import { auth } from "@/lib/auth";
import { canViewAllTasks, isSystemAdmin } from "@/lib/rbac";
import { TaskBoard } from "@/components/tasks/TaskBoard";

export default async function TasksPage({ searchParams }: { searchParams: { id?: string } }) {
  const session = await auth();
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <div className="p-2.5 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
          <ListTodo className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-ink tracking-tight">Giao việc</h1>
          <p className="text-xs text-muted2">Mọi việc có hạn, có bằng chứng, có duyệt.</p>
        </div>
      </div>
      <TaskBoard manager={isSystemAdmin(session)} viewAll={canViewAllTasks(session)} openId={searchParams.id ?? null} />
    </div>
  );
}
