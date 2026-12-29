// The page's first script: the fonts, then the way in (front/front.js) or, for a link to a moment, the 3D city straight away. The city's code and data
// (main.js and all it brings, over 10 MB) come by themselves while the menu shows on a computer; on a phone or tablet only once somebody asks for it.
// The fonts are served from the site itself (Fontsource's packages, SIL Open Font License), not Google Fonts: no
// visitor's address goes to a third party, and the security headers (public/_headers) allow fonts from the site only.
// Vite puts this CSS in a <link> in the built page's head. Each weight loads only the scripts (Latin, Greek...) used.
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/source-serif-4/400.css";
import "@fontsource/source-serif-4/400-italic.css";
import "@fontsource/source-serif-4/600.css";
import { openFront } from "./front/front.js";
import { front } from "./front/state.js";

const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.slice(1));
// Links to a moment, films, measuring runs and the old question (?front=old) go past the menu.
const direct = h.has("flood") || q.get("front") === "old" || ["film", "bench", "prof", "costs"].some(k => q.has(k));
const touch = matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
let city = null;
const load = () => (city ||= import("./main.js").then(() => import("./front/doors.js")));
document.documentElement.classList.add("started");
if (direct) load();
else { front.up = true; openFront({ load, lazy: q.has("lazy") || touch || matchMedia("(max-width: 720px)").matches }); }
