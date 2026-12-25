import { ProspectTracker } from "@/components/prospects/ProspectTracker";

export default function ProspectsPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-ink">Khách tiềm năng</h1>
      <ProspectTracker />
    </div>
  );
}
