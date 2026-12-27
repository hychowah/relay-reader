// Things that stay with this device. Every read and write may fail in a private window, so each has a fallback.
export function recall<T>(key: string, otherwise: T): T { try { const v = localStorage.getItem(`reader.${key}`); return v === null ? otherwise : JSON.parse(v) as T; } catch { return otherwise; } }
export function remember(key: string, value: unknown) { try { localStorage.setItem(`reader.${key}`, JSON.stringify(value)); } catch { /* Kept for this visit only. */ } }
const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join(""); // `randomUUID` needs HTTPS.
export const newId = () => hex(12);
export const deviceId = recall("device", "") || (() => { const id = hex(8); remember("device", id); return id; })();
export const deviceName = (() => { const a = navigator.userAgent; const pixel = /Android[^;)]*;\s*([^;)]+?)(?:\sBuild|\))/.exec(a)?.[1]; return pixel && pixel !== "K" ? pixel : /Android/.test(a) ? "phone" : /iPhone/.test(a) ? "iPhone" : /iPad/.test(a) ? "iPad" : /Mac/.test(a) ? "Mac" : /Windows/.test(a) ? "Windows PC" : "computer"; })();

export interface DevicePrefs { size: number; spacing: number; margin: number; flow: "pages" | "scroll"; turn: "slide" | "decode"; vertical: Record<string, boolean>; script: Record<string, "as-is" | "tw" | "cn">; /** How a prepared PDF is read. */ pdfAs: "page" | "text"; pdfView: "auto" | "page" | "width" | "column"; asPrinted: boolean }
export const DEVICE_DEFAULTS: DevicePrefs = { size: 2, spacing: 1, margin: 1, flow: "pages", turn: "slide", vertical: {}, script: {}, pdfAs: "page", pdfView: "auto", asPrinted: false };
export const SIZES = [15, 17, 19, 22, 27], SPACINGS = [1.4, 1.6, 1.85], MARGINS = [32, 72, 130];
