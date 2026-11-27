// Sampling-site resolution for the map.
//
// Where locations come from, in order of preference:
//   1. Latitude / Longitude columns in the dataset (validated below)
//   2. A Location / Site / Area name column, matched against the gazetteer
//   3. Nothing usable → example Dhaka sites (clearly flagged as examples)
//
// Every dataset is checked: out-of-range or swapped coordinates, sites far from
// the rest, and names that can't be matched are reported in `issues` so the UI
// can show them instead of silently plotting wrong points.

// Approximate neighbourhood centres in Dhaka. Extend this list (or add a
// gazetteer for another city) when datasets name sites instead of giving coordinates.
export const GAZETTEER = {
    gulshan: [23.7925, 90.4078],
    banani: [23.794, 90.4043],
    dhanmondi: [23.7461, 90.3742],
    mirpur: [23.8223, 90.3654],
    uttara: [23.8759, 90.3795],
    motijheel: [23.733, 90.4172],
    mohammadpur: [23.7662, 90.3589],
    lalbagh: [23.7189, 90.3882],
    "old dhaka": [23.7189, 90.3882],
    sadarghat: [23.7058, 90.4106],
    badda: [23.7806, 90.4265],
    tejgaon: [23.7639, 90.3929],
    rampura: [23.7612, 90.421],
    jatrabari: [23.7104, 90.4349],
    khilgaon: [23.7516, 90.429],
    bashundhara: [23.8193, 90.4526],
    hazaribagh: [23.7346, 90.3633],
    farmgate: [23.7577, 90.3897],
    shahbagh: [23.7383, 90.3958],
    keraniganj: [23.6985, 90.3460],
};

const EXAMPLE_SITES = ["Uttara", "Mirpur", "Gulshan", "Mohammadpur", "Tejgaon", "Dhanmondi", "Motijheel", "Sadarghat"];

const FAR_KM = 100; // a site this far from the median of all sites is flagged for checking

function haversineKm(a, b) {
    const R = 6371;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLon = toRad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
}

const median = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function lookupName(name) {
    const key = String(name || "").toLowerCase().trim();
    if (!key) return null;
    if (GAZETTEER[key]) return GAZETTEER[key];
    const hit = Object.keys(GAZETTEER).find((k) => key.includes(k));
    return hit ? GAZETTEER[hit] : null;
}

/** Validates one coordinate pair. Returns { lat, lon, note } or { error }. */
function checkCoords(lat, lon) {
    lat = Number(lat);
    lon = Number(lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { error: "not a number" };
    if (lat === 0 && lon === 0) return { error: "0,0 placeholder" };
    if (Math.abs(lat) > 90 && Math.abs(lon) <= 90) return { lat: lon, lon: lat, note: "latitude/longitude looked swapped — corrected" };
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return { error: "out of range" };
    return { lat, lon };
}

const statusOf = (row) =>
    row.concernStatus === "Higher Screening Concern" ? "concern" : row.concernStatus === "Review Required" ? "review" : "safe";

/**
 * Groups rows into sampling sites.
 * @returns {{ sites: Array, issues: string[], source: "coordinates"|"names"|"example", route: string[] }}
 */
export function buildSites(rows = []) {
    const issues = [];
    const hasCoords = rows.some((r) => r.location && r.location.lat != null && r.location.lon != null);
    const hasNames = rows.some((r) => r.location && r.location.name);
    let source = hasCoords ? "coordinates" : hasNames ? "names" : "example";

    const sampleIds = [...new Set(rows.map((r) => r.sampleId))];
    const exampleSiteFor = (sid) => EXAMPLE_SITES[Math.floor((sampleIds.indexOf(sid) / Math.max(1, sampleIds.length)) * EXAMPLE_SITES.length)];

    const groups = new Map();
    let skipped = 0;
    const unmatched = new Set();
    const notes = new Set();

    for (const r of rows) {
        let key, name, lat, lon;
        if (source === "coordinates") {
            const loc = r.location || {};
            if (loc.lat == null || loc.lon == null) { skipped++; continue; }
            const c = checkCoords(loc.lat, loc.lon);
            if (c.error) { skipped++; notes.add(`Some coordinates were ignored (${c.error}).`); continue; }
            if (c.note) notes.add(`Row ${r.sampleId}: ${c.note}.`);
            lat = c.lat; lon = c.lon;
            name = loc.name || `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
            key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
        } else if (source === "names") {
            const nm = r.location?.name;
            const hit = lookupName(nm);
            if (!hit) { if (nm) unmatched.add(nm); skipped++; continue; }
            [lat, lon] = hit; name = nm; key = nm.toLowerCase().trim();
        } else {
            name = exampleSiteFor(r.sampleId);
            [lat, lon] = GAZETTEER[name.toLowerCase()];
            key = name;
        }

        if (!groups.has(key)) groups.set(key, { id: key, name, lat, lon, readings: 0, safe: 0, review: 0, concern: 0, samples: new Set(), sum: { pH: 0, TDS: 0, Turb: 0 }, order: groups.size });
        const g = groups.get(key);
        g.readings++;
        g[statusOf(r)]++;
        g.samples.add(r.sampleId);
        const m = r.measurements || {};
        g.sum.pH += m.pH ?? 0; g.sum.TDS += m.TDS_ppm ?? 0; g.sum.Turb += m.Turbidity_NTU ?? 0;
    }

    let sites = [...groups.values()].map((g) => ({
        id: g.id,
        name: g.name,
        lat: g.lat,
        lon: g.lon,
        order: g.order,
        readings: g.readings,
        samples: g.samples.size,
        safe: g.safe,
        review: g.review,
        concern: g.concern,
        compliance: g.readings ? (g.safe / g.readings) * 100 : 0,
        avg: { pH: g.sum.pH / g.readings, TDS: g.sum.TDS / g.readings, Turb: g.sum.Turb / g.readings },
        status: g.concern / g.readings > 0.15 ? "concern" : (g.review + g.concern) / g.readings > 0.3 ? "review" : "safe",
        flagged: false,
    }));

    // Outlier check: flag sites far from the median position of all sites.
    if (sites.length >= 3) {
        const centre = { lat: median(sites.map((s) => s.lat)), lon: median(sites.map((s) => s.lon)) };
        sites = sites.map((s) => {
            const d = haversineKm(centre, s);
            if (d > FAR_KM) {
                issues.push(`“${s.name}” is ${Math.round(d)} km from the other sites — check its coordinates.`);
                return { ...s, flagged: true };
            }
            return s;
        });
    }

    if (skipped && source !== "example") issues.push(`${skipped.toLocaleString()} row(s) had no usable location and are not on the map.`);
    if (unmatched.size) issues.push(`Unknown place names: ${[...unmatched].slice(0, 5).join(", ")}${unmatched.size > 5 ? "…" : ""}. Add coordinates or extend the gazetteer.`);
    issues.push(...notes);

    if (!sites.length && source !== "example") {
        // Location columns existed but nothing was usable → fall back to examples, loudly.
        issues.push("No valid locations found — showing example Dhaka sites instead.");
        const fallback = buildSites(rows.map((r) => ({ ...r, location: null })));
        return { ...fallback, issues: [...issues, ...fallback.issues] };
    }

    sites.sort((a, b) => a.order - b.order);
    return { sites, issues, source, route: sites.map((s) => s.id) };
}

/** Distance between two sites in km (for route labels). */
export const siteDistanceKm = haversineKm;
