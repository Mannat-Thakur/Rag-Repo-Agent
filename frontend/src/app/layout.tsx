import type { Metadata } from "next";
import { Commissioner, Mona_Sans, Reddit_Mono } from "next/font/google";
import "./globals.css";

// Next.js downloads the fonts during the build and serves them itself, so visitors
// never contact Google. globals.css decides where each font is used.
const commissioner = Commissioner({ subsets: ["latin"], variable: "--font-file-commissioner" });
const monaSans = Mona_Sans({ subsets: ["latin"], variable: "--font-file-mona-sans" });
const redditMono = Reddit_Mono({ subsets: ["latin"], variable: "--font-file-reddit-mono" });

export const metadata: Metadata = {
  title: "Footnote",
  description:
    "Ask how any public GitHub repo works. Every answer shows the file and line numbers it came from.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${commissioner.variable} ${monaSans.variable} ${redditMono.variable}`}
    >
      <body>{children}</body>
    </html>
  );
}
