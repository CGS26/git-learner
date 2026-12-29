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
      <main className="mx-auto max-w-[90rem] px-4 py-16 sm:px-8">
        <h1 className="font-heading text-title font-extrabold">Cheat sheet</h1>
        <p className="mt-4 mb-12 max-w-[56ch] text-base leading-6">
          Find your situation and follow the steps. Type your branch, commit hash or file name, and every command fills itself in, ready to copy.
        </p>
        <CheatSheet />
      </main>
    </>
  );
}
