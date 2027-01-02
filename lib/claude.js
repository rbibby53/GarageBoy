'use strict';
// The one place GarageBoy talks to Claude (the Anthropic API). Optional: off unless ANTHROPIC_API_KEY is set.
// Used by READ A RECEIPT (lib/receipt.js), the trouble code explainer (lib/codes.js) and READ THE MANUAL
// (lib/manual.js); each of those says what it sends.
//
// The official SDK is the app's only dependency and an optional one: it is loaded here, on the first question,
// so a server without the key never touches it. ANTHROPIC_BASE_URL can point at a gateway that holds the real
// key and a budget; the key set here is then only that gateway's token for this app.
//
// Every answer is JSON in a shape the caller gives (structured output), and the caller still checks it. After a
// failure Claude is skipped for a few minutes, so a dead network or a spent budget costs one wait, not one per
// tap. CLAUDE_DAILY_LIMIT counts every question, whichever screen asked it.

const due = require('./due');
const { HttpError } = require('./validate');

const DEFAULT_MODEL = 'claude-haiku-5-5';
const MAX_TOKENS = 16000;
const SKIP_SHORT = 5 * 60e3; // network trouble, overload, rate limit, server errors
const SKIP_LONG = 30 * 60e3; // the key is refused or the budget is spent: retrying soon cannot help

function createClaude(cfg) {
  let sdk = null; // the SDK module, once loaded
  let client = cfg?.client || null; // tests pass a stand-in here
  let skipUntil = 0;
  let day = '';
  let used = 0;

  function api() {
    if (client) return client;
    sdk = require('@anthropic-ai/sdk');
    const Anthropic = sdk.default || sdk;
    client = new Anthropic({ apiKey: cfg.apiKey, baseURL: cfg.baseUrl || undefined, timeout: (cfg.timeout || 60) * 1000, maxRetries: 1 });
    return client;
  }

  /**
   * One question, one JSON answer.
   *   label: who is asking, for the server log.   busy: the sentence shown when Claude cannot answer.
   *   full: the sentence shown once today's limit is used up.   refused: shown if Claude declines (default: busy).
   * Throws HttpError 503 with one of those sentences; the detail goes to the server log only.
   */
  async function ask({ label, busy, full, refused, system, content, schema }) {
    // One plain sentence for the person, the detail for the log, and a pause when retrying soon cannot help.
    const fail = (detail, pause, shown = busy) => {
      console.error(`${label}: ${detail}`);
      if (pause) skipUntil = Date.now() + pause;
      return new HttpError(503, shown);
    };
    const failure = (e) => {
      const E = sdk || cfg.errors || {}; // tests pass stand-in error classes
      const is = (name) => E[name] && e instanceof E[name];
      if (is('AuthenticationError') || is('PermissionDeniedError')) return fail(`the key was refused (${e.status})`, SKIP_LONG);
      if (is('PaymentRequiredError')) return fail(`the budget is spent: ${e.message}`, SKIP_LONG); // 402: no credit left, or the gateway's budget
      if (is('BadRequestError')) return fail(`request rejected: ${e.message}`, 0); // our request is wrong: a pause would not fix it
      if (is('RateLimitError')) return fail('rate limited', SKIP_SHORT);
      if (is('APIConnectionError')) return fail(`cannot be reached: ${e.message}`, SKIP_SHORT); // includes time-outs
      if (is('APIError')) return fail(`answered ${e.status}`, SKIP_SHORT);
      return fail(`unexpected: ${e && e.message}`, SKIP_SHORT);
    };

    if (Date.now() < skipUntil) throw new HttpError(503, busy);
    const today = due.today();
    if (day !== today) { day = today; used = 0; }
    const limit = cfg.dailyLimit ?? 100;
    if (limit && used >= limit) throw new HttpError(503, full);
    used++;
    let res;
    try {
      res = await api().messages.create({
        model: cfg.model || DEFAULT_MODEL,
        max_tokens: MAX_TOKENS,
        system,
        messages: [{ role: 'user', content }],
        output_config: { format: { type: 'json_schema', schema } },
      });
    } catch (e) {
      throw failure(e);
    }
    if (res.stop_reason === 'refusal') throw fail('declined the request', 0, refused || busy);
    if (res.stop_reason === 'max_tokens') throw fail('reply cut off', 0);
    let raw;
    try {
      raw = JSON.parse((res.content.find((b) => b.type === 'text') || {}).text);
    } catch (e) {
      throw fail(`reply was not valid JSON: ${e.message}`, 0);
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw fail('reply was not an object', 0);
    return raw;
  }

  return { enabled: !!cfg, ask };
}

module.exports = { createClaude, DEFAULT_MODEL };
