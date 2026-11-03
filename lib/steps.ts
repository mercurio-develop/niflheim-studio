// The wizard, in order: Character, Scene, Shot, Reel. Home and the step rail both read this.
// The routes keep their slugs (character, scene, shot, export): the Reel is the export page.
export const STEPS = [
  { slug: "character", n: "01", title: "Character", line: "One sentence or one photo. Pick a picture.", art: "/steps/01-character.webp", body: "Describe someone in a sentence or drop in a photo, press Generate and pick a picture. Pose, expressions and the other sides wait behind More.", ready: true },
  { slug: "scene", n: "02", title: "Scene", line: "One painting becomes the stage.", art: "/steps/03-scene.webp", body: "Paint a place or drop in a painting. It becomes a 3D stage seen from the painting's own camera, with a short push in. Stand your character in it.", ready: true },
  { slug: "shot", n: "03", title: "Shot", line: "Say what happens, shot by shot. Make the takes, pick one.", art: "/steps/07-shot.webp", body: "Each shot is a row: its size, who is in it, what happens and what they say. Example: they meet fills in four rows to start from; Shot makes the takes. The camera's path, the frames and the chain wait behind Advanced.", ready: true },
  { slug: "export", n: "04", title: "Reel", line: "The picked takes in order, joined into one MP4.", art: "/steps/08-export.webp", body: "Each shot's picked take in reel order, with how it leads into the next (cut, fade, dip, seam) and its effect. Export joins them into one MP4.", ready: true },
] as const;

export type StepSlug = (typeof STEPS)[number]["slug"];
