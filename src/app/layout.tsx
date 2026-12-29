import type { Metadata } from "next";
import { appFont } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "trackurtime",
  description: "Personal time tracker with tags, recurrence, stats, and Discord import",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${appFont.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
