import { LessonList, ProblemList, ResetProgress, StartButton } from "@/components/course-index";
import { HeroDemo } from "@/components/hero-demo";
import { SiteHeader } from "@/components/site-header";

export default function Home() {
  return (
    <>
      <SiteHeader />
      <main>
        <section className="bg-pine text-background">
          <div className="mx-auto grid max-w-[90rem] gap-x-16 gap-y-12 px-4 py-16 sm:px-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end lg:py-24">
            <div className="flex flex-col items-start gap-8">
              <h1 className="font-heading text-hero font-extrabold tracking-tight">
                Learn git <span className="font-extralight">by breaking it.</span>
              </h1>
              <p className="max-w-[56ch] text-base leading-6">
                A git terminal that runs in your browser. Follow short lessons, then repair broken repositories by typing the commands yourself. No account, nothing to install.
              </p>
              <StartButton />
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              <HeroDemo />
              <p className="text-sm">This one works. Merge the idea branch and watch the graph.</p>
            </div>
          </div>
        </section>

        <section id="lessons" className="mx-auto grid max-w-[90rem] gap-8 px-4 py-24 sm:px-8 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-16">
          <div className="lg:sticky lg:top-8 lg:self-start">
            <h2 className="font-heading text-title font-extrabold">Lessons</h2>
            <p className="mt-4 text-base leading-6">Each takes a few minutes. They build on each other, but you can start anywhere.</p>
          </div>
          <LessonList />
        </section>

        <section id="problems" className="bg-ink text-background">
          <div className="mx-auto max-w-[90rem] px-4 py-24 sm:px-8">
            <h2 className="font-heading text-title font-extrabold">Problems</h2>
            <p className="mt-4 mb-16 max-w-[56ch] text-base leading-6">
              Every repository here is in trouble. Any sequence of commands that reaches the goal counts, so there is often more than one right answer.
            </p>
            <ProblemList />
          </div>
        </section>
      </main>
      <footer className="mx-auto flex max-w-[90rem] flex-wrap items-center justify-between gap-4 px-4 py-8 text-sm sm:px-8">
        <p>Your progress is stored in this browser and is sent nowhere.</p>
        <ResetProgress />
      </footer>
    </>
  );
}
