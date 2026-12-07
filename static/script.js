let currentThreadId = localStorage.getItem("travel_thread_id") || null;
let pendingRequest = null;
const reviewSection = document.getElementById("reviewSection");
const reviewForm = document.getElementById("reviewForm");
const reviewError = document.getElementById("reviewError");
const feedbackInput = document.getElementById("approvalFeedback");

function setPrompt(text) {
    const input = document.getElementById("userInput");
    input.value = text;
    input.focus();
}

function setLoading(isLoading) {
    const sendBtn = document.getElementById("sendBtn");
    const btnText = document.getElementById("btnText");
    const btnLoader = document.getElementById("btnLoader");

    sendBtn.disabled = isLoading || pendingRequest !== null;
    document.getElementById("plannerForm").setAttribute("aria-busy", String(isLoading));

    if (isLoading) {
        btnText.classList.add("hidden");
        btnLoader.classList.remove("hidden");
    } else {
        btnText.classList.remove("hidden");
        btnLoader.classList.add("hidden");
    }
}

function showError(message) {
    const errorBox = document.getElementById("errorBox");

    errorBox.textContent = message;
    errorBox.classList.remove("hidden");
    errorBox.scrollIntoView({ block: "nearest" });
}

function hideError() {
    const errorBox = document.getElementById("errorBox");

    errorBox.classList.add("hidden");
    errorBox.textContent = "";
}

function showResult(answer) {
    const resultSection = document.getElementById("resultSection");
    TripWorkspace.renderAnswer(document.getElementById("resultBox"), answer);
    revealSection(resultSection, "result-title");
}

function revealSection(section, titleId) {
    section.classList.remove("hidden");
    document.getElementById(titleId).focus({ preventScroll: true });
    section.scrollIntoView({
        behavior: motionPreference.matches ? "auto" : "smooth",
        block: "start"
    });
}

async function postTravel(path, payload) {
    const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
        throw new Error(typeof data.error === "string" ? data.error : "Something went wrong.");
    }
    return data;
}

function handleTravelResponse(data, request) {
    currentThreadId = data.thread_id;
    localStorage.setItem("travel_thread_id", currentThreadId);

    if (data.requires_approval) {
        pendingRequest = request;
        feedbackInput.value = "";
        document.getElementById("approvalRequest").textContent = data.approval_request ||
            "Approve this draft or enter feedback to request changes.";
        TripWorkspace.renderAnswer(document.getElementById("draftBox"), data.itinerary || data.answer);
        document.getElementById("resultSection").classList.add("hidden");
        revealSection(reviewSection, "reviewTitle");
        return;
    }

    pendingRequest = null;
    reviewSection.classList.add("hidden");
    if (data.guardrail_allowed === false) {
        showError(data.answer || data.guardrail_reason || "This request could not be planned.");
        return;
    }
    TripWorkspace.show(data, request);
    showResult(data.answer);
}

reviewForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!pendingRequest || reviewForm.getAttribute("aria-busy") === "true") return;

    const approved = event.submitter?.id === "approveBtn";
    const feedback = feedbackInput.value.trim();
    reviewError.classList.add("hidden");
    if (!approved && !feedback) {
        reviewError.textContent = "Enter feedback before requesting changes.";
        reviewError.classList.remove("hidden");
        feedbackInput.focus();
        return;
    }

    const buttons = reviewForm.querySelectorAll("button");
    buttons.forEach((button) => { button.disabled = true; });
    reviewForm.setAttribute("aria-busy", "true");
    try {
        const data = await postTravel("/api/travel/approve", {
            thread_id: currentThreadId, approved, feedback
        });
        handleTravelResponse(data, pendingRequest);
    } catch (error) {
        reviewError.textContent = error.message;
        reviewError.classList.remove("hidden");
    } finally {
        buttons.forEach((button) => { button.disabled = false; });
        reviewForm.setAttribute("aria-busy", "false");
        setLoading(false);
    }
});

async function sendMessage() {
    if (document.getElementById("sendBtn").disabled) return;

    hideError();

    let request;
    try {
        request = TripWorkspace.getRequest();
    } catch (error) {
        showError(error.message);
        return;
    }

    setLoading(true);

    try {
        const data = await postTravel("/api/travel", {
            message: request.message,
            thread_id: currentThreadId
        });
        handleTravelResponse(data, request);

    } catch (error) {
        showError(error.message);
    } finally {
        setLoading(false);
    }
}

const plannerForm = document.getElementById("plannerForm");
plannerForm.addEventListener("invalid", (event) => {
    const details = event.target.closest("details");
    if (details) details.open = true;
}, true);
plannerForm.addEventListener("submit", (event) => {
    event.preventDefault();
    sendMessage();
});

plannerForm.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        plannerForm.requestSubmit();
    }
});

const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
const scenery = document.querySelector(".scenery");
const scenes = Array.from(scenery.querySelectorAll(".scene"));
const destinationControls = document.querySelector(".destination-controls");
const sceneChoices = Array.from(destinationControls.querySelectorAll(".scene-choice"));
const motionToggle = document.querySelector(".motion-toggle");
let sceneIndex = 0;
let userPaused = false;
let hoveringDestinations = false;
let rotationTimer;

function selectScene(index) {
    if (index === sceneIndex) return;

    const outgoing = scenes[sceneIndex];
    scenes.forEach((scene) => scene.classList.remove("leaving"));
    outgoing.classList.replace("active", "leaving");
    sceneChoices[sceneIndex].setAttribute("aria-pressed", "false");
    sceneIndex = index;
    scenes[sceneIndex].classList.add("active");
    sceneChoices[sceneIndex].setAttribute("aria-pressed", "true");
}

function updateSceneryPlayback() {
    clearInterval(rotationTimer);
    const paused = userPaused || motionPreference.matches || document.hidden;
    scenery.classList.toggle("paused", paused);
    motionToggle.hidden = motionPreference.matches;
    const action = userPaused ? "Resume scenery" : "Pause scenery";
    motionToggle.setAttribute("aria-label", action);
    motionToggle.title = action;
    motionToggle.firstElementChild.textContent = userPaused ? "\u25b6" : "\u275a\u275a";
    if (!paused && !hoveringDestinations && !destinationControls.contains(document.activeElement)) {
        rotationTimer = setInterval(() => selectScene((sceneIndex + 1) % scenes.length), 8500);
    }
}

sceneChoices.forEach((button, index) => {
    const previewScene = () => {
        selectScene(index);
        updateSceneryPlayback();
    };
    button.addEventListener("click", previewScene);
    button.addEventListener("focus", previewScene);
    button.addEventListener("pointerenter", (event) => {
        if (event.pointerType === "mouse") previewScene();
    });
});

destinationControls.addEventListener("pointerenter", (event) => {
    if (event.pointerType !== "mouse") return;
    hoveringDestinations = true;
    updateSceneryPlayback();
});
destinationControls.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "mouse") return;
    hoveringDestinations = false;
    updateSceneryPlayback();
});
destinationControls.addEventListener("focusout", () => queueMicrotask(updateSceneryPlayback));

motionToggle.addEventListener("click", () => {
    userPaused = !userPaused;
    updateSceneryPlayback();
});
motionPreference.addEventListener("change", updateSceneryPlayback);
document.addEventListener("visibilitychange", updateSceneryPlayback);
updateSceneryPlayback();
