import { SiteHeader } from "@/components/site-header";

export default function PracticeLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-dvh flex-col">
      <SiteHeader />
      {children}
    </div>
  );
}
