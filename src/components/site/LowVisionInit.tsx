"use client";
import { LowVisionSync } from "@/lib/client/low-vision";
import { LOW_VISION_ATTR, LOW_VISION_KEY } from "@/lib/low-vision";

const script = `try{if(localStorage.getItem(${JSON.stringify(LOW_VISION_KEY)})==="1")document.documentElement.setAttribute(${JSON.stringify(LOW_VISION_ATTR)},"on")}catch(e){}`;

/**
 * Restores the low-vision mode before the first paint, so a reload does not flash the normal size first: the inline
 * script runs while the HTML is parsed. Put it at the top of <body> in a root layout and add `suppressHydrationWarning`
 * to <html> (the attribute is set outside React).
 * It is a Client Component on purpose: on the client the script is inert (text/plain), so React does not warn about a
 * <script> being rendered (see "Preventing flash before hydration" in the Next.js docs).
 * <LowVisionSync> re-applies the attribute when React rebuilds <html> (language switch).
 */
export function LowVisionInit() {
  return (
    <>
      <script type={typeof window === "undefined" ? "text/javascript" : "text/plain"} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: script }} />
      <LowVisionSync />
    </>
  );
}
