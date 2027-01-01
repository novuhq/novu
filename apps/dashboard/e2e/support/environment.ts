import { randomInt } from 'node:crypto';

export function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} to run this scenario`);
  return value;
}

export function runToken() {
  return Array.from({ length: 6 }, () => String.fromCharCode(97 + randomInt(26))).join('');
}

export function boxUrl() {
  const url = required('NOVU_BOX_URL');
  if (!/^https:\/\/[a-z0-9-]+\.box\.novu-staging\.co\/?$/.test(url)) {
    throw new Error('NOVU_BOX_URL must point to a Novu dashboard box');
  }
  return new URL(url).origin;
}

export function slackChannel() {
  const url = required('E2E_SLACK_CHANNEL_URL');
  if (!/^https:\/\/app\.slack\.com\/client\/T[A-Z0-9]+\/C[A-Z0-9]+\/?$/.test(url)) {
    throw new Error('Expected a Slack channel URL');
  }
  return url;
}
