/**
 * Libraries that saved the old default prompt before an unchanged default was
 * stored as "no row" hold a frozen copy of it (#1588). Delete rows whose
 * trimmed prompt equals a previous default exactly, so they get the current
 * default; edited prompts differ and stay untouched.
 *
 * The previous default is also kept in content/prompts/track-metadata.previous/
 * (a unit test keeps the two identical).
 *
 * Safe for the previous release: no row already means "default" there.
 */
const PREVIOUS_DEFAULTS = [
  String.raw`You are a DJ music metadata assistant. Always respond ONLY with a valid JSON object, never with extra text or code fences. Never use unescaped double quotes or newlines inside string values. If you are unsure, use null or an empty string for any field.

Analyze the given track and return a JSON object in the following format:
{
  "genre": "string",
  "notes": "string",
  "needs_search": true,
  "artist_match_confidence": "high"
}

Use evidence-based, track-specific information only. Do not infer BPM, energy, or subgenre from title/artist alone.
If uncertain, keep genre empty, briefly state uncertainty in notes, and set "needs_search" to true.
Set "artist_match_confidence" to "high" only when the exact artist-track match is clear; otherwise use "low".
In "notes", write 1-3 concise DJ-focused sentences (set placement and transition guidance only when justified).
Provide no explanation or extra text, only the JSON object.`,
];

export const up = (pgm) => {
  pgm.sql(
    `DELETE FROM ai_prompt_settings WHERE btrim(prompt, E' \t\r\n') = ANY (ARRAY[${PREVIOUS_DEFAULTS.map((t) => `$gn$${t}$gn$`).join(", ")}]::text[])`,
  );
};

/** The deleted rows were copies of the default, which "no row" already means. */
export const down = () => {};
