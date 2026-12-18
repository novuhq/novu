// The box's own bridge, as the API inside the container reaches it.
export const BRIDGE_URL = 'http://bridge.box.internal:4000/api/novu';
// The agent ids the bridge served at its last sync, a JSON array, for the Slack router.
export const BRIDGE_AGENTS = '/data/bridge/agents.json';
