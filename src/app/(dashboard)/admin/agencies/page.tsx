import { listAgencies } from "@/actions/agencies";
import { AgenciesList } from "@/components/admin/agencies/AgenciesList";

export default async function AgenciesPage() {
  const agencies = await listAgencies();
  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8">
      <AgenciesList agencies={agencies} />
    </div>
  );
}
