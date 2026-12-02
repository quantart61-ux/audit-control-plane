// Depends only on @acp/domain (.dependency-cruiser.cjs). Phase 3 adds ports and use cases.
import { DOMAIN_LAYER } from "@acp/domain";

export const APPLICATION_LAYER = "application" as const;
export const LAYERS = [DOMAIN_LAYER, APPLICATION_LAYER] as const;
