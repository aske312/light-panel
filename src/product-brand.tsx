"use client";

import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { FALLBACK_PRODUCT_NAME, productName } from "./product-name";

const Context = createContext<string | undefined>(undefined);
const subscribe = () => () => {};
const browserName = () => productName(window.location.hostname);

export function ProductBrand({ initialName, children }: { initialName: string; children: ReactNode }) {
  const name = initialName;
  useEffect(() => { document.title = `${name} · Light Panel`; }, [name]);
  return <Context.Provider value={name}>{children}</Context.Provider>;
}

export function useProductName() {
  const initialName = useContext(Context);
  const browser = useSyncExternalStore(subscribe, browserName, () => initialName || FALLBACK_PRODUCT_NAME);
  return initialName || browser;
}
