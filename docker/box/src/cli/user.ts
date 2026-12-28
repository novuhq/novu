import * as z from 'zod';
import { log } from '../node/main.ts';
import { CreatedTestUser, SeedSignIn, TestUsers } from '../shared/contracts.ts';
import { boxOfTestUser, boxOrigin } from '../shared/names.ts';
import { cloudTarget } from './cloud.ts';
import { hostBoxes, hubToken } from './cloud-http.ts';

export async function createUser(box: string, asJson: boolean): Promise<number> {
  const { email, password, pruned } = await hostBoxes(`users/${box}`, CreatedTestUser, {
    method: 'POST',
    token: hubToken,
  });
  if (pruned.length) log(`deleted throwaway users first, to stay under Clerk's limit: ${pruned.join(', ')}`);
  const url = boxOrigin(box);
  console.log(
    asJson
      ? JSON.stringify({ box, email, password, url })
      : `email: ${email}\npassword: ${password}\nsign in at: ${url}`
  );

  return 0;
}

export async function seedUser(box: string, asJson: boolean): Promise<number> {
  const { email, url } = await hostBoxes(`users/${box}/seed`, SeedSignIn, { method: 'POST', token: hubToken });
  console.log(asJson ? JSON.stringify({ box, email, url }) : `${email}: open within 10 minutes, once\n${url}`);

  return 0;
}

export async function listUsers(limit: number): Promise<number> {
  const { total, users, prune } = await hostBoxes(`users?limit=${limit}`, TestUsers, { token: hubToken });
  for (const user of users) console.log(`${user.email}  ${user.createdAt}${user.live ? '' : '  (its box is gone)'}`);
  console.log(
    `${total} Clerk users, ${users.length} of them boxes' test users; a create with a limit of ${limit} deletes first: ${prune.join(', ') || 'none'}`
  );

  return 0;
}

export async function inUserBox(command: 'team' | 'channels', email: string): Promise<number> {
  const target = cloudTarget({ box: testUserBox(email), token: hubToken });
  await target.ready();

  return target.box([command, email]);
}

export async function deleteUser(email: string): Promise<number> {
  testUserBox(email);
  await hostBoxes(`users/${encodeURIComponent(email)}`, z.unknown(), { method: 'DELETE', token: hubToken });
  log(`deleted ${email}`);

  return 0;
}

function testUserBox(email: string): string {
  const box = boxOfTestUser(email);
  if (!box) throw new Error(`not a test user: ${email} (agent+<box>.<id>@novu.co, from \`box user create\`)`);

  return box;
}
