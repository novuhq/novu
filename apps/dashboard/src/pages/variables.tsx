import { AnimatedOutlet } from '@/components/animated-outlet';
import { DashboardLayout } from '@/components/dashboard-layout';
import { PageMeta } from '@/components/page-meta';
import { VariableList } from '@/components/variables/variable-list';

export const VariablesPage = () => {
  return (
    <>
      <PageMeta title="Variables" />
      <DashboardLayout headerStartItems={<h1 className="text-fg-base">Variables</h1>}>
        <VariableList />
        <AnimatedOutlet />
      </DashboardLayout>
    </>
  );
};
