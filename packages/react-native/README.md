# Novu's React Native SDK for building custom inbox notification experiences.

Novu provides the `@novu/react-native` a React library that helps to add a fully functioning Inbox to your mobile application in minutes. Let's do a quick recap on how you can easily use it in your application.
See full documentation [here](https://docs.novu.co/inbox/react-native/quickstart).

## Installation

- Install `@novu/react-native` npm package in your React Native app (React Native 0.74 or later)

```bash
npm install @novu/react-native
```

## Getting Started

### Sign in with subscriber tokens

Your backend mints a short-lived subscriber token with your Novu secret key, and the app asks for one whenever it needs
a session. The SDK renews it before it expires and retries a request rejected with 401 once.

```tsx
import { NovuProvider } from '@novu/react-native';

export function App({ authToken }: { authToken: string }) {
  return (
    <NovuProvider
      applicationIdentifier="YOUR_APPLICATION_IDENTIFIER"
      getToken={async (request) => {
        const response = await fetch('https://api.your-app.com/novu-token', {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
        });
        // 401 or 403: nobody is signed in, or the topic grant was refused, so Novu signs the Inbox out.
        if (response.status === 401 || response.status === 403) return null;
        if (!response.ok) throw new Error(`Novu token request failed with ${response.status}`);

        return (await response.json()).token;
      }}
    >
      <YourInbox />
    </NovuProvider>
  );
}
```

Use `getToken` on mobile: it sends your app's own auth header. `tokenEndpoint` also works, but it only sends cookies,
and it must be an absolute URL. Pass `initialToken` to skip the first round trip when you already have a token.

The backend route checks your user and mints the token for them:

```ts
app.post('/novu-token', requireUser, async (req, res) => {
  const { topicKey } = req.body;
  // { topicKey } asks for a grant to subscribe to a topic. canJoinTopic is your app's own rule.
  if (topicKey && !(await canJoinTopic(req.user, topicKey))) return res.sendStatus(403);

  const response = await fetch(`https://api.novu.co/v2/subscribers/${encodeURIComponent(req.user.id)}/tokens`, {
    method: 'POST',
    headers: { Authorization: `ApiKey ${process.env.NOVU_SECRET_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(topicKey ? { topic: topicKey } : {}),
  });
  if (!response.ok) return res.sendStatus(502);
  const { data } = await response.json();

  res.json({ token: data.token });
});
```

### Sign in with an HMAC hash

The previous setup still works: pass `subscriber` (or `subscriberId`) and `subscriberHash`, computed on your backend.

```tsx
<NovuProvider applicationIdentifier="YOUR_APPLICATION_IDENTIFIER" subscriber="SUBSCRIBER_ID" subscriberHash="HMAC_HASH">
  <YourInbox />
</NovuProvider>
```

### Background and foreground

While the app is in the background, the OS suspends it and the realtime connection can drop silently. When the app
comes back to the foreground, `NovuProvider` reopens the connection, getting a new token first if the old one expired.

### Build your inbox

```tsx
import { useNotifications } from '@novu/react-native';
import { FlatList, Text } from 'react-native';

function YourInbox() {
  const { notifications, isLoading, fetchMore, hasMore } = useNotifications();

  if (isLoading) return <Text>Loading…</Text>;

  return (
    <FlatList
      data={notifications}
      keyExtractor={(notification) => notification.id}
      renderItem={({ item }) => <Text>{item.subject ?? item.body}</Text>}
      onEndReached={() => hasMore && fetchMore()}
    />
  );
}
```
