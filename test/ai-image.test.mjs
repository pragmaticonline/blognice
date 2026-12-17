import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import {
  AI_BRIEF_MODEL,
  AI_IMAGE_MODEL,
  AI_IMAGE_PROMPT_MAX,
  buildFallbackBrief,
  buildImagePrompt,
  buildSourceContext,
  rewriteRealWorldFigures,
  sanitizeTextRequests,
  scrubTextLayoutRequests,
  buildGrokImagePrompt,
} from "../src/ai-image.ts";

test("post source context prioritizes the title and stays bounded", () => {
  const source = buildSourceContext({
    prompt: "",
    mode: "post",
    blogTitle: "Example",
    postTitle: "A wide world",
    postBody: "Body ".repeat(5000),
  });
  assert.match(source, /POST TITLE — PRIMARY SUBJECT: A wide world/);
  assert.ok(source.indexOf("A wide world") < source.indexOf("Body Body"));
  assert.ok(source.length <= 12_000);
});

test("whole-blog source context contains blog identity and post themes", () => {
  const source = buildSourceContext({
    mode: "blog",
    blogTitle: "Field Notes",
    blogDescription: "Ideas from the road",
    blogPosts: [{ title: "Bangkok", body_md: "Markets and city life" }],
  });
  assert.match(source, /Field Notes/);
  assert.match(source, /Bangkok/);
});

test("final image prompt uses wide framing without inviting generic scenery", () => {
  const prompt = buildImagePrompt("A portrait of a watchmaker at work", "editorial-photo");
  assert.match(prompt, /Subject and action/);
  assert.match(prompt, /16:9 horizontal editorial thumbnail/);
  assert.match(prompt, /natural-light editorial photograph/);
  assert.match(prompt, /lettering, or readable words/);
  assert.match(prompt, /browser window, website, article page/);
  assert.match(prompt, /TEXT BAN/);
  assert.match(prompt, /rendered completely blank/);
  assert.match(prompt, /zero readable or pseudo-readable marks/);
  assert.doesNotMatch(prompt, /Landscape composition/);
  assert.ok(prompt.length <= AI_IMAGE_PROMPT_MAX);
});

test("creative direction can replace the post context", () => {
  const source = buildSourceContext({
    prompt: "A surreal red telephone booth in a flooded library",
    mode: "prompt",
    blogTitle: "Example",
    postTitle: "A post title that must not leak into the override",
    postBody: "Post body that must not leak into the override",
  });
  assert.match(source, /AUTHOR DIRECTION/);
  assert.doesNotMatch(source, /must not leak/);
});

test("fallback brief preserves source meaning when the text model fails", () => {
  assert.match(buildFallbackBrief("POST TITLE — PRIMARY SUBJECT: Local democracy"), /Local democracy/);
});

test("one-click generation chains both models and saves to the media bucket", () => {
  const index = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
  const admin = readFileSync(new URL("../src/admin.ts", import.meta.url), "utf8");
  assert.equal(AI_BRIEF_MODEL, "@cf/ibm-granite/granite-4.0-h-micro");
  assert.equal(AI_IMAGE_MODEL, "@cf/black-forest-labs/flux-2-klein-4b");
  assert.match(index, /env\.AI\.run\(AI_BRIEF_MODEL/);
  assert.match(index, /runFlux2Klein\(env\.AI, prompt\)/);
  assert.match(index, /form\.append\("width", "1024"\)/);
  assert.match(index, /form\.append\("height", "576"\)/);
  assert.match(index, /const visualBrief = await createVisualBrief/);
  assert.match(index, /env\.MEDIA\.put\(key, bytes/);
  assert.match(index, /\/api\/v1\/blogs\/:blogId\/images\/generations/);
  assert.match(index, /\/api\/v1\/blogs\/:blogId\/posts\/:id\/audio\/generations/);
  assert.match(index, /processImageJob\(env, jobMessage\.jobKey\)/);
  assert.match(index, /status_url/);
  assert.match(index, /same-origin request required/);
  assert.match(index, /const localRequest = c\.env\.DEV_TENANT/);
  assert.match(index, /new Set\(localRequest \? \[requestUrlOrigin\] : \[adminOriginOf\(c\)\]\)/);
  assert.match(admin, /id="ai-generate"/);
  assert.doesNotMatch(admin, /id="ai-context"/);
  assert.match(admin, /child-crayon/);
  assert.doesNotMatch(admin, /id="ai-brief"/);
  assert.doesNotMatch(admin, /id="ai-create-brief"/);
  assert.match(admin, /id="ai-featured"/);
  assert.match(admin, /id="ai-insert"/);
  assert.match(admin, /!\[Generated image\]\(" \+ generatedImage\.url/);
  assert.match(admin, /generation-spinner/);
  assert.match(admin, /data-generation-seconds/);
  assert.match(admin, /if \(!creativeDirection\)/);
  assert.match(admin, /do not send the full draft over the wire/);
  assert.match(admin, /Generating narration/);
});

test("text requests in the brief are neutralized to blank surfaces", () => {
  assert.match(
    sanitizeTextRequests('protesters holding signs reading "JUSTICE NOW" march downtown'),
    /signs rendered completely blank/
  );
  assert.doesNotMatch(sanitizeTextRequests('protesters holding signs reading "JUSTICE NOW"'), /JUSTICE/);
  assert.match(sanitizeTextRequests("a poster saying Hello on the wall"), /poster rendered completely blank/);
  assert.doesNotMatch(sanitizeTextRequests("a poster saying Hello on the wall"), /Hello/);
  assert.match(sanitizeTextRequests('shop window with the words "OPEN" glowing'), /no text/);
  assert.doesNotMatch(sanitizeTextRequests('shop window with the words "OPEN" glowing'), /OPEN/);
  assert.match(sanitizeTextRequests("headline: \"Cats Rule\""), /blank/);
  assert.match(sanitizeTextRequests('a sailor with a tattoo saying "MOM"'), /tattoo rendered completely blank/);
  assert.doesNotMatch(sanitizeTextRequests('a sailor with a tattoo saying "MOM"'), /MOM/);
  assert.match(sanitizeTextRequests('newspaper headline "Markets Rally"'), /blank/);
  assert.doesNotMatch(sanitizeTextRequests('newspaper headline "Markets Rally"'), /Markets Rally/);
});

test("ordinary prose without text requests passes through untouched", () => {
  assert.equal(sanitizeTextRequests("a cat reading a book under a lamp"), "a cat reading a book under a lamp");
  assert.equal(sanitizeTextRequests("an open book showing illustrations"), "an open book showing illustrations");
  assert.equal(sanitizeTextRequests("a quiet message of hope at dawn"), "a quiet message of hope at dawn");
});

test("real-world figures are rewritten to generic people", () => {
  const trump = rewriteRealWorldFigures("Donald Trump addressing a rally in Ohio");
  assert.doesNotMatch(trump, /Trump/);
  assert.match(trump, /American politician/);
  assert.doesNotMatch(rewriteRealWorldFigures("President Trump signs an order"), /Trump/);
  assert.doesNotMatch(rewriteRealWorldFigures("Trump's tariffs roil markets"), /Trump/);
  assert.doesNotMatch(rewriteRealWorldFigures("DONALD TRUMP ANNOUNCES A RALLY"), /TRUMP/);
  const musk = rewriteRealWorldFigures("Elon Musk unveils a rocket");
  assert.doesNotMatch(musk, /Musk/);
  assert.match(musk, /technology executive/);
  assert.doesNotMatch(rewriteRealWorldFigures("Taylor Swift performs on stage"), /Swift/);
  // Unlisted figure introduced only by title + name: fail closed to the role.
  const unknown = rewriteRealWorldFigures("President Jane Doe speaking at a podium");
  assert.doesNotMatch(unknown, /Jane Doe/);
  assert.match(unknown, /president/i);
  assert.doesNotMatch(rewriteRealWorldFigures("Anthony Albanese, the prime minister, addresses parliament"), /Albanese/);
  // Non-people and ordinary scenes pass through untouched.
  assert.equal(rewriteRealWorldFigures("a watchmaker mending a clock"), "a watchmaker mending a clock");
  assert.equal(rewriteRealWorldFigures("the White House at dusk"), "the White House at dusk");
  assert.equal(rewriteRealWorldFigures("a trump card on a green felt table"), "a trump card on a green felt table");
});

test("real-world figures never reach the final image prompt or fallback brief", () => {
  const prompt = buildImagePrompt("A portrait of Donald Trump at a podium, American flags behind him", "editorial-photo");
  assert.doesNotMatch(prompt, /Trump/);
  assert.match(prompt, /generic/i);
  const source = buildSourceContext({
    prompt: "Donald Trump at a rally",
    mode: "prompt",
    blogTitle: "Example",
  });
  assert.doesNotMatch(source, /Trump/);
  assert.doesNotMatch(buildFallbackBrief("POST TITLE: Donald Trump wins again"), /Trump/);
});

test("final image prompt never forwards requested copy", () => {
  const prompt = buildImagePrompt('a street vendor with a sign reading "SALE" beside fruit', "editorial-photo");
  assert.doesNotMatch(prompt, /SALE/);
  assert.match(prompt, /rendered completely blank/);
});

test("text layout requests are scrubbed from the brief while the ban survives", () => {
  const scrubbed = scrubTextLayoutRequests("an editorial image with a title card and headline block over a hearing room");
  assert.doesNotMatch(scrubbed, /title card|headline block/i);
  assert.match(scrubbed, /blank visual surface/);
  assert.equal(scrubTextLayoutRequests("a man reading a newspaper on a train"), "a man reading a newspaper on a train");
  const prompt = buildImagePrompt("a hearing room scene with a title card reading the story", "editorial-photo");
  assert.match(prompt, /No text panels, title cards/);
  const subject = prompt.split("Subject and action:")[1].split("\n")[0];
  assert.doesNotMatch(subject, /title card/i);
  assert.match(subject, /blank visual surface/);
});

test("Grok image prompts lead with the style in natural language", () => {
  const watercolor = buildGrokImagePrompt("a hearing room with officials behind a desk", "watercolor");
  assert.match(watercolor, /^A contemporary watercolor editorial illustration/);
  assert.match(watercolor, /depicting a hearing room/);
  assert.match(watercolor, /No readable text, lettering, signs/);
  assert.doesNotMatch(watercolor, /TEXT BAN — ABSOLUTE/);
  const crayon = buildGrokImagePrompt("a hearing room with officials behind a desk", "child-crayon");
  assert.match(crayon, /^A joyful childlike drawing made with wax crayons/);
  const photo = buildGrokImagePrompt("a red bicycle in a park", "editorial-photo");
  assert.match(photo, /^A natural-light editorial photograph/);
  assert.doesNotMatch(photo, /^A a /);
  const meme = buildGrokImagePrompt("a congress hearing with officials arguing over a bill", "pepe-wojak");
  assert.match(meme, /^A Pepe and Wojak internet meme illustration/);
  assert.match(meme, /green anthropomorphic frog/);
  assert.match(meme, /bald cartoon man with dotted eyes/);
});

test("image generation prefers Wiro Grok Imagine and falls back to Flux", async () => {
  // index.ts pulls in .html/.svg assets; register handlers like tts.test.mjs.
  const require = createRequire(import.meta.url);
  for (const extension of [".html", ".svg"]) {
    if (!require.extensions[extension]) {
      require.extensions[extension] = (module, filename) => {
        module.exports = readFileSync(filename, "utf8");
      };
    }
  }
  const { generateImageAsset } = await import("../src/index.ts");
  const { GROK_IMAGINE_MODEL_SLUG } = await import("../src/wiro.ts");
  assert.equal(GROK_IMAGINE_MODEL_SLUG, "xai/grok-imagine-image-v2");
  const jpgBytes = new Uint8Array([255, 216, 255, 224, 9, 9, 9]);
  const originalFetch = globalThis.fetch;
  const makeEnv = ({ wiro, withKey }) => {
    const stored = [];
    const aiCalls = [];
    const env = {
      AI: {
        run: async (model) => {
          aiCalls.push(model);
          if (model === AI_BRIEF_MODEL) return { response: "a red bicycle in a park" };
          if (model === AI_IMAGE_MODEL) return { image: btoa(String.fromCharCode(...jpgBytes)) };
          throw new Error("unexpected model " + model);
        },
      },
      MEDIA: { put: async (key, bytes, opts) => { stored.push({ key, bytes, opts }); } },
    };
    if (withKey) Object.assign(env, { WIRO_API_KEY: "test-key", WIRO_API_SECRET: "test-secret" });
    return { env, stored, aiCalls, wiroCalls: [] };
  };
  const stubFetch = (state, wiroOk) => async (url, init = {}) => {
    const target = String(url);
    if (target === "https://cdn.example/grok.jpg") return new Response(jpgBytes, { status: 200 });
    if (target === "https://api.wiro.ai/v1/Run/xai/grok-imagine-image-v2") {
      state.wiroCalls.push(JSON.parse(String(init.body || "{}")));
      if (!wiroOk) return new Response(JSON.stringify({ result: false, errors: [{ message: "Wiro request failed (503)." }] }), { status: 503 });
      return new Response(JSON.stringify({ result: true, taskid: "8541230", errors: [] }), { status: 200 });
    }
    if (target === "https://api.wiro.ai/v1/Task/Detail") {
      return new Response(JSON.stringify({
        result: true, errors: [],
        tasklist: [{ status: "task_postprocess_end", pexit: "0", totalcost: "0.02", outputs: [{ url: "https://cdn.example/grok.jpg", contenttype: "image/jpeg" }] }],
      }), { status: 200 });
    }
    throw new Error("unexpected " + target);
  };
  try {
    // Wiro available: JPEG stored, Flux image model never called.
    let state = makeEnv({ withKey: true });
    globalThis.fetch = stubFetch(state, true);
    let result = await generateImageAsset(state.env, { id: 7 }, "source", "editorial-photo");
    assert.equal(state.stored.length, 1);
    assert.match(state.stored[0].key, /-ai\.jpg$/);
    assert.equal(state.stored[0].opts.httpMetadata.contentType, "image/jpeg");
    assert.equal(state.stored[0].opts.customMetadata.generatedBy, GROK_IMAGINE_MODEL_SLUG);
    assert.deepEqual([...state.stored[0].bytes], [...jpgBytes]);
    assert.deepEqual(state.aiCalls, [AI_BRIEF_MODEL]);
    assert.equal(state.wiroCalls[0].resolution, "1k");
    assert.equal(state.wiroCalls[0].quality, "low");
    assert.equal(state.wiroCalls[0].aspectRatio, "16:9");
    assert.equal(state.wiroCalls[0].samples, 1);
    assert.match(state.wiroCalls[0].prompt, /red bicycle/);
    assert.match(state.wiroCalls[0].prompt, /^A natural-light editorial photograph/);
    assert.doesNotMatch(state.wiroCalls[0].prompt, /TEXT BAN/);
    assert.match(result.markdown, /-ai\.jpg/);
    // Wiro fails: Flux fallback stores JPEG as before.
    state = makeEnv({ withKey: true });
    globalThis.fetch = stubFetch(state, false);
    result = await generateImageAsset(state.env, { id: 7 }, "source", "editorial-photo");
    assert.match(state.stored[0].key, /-ai\.jpg$/);
    assert.equal(state.stored[0].opts.customMetadata.generatedBy, AI_IMAGE_MODEL);
    assert.deepEqual(state.aiCalls, [AI_BRIEF_MODEL, AI_IMAGE_MODEL]);
    // No Wiro key: Flux path only, Wiro never called.
    state = makeEnv({ withKey: false });
    globalThis.fetch = async (url) => { throw new Error("unexpected fetch " + String(url)); };
    result = await generateImageAsset(state.env, { id: 7 }, "source", "editorial-photo");
    assert.equal(state.stored[0].opts.customMetadata.generatedBy, AI_IMAGE_MODEL);
    assert.deepEqual(state.aiCalls, [AI_BRIEF_MODEL, AI_IMAGE_MODEL]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Wiro policy flags retry once with the safe prompt before any Flux fallback", async () => {
  const require = createRequire(import.meta.url);
  for (const extension of [".html", ".svg"]) {
    if (!require.extensions[extension]) {
      require.extensions[extension] = (module, filename) => {
        module.exports = readFileSync(filename, "utf8");
      };
    }
  }
  const { generateImageAsset } = await import("../src/index.ts");
  const jpgBytes = new Uint8Array([255, 216, 255, 224, 7]);
  const originalFetch = globalThis.fetch;
  const wiroCalls = [];
  const stored = [];
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    if (target === "https://cdn.example/retry.jpg") return new Response(jpgBytes, { status: 200 });
    if (target === "https://api.wiro.ai/v1/Run/xai/grok-imagine-image-v2") {
      wiroCalls.push(JSON.parse(String(init.body || "{}")));
      if (wiroCalls.length === 1) return new Response(JSON.stringify({ result: true, errors: [{ code: 3030, message: "content flagged by policy" }] }), { status: 200 });
      return new Response(JSON.stringify({ result: true, taskid: "5", errors: [] }), { status: 200 });
    }
    if (target === "https://api.wiro.ai/v1/Task/Detail") return new Response(JSON.stringify({ result: true, errors: [], tasklist: [{ status: "task_postprocess_end", pexit: "0", totalcost: "0.04", outputs: [{ url: "https://cdn.example/retry.jpg", contenttype: "image/jpeg" }] }] }), { status: 200 });
    throw new Error("unexpected " + target);
  };
  try {
    const env = {
      AI: {
        run: async (model) => {
          if (model === AI_BRIEF_MODEL) return { response: "a violence-filled clash at a hearing" };
          throw new Error("Flux must not run when the Wiro retry succeeds: " + model);
        },
      },
      MEDIA: { put: async (key, bytes, opts) => { stored.push({ key, bytes, opts }); } },
      WIRO_API_KEY: "test-key", WIRO_API_SECRET: "test-secret",
    };
    await generateImageAsset(env, { id: 7 }, "source", "editorial-photo");
    assert.equal(wiroCalls.length, 2);
    assert.match(wiroCalls[0].prompt, /violence filled/);
    assert.match(wiroCalls[1].prompt, /incident/);
    assert.doesNotMatch(wiroCalls[1].prompt, /violence/);
    assert.equal(stored.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("pepe-wojak style is wired through the admin dialog and style validation", () => {
  const admin = readFileSync(new URL("../src/admin.ts", import.meta.url), "utf8");
  assert.match(admin, /<option value="pepe-wojak">Pepe and Wojak meme<\/option>/);
  const index = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
  assert.match(index, /"pepe-wojak"/);
});
