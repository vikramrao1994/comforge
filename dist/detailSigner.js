import { createPrivateKey, createPublicKey } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, openSync, readFileSync, realpathSync, } from "node:fs";
import path from "node:path";
import { detailSigningKeyId } from "./intervention.js";
/**
 * Revision R1: whether `child` is `root` or lies beneath it, by path components (canonical paths
 * expected). `..local/key.pem` beneath a root is inside it; `../x` and another drive are not.
 */
export function within(root, child, p = path) {
    const rel = p.relative(root, child);
    if (rel === "")
        return true;
    if (p.isAbsolute(rel))
        return false;
    return rel !== ".." && !rel.startsWith(`..${p.sep}`);
}
/** The canonical form of a path whose last components may not exist yet. */
function canonical(file) {
    try {
        return realpathSync(file);
    }
    catch {
        const dir = path.dirname(file);
        if (dir === file)
            return file;
        return path.join(canonical(dir), path.basename(file));
    }
}
/** Revision R1: the nearest directory from `dir` upwards holding `.git` (a work tree), or null. */
function gitWorkTreeOf(dir) {
    for (let d = dir;;) {
        if (existsSync(path.join(d, ".git")))
            return d;
        const up = path.dirname(d);
        if (up === d)
            return null;
        d = up;
    }
}
export function loadDetailSigner(file, options) {
    // The directory is resolved (an alias through a link lands where it really is); the file itself
    // must not be a link, and everything is checked on the one descriptor that is then read.
    let real;
    try {
        real = path.join(realpathSync(path.dirname(path.resolve(file))), path.basename(file));
    }
    catch {
        return { ok: false, problem: "unreadable" };
    }
    for (const root of options.forbiddenRoots)
        if (within(canonical(root), real))
            return { ok: false, problem: "inside-checkout" };
    if (gitWorkTreeOf(path.dirname(real)) !== null)
        return { ok: false, problem: "inside-checkout" };
    let fd;
    try {
        fd = openSync(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    }
    catch (error) {
        const code = error.code;
        return { ok: false, problem: code === "ELOOP" || code === "EMLINK" ? "link" : "unreadable" };
    }
    let privateKeyPem;
    try {
        const st = fstatSync(fd);
        if (!st.isFile())
            return { ok: false, problem: "not-a-file" };
        if (process.platform !== "win32") {
            if ((st.mode & 0o077) !== 0)
                return { ok: false, problem: "permissions" };
            if (typeof process.getuid === "function" && st.uid !== process.getuid())
                return { ok: false, problem: "not-owner" };
        }
        if (st.size > 16_384)
            return { ok: false, problem: "not-ed25519" };
        privateKeyPem = readFileSync(fd, "utf8");
    }
    catch {
        return { ok: false, problem: "unreadable" };
    }
    finally {
        closeSync(fd);
    }
    let publicDer;
    let publicKeyPem;
    try {
        const key = createPrivateKey(privateKeyPem);
        if (key.asymmetricKeyType !== "ed25519")
            return { ok: false, problem: "not-ed25519" };
        const pub = createPublicKey(key);
        publicDer = pub.export({ type: "spki", format: "der" });
        publicKeyPem = pub.export({ type: "spki", format: "pem" }).toString();
    }
    catch {
        return { ok: false, problem: "not-ed25519" };
    }
    if (options.ownerKeys === null)
        return { ok: false, problem: "owner-keys-unavailable" };
    for (const pem of options.ownerKeys) {
        try {
            const der = createPublicKey(pem).export({ type: "spki", format: "der" });
            if (der.equals(publicDer))
                return { ok: false, problem: "owner-key" };
        }
        catch {
            // A key that does not parse is not this one.
        }
    }
    return { ok: true, privateKeyPem, keyId: detailSigningKeyId(publicKeyPem) };
}
