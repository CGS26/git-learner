import type { Metadata } from "next";
import { CheatSheet } from "@/components/cheat-sheet";
import { SiteHeader } from "@/components/site-header";

export const metadata: Metadata = {
  title: "Cheat sheet",
  description: "What to do in every common git situation, step by step, with your own branch and file names filled in.",
};

export default function Page() {
  return (
    <>
      <SiteHeader />
      <main>
        <CheatSheet />
      </main>
    </>
  );
}
