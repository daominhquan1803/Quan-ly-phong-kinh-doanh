"use client";

import { useEffect, useMemo, useState } from "react";
import { confirmDialog } from "@/components/ux/confirm";
import { Skeleton } from "@/components/ux/states";
import { useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Search, BellRing, CalendarClock } from "lucide-react";
import { cn, formatDateVN } from "@/lib/utils";
import { normalizeVN } from "@/lib/text-normalize";
import {
  CARE_CHANNELS,
  CARE_CHANNEL_LABEL,
  CARE_OUTCOMES,
  CARE_OUTCOME_LABEL,
  ISSUE_TYPES,
  ISSUE_TYPE_LABEL,
  VALUE_BANDS,
  VALUE_BAND_LABEL,
  NOTE_REQUIRED,
  type CareChannelKey,
  type CareOutcomeKey,
} from "@/lib/customer-care";
import { SEASON_STAGE_LABEL } from "@/lib/customer-season";
import { DuePlan } from "./DuePlan";
import { PhotoPicker, PhotoThumbs } from "./CarePhotos";
import { ProfileBox } from "@/components/customer-report/ProfileForm";
import type { CareCustomerRow } from "@/lib/customer-care-query";

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
const FOLLOW_UPS = [
  { days: 3, label: "3 ngày" },
  { days: 7, label: "1 tuần" },
  { days: 30, label: "1 tháng" },
];
const PATTERN_LABEL = { REGULAR: "Đều đặn", SEASONAL: "Theo vụ", PROJECT: "Theo dự án" } as const;

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1.5 text-sm transition-colors",
        active ? "border-amber-400 bg-amber-500/15 font-semibold text-amber-400" : "border-gray-200/40 text-ink2 hover:bg-white/5"
      )}
    >
      {children}
    </button>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <p className="mb-1.5 mt-4 text-xs font-medium text-muted-foreground">{children}</p>;
}

interface CareLogRow {
  id: string;
  channel: CareChannelKey;
  outcome: CareOutcomeKey;
  note: string | null;
  createdAt: string;
  employee: { name: string };
  photos?: { id: string }[];
  issueType?: string | null;
  expectedMonth?: number | null;
  needGroup?: string | null;
  needValueBand?: string | null;
  followUpAt?: string | null;
  contact?: { name: string } | null;
}

export function CarePanel({ isBoss }: { isBoss: boolean }) {
  const queryClient = useQueryClient();
  const params = useSearchParams();
  const [selectedId, setSelectedId] = useState<string>(params.get("customer") ?? "");
  const [search, setSearch] = useState("");
  // Khung Hồ sơ khách có nút lưu riêng: đang sửa chưa lưu mà chuyển khách thì phần vừa nhập mất — hỏi lại trước khi chuyển.
  const [profileDirty, setProfileDirty] = useState(false);
  const selectCustomer = async (id: string) => {
    if (id !== selectedId && profileDirty && !(await confirmDialog("Hồ sơ khách đang sửa nhưng CHƯA LƯU. Chuyển sang khách khác sẽ mất phần vừa nhập. Vẫn chuyển?", { okLabel: "Vẫn chuyển" }))) return;
    setSelectedId(id);
  };

  const { data, isLoading } = useQuery({
    queryKey: ["care-overview"],
    queryFn: async () => {
      const res = await fetch("/api/customer-care/overview");
      if (!res.ok) throw new Error("Không tải được danh sách khách");
      return (await res.json()).customers as CareCustomerRow[];
    },
  });
  const customers = useMemo(() => data ?? [], [data]);
  const selected = customers.find((c) => c.id === selectedId) ?? null;

  const needAttention = useMemo(() => {
    const now = Date.now();
    return customers.filter((c) => c.season || (c.followUpAt && new Date(c.followUpAt).getTime() <= now));
  }, [customers]);

  const matches = useMemo(() => {
    const q = normalizeVN(search.trim());
    const base = q
      ? customers.filter((c) => normalizeVN(c.customerName).includes(q) || normalizeVN(c.customerCode).includes(q))
      : customers;
    return base.slice(0, 8);
  }, [customers, search]);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="space-y-4">
        <DuePlan onSelect={selectCustomer} />
        {needAttention.length > 0 && (
          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
            <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-amber-400">
              <BellRing className="h-4 w-4" /> Cần chăm sóc ({needAttention.length})
            </p>
            <div className="divide-y divide-gray-200/20">
              {needAttention.map((c) => (
                <button
                  key={c.id}
                  onClick={() => selectCustomer(c.id)}
                  className="flex w-full items-center justify-between gap-2 py-2 text-left hover:bg-white/5"
                >
                  <span className="min-w-0 truncate text-sm text-ink">{c.customerName}</span>
                  <span className="shrink-0 text-xs text-amber-400">
                    {c.season ? `${SEASON_STAGE_LABEL[c.season.stage]} · T${c.season.seasonMonth}` : "Đến hạn hẹn lại"}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="space-y-4">
        <div className="rounded-2xl border border-gray-200/30 p-4">
          <p className="mb-2 text-sm font-semibold text-ink">Chọn khách</p>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Gõ 2–3 chữ tên hoặc mã khách"
              className="w-full rounded-lg border border-gray-200/40 bg-transparent py-2 pl-9 pr-3 text-sm text-ink"
            />
          </div>
          {isLoading && <Skeleton rows={5} />}
          <div className="mt-2 divide-y divide-gray-200/20">
            {matches.map((c) => (
              <button
                key={c.id}
                onClick={() => selectCustomer(c.id)}
                className={cn("flex w-full items-center justify-between gap-2 px-1 py-2 text-left hover:bg-white/5", c.id === selectedId && "bg-white/5")}
              >
                <span className="min-w-0 truncate text-sm text-ink">{c.customerName}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {c.lastCareAt ? `Liên hệ ${formatDateVN(c.lastCareAt)}` : "Chưa ghi chăm sóc"}
                </span>
              </button>
            ))}
            {!isLoading && matches.length === 0 && <p className="py-3 text-sm text-muted-foreground">Không tìm thấy khách.</p>}
          </div>
        </div>
        {selected ? (
          <>
            <History key={`h-${selected.id}`} customerId={selected.id} />
            <QuickLog
              key={selected.id}
              customer={selected}
              onSaved={() => {
                queryClient.invalidateQueries({ queryKey: ["care-overview"] });
                queryClient.invalidateQueries({ queryKey: ["care-plan"] });
              }}
            />
            <PatternBox
              key={`p-${selected.id}-${selected.buyingPattern}-${selected.pendingPattern}`}
              customer={selected}
              isBoss={isBoss}
              onSaved={() => {
                queryClient.invalidateQueries({ queryKey: ["care-overview"] });
                queryClient.invalidateQueries({ queryKey: ["care-plan"] });
              }}
            />
            <ProfileBox key={`pf-${selected.id}`} customerId={selected.id} onDirtyChange={setProfileDirty} />
          </>
        ) : (
          <div className="rounded-2xl border border-dashed border-gray-200/40 p-8 text-center text-sm text-muted-foreground">
            Chọn một khách để ghi chăm sóc.
          </div>
        )}
      </div>
    </div>
  );
}

function QuickLog({ customer, onSaved }: { customer: CareCustomerRow; onSaved: () => void }) {
  const queryClient = useQueryClient();
  const [channel, setChannel] = useState<CareChannelKey>("CALL");
  const [outcome, setOutcome] = useState<CareOutcomeKey | "">("");
  const [issueType, setIssueType] = useState<string>("");
  const [expectedMonth, setExpectedMonth] = useState<number | null>(null);
  const [needGroup, setNeedGroup] = useState("");
  const [needValueBand, setNeedValueBand] = useState<string>("");
  const [note, setNote] = useState("");
  const [followUpDays, setFollowUpDays] = useState<number | null>(null);
  const [photoIds, setPhotoIds] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const key = useQuery({
    queryKey: ["key-contacts", customer.id, "care"],
    queryFn: async () => {
      const res = await fetch(`/api/key-accounts/${customer.id}/contacts`);
      if (res.status === 404) return null; // khách thường
      if (!res.ok) throw new Error("Không tải được người liên hệ");
      return (await res.json()) as { contacts: { id: string; name: string; active: boolean }[] };
    },
  });
  const isKey = !!key.data;
  const [contactId, setContactId] = useState("");
  const [nextContent, setNextContent] = useState("");
  const [nextDue, setNextDue] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/customer-care", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: customer.id,
          channel,
          outcome,
          issueType: issueType || null,
          expectedMonth,
          needGroup: needGroup || null,
          needValueBand: needValueBand || null,
          note: note || null,
          followUpDays,
          photoIds,
          contactId: contactId || null,
          nextAction: isKey ? { content: nextContent, dueDate: nextDue } : null,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Không lưu được");
      return body;
    },
    onSuccess: () => {
      setSaved(true);
      onSaved();
      queryClient.invalidateQueries({ queryKey: ["care-history", customer.id] });
      setOutcome("");
      setIssueType("");
      setExpectedMonth(null);
      setNeedGroup("");
      setNeedValueBand("");
      setNote("");
      setFollowUpDays(null);
      setPhotoIds([]);
      setContactId("");
      setNextContent("");
      setNextDue("");
      queryClient.invalidateQueries({ queryKey: ["key-actions"] });
      queryClient.invalidateQueries({ queryKey: ["key-accounts"] });
    },
  });

  useEffect(() => {
    if (saved) {
      const t = setTimeout(() => setSaved(false), 3000);
      return () => clearTimeout(t);
    }
  }, [saved]);

  const needsMonth = outcome === "UPCOMING_ORDER" || outcome === "NEW_NEED";

  return (
    <div className="rounded-2xl border border-gray-200/30 p-4">
      <p className="text-base font-semibold text-ink">{customer.customerName}</p>
      <p className="text-xs text-muted-foreground">
        {customer.customerCode} · Đơn cuối {formatDateVN(customer.lastOrderAt)}
        {customer.season && <span className="ml-2 text-amber-400">{SEASON_STAGE_LABEL[customer.season.stage]}</span>}
      </p>

      <Label>Kênh</Label>
      <div className="flex flex-wrap gap-2">
        {CARE_CHANNELS.map((c) => (
          <Chip key={c} active={channel === c} onClick={() => setChannel(c)}>{CARE_CHANNEL_LABEL[c]}</Chip>
        ))}
      </div>

      <Label>Kết quả</Label>
      <div className="flex flex-wrap gap-2">
        {CARE_OUTCOMES.filter((o) => o !== "IN_PROGRESS" && (o !== "RESOLVED" || customer.openIssue) && (o !== "NORMAL" || !customer.customerCode.startsWith("KHM-"))).map((o) => (
          <Chip key={o} active={outcome === o} onClick={() => setOutcome(o)}>{CARE_OUTCOME_LABEL[o]}</Chip>
        ))}
      </div>

      {outcome === "ISSUE" && (
        <>
          <Label>Lý do</Label>
          <div className="flex flex-wrap gap-2">
            {ISSUE_TYPES.map((t) => (
              <Chip key={t} active={issueType === t} onClick={() => setIssueType(t)}>{ISSUE_TYPE_LABEL[t]}</Chip>
            ))}
          </div>
        </>
      )}
      {outcome === "NEW_NEED" && (
        <>
          <Label>Nhóm sản phẩm</Label>
          <input
            value={needGroup}
            onChange={(e) => setNeedGroup(e.target.value)}
            placeholder="Vd: tem decal, túi PE, carton"
            className="w-full rounded-lg border border-gray-200/40 bg-transparent px-3 py-2 text-sm text-ink"
          />
          <Label>Giá trị ước tính</Label>
          <div className="flex flex-wrap gap-2">
            {VALUE_BANDS.map((b) => (
              <Chip key={b} active={needValueBand === b} onClick={() => setNeedValueBand(b)}>{VALUE_BAND_LABEL[b]}</Chip>
            ))}
          </div>
        </>
      )}
      {needsMonth && (
        <>
          <Label>Tháng dự kiến có đơn</Label>
          <div className="flex flex-wrap gap-2">
            {MONTHS.map((m) => (
              <Chip key={m} active={expectedMonth === m} onClick={() => setExpectedMonth(m)}>T{m}</Chip>
            ))}
          </div>
        </>
      )}

      {customer.openIssue && outcome !== "RESOLVED" && (
        <p className="mt-3 text-xs text-amber-400">Khách đang có vấn đề chưa xử lý. Giải quyết xong thì chọn “Đã xử lý xong vấn đề”.</p>
      )}
      <Label>{outcome && NOTE_REQUIRED.includes(outcome) ? (outcome === "RESOLVED" ? "Đã xử lý thế nào (bắt buộc)" : "Ghi chú (bắt buộc)") : "Ghi chú (không bắt buộc)"}</Label>
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={500}
        placeholder="1 dòng"
        className="w-full rounded-lg border border-gray-200/40 bg-transparent px-3 py-2 text-sm text-ink"
      />

      <Label>Ảnh minh chứng (bắt buộc)</Label>
      <PhotoPicker ids={photoIds} onChange={setPhotoIds} />

      {isKey ? (
        <>
          {outcome !== "NO_CONTACT" && (
            <>
              <Label>Người đã liên hệ / gặp (bắt buộc)</Label>
              <div className="flex flex-wrap gap-2">
                {key.data!.contacts.filter((c) => c.active).map((c) => <Chip key={c.id} active={contactId === c.id} onClick={() => setContactId(c.id)}>{c.name}</Chip>)}
              </div>
              {key.data!.contacts.every((c) => !c.active) && <p className="text-xs text-alert">Chưa có người liên hệ — thêm trong hồ sơ khách trọng điểm.</p>}
            </>
          )}
          <Label>Việc tiếp theo và hạn (bắt buộc)</Label>
          <input aria-label="Việc tiếp theo" value={nextContent} onChange={(e) => setNextContent(e.target.value)} className="w-full rounded-lg border border-gray-200/40 bg-transparent px-3 py-2 text-sm text-ink" />
          <input aria-label="Hạn việc tiếp theo" type="date" value={nextDue} onChange={(e) => setNextDue(e.target.value)} className="mt-2 w-full rounded-lg border border-gray-200/40 bg-transparent px-3 py-2 text-sm text-ink" />
        </>
      ) : (
        <>
          <Label>Hẹn chăm sóc lại</Label>
          <div className="flex flex-wrap gap-2">
            {FOLLOW_UPS.map((f) => (
              <Chip key={f.days} active={followUpDays === f.days} onClick={() => setFollowUpDays(followUpDays === f.days ? null : f.days)}>
                {f.label}
              </Chip>
            ))}
          </div>
          {outcome === "NO_CONTACT" && !followUpDays && (
            <p className="mt-2 text-xs text-muted-foreground">Không chọn thì app tự hẹn gọi lại sau 3 ngày.</p>
          )}
        </>
      )}

      {save.isError && <p className="mt-3 text-sm text-alert">{(save.error as Error).message}</p>}
      {saved && (
        <p className="mt-3 flex items-center gap-1.5 text-sm text-success-600">
          <CheckCircle2 className="h-4 w-4" /> Đã lưu
        </p>
      )}
      <button
        disabled={!outcome || save.isPending || photoIds.length === 0 || (NOTE_REQUIRED.includes(outcome) && !note.trim()) || key.isLoading || (isKey && (!nextContent.trim() || !nextDue || (outcome !== "NO_CONTACT" && (!contactId || !note.trim()))))}
        onClick={() => save.mutate()}
        className="mt-4 w-full rounded-lg bg-amber-500 py-2.5 text-sm font-semibold text-black disabled:opacity-40"
      >
        {save.isPending ? "Đang lưu..." : "Lưu"}
      </button>
    </div>
  );
}

function PatternBox({ customer, isBoss, onSaved }: { customer: CareCustomerRow; isBoss: boolean; onSaved: () => void }) {
  const [reason, setReason] = useState("");
  const [reviewDate, setReviewDate] = useState("");
  const vnDate = (days: number) => new Date(Date.now() + 7 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);
  const [pattern, setPattern] = useState<CareCustomerRow["buyingPattern"]>(customer.buyingPattern);
  const [months, setMonths] = useState<number[]>(
    customer.seasonMonths.length ? customer.seasonMonths : customer.suggestedSeasonMonths
  );
  const [lead, setLead] = useState(customer.seasonLeadMonths);

  const save = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/customers/${customer.id}/pattern`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ buyingPattern: pattern, seasonMonths: months, seasonLeadMonths: lead, reason: reason || undefined, reviewDate: reviewDate || undefined }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Không lưu được");
    },
    onSuccess: onSaved,
  });

  const toggle = (m: number) => setMonths((cur) => (cur.includes(m) ? cur.filter((x) => x !== m) : [...cur, m]));
  // Đổi sang vụ/dự án: NVKD phải xin duyệt kèm lý do.
  const asking = !isBoss && pattern !== "REGULAR" && pattern !== customer.buyingPattern;
  const dirty =
    pattern !== customer.buyingPattern ||
    lead !== customer.seasonLeadMonths ||
    (pattern === "SEASONAL" && months.join() !== customer.seasonMonths.join());

  return (
    <div className="rounded-2xl border border-gray-200/30 p-4">
      <p className="text-sm font-semibold text-ink">Kiểu mua của khách</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {(Object.keys(PATTERN_LABEL) as (keyof typeof PATTERN_LABEL)[]).map((p) => (
          <Chip key={p} active={pattern === p} onClick={() => setPattern(p)}>{PATTERN_LABEL[p]}</Chip>
        ))}
      </div>
      {pattern !== "REGULAR" && (
        <p className="mt-2 text-xs text-muted-foreground">
          Khách này không bị chấm cảnh báo theo nhịp đặt hàng thường.
          {pattern === "PROJECT" && " Không nhắc theo lịch."}
        </p>
      )}
      {customer.buyingPattern === "REGULAR" && customer.suggestedSeasonMonths.length > 0 && pattern === "REGULAR" && (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-amber-400">
          <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Lịch sử cho thấy khách hay đặt vào tháng {customer.suggestedSeasonMonths.join(", ")}. Có thể là khách theo vụ.
        </p>
      )}
      {pattern === "SEASONAL" && (
        <>
          <Label>Tháng mua thường</Label>
          <div className="flex flex-wrap gap-2">
            {MONTHS.map((m) => (
              <Chip key={m} active={months.includes(m)} onClick={() => toggle(m)}>T{m}</Chip>
            ))}
          </div>
          {customer.suggestedSeasonMonths.length > 0 && (
            <p className="mt-1.5 text-xs text-muted-foreground">Gợi ý từ lịch sử đơn: tháng {customer.suggestedSeasonMonths.join(", ")}.</p>
          )}
          <Label>Nhắc trước</Label>
          <div className="flex flex-wrap gap-2">
            {[1, 2, 3].map((n) => (
              <Chip key={n} active={lead === n} onClick={() => setLead(n)}>{n} tháng</Chip>
            ))}
          </div>
        </>
      )}
      {pattern !== "REGULAR" && (asking || isBoss) && (
        <>
          <Label>{asking ? "Lý do (bắt buộc)" : "Lý do"}</Label>
          <textarea
            aria-label="Lý do đổi kiểu mua"
            value={reason}
            maxLength={500}
            rows={2}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded-lg border border-gray-200/40 bg-transparent p-2 text-sm text-ink"
          />
          <Label>Ngày xem lại (để trống = 60 ngày, tối đa 180)</Label>
          <input
            type="date"
            aria-label="Ngày xem lại"
            value={reviewDate}
            min={vnDate(0)}
            max={vnDate(180)}
            onChange={(e) => setReviewDate(e.target.value)}
            className="rounded-lg border border-gray-200/40 bg-transparent p-2 text-sm text-ink"
          />
        </>
      )}
      {customer.pendingPattern && (
        <p className="mt-2 text-xs text-amber-400">
          Đang chờ duyệt đổi sang “{PATTERN_LABEL[customer.pendingPattern]}”. Khách vẫn nằm trong danh sách chạm như cũ.
        </p>
      )}
      {save.isError && <p className="mt-3 text-sm text-alert">{(save.error as Error).message}</p>}
      <button
        disabled={(!dirty && !(isBoss && (reason || reviewDate))) || (asking && (!reason.trim() || !!customer.pendingPattern)) || save.isPending}
        onClick={() => save.mutate()}
        className="mt-4 w-full rounded-lg border border-amber-500/50 py-2 text-sm font-semibold text-amber-400 disabled:opacity-40"
      >
        {save.isPending ? "Đang lưu..." : asking ? "Gửi yêu cầu duyệt" : "Lưu kiểu mua"}
      </button>
    </div>
  );
}

/** Trao đổi gần đây với khách: hiện trên đầu form ghi để NVKD đọc lại nội dung/ảnh lần trước trước khi chăm sóc tiếp (mặc định 3 lần gần nhất). */
function History({ customerId }: { customerId: string }) {
  const [all, setAll] = useState(false);
  const { data } = useQuery({
    queryKey: ["care-history", customerId],
    queryFn: async () => {
      const res = await fetch(`/api/customer-care?customerId=${customerId}`);
      if (!res.ok) throw new Error("Không tải được lịch sử");
      return (await res.json()).logs as CareLogRow[];
    },
  });
  if (!data || data.length === 0) {
    return data ? <div className="rounded-2xl border border-dashed border-gray-200/40 p-3 text-xs text-muted-foreground">Chưa có trao đổi nào được ghi với khách này.</div> : null;
  }
  const shown = all ? data : data.slice(0, 3);
  const nextFollowUp = data.find((l) => l.followUpAt)?.followUpAt;
  return (
    <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
      <p className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-ink">
        <span>Trao đổi gần đây</span>
        {nextFollowUp && <span className="text-xs font-normal text-amber-400">Hẹn chăm sóc lại: {formatDateVN(nextFollowUp)}</span>}
      </p>
      <div className="divide-y divide-gray-200/20">
        {shown.map((l) => (
          <div key={l.id} className="py-2 text-sm">
            <p className="text-ink">
              {CARE_OUTCOME_LABEL[l.outcome]} <span className="text-muted-foreground">· {CARE_CHANNEL_LABEL[l.channel]}</span>
            </p>
            <p className="text-xs text-muted-foreground">
              {formatDateVN(l.createdAt)} · {l.employee.name}{l.contact && ` · gặp ${l.contact.name}`}
            </p>
            {(l.issueType || l.needGroup || l.expectedMonth) && (
              <p className="mt-0.5 text-xs text-ink2">
                {l.issueType && <span className="text-alert">{ISSUE_TYPE_LABEL[l.issueType as keyof typeof ISSUE_TYPE_LABEL] ?? l.issueType}. </span>}
                {l.needGroup && <span>{l.needGroup}{l.needValueBand ? ` · ${VALUE_BAND_LABEL[l.needValueBand as keyof typeof VALUE_BAND_LABEL] ?? l.needValueBand}` : ""}. </span>}
                {l.expectedMonth && <span>Dự kiến có đơn T{l.expectedMonth}.</span>}
              </p>
            )}
            {l.note && <p className="mt-0.5 whitespace-pre-wrap text-sm text-ink">{l.note}</p>}
            <PhotoThumbs ids={l.photos?.map((p) => p.id)} />
          </div>
        ))}
      </div>
      {data.length > 3 && (
        <button onClick={() => setAll((v) => !v)} className="mt-2 text-xs font-semibold text-amber-400 hover:underline">
          {all ? "Thu gọn" : `Xem tất cả ${data.length} lần`}
        </button>
      )}
    </div>
  );
}

/** Tab "Chăm sóc" trong hồ sơ khách trọng điểm: dùng lại khung ghi nhanh và lịch sử. */
export function KeyCareTab({ customerId, canEdit }: { customerId: string; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["care-overview"],
    queryFn: async () => {
      const res = await fetch("/api/customer-care/overview");
      if (!res.ok) throw new Error("Không tải được danh sách khách");
      return (await res.json()).customers as CareCustomerRow[];
    },
  });
  const customer = data?.find((c) => c.id === customerId);
  return (
    <div className="space-y-4">
      {canEdit && customer && <QuickLog customer={customer} onSaved={() => queryClient.invalidateQueries({ queryKey: ["care-overview"] })} />}
      <History customerId={customerId} />
    </div>
  );
}
