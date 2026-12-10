import * as vb2tr from "./vb2tr.js";
import * as radar from "./radar.js";
import * as vb2liq from "./vb2liq.js";
import * as vb2map from "./vb2map.js";
import * as peer2per from "./peer2per.js";
import { offlineService } from "../service.js";

export const providers = [vb2tr, radar, vb2liq, vb2map, peer2per];

/**
 * Каждый провайдер изолирован: сбой одного не мешает остальным.
 */
export async function collectAll(ctx) {
  const results = await Promise.all(
    providers.map(async (provider) => {
      try {
        return await provider.collect(ctx);
      } catch (error) {
        return offlineService(provider.meta, error, {
          checkedAt: new Date(ctx.now()).toISOString(),
        });
      }
    }),
  );

  return results.sort((left, right) => left.order - right.order);
}
