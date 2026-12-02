import { fakeProvider } from "./fake";
import type { GmProvider } from "./provider";

export type { GmInput, GmProvider, GmReply } from "./provider";

// Every provider, by its GM_PROVIDER name. A new provider is one more entry.
const PROVIDERS: Record<string, GmProvider> = { fake: fakeProvider };

/** The provider GM_PROVIDER names (default fake). An unknown name stops startup with this message. */
export function providerFromEnv(env: Record<string, string | undefined> = process.env): GmProvider {
  const name = env.GM_PROVIDER ?? "fake";
  const provider = PROVIDERS[name];
  if (!provider) throw new Error(`Unknown GM_PROVIDER "${name}"; known: ${Object.keys(PROVIDERS).join(", ")}`);
  return provider;
}
