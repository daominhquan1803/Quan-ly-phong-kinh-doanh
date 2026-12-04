import { KeyAccountList } from "@/components/key-accounts/KeyAccountList";

export default function KeyAccountsPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-ink">Khách trọng điểm</h1>
      <KeyAccountList />
    </div>
  );
}
