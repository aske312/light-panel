import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { NotificationProvider } from "../src/notifications/notification-center";
import { headers } from "next/headers";
import { productName } from "../src/product-name";
import { ProductBrand } from "../src/product-brand";
import { PanelAvailability } from "./panel-availability";

const sans = Inter({ variable: "--font-sans", subsets: ["latin", "cyrillic"], display: "swap" });
const mono = JetBrains_Mono({ variable: "--font-mono", subsets: ["latin", "cyrillic"], display: "swap" });

export async function generateMetadata(): Promise<Metadata> {
  const name = productName((await headers()).get("host"), process.env.PUBLIC_DOMAIN);
  return {
  title: `${name} · Light Panel`,
  description: "Управление серверной инфраструктурой.",
  icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
  openGraph: {
    title: `${name} · Light Panel`,
    description: "Управление серверной инфраструктурой.",
  },
  twitter: { card: "summary" },
};
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const name = productName((await headers()).get("host"), process.env.PUBLIC_DOMAIN);
  return <html lang="ru" className={`${sans.variable} ${mono.variable}`}><body><ProductBrand initialName={name}><NotificationProvider>{children}</NotificationProvider><PanelAvailability /></ProductBrand></body></html>;
}
