import { type Browser, test } from '@e2e-dev/web';
import { expect, unique } from 'e2e';
import { checkInApp, communityUrl, openMail, searchMail } from '../../support/box';
import { runToken } from '../../support/environment';

async function writeStep(browser: Browser, field: 'subject' | 'body', text: string) {
  const editor = browser.locator('#editor-panel [contenteditable="true"]').nth(field === 'subject' ? 0 : 1);
  await editor.click();
  const [saved] = await Promise.all([
    browser.waitForResponse({ method: 'PUT', url: '**/workflows/*' }, { timeout: 15_000 }),
    editor.pressSequentially(text, { delay: 35 }),
  ]);
  if (saved.status !== 200) throw new Error(`Workflow save failed: ${saved.status}`);
}

async function reloadEmail(browser: Browser, subject: string) {
  await browser.locator('#preview-panel').filter({ hasText: subject }).waitFor();
  const off = await browser.onDialog(async (dialog) => {
    if (dialog.type !== 'beforeunload') throw new Error(`Unexpected ${dialog.type} dialog`);
    await dialog.accept();
  });
  try {
    await browser.reload({ timeout: 15_000 });
  } finally {
    await off();
  }
  await browser.locator('#editor-panel .cm-content').filter({ hasText: subject }).waitFor();
}

const testWorkflow =
  'Return to the workflow canvas. Click Test Workflow or Trigger in the header. Leave the recipient and payload unchanged and submit the test once.';

test.describe('Editor', { session: 'dashboard' }, () => {
  test('In-App and Email, sent', { tags: ['full', 'community'] }, async ({ app, agent, browser }) => {
    const run = unique(runToken());
    await app.open();
    await agent.act("Open Workflows and create a new blank workflow named 'ta build {run}'.", { params: { run } });
    await agent.act('Add an In-App step and open its content editor. Leave the fields empty.');
    await writeStep(browser, 'subject', `In-app ${run.value}`);
    await writeStep(browser, 'body', `Hi {{subscriber.firstName}}, in-app ${run.value}`);
    await agent.act(
      'Go back to the canvas, add an Email step after In-App and open its content editor. Leave the fields empty.'
    );
    await writeStep(browser, 'subject', `Email ${run.value} for {{subscriber.firstName}}`);
    await writeStep(browser, 'body', `Email body ${run.value}`);
    await reloadEmail(browser, `Email ${run.value}`);
    await agent.act('Return to the canvas and open the In-App step editor.');
    const fields = browser.locator('#editor-panel [contenteditable="true"]');
    await fields
      .first()
      .filter({ hasText: `In-app ${run.value}` })
      .waitFor();
    await fields
      .nth(1)
      .filter({ hasText: 'subscriber.firstName' })
      .filter({ hasText: `, in-app ${run.value}` })
      .waitFor();
    await agent.act('Return to the canvas and open the Email editor.');
    await fields
      .first()
      .filter({ hasText: `Email ${run.value} for` })
      .filter({ hasText: 'subscriber.firstName' })
      .waitFor();
    await fields
      .nth(1)
      .filter({ hasText: `Email body ${run.value}` })
      .waitFor();
    await agent.act(testWorkflow);
    await agent.waitFor(
      'The run in the right-hand sidebar (or in the Activity Feed) shows both the In-App and the Email step completed, none failed',
      { timeout: 60_000 }
    );
    await openMail(app, browser, `Email ${run.value}`, 1);
    const firstName = app.baseUrl === communityUrl ? 'agent' : 'Agent';
    const subject = `Email ${run.value} for ${firstName}`;
    const mail = await searchMail(browser, `Email ${run.value}`);
    expect(mail.messages.map((message) => message.subject)).toEqual([subject]);
    await agent.act('Open the email with subject {subject}.', { params: { subject } });
    await agent.waitFor("The body contains 'Email body {run}'.", { params: { run } });
    await app.open();
    await agent.waitFor('The Workflows page has loaded.');
    await checkInApp(browser, run.value, firstName);
  });

  test('SMS, Push and Chat, sent', { tags: ['full'] }, async ({ app, agent, browser }) => {
    const run = unique(runToken());
    await app.open();
    await agent.act("Open Workflows and create a new blank workflow named 'ta channels {run}'.", { params: { run } });
    await agent.act(
      "Add an SMS step and open its editor. Click into the message body and type 'SMS {run} for {{subscriber.firstName}}' key by key. Do not fill or paste. Wait for the change to be saved.",
      { params: { run } }
    );
    await agent.act(
      "Go back to the workflow canvas, add a Push step after the SMS step and open its editor. Type the subject 'Push {run}' and the body 'Push {run} for {{subscriber.firstName}}' key by key. Wait for the change to be saved.",
      { params: { run } }
    );
    await agent.act(
      "Go back to the workflow canvas, add a Chat step after the Push step and open its editor (close any recommendation popup first; pick Chat, not In-App). Type the body 'Chat {run} for {{subscriber.firstName}}' key by key. Wait for the change to be saved.",
      { params: { run } }
    );
    await agent.act('Reload and open the SMS editor.');
    await agent.waitFor('The body is SMS {run} for {{subscriber.firstName}}.', { params: { run } });
    await agent.act('Return to the canvas and open the Push editor.');
    await agent.waitFor('Subject is Push {run} and body is Push {run} for {{subscriber.firstName}}.', {
      params: { run },
    });
    await agent.act('Return to the canvas and open the Chat editor.');
    await agent.waitFor('The body is Chat {run} for {{subscriber.firstName}}.', { params: { run } });
    await agent.act(
      "Click the 'Trigger' tab at the top of the workflow. Leave the 'Send to' and 'Payload' panels as they are and click 'Test workflow'."
    );
    await agent.waitFor(
      'The run (right-hand sidebar or Activity Feed) shows the SMS, Push and Chat steps completed, none failed',
      { timeout: 60_000 }
    );
    await openMail(app, browser, run.value, 3);
    await agent.assert(
      "Mailpit shows three messages for your token: an SMS 'SMS {run} for Agent', a push 'Push {run} for Agent' (or with subject 'Push {run}'), and a chat 'Chat {run} for Agent'. 'Agent' is the signed-in user's first name, so the variable was filled in.",
      { params: { run } }
    );
  });

  test('delay, digest and throttle steps', { tags: ['full', 'community'] }, async ({ app, agent, browser }) => {
    const run = unique(runToken());
    await app.open();
    await agent.act("Open Workflows and create a new blank workflow named 'ta timing {run}'.", { params: { run } });
    await agent.act('Add a Delay step and open it. Set the delay to 2 minutes. Wait for the change to be saved.');
    await agent.act(
      'Go back to the workflow canvas, add a Digest step after the Delay step and open it. Set the digest window to 10 minutes. Wait for the change to be saved.'
    );
    await agent.act(
      'Go back to the workflow canvas, add a Throttle step after the Digest step and open it. Set it to allow 3 executions per 1 hour. Wait for the change to be saved.'
    );
    await agent.act(
      'Return to the canvas, add an In-App step after Throttle and open its content editor. Leave the fields empty.'
    );
    await writeStep(browser, 'body', `Timing ${run.value}`);
    await agent.act('Reload the workflow and return to the canvas.');
    await agent.waitFor('The canvas shows Delay, Digest, Throttle and In-App in that order.');
    await agent.act('Open the Delay step.');
    await agent.waitFor('The delay is 2 minutes.');
    await agent.act('Return to the canvas and open the Digest step.');
    await agent.waitFor('The digest window is 10 minutes.');
    await agent.act('Return to the canvas and open the Throttle step.');
    await agent.waitFor('The throttle allows 3 executions per hour.');
    await agent.act('Return to the canvas and open the In-App editor.');
    await agent.assert('The In-App body is Timing {run}.', { params: { run } });
  });

  test('publish to Production', { tags: ['full', 'community'] }, async ({ app, agent, browser }) => {
    const run = unique(runToken());
    await app.open();
    await agent.act(
      "Open Workflows and create a new blank workflow named 'ta publish {run}'. Add an In-App step and open its content editor. Leave the fields empty.",
      { params: { run } }
    );
    await writeStep(browser, 'body', `Published ${run.value}`);
    await agent.act(
      "Click 'Publish changes' in the page header. The dialog lists every unpublished change, including other tests' workflows and agents: untick the section checkboxes so nothing is selected, then tick only the workflow 'ta publish {run}'. Publish.",
      { params: { run } }
    );
    await agent.waitFor(
      "The publish succeeded: either the confirmation lists 'ta publish {run}' as live in Production, or the dialog closed and the workflow has no unpublished changes.",
      { params: { run } }
    );
    await agent.act('Switch to Production via the confirmation dialog or environment selector, then open Workflows.');
    await agent.waitFor("In Production the workflow list includes 'ta publish {run}'", { params: { run } });
    await agent.act("Open 'ta publish {run}' in Production and open its In-App step", { params: { run } });
    await agent.assert("The Production In-App step's body is 'Published {run}'", { params: { run } });
  });

  test('an email workflow, sent', { tags: ['pr-smoke', 'community'] }, async ({ app, agent, browser }) => {
    const run = unique(runToken());
    await app.open();
    await agent.act("Open Workflows and create a new blank workflow named 'ta smoke {run}'.", { params: { run } });
    await agent.act('Add an Email step and open its content editor. Leave the fields empty.');
    await writeStep(browser, 'subject', `Smoke ${run.value} for {{subscriber.firstName}}`);
    await reloadEmail(browser, `Smoke ${run.value}`);
    await agent.waitFor("After a reload the Email step's subject is 'Smoke {run} for {{subscriber.firstName}}'", {
      params: { run },
    });
    await agent.act(testWorkflow);
    await openMail(app, browser, `Smoke ${run.value}`, 1);
    const firstName = app.baseUrl === communityUrl ? 'agent' : 'Agent';
    const mail = await searchMail(browser, `Smoke ${run.value}`);
    expect(mail.messages.map((message) => message.subject)).toEqual([`Smoke ${run.value} for ${firstName}`]);
  });
});
