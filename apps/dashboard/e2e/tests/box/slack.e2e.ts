import { test } from '@e2e-dev/web';
import { unique } from 'e2e';
import { signIn } from '../../support/auth';
import { boxUrl, runToken, slackChannel } from '../../support/environment';

test.describe('Agents · Slack', { session: 'slack', tags: ['full-slack'], serial: true }, () => {
  test('custom-code cards and approvals', async ({ app, agent }) => {
    const run = unique(runToken());
    const box = new URL(boxUrl()).hostname.split('.')[0];
    await app.open(slackChannel());
    await agent.act(
      "Find this box's message in #novu-box: posted by Novu Box, it says '{box} ready · Talk to:' and has a button per agent. If it is not in view, search Slack for '{box} ready' in #novu-box and jump to the message in the channel. Click its 'custom-code' button. Slash commands are blocked for guests, so do not use /novu-box.",
      { params: { box } }
    );
    await agent.waitFor('A message only visible to you says "You\'re talking to {box} · custom-code"', {
      params: { box },
    });
    await agent.act(
      "Post a new message in the channel: type '@Novu', pick 'Novu Box' from the list, then type ' hello {run}' and press Enter. Wait up to 90 seconds (a sleeping box wakes first) for a reply in the thread of your message, then open that thread.",
      { params: { run } }
    );
    await agent.waitFor(
      "In the thread Novu Box replied with the custom-code agent's list of commands (it starts 'Custom-code agent')"
    );
    await agent.act(
      "Everything from now on goes in that thread's reply box, with no mention: the agent reads the first word as the command. Wait for each reply. Send 'remember slack-{run}', then 'recall'.",
      { params: { run } }
    );
    await agent.waitFor("Novu Box replied 'Noted: slack-{run}' and then 'You asked me to remember: slack-{run}'", {
      params: { run },
    });
    await agent.act("Send 'card'. On the 'Demo card' that appears, click 'Pick me'.");
    await agent.waitFor(
      "A 'Demo card' with a 'Pick me' button was posted, and after the click Novu Box replied 'Clicked pick = blue'"
    );
    await agent.act(
      "Send 'choose' and click 'eu-west'. Then send 'approve' and click the approve button on 'Deploy v2.4.1 to production?'."
    );
    await agent.waitFor(
      "Novu Box replied 'Got it — choose is answered' (with an option id) after the pick, and 'Got it — approve is approved' after the approval"
    );
    await agent.act(
      "Send 'ask'. When the question 'What environment should we deploy to?' appears, answer it with 'staging-{run}': use the question's own answer button or field (for example a button that opens a form) if it has one, otherwise reply 'staging-{run}' in the thread.",
      { params: { run } }
    );
    await agent.waitFor(
      "Novu Box replied 'Got it — ask is answered (staging-{run}).' (the status word may differ, but staging-{run} is in brackets)",
      { params: { run } }
    );
    await agent.act(
      "Send 'custom-approve'. On the card 'Deploy v2.4.1 to production?' with the subtitle 'From Deployment Agent', click 'Yes'."
    );
    await agent.waitFor(
      "The card had 'Yes' and 'No' buttons, and after 'Yes' Novu Box replied 'Got it — approve is approved' (with an option in brackets)"
    );
    await agent.act(
      "Send 'custom-chrome-approve'. On the card that says 'This is a custom chrome approval card.', click 'No'."
    );
    await agent.waitFor(
      "The card had 'Yes' and 'No' buttons, and after 'No' Novu Box replied 'Got it — approve is' followed by a denied or rejected status"
    );
    await agent.act(
      "Send 'weather Berlin' and click the button that allows the get_weather tool to run (for example 'Allow once' or 'Approve'). Then send 'weather Paris' and click the button that denies it."
    );
    await agent.waitFor(
      "Novu Box replied 'Sunny, 21°C in Berlin' after allowing, and 'Skipped get_weather' after denying"
    );
    await agent.act("Send 'done'");
    await agent.assert("Novu Box replied 'Resolving'");
  });

  test('channel features', async ({ app, agent }) => {
    const run = unique(runToken());
    const box = new URL(boxUrl()).hostname.split('.')[0];
    await app.open(slackChannel());
    await agent.act(
      "Find this box's message in #novu-box: posted by Novu Box, it says '{box} ready · Talk to:' and has a button per agent. If it is not in view, search Slack for '{box} ready' in #novu-box and jump to the message in the channel. Click its 'custom-code' button. Slash commands are blocked for guests, so do not use /novu-box.",
      { params: { box } }
    );
    await agent.waitFor('A message only visible to you says "You\'re talking to {box} · custom-code"', {
      params: { box },
    });
    await agent.act(
      "Post a new message in the channel: type '@Novu', pick 'Novu Box' from the list, then type ' hello {run}' and press Enter. Wait up to 90 seconds for a reply in the thread of your message, then open that thread.",
      { params: { run } }
    );
    await agent.waitFor(
      "In the thread Novu Box replied with the custom-code agent's list of commands (it starts 'Custom-code agent')"
    );
    await agent.act(
      "Everything from now on goes in that thread's reply box, with no mention: the agent reads the first word as the command. Wait for each reply. Send 'quote hello-{run}'.",
      { params: { run } }
    );
    await agent.waitFor("Novu Box replied with a message starting 'You said:' that contains 'quote hello-{run}'", {
      params: { run },
    });
    await agent.act("Send 'history'");
    await agent.waitFor(
      "Novu Box replied with a message starting 'So far:' that lists your message 'quote hello-{run}' and its reply starting 'You said:'",
      { params: { run } }
    );
    await agent.act("Send 'tell'");
    await agent.waitFor(
      "Novu Box posted the notice 'Deploy finished. v2.4.1 is live.' and replied 'Posted a one-way notice. Nothing to wait on.'"
    );
    await agent.act("Send 'react'");
    await agent.waitFor("A 👍 reaction from Novu Box appears on your 'react' message");
    await agent.act("Send 'file'");
    await agent.waitFor("Novu Box replied 'Here is the sends report.' with a file named sends.csv attached");
    await agent.act("Send 'progress' and wait for its completed response");
    await agent.waitFor(
      "Novu Box's reply reads 'Done. This message was edited after it was sent.' (it was edited from 'Working on it…')"
    );
    await agent.act("Send 'delete' and wait for the deletion confirmation");
    await agent.waitFor(
      "No message 'This message deletes itself.' is left in the thread (it may show as deleted, or be gone)"
    );
    await agent.act("Add the 👀 (eyes) reaction to your own 'file' message in the thread");
    await agent.waitFor("Novu Box replied 'Saw eyes added'");
    await agent.act(
      "Find your own message whose whole text is exactly 'react' (it has Novu Box's 👍 on it; it is not your 'file' message, which has your 👀). Hover that 'react' message, click More actions, then Edit message, change its text to 'react edited-{run}', and save.",
      { params: { run } }
    );
    await agent.waitFor(
      'Your edited message now reads \'react edited-{run}\', and Novu Box replied that you edited "react" to "react edited-{run}"',
      { params: { run } }
    );
    await agent.act(
      "In the thread's reply box, attach tests/fixtures/box-upload.txt from the project, type 'upload' and send it."
    );
    await agent.waitFor("Novu Box replied 'Got box-upload.txt'", { timeout: 60_000 });
    await agent.assert("The thread contains your attachment box-upload.txt and Novu Box's reply 'Got box-upload.txt'.");
  });

  test('managed Claude', async ({ app, agent }) => {
    const run = unique(runToken());
    const box = new URL(boxUrl()).hostname.split('.')[0];
    await app.open();
    await signIn(agent, 'box');
    await agent.act(
      "Open Agents in the sidebar and open the agent with ID box-managed (named 'Box managed agent'). On its overview find the 'MCPs' section. If Notion is not listed there, click 'Add MCPs', add Notion, and save. Do not sign in to Notion."
    );
    await agent.waitFor("The box-managed agent's MCPs section lists Notion");
    await app.open(slackChannel());
    await agent.act(
      "Find this box's message in #novu-box: posted by Novu Box, it says '{box} ready · Talk to:' and has a button per agent. If it is not in view, search Slack for '{box} ready' in #novu-box and jump to the message in the channel. Click its 'box-managed' button. Slash commands are blocked for guests, so do not use /novu-box.",
      { params: { box } }
    );
    await agent.waitFor('A message only visible to you says "You\'re talking to {box} · box-managed"', {
      params: { box },
    });
    await agent.act(
      "Post a new message in the channel: type '@Novu', pick 'Novu Box' from the list, then type ' Reply with exactly the word PONG-{run} and nothing else.' and press Enter. This agent uses a real model: wait up to 90 seconds (a sleeping box wakes first) for a reply in the thread of your message, then open that thread.",
      { params: { run } }
    );
    await agent.waitFor('In that thread Novu Box replied PONG-{run}', { params: { run } });
    await agent.act(
      'Send "Use your bash tool to run echo hi-{run}, then reply with exactly what it printed." Wait for approval without accepting it.',
      { params: { run } }
    );
    await agent.waitFor(
      'The approval is for exactly echo hi-{run}, with a deny option and a one-time approval option.',
      { params: { run } }
    );
    await agent.act('Allow only echo hi-{run} once. Do not choose Always allow.', { params: { run } });
    await agent.waitFor('The agent replied with the output hi-{run}.', { params: { run }, timeout: 90_000 });
    await agent.act(
      "In the same thread, send 'Search my Notion workspace for pages about the roadmap.' Wait up to 90 seconds. If a card offers to connect Notion, stop there: do not click it."
    );
    await agent.assert(
      'Novu Box posted a card in the thread that offers to connect Notion (with a Connect button or link), instead of searching'
    );
  });
});
