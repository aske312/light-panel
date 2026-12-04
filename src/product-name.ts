export const FALLBACK_PRODUCT_NAME = "312.net";

function domainName(host: string | null | undefined): string | null {
  if (!host || /[\s/@?#\\]/.test(host)) return null;
  try {
    const name = new URL(`http://${host}`).hostname.toLowerCase().replace(/\.$/, "");
    if (name.length > 253 || name === "localhost" || name.endsWith(".localhost") || name.includes(":") || /^[\d.]+$/.test(name)) return null;
    const labels = name.split(".");
    return labels.length >= 2 && labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? name : null;
  } catch { return null; }
}

export function productName(host: string | null | undefined, configured?: string | null): string {
  return domainName(configured) || domainName(host) || FALLBACK_PRODUCT_NAME;
}
