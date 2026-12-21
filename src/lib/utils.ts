import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Our own type sizes from the tokens in globals.css: without this, tailwind-merge
// would read `text-control` as a colour and drop the button's text colour.
const twMerge = extendTailwindMerge({
  extend: { classGroups: { "font-size": [{ text: ["control", "quantity"] }] } },
});

/** Joins class names, letting later Tailwind classes override earlier ones. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
