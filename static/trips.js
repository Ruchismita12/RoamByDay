const TripWorkspace = (() => {
    const byId = (id) => document.getElementById(id);
    const categories = ["Flights", "Stays", "Transport", "Food", "Activities"];
    const colors = ["#a6c957", "#4db7e8", "#e99066", "#bc95eb", "#56cdb0", "#e58db6"];
    const storageKey = "tripmate.saved-trips.v1";
    const editor = byId("savedTripEditor");
    const savedStatus = byId("savedStatus");
    let trip;
    let saved = [];
    const selected = new Set();
    const rates = new Map();
    let map;
    let mapLayer;
    let pendingPin;
    let revisionDay;
    let extras;
    let dragged;

    function element(tag, text, className) {
        const node = document.createElement(tag);
        if (text) node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    function button(text, action) {
        const node = element("button", text);
        node.type = "button";
        node.addEventListener("click", action);
        return node;
    }

    function inputLabel(text, control) {
        const label = element("label", text);
        label.append(control);
        return label;
    }

    function makeStop(text) {
        return { text: text.trim(), point: null };
    }

    function parseDays(markdown) {
        const days = new Map();
        let current;
        for (const raw of String(markdown || "").split(/\r?\n/)) {
            const line = raw.replace(/^\s*(?:[-*]\s+|#{1,6}\s+|\d+[.)]\s+)?/, "").replace(/\*{1,2}/g, "").trim();
            const match = line.match(/^Day\s+(\d+)\s*[:.\-–—]?\s*(.*)$/i);
            if (match && +match[1] > 0 && +match[1] <= 365) {
                current = { number: +match[1], stops: [] };
                days.set(current.number, current);
                current.stops.push(...match[2].split(/\s*;\s*/).filter(Boolean).map(makeStop));
            } else if (current && /^\s*[-*]\s+/.test(raw) && line) {
                current.stops.push(makeStop(line));
            } else if (line && /^\s*#/.test(raw)) {
                current = undefined;
            }
        }
        return [...days.values()].sort((a, b) => a.number - b.number);
    }

    function parseCosts(answer) {
        return Object.fromEntries(categories.map((category) => {
            const label = category === "Stays" ? "(?:stays|hotels|accommodation)" : category;
            const clean = String(answer || "").replace(/\*/g, "");
            const value = clean.match(new RegExp("\\b" + label + "\\s*:\\s*(?:INR\\s*|₹\\s*)([\\d,]+(?:\\.\\d+)?)(?![\\w,.]|\\s*(?:[-–—]|to\\s|lakh|crore|k\\b))", "i"));
            return [category, value ? Number(value[1].replaceAll(",", "")) : null];
        }));
    }

    function getRequest() {
        const fields = {
            destination: byId("tripDestination").value.trim(),
            origin: byId("tripOrigin").value.trim(),
            start: byId("tripStart").value, end: byId("tripEnd").value,
            travelers: byId("tripTravelers").value, limit: byId("tripLimit").value,
            pace: byId("tripPace").value
        };
        if (fields.start && fields.end && fields.end < fields.start) {
            throw new Error("End date must be on or after the start date.");
        }
        const text = byId("userInput").value.trim();
        if (!text && !fields.destination) throw new Error("Enter a trip request or a destination.");
        const route = fields.destination
            ? ("Plan a trip from " + (fields.origin || "Mumbai") + " to " + fields.destination + ".")
            : "";
        const lines = [
            !fields.destination && fields.origin && "Departure city: " + fields.origin,
            fields.start && "Start date: " + fields.start,
            fields.end && "End date: " + fields.end,
            fields.travelers && "Travelers: " + fields.travelers,
            fields.limit && "Total budget: INR " + fields.limit,
            fields.pace && "Travel pace: " + fields.pace
        ].filter(Boolean);
        const message = [route || text, route && text && "Additional request: " + text, ...lines].filter(Boolean).join("\n");
        return { fields, text, message };
    }

    function statedBudget(text) {
        const match = text.match(/(?:\b(?:INR|Rs\.?)\s*|\u20b9\s*)([\d,]+(?:\.\d+)?)\s*(lakhs?|crores?|k\b)?/i);
        if (!match) return null;
        const unit = (match[2] || "").toLowerCase();
        const scale = unit.startsWith("lakh") ? 100000 : unit.startsWith("crore") ? 10000000 : unit === "k" ? 1000 : 1;
        return Number(match[1].replaceAll(",", "")) * scale || null;
    }

    function show(data, request) {
        const days = parseDays(data.itinerary);
        trip = {
            id: globalThis.crypto?.randomUUID?.() || String(Date.now()),
            title: request.fields.destination || (request.text || request.message).slice(0, 75),
            request, answer: data.answer,
            days: days.length ? days : parseDays(data.answer),
            costs: parseCosts(data.answer), limit: Number(request.fields.limit) || statedBudget(request.text),
            currency: "INR", hotels: []
        };
        renderTrip();
    }

    function renderAnswer(resultBox, answer) {
        const canRenderMarkdown = typeof marked !== "undefined" && typeof DOMPurify !== "undefined";
        resultBox.classList.toggle("formatted", canRenderMarkdown);
        if (canRenderMarkdown) {
            resultBox.innerHTML = DOMPurify.sanitize(marked.parse(answer));
        } else {
            resultBox.textContent = answer;
        }

    }

    function renderTrip() {
        cancelPin();
        byId("hotelPinName").value = "";
        byId("tripStatus").textContent = "";
        byId("budgetTarget").value = trip.limit ?? "";
        byId("budgetCurrency").value = trip.currency;
        byId("budgetRows").replaceChildren(...categories.map((category) => {
            const input = element("input");
            input.type = "number";
            input.min = "0";
            input.step = "0.01";
            input.placeholder = "Unknown";
            input.value = trip.costs[category] ?? "";
            input.addEventListener("input", () => {
                trip.costs[category] = input.validity.valid && input.value !== "" ? input.valueAsNumber : null;
                updateBudget();
                updatePrint();
                extras?.changed();
            });
            const label = inputLabel(category + " (INR)", input);
            const converted = element("small");
            converted.dataset.cost = category;
            label.append(converted);
            return label;
        }));
        renderDays();
        updateBudget();
    }

    function placeSearchUrl(stop) {
        const query = [stop.text, trip.request.fields.destination].filter(Boolean).join(", ");
        return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(query);
    }

    function moveStop(source, index, target, position) {
        if (source === target && (position === index || position === index + 1)) return;
        const [stop] = source.stops.splice(index, 1);
        target.stops.splice(source === target && position > index ? position - 1 : position, 0, stop);
        cancelPin();
        renderDays();
    }

    function dropTarget(node, day, position) {
        node.addEventListener("dragover", (event) => {
            if (!dragged) return;
            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = "move";
        });
        node.addEventListener("drop", (event) => {
            if (!dragged) return;
            event.preventDefault();
            event.stopPropagation();
            const source = dragged;
            dragged = null;
            moveStop(source.day, source.index, day, position);
        });
    }

    function scheduleFields(row, stop, dayNumber) {
        const fields = element("div", "", "trip-toolbar schedule-fields");
        const start = element("input");
        start.type = "time";
        start.value = stop.time || "";
        start.addEventListener("change", () => {
            stop.time = start.value;
            refreshDerived();
        });
        const duration = element("input");
        duration.type = "number";
        duration.min = "1";
        duration.max = "1440";
        duration.placeholder = "Optional";
        duration.value = stop.duration ?? "";
        duration.addEventListener("change", () => {
            if (!duration.validity.valid) {
                duration.value = stop.duration ?? "";
                return;
            }
            stop.duration = duration.value === "" ? null : duration.valueAsNumber;
            refreshDerived();
        });
        start.setAttribute("aria-label", "Start time for " + stop.text + " on day " + dayNumber);
        duration.setAttribute("aria-label", "Duration in minutes for " + stop.text);
        fields.append(inputLabel("Start", start), inputLabel("Duration (min)", duration));
        row.append(fields);
    }

    function renderDays() {
        const cards = trip.days.map((day, index) => {
            const card = element("article", "", "trip-card");
            const heading = element("div", "", "trip-heading");
            const title = element("h4", "Day " + day.number);
            title.style.borderColor = colors[index % colors.length];
            heading.append(title, button("Revise day", () => openRevision(day)));
            card.append(heading);
            const list = element("ol", "", "trip-stops");
            if (editor) {
                dropTarget(card, day, day.stops.length);
                heading.append(element("span", "Drop to end of day", "trip-note drop-hint"));
            }
            day.stops.forEach((stop, stopIndex) => {
                const row = element("li");
                const label = element("input");
                label.value = stop.text;
                label.maxLength = 250;
                label.setAttribute("aria-label", "Day " + day.number + " activity " + (stopIndex + 1));
                label.addEventListener("change", () => {
                    if (!label.value.trim()) {
                        label.value = stop.text;
                        return;
                    }
                    const text = label.value.trim();
                    if (stop.text === text) {
                        label.value = text;
                        return;
                    }
                    stop.point = null;
                    stop.text = text;
                    lookup.href = placeSearchUrl(stop);
                    pinButton.textContent = "Pin on map";
                    refreshDerived();
                });
                const actions = element("div", "", "trip-toolbar");
                const move = element("select");
                move.setAttribute("aria-label", "Move activity " + (stopIndex + 1) + " to another day");
                move.append(new Option("Move to day…", ""));
                trip.days.filter((other) => other !== day).forEach((other) => move.append(new Option("Day " + other.number, other.number)));
                move.disabled = trip.days.length < 2;
                move.addEventListener("change", () => {
                    const target = trip.days.find((other) => other.number === Number(move.value));
                    if (!target) return;
                    moveStop(day, stopIndex, target, target.stops.length);
                });
                const lookup = element("a", "Find place");
                lookup.href = placeSearchUrl(stop);
                lookup.target = "_blank";
                lookup.rel = "noopener noreferrer";
                const pinButton = button(stop.point ? "Move pin" : "Pin on map", () => startPin(stop));
                actions.append(move, pinButton, lookup, button("Remove", () => {
                    day.stops.splice(stopIndex, 1);
                    cancelPin();
                    renderDays();
                }));
                if (editor) {
                    const handle = element("span", "Drag", "stop-drag-handle");
                    handle.draggable = true;
                    handle.addEventListener("dragstart", (event) => {
                        dragged = { day, index: stopIndex };
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", stop.text);
                    });
                    handle.addEventListener("dragend", () => { dragged = null; });
                    dropTarget(row, day, stopIndex);
                    row.append(handle);
                    const moveBy = (offset) => {
                        moveStop(day, stopIndex, day, stopIndex + (offset < 0 ? -1 : 2));
                        byId("tripDays").children[index].querySelectorAll(".stop-label")[stopIndex + offset].focus();
                    };
                    const up = button("Move up", () => moveBy(-1));
                    const down = button("Move down", () => moveBy(1));
                    up.disabled = stopIndex === 0;
                    down.disabled = stopIndex === day.stops.length - 1;
                    actions.prepend(up, down);
                }
                label.className = "stop-label";
                row.append(label);
                if (editor) scheduleFields(row, stop, day.number);
                row.append(actions);
                list.append(row);
            });
            const add = element("input");
            add.placeholder = "Activity or place name";
            add.maxLength = 250;
            add.required = true;
            const form = element("form", "", "trip-toolbar");
            const submit = element("button", "Add activity");
            form.append(inputLabel("New activity", add), submit);
            form.addEventListener("submit", (event) => {
                event.preventDefault();
                if (!add.value.trim()) return;
                day.stops.push(makeStop(add.value));
                renderDays();
                const replacement = byId("tripDays").children[index].querySelector("form input");
                replacement.focus();
            });
            card.append(list, form);
            return card;
        });
        byId("tripDays").replaceChildren(...(cards.length ? cards : [element("p", "Add a day to organize stops from the generated plan.", "trip-note")]));
        refreshDerived();
    }

    function refreshDerived() {
        renderMap();
        updatePrint();
        if (editor) updateSchedule();
        extras?.changed();
    }

    function openRevision(day) {
        revisionDay = day;
        byId("revisionTitle").textContent = "Revise day " + day.number;
        byId("revisionStatus").textContent = "";
        byId("revisionRequest").value = "";
        byId("dayRevision").showModal();
    }

    byId("dayRevisionForm").addEventListener("submit", async (event) => {
        event.preventDefault();
        const submit = event.currentTarget.querySelector('[type="submit"]');
        if (submit.disabled) return;
        const day = revisionDay;
        const current = trip;
        const status = byId("revisionStatus");
        const dialog = byId("dayRevision");
        submit.disabled = true;
        status.textContent = "Revising this day…";
        try {
            const response = await fetch("/api/travel/revise-day", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    day: day.number, stops: day.stops.map((stop) => stop.text).slice(0, 30),
                    context: trip.request.message.slice(0, 2000), instructions: byId("revisionRequest").value.trim()
                })
            });
            const data = await response.json();
            if (!response.ok || !Array.isArray(data.stops)) throw new Error(data.error || "This day could not be revised.");
            if (!dialog.open || revisionDay !== day || current !== trip) return;
            day.stops = data.stops.map((text) => day.stops.find((stop) => stop.text.toLowerCase() === text.toLowerCase()) || makeStop(text));
            dialog.close();
            renderDays();
            byId("tripStatus").textContent = "Day " + day.number + " revised.";
        } catch (error) {
            if (dialog.open && revisionDay === day) status.textContent = error.message;
        } finally {
            submit.disabled = false;
        }
    });

    byId("cancelRevision").addEventListener("click", () => byId("dayRevision").close());
    byId("dayRevision").addEventListener("close", () => { revisionDay = null; });
    byId("addTripDay").addEventListener("click", () => {
        const last = trip.days.at(-1)?.number || 0;
        if (last >= 365) return;
        trip.days.push({ number: last + 1, stops: [] });
        renderDays();
        byId("tripDays").lastElementChild.querySelector("form input").focus();
    });

    function openMap() {
        byId("tripMapPanel").open = true;
        if (typeof L === "undefined") {
            byId("mapStatus").textContent = "The map library could not load. Refresh to try again.";
            return false;
        }
        if (!map) {
            map = L.map("tripMap", { scrollWheelZoom: false }).setView([20, 20], 2);
            L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
                maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            }).addTo(map);
            mapLayer = L.layerGroup().addTo(map);
            map.on("click", (event) => {
                const point = event.latlng.wrap();
                placePin([point.lat, point.lng]);
            });
        }
        requestAnimationFrame(() => {
            map.invalidateSize();
            renderMap(true);
        });
        return true;
    }

    function startPin(stop) {
        if (!openMap()) return;
        pendingPin = stop;
        byId("cancelPin").hidden = false;
        byId("pinCoordinates").hidden = false;
        byId("mapStatus").textContent = "Click the map or enter latitude and longitude to pin " + stop.text + ".";
        byId("tripMapPanel").scrollIntoView({ block: "nearest" });
    }

    function placePin(point) {
        if (!pendingPin) return;
        pendingPin.point = point;
        if (pendingPin.hotel && !trip.hotels.includes(pendingPin)) trip.hotels.push(pendingPin);
        cancelPin();
        renderDays();
        renderMap(true);
    }

    function cancelPin() {
        pendingPin = null;
        byId("cancelPin").hidden = true;
        byId("pinCoordinates").hidden = true;
        byId("pinLat").value = "";
        byId("pinLng").value = "";
        byId("mapStatus").textContent = "Choose an activity or add a hotel, then drop its pin. Pins are editable.";
    }

    byId("tripMapPanel").querySelector("summary").addEventListener("click", () => {
        if (!byId("tripMapPanel").open) requestAnimationFrame(openMap);
    });
    byId("addHotelPin").addEventListener("click", () => {
        const name = byId("hotelPinName").value.trim();
        if (name) startPin({ text: name, point: null, hotel: true });
        else byId("hotelPinName").focus();
    });
    byId("cancelPin").addEventListener("click", cancelPin);
    byId("pinCoordinates").addEventListener("submit", (event) => {
        event.preventDefault();
        placePin([byId("pinLat").valueAsNumber, byId("pinLng").valueAsNumber]);
    });

    function renderMap(fit = false) {
        if (!map || !trip) return;
        mapLayer.clearLayers();
        const points = [];
        const legs = [];
        function pin(stop, color, title) {
            points.push(stop.point);
            const marker = L.circleMarker(stop.point, { radius: 8, color: "#202820", fillColor: color, fillOpacity: 1 }).addTo(mapLayer);
            const popup = element("div");
            popup.append(element("strong", title + " · " + stop.text));
            if (stop.hotel) popup.append(button("Remove hotel pin", () => {
                trip.hotels = trip.hotels.filter((hotel) => hotel !== stop);
                cancelPin();
                refreshDerived();
            }));
            marker.bindPopup(popup);
        }

        trip.hotels.filter((hotel) => hotel.point).forEach((hotel) => pin(hotel, "#ffffff", "Hotel"));
        trip.days.forEach((day, index) => {
            const color = colors[index % colors.length];
            day.stops.forEach((stop, stopIndex) => {
                if (!stop.point) return;
                pin(stop, color, "Day " + day.number);
                const previous = day.stops[stopIndex - 1];
                if (!previous?.point) return;
                L.polyline([previous.point, stop.point], { color, dashArray: "5 6" }).addTo(mapLayer);
                const leg = travelLeg(day, previous, stop);
                legs.push(leg);
            });
        });
        byId("mapLegs").replaceChildren(...(legs.length ? legs : [element("li", "Pin two consecutive activities on the same day to estimate travel time.")]));
        if (fit && points.length) map.fitBounds(points, { maxZoom: 13, padding: [28, 28] });
        if (fit && !points.length) map.setView([20, 20], 2);
    }

    function estimateTravel(previous, stop) {
        const radians = Math.PI / 180;
        const [lat1, lng1] = previous.point.map((value) => value * radians);
        const [lat2, lng2] = stop.point.map((value) => value * radians);
        const haversine = Math.sin((lat2 - lat1) / 2) ** 2
            + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lng2 - lng1) / 2) ** 2;
        const km = 12742 * Math.asin(Math.sqrt(Math.min(1, haversine)));
        const mode = km <= 2 ? "walking" : "driving";
        const minutes = Math.max(1, Math.round(km / (mode === "walking" ? 4 : 25) * 60));
        return { mode, minutes };
    }

    function updateSchedule() {
        const warnings = byId("scheduleWarnings");
        const toMinutes = (time) => {
            const [hours, minutes] = time.split(":").map(Number);
            return hours * 60 + minutes;
        };
        const entries = [];
        for (const day of trip.days) {
            for (let index = 1; index < day.stops.length; index++) {
                const previous = day.stops[index - 1];
                const stop = day.stops[index];
                if (!previous.time || !stop.time) continue;
                const gap = toMinutes(stop.time) - toMinutes(previous.time) - (previous.duration || 0);
                const travel = previous.point && stop.point ? estimateTravel(previous, stop).minutes : 0;
                if (gap < 0 || gap < travel) {
                    const reason = gap < 0 ? "activities overlap or are out of time order"
                        : "only " + gap + " min available for about " + travel + " min of travel";
                    entries.push(element("li", "Day " + day.number + " · " + previous.text + " to " + stop.text + " · " + reason + "."));
                }
            }
        }
        warnings.replaceChildren(...entries);
    }

    function travelLeg(day, previous, stop) {
        const { mode, minutes } = estimateTravel(previous, stop);
        const item = element("li", "Day " + day.number + " | " + previous.text + " to " + stop.text
            + " | About " + minutes + " min " + mode + " (straight-line estimate). ");
        const params = new URLSearchParams({
            api: "1", origin: previous.point.join(","), destination: stop.point.join(","), travelmode: mode
        });
        item.append(Object.assign(element("a", "Directions"), {
            href: "https://www.google.com/maps/dir/?" + params, target: "_blank", rel: "noopener noreferrer"
        }));
        return item;
    }

    function budgetData(source) {
        const values = categories.map((category) => source.costs[category]).filter(Number.isFinite);
        return { total: values.reduce((sum, value) => sum + value, 0), count: values.length };
    }

    function money(value, currency = "INR") {
        return new Intl.NumberFormat(currency === "INR" ? "en-IN" : undefined, { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
    }

    async function updateBudget() {
        const current = trip;
        const currency = trip.currency;
        const { total, count } = budgetData(trip);
        const limit = trip.limit;
        const summary = byId("budgetSummary");
        const version = Symbol();
        summary.exchangeVersion = version;
        const convertedRows = [...byId("budgetRows").querySelectorAll("[data-cost]")];
        convertedRows.forEach((row) => { row.textContent = ""; });
        if (!count) {
            summary.textContent = "Enter costs to see an estimated total and compare it with your budget.";
            return;
        }
        function describe(rate, unit, suffix = "") {
            const remaining = limit === null ? "" : " · " + money(Math.abs(limit - total) * rate, unit) + (total > limit ? " over the limit" : " below the limit");
            return (count < categories.length ? "Partial estimate: " : "Estimated total: ") + money(total * rate, unit) + remaining + suffix;
        }
        summary.textContent = describe(1, "INR");
        if (currency === "INR") return;
        try {
            if (!rates.has(currency)) {
                const pending = fetch("https://api.frankfurter.dev/v2/rate/INR/" + currency, { signal: AbortSignal.timeout(8000) })
                    .then(async (response) => {
                        if (!response.ok) throw new Error("No exchange rate");
                        const data = await response.json();
                        if (!Number.isFinite(data.rate) || data.rate <= 0) throw new Error("Invalid exchange rate");
                        return data;
                    })
                    .catch((error) => {
                        rates.delete(currency);
                        throw error;
                    });
                rates.set(currency, pending);
            }
            const data = await rates.get(currency);
            if (trip === current && trip.currency === currency && summary.exchangeVersion === version) {
                convertedRows.forEach((row) => {
                    const amount = trip.costs[row.dataset.cost];
                    if (Number.isFinite(amount)) row.textContent = money(amount * data.rate, currency);
                });
                summary.textContent = describe(data.rate, currency, " · Reference rate " + (data.date || ""));
                summary.append(" ", Object.assign(element("a", "Frankfurter"), { href: "https://frankfurter.dev/", target: "_blank", rel: "noopener noreferrer" }));
            }
        } catch {
            if (trip === current && trip.currency === currency && summary.exchangeVersion === version) summary.textContent += " · Currency conversion unavailable.";
        }
    }

    byId("budgetTarget").addEventListener("input", (event) => {
        const input = event.target;
        trip.limit = input.validity.valid && input.value ? input.valueAsNumber : null;
        updateBudget();
        updatePrint();
        extras?.changed();
    });
    byId("budgetCurrency").addEventListener("change", (event) => {
        trip.currency = event.target.value;
        updateBudget();
        extras?.changed();
    });

    function updatePrint() {
        const output = byId("printEdits");
        const { count, total } = budgetData(trip);
        const content = [];
        if (trip.days.length) {
            content.push(element("h2", "Current day-by-day plan"));
            trip.days.forEach((day) => {
                const list = element("ul");
                list.append(...(day.stops.length ? day.stops.map((stop) => element("li", stop.text)) : [element("li", "No activities yet.")]));
                const daySection = element("section", "", "print-day");
                daySection.append(element("h3", "Day " + day.number), list);
                content.push(daySection);
            });
        }
        if (count || trip.limit !== null) {
            content.push(element("h2", "Current budget estimate"));
            const list = element("ul");
            list.append(...categories.map((category) => element("li", category + ": " + (trip.costs[category] === null ? "Unknown" : money(trip.costs[category])))));
            content.push(list);
            if (count) content.push(element("p", (count < categories.length ? "Partial total: " : "Total: ") + money(total)));
            if (trip.limit !== null) content.push(element("p", "Budget limit: " + money(trip.limit)));
        }
        output.hidden = !content.length;
        output.replaceChildren(...content);
    }

    function fillPrintReport(report) {
        if (!trip) return false;

        const { destination, origin, start, end, travelers, pace } = trip.request.fields;
        const details = [
            destination && "Destination: " + destination,
            origin && "Departure: " + origin,
            start && "Start: " + start,
            end && "End: " + end,
            travelers && "Travelers: " + travelers,
            pace && "Pace: " + pace
        ].filter(Boolean);

        const original = byId("resultBox").cloneNode(true);
        original.removeAttribute("id");
        const edits = byId("printEdits").cloneNode(true);
        edits.removeAttribute("id");
        const content = [element("p", "RoamByDay", "print-brand"), element("h1", trip.title)];
        if (details.length) content.push(element("p", details.join(" | ")));
        if (trip.request.text) content.push(element("p", "Request: " + trip.request.text));
        content.push(edits);

        if (trip.currency !== "INR") {
            const conversions = [...byId("budgetRows").querySelectorAll("[data-cost]")]
                .filter((row) => row.textContent)
                .map((row) => element("li", row.dataset.cost + ": " + row.textContent));
            if (conversions.length) {
                const converted = element("ul");
                converted.append(...conversions);
                const summary = byId("budgetSummary").cloneNode(true);
                summary.removeAttribute("id");
                content.push(element("h3", "Budget in " + trip.currency), converted, summary);
            }
        }

        const pins = element("ul");
        const legs = element("ul");
        const pointText = (point) => point.map((coordinate) => coordinate.toFixed(5)).join(", ");
        for (const hotel of trip.hotels) {
            if (hotel.point) pins.append(element("li", "Hotel: " + hotel.text + " (" + pointText(hotel.point) + ")"));
        }
        for (const day of trip.days) {
            day.stops.forEach((stop, index) => {
                if (!stop.point) return;
                pins.append(element("li", "Day " + day.number + ": " + stop.text + " (" + pointText(stop.point) + ")"));
                const previous = day.stops[index - 1];
                if (previous?.point) legs.append(travelLeg(day, previous, stop));
            });
        }
        if (pins.childElementCount) content.push(element("h2", "Map pins"), pins);
        if (legs.childElementCount) content.push(element("h3", "Travel between stops"), legs);

        content.push(element("h2", "Original trip recommendations"), original);
        report.replaceChildren(...content);
        return true;
    }

    function readSaved() {
        const stored = JSON.parse(localStorage.getItem(storageKey) || "[]");
        if (!Array.isArray(stored)) throw new Error("Invalid saved trips");
        return stored.filter((item) => item?.id && Array.isArray(item.days) && item.costs);
    }

    function saveDrafts(update, message) {
        try {
            const next = update(readSaved());
            localStorage.setItem(storageKey, JSON.stringify(next));
            saved = next;
            if (savedStatus) {
                savedStatus.textContent = message;
                renderSaved();
            }
            return true;
        } catch {
            if (savedStatus) savedStatus.textContent = "The browser could not save this change.";
            return false;
        }
    }

    byId("saveTrip").addEventListener("click", () => {
        const update = (items) => [trip, ...items.filter((item) => item.id !== trip.id)];
        const didSave = saveDrafts(update, "Trip saved in this browser.");
        if (didSave) extras?.saved();
        byId("tripStatus").textContent = didSave
            ? (editor ? "Changes saved in this browser." : "Trip saved.")
            : "Trip could not be saved. Your edits are still on this page.";
    });

    byId("copyTrip").addEventListener("click", async (event) => {
        const control = event.currentTarget;
        try {
            await navigator.clipboard.writeText(byId("pdfContent").innerText);
            control.textContent = "Copied!";
            setTimeout(() => { control.textContent = "Copy"; }, 1400);
        } catch {
            byId("tripStatus").textContent = "Could not copy the trip.";
        }
    });

    byId("printTrip").addEventListener("click", () => {
        if (fillPrintReport(byId("printReport"))) window.print();
    });

    function renderSaved() {
        for (const id of selected) {
            if (!saved.some((item) => item.id === id)) selected.delete(id);
        }
        const items = saved.map((item) => {
            const card = element("article", "", "trip-card");
            const comparisonLabel = () => selected.has(item.id) ? "Remove from comparison" : "Add to comparison";
            const compare = button(comparisonLabel(), () => {
                if (selected.has(item.id)) selected.delete(item.id);
                else if (selected.size >= 2) {
                    savedStatus.textContent = "Remove one trip from the comparison before adding another.";
                    return;
                } else selected.add(item.id);
                compare.textContent = comparisonLabel();
                savedStatus.textContent = selected.size + " of 2 trips added to comparison.";
                renderComparison();
            });
            const actions = element("div", "", "trip-toolbar");
            const open = element("a", "Open in new tab");
            open.href = "/trips/" + encodeURIComponent(item.id) + "/edit";
            open.target = "_blank";
            open.rel = "noopener";
            open.setAttribute("aria-label", "Open " + item.title + " in a new tab");
            actions.append(open, compare, button("Remove", () => {
                saveDrafts((entries) => entries.filter((entry) => entry.id !== item.id), "Saved trip removed.");
            }));
            card.append(element("h3", item.title), actions);
            return card;
        });
        byId("savedTrips").replaceChildren(...(items.length ? items : [element("p", "Save a generated itinerary to find it here later.", "trip-note")]));
        renderComparison();
    }

    function renderComparison() {
        const items = saved.filter((item) => selected.has(item.id));
        const cards = items.length === 2 ? items.map((item) => {
            const card = element("article", "", "trip-card");
            const { total, count } = budgetData(item);
            const budget = count ? (count < categories.length ? "Partial estimate: " : "Estimated total: ") + money(total) : "Budget estimate unavailable";
            const fields = item.request.fields;
            const details = [item.days.length + " days", fields.travelers && fields.travelers + " travelers", fields.pace, fields.start, fields.end].filter(Boolean);
            const list = element("ul");
            list.append(...item.days.map((day) => element("li", "Day " + day.number + ": " + (day.stops.map((stop) => stop.text).join(" · ") || "No activities"))));
            card.append(element("h3", item.title), element("p", details.join(" · ")), element("p", budget), list);
            return card;
        }) : [];
        byId("savedComparison").hidden = cards.length === 0;
        byId("tripComparison").replaceChildren(...cards);
    }

    function loadSavedList() {
        try {
            saved = readSaved();
        } catch {
            savedStatus.textContent = "Saved trips could not be loaded from this browser.";
        }
        renderSaved();
    }

    if (editor) {
        let loadError;
        try {
            const pathId = location.pathname.match(/^\/trips\/([^/]+)\/edit$/)?.[1];
            const id = pathId ? decodeURIComponent(pathId) : editor.dataset.tripId;
            trip = readSaved().find((item) => String(item.id) === id);
        } catch {
            loadError = "Saved trips could not be loaded from this browser.";
        }
        if (trip) {
            document.title = trip.title + " | RoamByDay";
            byId("result-title").textContent = trip.title;
            renderAnswer(byId("resultBox"), trip.answer);
            renderTrip();
            byId("resultSection").classList.remove("hidden");
            if (typeof TripExtras !== "undefined" && typeof TripLinks !== "undefined") {
                extras = TripExtras.create({
                    getTrip: () => trip,
                    restoreTrip: (next) => {
                        trip = next;
                        byId("dayRevision").close();
                        renderTrip();
                        renderMap(true);
                    },
                    makeStop, budgetData, money
                });
            } else {
                byId("editorTools").hidden = true;
                byId("tripStatus").textContent = "Trip tools could not load. Reload this tab to try again.";
            }
        } else {
            byId("editorNoticeMessage").textContent = loadError || "This trip may have been removed or saved in a different browser.";
            byId("editorNotice").hidden = false;
        }
    } else {
        loadSavedList();
        window.addEventListener("storage", (event) => {
            if (event.key === storageKey || event.key === null) loadSavedList();
        });
        window.addEventListener("pageshow", (event) => {
            if (event.persisted) loadSavedList();
        });
    }
    return { getRequest, show, renderAnswer };
})();
