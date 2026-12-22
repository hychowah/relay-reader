type Convert = (s: string) => string;
const made = new Map<string, Promise<Convert>>();
/** Loads the conversion for a script only when a book asks for it. */
export function converter(to: "tw" | "cn"): Promise<Convert> {
  let p = made.get(to); if (!p) { p = to === "cn" ? import("opencc-js/t2cn").then((m) => m.Converter({ from: "tw", to: "cn" })) : import("opencc-js/cn2t").then((m) => m.Converter({ from: "cn", to: "tw" })); made.set(to, p); } return p;
}
