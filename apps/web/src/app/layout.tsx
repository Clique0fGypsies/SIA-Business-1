import type { Metadata } from "next";
import "./globals.css";
import AppShell from "@/components/AppShell";

export const metadata: Metadata = {
  title: "Select Intelligence Analytics (SIA) — CRE Signal & Forensic Screener",
  description:
    "Select Intelligence Analytics (SIA): 24-Hour CRE Sale Records, Distress, Permit & Debt-Maturity Intelligence (Signal) and Automated OM, Rent-Roll & PAIO F01-F36-B Deal Underwriting (Forensic Screener).",
};

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('sia_theme_v1');if(t==='sunlight'||t==='oled'){document.documentElement.dataset.theme=t;}}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
