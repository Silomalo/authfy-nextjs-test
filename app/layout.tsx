import type { Metadata } from "next";
import { AuthyProvider } from "authfy/react";
import "./globals.css";

export const metadata: Metadata = {
  title: "authfy test app",
  description: "Next.js 16 app demonstrating the authfy full-auto integration",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        {/* One provider wraps the whole app; endpoints default to /api/authy/* */}
        <AuthyProvider>{children}</AuthyProvider>
      </body>
    </html>
  );
}
