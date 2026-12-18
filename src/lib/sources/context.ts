import type { FetchState } from "./http";
import type { PoliteClient } from "./polite";

/** What the pipeline hands every source adapter. */
export interface SourceContext {
  client: PoliteClient;
  /** Validators from the previous run, for a conditional GET of the feed URL. */
  previous?: FetchState;
  /** When true, adapters record a content hash and treat identical bodies as not-modified. */
  trackContentHash?: boolean;
}
