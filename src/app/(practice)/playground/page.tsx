import type { Metadata } from "next";
import { Workspace } from "@/components/workspace";

export const metadata: Metadata = { title: "Playground", description: "An open git terminal with nothing to solve." };

export default function Page() {
  return <Workspace id="playground" />;
}
