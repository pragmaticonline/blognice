// Miniflare 5 dropped the flat v4 constructor shape used across the test
// suite. `convertV4MiniflareOptions` is Miniflare's own migration path from
// the v4 shape to the v5 `workers`/`config` shape, so tests keep writing
// v4 options (script, d1Databases, bindings, ...) and this wrapper converts.
import { Miniflare as BaseMiniflare, convertV4MiniflareOptions } from "miniflare";

export class Miniflare extends BaseMiniflare {
  constructor(opts = {}) {
    super(convertV4MiniflareOptions(opts));
  }

  async setOptions(opts = {}) {
    return super.setOptions(convertV4MiniflareOptions(opts));
  }
}

export default Miniflare;
