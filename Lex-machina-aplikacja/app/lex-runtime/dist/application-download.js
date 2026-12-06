import fs from "node:fs";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
class InterruptedTransfer extends Error {
}
async function digest(file) {
    const hash = createHash("sha256");
    for await (const chunk of fs.createReadStream(file))
        hash.update(chunk);
    return hash.digest("hex");
}
/** Only verified complete files become installers. Partial transfers survive network failures. */
async function transferInstaller(asset, target, report, fetchImpl = fetch) {
    const size = (file) => { try {
        return fs.statSync(file).size;
    }
    catch {
        return 0;
    } };
    const expected = asset.sha256.toLowerCase();
    if (fs.existsSync(target)) {
        report({ phase: "checking", received: size(target), total: asset.bytes });
        if ((asset.bytes === undefined || size(target) === asset.bytes) && await digest(target) === expected)
            return size(target);
        fs.rmSync(target);
    }
    const partial = `${target}.part`;
    let received = size(partial);
    if (asset.bytes !== undefined && received > asset.bytes) {
        fs.rmSync(partial, { force: true });
        received = 0;
    }
    // A transfer completed just before a crash: do not request an invalid range at EOF.
    if (received && (asset.bytes === undefined || received === asset.bytes) && await digest(partial) === expected) {
        fs.renameSync(partial, target);
        return received;
    }
    if (received && received === asset.bytes) {
        fs.rmSync(partial);
        received = 0;
    }
    let response;
    try {
        response = await fetchImpl(asset.url, {
            headers: { Accept: "application/octet-stream", ...(received ? { Range: `bytes=${received}-` } : {}) },
            signal: AbortSignal.timeout(30 * 60_000), redirect: "follow"
        });
    }
    catch (error) {
        throw new InterruptedTransfer("UPDATE_ASSET_CONNECTION_INTERRUPTED", { cause: error });
    }
    if (!response.ok || !response.body) {
        await response.body?.cancel();
        if (received && response.status === 416 && asset.bytes === undefined) {
            fs.rmSync(partial);
            throw new InterruptedTransfer("UPDATE_ASSET_RANGE_UNAVAILABLE");
        }
        const message = `UPDATE_ASSET_DOWNLOAD_FAILED:${response.status}`;
        if ([408, 502, 503, 504].includes(response.status) && !response.headers.has("retry-after")) {
            throw new InterruptedTransfer(message);
        }
        throw new Error(message);
    }
    let total = asset.bytes;
    let endOfResponse = total;
    if (response.status === 206) {
        const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") ?? "");
        const start = Number(range?.[1]), end = Number(range?.[2]), length = Number(range?.[3]);
        if (!range || start !== received || !Number.isSafeInteger(length) || end < start || end >= length ||
            (asset.bytes !== undefined && length !== asset.bytes)) {
            await response.body.cancel();
            throw new Error("UPDATE_ASSET_RANGE_INVALID");
        }
        total = length;
        endOfResponse = end + 1;
    }
    else if (response.status === 200) {
        received = 0;
    }
    else {
        await response.body.cancel();
        throw new Error("UPDATE_ASSET_RANGE_INVALID");
    }
    const file = await fs.promises.open(partial, received ? "a" : "w", 0o600);
    const reader = response.body.getReader();
    report({ phase: "downloading", received, total });
    try {
        while (true) {
            const next = await reader.read().catch(error => {
                throw new InterruptedTransfer("UPDATE_ASSET_CONNECTION_INTERRUPTED", { cause: error });
            });
            if (next.done)
                break;
            const chunk = next.value;
            if (endOfResponse !== undefined && received + chunk.byteLength > endOfResponse)
                throw new Error("UPDATE_ASSET_SIZE_MISMATCH");
            let offset = 0;
            while (offset < chunk.byteLength)
                offset += (await file.write(chunk, offset, chunk.byteLength - offset)).bytesWritten;
            received += chunk.byteLength;
            report({ phase: "downloading", received, total });
        }
    }
    finally {
        await reader.cancel().catch(() => { });
        reader.releaseLock();
        await file.close();
    }
    if (total !== undefined && received < total)
        throw new InterruptedTransfer("UPDATE_ASSET_CONNECTION_INTERRUPTED");
    report({ phase: "checking", received, total: asset.bytes });
    if ((asset.bytes !== undefined && received !== asset.bytes) || await digest(partial) !== expected) {
        fs.rmSync(partial, { force: true });
        throw new Error("UPDATE_ASSET_HASH_MISMATCH");
    }
    fs.renameSync(partial, target);
    return received;
}
export async function downloadInstaller(asset, target, report, fetchImpl = fetch) {
    const lease = `${target}.lock`;
    if (fs.existsSync(lease)) {
        const owner = Number(fs.readFileSync(lease, "utf8"));
        let running = true;
        if (Number.isSafeInteger(owner) && owner > 0) {
            try {
                process.kill(owner, 0);
            }
            catch (error) {
                running = error.code !== "ESRCH";
            }
        }
        if (running)
            throw new Error("APPLICATION_UPDATE_IN_PROGRESS");
        fs.rmSync(lease);
    }
    // Exclusive create also handles a second app instance racing this one.
    const handle = fs.openSync(lease, "wx", 0o600);
    try {
        fs.writeFileSync(handle, String(process.pid));
        for (let attempt = 0;; attempt += 1) {
            try {
                return await transferInstaller(asset, target, report, fetchImpl);
            }
            catch (error) {
                if (!(error instanceof InterruptedTransfer) || attempt >= 2)
                    throw error;
                await delay(250 * 2 ** attempt);
            }
        }
    }
    finally {
        fs.closeSync(handle);
        fs.rmSync(lease, { force: true });
    }
}
