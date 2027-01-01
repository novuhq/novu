import { test } from '@e2e-dev/web';
import { unique } from 'e2e';
import { openMail } from '../../support/box';
import { runToken } from '../../support/environment';

test.describe('Agents · web chat', { session: 'dashboard' }, () => {
  test('custom-code conversation', { tags: ['full'] }, async ({ app, agent, browser }) => {
    const run = unique(runToken());
    await app.open();
    await agent.act(
      "Open Agents in the sidebar and open the agent with ID custom-code-agent. Open its Channels tab, click 'Web Chat', then click 'Preview chat'. You write in the 'Message custom-code-agent' box and send with Enter. Wait for each reply before sending the next message."
    );
    await agent.act("Send 'remember note-{run}'. After the reply, send 'history'.", { params: { run } });
    await agent.waitFor(
      "The agent replied 'Noted: note-{run}', then a reply starting 'So far:' that lists your message 'remember note-{run}' and the agent's reply 'Noted: note-{run}'",
      { params: { run } }
    );
    await agent.act("Send 'card'. When the card titled 'Demo card' appears, click its 'Pick me' button.");
    await agent.waitFor(
      "A 'Demo card' with a 'Pick me' button was shown, and after the click the agent replied 'Clicked pick = blue'"
    );
    await agent.act("Send 'choose' and click the option 'eu-west'.");
    await agent.waitFor("The agent replied 'Got it — choose is answered (opt_2).'");
    await agent.act(
      "Send 'ask'. When the question 'What environment should we deploy to?' appears, answer it with 'staging-{run}' (type it into the question's answer field if it has one, otherwise send it as your next message).",
      { params: { run } }
    );
    await agent.waitFor(
      "The agent replied 'Got it — ask is answered (staging-{run}).' (the status word may differ, but staging-{run} is in brackets)",
      { params: { run } }
    );
    await agent.act("Send 'tell'");
    await agent.waitFor(
      "The chat shows the notice 'Deploy finished. v2.4.1 is live.' and the reply 'Posted a one-way notice. Nothing to wait on.'"
    );
    await agent.act(
      "Send 'progress', wait for the completed response, then send 'delete' and wait for its confirmation."
    );
    await agent.waitFor(
      "After 'progress' the agent's reply reads 'Done. This message was edited after it was sent.' (no 'Working on it…' reply is left), and after 'delete' no message 'This message deletes itself.' is left"
    );
    await agent.act("Send 'notify ping-{run}', then send 'done'", { params: { run } });
    await agent.waitFor("The agent replied 'Triggered all-channels-workflow' and then 'Resolving'");
    await openMail(app, browser, run.value, 2);
    await agent.assert(
      "Mailpit has an email 'Bridge email ping-{run}' (from notify) and an email 'Bridge email resolved note-{run}' (sent when the conversation was resolved, with the remembered note)",
      { params: { run } }
    );
  });

  test('AI SDK', { tags: ['full'] }, async ({ app, agent }) => {
    const run = unique(runToken());
    await app.open();
    await agent.act(
      "Open Agents in the sidebar and open the agent with ID ai-sdk-agent. Open its Channels tab, click 'Web Chat', then click 'Preview chat'. You write in the 'Message ai-sdk-agent' box and send with Enter. The agent uses a real model, so wait up to 60 seconds for each reply and accept any wording that means the same."
    );
    await agent.act(
      "Send 'What is the weather in Berlin?'. When it asks to allow the get_weather tool, click 'Allow once'."
    );
    await agent.waitFor("After allowing the tool the agent's reply says it is sunny and 21°C in Berlin");
    await agent.act(
      "Send 'My name is Name-{run}'. After the reply, send 'What is my name? Answer with just the name.'",
      { params: { run } }
    );
    await agent.assert('The last reply contains Name-{run}', { params: { run } });
  });

  test('managed Claude', { tags: ['full'] }, async ({ app, agent }) => {
    const run = unique(runToken());
    await app.open();
    await agent.act("Open Agents in the sidebar and open the agent with ID box-managed (named 'Box managed agent').");
    await agent.waitFor(
      "The agent's overview shows it is Active, its connector is Claude with the API key 'Novu Managed Claude', and the connection shows Connected"
    );
    await agent.act(
      "On the overview find the 'MCPs' section. If Notion is not listed there, click 'Add MCPs', add Notion, and close the sheet. Do not sign in to Notion."
    );
    await agent.waitFor('The MCPs section lists Notion');
    await agent.act(
      "Open its Channels tab, click 'Web Chat', then click 'Preview chat'. You write in the 'Message box-managed' box and send with Enter. The agent uses a real model, so wait up to 60 seconds for each reply. Send 'Reply with exactly the word PONG-{run} and nothing else.'.",
      { params: { run } }
    );
    await agent.waitFor('The agent replied with PONG-{run}', { params: { run } });
    await agent.act("Send 'Who are you? Answer in one sentence.'");
    await agent.waitFor('The reply says it is the Novu Box test agent');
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
      "Send 'Search my Notion workspace for pages about the roadmap.' Wait up to 60 seconds. If a card offers to connect Notion, stop there: do not click it."
    );
    await agent.assert(
      'The agent posted a card that offers to connect Notion (a Connect button or link), instead of searching'
    );
  });

  test('basics', { tags: ['pr-smoke'] }, async ({ app, agent }) => {
    const run = unique(runToken());
    await app.open();
    await agent.act(
      "Open Agents in the sidebar and open the agent with ID custom-code-agent. Open its Channels tab, click 'Web Chat', then click 'Preview chat'. You write in the 'Message custom-code-agent' box and send with Enter. Wait for each reply before sending the next message."
    );
    await agent.act("Send 'remember note-{run}', then send 'recall'", { params: { run } });
    await agent.waitFor("The agent replied 'Noted: note-{run}' and then 'You asked me to remember: note-{run}'", {
      params: { run },
    });
    await agent.act("Send 'card'. When the card titled 'Demo card' appears, click its 'Pick me' button.");
    await agent.waitFor(
      "A 'Demo card' with a 'Pick me' button was shown, and after the click the agent replied 'Clicked pick = blue'"
    );
    await agent.act("Send 'weather Berlin'. When it asks to allow the get_weather tool, click 'Allow once'.");
    await agent.waitFor("After allowing the tool the agent replied 'Sunny, 21°C in Berlin'");
    await agent.act(
      "Send 'approve'. When the 'Deploy v2.4.1 to production?' card appears, click its 'Approve' button."
    );
    await agent.assert(
      "The approval card shows Approved and the agent replied 'Got it — approve is approved (approve).'"
    );
  });

  test('custom-code approvals', { tags: ['full'] }, async ({ app, agent }) => {
    const run = unique(runToken());
    await app.open();
    await agent.act(
      "Open Agents in the sidebar and open the agent with ID custom-code-agent. Open its Channels tab, click 'Web Chat', then click 'Preview chat'. You write in the 'Message custom-code-agent' box and send with Enter. Wait for each reply before sending the next message."
    );
    await agent.act("Send 'weather Berlin'. When it asks to allow the get_weather tool, click 'Allow once'.");
    await agent.waitFor("The 'Allow once' and 'Deny' buttons are gone and the agent replied 'Sunny, 21°C in Berlin'");
    await agent.act("Send 'weather Paris'. When it asks to allow the get_weather tool, click 'Deny'.");
    await agent.waitFor(
      "The 'Allow once' and 'Deny' buttons are gone and the agent replied 'Skipped get_weather' (not a weather report for Paris)"
    );
    await agent.act("Send 'approve'. On the 'Deploy v2.4.1 to production?' card click the deny button.");
    await agent.waitFor(
      "The agent replied 'Got it — approve is' followed by a denied or rejected status, not approved"
    );
    await agent.act("Send 'multi-approve'. On the 'Deploy v2.4.1 to production?' card click 'Approve'.");
    await agent.waitFor("The agent replied 'Got it — approve is approved (approve).'");
    await agent.act(
      "Send 'custom-approve'. On the card 'Deploy v2.4.1 to production?' with the subtitle 'From Deployment Agent', click 'Yes'."
    );
    await agent.waitFor(
      "The card had 'Yes' and 'No' buttons, and after 'Yes' the agent replied 'Got it — approve is approved' (with an option in brackets)"
    );
    await agent.act(
      "Send 'custom-chrome-approve'. On the card that says 'This is a custom chrome approval card.', click 'No'."
    );
    await agent.assert(
      "The card had 'Yes' and 'No' buttons, and after 'No' the agent replied 'Got it — approve is' followed by a denied or rejected status"
    );
  });
});
