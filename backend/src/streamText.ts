// Pulls the "narrative" string out of a JSON object that is still streaming in.
// Returns what is decoded so far: "" until the value starts, and it stops before an incomplete escape.
const SIMPLE: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };

export function partialNarrative(buffer: string): string {
  const start = /"narrative"\s*:\s*"/.exec(buffer);
  if (!start) return "";
  let out = "";
  let i = start.index + start[0].length;
  while (i < buffer.length) {
    const ch = buffer[i];
    if (ch === '"') break;
    if (ch !== "\\") {
      out += ch;
      i++;
      continue;
    }
    const next = buffer[i + 1];
    if (next === undefined) break;
    if (next in SIMPLE) {
      out += SIMPLE[next];
      i += 2;
    } else if (next === "u") {
      const hex = buffer.slice(i + 2, i + 6);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) break;
      const code = parseInt(hex, 16);
      if (code >= 0xd800 && code <= 0xdbff) {
        // A high surrogate is only shown with its low half, so no broken character reaches clients
        const low = /^\\u([dD][c-fC-F][0-9a-fA-F]{2})/.exec(buffer.slice(i + 6, i + 12));
        if (!low) break;
        out += String.fromCharCode(code, parseInt(low[1], 16));
        i += 12;
        continue;
      }
      out += String.fromCharCode(code);
      i += 6;
    } else {
      break; // not valid JSON; the final parse deals with it
    }
  }
  return out;
}
