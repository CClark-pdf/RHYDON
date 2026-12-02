import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Rydon Optical Clinic | Operations",
  description: "Appointments, orders, optical inventory and owner insights for Rydon Optical Clinic.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
