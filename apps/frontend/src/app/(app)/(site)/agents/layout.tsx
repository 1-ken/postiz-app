import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Agent } from '@gitroom/frontend/components/agents/agent';
export const metadata: Metadata = {
  title: 'Postiz - Agent',
  description: 'agents',
};
export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (process.env.DISABLE_AI === 'true') redirect('/launches');
  return <Agent>{children}</Agent>;
}
