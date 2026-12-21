/** Errors raised by the database RPCs carry a short machine id as message (`forbidden`, `invalid_text:header-changed`). */
export class ApiError extends Error {
  readonly code: string;
  readonly detail?: string;
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
    const [code, detail] = message.split(':', 2);
    this.code = (code ?? 'unknown').trim();
    this.detail = detail?.trim();
  }
}

const MESSAGES: Record<string, string> = {
  not_authenticated: 'Please sign in first.',
  forbidden: "You don't have permission to do that.",
  not_found: 'That item no longer exists.',
  rate_limited: "You're doing that too quickly. Please wait a moment.",
  version_conflict: 'Someone else changed this just now. The latest version has been loaded.',
  language_frozen: 'This language is frozen. Voting is still open.',
  language_archived: 'This language is archived.',
  base_language: 'This is an original ROM language. It cannot be edited or published.',
  string_locked: 'A maintainer locked this string.',
  own_variant: "You can't vote for your own variant.",
  variant_hidden: 'This variant was hidden by a maintainer.',
  variant_unavailable: 'This variant is not available.',
  code_taken: 'That link name is already used by another set of this game.',
  name_taken: 'That language name is already used for this game.',
  language_limit: 'You can own up to three active languages.',
  handle_taken: 'That handle is already taken.',
  handle_invalid: 'Handles are 3-24 characters: a-z, 0-9 and underscore.',
  display_name_invalid: 'Display names are 1-40 characters.',
  invalid_code: 'Link names use lower-case letters, digits and single hyphens, 2–40 characters (e.g. "spanish-casual").',
  invalid_templates: 'Templates are 1–128 entries of at most 200 characters, without backticks or line breaks.',
  invalid_locale: 'Pick the language as a code such as "es", "ja" or "pt-br".',
  invalid_name: 'Language names are 2-60 characters.',
  user_not_found: 'No user with that handle.',
  already_member: 'That user is already a member.',
  nothing_to_publish: 'Select at least one winning variant before publishing.',
  publish_in_progress: 'A publish is already in progress for this language.',
  publish_disabled: 'This language is not configured for publishing.',
  invalid_webhook: 'That does not look like a Discord webhook URL.',
  already_reported: 'You already reported this.',
  owner_cannot_leave: 'Owners must transfer ownership first.',
  last_owner: 'A language needs at least one owner. Make someone else an owner first.',
  invalid_role: 'That role does not exist.',
  banned: 'Your account is restricted.',
  invalid_import: 'The import file is not valid.',
};

const TEXT_RULES: Record<string, string> = {
  empty: 'The translation is empty.',
  'too-long': 'The translation is too long.',
  backtick: 'Backticks are not allowed.',
  tilde: 'Tildes are not allowed in menu text.',
  'control-char': 'Control characters are not allowed.',
  bracket: 'Unbalanced [ ] brackets.',
  'bad-char': 'The text contains a character the game font cannot show.',
  'unknown-code': 'The text contains an unknown control code.',
  'header-changed': 'The window codes at the start must match the original.',
  'terminator-changed': 'The string must end with the same code as the original.',
  'codes-changed': 'Engine codes must match the original, and variables cannot be invented.',
  'not-translatable': 'This string contains no text and cannot be translated.',
  'unknown-string': 'Unknown string.',
};

export function explain(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'invalid_text') return TEXT_RULES[error.detail ?? ''] ?? 'The translation is not valid.';
    return MESSAGES[error.code] ?? error.message;
  }
  if (error instanceof Error) {
    if (/Failed to fetch|NetworkError|Load failed/i.test(error.message)) return "Can't reach the server. Check your connection and try again.";
    return error.message;
  }
  return 'Something went wrong.';
}

export function isConflict(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'version_conflict';
}
