// The camera sentences of a shot prompt (see actions/shot.ts shotPrompt): the shot size and place,
// the camera move and how the shot ends. The character's action is left out.
const FRAMING = /^(Wide shot|Medium shot|Close-up|First-person shot|Shot)\b/;
const ENDS = /^The shot ends\b/;
const MOVE = /^The camera\b/;

export function cameraWords(prompt: string): string {
  const sentences = prompt.split(/(?<=\.)\s+/);
  const keep = sentences.filter((s) => FRAMING.test(s) || ENDS.test(s) || MOVE.test(s));
  // "As the camera pushes in, the character turns": the move is kept, the action is not.
  const as = sentences.find((s) => /^As the camera /.test(s));
  const move = as && !keep.some((s) => MOVE.test(s)) ? `The camera ${as.replace(/^As the camera /, "").split(", the character")[0]}.` : "";
  return [...keep.slice(0, 1), move, ...keep.slice(1)].filter(Boolean).join(" ");
}
