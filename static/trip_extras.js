const TripExtras = (() => {
    const get = (id) => document.getElementById(id);
    const historyLimit = 30;

    function create({ getTrip, restoreTrip, makeStop, budgetData, money }) {
        const initial = getTrip();
        const draftKey = "tripmate.draft.v1." + initial.id;
        let committed = JSON.stringify(initial);
        let current = committed;
        const history = [];
        const status = get("editorToolsStatus");
        const undo = get("undoTrip");
        let suggestion;
        let recovered = false;
        try {
            const draft = JSON.parse(localStorage.getItem(draftKey) || "null");
            if (draft?.base === committed && draft.trip?.id === initial.id && Array.isArray(draft.trip.days)) {
                current = JSON.stringify(draft.trip);
                history.push(committed);
                restoreTrip(draft.trip);
                recovered = true;
            }
        } catch {
            status.textContent = "Local draft recovery is unavailable.";
        }

        function persistDraft() {
            undo.disabled = history.length === 0;
            try {
                if (current === committed) localStorage.removeItem(draftKey);
                else localStorage.setItem(draftKey, JSON.stringify({ base: committed, trip: getTrip() }));
                status.textContent = current === committed ? "All changes saved." : "Draft autosaved on this device.";
            } catch {
                status.textContent = "Autosave is unavailable. Use Save changes to keep your edits.";
            }
        }

        function changed() {
            const next = JSON.stringify(getTrip());
            if (next === current) return;
            history.push(current);
            if (history.length > historyLimit) history.shift();
            current = next;
            persistDraft();
            updateExpenses();
            refreshShare();
        }

        function saved() {
            committed = current = JSON.stringify(getTrip());
            persistDraft();
        }

        undo.addEventListener("click", () => {
            if (!history.length) return;
            current = history.pop();
            restoreTrip(JSON.parse(current));
            bookings.render();
            expenses.render();
            syncTravelers();
            updateExpenses();
            refreshShare();
            persistDraft();
        });

        function setupRecords(formId, listId, key, singular, describe) {
            const form = get(formId);
            const list = get(listId);
            const submit = form.querySelector('[type="submit"]');
            const cancel = form.querySelector("[data-cancel]");
            const fields = [...form.elements].filter((input) => input.name);
            let editing = -1;

            function reset() {
                editing = -1;
                form.reset();
                submit.textContent = "Add " + singular;
                cancel.hidden = true;
            }

            function render() {
                const records = getTrip()[key] || [];
                list.replaceChildren(...records.map((record, index) => {
                    const card = document.createElement("article");
                    card.className = "trip-card";
                    const title = document.createElement("h3");
                    title.textContent = record.title;
                    const details = document.createElement("p");
                    details.className = "trip-note";
                    details.textContent = describe(record);
                    const actions = document.createElement("div");
                    actions.className = "trip-toolbar";
                    const edit = document.createElement("button");
                    edit.type = "button";
                    edit.textContent = "Edit";
                    edit.onclick = () => {
                        editing = index;
                        fields.forEach((input) => { input.value = record[input.name] ?? ""; });
                        submit.textContent = "Update " + singular;
                        cancel.hidden = false;
                        fields.find((input) => input.name === "title").focus();
                    };
                    const remove = document.createElement("button");
                    remove.type = "button";
                    remove.textContent = "Remove";
                    remove.onclick = () => {
                        records.splice(index, 1);
                        reset();
                        changed();
                        render();
                        submit.focus();
                    };
                    actions.append(edit, remove);
                    card.append(title, details, actions);
                    return card;
                }));
                if (!records.length) {
                    const empty = document.createElement("p");
                    empty.className = "trip-note";
                    empty.textContent = "No " + key + " yet.";
                    list.append(empty);
                }
            }

            cancel.onclick = reset;
            form.addEventListener("submit", (event) => {
                event.preventDefault();
                const record = Object.fromEntries(fields.map((input) => [input.name, input.value.trim()]));
                if (!record.title) {
                    fields.find((input) => input.name === "title").focus();
                    return;
                }
                if (key === "expenses") record.amount = Number(record.amount);
                const trip = getTrip();
                trip[key] ||= [];
                if (editing < 0) trip[key].push(record);
                else trip[key][editing] = record;
                reset();
                changed();
                render();
            });

            return { render: () => { reset(); render(); } };
        }

        const localDate = new Date();
        const today = [localDate.getFullYear(), String(localDate.getMonth() + 1).padStart(2, "0"), String(localDate.getDate()).padStart(2, "0")].join("-");
        const bookings = setupRecords("bookingForm", "bookingList", "bookings", "booking", (record) => [
            record.type, record.reference && "Confirmation " + record.reference,
            record.deadline && (record.deadline < today ? "Cancellation deadline passed " : record.deadline === today ? "Cancellation deadline today " : "Cancel by ") + record.deadline
        ].filter(Boolean).join(" · "));
        const expenseMoney = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
        const expenses = setupRecords("expenseForm", "expenseList", "expenses", "expense", (record) => [
            record.category, expenseMoney.format(record.amount), record.date
        ].filter(Boolean).join(" · "));
        const travelers = get("expenseTravelers");
        function splitCount() {
            const trip = getTrip();
            const count = trip.splitTravelers || Number(trip.request.fields.travelers) || 1;
            return Math.max(1, Math.min(100, Math.trunc(count)));
        }
        function syncTravelers() {
            travelers.value = splitCount();
        }
        function updateExpenses() {
            const trip = getTrip();
            const actual = (trip.expenses || []).reduce((total, expense) => total + Math.round(expense.amount * 100), 0) / 100;
            const estimate = budgetData(trip);
            const count = splitCount();
            const summary = [expenseMoney.format(actual) + " spent", expenseMoney.format(actual / count) + " per traveler (even split)"];
            if (estimate.count) summary.push(money(estimate.total) + " estimated" + (estimate.count < 5 ? " across entered categories" : ""));
            if (trip.limit) summary.push(money(Math.abs(trip.limit - actual)) + (actual > trip.limit ? " over budget" : " of budget remaining"));
            get("expenseSummary").textContent = summary.join(" · ");
        }
        travelers.addEventListener("change", () => {
            if (!travelers.validity.valid) { syncTravelers(); return; }
            getTrip().splitTravelers = travelers.valueAsNumber;
            changed();
        });

        const shareLink = get("shareTripLink");
        const shareStatus = get("shareStatus");
        function refreshShare() {
            const trip = getTrip();
            try {
                if (trip.days.some((day) => !TripLinks.validActivities(day.stops.map((stop) => stop.text)))) {
                    throw new Error("Share links support up to 80 activities per day, each 250 characters or fewer.");
                }
                shareLink.value = TripLinks.encode({
                    id: String(trip.id), title: trip.title,
                    days: trip.days.map((day) => ({
                        number: day.number,
                        stops: day.stops.map(({ text, time, duration }) => ({ text, time: time || undefined, duration: duration || undefined }))
                    }))
                }, "itinerary");
            } catch (error) {
                shareLink.value = "";
                shareStatus.textContent = error.message;
            }
            get("copyShareTrip").disabled = !shareLink.value;
        }
        get("copyShareTrip").addEventListener("click", async () => {
            try {
                await navigator.clipboard.writeText(shareLink.value);
                shareStatus.textContent = "Read-only link copied.";
            } catch {
                shareLink.select();
                shareStatus.textContent = "Select and copy the read-only link.";
            }
        });
        const preview = get("suggestionPreview");
        function findDay(proposal) {
            const trip = getTrip();
            if (proposal.id !== String(trip.id)) return null;
            const day = trip.days.find((item) => item.number === proposal.day);
            if (!day || JSON.stringify(day.stops.map((stop) => stop.text)) !== JSON.stringify(proposal.baseline)) return null;
            return day;
        }
        function reviewSuggestion() {
            preview.hidden = true;
            suggestion = null;
            try {
                const proposal = TripLinks.decode(get("suggestionLink").value, "suggestion");
                if (!TripLinks.validActivities(proposal.activities) || !proposal.activities.length
                    || !TripLinks.validActivities(proposal.baseline)) throw new Error("This suggestion is invalid.");
                if (!findDay(proposal)) throw new Error("This suggestion is for another trip or an earlier version of this day.");
                suggestion = proposal;
                get("suggestionSummary").textContent = "Proposed activities for day " + proposal.day;
                get("suggestionActivities").replaceChildren(...proposal.activities.map((text) => {
                    const row = document.createElement("li");
                    row.textContent = text;
                    return row;
                }));
                shareStatus.textContent = "";
                preview.hidden = false;
            } catch (error) {
                shareStatus.textContent = error.message;
            }
        }
        get("reviewSuggestion").addEventListener("submit", (event) => {
            event.preventDefault();
            reviewSuggestion();
        });
        get("dismissSuggestion").onclick = () => { preview.hidden = true; suggestion = null; };
        get("applySuggestion").onclick = () => {
            if (!suggestion) return;
            const day = findDay(suggestion);
            if (!day) {
                shareStatus.textContent = "This day changed. Ask for a new suggestion.";
            } else {
                const remaining = [...day.stops];
                day.stops = suggestion.activities.map((text) => {
                    const index = remaining.findIndex((stop) => stop.text === text);
                    return index < 0 ? makeStop(text) : remaining.splice(index, 1)[0];
                });
                changed();
                restoreTrip(getTrip());
                shareStatus.textContent = "Suggestion applied to your draft.";
            }
            preview.hidden = true;
            suggestion = null;
        };

        get("offlineTrip").addEventListener("click", async (event) => {
            const button = event.currentTarget;
            button.disabled = true;
            try {
                if (!("serviceWorker" in navigator)) throw Error();
                const registration = await navigator.serviceWorker.register("/trip-offline.js");
                if (!registration.active) {
                    const worker = registration.installing || registration.waiting;
                    if (!worker) throw Error();
                    await new Promise((resolve, reject) => {
                        const check = () => {
                            if (worker.state === "activated" || worker.state === "redundant") {
                                worker.removeEventListener("statechange", check);
                                if (worker.state === "activated") resolve();
                                else reject(new Error("Offline cache installation failed."));
                            }
                        };
                        worker.addEventListener("statechange", check);
                        check();
                    });
                }
                status.textContent = "Offline access is ready for trips saved on this device.";
            } catch {
                status.textContent = "Offline setup failed. Use HTTPS or localhost and try again while online.";
            } finally {
                button.disabled = false;
            }
        });

        bookings.render();
        expenses.render();
        syncTravelers();
        updateExpenses();
        refreshShare();
        const token = location.hash.match(/^#suggestion=([\w-]+)$/)?.[1];
        if (token) {
            const input = get("suggestionLink");
            input.value = location.origin + "/trips/shared#" + token;
            input.closest("details").open = true;
            reviewSuggestion();
        }
        if (recovered) {
            undo.disabled = false;
            status.textContent = "Your unsaved draft was recovered.";
        }
        return { changed, saved };
    }

    return { create };
})();
