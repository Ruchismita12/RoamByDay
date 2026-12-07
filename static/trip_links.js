const TripLinks = (() => {
    const maxLinkLength = 100000;

    function encode(data, kind) {
        const bytes = new TextEncoder().encode(JSON.stringify({ ...data, kind, version: 1 }));
        let binary = "";
        for (const byte of bytes) binary += String.fromCharCode(byte);
        const token = btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
        if (token.length > maxLinkLength) throw new Error("This itinerary is too large for a single link.");
        return location.origin + "/trips/shared#" + token;
    }

    function decode(link, kind) {
        const url = new URL(link);
        const token = url.hash.slice(1);
        if (!/^https?:$/.test(url.protocol) || url.pathname !== "/trips/shared"
            || !/^[\w-]+$/.test(token) || token.length > maxLinkLength) throw new Error("This trip link is invalid.");
        const bytes = Uint8Array.from(atob(token.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
        const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
        if (data?.version !== 1 || data.kind !== kind || typeof data.id !== "string") throw new Error("This trip link has the wrong format.");
        return data;
    }

    function validActivities(activities) {
        return Array.isArray(activities) && activities.length <= 80
            && activities.every((text) => typeof text === "string" && text.trim() && text.length <= 250);
    }

    return { encode, decode, validActivities };
})();
