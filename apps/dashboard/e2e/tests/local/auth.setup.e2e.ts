import { test } from '@e2e-dev/web';
import { credentials, expect } from 'e2e';

test.setup('Setup: Community sign-in', { sessions: ['dashboard'] }, async ({ app, screen, session }) => {
  const { username, password } = credentials.user('local');
  await app.open('/auth/sign-in');
  await screen.getByPlaceholder('user@example.com').fill(username);
  const field = screen.getByPlaceholder('Password');
  await field.fill(password);
  await field.press('Enter');
  await expect(screen.getByText('Create workflow')).toBeVisible();
  await session.save('dashboard');
});
