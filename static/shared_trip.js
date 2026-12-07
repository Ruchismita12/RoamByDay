(() => {
    const get = (id) => document.getElementById(id);
    const status = get("sharedStatus");
    let shared;
    try {
        shared = TripLinks.decode(location.href, "itinerary");
        if (typeof shared.title !== "string" || !Array.isArray(shared.days) || shared.days.length > 365
            || !shared.days.every((day) => Number.isInteger(day?.number) && Array.isArray(day.stops)
                && TripLinks.validActivities(day.stops.map((stop) => stop?.text))
                && day.stops.every((stop) => stop.time == null || /^\d\d:\d\d$/.test(stop.time)))) throw Error();
    } catch {
        try {
            const proposal = TripLinks.decode(location.href, "suggestion");
            const link = document.createElement("a");
            link.href = "/trips/" + encodeURIComponent(proposal.id) + "/edit#suggestion=" + location.hash.slice(1);
            link.textContent = "Open trip and review suggestion";
            status.textContent = "The trip owner can review this suggestion from the browser where the trip was saved. ";
            status.append(link);
            return;
        } catch {
            // Fall through to the invalid-link message.
        }
        status.textContent = "This share link could not be opened. Ask the trip owner for a new link.";
        return;
    }

    const element = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
    get("sharedTitle").textContent = shared.title;
    document.title = shared.title + " | RoamByDay";
    status.textContent = "Read-only itinerary" + (shared.days.length ? "" : " · No activities scheduled");
    const select = get("suggestionDay");
    for (const day of shared.days) {
        const card = element("article", "");
        card.className = "trip-card";
        const list = element("ol", "");
        for (const stop of day.stops) {
            const duration = Number.isInteger(stop.duration) && stop.duration > 0 ? stop.duration + " min" : "";
            list.append(element("li", [stop.time, stop.text, duration].filter(Boolean).join(" · ")));
        }
        card.append(element("h2", "Day " + day.number), list);
        get("sharedDays").append(card);
        select.add(new Option("Day " + day.number, day.number));
    }
    if (!shared.days.length) return;

    const text = get("suggestionText");
    const output = get("suggestionOutputLink");
    const summary = get("suggestionStatus");
    const currentDay = () => shared.days.find((day) => day.number === Number(select.value));
    function fill() {
        text.value = currentDay().stops.map((stop) => stop.text).join("\n");
        get("suggestionOutput").hidden = true;
        summary.textContent = "";
    }
    select.addEventListener("change", fill);
    get("suggestionPanel").hidden = false;
    fill();
    get("makeSuggestion").addEventListener("submit", (event) => {
        event.preventDefault();
        const activities = text.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        if (!TripLinks.validActivities(activities) || !activities.length) {
            summary.textContent = "Enter up to 80 activities, each 250 characters or fewer.";
            return;
        }
        const day = currentDay();
        try {
            output.value = TripLinks.encode({ id: shared.id, day: day.number, baseline: day.stops.map((stop) => stop.text), activities }, "suggestion");
            get("suggestionOutput").hidden = false;
            summary.textContent = "Send this link to the trip owner.";
        } catch (error) {
            summary.textContent = error.message;
        }
    });
    get("copySuggestion").addEventListener("click", async () => {
        try {
            await navigator.clipboard.writeText(output.value);
            summary.textContent = "Suggestion link copied.";
        } catch {
            output.select();
            summary.textContent = "Select and copy the suggestion link.";
        }
    });
})();
