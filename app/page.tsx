import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { CHARACTER_TEMPLATES } from "@/features/character/templates";
import { freshProject } from "@/lib/store";

async function ToCharacter() {
  await connection();
  const p = await freshProject(CHARACTER_TEMPLATES[0].prompt);
  return redirect(`/p/${p.id}/character`);
}

// No home page: the app opens on step 1, Character, at its Concept box (the fox preset filled in),
// in the newest project nothing was made in yet, else a new one. Nothing is generated until Generate.
export default function Home() {
  return (
    <Suspense>
      <ToCharacter />
    </Suspense>
  );
}
