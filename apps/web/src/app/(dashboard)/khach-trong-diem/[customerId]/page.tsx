import { KeyProfile } from "@/components/key-accounts/KeyProfile";
export default function KeyProfilePage({ params }: { params: { customerId: string } }) {
  return <KeyProfile id={params.customerId} />;
}
