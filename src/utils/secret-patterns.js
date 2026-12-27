/**
 * @module utils/secret-patterns
 * The secret shapes amicus recognises, in ONE list for the commit gate and the redactor.
 *
 * Two readers. `scripts/check-secrets.js` refuses a commit or a tree that carries
 * one; the order below is the order it reports in. `utils/redact-provider-error.js
 * :: redactProviderError` masks the `kind: 'key'` entries in provider error text
 * (the owner's amendment of 2026-12-03). One home, so the two cannot drift apart.
 * The first eight entries moved here verbatim from `scripts/check-secrets.js`'s CONFIG;
 * the next four were added by the owner's decision of 2026-12-03, the last two by that of
 * 2026-12-27 (see their comments).
 *
 * `kind`: 'key' is a bare vendor key; 'block-header' is the private-key header,
 * which marks where a key block starts but is not itself the secret.
 * ⚠️ The regexes are `g`-flagged and shared: a reader builds its own instance
 * (`new RegExp(p.regex.source, p.regex.flags)`) and never calls `.test()` on these.
 */
'use strict';

const SECRET_PATTERNS = Object.freeze([
  { regex: /sk-or-[\w-]{3,}/g, name: 'sk-or-', description: 'OpenRouter API key', kind: 'key' },
  { regex: /sk-ant-[\w-]{3,}/g, name: 'sk-ant-', description: 'Anthropic API key', kind: 'key' },
  { regex: /AKIA[0-9A-Z]{16}/g, name: 'AKIA', description: 'AWS access key', kind: 'key' },
  { regex: /ghp_[A-Za-z0-9_]{10,}/g, name: 'ghp_', description: 'GitHub personal access token', kind: 'key' },
  { regex: /-----BEGIN\s[\w\s]*?PRIVATE\sKEY-----/g, name: 'BEGIN.*KEY', description: 'Private key block', kind: 'block-header' },
  { regex: /AIza[0-9A-Za-z\-_]{35}/g, name: 'AIza', description: 'Google AI API key', kind: 'key' },
  { regex: /sk-proj-[A-Za-z0-9_-]{20,}/g, name: 'sk-proj-', description: 'OpenAI project API key', kind: 'key' },
  { regex: /sk-[A-Za-z0-9]{32,}/g, name: 'sk-', description: 'OpenAI/DeepSeek API key', kind: 'key' },
  // Owner decision 2026-12-03 (lane sec fix round 2). The PREFIXES are the ones these
  // vendors' keys are commonly documented with; the TAIL (40 or more of [A-Za-z0-9_-]) is
  // a conservative assumption, NOT a vendor-verified format: no vendor page read for this
  // change states a key's length or alphabet.
  { regex: /sk-svcacct-[A-Za-z0-9_-]{40,}/g, name: 'sk-svcacct-', description: 'OpenAI service-account key', kind: 'key' },
  { regex: /sk-admin-[A-Za-z0-9_-]{40,}/g, name: 'sk-admin-', description: 'OpenAI admin key', kind: 'key' },
  { regex: /xai-[A-Za-z0-9_-]{40,}/g, name: 'xai-', description: 'xAI API key', kind: 'key' },
  { regex: /gsk_[A-Za-z0-9_-]{40,}/g, name: 'gsk_', description: 'Groq API key', kind: 'key' },
  // Owner decision 2026-12-27 (issue 377). Not vendor-verified either: Firecrawl's seen keys are 32 hex characters, and
  // an unbroken run of 20 keeps a UUID (`…bfc-58cc-…`) and a trace header (`…47fc-<16 hex>-01`) out. `fc-` also ends
  // ordinary ids (`rfc-<sha>`), so not after a small letter or a digit, unless that ends a percent or JSON escape or a colour code.
  // `\r` is not among the escapes: it is how a Windows path goes on to a folder `rfc-<sha>`.
  { regex: /tvly-[A-Za-z0-9_-]{20,}/g, name: 'tvly-', description: 'Tavily API key', kind: 'key' },
  { regex: /(?:(?<![a-z0-9])|(?<=%(?:25){0,3}[0-9A-Fa-f]{2}|(?<!\\)(?:\\\\)*\\(?:[bfnt]|u[0-9A-Fa-f]{4})|\[[0-9;]{0,20}m))fc-[A-Za-z0-9]{20,}/g, name: 'fc-', description: 'Firecrawl API key', kind: 'key' },
]);

module.exports = { SECRET_PATTERNS };
