// Works out the night light map (nightsum.js) off the main thread and hands its bytes back.
import { nightSum } from "./nightsum.js";
onmessage = ({ data }) => { const d = nightSum(data); postMessage(d, [d.buffer]); };
