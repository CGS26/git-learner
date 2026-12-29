import type { Tree } from "./types";

/** SHA-1, as git uses to name objects. Input and output are bytes. */
function sha1(bytes: Uint8Array): Uint8Array {
  const size = ((bytes.length + 8) >> 6) + 1;
  const words = new Uint32Array(size * 16);
  bytes.forEach((b, i) => (words[i >> 2] |= b << (24 - (i % 4) * 8)));
  words[bytes.length >> 2] |= 0x80 << (24 - (bytes.length % 4) * 8);
  words[size * 16 - 1] = bytes.length * 8;
  let [a0, b0, c0, d0, e0] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Uint32Array(80);
  const rot = (x: number, n: number) => (x << n) | (x >>> (32 - n));
  for (let block = 0; block < size; block++) {
    for (let i = 0; i < 80; i++) w[i] = i < 16 ? words[block * 16 + i] : rot(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = [a0, b0, c0, d0, e0];
    for (let i = 0; i < 80; i++) {
      const [f, k] =
        i < 20 ? [(b & c) | (~b & d), 0x5a827999]
        : i < 40 ? [b ^ c ^ d, 0x6ed9eba1]
        : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc]
        : [b ^ c ^ d, 0xca62c1d6];
      [e, d, c, b, a] = [d, c, rot(b, 30), a, (rot(a, 5) + f + e + k + w[i]) | 0];
    }
    [a0, b0, c0, d0, e0] = [(a0 + a) | 0, (b0 + b) | 0, (c0 + c) | 0, (d0 + d) | 0, (e0 + e) | 0];
  }
  return Uint8Array.from([a0, b0, c0, d0, e0].flatMap((x) => [x >>> 24, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]));
}

const utf8 = new TextEncoder();
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => Uint8Array.from(s.match(/../g)!.map((x) => parseInt(x, 16)));

function join(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const object = (type: string, body: Uint8Array) => hex(sha1(join(utf8.encode(`${type} ${body.length}\0`), body)));

export const blobId = (text: string) => object("blob", utf8.encode(text));

export interface TreeEntry {
  mode: "100644" | "040000" | "160000";
  type: "blob" | "tree" | "commit";
  id: string;
  name: string;
}

const LINK = "Subproject commit ";
export const isLink = (text: string | undefined): text is string => !!text?.startsWith(LINK);
export const linkTo = (id: string) => `${LINK}${id}\n`;
export const linkId = (text: string) => text.slice(LINK.length).trim();

/** The direct children of a folder, in git's order. */
export function treeEntries(tree: Tree, dir = ""): TreeEntry[] {
  const out = new Map<string, TreeEntry>();
  for (const [path, text] of Object.entries(tree)) {
    if (!path.startsWith(dir)) continue;
    const [name, ...rest] = path.slice(dir.length).split("/");
    if (rest.length) {
      if (!out.has(name)) out.set(name, { mode: "040000", type: "tree", id: treeId(tree, `${dir}${name}/`), name });
    } else if (isLink(text)) out.set(name, { mode: "160000", type: "commit", id: linkId(text), name });
    else out.set(name, { mode: "100644", type: "blob", id: blobId(text), name });
  }
  const key = (e: TreeEntry) => e.name + (e.type === "tree" ? "/" : "");
  return [...out.values()].sort((a, b) => (key(a) < key(b) ? -1 : 1));
}

export const treeId = (tree: Tree, dir = ""): string =>
  object("tree", join(...treeEntries(tree, dir).flatMap((e) => [utf8.encode(`${e.mode.replace(/^0/, "")} ${e.name}\0`), unhex(e.id)])));
