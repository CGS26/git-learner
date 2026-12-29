import { SiteHeader } from "@/components/site-header";

export default function PracticeLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh">
      <SiteHeader />
      {children}
    </div>
  );
}
