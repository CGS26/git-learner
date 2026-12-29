import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Hanken_Grotesk, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const display = Bricolage_Grotesque({ variable: "--font-display", subsets: ["latin"] });
const body = Hanken_Grotesk({ variable: "--font-body", subsets: ["latin"] });
const code = JetBrains_Mono({ variable: "--font-code", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "Git Learner", template: "%s · Git Learner" },
  description: "Learn git in a terminal that runs in your browser. Short lessons, then broken repositories to repair.",
};

// The on-screen keyboard shrinks the page, so the terminal stays above it.
export const viewport: Viewport = { interactiveWidget: "resizes-content" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${code.variable} antialiased`}>
      <body>{children}</body>
    </html>
  );
}
