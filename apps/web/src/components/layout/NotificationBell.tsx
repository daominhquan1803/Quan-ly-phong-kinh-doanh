"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellRing, BellOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { isPushSupported, getCurrentPushSubscription, subscribeToPush, unsubscribeFromPush } from "@/lib/push-client";
import { EmptyState } from "@/components/ux/states";

interface NotificationRow {
  id: string;
  type:
    | "WEEK_PLAN_REMINDER"
    | "KPI_REMINDER"
    | "DEBT_DUE_DATE_MISSING"
    | "TRIP_REPORT_DUE"
    | "TRIP_NEXT_STEP_DUE"
    | "TRIP_REVIEW_PENDING"
    | "TRIP_REVIEWED"
    | "WEEK_PLAN_DAILY"
    | "DEBT_WEEK_FOLLOWUP"
    | "ADMIN_KPI_DAILY"
    | "DELAY_REASON_PENDING"
    | "CUSTOMER_RISK"
    | "SEASON_REMINDER"
    | "CARE_DUE_DAILY"
    | "CARE_ESCALATION"
    | "CARE_WEEKLY"
    | "WEEK_PLAN_FOLLOWUP"
    | "PRODUCTION_DAILY";
  title: string;
  message: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "vừa xong";
  if (mins < 60) return `${mins} phút trước`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} giờ trước`;
  return `${Math.floor(hours / 24)} ngày trước`;
}

type PushUiState = "checking" | "unsupported" | "subscribed" | "unsubscribed";

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [pushState, setPushState] = useState<PushUiState>("checking");
  const [pushBusy, setPushBusy] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!isPushSupported()) {
      setPushState("unsupported");
      return;
    }
    getCurrentPushSubscription()
      .then((sub) => setPushState(sub ? "subscribed" : "unsubscribed"))
      .catch(() => setPushState("unsubscribed"));
  }, []);

  async function handleTogglePush() {
    setPushBusy(true);
    try {
      if (pushState === "subscribed") {
        const ok = await unsubscribeFromPush();
        setPushState(ok ? "unsubscribed" : "subscribed");
      } else {
        const ok = await subscribeToPush();
        setPushState(ok ? "subscribed" : "unsubscribed");
        if (!ok) {
          alert('Chưa bật được thông báo đẩy — có thể trình duyệt/điện thoại đã chặn quyền thông báo. Vào phần cài đặt trình duyệt để cấp lại quyền "Thông báo" cho trang này rồi thử lại.');
        }
      }
    } finally {
      setPushBusy(false);
    }
  }

  const { data } = useQuery({
    queryKey: ["notifications"],
    queryFn: async () => {
      const res = await fetch("/api/notifications");
      if (!res.ok) throw new Error("Không tải được thông báo");
      return res.json() as Promise<{ notifications: NotificationRow[]; unreadCount: number }>;
    },
    // Tự làm mới định kỳ để chuông cập nhật số chưa đọc mà không cần tải lại trang.
    refetchInterval: 60_000,
  });

  async function markRead(id: string) {
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
  }

  const unreadCount = data?.unreadCount ?? 0;

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative rounded-full p-2 text-muted-foreground hover:bg-gray-50 hover:text-ink"
        aria-label="Thông báo"
      >
        <Bell className="h-5 w-5" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brandRed-600 px-1 text-[10px] font-semibold text-white">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full z-20 mt-2 w-72 sm:w-80 rounded-lg border border-gray-200 bg-card shadow-card">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-gray-200">
              <p className="font-medium text-sm text-ink">Thông báo</p>
              {unreadCount > 0 && (
                <button onClick={() => markRead("all")} className="text-xs text-amber-500 hover:underline">
                  Đánh dấu đã đọc hết
                </button>
              )}
            </div>
            {pushState !== "unsupported" && (
              <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-gray-100 bg-gray-50">
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  {pushState === "subscribed" ? (
                    <BellRing className="h-3.5 w-3.5 text-success-600 shrink-0" />
                  ) : (
                    <BellOff className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>
                    {pushState === "subscribed"
                      ? "Đã bật thông báo đẩy trên thiết bị này"
                      : "Chưa bật thông báo đẩy trên thiết bị này"}
                  </span>
                </div>
                <button
                  onClick={handleTogglePush}
                  disabled={pushBusy || pushState === "checking"}
                  className="shrink-0 text-xs font-medium text-amber-500 hover:underline disabled:opacity-50"
                >
                  {pushState === "subscribed" ? "Tắt" : "Bật"}
                </button>
              </div>
            )}
            <div className="max-h-96 overflow-y-auto divide-y divide-gray-100">
              {!data || data.notifications.length === 0 ? (
                <div className="px-4 py-6 text-center"><EmptyState title="Chưa có thông báo nào" /></div>
              ) : (
                data.notifications.map((n) => {
                  const body = (
                    <div
                      className={cn("px-4 py-3 hover:bg-gray-50 cursor-pointer", !n.readAt && "bg-amber-500/5")}
                      onClick={() => {
                        if (!n.readAt) markRead(n.id);
                        setOpen(false);
                      }}
                    >
                      <div className="flex items-start gap-2">
                        {!n.readAt && <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />}
                        <div className={cn(!n.readAt ? "" : "pl-3.5")}>
                          <p className="text-sm font-medium text-ink">{n.title}</p>
                          <p className="whitespace-pre-line text-xs text-muted-foreground mt-0.5">{n.message}</p>
                          <p className="text-[11px] text-muted2 mt-1">{timeAgo(n.createdAt)}</p>
                        </div>
                      </div>
                    </div>
                  );
                  return n.link ? (
                    <Link key={n.id} href={n.link}>
                      {body}
                    </Link>
                  ) : (
                    <div key={n.id}>{body}</div>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
