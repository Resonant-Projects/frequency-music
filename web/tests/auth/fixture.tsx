import type { ConvexClient } from "convex/browser";
import { useClerk } from "@resonant-projects/clerk-solidjs";
import { render } from "@solidjs/web";
import { AuthGate } from "../../src/components/auth-gate";
import {
  AppClerkProvider,
  createConvexClerkAuthAdapter,
  useClerkAuthSnapshot,
} from "../../src/integrations/clerk";
import { ConvexProviderWithClerk } from "@resonant-projects/convex-solidjs/clerk";
import { fixtureLog } from "./clerk-fixture";

type FetchToken = (args: {
  forceRefreshToken: boolean;
}) => Promise<string | null>;

const convexLog = {
  setAuthCalls: 0,
  tokens: [] as (string | null)[],
};
let fetchConvexToken: FetchToken | undefined;

// ConvexProviderWithClerk only calls `setAuth`; this one fetches a token the way the
// real client does and records it.
const fakeConvexClient = {
  onUpdate() {
    throw new Error("Unexpected subscription in auth fixture");
  },
  setAuth(fetchToken: FetchToken, onChange: (authed: boolean) => void) {
    convexLog.setAuthCalls += 1;
    fetchConvexToken = fetchToken;
    void fetchToken({ forceRefreshToken: false }).then((token) => {
      convexLog.tokens.push(token);
      onChange(token !== null);
    });
  },
} as unknown as ConvexClient;

function Probe() {
  const snapshot = useClerkAuthSnapshot();
  const clerk = useClerk();
  return (
    <section>
      <h1>Protected content</h1>
      <p data-testid="user">{snapshot().userId}</p>
      <button type="button" onClick={() => void clerk().signOut()}>
        Sign out
      </button>
    </section>
  );
}

const ConvexApp = () => (
  <ConvexProviderWithClerk
    client={fakeConvexClient}
    useAuth={createConvexClerkAuthAdapter}
  >
    <AuthGate>
      <Probe />
    </AuthGate>
  </ConvexProviderWithClerk>
);

Object.assign(window, {
  authFixture: {
    clerk: fixtureLog,
    convex: convexLog,
    async forceRefreshToken() {
      if (!fetchConvexToken) throw new Error("Convex has no token fetcher");
      const token = await fetchConvexToken({ forceRefreshToken: true });
      convexLog.tokens.push(token);
      return token;
    },
  },
});

render(
  () => (
    <AppClerkProvider>
      <ConvexApp />
    </AppClerkProvider>
  ),
  document.getElementById("app")!,
);
