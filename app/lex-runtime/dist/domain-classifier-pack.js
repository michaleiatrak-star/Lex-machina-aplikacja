export function unpackWeights(packed) {
    const names = packed.names.split("\n");
    const bytes = Int8Array.from(Buffer.from(packed.data, "base64"), (value) => (value > 127 ? value - 256 : value));
    const K = packed.classes.length;
    const weights = {};
    names.forEach((name, f) => {
        const row = [];
        for (let k = 0; k < K; k++) {
            const value = bytes[f * K + k];
            if (value)
                row.push([k, value * packed.scale]);
        }
        if (row.length)
            weights[name] = row;
    });
    return { classes: packed.classes, weights };
}
export function packWeights(classes, rows) {
    const K = classes.length;
    let top = 1e-9;
    for (const [, values] of rows)
        for (let k = 0; k < K; k++)
            top = Math.max(top, Math.abs(values[k]));
    const scale = top / 127;
    const bytes = new Int8Array(rows.length * K);
    rows.forEach(([, values], f) => {
        for (let k = 0; k < K; k++)
            bytes[f * K + k] = Math.max(-127, Math.min(127, Math.round(values[k] / scale)));
    });
    return { classes, names: rows.map(([name]) => name).join("\n"), scale, data: Buffer.from(bytes.buffer).toString("base64") };
}
