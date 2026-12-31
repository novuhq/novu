import { useAuth } from '@/context/auth/hooks';

export function WelcomeHeading({ subtitle = "Let's get this setup." }: { subtitle?: string }) {
  const { currentUser } = useAuth();
  const firstName = currentUser?.firstName?.trim();
  const title = firstName ? `Welcome, ${firstName}.` : 'Welcome.';

  return (
    <div className="flex items-center px-2 py-2">
      <h1 className="text-fg-base text-label-xlarge-plus text-nowrap leading-6">{title}</h1>
      <span className="text-fg-muted text-label-xlarge ml-1 text-nowrap">{subtitle}</span>
    </div>
  );
}
