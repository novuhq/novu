import { credentials, secrets, type TestFixtures } from 'e2e';

export async function signIn(agent: TestFixtures['agent'], account: string) {
  const { username, password } = credentials.user(account);
  await agent.act('Sign in with email {username}, continue and enter {password}. Do not use social login.', {
    params: { username, password },
  });
}

export async function signUp(agent: TestFixtures['agent'], account: 'core' | 'onboarding' | 'signup') {
  const { username, password } = credentials.user(account);
  const name = username.split('@')[0].replace(/^signup\+/, '');
  await agent.act(
    'Create a new account with email {username} and password {password}. Use first name Signup and last name {name} if needed. Stop at verification.',
    {
      params: { username, password, name },
    }
  );
  await agent.act(
    'If email verification is requested, enter {code}. Stop before creating an organization or starting onboarding.',
    {
      params: { code: secrets.get(`${account}Code`) },
    }
  );
  return { username, name };
}
