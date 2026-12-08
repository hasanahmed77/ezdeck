import { Analytics } from "@vercel/analytics/next";
import type { Metadata } from "next";
import { Archivo, JetBrains_Mono } from "next/font/google";
import { SITE_ORIGIN } from "@/lib/site";
import "./globals.css";

const archivo = Archivo({ variable: "--font-archivo", subsets: ["latin"] });
const jetbrains = JetBrains_Mono({ variable: "--font-jetbrains", subsets: ["latin"] });

const description =
  "Upload once. Present anywhere. Your slides at a short link you can type on any computer: no USB stick, no login.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  title: { default: "ezdeck", template: "%s · ezdeck" },
  description,
  // The share image itself is src/app/opengraph-image.png (scripts/og-image.mjs).
  openGraph: { siteName: "ezdeck", title: "ezdeck: upload once, present anywhere", description },
  twitter: {
    card: "summary_large_image",
    title: "ezdeck: upload once, present anywhere",
    description,
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${archivo.variable} ${jetbrains.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-paper font-sans text-ink">
        {children}
        {/* G-03: page views on Vercel. No cookies; anonymised; same-origin, so the CSP is unchanged. */}
        <Analytics />
      </body>
    </html>
  );
}
