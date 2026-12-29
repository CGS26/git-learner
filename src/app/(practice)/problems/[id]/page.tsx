import type { Metadata } from "next";
import { Workspace } from "@/components/workspace";
import { problems } from "@/lib/course";

type Props = { params: Promise<{ id: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => problems.map(({ id }) => ({ id }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const found = problems.find((x) => x.id === id);
  return { title: found?.title, description: found?.summary };
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  return <Workspace key={id} id={id} />;
}
